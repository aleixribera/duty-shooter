/** Handling sounds of the v2 weapons and the frag: pump, bolt, shells, a feed cover, a cylinder, the pin, the throw, bounces and the blast. */
import { bp, buffer, finish, hp, lp, modes, noiseBurst, saturate, shape, thump, white } from './dsp';
import { clack, clink, cloth, scrape, thud, whoosh } from './parts';
import { synthVoice } from './synth-voice';
import { oneShot } from './weapon';
import type { Voice, VoiceExtras } from './types';

export const pumpRackVoice = (): Voice & VoiceExtras =>
  oneShot(
    'pumpRack',
    0.42,
    (dst, sr, rng) => {
      // Forend back: the action unlocks, slides, the empty hull flips out; forward: it slams home.
      clack(dst, sr, rng, 0, { noiseFreq: 1700, base: rng.range(900, 1050), gain: 0.7, tau: 0.02, body: 200 });
      scrape(dst, sr, rng, 0.01, 0.1, 0.55, 900, 1600);
      clack(dst, sr, rng, rng.range(0.11, 0.12), { noiseFreq: 1500, base: rng.range(800, 900), gain: 0.8, tau: 0.025, body: 180 });
      scrape(dst, sr, rng, 0.2, 0.08, 0.45, 1600, 1000);
      clack(dst, sr, rng, rng.range(0.28, 0.3), { noiseFreq: 2000, base: rng.range(1000, 1150), gain: 1, tau: 0.03, body: 220 });
    },
    { local: 0.5, remote: 0.65 },
  );

export const boltOpenVoice = (): Voice & VoiceExtras =>
  oneShot(
    'boltOpen',
    0.3,
    (dst, sr, rng) => {
      // Handle up off its lug, then the bolt drawn back to the stop.
      clack(dst, sr, rng, 0, { noiseFreq: 2600, base: rng.range(1700, 1900), gain: 0.6, tau: 0.012 });
      scrape(dst, sr, rng, 0.05, 0.14, 0.6, 1200, 2600);
      clack(dst, sr, rng, rng.range(0.19, 0.2), { noiseFreq: 2200, base: rng.range(1300, 1450), gain: 0.7, tau: 0.018 });
    },
    { local: 0.45, remote: 0.6 },
  );

export const boltCloseVoice = (): Voice & VoiceExtras =>
  oneShot(
    'boltClose',
    0.3,
    (dst, sr, rng) => {
      // Forward, stripping a round, and the handle locking down.
      scrape(dst, sr, rng, 0, 0.1, 0.55, 2400, 1300);
      clack(dst, sr, rng, rng.range(0.1, 0.11), { noiseFreq: 2000, base: rng.range(1100, 1250), gain: 0.85, tau: 0.025, body: 230 });
      clack(dst, sr, rng, rng.range(0.17, 0.19), { noiseFreq: 3000, base: rng.range(1900, 2100), gain: 0.6, tau: 0.01 });
    },
    { local: 0.45, remote: 0.6 },
  );

/** A belt-fed gun's feed cover: both latches squeezed, and the cover lifted on its hinge until it stands. */
export const coverOpenVoice = (): Voice & VoiceExtras =>
  oneShot(
    'coverOpen',
    0.5,
    (dst, sr, rng) => {
      clack(dst, sr, rng, 0, { noiseFreq: 2600, base: rng.range(1700, 1900), gain: 0.8, tau: 0.008 });
      clack(dst, sr, rng, rng.range(0.012, 0.02), { noiseFreq: 2400, base: rng.range(1500, 1700), gain: 0.6, tau: 0.008 });
      scrape(dst, sr, rng, 0.05, 0.2, 0.3, 1100, 1700);
      // The spent belt's last links fall off the tray as it comes up.
      for (let i = 0; i < 3; i++) clink(dst, sr, rng, rng.range(0.1, 0.3), rng.range(4200, 6000), rng.range(0.15, 0.3), 0.006);
      clack(dst, sr, rng, rng.range(0.3, 0.33), { noiseFreq: 1500, base: rng.range(900, 1000), gain: 0.5, tau: 0.02, body: 220 });
    },
    { local: 0.4, remote: 0.55 },
  );

