import { describe, expect, it } from 'vitest';
import {
  DRILL_DURATION,
  DRILL_PAR,
  DRILL_POINTS,
  DRILL_START_PLATE,
  DRILL_TARGETS,
  RangeDrill,
  drillGrade,
  drillHudHtml,
  drillTargetBoxes,
  rayHitsBox,
} from '../src/range-drill';
import { applyDrill, applyMatch, emptyProfile, matchCommendations, readSaveCode, saveCode, type MatchRecord } from '../src/profile/model';
import { ProfileStore } from '../src/profile/store';
import { matchGainHtml } from '../src/hud/match-gain';
import { GOLD_CAMO_SPEC, isBrushedGoldCamo } from '../src/viewmodel/camo';
import { RETICLE_SWATCH_COLOURS, reticlePreviewSvg } from '../src/ui/gunsmith';
import { CAMO_IDS, RETICLE_COLOURS, RETICLE_SHAPES } from '../src/customize';

describe('Practice Range 30 s Target Drill', () => {
  it('places reactive targets across 15–45 m and detects shots on the start plate', () => {
    expect(DRILL_TARGETS.every((t) => t.distance >= 15 && t.distance <= 45)).toBe(true);
    const cx = (DRILL_START_PLATE.min[0] + DRILL_START_PLATE.max[0]) / 2;
    const cy = (DRILL_START_PLATE.min[1] + DRILL_START_PLATE.max[1]) / 2;
    const cz = (DRILL_START_PLATE.min[2] + DRILL_START_PLATE.max[2]) / 2;
    const origin: [number, number, number] = [-48, 1.6, 0];
    const dx = cx - origin[0];
    const dy = cy - origin[1];
    const dz = cz - origin[2];
    const len = Math.hypot(dx, dy, dz);
    expect(rayHitsBox(origin, [dx / len, dy / len, dz / len], DRILL_START_PLATE)).not.toBeNull();
    expect(rayHitsBox(origin, [0, 1, 0], DRILL_START_PLATE)).toBeNull();
  });

  it('scores body and headshot hits, swaps targets, tracks accuracy/headshot %, and awards par grades', () => {
    const drill = new RangeDrill(DRILL_TARGETS, DRILL_DURATION, DRILL_PAR, 42);
    drill.start(10);
    expect(drill.active).toBe(true);
    expect(drill.activeIds.length).toBe(2);

    const firstId = drill.activeIds[0]!;
    const spec = DRILL_TARGETS.find((t) => t.id === firstId)!;
    const boxes = drillTargetBoxes(spec);
    const headCenter: [number, number, number] = [
      (boxes.head.min[0] + boxes.head.max[0]) / 2,
      (boxes.head.min[1] + boxes.head.max[1]) / 2,
      (boxes.head.min[2] + boxes.head.max[2]) / 2,
    ];
    const origin: [number, number, number] = [-48, 1.6, 0];
    const dx = headCenter[0] - origin[0];
    const dy = headCenter[1] - origin[1];
    const dz = headCenter[2] - origin[2];
    const len = Math.hypot(dx, dy, dz);

    drill.recordShot(11);
    const hit1 = drill.shootRay(origin, [dx / len, dy / len, dz / len], 11);
    expect(hit1?.head).toBe(true);
    expect(hit1?.points).toBe(DRILL_POINTS.head);
    expect(drill.activeIds).not.toContain(firstId);

    // Miss a shot and then score a body hit.
    drill.recordShot(12);
    drill.recordShot(13);
    const secondId = drill.activeIds[0]!;
    expect(drill.recordHit(secondId, false, 13)).toBe(DRILL_POINTS.body);

    const snap = drill.snapshot(15);
    expect(snap.score).toBe(DRILL_POINTS.head + DRILL_POINTS.body);
    expect(snap.hits).toBe(2);
    expect(snap.shots).toBe(3);
    expect(snap.accuracyPct).toBe(67);
    expect(snap.headshotPct).toBe(50);
    expect(snap.timeLeft).toBeCloseTo(25, 3);

    const hudRunning = drillHudHtml({ kind: 'running', snapshot: snap, best: 1800 });
    expect(hudRunning.html).toContain('250');
    expect(hudRunning.html).toContain('67%');
    expect(hudRunning.html).toContain('50%');

    // Expire the 30 s timer.
    expect(drill.update(39.9)).toBeNull();
    const res = drill.update(40.0);
    expect(res).not.toBeNull();
    expect(res?.score).toBe(250);
    expect(res?.grade).toBeNull();
    expect(drillGrade(DRILL_PAR.bronze)).toBe('bronze');
    expect(drillGrade(DRILL_PAR.silver)).toBe('silver');
    expect(drillGrade(DRILL_PAR.gold)).toBe('gold');
  });

  it('persists drillBest in Profile, ProfileStore, and save-code export/import round-trip', () => {
    const p0 = emptyProfile();
    expect(p0.drillBest).toBeNull();
    const p1 = applyDrill(p0, 1650);
    expect(p1.drillBest).toBe(1650);
    // Lower score does not overwrite drillBest.
    expect(applyDrill(p1, 1200).drillBest).toBe(1650);
    const p2 = applyDrill(p1, 2450);
    expect(p2.drillBest).toBe(2450);

    const code = saveCode(p2);
    const loaded = readSaveCode(code);
    expect(loaded).not.toBeNull();
    expect(loaded?.drillBest).toBe(2450);

    const map = new Map<string, string>();
    const store = new ProfileStore({
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    });
    expect(store.bankDrill(1100)).toBeNull();
    expect(store.profile.drillBest).toBe(1100);
    expect(store.bankDrill(1900)).toBe(1100);
    expect(store.profile.drillBest).toBe(1900);
  });
});

