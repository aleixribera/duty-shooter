import { describe, expect, it } from 'vitest';
import { createWorld, Simulation, type MatchStatus, type ScoreReason } from '@duty-shooter/fps-core';
import { lowAmmoClickVoice, lowAmmoIntensity } from '../src/audio/weapon';
import { streakReadyVoice, uavPingVoice, wallbangHitVoice } from '../src/audio/ui';
import { MINIMAP_BLIP_LIFE, MINIMAP_UAV_PERIOD, MinimapRadarTracker, shouldRadarBlip } from '../src/hud/minimap';
import { minimapState } from '../src/hud/hud-state';
import { scoreFeedEntry } from '../src/hud/score-feed';
import { REASON_NAMES, medalName } from '../src/profile/model';
import { MatchTracker } from '../src/profile/tracker';
import { hear } from './helpers/offline-audio';

describe('tactical minimap & radar tracker', () => {
  it('blips unsuppressed gunfire and hides suppressed shots', () => {
    expect(shouldRadarBlip(undefined)).toBe(true);
    expect(shouldRadarBlip('compensator')).toBe(true);
    expect(shouldRadarBlip('suppressor')).toBe(false);

    const radar = new MinimapRadarTracker();
    expect(radar.recordShot('e1', 10, 20, 'suppressor')).toBe(false);
    expect(radar.blips()).toHaveLength(0);

    expect(radar.recordShot('e2', -8, 14)).toBe(true);
    expect(radar.blips()).toHaveLength(1);
    expect(radar.blips()[0]).toMatchObject({ shooter: 'e2', x: -8, z: 14, alpha: 1 });

    // Blip fades over 1.8 s and expires cleanly.
    radar.step(MINIMAP_BLIP_LIFE * 0.5);
    expect(radar.blips()[0]!.alpha).toBeCloseTo(0.5, 2);
    radar.step(MINIMAP_BLIP_LIFE * 0.6);
    expect(radar.blips()).toHaveLength(0);
  });

  it('tracks UAV sweep passes, Counter-Sweep jamming, and Field Resupply haste', () => {
    const radar = new MinimapRadarTracker();
    radar.activateUav(15);
    expect(radar.uav).toBe(15);
    let pings = 0;
    for (let i = 0; i < 30; i++) {
      if (radar.step(0.1)) pings++;
    }
    expect(pings).toBeGreaterThanOrEqual(1);
    expect(radar.uav).toBeCloseTo(12, 1);

    // Counter-Sweep jamming suppresses radar blips until it expires.
    radar.recordShot('e1', 5, 5);
    expect(radar.blips()).toHaveLength(1);
    radar.activateJam(15);
    expect(radar.blips()).toHaveLength(0);
    radar.step(MINIMAP_UAV_PERIOD);
    expect(radar.jammed).toBeLessThan(15);

    // Field Resupply haste counts down cleanly.
    radar.activateHaste(10);
    expect(radar.haste).toBe(10);
    radar.step(4);
    expect(radar.haste).toBeCloseTo(6, 2);
  });

  it('shows minimap in arena modes and hides it in Battle Royale and Practice Range', () => {
    const sim = new Simulation(createWorld([]));
    sim.addPlayer({ id: 'p1', team: 1, position: [0, 0, 0], yaw: 0 });
    sim.addPlayer({ id: 'p2', team: 1, position: [6, 0, 4], yaw: 1 });
    sim.addPlayer({ id: 'e1', team: 2, position: [-10, 0, -5], yaw: 0 });
    const [self, ally, enemy] = sim.output().players;
    const radar = new MinimapRadarTracker();
    radar.activateUav(15);

    const baseMatch = (mode: MatchStatus['mode']): MatchStatus => ({
      map: 'survival-town',
      mode,
      phase: 'playing',
      phaseEnds: 300,
      countdownEnds: null,
      preparation: null,
      killLimit: 75,
      scoreLimit: null,
      timeLimit: 600,
      respawnDelay: 3,
      teamScores: null,
      votes: { tdm: 0, ffa: 0, outposts: 0, charge: 0, gungame: 0, 'battle-royale': 0 },
      next: mode,
      result: null,
      objective: null,
      lobby: null,
    });

    // Hidden in Practice Range (match === null) and Battle Royale.
    expect(minimapState({ mapId: 'range', match: null, self: self!, others: [ally!, enemy!], zones: [], sites: [], radar })).toBeNull();
    expect(minimapState({ mapId: 'zero-island', match: baseMatch('battle-royale'), self: self!, others: [ally!, enemy!], zones: [], sites: [], radar })).toBeNull();

    // Shown in TDM with allies and UAV-revealed enemies.
    const tdm = minimapState({ mapId: 'survival-town', match: baseMatch('tdm'), self: self!, others: [ally!, enemy!], zones: [], sites: [], radar });
    expect(tdm).not.toBeNull();
    expect(tdm!.allies).toHaveLength(1);
    expect(tdm!.enemies).toHaveLength(1);
    expect(tdm!.uav).toBe(15);

    // Enemy Counter-Sweep hides revealed enemies on radar.
    radar.activateJam(15);
    const jammed = minimapState({ mapId: 'survival-town', match: baseMatch('tdm'), self: self!, others: [ally!, enemy!], zones: [], sites: [], radar });
    expect(jammed!.enemies).toHaveLength(0);
    expect(jammed!.jammed).toBe(15);
  });
});

