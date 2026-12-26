/** Non-positional UI feedback: hit / kill / headshot markers, the kill confirm and its Medal, Rank, Challenge and mode stings, and the damage-taken thump. */
import { GUN_GAME_LADDER_LENGTH, type PlayerId, type TeamId } from '@duty-shooter/fps-core';
import type { PresentedEvent } from '../session';
import { buffer, finish, lp, modes, noiseBurst, thump, type Rng } from './dsp';
import { synthVoice } from './synth-voice';
import type { SoundEventName, SoundParams, Voice, VoiceExtras } from './types';

/** The crisp, dry MW-style hit "tick": a high click with a tiny tonal body, ~30 ms. */
function tick(dst: Float32Array, sr: number, rng: Rng, heavy: boolean): void {
  noiseBurst(dst, sr, rng, { at: 0, attack: 0.0001, tau: heavy ? 0.002 : 0.0012, gain: 1, mode: heavy ? 'bandpass' : 'highpass', freq: heavy ? 2500 : 3500, q: 0.9, length: 0.015 });
  const f = heavy ? rng.range(1450, 1550) : rng.range(2650, 2750);
  modes(dst, sr, 0, [f, f * 2], [1, 0.4], [heavy ? 0.008 : 0.006, 0.003], 0.7, 0.0002);
  if (heavy) thump(dst, sr, { at: 0, f0: 180, f1: 120, glideTau: 0.01, attack: 0.0005, tau: 0.015, gain: 0.8 });
}

function marker(id: string, seconds: number, gain: number, draw: (dst: Float32Array, sr: number, rng: Rng) => void, hpHz = 80): Voice & VoiceExtras {
  return synthVoice({
    id,
    variants: 3,
    keys: [id],
    key: () => id,
    render(_key, rng, sr) {
      const dst = buffer(sr, seconds);
      draw(dst, sr, rng);
      return [finish(dst, sr, 0.5, hpHz)];
    },
    gain: () => gain,
    // UI feedback must be consistent: almost no jitter.
    rateJitter: 0.01,
    gainJitterDb: 0.3,
    duration: seconds,
  });
}

export const hitMarkerVoice = (): Voice & VoiceExtras => marker('hitMarker', 0.035, 0.38, (d, sr, rng) => tick(d, sr, rng, false));

/**
 * The kill confirm, in two parts: the heavy tick + subtle sub-bass thump the
 * moment the shot lands, then a short bright ping a few hundredths later that
 * says it was a kill. Dry and brief, so a second kill's confirm is heard apart
 * from the first's.
 */
export const killMarkerVoice = (): Voice & VoiceExtras =>
  marker(
    'killMarker',
    0.3,
    0.52,
    (d, sr, rng) => {
      tick(d, sr, rng, true);
      // Subtle sub-bass kill-confirm thump: tactile low-end weight without clipping or mud.
      thump(d, sr, { at: 0.002, f0: 96, f1: 48, glideTau: 0.025, attack: 0.001, tau: 0.055, gain: 0.55 });
      const f = rng.range(1740, 1780);
      modes(d, sr, 0.045, [f, f * 2, f * 3.01], [1, 0.38, 0.16], [0.075, 0.045, 0.022], 0.65, 0.0006);
    },
    40,
  );

/**
 * A kill through the head: crisp metallic/bone snap + subtle sub-bass confirm
 * thump, then the struck-bar high ping with crisp air over it so it cuts
 * cleanly over full-auto gunfire.
 */
export const headshotKillVoice = (): Voice & VoiceExtras =>
  marker(
    'headshotKill',
    0.45,
    0.54,
    (d, sr, rng) => {
      tick(d, sr, rng, false);
      // Crisp bone/metallic snap transient.
      noiseBurst(d, sr, rng, { at: 0.001, attack: 0.0001, tau: 0.0025, gain: 0.85, mode: 'bandpass', freq: rng.range(4600, 5600), q: 1.4, length: 0.014 });
      noiseBurst(d, sr, rng, { at: 0.002, attack: 0.0002, tau: 0.005, gain: 0.65, mode: 'bandpass', freq: rng.range(1750, 2050), q: 1.2, length: 0.02 });
      // Subtle sub-bass kill-confirm weight.
      thump(d, sr, { at: 0.003, f0: 102, f1: 50, glideTau: 0.026, attack: 0.001, tau: 0.06, gain: 0.58 });
      const b = rng.range(2610, 2660);
      // The top: a breath of air above 7 kHz on the ping's attack.
      noiseBurst(d, sr, rng, { at: 0.04, attack: 0.0002, tau: 0.006, gain: 0.62, mode: 'highpass', freq: 7000, length: 0.03 });
      modes(d, sr, 0.04, [b, b * 1.006, b * 2.76, b * 5.4], [1, 0.6, 0.4, 0.2], [0.16, 0.13, 0.07, 0.03], 0.68, 0.0004);
    },
    40,
  );