describe('Post-match commendations, brushed gold camo, and reticle preview', () => {
  const baseMatch: MatchRecord = {
    mode: 'tdm',
    won: true,
    place: 1,
    score: 1850,
    kills: 10,
    deaths: 2,
    assists: 2,
    headshots: 5,
    seconds: 240,
    bestStreak: 6,
    weapons: { m4a1: { kills: 10, headshots: 5, longest: 42 } },
    reasons: { wallbang: 2, pointBlank: 2, survivor: 1 },
    medal: 'streak5',
  };

  it('derives commendations strictly from real match stats and emits none for empty stats', () => {
    const earned = matchCommendations(baseMatch, 5);
    const ids = earned.map((c) => c.id);
    expect(ids).toContain('unstoppable');
    expect(ids).toContain('sharpshooter');
    expect(ids).toContain('wallbanger');
    expect(ids).toContain('closeQuarters');
    expect(ids).toContain('clutchSurvivor');

    const empty: MatchRecord = {
      ...baseMatch,
      kills: 1,
      deaths: 4,
      assists: 0,
      headshots: 0,
      bestStreak: 1,
      reasons: {},
      medal: null,
    };
    expect(matchCommendations(empty)).toEqual([]);

    const { gain } = applyMatch(emptyProfile(), baseMatch, '2026-12-26');
    expect(gain.commendations.length).toBeGreaterThan(0);
    const html = matchGainHtml([['Kills', '10']], gain);
    expect(html).toContain('commendations');
    expect(html).toContain('Unstoppable');
    expect(html).toContain('Sharpshooter');
  });

  it('routes only gold camo to the brushed anisotropic + dark engraving path', () => {
    for (const c of CAMO_IDS) {
      expect(isBrushedGoldCamo(c)).toBe(c === 'gold');
    }
    expect(GOLD_CAMO_SPEC.satinRoughness).toBeLessThan(GOLD_CAMO_SPEC.engravedRoughness);
    expect(GOLD_CAMO_SPEC.satinMetalness).toBeGreaterThan(GOLD_CAMO_SPEC.engravedMetalness);
  });

  it('renders exact SVG reticle preview swatches for every colour and shape', () => {
    for (const colour of RETICLE_COLOURS) {
      for (const shape of RETICLE_SHAPES) {
        const svg = reticlePreviewSvg(colour, shape);
        expect(svg).toContain('<svg');
        expect(svg).toContain(RETICLE_SWATCH_COLOURS[colour]);
        if (shape === 'chevron') expect(svg).toContain('<polyline');
        else expect(svg).toContain('<circle');
      }
    }
  });
});