/** The feed cover slapped down on the belt: a pressed-steel lid on a receiver, and both latches catching. */
export const coverShutVoice = (): Voice & VoiceExtras =>
  oneShot(
    'coverShut',
    0.34,
    (dst, sr, rng) => {
      const t = rng.range(0.085, 0.095);
      cloth(dst, sr, rng, 0, 0.09, 0.3, 1100);
      noiseBurst(dst, sr, rng, { at: t, attack: 0.0001, tau: 0.003, gain: 1.1, mode: 'bandpass', freq: rng.range(1300, 1600), q: 0.8, length: 0.03 });
      clack(dst, sr, rng, t, { noiseFreq: 1500, base: rng.range(760, 860), gain: 1, tau: 0.035, body: 170 });
      thud(dst, sr, rng, t, { freq: 230, gain: 0.6, tau: 0.014 });
      clack(dst, sr, rng, t + rng.range(0.012, 0.018), { noiseFreq: 3000, base: rng.range(2000, 2300), gain: 0.55, tau: 0.008 });
      for (let i = 0; i < 2; i++) clink(dst, sr, rng, t + rng.range(0.02, 0.08), rng.range(4400, 5800), 0.15, 0.006);
    },
    { local: 0.5, remote: 0.65 },
  );

/** A revolver's cylinder: the latch thumbed, the cylinder swung out on its crane, and the ejector rod struck, six cases falling on the ground. */
export const cylinderOpenVoice = (): Voice & VoiceExtras =>
  oneShot(
    'cylinderOpen',
    1.0,
    (dst, sr, rng) => {
      clink(dst, sr, rng, 0, rng.range(3000, 3400), 0.6, 0.004);
      const swing = rng.range(0.05, 0.07);
      scrape(dst, sr, rng, 0.02, swing, 0.25, 1800, 2400);
      clack(dst, sr, rng, swing + 0.03, { noiseFreq: 2200, base: rng.range(1400, 1550), gain: 0.6, tau: 0.012 });
      // The rod, about four tenths of a second after the latch (see cylinderReloadTrack), and the brass.
      const rod = rng.range(0.44, 0.47);
      scrape(dst, sr, rng, rod, 0.035, 0.5, 2600, 3600);
      clack(dst, sr, rng, rod + 0.035, { noiseFreq: 2800, base: rng.range(1900, 2100), gain: 0.8, tau: 0.008 });
      for (let i = 0; i < 6; i++) {
        const at = rod + rng.range(0.2, 0.42);
        const brass = rng.range(3300, 4400);
        modes(dst, sr, at, [brass, brass * 1.6, brass * 2.7], [1, 0.6, 0.3], [0.02, 0.012, 0.008], rng.range(0.14, 0.26));
        if (rng.next() < 0.6) modes(dst, sr, at + rng.range(0.05, 0.11), [brass * 1.04, brass * 1.66], [1, 0.5], [0.014, 0.009], rng.range(0.06, 0.12));
      }
    },
    { local: 0.4, remote: 0.55 },
  );

/** Six rounds off a speedloader: lined up on the chambers, the knob turned, and they drop home together. */
export const cylinderLoadVoice = (): Voice & VoiceExtras =>
  oneShot(
    'cylinderLoad',
    0.4,
    (dst, sr, rng) => {
      for (let i = 0; i < 3; i++) clink(dst, sr, rng, rng.range(0, 0.05), rng.range(3400, 4200), rng.range(0.2, 0.35), 0.005);
      scrape(dst, sr, rng, 0.03, 0.08, 0.35, 2400, 3100);
      const drop = rng.range(0.14, 0.16);
      clack(dst, sr, rng, drop - 0.02, { noiseFreq: 3200, base: rng.range(2300, 2600), gain: 0.5, tau: 0.005 });
      for (let i = 0; i < 6; i++) {
        const brass = rng.range(2600, 3200);
        modes(dst, sr, drop + rng.range(0, 0.018), [brass, brass * 1.55], [1, 0.5], [0.007, 0.004], rng.range(0.3, 0.5));
      }
      thud(dst, sr, rng, drop + 0.006, { freq: 700, gain: 0.3, tau: 0.005 });
      cloth(dst, sr, rng, 0.2, 0.16, 0.2, 1400);
    },
    { local: 0.4, remote: 0.55 },
  );

/** The cylinder pushed shut: the crane meeting the frame and the latch pin snapping into the recoil shield. */
export const cylinderShutVoice = (): Voice & VoiceExtras =>
  oneShot(
    'cylinderShut',
    0.22,
    (dst, sr, rng) => {
      const t = rng.range(0.03, 0.04);
      scrape(dst, sr, rng, 0, t, 0.25, 2300, 1700);
      clack(dst, sr, rng, t, { noiseFreq: 2300, base: rng.range(1450, 1650), gain: 1, tau: 0.016, body: 320 });
      clink(dst, sr, rng, t + rng.range(0.008, 0.012), rng.range(3100, 3500), 0.5, 0.005);
      const frame = rng.range(1500, 1700);
      modes(dst, sr, t, [frame, frame * 1.58, frame * 2.41], [1, 0.5, 0.3], [0.03, 0.02, 0.012], 0.18);
    },
    { local: 0.45, remote: 0.6 },
  );