/**
 * Rapid multi-kill chime: a crisp ascending chord progression that steps up for
 * double (2), triple (3), and 4th+ (4) rapid kills without cluttering the mix.
 */
export const multiKillVoice = (): Voice & VoiceExtras => {
  const tiers: Readonly<Record<string, readonly number[]>> = {
    '2': [880, 1108.7],
    '3': [880, 1108.7, 1318.5],
    '4': [880, 1108.7, 1318.5, 1760],
  };
  return synthVoice({
    id: 'multiKill',
    variants: 2,
    keys: ['2', '3', '4'],
    key: (p) => {
      const k = p.intensity ?? 0.3;
      return k > 0.75 ? '4' : k > 0.45 ? '3' : '2';
    },
    render(key, _rng, sr) {
      const notes = tiers[key] ?? tiers['2']!;
      const dst = buffer(sr, 0.65);
      notes.forEach((f, i) => {
        const last = i === notes.length - 1;
        modes(dst, sr, i * 0.065, [f, f * 2, f * 3], [1, 0.35, 0.12], last ? [0.22, 0.11, 0.05] : [0.065, 0.03, 0.015], last ? 0.85 : 0.68, 0.0008);
      });
      return [finish(dst, sr, 0.5, 80)];
    },
    gain: () => 0.44,
    rateJitter: 0.008,
    gainJitterDb: 0.3,
    duration: 0.65,
  });
};

/** A Medal earned: three quick notes rising through a major chord, the last one left to ring. */
export const medalVoice = (): Voice & VoiceExtras =>
  marker('medal', 0.75, 0.36, (d, sr) => {
    modes(d, sr, 0, [880, 1760], [1, 0.3], [0.06, 0.03], 0.7, 0.001);
    modes(d, sr, 0.07, [1108.7, 2217.5], [1, 0.3], [0.06, 0.03], 0.7, 0.001);
    modes(d, sr, 0.14, [1318.5, 2637, 3955.5], [1, 0.35, 0.12], [0.2, 0.1, 0.05], 0.8, 0.001);
  });

/** A Rank crossed: four notes up an octave and a half, landing on an open fifth that holds. */
export const rankUpVoice = (): Voice & VoiceExtras =>
  marker('rankUp', 1.5, 0.4, (d, sr) => {
    const notes = [587.3, 784, 880, 1174.7];
    notes.forEach((f, i) => modes(d, sr, i * 0.09, [f, f * 2], [1, 0.3], [0.09, 0.04], 0.6, 0.002));
    modes(d, sr, 0.38, [1174.7, 1760, 2349.3, 3520], [1, 0.7, 0.3, 0.12], [0.42, 0.36, 0.2, 0.1], 0.75, 0.003);
  });

/** A Challenge completed: two notes a fourth apart, low then high, like a box being ticked. */
export const challengeDoneVoice = (): Voice & VoiceExtras =>
  marker('challengeDone', 0.6, 0.34, (d, sr) => {
    modes(d, sr, 0, [1174.7, 2349.3], [1, 0.25], [0.08, 0.03], 0.7, 0.002);
    modes(d, sr, 0.11, [1568, 3136], [1, 0.25], [0.18, 0.06], 0.8, 0.002);
  });

export const headshotMarkerVoice = (): Voice & VoiceExtras =>
  marker('headshotMarker', 0.4, 0.5, (d, sr, rng) => {
    tick(d, sr, rng, false);
    // Crisp metallic/bone snap so headshots cut cleanly over full-auto gunfire.
    noiseBurst(d, sr, rng, { at: 0.001, attack: 0.0001, tau: 0.0022, gain: 0.85, mode: 'bandpass', freq: rng.range(4800, 5800), q: 1.5, length: 0.012 });
    noiseBurst(d, sr, rng, { at: 0.002, attack: 0.0002, tau: 0.0045, gain: 0.6, mode: 'bandpass', freq: rng.range(1800, 2150), q: 1.2, length: 0.018 });
    // Metallic "clink": free-bar modes plus a slightly detuned twin for a helmet-like shimmer.
    const b = rng.range(3050, 3150);
    modes(d, sr, 0.002, [b, b * 1.006, b * 2.76, b * 5.4, b * 8.93], [1, 0.62, 0.42, 0.26, 0.12], [0.22, 0.18, 0.12, 0.06, 0.03], 0.62);
  });

