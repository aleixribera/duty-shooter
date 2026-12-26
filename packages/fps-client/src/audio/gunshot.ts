/**
 * The guns' voices. Every weapon has its own recipe, rendered offline per AudioContext into
 * round-robin banks and layered per shot:
 *
 *   mechanism  the action, different in kind per gun: the M4A1's bolt carrier and buffer spring,
 *              the Wasp 9's light blowback clatter, the Warden 9's slide, the Harrow 12's
 *              receiver thunk and tube rattle, the Ridgeline's striker and ringing barrel, the
 *              Bulwark's heavy bolt and belt links, the Vantage's operating rod, the Trident's
 *              carrier knocking in its shell, the Marshal's hammer and cylinder gap.
 *              Heard on your own gun and from a shooter a few metres off.
 *   crack      the muzzle blast's front: an N-wave, a high-passed snap and a presence band.
 *              It is the shot's peak, added after the body is saturated, so the attack stays
 *              under a millisecond.
 *   body       band-passed noise where a recording of that calibre carries its energy, and the
 *              barrel's own resonance.
 *   sub        the low thump and, for your own gun (and part of it for the big bores at any
 *              distance), the sub under it.
 *   tail       what the place gives back, baked per gun and per environment: outdoors a few
 *              slaps off walls and a rolling decay; indoors dense early reflections and a short
 *              boom. Each gun's tail has its own length (a pistol's is over in a fifth of a
 *              second, the .308's rolls for more than one), which a shared reverb can't give:
 *              the sound system's convolver now adds only a faint bloom on top.
 *
 * Your own gun is a dedicated stereo close bank (more sub, more mechanism, decorrelated air).
 * Past 40 m the near shot cross-fades to the far bank of the gun's family (rifle, sniper,
 * shotgun, light): no crack, no mechanism, a dull thump and a long dark tail, fading out at the
 * hearing range's edge.
 */
import { buffer, fadeEdges, hp, lp, mix, modes, noiseBurst, peak, saturate, scatter, thump, white, wobble, type Rng } from './dsp';
import { kitFor } from './kit';
import { upsample } from './nuke';
import { dbToGain, jit, cleanupOnEnd } from './synth-voice';
import { STATS, WIDE_MAP, type MuzzleId, type WeaponId } from '@duty-shooter/fps-core';
import type { SoundParams, Voice, VoiceExtras, VoiceParams } from './types';

type Environment = 'outdoor' | 'indoor';
type Range = readonly [number, number];

// A shot is a variant of each of its layers, so a few of each make many shots: 4 x 3 x 3 of your own.
const LOCAL_VARIANTS = 4;
const NEAR_VARIANTS = 3;
const MECH_VARIANTS = 3;
const TAIL_VARIANTS = 3;
const FAR_VARIANTS = 3;

/** How much taller the N-wave of a third-person shot is than your own gun's. */
const AWAY_FRONT = 1.35;
/** Peak target of every rendered layer: -6 dBFS. */
const PEAK = 0.5;

/** Cuts everything under `hpHz` (0: nothing), fades the end and sets the peak. */
function finishChannels(chs: Float32Array[], sr: number, hpHz: number, fadeOut = 0.04): Float32Array[] {
  let m = 0;
  for (const ch of chs) {
    if (hpHz > 0) hp(ch, sr, hpHz);
    fadeEdges(ch, sr, 0, fadeOut);
    m = Math.max(m, peak(ch));
  }
  if (m > 1e-9) for (const ch of chs) for (let i = 0; i < ch.length; i++) ch[i] = (ch[i] ?? 0) * (PEAK / m);
  return chs;
}

/** A band of the body: band-passed noise at `hz` dying away over `tau`. */
interface Band {
  readonly hz: Range;
  readonly q: number;
  readonly tau: Range;
  readonly gain: number;
}

/** What the place gives back to a shot. */
interface TailShape {
  readonly seconds: number;
  /** The decay's time constant (s): the tail is 40 dB down about 4.6 of these after it peaks. */
  readonly tau: number;
  /** The diffuse part's low-pass: from the first to the second (Hz) over `sweep` s. */
  readonly bright: readonly [number, number, number];
  readonly hp: number;
  /** Discrete reflections: how many, between when (s), how loud and how bright (Hz). */
  readonly slaps: number;
  readonly window: Range;
  readonly slapGain: number;
  readonly slapHz: Range;
  /** A mid band that hangs on (the shotgun's bark), as a gain. */
  readonly mid?: { readonly hz: number; readonly gain: number };
  /** The room's low build-up (indoors), or the low roll off the hills (the big bores outdoors). */
  readonly boom?: { readonly hz: number; readonly gain: number };
  /** How unevenly it decays (0: smoothly). */
  readonly roll: number;
}

interface Recipe {
  /** Length of the dry shot (s). */
  readonly seconds: number;
  /** The N-wave: its length (ms) and its height (the squashed shot under it tops out near 1.3); `away` is how much taller it starts for someone else's shot. */
  readonly front: { readonly ms: Range; readonly gain: number; readonly away?: number };
  /** The snap: high-passed noise over the front. */
  readonly snap: { readonly hz: Range; readonly tau: Range; readonly gain: number };
  /** The presence band that makes a crack a crack. */
  readonly crack: { readonly hz: Range; readonly q: number; readonly tau: Range; readonly gain: number };
  readonly body: readonly Band[];
  /** The barrel or handguard ringing with the shot. */
  readonly ring?: { readonly f0: Range; readonly f1: Range; readonly tau: number; readonly gain: number };
  /** The low thump: a sine falling from f0 to f1, and the low-passed boom with it. */
  readonly low: { readonly f0: Range; readonly f1: Range; readonly glide: number; readonly tau: number; readonly gain: number; readonly boomHz: number; readonly boomTau: number; readonly boom: number };
  /** The sub under your own gun; `carry` is how much of it a third-person shot keeps. */
  readonly sub: { readonly f0: number; readonly f1: number; readonly tau: number; readonly gain: number; readonly carry: number };
  /** How hard the body is driven into saturation, and its level under the crack. */
  readonly drive: number;
  readonly bodyLevel: number;
  /** How hard the whole shot is pressed against the ceiling afterwards: the more, the denser. */
  readonly squash: number;
  /** Everything under this is cut (Hz). */
  readonly hp: number;
  /** The mechanism: its length (s), its draw, and how loud it sits under your own shot. */
  readonly mech: { readonly seconds: number; readonly draw: (m: Float32Array, sr: number, rng: Rng) => void; readonly gain: number };
  readonly tail: Readonly<Record<Environment, TailShape>>;
  /** Tail level under the dry shot, per environment. */
  readonly tailGain: Readonly<Record<Environment, number>>;
  /** The gun's place in the mix: first-person, third-person and far (set against the meters: see .scratch/next-level/audio). */
  readonly gain: { readonly local: number; readonly near: number; readonly far: number };
}

const between = (rng: Rng, r: Range): number => rng.range(r[0], r[1]);

// ---------------------------------------------------------------------------------------------
// Mechanisms
// ---------------------------------------------------------------------------------------------

