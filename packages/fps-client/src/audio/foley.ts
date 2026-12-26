/** Body foley: footsteps per material and movement, jump, land, slide, mantle, prone, crouch. */
import { bp, buffer, crackle, finish, hp, lp, mix, modes, noiseBurst, normalize, scatter, shape, thump, white, wobble, type Rng } from './dsp';
import { cloth, rattle, thud } from './parts';
import { synthVoice, unit } from './synth-voice';
import { MATERIALS as ALL_MATERIALS } from '@duty-shooter/fps-core';
import type { SurfaceMaterial, Voice, VoiceExtras, VoiceParams } from './types';

const MATERIALS: readonly SurfaceMaterial[] = ALL_MATERIALS;

/** One foot contact (heel or toe) on a surface. `hard` = sprint strike, else walk/crouch. */
function contact(dst: Float32Array, sr: number, rng: Rng, at: number, material: SurfaceMaterial, hard: boolean, amp: number): void {
  const h = hard ? 1 : 0.6;
  switch (material) {
    case 'concrete': {
      noiseBurst(dst, sr, rng, { at, attack: 0.0001, tau: 0.0012, gain: amp * 0.6 * h, mode: 'highpass', freq: 2200, length: 0.01 });
      noiseBurst(dst, sr, rng, { at, attack: 0.0005, tau: hard ? 0.01 : 0.013, gain: amp, mode: 'bandpass', freq: rng.range(350, 480), q: 1 });
      // Scuff / grit of the sole dragging.
      noiseBurst(dst, sr, rng, { at: at + 0.004, attack: 0.008, tau: hard ? 0.02 : 0.03, gain: amp * 0.25, mode: 'bandpass', freq: rng.range(2200, 3000), q: 0.6 });
      const g = crackle(sr, 0.08, rng, hard ? 500 : 250, (t) => Math.exp(-t / 0.025));
      hp(g, sr, 2500);
      normalize(g, 1);
      mix(dst, g, sr, at, amp * 0.18);
      break;
    }
    case 'metal': {
      noiseBurst(dst, sr, rng, { at, attack: 0.0001, tau: 0.001, gain: amp * 0.5 * h, mode: 'highpass', freq: 3000, length: 0.008 });
      noiseBurst(dst, sr, rng, { at, attack: 0.0005, tau: 0.01, gain: amp * 0.8, mode: 'bandpass', freq: rng.range(260, 340), q: 1 });
      const b = rng.range(380, 460);
      modes(dst, sr, at, [b, b * 2.32, b * 3.8, b * 5.1, b * 6.9], [0.5, 0.35, 0.3, 0.2, 0.15], [0.12, 0.09, 0.06, 0.04, 0.03], amp * 0.6 * h);
      break;
    }
    case 'wood': {
      const b = rng.range(165, 200);
      modes(dst, sr, at, [b, b * 1.9, b * 2.7], [1, 0.5, 0.3], [0.03, 0.02, 0.015], amp * 0.7);
      noiseBurst(dst, sr, rng, { at, attack: 0.0003, tau: 0.008, gain: amp * 0.6, mode: 'bandpass', freq: rng.range(550, 700), q: 2 });
      thump(dst, sr, { at, f0: 130, f1: 105, glideTau: 0.01, attack: 0.001, tau: 0.025, gain: amp * 0.5 });
      noiseBurst(dst, sr, rng, { at, attack: 0.0001, tau: 0.0009, gain: amp * 0.35 * h, mode: 'highpass', freq: 2500, length: 0.008 });
      break;
    }
    case 'dirt':
    case 'grass': {
      const grass = material === 'grass';
      const c = crackle(sr, 0.14, rng, grass ? 1800 : 2600, (t) => (t < 0.005 ? t / 0.005 : Math.exp(-(t - 0.005) / (hard ? 0.03 : 0.04))));
      bp(c, sr, grass ? 3200 : rng.range(1500, 2600), 0.7);
      if (grass) lp(c, sr, 5000);
      normalize(c, 1);
      mix(dst, c, sr, at, amp * (grass ? 0.55 : 0.75));
      noiseBurst(dst, sr, rng, { at, attack: 0.002, tau: 0.015, gain: amp * 0.6, mode: 'lowpass', freq: 260, steep: true });
      if (grass) noiseBurst(dst, sr, rng, { at, attack: 0.015, tau: 0.04, gain: amp * 0.45, mode: 'bandpass', freq: 3500, q: 0.5 });
      break;
    }
    case 'glass': {
      noiseBurst(dst, sr, rng, { at, attack: 0.0005, tau: 0.01, gain: amp * 0.6, mode: 'bandpass', freq: 420, q: 1 });
      const c = crackle(sr, 0.12, rng, 3500, (t) => Math.exp(-t / 0.03));
      hp(c, sr, 3000);
      normalize(c, 1);
      mix(dst, c, sr, at, amp * 0.6);
      for (const t of scatter(rng, hard ? 7 : 4, 0, 0.06, 1.5)) {
        const f = rng.range(3000, 7000);
        modes(dst, sr, at + t, [f, f * 1.41, f * 2.03], [1, 0.5, 0.3], [rng.range(0.015, 0.04), 0.012, 0.008], amp * rng.range(0.1, 0.25));
      }
      break;
    }
    case 'brick': {
      // Concrete's cousin: a lower, rougher knock with more grit between the courses.
      noiseBurst(dst, sr, rng, { at, attack: 0.0001, tau: 0.0012, gain: amp * 0.45 * h, mode: 'highpass', freq: 1800, length: 0.01 });
      noiseBurst(dst, sr, rng, { at, attack: 0.0006, tau: hard ? 0.012 : 0.015, gain: amp, mode: 'bandpass', freq: rng.range(280, 380), q: 0.9 });
      const g = crackle(sr, 0.09, rng, hard ? 900 : 500, (t) => Math.exp(-t / 0.03));
      bp(g, sr, 2000, 0.6);
      normalize(g, 1);
      mix(dst, g, sr, at, amp * 0.3);
      break;
    }
    case 'asphalt': {
      // A soft-soled slap on a slightly gritty, dead surface.
      noiseBurst(dst, sr, rng, { at, attack: 0.0004, tau: hard ? 0.009 : 0.012, gain: amp, mode: 'bandpass', freq: rng.range(300, 420), q: 0.8 });
      noiseBurst(dst, sr, rng, { at, attack: 0.0001, tau: 0.001, gain: amp * 0.35 * h, mode: 'highpass', freq: 2000, length: 0.008 });
      const g = crackle(sr, 0.1, rng, hard ? 1400 : 800, (t) => Math.exp(-t / 0.035));
      hp(g, sr, 1800);
      lp(g, sr, 6000);
      normalize(g, 1);
      mix(dst, g, sr, at, amp * 0.28);
      break;
    }
    case 'gravel': {
      // Stones grinding under the sole: a dense, long crunch over a low thud.
      const c = crackle(sr, 0.2, rng, hard ? 5000 : 3600, (t) => (t < 0.006 ? t / 0.006 : Math.exp(-(t - 0.006) / (hard ? 0.045 : 0.06))));
      bp(c, sr, rng.range(2400, 3600), 0.6);
      normalize(c, 1);
      mix(dst, c, sr, at, amp * 0.85);
      for (const t of scatter(rng, hard ? 9 : 6, 0, 0.08, 1.3)) {
        const f = rng.range(1800, 4200);
        modes(dst, sr, at + t, [f, f * 1.6], [1, 0.4], [0.006, 0.004], amp * rng.range(0.08, 0.2));
      }
      noiseBurst(dst, sr, rng, { at, attack: 0.002, tau: 0.018, gain: amp * 0.55, mode: 'lowpass', freq: 240, steep: true });
      break;
    }
    case 'sand': {
      // A muffled, sliding hush with almost no attack.
      const c = crackle(sr, 0.16, rng, 2200, (t) => (t < 0.01 ? t / 0.01 : Math.exp(-(t - 0.01) / 0.05)));
      bp(c, sr, 1600, 0.5);
      lp(c, sr, 2600);
      normalize(c, 1);
      mix(dst, c, sr, at, amp * 0.5);
      noiseBurst(dst, sr, rng, { at, attack: 0.006, tau: 0.04, gain: amp * 0.35, mode: 'bandpass', freq: 900, q: 0.4 });
      noiseBurst(dst, sr, rng, { at, attack: 0.003, tau: 0.02, gain: amp * 0.5, mode: 'lowpass', freq: 200, steep: true });
      break;
    }
    case 'sheetMetal': {
      // Thin corrugated metal on a frame: a boomy, wobbling drum hit.
      noiseBurst(dst, sr, rng, { at, attack: 0.0001, tau: 0.0012, gain: amp * 0.5 * h, mode: 'highpass', freq: 2500, length: 0.008 });
      const b = rng.range(110, 150);
      modes(dst, sr, at, [b, b * 1.47, b * 2.21, b * 3.4, b * 5.3], [0.8, 0.6, 0.45, 0.3, 0.2], [0.16, 0.12, 0.08, 0.05, 0.03], amp * 0.7 * h);
      thump(dst, sr, { at, f0: 95, f1: 70, glideTau: 0.02, attack: 0.001, tau: 0.05, gain: amp * 0.5, vibrato: { rate: rng.range(9, 14), depth: 0.03 } });
      break;
    }
    case 'plastic': {
      // A hollow, light knock.
      const b = rng.range(520, 700);
      modes(dst, sr, at, [b, b * 1.8, b * 3.1], [1, 0.4, 0.2], [0.018, 0.01, 0.006], amp * 0.6);
      noiseBurst(dst, sr, rng, { at, attack: 0.0003, tau: 0.006, gain: amp * 0.6, mode: 'bandpass', freq: rng.range(900, 1300), q: 1.5 });
      noiseBurst(dst, sr, rng, { at, attack: 0.0001, tau: 0.0008, gain: amp * 0.3 * h, mode: 'highpass', freq: 3000, length: 0.006 });
      break;
    }
    case 'plaster': {
      noiseBurst(dst, sr, rng, { at, attack: 0.0006, tau: 0.015, gain: amp, mode: 'bandpass', freq: rng.range(220, 290), q: 0.8 });
      noiseBurst(dst, sr, rng, { at, attack: 0.0003, tau: 0.003, gain: amp * 0.4 * h, mode: 'lowpass', freq: 1500 });
      const g = crackle(sr, 0.08, rng, 400, (t) => Math.exp(-t / 0.03));
      lp(g, sr, 2500);
      normalize(g, 1);
      mix(dst, g, sr, at, amp * 0.2);
      break;
    }
  }
}