export const shellInsertVoice = (): Voice & VoiceExtras =>
  oneShot(
    'shellInsert',
    0.2,
    (dst, sr, rng) => {
      // The thumb pushes a shell past the carrier into the tube.
      scrape(dst, sr, rng, 0, 0.05, 0.4, 1100, 1800);
      clack(dst, sr, rng, rng.range(0.05, 0.06), { noiseFreq: 1400, base: rng.range(700, 820), gain: 0.65, tau: 0.02 });
      clink(dst, sr, rng, rng.range(0.07, 0.08), rng.range(2400, 2800), 0.25, 0.006);
    },
    { local: 0.4, remote: 0.55, variants: 4 },
  );

export const grenadePinVoice = (): Voice & VoiceExtras =>
  oneShot(
    'grenadePin',
    0.3,
    (dst, sr, rng) => {
      // The ring pulled, the pin scraping out, a little ting.
      scrape(dst, sr, rng, 0, 0.06, 0.45, 2800, 3800);
      clink(dst, sr, rng, rng.range(0.06, 0.07), rng.range(3800, 4400), 0.5, 0.03);
      cloth(dst, sr, rng, 0.02, 0.15, 0.15, 1300);
    },
    { local: 0.4, remote: 0.55 },
  );

export const grenadeThrowVoice = (): Voice & VoiceExtras =>
  oneShot(
    'grenadeThrow',
    0.4,
    (dst, sr, rng) => {
      // The spoon flying off and the arm through the air.
      clink(dst, sr, rng, 0, rng.range(3000, 3500), 0.55, 0.012);
      whoosh(dst, sr, rng, 0.02, 0.3, 0.6, 300, 1400);
      cloth(dst, sr, rng, 0.0, 0.25, 0.25, 1100);
    },
    { local: 0.4, remote: 0.5 },
  );

export const grenadeBounceVoice = (): Voice & VoiceExtras =>
  oneShot(
    'grenadeBounce',
    0.25,
    (dst, sr, rng) => {
      // A heavy little lump of steel landing: a dull knock with some ring.
      thud(dst, sr, rng, 0, { freq: rng.range(700, 900), gain: 0.8, tau: 0.018 });
      clack(dst, sr, rng, 0.001, { noiseFreq: 1800, base: rng.range(1300, 1600), gain: 0.4, tau: 0.03 });
    },
    { local: 0.6, remote: 0.8, variants: 5 },
  );

const SMOKE_SECONDS = 4.5;

/** A smoke canister going: a dull pop as the cap blows, then a long breathy hiss that rises and dies away as it empties. */
export const smokePopVoice = (): Voice & VoiceExtras =>
  synthVoice({
    id: 'smokePop',
    variants: 2,
    keys: ['smokePop'],
    key: () => 'smokePop',
    render(_key, rng, sr) {
      const out = buffer(sr, SMOKE_SECONDS);
      thud(out, sr, rng, 0, { freq: rng.range(180, 230), gain: 0.9, tau: 0.03 });
      noiseBurst(out, sr, rng, { at: 0, attack: 0.0005, tau: 0.02, gain: 0.7, mode: 'bandpass', freq: 900, q: 0.8, length: 0.12 });
      const hiss = white(sr, SMOKE_SECONDS, rng);
      bp(hiss, sr, (t) => 2600 + 1400 * Math.exp(-t / 0.8) - 500 * Math.min(1, t / SMOKE_SECONDS), 0.6);
      hp(hiss, sr, 900);
      // In over a breath, full for a couple of seconds with a sputter in it, then out as the canister empties.
      shape(hiss, sr, (t) => {
        const swell = Math.min(1, t / 0.25);
        const tail = t < 2.4 ? 1 : Math.exp(-(t - 2.4) / 0.6);
        return 0.32 * swell * tail * (0.85 + 0.15 * Math.sin(t * 37 + Math.sin(t * 11) * 2));
      });
      for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (hiss[i] ?? 0);
      return [finish(out, sr, 0.45, 60)];
    },
    gain: (p) => (p.local === true || p.position === undefined ? 0.7 : 0.85),
    rateJitter: 0.05,
    gainJitterDb: 1,
    duration: SMOKE_SECONDS,
  });

const FLASH_SECONDS = 1.8;