/** M4A1: the bolt carrier unlocking and running back, slamming home, and the buffer spring's twang in the stock. */
function mechM4(m: Float32Array, sr: number, rng: Rng): void {
  const t1 = rng.range(0.006, 0.01);
  noiseBurst(m, sr, rng, { at: t1, attack: 0.0001, tau: 0.0012, gain: 0.8, mode: 'bandpass', freq: rng.range(2800, 3600), q: 1.2, length: 0.012 });
  const b1 = rng.range(2100, 2600);
  modes(m, sr, t1, [b1, b1 * 1.47, b1 * 2.09, b1 * 2.56, b1 * 3.3], [1, 0.6, 0.5, 0.35, 0.25], [0.01, 0.007, 0.006, 0.004, 0.003], 0.45);
  const t2 = rng.range(0.048, 0.058);
  noiseBurst(m, sr, rng, { at: t2, attack: 0.0001, tau: 0.002, gain: 1, mode: 'bandpass', freq: rng.range(1600, 2000), q: 0.9, length: 0.02 });
  const b2 = rng.range(1250, 1550);
  modes(m, sr, t2, [b2, b2 * 1.52, b2 * 2.21, b2 * 3.07], [1, 0.55, 0.4, 0.25], [0.014, 0.009, 0.006, 0.004], 0.5);
  thump(m, sr, { at: t2, f0: 340, f1: 300, glideTau: 0.01, attack: 0.0003, tau: 0.006, gain: 0.35 });
  const spring = rng.range(680, 760);
  thump(m, sr, { at: t1, f0: spring, f1: spring, glideTau: 1, attack: 0.004, tau: 0.028, gain: 0.12, vibrato: { rate: 33, depth: 0.025 } });
  const b3 = rng.range(2800, 3200);
  modes(m, sr, 0, [b3, b3 * 1.37, b3 * 1.93], [1, 0.6, 0.4], [0.035, 0.025, 0.015], 0.12);
}

/** Wasp 9: a light bolt blown straight back and thrown forward again in a stamped receiver: two quick, thin ticks and sheet metal buzzing. */
function mechSmg(m: Float32Array, sr: number, rng: Rng): void {
  const t1 = rng.range(0.003, 0.005);
  noiseBurst(m, sr, rng, { at: t1, attack: 0.0001, tau: 0.0009, gain: 0.9, mode: 'bandpass', freq: rng.range(3800, 4600), q: 1.4, length: 0.008 });
  const b1 = rng.range(3100, 3600);
  modes(m, sr, t1, [b1, b1 * 1.41, b1 * 2.2, b1 * 2.9], [1, 0.7, 0.45, 0.3], [0.005, 0.004, 0.003, 0.002], 0.5);
  const t2 = rng.range(0.026, 0.032);
  noiseBurst(m, sr, rng, { at: t2, attack: 0.0001, tau: 0.0014, gain: 1, mode: 'bandpass', freq: rng.range(2500, 3000), q: 1.1, length: 0.012 });
  const b2 = rng.range(2000, 2400);
  modes(m, sr, t2, [b2, b2 * 1.5, b2 * 2.3], [1, 0.6, 0.35], [0.008, 0.005, 0.004], 0.55);
  // The receiver's thin sheet, buzzing between the two.
  noiseBurst(m, sr, rng, { at: t1, attack: 0.002, tau: 0.018, gain: 0.22, mode: 'bandpass', freq: rng.range(4800, 5600), q: 2.5, length: 0.08 });
  const spring = rng.range(1100, 1300);
  thump(m, sr, { at: t1, f0: spring, f1: spring, glideTau: 1, attack: 0.002, tau: 0.015, gain: 0.08, vibrato: { rate: 45, depth: 0.03 } });
}

/** Warden 9: the slide driven back against its spring and running home onto the barrel hood: a clack, then a heavier one. */
function mechPistol(m: Float32Array, sr: number, rng: Rng): void {
  const t1 = rng.range(0.009, 0.012);
  noiseBurst(m, sr, rng, { at: t1, attack: 0.0001, tau: 0.0015, gain: 0.7, mode: 'bandpass', freq: rng.range(2000, 2400), q: 1, length: 0.012 });
  const b1 = rng.range(1700, 2000);
  modes(m, sr, t1, [b1, b1 * 1.5, b1 * 2.4], [1, 0.55, 0.3], [0.009, 0.006, 0.004], 0.4);
  const t2 = rng.range(0.04, 0.046);
  noiseBurst(m, sr, rng, { at: t2, attack: 0.0001, tau: 0.002, gain: 1, mode: 'bandpass', freq: rng.range(1350, 1650), q: 0.9, length: 0.016 });
  const b2 = rng.range(1100, 1300);
  modes(m, sr, t2, [b2, b2 * 1.58, b2 * 2.3, b2 * 3.1], [1, 0.6, 0.4, 0.2], [0.012, 0.008, 0.005, 0.003], 0.55);
  thump(m, sr, { at: t2, f0: 420, f1: 380, glideTau: 0.01, attack: 0.0003, tau: 0.005, gain: 0.35 });
  const spring = rng.range(850, 950);
  thump(m, sr, { at: t1, f0: spring, f1: spring * 1.08, glideTau: 0.02, attack: 0.003, tau: 0.02, gain: 0.07, vibrato: { rate: 28, depth: 0.02 } });
}

/** Harrow 12: nothing cycles until the pump is worked; the shot knocks the receiver and sets the shells in the tube rattling. */
function mechShotgun(m: Float32Array, sr: number, rng: Rng): void {
  thump(m, sr, { at: 0.003, f0: rng.range(500, 560), f1: rng.range(410, 450), glideTau: 0.012, attack: 0.0005, tau: 0.012, gain: 0.7 });
  noiseBurst(m, sr, rng, { at: 0.003, attack: 0.0002, tau: 0.003, gain: 0.5, mode: 'bandpass', freq: rng.range(1100, 1400), q: 0.9, length: 0.02 });
  const tube = rng.range(800, 950);
  modes(m, sr, 0.006, [tube, tube * 1.47, tube * 2.3], [1, 0.6, 0.35], [0.03, 0.02, 0.012], 0.28);
  for (const t of scatter(rng, 3, 0.02, 0.1)) noiseBurst(m, sr, rng, { at: t, attack: 0.0001, tau: 0.0012, gain: rng.range(0.15, 0.3), mode: 'bandpass', freq: rng.range(2200, 2900), q: 1.6, length: 0.008 });
}

/** Ridgeline .308: the striker falling, and a heavy free-floated barrel ringing like a struck bar long after the shot. */
function mechSniper(m: Float32Array, sr: number, rng: Rng): void {
  noiseBurst(m, sr, rng, { at: 0, attack: 0.0001, tau: 0.0008, gain: 0.6, mode: 'bandpass', freq: rng.range(3000, 3500), q: 1.3, length: 0.008 });
  const bar = rng.range(1900, 2300);
  // A free bar's partials: 1, 2.76, 5.4.
  modes(m, sr, 0.001, [bar, bar * 2.76, bar * 5.4], [1, 0.45, 0.2], [0.09, 0.05, 0.025], 0.4);
  thump(m, sr, { at: 0.002, f0: rng.range(250, 280), f1: 200, glideTau: 0.015, attack: 0.0006, tau: 0.015, gain: 0.35 });
}