function renderStep(material: SurfaceMaterial, hard: boolean, rng: Rng, sr: number): Float32Array[] {
  const dst = buffer(sr, material === 'metal' || material === 'sheetMetal' ? 0.5 : 0.3);
  const gap = hard ? rng.range(0.025, 0.04) : rng.range(0.045, 0.07);
  contact(dst, sr, rng, 0, material, hard, 1);
  contact(dst, sr, rng, gap, material, hard, rng.range(0.45, 0.7));
  if (hard) rattle(dst, sr, rng, 0.004, 0.05, 2, 0.06); // gear jostle on a sprint stride
  if (!hard) lp(dst, sr, 5500);
  return [finish(dst, sr)];
}

/** A foot through shallow water: the plunge, a low gulp under it and the spray falling back. */
function renderWadeStep(hard: boolean, rng: Rng, sr: number): Float32Array[] {
  const dst = buffer(sr, 0.5);
  const body = hard ? 1 : 0.7;
  noiseBurst(dst, sr, rng, { at: 0, attack: 0.006, tau: hard ? 0.05 : 0.07, gain: body, mode: 'bandpass', freq: rng.range(650, 950), q: 0.7 });
  thump(dst, sr, { at: 0.004, f0: rng.range(170, 230), f1: 95, glideTau: 0.03, attack: 0.004, tau: 0.05, gain: 0.5 * body });
  const spray = crackle(sr, 0.4, rng, hard ? 2600 : 1600, (t) => (t < 0.03 ? t / 0.03 : Math.exp(-(t - 0.03) / 0.09)));
  bp(spray, sr, rng.range(2800, 4200), 0.5);
  normalize(spray, 1);
  mix(dst, spray, sr, 0.015, 0.5 * body);
  return [finish(dst, sr)];
}