/** A ping: two soft rising notes, a fifth apart, like a radio's call tone. */
export const pingVoice = (): Voice & VoiceExtras =>
  marker('ping', 0.4, 0.3, (d, sr) => {
    modes(d, sr, 0, [1320, 2640], [1, 0.25], [0.07, 0.03], 0.8, 0.002);
    modes(d, sr, 0.09, [1980, 3960], [1, 0.2], [0.12, 0.04], 0.8, 0.002);
  });

/** An enemy pinged: the same call, quicker and a step down, then once more: urgent without being an alarm. */
export const pingEnemyVoice = (): Voice & VoiceExtras =>
  marker('pingEnemy', 0.35, 0.34, (d, sr) => {
    modes(d, sr, 0, [1760, 3520], [1, 0.3], [0.05, 0.02], 0.8, 0.001);
    modes(d, sr, 0.07, [1320, 2640], [1, 0.3], [0.05, 0.02], 0.8, 0.001);
    modes(d, sr, 0.14, [1760, 3520], [1, 0.3], [0.08, 0.03], 0.8, 0.001);
  });

export const damageTakenVoice = (): Voice & VoiceExtras =>
  marker('damageTaken', 0.35, 0.5, (d, sr, rng) => {
    noiseBurst(d, sr, rng, { at: 0, attack: 0.002, tau: 0.04, gain: 1, mode: 'lowpass', freq: 200, steep: true });
    thump(d, sr, { at: 0, f0: 85, f1: 50, glideTau: 0.02, attack: 0.002, tau: 0.06, gain: 0.9 });
    noiseBurst(d, sr, rng, { at: 0, attack: 0.001, tau: 0.01, gain: 0.4, mode: 'bandpass', freq: 500, q: 1 });
    lp(d, sr, 800);
  });

/** Gun Game tier promotion: a crisp ascending two-note chime (A5 -> E6). */
export const gunLevelUpVoice = (): Voice & VoiceExtras =>
  marker('gunLevelUp', 0.48, 0.42, (d, sr) => {
    modes(d, sr, 0, [880, 1760], [1, 0.32], [0.07, 0.03], 0.72, 0.0008);
    modes(d, sr, 0.075, [1318.5, 2637, 3955.5], [1, 0.35, 0.12], [0.16, 0.08, 0.04], 0.85, 0.0008);
  });

/** Gun Game final gun reached: a bright three-note fanfare (A5 -> C#6 -> A6) with sparkle. */
export const gunLevelFinalVoice = (): Voice & VoiceExtras =>
  marker('gunLevelFinal', 0.75, 0.46, (d, sr, rng) => {
    modes(d, sr, 0, [880, 1760], [1, 0.3], [0.065, 0.03], 0.7, 0.0008);
    modes(d, sr, 0.075, [1108.7, 2217.5], [1, 0.32], [0.07, 0.03], 0.75, 0.0008);
    noiseBurst(d, sr, rng, { at: 0.15, attack: 0.0003, tau: 0.008, gain: 0.35, mode: 'highpass', freq: 6500, length: 0.03 });
    modes(d, sr, 0.15, [1760, 2637, 3520, 5280], [1, 0.48, 0.24, 0.1], [0.28, 0.18, 0.11, 0.05], 0.88, 0.0008);
  });

/** Gun Game melee demotion: a low descending thud with a dulled minor drop. */
export const gunLevelDownVoice = (): Voice & VoiceExtras =>
  marker('gunLevelDown', 0.48, 0.46, (d, sr, rng) => {
    thump(d, sr, { at: 0, f0: 210, f1: 88, glideTau: 0.06, attack: 0.001, tau: 0.12, gain: 0.9 });
    noiseBurst(d, sr, rng, { at: 0, attack: 0.001, tau: 0.02, gain: 0.45, mode: 'lowpass', freq: 600, length: 0.05 });
    modes(d, sr, 0.01, [330, 495], [1, 0.25], [0.065, 0.03], 0.55, 0.001);
    modes(d, sr, 0.095, [220, 311.1], [1, 0.3], [0.16, 0.08], 0.65, 0.001);
  });