/** Bulwark 5.56: an open bolt twice the carbine's weight slamming home on every round, the pawl dragging the belt a link on, and loose links ringing against the box. */
function mechLmg(m: Float32Array, sr: number, rng: Rng): void {
  const t1 = rng.range(0.008, 0.012);
  noiseBurst(m, sr, rng, { at: t1, attack: 0.0001, tau: 0.0016, gain: 0.8, mode: 'bandpass', freq: rng.range(1900, 2400), q: 1.1, length: 0.014 });
  const b1 = rng.range(1300, 1600);
  modes(m, sr, t1, [b1, b1 * 1.49, b1 * 2.17, b1 * 2.9], [1, 0.6, 0.45, 0.3], [0.014, 0.01, 0.007, 0.005], 0.5);
  const t2 = rng.range(0.05, 0.06);
  noiseBurst(m, sr, rng, { at: t2, attack: 0.0001, tau: 0.0026, gain: 1, mode: 'bandpass', freq: rng.range(1100, 1400), q: 0.9, length: 0.024 });
  const b2 = rng.range(820, 980);
  modes(m, sr, t2, [b2, b2 * 1.55, b2 * 2.3, b2 * 3.2], [1, 0.6, 0.4, 0.22], [0.02, 0.013, 0.008, 0.005], 0.55);
  thump(m, sr, { at: t2, f0: 260, f1: 210, glideTau: 0.012, attack: 0.0004, tau: 0.009, gain: 0.45 });
  // The belt: links pulled across the tray, and the spent ones falling on the box.
  for (const t of scatter(rng, 4, 0.016, 0.085)) noiseBurst(m, sr, rng, { at: t, attack: 0.0001, tau: 0.0011, gain: rng.range(0.16, 0.3), mode: 'bandpass', freq: rng.range(5200, 7400), q: 2.2, length: 0.007 });
  const link = rng.range(4300, 5200);
  modes(m, sr, t1 + 0.004, [link, link * 1.34, link * 1.81], [1, 0.6, 0.35], [0.012, 0.009, 0.006], 0.14);
}

/** Vantage 7.62: a long operating rod driven back by the gas and a heavy bolt turning out of its lugs, home a beat later than a carbine's, and a walnut stock knocking where a buffer tube would sing. */
function mechDmr(m: Float32Array, sr: number, rng: Rng): void {
  const t1 = rng.range(0.01, 0.014);
  noiseBurst(m, sr, rng, { at: t1, attack: 0.0001, tau: 0.0016, gain: 0.75, mode: 'bandpass', freq: rng.range(2300, 2800), q: 1.2, length: 0.014 });
  const b1 = rng.range(1650, 1950);
  modes(m, sr, t1, [b1, b1 * 1.44, b1 * 2.12, b1 * 2.8], [1, 0.6, 0.45, 0.3], [0.013, 0.009, 0.007, 0.004], 0.45);
  const t2 = rng.range(0.074, 0.088);
  noiseBurst(m, sr, rng, { at: t2, attack: 0.0001, tau: 0.0024, gain: 1, mode: 'bandpass', freq: rng.range(1300, 1600), q: 0.9, length: 0.022 });
  const b2 = rng.range(980, 1180);
  modes(m, sr, t2, [b2, b2 * 1.5, b2 * 2.26, b2 * 3.0], [1, 0.6, 0.4, 0.25], [0.018, 0.012, 0.008, 0.005], 0.55);
  thump(m, sr, { at: t2, f0: 300, f1: 220, glideTau: 0.014, attack: 0.0005, tau: 0.012, gain: 0.5 });
  // The rod: a thin bar, ringing between the two.
  const rod = rng.range(2500, 2900);
  modes(m, sr, t1, [rod, rod * 2.76], [1, 0.4], [0.05, 0.028], 0.16);
}

/** Trident 5.56: the action is in the stock, under the cheek: a short carrier knocking in a hollow polymer shell, both strokes close together, with no spring to sing. */
function mechBurst(m: Float32Array, sr: number, rng: Rng): void {
  const t1 = rng.range(0.005, 0.008);
  noiseBurst(m, sr, rng, { at: t1, attack: 0.0001, tau: 0.0012, gain: 0.8, mode: 'bandpass', freq: rng.range(3000, 3700), q: 1.3, length: 0.01 });
  const b1 = rng.range(2300, 2700);
  modes(m, sr, t1, [b1, b1 * 1.46, b1 * 2.1], [1, 0.55, 0.35], [0.006, 0.004, 0.003], 0.4);
  const t2 = rng.range(0.034, 0.041);
  noiseBurst(m, sr, rng, { at: t2, attack: 0.0001, tau: 0.0018, gain: 1, mode: 'bandpass', freq: rng.range(1900, 2300), q: 1, length: 0.014 });
  const b2 = rng.range(1500, 1800);
  modes(m, sr, t2, [b2, b2 * 1.5, b2 * 2.2], [1, 0.5, 0.3], [0.008, 0.005, 0.004], 0.45);
  // The shell is a box: its knock is low, hollow and short.
  const shell = rng.range(620, 720);
  modes(m, sr, t1, [shell, shell * 1.62, shell * 2.45], [1, 0.5, 0.25], [0.014, 0.009, 0.006], 0.4);
  modes(m, sr, t2, [shell * 0.92, shell * 1.5], [1, 0.45], [0.016, 0.01], 0.45);
}

/** Marshal .357: nothing cycles. The hammer falls, the blast spits sideways out of the gap between cylinder and barrel, and a solid steel frame rings. */
function mechRevolver(m: Float32Array, sr: number, rng: Rng): void {
  noiseBurst(m, sr, rng, { at: 0, attack: 0.0001, tau: 0.0009, gain: 0.7, mode: 'bandpass', freq: rng.range(3400, 4000), q: 1.4, length: 0.008 });
  noiseBurst(m, sr, rng, { at: 0.0006, attack: 0.0004, tau: 0.006, gain: 0.55, mode: 'highpass', freq: rng.range(4200, 5200), length: 0.04 });
  const frame = rng.range(1450, 1700);
  modes(m, sr, 0.001, [frame, frame * 1.58, frame * 2.41, frame * 3.3], [1, 0.55, 0.35, 0.2], [0.045, 0.03, 0.018, 0.01], 0.4);
  thump(m, sr, { at: 0.002, f0: rng.range(330, 370), f1: 270, glideTau: 0.012, attack: 0.0005, tau: 0.012, gain: 0.3 });
}

// ---------------------------------------------------------------------------------------------
// The recipes
// ---------------------------------------------------------------------------------------------