/** Prone crawl: a slow fabric drag with a little ground grit and gear clinks. */
function renderProneStep(rng: Rng, sr: number): Float32Array[] {
  const dur = 0.5;
  const dst = buffer(sr, dur + 0.05);
  const n = white(sr, dur, rng);
  bp(n, sr, (t) => 900 + 500 * Math.sin((t / dur) * Math.PI), 0.45);
  const wob = wobble(rng, dur, 0.06, 0.4);
  const scratch = wobble(rng, dur, 0.008, 0.7);
  shape(n, sr, (t) => Math.sin(Math.PI * Math.min(1, t / dur)) ** 1.5 * wob(t) * Math.max(0, scratch(t)));
  normalize(n, 1);
  mix(dst, n, sr, 0, 1);
  const g = crackle(sr, dur, rng, 300, (t) => Math.sin(Math.PI * Math.min(1, t / dur)));
  bp(g, sr, 2200, 0.7);
  normalize(g, 1);
  mix(dst, g, sr, 0, 0.25);
  rattle(dst, sr, rng, 0.1, 0.3, 2, 0.12);
  return [finish(dst, sr)];
}

const FOOTSTEP_GAIN = {
  local: { walk: 0.16, sprint: 0.24, crouch: 0.07, prone: 0.12 },
  remote: { walk: 0.55, sprint: 0.75, crouch: 0.22, prone: 0.3 },
} as const;

