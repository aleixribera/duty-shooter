import { describe, expect, it } from 'vitest';
import { MATERIALS } from '@duty-shooter/fps-core';
import { alpineWindVoice, birdsVoice, couplingsVoice, creakVoice, harborGullsVoice, hornVoice, humVoice, jungleCanopyVoice, radioVoice, windVoice } from '../src/audio/ambience';
import { footstepVoice } from '../src/audio/foley';
import { gunshotVoice } from '../src/audio/gunshot';
import { impactVoice } from '../src/audio/impacts';
import { hear, loudness } from './helpers/offline-audio';

describe('every material', () => {
  const step = footstepVoice();
  const impact = impactVoice();
  const sound = (voice: typeof step, event: 'footstep' | 'impact', material: (typeof MATERIALS)[number]) =>
    hear(voice, event, { position: [4, 0, 0], material, movement: 'walk' }, 4);

  it('has a footstep bank for wading', () => {
    expect(loudness(hear(step, 'footstep', { position: [4, 0, 0], material: 'dirt', wading: true, movement: 'walk' }, 4))).toBeGreaterThan(0.005);
  });

  it.each(MATERIALS)('%s has a footstep bank and a bullet impact', (material) => {
    expect(loudness(sound(step, 'footstep', material))).toBeGreaterThan(0.005);
    expect(loudness(sound(impact, 'impact', material))).toBeGreaterThan(0.005);
  });
});

describe('ambient loudness', () => {
  // Every variant and jitter, many times over: the quietest of what must be heard against the loudest ambience.
  const plays = (f: () => Float32Array) => Array.from({ length: 20 }, () => loudness(f()));
  const quietest = (f: () => Float32Array) => Math.min(...plays(f));
  const loudest = (f: () => Float32Array) => Math.max(...plays(f));
  // What the ambience must never mask: someone walking 8 m away, and a rifle 50 m away.
  const footsteps = quietest(() => hear(footstepVoice(), 'footstep', { position: [8, 0, 0], material: 'concrete', movement: 'walk' }, 8));
  const gunfire = quietest(() => hear(gunshotVoice(), 'gunshot', { position: [50, 0, 0] }, 50));
  // Each ambient sound as loud as it gets: the wind outdoors, and the rest from as close as a player can stand.
  const ambient = {
    wind: loudest(() => hear(windVoice(), 'ambientWind', { intensity: 1 }, null)),
    birds: loudest(() => hear(birdsVoice(), 'ambientBirds', { position: [6, 0, 0] }, 6)),
    sign: loudest(() => hear(creakVoice(), 'ambientCreak', { position: [1.5, 0, 0], intensity: 1 }, 1.5)),
    radio: loudest(() => hear(radioVoice(), 'ambientRadio', { position: [1, 0, 0] }, 1)),
    // Switchyard's: the horn from the nearest of its places on the plain, the couplings from just over the wall, a lamp from on top of a car.
    horn: loudest(() => hear(hornVoice(), 'ambientHorn', { position: [400, 0, 0] }, 400)),
    couplings: loudest(() => hear(couplingsVoice(), 'ambientCouplings', { position: [12, 0, 0] }, 12)),
    hum: loudest(() => hear(humVoice(), 'ambientHum', { position: [1.2, 0, 0] }, 1.2)),
    // Zero Island biome-distinct stereo beds.
    alpine: loudest(() => hear(alpineWindVoice(), 'ambientAlpine', { position: [20, 0, 0], intensity: 1 }, 20)),
    jungle: loudest(() => hear(jungleCanopyVoice(), 'ambientJungle', { position: [20, 0, 0], intensity: 1 }, 20)),
    harbor: loudest(() => hear(harborGullsVoice(), 'ambientHarbor', { position: [15, 0, 0] }, 15)),
  };

  it('is recorded', () => {
    const db = (x: number) => (20 * Math.log10(x)).toFixed(1);
    console.log(`loudest 50 ms (dBFS): footsteps at 8 m ${db(footsteps)}, gunfire at 50 m ${db(gunfire)}, ` + Object.entries(ambient).map(([k, v]) => `${k} ${db(v)}`).join(', '));
  });

  it.each(Object.keys(ambient) as (keyof typeof ambient)[])('keeps the %s at least 6 dB under footsteps and gunfire', (name) => {
    expect(ambient[name]).toBeGreaterThan(0);
    expect(ambient[name]).toBeLessThan(Math.min(footsteps, gunfire) / 2);
  });
});