const RECIPES: Readonly<Record<WeaponId, Recipe>> = {
  // 5.56 from a 14.5 in barrel: a hard supersonic crack around 3 kHz, a tight body, not much below 100 Hz.
  m4a1: {
    seconds: 0.36,
    front: { ms: [0.28, 0.38], gain: 1.5 },
    snap: { hz: [2400, 3000], tau: [0.002, 0.003], gain: 1 },
    crack: { hz: [2900, 3600], q: 0.8, tau: [0.007, 0.01], gain: 0.9 },
    body: [
      { hz: [750, 950], q: 0.8, tau: [0.016, 0.022], gain: 1 },
      { hz: [1500, 1900], q: 1, tau: [0.009, 0.013], gain: 0.7 },
    ],
    ring: { f0: [240, 280], f1: [170, 200], tau: 0.018, gain: 0.15 },
    low: { f0: [150, 170], f1: [80, 92], glide: 0.022, tau: 0.04, gain: 0.4, boomHz: 190, boomTau: 0.05, boom: 0.2 },
    sub: { f0: 68, f1: 46, tau: 0.07, gain: 0.12, carry: 0 },
    drive: 2,
    bodyLevel: 0.8,
    squash: 1,
    hp: 32,
    mech: { seconds: 0.16, draw: mechM4, gain: 0.3 },
    tail: {
      outdoor: { seconds: 0.54, tau: 0.068, bright: [5400, 820, 0.13], hp: 185, slaps: 4, window: [0.036, 0.24], slapGain: 0.48, slapHz: [1700, 3600], roll: 0.38 },
      indoor: { seconds: 0.56, tau: 0.078, bright: [6400, 760, 0.09], hp: 72, slaps: 18, window: [0.002, 0.044], slapGain: 0.56, slapHz: [2600, 6400], boom: { hz: 230, gain: 0.78 }, roll: 0.12 },
    },
    tailGain: { outdoor: 0.39, indoor: 0.48 },
    gain: { local: 1.3, near: 1.43, far: 3.14 },
  },
  // 9 mm from a short barrel: shorter, brighter, and nearly nothing under 100 Hz.
  smg: {
    seconds: 0.2,
    front: { ms: [0.2, 0.28], gain: 1.45 },
    snap: { hz: [3200, 4200], tau: [0.0015, 0.0022], gain: 1 },
    crack: { hz: [3800, 4600], q: 0.9, tau: [0.004, 0.006], gain: 0.85 },
    body: [
      { hz: [1150, 1450], q: 0.9, tau: [0.009, 0.012], gain: 1 },
      { hz: [2200, 2700], q: 1, tau: [0.006, 0.008], gain: 0.6 },
    ],
    low: { f0: [185, 205], f1: [90, 105], glide: 0.014, tau: 0.02, gain: 0.35, boomHz: 260, boomTau: 0.022, boom: 0.2 },
    sub: { f0: 90, f1: 60, tau: 0.04, gain: 0.1, carry: 0 },
    drive: 1.8,
    bodyLevel: 0.8,
    squash: 1,
    hp: 60,
    mech: { seconds: 0.12, draw: mechSmg, gain: 0.4 },
    tail: {
      outdoor: { seconds: 0.36, tau: 0.046, bright: [6800, 1400, 0.08], hp: 240, slaps: 3, window: [0.025, 0.14], slapGain: 0.46, slapHz: [2400, 4800], roll: 0.32 },
      indoor: { seconds: 0.42, tau: 0.052, bright: [7400, 1050, 0.07], hp: 105, slaps: 16, window: [0.002, 0.036], slapGain: 0.55, slapHz: [3200, 7200], boom: { hz: 290, gain: 0.5 }, roll: 0.12 },
    },
    tailGain: { outdoor: 0.36, indoor: 0.47 },
    gain: { local: 0.96, near: 1.08, far: 1.7 },
  },
  // 12 gauge: no crack to speak of, a broad bark and a big thump at 60-120 Hz, and mids that hang on.
  shotgun: {
    seconds: 0.6,
    front: { ms: [0.9, 1.3], gain: 1.4 },
    snap: { hz: [1200, 1600], tau: [0.003, 0.004], gain: 0.7 },
    crack: { hz: [1700, 2200], q: 0.7, tau: [0.012, 0.016], gain: 0.55 },
    body: [
      { hz: [420, 560], q: 0.7, tau: [0.04, 0.05], gain: 1.3 },
      { hz: [900, 1150], q: 0.8, tau: [0.022, 0.028], gain: 0.9 },
    ],
    ring: { f0: [300, 330], f1: [230, 250], tau: 0.03, gain: 0.3 },
    low: { f0: [125, 138], f1: [68, 76], glide: 0.035, tau: 0.09, gain: 0.8, boomHz: 200, boomTau: 0.11, boom: 0.5 },
    sub: { f0: 72, f1: 40, tau: 0.12, gain: 0.22, carry: 0.35 },
    drive: 2.4,
    bodyLevel: 0.55,
    squash: 1,
    hp: 26,
    mech: { seconds: 0.2, draw: mechShotgun, gain: 0.22 },
    tail: {
      outdoor: { seconds: 1.15, tau: 0.175, bright: [2900, 460, 0.26], hp: 105, slaps: 5, window: [0.045, 0.44], slapGain: 0.48, slapHz: [700, 1800], mid: { hz: 700, gain: 0.6 }, boom: { hz: 155, gain: 0.25 }, roll: 0.42 },
      indoor: { seconds: 0.82, tau: 0.135, bright: [4300, 560, 0.14], hp: 55, slaps: 20, window: [0.002, 0.052], slapGain: 0.56, slapHz: [1300, 4200], mid: { hz: 650, gain: 0.45 }, boom: { hz: 210, gain: 0.88 }, roll: 0.12 },
    },
    tailGain: { outdoor: 0.37, indoor: 0.49 },
    gain: { local: 1.32, near: 1.58, far: 3.71 },
  },
  // .308 from a bolt gun: a crack as hard as the rifle's on the heaviest low end of any, and an echo that rolls for more than a second.
  sniper: {
    seconds: 0.7,
    // In your own hands the .308 is the loudest thing in the game: its front is held under the master's ceiling, and keeps its full height for everyone else.
    front: { ms: [0.36, 0.46], gain: 1.35, away: 1.55 },
    snap: { hz: [1900, 2400], tau: [0.0028, 0.0036], gain: 1 },
    crack: { hz: [2400, 2900], q: 0.8, tau: [0.009, 0.012], gain: 0.85 },
    body: [
      { hz: [620, 780], q: 0.8, tau: [0.028, 0.034], gain: 1.1 },
      { hz: [1250, 1550], q: 0.9, tau: [0.014, 0.018], gain: 0.7 },
    ],
    ring: { f0: [200, 225], f1: [150, 165], tau: 0.03, gain: 0.3 },
    low: { f0: [125, 140], f1: [56, 62], glide: 0.04, tau: 0.11, gain: 0.8, boomHz: 170, boomTau: 0.13, boom: 0.5 },
    sub: { f0: 54, f1: 30, tau: 0.14, gain: 0.3, carry: 0.45 },
    drive: 2.4,
    bodyLevel: 0.5,
    squash: 1,
    hp: 22,
    mech: { seconds: 0.3, draw: mechSniper, gain: 0.2 },
    tail: {
      outdoor: { seconds: 1.95, tau: 0.37, bright: [4400, 420, 0.52], hp: 82, slaps: 7, window: [0.055, 0.94], slapGain: 0.54, slapHz: [900, 2600], boom: { hz: 135, gain: 0.36 }, roll: 0.52 },
      indoor: { seconds: 1.05, tau: 0.17, bright: [5400, 560, 0.13], hp: 50, slaps: 20, window: [0.002, 0.054], slapGain: 0.56, slapHz: [1900, 5400], boom: { hz: 195, gain: 0.78 }, roll: 0.12 },
    },
    tailGain: { outdoor: 0.4, indoor: 0.62 },
    gain: { local: 1.32, near: 1.4, far: 2.98 },
  },
  // 9 mm from a service pistol: a short pop in the mids, over at once.
  pistol: {
    seconds: 0.16,
    front: { ms: [0.3, 0.4], gain: 1.6 },
    snap: { hz: [2600, 3400], tau: [0.0015, 0.002], gain: 0.85 },
    crack: { hz: [3000, 3700], q: 0.9, tau: [0.004, 0.0055], gain: 0.65 },
    body: [
      { hz: [1100, 1400], q: 1.1, tau: [0.009, 0.012], gain: 1.1 },
      { hz: [1900, 2300], q: 1, tau: [0.007, 0.009], gain: 0.5 },
    ],
    low: { f0: [210, 235], f1: [110, 125], glide: 0.012, tau: 0.02, gain: 0.4, boomHz: 300, boomTau: 0.018, boom: 0.2 },
    sub: { f0: 100, f1: 70, tau: 0.03, gain: 0.08, carry: 0 },
    drive: 1.8,
    bodyLevel: 0.8,
    squash: 1,
    hp: 70,
    mech: { seconds: 0.11, draw: mechPistol, gain: 0.3 },
    tail: {
      outdoor: { seconds: 0.3, tau: 0.04, bright: [4800, 1150, 0.07], hp: 270, slaps: 2, window: [0.025, 0.1], slapGain: 0.46, slapHz: [2000, 4000], roll: 0.32 },
      indoor: { seconds: 0.38, tau: 0.048, bright: [6400, 960, 0.07], hp: 115, slaps: 14, window: [0.002, 0.036], slapGain: 0.48, slapHz: [2600, 6400], boom: { hz: 310, gain: 0.5 }, roll: 0.12 },
    },
    tailGain: { outdoor: 0.36, indoor: 0.44 },
    gain: { local: 1.03, near: 1.03, far: 1.59 },
  },
  // 5.56 from a long, heavy barrel off an open bolt: the carbine's crack with more chest under it, made to be heard as a row of them.
  lmg: {
    seconds: 0.4,
    front: { ms: [0.3, 0.4], gain: 1.5 },
    snap: { hz: [2100, 2700], tau: [0.0022, 0.0032], gain: 1 },
    crack: { hz: [2600, 3200], q: 0.8, tau: [0.008, 0.011], gain: 0.85 },
    body: [
      { hz: [560, 720], q: 0.8, tau: [0.02, 0.026], gain: 1.1 },
      { hz: [1250, 1550], q: 1, tau: [0.011, 0.015], gain: 0.7 },
    ],
    ring: { f0: [210, 240], f1: [150, 172], tau: 0.024, gain: 0.22 },
    low: { f0: [138, 152], f1: [70, 80], glide: 0.026, tau: 0.055, gain: 0.55, boomHz: 180, boomTau: 0.06, boom: 0.3 },
    sub: { f0: 62, f1: 40, tau: 0.08, gain: 0.16, carry: 0.15 },
    drive: 2.2,
    bodyLevel: 0.75,
    squash: 1,
    hp: 28,
    mech: { seconds: 0.13, draw: mechLmg, gain: 0.36 },
    tail: {
      outdoor: { seconds: 0.6, tau: 0.08, bright: [5000, 800, 0.14], hp: 140, slaps: 4, window: [0.03, 0.24], slapGain: 0.5, slapHz: [1500, 3400], boom: { hz: 150, gain: 0.15 }, roll: 0.35 },
      indoor: { seconds: 0.6, tau: 0.085, bright: [5500, 750, 0.1], hp: 75, slaps: 16, window: [0.003, 0.05], slapGain: 0.45, slapHz: [2200, 5600], boom: { hz: 230, gain: 0.65 }, roll: 0.15 },
    },
    tailGain: { outdoor: 0.4, indoor: 0.42 },
    gain: { local: 1.16, near: 1.51, far: 3.21 },
  },
  // 7.62 from a 20 in barrel: under the .308 bolt gun and over the carbine: a slower, rounder crack, a real thump, and an echo that goes on.
  dmr: {
    seconds: 0.55,
    front: { ms: [0.34, 0.44], gain: 1.45, away: 1.45 },
    snap: { hz: [2000, 2600], tau: [0.0026, 0.0034], gain: 1 },
    crack: { hz: [2500, 3100], q: 0.8, tau: [0.008, 0.011], gain: 0.9 },
    body: [
      { hz: [660, 830], q: 0.8, tau: [0.023, 0.029], gain: 1.1 },
      { hz: [1350, 1700], q: 0.95, tau: [0.012, 0.016], gain: 0.7 },
    ],
    ring: { f0: [215, 245], f1: [158, 178], tau: 0.024, gain: 0.22 },
    low: { f0: [135, 150], f1: [64, 72], glide: 0.032, tau: 0.08, gain: 0.65, boomHz: 180, boomTau: 0.09, boom: 0.38 },
    sub: { f0: 60, f1: 36, tau: 0.11, gain: 0.22, carry: 0.25 },
    drive: 2.2,
    bodyLevel: 0.62,
    squash: 1,
    hp: 26,
    mech: { seconds: 0.2, draw: mechDmr, gain: 0.26 },
    tail: {
      outdoor: { seconds: 1.25, tau: 0.21, bright: [4900, 560, 0.32], hp: 115, slaps: 5, window: [0.045, 0.54], slapGain: 0.52, slapHz: [1200, 3000], boom: { hz: 145, gain: 0.26 }, roll: 0.44 },
      indoor: { seconds: 0.82, tau: 0.125, bright: [5800, 680, 0.11], hp: 58, slaps: 19, window: [0.002, 0.05], slapGain: 0.56, slapHz: [2100, 5800], boom: { hz: 205, gain: 0.76 }, roll: 0.12 },
    },
    tailGain: { outdoor: 0.39, indoor: 0.56 },
    gain: { local: 1.02, near: 1.21, far: 3.36 },
  },
  // 5.56 from a bullpup's barrel at 800 a minute: the carbine's crack, drier and higher, each shot over before the next, so three are heard as three.
  burst: {
    seconds: 0.26,
    front: { ms: [0.24, 0.32], gain: 1.2 },
    snap: { hz: [2800, 3500], tau: [0.0017, 0.0024], gain: 1 },
    crack: { hz: [3300, 4000], q: 0.85, tau: [0.0055, 0.0075], gain: 0.9 },
    body: [
      { hz: [900, 1120], q: 0.85, tau: [0.014, 0.018], gain: 1 },
      { hz: [1800, 2250], q: 1, tau: [0.007, 0.01], gain: 0.7 },
    ],
    ring: { f0: [290, 330], f1: [210, 240], tau: 0.012, gain: 0.12 },
    low: { f0: [165, 185], f1: [88, 100], glide: 0.018, tau: 0.028, gain: 0.36, boomHz: 215, boomTau: 0.032, boom: 0.18 },
    sub: { f0: 76, f1: 52, tau: 0.05, gain: 0.1, carry: 0 },
    drive: 2,
    bodyLevel: 0.92,
    squash: 1,
    hp: 40,
    mech: { seconds: 0.1, draw: mechBurst, gain: 0.34 },
    tail: {
      outdoor: { seconds: 0.42, tau: 0.052, bright: [6200, 1100, 0.1], hp: 180, slaps: 3, window: [0.025, 0.16], slapGain: 0.5, slapHz: [2000, 4200], roll: 0.32 },
      indoor: { seconds: 0.46, tau: 0.06, bright: [6500, 900, 0.09], hp: 95, slaps: 15, window: [0.003, 0.045], slapGain: 0.45, slapHz: [2700, 6500], boom: { hz: 260, gain: 0.5 }, roll: 0.15 },
    },
    tailGain: { outdoor: 0.36, indoor: 0.4 },
    gain: { local: 1.1, near: 1.18, far: 3.03 },
  },
  // .357 Magnum from a four-inch barrel: a pistol's size and a rifle's blast: a boom in the low mids with a hard edge, and a tail no 9 mm has.
  revolver: {
    seconds: 0.38,
    front: { ms: [0.4, 0.52], gain: 1.55 },
    snap: { hz: [2100, 2700], tau: [0.002, 0.0028], gain: 0.9 },
    crack: { hz: [2400, 3000], q: 0.8, tau: [0.007, 0.0095], gain: 0.75 },
    body: [
      { hz: [520, 680], q: 0.8, tau: [0.024, 0.03], gain: 1.2 },
      { hz: [1150, 1450], q: 0.95, tau: [0.012, 0.016], gain: 0.75 },
    ],
    ring: { f0: [330, 370], f1: [250, 280], tau: 0.02, gain: 0.2 },
    low: { f0: [150, 168], f1: [78, 88], glide: 0.026, tau: 0.055, gain: 0.6, boomHz: 220, boomTau: 0.06, boom: 0.35 },
    sub: { f0: 74, f1: 46, tau: 0.08, gain: 0.14, carry: 0.15 },
    drive: 2.2,
    bodyLevel: 0.68,
    squash: 1,
    hp: 40,
    mech: { seconds: 0.2, draw: mechRevolver, gain: 0.24 },
    tail: {
      outdoor: { seconds: 0.7, tau: 0.1, bright: [4200, 800, 0.16], hp: 150, slaps: 4, window: [0.03, 0.26], slapGain: 0.5, slapHz: [1200, 2800], mid: { hz: 600, gain: 0.3 }, roll: 0.36 },
      indoor: { seconds: 0.6, tau: 0.085, bright: [5000, 800, 0.1], hp: 90, slaps: 15, window: [0.003, 0.05], slapGain: 0.42, slapHz: [1800, 5000], boom: { hz: 260, gain: 0.55 }, roll: 0.15 },
    },
    tailGain: { outdoor: 0.4, indoor: 0.42 },
    gain: { local: 1.15, near: 0.94, far: 1.94 },
  },
};