/** A flash going off: a crack harder and brighter than a frag's, little body under it, and a slap back off the walls. */
export const flashBangVoice = (): Voice & VoiceExtras =>
  synthVoice({
    id: 'flashBang',
    variants: 2,
    keys: ['flashBang'],
    key: () => 'flashBang',
    render(_key, rng, sr) {
      const out = buffer(sr, FLASH_SECONDS);
      noiseBurst(out, sr, rng, { at: 0, attack: 0.0001, tau: 0.006, gain: 1.8, mode: 'highpass', freq: 2000, length: 0.05 });
      noiseBurst(out, sr, rng, { at: 0, attack: 0.0002, tau: 0.03, gain: 1.2, mode: 'bandpass', freq: rng.range(1100, 1500), q: 0.9, length: 0.25 });
      thump(out, sr, { at: 0.001, f0: rng.range(140, 170), f1: 60, glideTau: 0.03, attack: 0.001, tau: 0.08, gain: 0.8 });
      noiseBurst(out, sr, rng, { at: rng.range(0.12, 0.2), attack: 0.01, tau: 0.3, gain: 0.3, mode: 'lowpass', freq: 1400, length: 1.2 });
      saturate(out, 2.2);
      return [finish(out, sr, 0.65, 60)];
    },
    gain: (p) => (p.local === true || p.position === undefined ? 0.9 : 1),
    rateJitter: 0.04,
    gainJitterDb: 1,
    duration: FLASH_SECONDS,
  });

const BLAST_SECONDS = 3.0;

/** A frag going off: a hard crack, 38-55 Hz sub-bass pressure drop, chest-thumping boom, rolling shrapnel/debris tail, and echo. */
export const explosionVoice = (): Voice & VoiceExtras =>
  synthVoice({
    id: 'explosion',
    variants: 3,
    keys: ['explosion'],
    key: () => 'explosion',
    render(_key, rng, sr) {
      const out = buffer(sr, BLAST_SECONDS);
      // Initial supersonic crack and midrange blast punch.
      noiseBurst(out, sr, rng, { at: 0, attack: 0.0001, tau: 0.004, gain: 1.45, mode: 'highpass', freq: 1250, length: 0.03 });
      noiseBurst(out, sr, rng, { at: 0, attack: 0.0005, tau: 0.065, gain: 1.65, mode: 'bandpass', freq: rng.range(290, 440), q: 0.7, length: 0.55 });
      // Deep 38-55 Hz sub-bass pressure drop for visceral chest concussion.
      thump(out, sr, { at: 0.002, f0: rng.range(52, 55), f1: rng.range(38, 41), glideTau: 0.14, attack: 0.003, tau: 0.36, gain: 1.55 });
      // Upper-bass body punch bridging sub-bass to mid crack.
      thump(out, sr, { at: 0.001, f0: rng.range(84, 98), f1: 42, glideTau: 0.065, attack: 0.002, tau: 0.22, gain: 1.35 });
      noiseBurst(out, sr, rng, { at: 0.002, attack: 0.004, tau: 0.38, gain: 0.92, mode: 'lowpass', freq: 240, steep: true, length: 1.8 });
      // Rolling shrapnel zings & metallic fragment pings scattering outward (0.12 - 0.95 s).
      for (let i = 0; i < 8; i++) {
        const at = rng.range(0.11, 0.85);
        const f = rng.range(2400, 5600);
        modes(out, sr, at, [f, f * 1.52, f * 2.3], [1, 0.45, 0.2], [0.025, 0.014, 0.008], rng.range(0.08, 0.18));
      }
      // Dirt, gravel and debris pattering down over a rolling tail.
      const grit = white(sr, BLAST_SECONDS, rng);
      lp(grit, sr, 4800);
      hp(grit, sr, 500);
      shape(grit, sr, (t) => (t < 0.14 ? 0 : Math.exp(-(t - 0.14) / 0.68) * 0.22 * (0.45 + 0.55 * Math.sin(t * 78 + Math.sin(t * 19) * 3))));
      for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (grit[i] ?? 0);
      // The echo rolling off the surroundings.
      noiseBurst(out, sr, rng, { at: rng.range(0.24, 0.38), attack: 0.03, tau: 0.58, gain: 0.38, mode: 'lowpass', freq: 480, length: 2.1 });
      saturate(out, 1.55);
      return [finish(out, sr, 0.62, 22)];
    },
    gain: (p) => (p.local === true || p.position === undefined ? 0.9 : 1),
    rateJitter: 0.04,
    gainJitterDb: 1,
    duration: BLAST_SECONDS,
  });