/** Outposts zone captured: a clean, grounded confirmation chord (D5 + A5 + D6). */
export const zoneCapturedVoice = (): Voice & VoiceExtras =>
  marker('zoneCaptured', 0.6, 0.38, (d, sr) => {
    modes(d, sr, 0, [587.3, 1174.7], [1, 0.25], [0.09, 0.04], 0.68, 0.0015);
    modes(d, sr, 0.06, [880, 1760], [1, 0.28], [0.11, 0.05], 0.72, 0.0015);
    modes(d, sr, 0.12, [1174.7, 1760, 2349.3], [1, 0.5, 0.2], [0.24, 0.16, 0.09], 0.82, 0.0015);
  });

/** Charge picked up: a tactile mechanical latch click followed by a tight rising cue. */
export const chargePickupVoice = (): Voice & VoiceExtras =>
  marker('chargePickup', 0.36, 0.4, (d, sr, rng) => {
    noiseBurst(d, sr, rng, { at: 0, attack: 0.0002, tau: 0.004, gain: 0.85, mode: 'bandpass', freq: 2400, q: 1.4, length: 0.02 });
    thump(d, sr, { at: 0, f0: 190, f1: 140, glideTau: 0.012, attack: 0.0005, tau: 0.022, gain: 0.65 });
    modes(d, sr, 0.03, [740, 1480], [1, 0.28], [0.055, 0.025], 0.68, 0.0008);
    modes(d, sr, 0.085, [1108.7, 2217.5], [1, 0.25], [0.11, 0.045], 0.78, 0.0008);
  });

/** Charge dropped: a heavy dull clunk followed by a brief descending tone. */
export const chargeDropVoice = (): Voice & VoiceExtras =>
  marker('chargeDrop', 0.38, 0.42, (d, sr, rng) => {
    noiseBurst(d, sr, rng, { at: 0, attack: 0.0005, tau: 0.012, gain: 0.75, mode: 'bandpass', freq: 900, q: 1.1, length: 0.04 });
    thump(d, sr, { at: 0, f0: 150, f1: 75, glideTau: 0.03, attack: 0.001, tau: 0.07, gain: 0.88 });
    modes(d, sr, 0.035, [554.4, 830.6], [1, 0.22], [0.06, 0.03], 0.55, 0.001);
    modes(d, sr, 0.1, [370, 554.4], [1, 0.22], [0.12, 0.05], 0.62, 0.001);
  });

/** Battle Royale Kill Leader crown promotion: a subtle regal fifth with warm shimmer. */
export const killLeaderVoice = (): Voice & VoiceExtras =>
  marker('killLeader', 0.68, 0.36, (d, sr) => {
    modes(d, sr, 0, [659.3, 1318.5], [1, 0.3], [0.09, 0.04], 0.68, 0.0015);
    modes(d, sr, 0.095, [987.8, 1480, 1975.5, 2963.3], [1, 0.45, 0.28, 0.12], [0.28, 0.2, 0.14, 0.07], 0.82, 0.002);
  });

/** Match Victory stinger: grounded low-end impact + decisive rising major-fifth resolution that punctuates the Backlit Victory reveal. */
export const matchVictoryVoice = (): Voice & VoiceExtras =>
  marker(
    'matchVictory',
    1.45,
    0.42,
    (d, sr, rng) => {
      thump(d, sr, { at: 0, f0: 115, f1: 52, glideTau: 0.05, attack: 0.002, tau: 0.18, gain: 0.82 });
      noiseBurst(d, sr, rng, { at: 0, attack: 0.0004, tau: 0.008, gain: 0.28, mode: 'highpass', freq: 5200, length: 0.03 });
      modes(d, sr, 0.01, [587.3, 1174.7], [1, 0.32], [0.16, 0.08], 0.68, 0.002);
      modes(d, sr, 0.11, [880, 1760], [1, 0.34], [0.18, 0.09], 0.72, 0.002);
      modes(d, sr, 0.22, [1174.7, 1480, 1760, 2349.3], [1, 0.62, 0.52, 0.22], [0.58, 0.46, 0.42, 0.22], 0.86, 0.003);
    },
    36,
  );