const WEAPONS = Object.keys(RECIPES) as WeaponId[];

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

/** The dry shot: body and low end saturated together, then the crack laid over them as the peak. */
function renderCore(rng: Rng, sr: number, r: Recipe, local: boolean): Float32Array[] {
  const dry = buffer(sr, r.seconds);
  for (const b of r.body) {
    const tau = between(rng, b.tau);
    noiseBurst(dry, sr, rng, { at: 0, attack: 0.0004, tau, gain: b.gain, mode: 'bandpass', freq: between(rng, b.hz), q: b.q, length: Math.min(r.seconds, tau * 8) });
  }
  if (r.ring) thump(dry, sr, { at: 0, f0: between(rng, r.ring.f0), f1: between(rng, r.ring.f1), glideTau: 0.01, attack: 0.0005, tau: r.ring.tau, gain: r.ring.gain });
  thump(dry, sr, { at: 0.0005, f0: between(rng, r.low.f0), f1: between(rng, r.low.f1), glideTau: r.low.glide, attack: 0.0015, tau: r.low.tau * (local ? 1.25 : 1), gain: r.low.gain * (local ? 1.2 : 0.8) });
  noiseBurst(dry, sr, rng, { at: 0.001, attack: 0.003, tau: r.low.boomTau * (local ? 1.25 : 1), gain: r.low.boom * (local ? 1.2 : 0.8), mode: 'lowpass', freq: r.low.boomHz, steep: true, length: Math.min(r.seconds - 0.01, r.low.boomTau * 9) });
  const sub = r.sub.gain * (local ? 1 : r.sub.carry);
  if (sub > 0) thump(dry, sr, { at: 0.001, f0: r.sub.f0, f1: r.sub.f1, glideTau: 0.04, attack: 0.002, tau: r.sub.tau, gain: sub });
  // Glue: soft saturation packs the body into one dense event, held under the crack.
  saturate(dry, r.drive);
  for (let i = 0; i < dry.length; i++) dry[i] = (dry[i] ?? 0) * r.bodyLevel;

  // The crack: a snap of high-passed noise and the presence band, pressed against the ceiling with the body so the first milliseconds are dense.
  noiseBurst(dry, sr, rng, { at: 0, attack: 0.0001, tau: between(rng, r.snap.tau), gain: r.snap.gain, mode: 'highpass', freq: between(rng, r.snap.hz), steep: true, length: 0.02 });
  const crackTau = between(rng, r.crack.tau);
  noiseBurst(dry, sr, rng, { at: 0.0003, attack: 0.0002, tau: crackTau, gain: r.crack.gain, mode: 'bandpass', freq: between(rng, r.crack.hz), q: r.crack.q, length: crackTau * 8 });
  saturate(dry, r.squash);
  // The muzzle blast's N-wave on top of it all: instant rise, linear fall through zero. It is the shot's peak.
  const nN = Math.max(3, Math.round(between(rng, r.front.ms) * 0.001 * sr));
  // Someone else's shot reaches you through your ears' own filtering, which blunts so short a front: it starts taller.
  const front = r.front.gain * (local ? 1 : (r.front.away ?? AWAY_FRONT));
  for (let i = 0; i < nN; i++) dry[i] = (dry[i] ?? 0) + front * (1 - (2 * i) / nN);

  hp(dry, sr, r.hp);

  // The ground's reflection of the shot's first tenth of a second, darker; the lows are too long a wave to come back as a separate arrival.
  const refl = dry.slice(0, Math.min(dry.length, Math.round(0.12 * sr)));
  hp(lp(refl, sr, 3500), sr, 300);
  fadeEdges(refl, sr, 0, 0.02);
  const out: Float32Array[] = [];
  for (let c = 0; c < (local ? 2 : 1); c++) {
    const ch = Float32Array.from(dry);
    mix(ch, refl, sr, c === 0 ? 0.0046 : 0.0063, local ? 0.24 : 0.3);
    // Decorrelated air so the first-person shot has width without smearing the transient.
    if (local) noiseBurst(ch, sr, rng, { at: 0.002, attack: 0.002, tau: Math.min(0.03, r.seconds / 8), gain: 0.1, mode: 'bandpass', freq: rng.range(800, 1200), q: 0.6, length: Math.min(0.2, r.seconds * 0.8) });
    out.push(ch);
  }
  return finishChannels(out, sr, 0);
}

