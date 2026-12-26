import { describe, expect, it } from 'vitest';
import { DAMAGE_ARC_DECAY_S, DAMAGE_ARC_LIFE_S, DAMAGE_ARC_POP_S, blindRecovery, damageArcStyle } from '../src/hud/hud';
import { WeaponMotion } from '../src/viewmodel/motion';

describe('severity-scaled directional damage arcs', () => {
  it('scales thickness, width, glow, and peak opacity from light graze to heavy chunk', () => {
    const graze = damageArcStyle(12, DAMAGE_ARC_POP_S);
    const medium = damageArcStyle(34, DAMAGE_ARC_POP_S);
    const heavy = damageArcStyle(75, DAMAGE_ARC_POP_S);

    expect(graze.thicknessPx).toBeLessThan(medium.thicknessPx);
    expect(medium.thicknessPx).toBeLessThan(heavy.thicknessPx);
    expect(graze.widthPx).toBeLessThan(heavy.widthPx);
    expect(graze.glowPx).toBeLessThan(heavy.glowPx);
    expect(graze.opacity).toBeLessThan(heavy.opacity);
    expect(heavy.opacity).toBeGreaterThan(0.95);
  });

  it('pops in cleanly over 60 ms and decays exponentially over 700 ms', () => {
    expect(DAMAGE_ARC_POP_S).toBeCloseTo(0.06, 5);
    expect(DAMAGE_ARC_DECAY_S).toBeCloseTo(0.7, 5);
    const start = damageArcStyle(50, 0.005);
    const peak = damageArcStyle(50, DAMAGE_ARC_POP_S);
    const mid = damageArcStyle(50, DAMAGE_ARC_POP_S + 0.3);
    const late = damageArcStyle(50, DAMAGE_ARC_POP_S + 0.6);
    const done = damageArcStyle(50, DAMAGE_ARC_LIFE_S);

    expect(start.opacity).toBeLessThan(peak.opacity);
    expect(start.scale).toBeGreaterThan(peak.scale);
    expect(mid.opacity).toBeLessThan(peak.opacity);
    expect(late.opacity).toBeLessThan(mid.opacity);
    expect(late.opacity).toBeGreaterThan(0);
    expect(done.opacity).toBe(0);
  });
});

describe('flashbang overexposed white-gold recovery', () => {
  it('holds peak briefly then decays smoothly along an exponential curve to 0', () => {
    const start = blindRecovery(0.05, 2.5, 1);
    const hold = blindRecovery(0.5, 2.5, 1);
    const mid = blindRecovery(1.3, 2.5, 1);
    const tail = blindRecovery(2.1, 2.5, 1);
    const done = blindRecovery(2.5, 2.5, 1);

    expect(start).toBeGreaterThan(0.9);
    expect(hold).toBeCloseTo(start, 4);
    expect(mid).toBeLessThan(hold);
    expect(mid).toBeGreaterThan(0.1);
    expect(tail).toBeLessThan(mid);
    expect(tail).toBeGreaterThan(0);
    expect(done).toBe(0);
  });
});

describe('tactile weapon spring-overshoot settle', () => {
  const baseInput = (ads = 0, amount = 1) => ({
    dt: 1 / 60,
    amount,
    ads,
    movement: 'walk' as const,
    stance: 'stand' as const,
    speed: 0,
    strafe: 0,
    rise: 0,
    lookDelta: { yaw: 0, pitch: 0 },
    weight: 1,
    carries: true,
  });

  it('overshoots cleanly on punch and settles back to rest, attenuates when aimed, and respects amount=0', () => {
    const hip = new WeaponMotion();
    hip.punch(0.14, 0.22, -0.24);
    let maxRoll = 0;
    let minRoll = 0;
    for (let i = 0; i < 90; i++) {
      const out = hip.update(baseInput(0, 1));
      maxRoll = Math.max(maxRoll, out.r[2]);
      minRoll = Math.min(minRoll, out.r[2]);
    }
    // Negative impulse swings negative then overshoots slightly positive before settling to 0.
    expect(minRoll).toBeLessThan(-0.001);
    expect(maxRoll).toBeGreaterThan(0);
    expect(Math.abs(hip.update(baseInput(0, 1)).r[2])).toBeLessThan(1e-3);

    const aimed = new WeaponMotion();
    aimed.punch(0.14, 0.22, -0.24);
    let aimedPeak = 0;
    for (let i = 0; i < 15; i++) aimedPeak = Math.max(aimedPeak, Math.abs(aimed.update(baseInput(1, 1)).r[2]));
    expect(aimedPeak).toBeLessThan(Math.abs(minRoll) * 0.4);

    const off = new WeaponMotion();
    off.punch(0.14, 0.22, -0.24);
    expect(off.update(baseInput(0, 0)).r[2]).toBe(0);
  });
});