export function footstepVoice(): Voice & VoiceExtras {
  const keys: string[] = ['prone', 'water/hard', 'water/soft'];
  for (const m of MATERIALS) keys.push(`${m}/hard`, `${m}/soft`);
  return synthVoice({
    id: 'footstep',
    variants: 5,
    keys,
    key(p: VoiceParams) {
      const mv = p.movement ?? 'walk';
      if (mv === 'prone') return 'prone';
      const hard = mv === 'sprint';
      return `${p.wading ? 'water' : (p.material ?? 'concrete')}/${hard ? 'hard' : 'soft'}`;
    },
    render(key, rng, sr) {
      if (key === 'prone') return renderProneStep(rng, sr);
      const [material, hardness] = key.split('/');
      if (material === 'water') return renderWadeStep(hardness === 'hard', rng, sr);
      return renderStep((material ?? 'concrete') as SurfaceMaterial, hardness === 'hard', rng, sr);
    },
    gain(p) {
      const mv = p.movement ?? 'walk';
      const table = p.local === true || p.position === undefined ? FOOTSTEP_GAIN.local : FOOTSTEP_GAIN.remote;
      return table[mv] * (p.intensity === undefined ? 1 : 0.5 + unit(p.intensity, 1) * 0.5);
    },
    rate(p) {
      return p.movement === 'crouch' ? 0.96 : 1;
    },
    lowpass(p) {
      return p.movement === 'crouch' ? 2500 : undefined;
    },
    rateJitter: 0.05,
    gainJitterDb: 1.5,
    duration: 0.55,
  });
}

export function jumpVoice(): Voice & VoiceExtras {
  return synthVoice({
    id: 'jump',
    variants: 4,
    keys: ['jump'],
    key: () => 'jump',
    render(_key, rng, sr) {
      const dst = buffer(sr, 0.35);
      cloth(dst, sr, rng, 0, 0.22, 1, 1500);
      rattle(dst, sr, rng, 0.01, 0.13, 4, 0.35);
      thud(dst, sr, rng, 0, { freq: 300, gain: 0.45, tau: 0.01 });
      return [finish(dst, sr)];
    },
    gain: (p) => (p.local === true || p.position === undefined ? 0.22 : 0.5),
    rateJitter: 0.04,
    gainJitterDb: 1,
    duration: 0.35,
  });
}