function renderMech(rng: Rng, sr: number, r: Recipe): Float32Array[] {
  const m = buffer(sr, r.mech.seconds);
  r.mech.draw(m, sr, rng);
  return finishChannels([m], sr, 200, 0.01);
}

/**
 * What the place gives back, in stereo: discrete reflections and a diffuse decay, each side
 * its own. Dull enough to render at half the rate and stretch.
 */
function renderTail(rng: Rng, fullRate: number, t: TailShape): Float32Array[] {
  const sr = fullRate / 2;
  const n = Math.round(t.seconds * sr);
  // The decay, once for both sides: a quick swell, then dying away (unevenly, as echoes do); the lows hang on a little longer.
  const rise = Math.min(0.05, t.window[0] + 0.01);
  const roll = wobble(rng, t.seconds, 0.06, t.roll);
  const decay = new Float32Array(n);
  const slow = new Float32Array(n);
  const k = Math.exp(-1 / (t.tau * sr));
  const kSlow = Math.exp(-1 / (t.tau * 1.2 * sr));
  for (let i = 0, e = 1, eSlow = 1; i < n; i++, e *= k, eSlow *= kSlow) {
    const s = i / sr;
    const up = Math.min(1, (s / rise) ** 2);
    decay[i] = up * e * roll(s);
    slow[i] = up * eSlow;
  }
  /** `band` of the side's noise under an envelope, at `gain` (of its own peak). */
  const layer = (out: Float32Array, band: Float32Array, envelope: Float32Array, gain: number): void => {
    let top = 0;
    for (let i = 0; i < n; i++) {
      const v = (band[i] ?? 0) * (envelope[i] ?? 0);
      band[i] = v;
      if (Math.abs(v) > top) top = Math.abs(v);
    }
    mix(out, band, sr, 0, gain / (top || 1));
  };
  const channels = [0, 1].map(() => {
    const out = new Float32Array(n);
    const noise = white(sr, t.seconds, rng).subarray(0, n);
    layer(out, lp(Float32Array.from(noise), sr, (s) => t.bright[1] + (t.bright[0] - t.bright[1]) * Math.exp(-s / t.bright[2]), 0.6), decay, 1);
    if (t.mid) layer(out, hp(lp(Float32Array.from(noise), sr, t.mid.hz * 1.5, 0.8), sr, t.mid.hz * 0.6, 0.8), decay, t.mid.gain);
    if (t.boom) layer(out, lp(lp(Float32Array.from(noise), sr, t.boom.hz, 0.8), sr, t.boom.hz, 0.7), slow, t.boom.gain);
    // The slaps: the shot coming back off a wall, smeared and darker the later it arrives.
    for (const at of scatter(rng, t.slaps, t.window[0], t.window[1], 1.3)) {
      const late = (at - t.window[0]) / Math.max(1e-6, t.window[1] - t.window[0]);
      const tau = 0.006 + 0.012 * late;
      noiseBurst(out, sr, rng, { at, attack: 0.001, tau, gain: t.slapGain * rng.range(0.5, 1) * Math.exp(-at / (t.tau * 2.5)), mode: 'bandpass', freq: between(rng, t.slapHz) * (1 - 0.5 * late), q: 0.6, length: 0.001 + tau * 5 });
    }
    // Gentle glue on dense indoor reflections so a single early slap spike doesn't push down the room body when normalized.
    if (t.slaps >= 12) saturate(out, 1.45);
    return out;
  });
  return finishChannels(channels.map((ch) => upsample(ch, Math.round(t.seconds * fullRate))), fullRate, t.hp, Math.min(0.08, t.seconds * 0.2));
}