describe('low-ammo click & tactical audio voices', () => {
  it('triggers low-ammo follower click only on the final 25% of a magazine and ramps to the last round', () => {
    // 30-round M4A1 magazine: threshold is 7 rounds.
    expect(lowAmmoIntensity(15, 30)).toBe(0);
    expect(lowAmmoIntensity(8, 30)).toBe(0);
    const at7 = lowAmmoIntensity(7, 30);
    const at3 = lowAmmoIntensity(3, 30);
    const at0 = lowAmmoIntensity(0, 30);
    expect(at7).toBeGreaterThan(0.3);
    expect(at3).toBeGreaterThan(at7);
    expect(at0).toBeCloseTo(1, 5);
  });

  it('synthesizes lowAmmoClick, wallbangHit, uavPing, and streakReady with non-zero output and zero clipping', () => {
    const voices = [
      ['lowAmmoClick', lowAmmoClickVoice(), { local: true, intensity: 0.95 }] as const,
      ['wallbangHit', wallbangHitVoice(), { local: true }] as const,
      ['uavPing', uavPingVoice(), { local: true }] as const,
      ['streakReady', streakReadyVoice(), { local: true }] as const,
    ];
    for (const [name, voice, params] of voices) {
      const pcm = hear(voice, name, params, null);
      let peak = 0;
      for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]!));
      expect(peak, `${name} should produce audible signal`).toBeGreaterThan(0.02);
      expect(peak, `${name} must not clip`).toBeLessThanOrEqual(0.99);
    }
  });
});

describe('7 new medals in score feed & profile tracking', () => {
  const NEW_MEDALS = ['wallbang', 'pointBlank', 'oneShot', 'buzzkill', 'avenger', 'comeback', 'survivor'] as const satisfies readonly ScoreReason[];

  it('formats all 7 new medals in ScoreFeed and tracks them in MatchTracker', () => {
    const keeper = new MatchTracker();
    for (const medal of NEW_MEDALS) {
      expect(REASON_NAMES[medal]).toBeTruthy();
      expect(medalName(medal)).toBeTruthy();
      const lines = [{ reason: medal, points: 50 }];
      const entry = scoreFeedEntry(lines, (id) => id);
      expect(entry.medal).toBe(medalName(medal));
      keeper.score(lines);
    }
    const rec = keeper.record({ mode: 'tdm', won: true, place: null, row: { score: 350, kills: 7, deaths: 3, assists: 0 } });
    for (const medal of NEW_MEDALS) expect(rec.reasons[medal]).toBe(1);
  });
});