export function landVoice(): Voice & VoiceExtras {
  return synthVoice({
    id: 'land',
    variants: 4,
    keys: ['soft', 'hard'],
    key: (p) => (unit(p.intensity, 0.5) < 0.45 ? 'soft' : 'hard'),
    render(key, rng, sr) {
      const hard = key === 'hard';
      const dst = buffer(sr, 0.45);
      thud(dst, sr, rng, 0, { freq: hard ? 160 : 220, gain: 1, tau: hard ? 0.05 : 0.03, pitch: hard ? 55 : 75 });
      noiseBurst(dst, sr, rng, { at: 0, attack: 0.0002, tau: 0.004, gain: 0.35, mode: 'bandpass', freq: 1500, q: 0.8 });
      noiseBurst(dst, sr, rng, { at: 0.012, attack: 0.002, tau: 0.02, gain: 0.3, mode: 'bandpass', freq: 2600, q: 0.6 });
      rattle(dst, sr, rng, 0.005, hard ? 0.2 : 0.12, hard ? 7 : 4, hard ? 0.4 : 0.3);
      cloth(dst, sr, rng, 0, 0.18, 0.35, 1300);
      return [finish(dst, sr)];
    },
    gain(p) {
      const i = unit(p.intensity, 0.5);
      return (p.local === true || p.position === undefined ? 0.2 : 0.55) * (0.45 + 0.55 * i);
    },
    rate: (p) => 1.05 - 0.1 * unit(p.intensity, 0.5),
    rateJitter: 0.03,
    gainJitterDb: 1,
    duration: 0.5,
  });
}

export function slideVoice(): Voice & VoiceExtras {
  return synthVoice({
    id: 'slide',
    variants: 3,
    keys: ['slow', 'fast'],
    key: (p) => (unit(p.intensity, 0.7) >= 0.55 ? 'fast' : 'slow'),
    render(key, rng, sr) {
      const fast = key === 'fast';
      const dur = fast ? 0.68 : 0.56;
      const dst = buffer(sr, dur + 0.1);
      // Friction swoosh: band sweeps down as the slide slows.
      const n = white(sr, dur, rng);
      bp(n, sr, (t) => (fast ? 950 + 1950 * Math.exp(-t / 0.26) : 800 + 1400 * Math.exp(-t / 0.22)), 0.6);
      const wob = wobble(rng, dur, 0.01, 0.35);
      shape(n, sr, (t) => (t < 0.035 ? t / 0.035 : Math.max(0, 1 - ((t - 0.035) / (dur - 0.035)) ** 1.6)) * wob(t));
      normalize(n, 1);
      mix(dst, n, sr, 0, 1);
      // Velocity-scaled wind-rush across the ears: brighter and fuller on a fast sprint-slide.
      const wind = white(sr, dur, rng);
      bp(wind, sr, (t) => (fast ? 650 + 1750 * Math.exp(-t / 0.2) : 500 + 1000 * Math.exp(-t / 0.18)), 0.5);
      shape(wind, sr, (t) => (t < 0.05 ? t / 0.05 : Math.exp(-(t - 0.05) / (fast ? 0.22 : 0.16))));
      normalize(wind, 1);
      mix(dst, wind, sr, 0, fast ? 0.62 : 0.28);
      // Ground grit, denser and crisper at high speed, thinning out as momentum bleeds off.
      const g = crackle(sr, dur, rng, fast ? 2600 : 1500, (t) => Math.max(0, 1 - t / dur));
      lp(g, sr, fast ? 4800 : 3600);
      hp(g, sr, 700);
      normalize(g, 1);
      mix(dst, g, sr, 0, fast ? 0.48 : 0.28);
      // Body rumble and the initial knee-drop.
      noiseBurst(dst, sr, rng, { at: 0, attack: 0.025, tau: 0.25, gain: fast ? 0.42 : 0.3, mode: 'lowpass', freq: 210, steep: true, length: dur });
      thud(dst, sr, rng, 0, { freq: fast ? 200 : 230, gain: fast ? 0.6 : 0.42, tau: 0.028 });
      rattle(dst, sr, rng, 0.005, 0.16, fast ? 5 : 3, fast ? 0.3 : 0.2);
      cloth(dst, sr, rng, 0, 0.32, fast ? 0.48 : 0.35, 1650);
      return [finish(dst, sr)];
    },
    gain(p) {
      const i = unit(p.intensity, 0.7);
      const base = p.local === true || p.position === undefined ? 0.32 : 0.65;
      return base * (0.65 + 0.55 * i);
    },
    rate: (p) => 0.92 + 0.18 * unit(p.intensity, 0.7),
    rateJitter: 0.04,
    gainJitterDb: 1,
    duration: 0.78,
  });
}