/**
 * A gun's caliber family as heard from far off (ticket 72): distinct distant
 * crack/thump separation across pistol, SMG, AR, DMR, sniper, and shotgun so
 * every firefight can be read by ear past ~60 m.
 */
export type FarFamily = 'pistol' | 'smg' | 'rifle' | 'dmr' | 'sniper' | 'shotgun';

export const FAR_FAMILY: Readonly<Record<WeaponId, FarFamily>> = {
  pistol: 'pistol',
  revolver: 'pistol',
  smg: 'smg',
  m4a1: 'rifle',
  burst: 'rifle',
  lmg: 'rifle',
  dmr: 'dmr',
  sniper: 'sniper',
  shotgun: 'shotgun',
};

const FAR_SHAPE: Readonly<Record<FarFamily, { seconds: number; front: number; crack: number; band: number; bang: number; thump: number; roll: number; echoes: number; spread: number; dark: number }>> = {
  pistol: { seconds: 0.58, front: 0.65, crack: 0, band: 760, bang: 0.72, thump: 128, roll: 0.06, echoes: 2, spread: 0.14, dark: 3000 },
  smg: { seconds: 0.68, front: 0.78, crack: 0.12, band: 630, bang: 0.82, thump: 106, roll: 0.085, echoes: 3, spread: 0.19, dark: 2700 },
  rifle: { seconds: 1.0, front: 0.82, crack: 0.36, band: 450, bang: 1.0, thump: 84, roll: 0.16, echoes: 4, spread: 0.35, dark: 2300 },
  dmr: { seconds: 1.24, front: 0.68, crack: 0.66, band: 365, bang: 1.05, thump: 68, roll: 0.21, echoes: 5, spread: 0.48, dark: 2100 },
  sniper: { seconds: 1.48, front: 0.52, crack: 0.96, band: 310, bang: 1.05, thump: 56, roll: 0.26, echoes: 6, spread: 0.64, dark: 1950 },
  shotgun: { seconds: 1.14, front: 0.42, crack: 0, band: 270, bang: 1.28, thump: 54, roll: 0.22, echoes: 4, spread: 0.42, dark: 1400 },
};

export function renderFar(rng: Rng, sr: number, family: FarFamily = 'rifle'): Float32Array[] {
  const f = FAR_SHAPE[family];
  const dry = buffer(sr, f.seconds);
  // A supersonic round's own crack outruns the muzzle's report: a sharp tick ahead of the boom.
  const lead = f.crack > 0 ? rng.range(0.06, 0.1) : 0;
  if (f.crack > 0) {
    const n = Math.round(0.0006 * sr);
    for (let i = 0; i < n; i++) dry[i] = (dry[i] ?? 0) + f.crack * (1 - (2 * i) / n);
    noiseBurst(dry, sr, rng, { at: 0, attack: 0.0001, tau: 0.002, gain: f.crack * 0.6, mode: 'highpass', freq: 2500, length: 0.02 });
  }
  const nN = Math.round(0.0013 * sr);
  const at0 = Math.round(lead * sr);
  for (let i = 0; i < nN; i++) dry[at0 + i] = (dry[at0 + i] ?? 0) + f.front * (1 - (2 * i) / nN);
  noiseBurst(dry, sr, rng, { at: lead, attack: 0.002, tau: rng.range(0.03, 0.04), gain: f.bang, mode: 'bandpass', freq: f.band * rng.range(0.85, 1.2), q: 0.7, length: 0.25 });
  thump(dry, sr, { at: lead + 0.001, f0: f.thump * rng.range(0.95, 1.1), f1: f.thump * 0.55, glideTau: 0.03, attack: 0.003, tau: 0.06, gain: 0.8 });
  noiseBurst(dry, sr, rng, { at: lead + 0.005, attack: 0.012, tau: f.roll * rng.range(0.9, 1.1), gain: 0.5, mode: 'lowpass', freq: 260, steep: true, length: f.seconds - lead - 0.05 });
  // The echoes off the island: darker, later and fainter each time.
  const echoes = Float32Array.from(dry);
  lp(echoes, sr, 1200);
  for (let i = 0; i < f.echoes; i++) mix(dry, echoes, sr, lead + rng.range(0.015, f.spread) * (1 + i * 0.4), rng.range(0.2, 0.36) / (1 + i * 0.35));
  lp(dry, sr, f.dark);
  saturate(dry, 1.4);
  return finishChannels([dry], sr, 30);
}

const FAR_START = 40;
const FAR_FULL = 110;
/**
 * Shots are sent to everyone within hearing range (400 m on the island) and no
 * farther, so the far shot fades out over its last stretch rather than
 * stopping dead at the edge.
 */
export const HEARD_EDGE = WIDE_MAP.relevance?.hearing ?? 400;
const EDGE_FADE = 80;

/** How much of a shot is left `distance` m off at the hearing range's edge: 1 well inside it, 0 at the edge. */
export function edgeFade(distance: number): number {
  return Math.min(1, Math.max(0, (HEARD_EDGE - distance) / EDGE_FADE));
}

const FAMILIES: readonly FarFamily[] = ['pistol', 'smg', 'rifle', 'dmr', 'sniper', 'shotgun'];
const ENVIRONMENTS: readonly Environment[] = ['outdoor', 'indoor'];

const id = {
  local: (w: WeaponId) => `gunshot/${w}/local`,
  near: (w: WeaponId) => `gunshot/${w}/near`,
  mech: (w: WeaponId) => `gunshot/${w}/mech`,
  tail: (w: WeaponId, e: Environment) => `gunshot/${w}/tail/${e}`,
  far: (family: FarFamily) => `gunshot/far/${family}`,
};

const render = {
  local: (w: WeaponId) => (rng: Rng, sr: number) => renderCore(rng, sr, RECIPES[w], true),
  near: (w: WeaponId) => (rng: Rng, sr: number) => renderCore(rng, sr, RECIPES[w], false),
  mech: (w: WeaponId) => (rng: Rng, sr: number) => renderMech(rng, sr, RECIPES[w]),
  tail: (w: WeaponId, e: Environment) => (rng: Rng, sr: number) => renderTail(rng, sr, RECIPES[w].tail[e]),
  // What is left by then is dull: rendered at half the rate and stretched.
  far: (family: FarFamily) => (rng: Rng, sr: number) => renderFar(rng, sr / 2, family).map((ch) => upsample(ch, ch.length * 2)),
};

