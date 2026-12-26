import { usercmd, type PlayerOutput, type Solid } from '@duty-shooter/fps-core';
import { box, createHeadlessMatch, playerClip } from '@duty-shooter/fps-core/harness';
import { describe, expect, it } from 'vitest';
import { FirstPersonCamera, MOVE_FOV, SPRINT_STRIDE_ROLL, handlingImpulse, mantleView, nearMissFlinch, shotPose } from '../src/camera';
import { DEFAULT_SETTINGS } from '../src/settings';

const DEG = Math.PI / 180;

/** Just the fields the camera reads. */
function player(movement: PlayerOutput['movement'], ads = 0, sway: readonly [number, number] = [0, 0]): PlayerOutput {
  return { position: [0, 0, 0], velocity: [0, 0, 0], eyeHeight: 1.6, movement, stance: 'stand', alive: true, yaw: 0, pitch: 0, weapon: { id: 'm4a1', ads, sway } } as unknown as PlayerOutput;
}

/** The camera's vertical FOV (degrees) after a second in this state. */
function settledFov(p: PlayerOutput): number {
  const cam = new FirstPersonCamera();
  for (let i = 0; i < 60; i++) cam.update({ prev: p, cur: p, alpha: 0, look: { yaw: 0, pitch: 0 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 }, DEFAULT_SETTINGS);
  return cam.camera.fov;
}

describe('first-person camera FOV', () => {
  it('widens punchily when sprinting, and more in a slide, with crisp ease-in', () => {
    const walk = settledFov(player('walk'));
    expect(MOVE_FOV.sprint).toBe(1.06);
    expect(MOVE_FOV.slide).toBe(1.09);
    expect(settledFov(player('sprint')) / walk).toBeCloseTo(1.06, 2);
    expect(settledFov(player('slide')) / walk).toBeCloseTo(1.09, 2);
    // Crisp ease-in: past halfway to the slide FOV target within 100 ms.
    const cam = new FirstPersonCamera();
    const walkP = player('walk');
    const slideP = player('slide');
    cam.update({ prev: walkP, cur: walkP, alpha: 0, look: { yaw: 0, pitch: 0 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 }, DEFAULT_SETTINGS);
    for (let i = 0; i < 6; i++) cam.update({ prev: slideP, cur: slideP, alpha: 0, look: { yaw: 0, pitch: 0 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 }, DEFAULT_SETTINGS);
    expect(cam.camera.fov / walk).toBeGreaterThan(1.05);
  });

  it('does not widen while aiming', () => {
    expect(settledFov(player('sprint', 1))).toBeCloseTo(settledFov(player('walk', 1)), 3);
  });
});

describe('near-miss suppression micro-camera-flinch', () => {
  it('stays silent on distant cracks, kicks subtly on close ones, and never impairs aim angles', () => {
    expect(nearMissFlinch(0.2, 1)).toEqual({ pitch: 0, yaw: 0, roll: 0 });
    const right = nearMissFlinch(1, 1);
    const left = nearMissFlinch(1, -1);
    expect(right.pitch).toBeGreaterThan(0);
    expect(right.pitch).toBeLessThan(0.3);
    expect(right.roll).toBeGreaterThan(0);
    expect(left.roll).toBe(-right.roll);

    const cam = new FirstPersonCamera();
    const p = player('walk');
    const frame = { prev: p, cur: p, alpha: 0, look: { yaw: 0.4, pitch: -0.1 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 };
    const noMotion = { ...DEFAULT_SETTINGS, cameraMotion: 0 };
    cam.update(frame, noMotion);
    cam.nearMiss(0.95, 1);
    const pose = cam.update(frame, noMotion);
    // Aim pose is untouched; only visual camera rotation shakes subtly.
    expect(pose.yaw).toBeCloseTo(0.4, 9);
    expect(pose.pitch).toBeCloseTo(-0.1, 9);
    expect(Math.abs(cam.camera.rotation.z)).toBeGreaterThan(0);
    expect(Math.abs(cam.camera.rotation.z)).toBeLessThan(1 * DEG);
  });
});

describe('weapon handling micro-camera-impulses (zero kill-dip)', () => {
  it('applies subtle roll/pitch impulses on mag-seat, bolt-release, pump-rack, draw, and melee impact without impairing aim', () => {
    for (const cue of ['magIn', 'boltRelease', 'pumpRack', 'meleeHit', 'draw'] as const) {
      const h = handlingImpulse(cue);
      expect(Math.abs(h.pitch) + Math.abs(h.roll)).toBeGreaterThan(0.2);
      expect(Math.abs(h.pitch)).toBeLessThan(1);
    }
    const cam = new FirstPersonCamera();
    const p = player('walk');
    const frame = { prev: p, cur: p, alpha: 0, look: { yaw: 0.25, pitch: 0.05 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 };
    cam.update(frame, DEFAULT_SETTINGS);
    cam.handling('magIn');
    const pose = cam.update(frame, DEFAULT_SETTINGS);
    expect(pose.yaw).toBeCloseTo(0.25, 9);
    expect(pose.pitch).toBeCloseTo(0.05, 9);
    expect(Math.abs(cam.camera.rotation.z)).toBeGreaterThan(0);
    // Disabled cleanly when cameraMotion is 0.
    const camZero = new FirstPersonCamera();
    const noMotion = { ...DEFAULT_SETTINGS, cameraMotion: 0 };
    camZero.update(frame, noMotion);
    camZero.handling('pumpRack');
    camZero.update(frame, noMotion);
    expect(camZero.camera.rotation.z).toBeCloseTo(0, 9);
  });

  it('adds subtle velocity-coupled camera roll during tactical sprint and slide, zeroed when cameraMotion is 0', () => {
    const runSprint = (speed: number, cameraMotion: number, ads = 0) => {
      const cam = new FirstPersonCamera();
      let maxRoll = 0;
      const dt = 1 / 120;
      for (let i = 0; i < 120; i++) {
        const prev = { ...player('sprint', ads), position: [0, 0, -(i - 1) * speed * dt], velocity: [0, 0, -speed] } as PlayerOutput;
        const cur = { ...player('sprint', ads), position: [0, 0, -i * speed * dt], velocity: [0, 0, -speed] } as PlayerOutput;
        cam.update({ prev, cur, alpha: 0, look: { yaw: 0, pitch: 0 }, cmd: { yaw: 0, pitch: 0 }, dt }, { ...DEFAULT_SETTINGS, cameraMotion });
        maxRoll = Math.max(maxRoll, Math.abs(cam.camera.rotation.z));
      }
      return maxRoll;
    };
    const fullSprint = runSprint(7.2, 1);
    const slowSprint = runSprint(2.0, 1);
    expect(fullSprint).toBeGreaterThan(0.25 * DEG);
    expect(fullSprint).toBeLessThanOrEqual((SPRINT_STRIDE_ROLL + 0.1) * DEG);
    expect(fullSprint).toBeGreaterThan(slowSprint * 2);
    expect(runSprint(7.2, 0)).toBe(0);
    expect(runSprint(7.2, 1, 1)).toBeCloseTo(0, 6);

    // Slide roll scales with slide velocity and zeros at cameraMotion: 0.
    const slideRoll = (speed: number, cameraMotion: number) => {
      const cam = new FirstPersonCamera();
      const p = { ...player('slide'), velocity: [0, 0, -speed] } as PlayerOutput;
      for (let i = 0; i < 60; i++) cam.update({ prev: p, cur: p, alpha: 0, look: { yaw: 0, pitch: 0 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 }, { ...DEFAULT_SETTINGS, cameraMotion });
      return Math.abs(cam.camera.rotation.z);
    };
    expect(slideRoll(9, 1)).toBeGreaterThan(slideRoll(2, 1));
    expect(slideRoll(9, 0)).toBe(0);
  });
});

describe('first-person camera while Downed', () => {
  const settledRoll = (p: PlayerOutput) => {
    const cam = new FirstPersonCamera();
    for (let i = 0; i < 60; i++) cam.update({ prev: p, cur: p, alpha: 0, look: { yaw: 0, pitch: 0 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 }, DEFAULT_SETTINGS);
    return cam.camera.rotation.z;
  };

  it('lies on its side, and comes level again once Revived', () => {
    expect(settledRoll(player('walk'))).toBeCloseTo(0, 5);
    expect(Math.abs(settledRoll({ ...player('walk'), downed: { bleedOut: 20, revive: 0 } }))).toBeGreaterThan(8 * DEG);
  });
});

describe('first-person camera through a scope', () => {
  it('drifts with the scope sway, so the reticle sits where the round goes', () => {
    const cam = new FirstPersonCamera();
    const prev = player('walk', 1, [0.002, -0.001]);
    const cur = player('walk', 1, [0.004, -0.003]);
    const pose = cam.update({ prev, cur, alpha: 0.5, look: { yaw: 0.3, pitch: 0.1 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 }, DEFAULT_SETTINGS);
    expect(pose.yaw).toBeCloseTo(0.3 + 0.003, 9);
    expect(pose.pitch).toBeCloseTo(0.1 - 0.002, 9);
  });
});

describe('first-person camera on a slope of player clip steps', () => {
  /** A 30° slope 20 m long rising toward -Z, built from 5 cm player clip steps, with flat ground before and a deck after. */
  function slope(): Solid[] {
    const rise = 0.05;
    const run = rise / Math.tan(30 * DEG);
    const steps = 200;
    const solids: Solid[] = [box({ min: [-50, -1, -50], max: [50, 0, 50], material: 'concrete' })];
    for (let i = 0; i < steps; i++) solids.push(playerClip({ min: [-5, 0, -run * (i + 1)], max: [5, rise * (i + 1), -run * i], material: 'concrete' }));
    return solids;
  }

  /** Camera heights drawn at 240 Hz while walking `forward` (1 up the slope, -1 back down) for `seconds`. */
  function eyeHeights(start: [number, number, number], forward: number, seconds: number): number[] {
    const match = createHeadlessMatch({ solids: slope(), players: [{ id: 'p', team: 1, position: start }] });
    const cam = new FirstPersonCamera();
    const heights: number[] = [];
    let prev = match.latest.players[0] as PlayerOutput;
    for (let t = 0; t < seconds * 60; t++) {
      const cur = match.step({ p: usercmd({ forward }) }).players[0] as PlayerOutput;
      for (let f = 0; f < 4; f++) {
        const { position } = cam.update({ prev, cur, alpha: f / 4, look: { yaw: 0, pitch: 0 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 240 }, DEFAULT_SETTINGS);
        heights.push(position[1]);
      }
      prev = cur;
    }
    return heights;
  }

  /** The largest change in camera height between drawn frames, over the steady part of the walk, against the average change. */
  function roughness(heights: readonly number[]): number {
    const steady = heights.slice(heights.length / 4, (heights.length * 3) / 4);
    const deltas = steady.slice(1).map((h, i) => Math.abs(h - (steady[i] as number)));
    const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    return Math.max(...deltas) / mean;
  }

  it('rises smoothly walking up', () => {
    const heights = eyeHeights([0, 0, 2], 1, 3);
    expect(heights.at(-1)! - heights[0]!).toBeGreaterThan(3);
    expect(roughness(heights)).toBeLessThan(2);
  });

  it('descends smoothly walking down', () => {
    const top = 200 * 0.05;
    const heights = eyeHeights([0, top, -200 * (0.05 / Math.tan(30 * DEG)) + 0.5], -1, 3);
    expect(heights[0]! - heights.at(-1)!).toBeGreaterThan(3);
    expect(roughness(heights)).toBeLessThan(2);
  });
});

describe('ending shot', () => {
  const shot = { from: [0, 5, 0], to: [-10, 15, 10], lookFrom: [100, 5, 0], lookTo: [100, 60, 0], seconds: 20, fov: 60 } as const;

  it('starts at its start looking at the first target, and ends and holds at its end looking at the second', () => {
    const start = shotPose(shot, 0);
    expect(start.position).toEqual([0, 5, 0]);
    expect(start.pitch).toBeCloseTo(0, 9);
    expect(start.yaw).toBeCloseTo(-Math.PI / 2, 9);
    for (const t of [20, 25]) {
      const end = shotPose(shot, t);
      expect(end.position).toEqual([-10, 15, 10]);
      expect(end.pitch).toBeCloseTo(Math.atan2(45, Math.hypot(110, 10)), 9);
    }
  });

  it('eases out: quick at first, settling into its end', () => {
    const along = (t: number) => (shotPose(shot, t).position[1] - 5) / 10;
    expect(along(5)).toBeGreaterThan(0.25);
    expect(along(10) - along(5)).toBeGreaterThan(along(19) - along(14));
  });
});

describe('first-person camera through a mantle (ticket 67)', () => {
  it('nods down to the ledge and back up, the high climb most, and is level at either end', () => {
    for (const band of ['lowVault', 'waist', 'highClimb'] as const) {
      expect(mantleView(band, 0).pitch).toBeCloseTo(0, 6);
      expect(mantleView(band, 0).roll).toBeCloseTo(0, 6);
      expect(mantleView(band, 5).pitch).toBeCloseTo(0, 6);
      expect(mantleView(band, 5).roll).toBeCloseTo(0, 6);
    }
    expect(mantleView('highClimb', 0.6).pitch).toBeCloseTo(-6 * DEG, 3);
    expect(mantleView('lowVault', 0.225).pitch).toBeGreaterThan(mantleView('highClimb', 0.6).pitch);
  });

  it('turns the view by it while mantling, and settles back once over', () => {
    const cam = new FirstPersonCamera();
    const frame = (p: PlayerOutput) => cam.update({ prev: p, cur: p, alpha: 0, look: { yaw: 0, pitch: 0 }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 }, DEFAULT_SETTINGS);
    const climbing = { ...player('mantle'), mantle: 'highClimb' } as PlayerOutput;
    let lowest = 0;
    for (let i = 0; i < 72; i++) {
      frame(climbing);
      lowest = Math.min(lowest, cam.camera.rotation.x);
    }
    expect(lowest).toBeLessThan(-4 * DEG);
    for (let i = 0; i < 120; i++) frame(player('walk'));
    expect(cam.camera.rotation.x).toBeCloseTo(0, 3);
    expect(cam.camera.rotation.z).toBeCloseTo(0, 3);
  });
  it('nods again for a mantle chained onto the last, and never turns the view past straight down', () => {
    const cam = new FirstPersonCamera();
    const climbing = { ...player('mantle'), mantle: 'highClimb' } as PlayerOutput;
    const frame = (p: PlayerOutput, pitch = 0) => cam.update({ prev: p, cur: p, alpha: 0, look: { yaw: 0, pitch }, cmd: { yaw: 0, pitch: 0 }, dt: 1 / 60 }, DEFAULT_SETTINGS);
    // Two climbs back to back: the output never leaves 'mantle'. Halfway into the second, the view is nodding again.
    for (let i = 0; i < 72 + 36; i++) frame(climbing);
    expect(cam.camera.rotation.x).toBeLessThan(-4 * DEG);
    for (let i = 0; i < 30; i++) {
      frame(climbing, -89 * DEG);
      expect(cam.camera.rotation.x).toBeGreaterThanOrEqual(-89 * DEG - 1e-9);
    }
  });
});