export function mantleVoice(): Voice & VoiceExtras {
  return synthVoice({
    id: 'mantle',
    variants: 3,
    keys: ['mantle'],
    key: () => 'mantle',
    render(_key, rng, sr) {
      const dst = buffer(sr, 0.56);
      // Beat 1: two-hand gloved ledge-grab with low palm thump + concrete/surface grit.
      const grab = (at: number, g: number): void => {
        noiseBurst(dst, sr, rng, { at, attack: 0.0002, tau: 0.007, gain: g, mode: 'bandpass', freq: rng.range(1050, 1450), q: 0.7 });
        thump(dst, sr, { at, f0: 210, f1: 145, glideTau: 0.012, attack: 0.0008, tau: 0.014, gain: g * 0.65 });
      };
      grab(0, 1);
      grab(rng.range(0.065, 0.095), 0.78);
      cloth(dst, sr, rng, 0.02, 0.22, 0.52, 1350);
      // Beat 2: muscular push-off + knee/boot scuff up onto the ledge + heavier gear heave.
      const push = rng.range(0.24, 0.28);
      thump(dst, sr, { at: push, f0: 135, f1: 78, glideTau: 0.022, attack: 0.002, tau: 0.036, gain: 0.75 });
      noiseBurst(dst, sr, rng, { at: push + 0.015, attack: 0.006, tau: 0.045, gain: 0.55, mode: 'bandpass', freq: rng.range(1600, 2300), q: 0.6 });
      cloth(dst, sr, rng, push - 0.02, 0.24, 0.68, 1200);
      rattle(dst, sr, rng, push + 0.01, 0.18, 5, 0.35);
      return [finish(dst, sr)];
    },
    gain: (p) => (p.local === true || p.position === undefined ? 0.28 : 0.56),
    rateJitter: 0.04,
    gainJitterDb: 1,
    duration: 0.56,
  });
}

export function proneVoice(): Voice & VoiceExtras {
  return synthVoice({
    id: 'prone',
    variants: 3,
    keys: ['prone'],
    key: () => 'prone',
    render(_key, rng, sr) {
      const dst = buffer(sr, 0.55);
      thud(dst, sr, rng, 0, { freq: 180, gain: 1, tau: 0.04, pitch: 60 });
      thud(dst, sr, rng, rng.range(0.1, 0.14), { freq: 260, gain: 0.5, tau: 0.02 });
      cloth(dst, sr, rng, 0, 0.42, 0.55, 1200);
      rattle(dst, sr, rng, 0.01, 0.25, 6, 0.35);
      return [finish(dst, sr)];
    },
    gain: (p) => (p.local === true || p.position === undefined ? 0.25 : 0.5),
    rateJitter: 0.03,
    gainJitterDb: 1,
    duration: 0.55,
  });
}

export function crouchVoice(): Voice & VoiceExtras {
  return synthVoice({
    id: 'crouch',
    variants: 4,
    keys: ['crouch'],
    key: () => 'crouch',
    render(_key, rng, sr) {
      const dst = buffer(sr, 0.25);
      cloth(dst, sr, rng, 0, 0.18, 1, 1300);
      rattle(dst, sr, rng, 0.03, 0.1, 2, 0.25);
      return [finish(dst, sr)];
    },
    gain: (p) => (p.local === true || p.position === undefined ? 0.12 : 0.3),
    rateJitter: 0.05,
    gainJitterDb: 1.5,
    duration: 0.25,
  });
}