/** Someone else's shot is more of the place and less of the gun than your own: its tail is this much louder against it. */
const AWAY_TAIL = 1.25;
/** The slowest a shot is ever played: its jitter's low end. */
const SLOWEST = 0.98;
/** How long a near shot of `w` rings in `e` (s): the longest of its layers. */
const nearLength = (w: WeaponId, e: Environment): number => Math.max(RECIPES[w].seconds, RECIPES[w].mech.seconds, RECIPES[w].tail[e].seconds) / SLOWEST;

/**
 * What a muzzle device does to a shot (ticket 19), heard by everyone: a
 * suppressor takes the crack off (a low-pass), drops the shot, and its far
 * report fades at half the distance, as bots hear it; a compensator throws
 * the blast sideways, harsher and louder, carrying a quarter farther.
 */
const DEVICE: Readonly<Record<MuzzleId, { readonly gain: number; readonly reach: number; readonly cutoff: number | null; readonly shelf: number }>> = {
  suppressor: { gain: 0.42, reach: STATS.attachments.suppressor.hearing.value, cutoff: 2400, shelf: 0 },
  compensator: { gain: 1.22, reach: STATS.attachments.compensator.hearing.value, cutoff: null, shelf: 3 },
};

export function gunshotVoice(): Voice & VoiceExtras {
  return {
    /** The longest any shot rings: the .308's tail outdoors, or the far sniper's. */
    duration: Math.max(FAR_SHAPE.sniper.seconds / SLOWEST, ...WEAPONS.flatMap((w) => ENVIRONMENTS.map((e) => nearLength(w, e)))),
    /** A shot holds its slot for as long as its own tail rings: a pistol briefly, the .308 for well over a second. */
    lengthOf(p: VoiceParams) {
      const w = p.weapon ?? 'm4a1';
      const near = nearLength(w, p.environment === 'indoor' ? 'indoor' : 'outdoor');
      if (p.local === true || p.distance === undefined || p.distance <= FAR_START) return near;
      const far = FAR_SHAPE[FAR_FAMILY[w]].seconds / SLOWEST;
      return p.distance >= FAR_FULL ? far : Math.max(near, far);
    },
    warm(ctx: BaseAudioContext) {
      for (const task of this.warmTasks?.(ctx) ?? []) task();
    },
    /**
     * The first task is the one the sound system runs inside the press that unlocks it: your own shot with the
     * first gun, and no more than that, because with no worker's samples in hand each bank is rendered there and
     * then. The other guns' own shots come next, before anything else is warmed.
     */
    warmTasks(ctx: BaseAudioContext) {
      const kit = kitFor(ctx);
      const own = (w: WeaponId) => () => {
        kit.bank(id.local(w), LOCAL_VARIANTS, render.local(w));
        kit.bank(id.mech(w), MECH_VARIANTS, render.mech(w));
        for (const e of ENVIRONMENTS) kit.bank(id.tail(w, e), TAIL_VARIANTS, render.tail(w, e));
      };
      return [
        ...WEAPONS.map(own),
        ...WEAPONS.map((w) => () => void kit.bank(id.near(w), NEAR_VARIANTS, render.near(w))),
        ...FAMILIES.map((family) => () => void kit.bank(id.far(family), FAR_VARIANTS, render.far(family))),
      ];
    },
    play(ctx: AudioContext, out: AudioNode, params: SoundParams, startTime: number) {
      const p = params as VoiceParams;
      const kit = kitFor(ctx);
      const t = Math.max(startTime, ctx.currentTime);
      const w = p.weapon ?? 'm4a1';
      const r = RECIPES[w];
      const e: Environment = p.environment === 'indoor' ? 'indoor' : 'outdoor';
      // Per-shot jitter shared by every layer of this shot so they stay phase-locked.
      const rate = 1 + jit(0.02);
      const device = p.muzzle ? DEVICE[p.muzzle] : null;
      const shotGain = dbToGain(jit(1)) * (device?.gain ?? 1);

      // One tone filter per shot: random high-shelf tilt so consecutive shots differ in colour.
      const tone = ctx.createBiquadFilter();
      tone.type = 'highshelf';
      tone.frequency.value = 2800;
      tone.gain.value = -1.75 + Math.random() * 3.5 + (device?.shelf ?? 0);
      const bus = ctx.createGain();
      bus.gain.value = shotGain;
      // A suppressor's shot through a low-pass: a thud and a hiss, not a crack.
      const dull = device?.cutoff ? ctx.createBiquadFilter() : null;
      if (dull) {
        dull.type = 'lowpass';
        dull.frequency.value = device!.cutoff!;
        dull.Q.value = 0.5;
        tone.connect(dull).connect(bus).connect(out);
      } else tone.connect(bus).connect(out);

      const layers: Array<{ buffer: AudioBuffer; gain: number; delay: number }> = [];
      const local = p.local === true || p.distance === undefined;
      if (local) {
        layers.push({ buffer: kit.pick(id.local(w), LOCAL_VARIANTS, render.local(w)), gain: r.gain.local, delay: 0 });
        layers.push({ buffer: kit.pick(id.mech(w), MECH_VARIANTS, render.mech(w)), gain: r.gain.local * r.mech.gain, delay: Math.random() * 0.003 });
        layers.push({ buffer: kit.pick(id.tail(w, e), TAIL_VARIANTS, render.tail(w, e)), gain: r.gain.local * r.tailGain[e], delay: 0 });
      } else {
        // A device moves where the shot fades: a suppressed shot 100 m off sounds as a plain one 200 m off.
        const d = (p.distance ?? 0) / (device?.reach ?? 1);
        const far = Math.min(1, Math.max(0, (d - FAR_START) / (FAR_FULL - FAR_START)));
        const nearGain = Math.cos((far * Math.PI) / 2);
        const farGain = Math.sin((far * Math.PI) / 2) * edgeFade(d);
        if (nearGain > 0.01) {
          layers.push({ buffer: kit.pick(id.near(w), NEAR_VARIANTS, render.near(w)), gain: r.gain.near * nearGain, delay: 0 });
          layers.push({ buffer: kit.pick(id.tail(w, e), TAIL_VARIANTS, render.tail(w, e)), gain: r.gain.near * r.tailGain[e] * AWAY_TAIL * nearGain, delay: 0 });
        }
        // The action is heard only from a shooter a few metres off.
        if (d < 12) layers.push({ buffer: kit.pick(id.mech(w), MECH_VARIANTS, render.mech(w)), gain: r.gain.near * r.mech.gain * 0.5 * (1 - d / 12), delay: 0 });
        const family = FAR_FAMILY[w];
        if (farGain > 0.01) layers.push({ buffer: kit.pick(id.far(family), FAR_VARIANTS, render.far(family)), gain: r.gain.far * farGain, delay: 0 });
      }

      let remaining = layers.length;
      const releaseBus = (): void => {
        remaining--;
        if (remaining <= 0) {
          tone.disconnect();
          dull?.disconnect();
          bus.disconnect();
        }
      };
      for (const layer of layers) {
        const src = ctx.createBufferSource();
        src.buffer = layer.buffer;
        src.playbackRate.value = rate;
        const g = ctx.createGain();
        g.gain.value = layer.gain;
        src.connect(g).connect(tone);
        cleanupOnEnd(src, [src, g]);
        const inner = src.onended;
        src.onended = (ev) => {
          inner?.call(src, ev);
          releaseBus();
        };
        src.start(t + layer.delay);
      }
      if (layers.length === 0) releaseBus();
    },
  };
}