/** Match Defeat stinger: heavy muted low thud + restrained descending minor cadence for the Defeat screen. */
export const matchDefeatVoice = (): Voice & VoiceExtras =>
  marker(
    'matchDefeat',
    1.25,
    0.4,
    (d, sr, rng) => {
      thump(d, sr, { at: 0, f0: 98, f1: 42, glideTau: 0.08, attack: 0.003, tau: 0.24, gain: 0.86 });
      noiseBurst(d, sr, rng, { at: 0, attack: 0.002, tau: 0.025, gain: 0.26, mode: 'lowpass', freq: 450, length: 0.08 });
      modes(d, sr, 0.02, [349.2, 523.3], [1, 0.24], [0.18, 0.08], 0.62, 0.003);
      modes(d, sr, 0.18, [293.7, 440], [1, 0.22], [0.22, 0.1], 0.66, 0.003);
      modes(d, sr, 0.36, [220, 329.6, 440], [1, 0.38, 0.18], [0.46, 0.32, 0.18], 0.76, 0.004);
    },
    36,
  );

/** Wallbang hit-confirm accent: punchy cover-thump + metallic resonance layered on penetrated hits. */
export const wallbangHitVoice = (): Voice & VoiceExtras =>
  marker(
    'wallbangHit',
    0.095,
    0.4,
    (d, sr, rng) => {
      thump(d, sr, { at: 0, f0: 520, f1: 185, glideTau: 0.012, attack: 0.0004, tau: 0.024, gain: 0.85 });
      noiseBurst(d, sr, rng, { at: 0.001, attack: 0.0002, tau: 0.005, gain: 0.65, mode: 'bandpass', freq: rng.range(1900, 2350), q: 1.4, length: 0.02 });
      const f = rng.range(2120, 2240);
      modes(d, sr, 0.002, [f, f * 1.68], [0.65, 0.35], [0.028, 0.014], 0.6, 0.0004);
    },
    90,
  );

/** Subtle UAV sonar sweep pulse: clean, restrained harmonic ping on each radar pass. */
export const uavPingVoice = (): Voice & VoiceExtras =>
  marker(
    'uavPing',
    0.28,
    0.24,
    (d, sr) => {
      modes(d, sr, 0, [1480, 2960], [1, 0.22], [0.085, 0.032], 0.78, 0.008);
    },
    180,
  );

/** Killstreak activated radio sting: brief band-limited squelch + crisp two-tone tactical confirmation. */
export const streakReadyVoice = (): Voice & VoiceExtras =>
  marker(
    'streakReady',
    0.42,
    0.36,
    (d, sr, rng) => {
      noiseBurst(d, sr, rng, { at: 0, attack: 0.002, tau: 0.012, gain: 0.32, mode: 'bandpass', freq: 1900, q: 2.2, length: 0.032 });
      modes(d, sr, 0.024, [987.8, 1975.5], [1, 0.28], [0.07, 0.03], 0.72, 0.001);
      modes(d, sr, 0.1, [1480, 2960, 4440], [1, 0.34, 0.12], [0.16, 0.08, 0.04], 0.82, 0.001);
    },
    120,
  );

/**
 * Picks the non-positional UI audio cue for mode progression and objective events,
 * or null when the event should stay silent for the local player.
 */
export function modeEventSound(
  e: PresentedEvent,
  selfId: PlayerId | null,
  selfTeam: TeamId | null,
): { readonly event: SoundEventName; readonly params?: SoundParams } | null {
  switch (e.type) {
    case 'level':
      if (e.player !== selfId) return null;
      if (e.demoted) return { event: 'gunLevelDown' };
      if (e.level >= GUN_GAME_LADDER_LENGTH - 1) return { event: 'gunLevelFinal' };
      return { event: 'gunLevelUp' };
    case 'capture':
      if (selfTeam === null || e.team !== selfTeam) return null;
      return { event: 'zoneCaptured' };
    case 'charge': {
      if (e.action !== 'pickup' && e.action !== 'drop') return null;
      if (e.player !== selfId && (selfTeam === null || e.team !== selfTeam)) return null;
      const event: SoundEventName = e.action === 'pickup' ? 'chargePickup' : 'chargeDrop';
      return e.player === selfId ? { event } : { event, params: { quieter: 0.65 } };
    }
    case 'killLeader':
      return e.player === selfId ? { event: 'killLeader' } : null;
    default:
      return null;
  }
}
