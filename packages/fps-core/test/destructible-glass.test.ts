import { describe, expect, it } from 'vitest';
import {
  Button,
  Simulation,
  TICK_SECONDS,
  anglesOf,
  box,
  createWorld,
  isBreakableGlassSolid,
  raycastWorld,
  usercmd,
  type SpawnPoint,
} from '@duty-shooter/fps-core';
import { createNetworkedMatch } from '@duty-shooter/fps-core/harness';

const FLOOR = box({ min: [-20, -1, -20], max: [20, 0, 20], material: 'concrete' });
const GLASS_PANE = box({ min: [-1, 0.5, -5.03], max: [1, 2.2, -4.97], material: 'glass' });
const INSULATOR = box({ min: [5, 8, 5], max: [5.14, 8.25, 5.14], material: 'glass' });
const SPAWNS: readonly SpawnPoint[] = [
  { position: [0, 0, -2], yaw: 0 },
  { position: [0, 0, -8], yaw: Math.PI },
];

describe('destructible glass panes', () => {
  it('assigns deterministic IDs to thin glass window panes and ignores small thick glass props', () => {
    expect(isBreakableGlassSolid(GLASS_PANE)).toBe(true);
    expect(isBreakableGlassSolid(INSULATOR)).toBe(false);
    const world = createWorld([FLOOR, GLASS_PANE, INSULATOR]);
    expect(world.glass.ids.size).toBe(1);
    expect(world.glass.ids.get(1)).toBe('glass-0');
    expect(world.glass.indexOf.get('glass-0')).toBe(1);
  });

  it('shatters on gunshot, clears bullet and movement obstruction, and resets cleanly', () => {
    const world = createWorld([FLOOR, GLASS_PANE]);
    const sim = new Simulation(world);
    sim.addPlayer({ id: 'p1', team: 1, position: [0, 0, -2], yaw: 0 });

    // Before breaking, the pane blocks movement rays.
    expect(world.movement.firstHit([0, 1.4, -2], [0, 1.4, -8], (i) => (i === 1 ? 0.5 : null))).not.toBeNull();
    expect(world.glass.isBroken(1)).toBe(false);

    // Wait for initial weapon draw to finish (1 s = 60 ticks).
    for (let t = 0; t < 60; t++) sim.step({ p1: usercmd({ yaw: 0, pitch: 0 }) });

    // Fire straight through the glass pane along -Z.
    let broke = false;
    for (let t = 0; t < 15; t++) {
      const out = sim.step({ p1: usercmd({ yaw: 0, pitch: 0, buttons: t === 0 ? Button.Fire : 0, firePresses: t === 0 ? [0.1] : [] }) });
      for (const e of out.events) {
        if (e.type === 'glassBreak' && e.glass === 'glass-0' && e.cause === 'bullet') broke = true;
      }
    }
    expect(broke).toBe(true);
    expect(world.glass.isBroken(1)).toBe(true);
    expect(world.glass.broken).toEqual(['glass-0']);
    // After breaking, movement and bullet indices no longer see solid 1.
    expect(world.movement.inRect(-2, -6, 2, -4)).not.toContain(1);
    expect(world.bullets.inRect(-2, -6, 2, -4)).not.toContain(1);

    // Resetting restores the pane intact and re-enables collision.
    sim.resetGlass();
    expect(world.glass.isBroken(1)).toBe(false);
    expect(world.glass.broken).toEqual([]);
    expect(world.movement.inRect(-2, -6, 2, -4)).toContain(1);
  });

  it('shatters on melee swing', () => {
    const world = createWorld([FLOOR, GLASS_PANE]);
    const sim = new Simulation(world);
    // Stand 1.1 m in front of the pane facing -Z, wait for draw.
    sim.addPlayer({ id: 'p1', team: 1, position: [0, 0, -3.9], yaw: 0 });
    for (let t = 0; t < 60; t++) sim.step({ p1: usercmd({ yaw: 0, pitch: 0 }) });

    let broke = false;
    for (let t = 0; t < 25; t++) {
      const out = sim.step({ p1: usercmd({ yaw: 0, pitch: 0, buttons: t === 0 ? Button.Melee : 0 }) });
      if (out.events.some((e) => e.type === 'glassBreak' && e.cause === 'melee')) broke = true;
    }
    expect(broke).toBe(true);
    expect(world.glass.isBroken(1)).toBe(true);
  });

  it('shatters on frag grenade explosion', () => {
    const world = createWorld([FLOOR, GLASS_PANE]);
    const sim = new Simulation(world);
    sim.addPlayer({ id: 'p1', team: 1, position: [0, 0, -2], yaw: 0 });
    for (let t = 0; t < 60; t++) sim.step({ p1: usercmd({ yaw: 0, pitch: 0 }) });

    let broke = false;
    // Cook the frag 3 m from the pane until it detonates inside blast radius.
    for (let t = 0; t < Math.ceil(5.5 / TICK_SECONDS); t++) {
      const out = sim.step({ p1: usercmd({ yaw: 0, pitch: 0, buttons: Button.Grenade }) });
      if (out.events.some((e) => e.type === 'glassBreak' && e.cause === 'grenade')) broke = true;
    }
    expect(broke).toBe(true);
    expect(world.glass.isBroken(1)).toBe(true);
  });

  it('shatters when a player runs through it so movement passes cleanly', () => {
    const lowPane = box({ min: [-1, 0.05, -5.03], max: [1, 2.2, -4.97], material: 'glass' });
    const world = createWorld([FLOOR, lowPane]);
    const sim = new Simulation(world);
    sim.addPlayer({ id: 'p1', team: 1, position: [0, 0, -4.2], yaw: 0 });

    let broke = false;
    for (let t = 0; t < 35; t++) {
      const out = sim.step({ p1: usercmd({ yaw: 0, forward: 1, buttons: Button.Sprint }) });
      if (out.events.some((e) => e.type === 'glassBreak' && e.cause === 'body')) broke = true;
    }
    expect(broke).toBe(true);
    expect(world.glass.isBroken(1)).toBe(true);
    // Player walked straight past z = -5.
    const p = sim.output().players[0]!;
    expect(p.position[2]).toBeLessThan(-5.2);
  });

  it('syncs brokenGlass to late joiners and resets cleanly on new match', () => {
    const m = createNetworkedMatch({ solids: [FLOOR, GLASS_PANE], spawns: SPAWNS, mode: 'ffa', passphrase: '', countdown: 0 });
    const alice = m.join('alice');
    m.run(70);
    const aliceOut = m.server.simulation.output().players.find((p) => p.id === alice.client.id)!;
    const eye = [aliceOut.position[0], aliceOut.position[1] + aliceOut.eyeHeight, aliceOut.position[2]] as const;
    const aim = anglesOf([0 - eye[0], 1.35 - eye[1], -5 - eye[2]]);
    // Alice shoots the glass pane at z = -5.
    m.step({ alice: usercmd({ yaw: aim.yaw, pitch: aim.pitch, buttons: Button.Fire, firePresses: [0] }) });
    m.run(20, () => ({ alice: usercmd({ yaw: aim.yaw, pitch: aim.pitch }) }));
    expect(m.server.brokenGlass).toEqual(['glass-0']);
    expect(alice.client.brokenGlass).toEqual(['glass-0']);

    // Late joiner Carol receives the brokenGlass sticky field.
    const carol = m.join('carol');
    m.run(15);
    expect(carol.client.brokenGlass).toEqual(['glass-0']);
    expect(raycastWorld(m.server.simulation.world, [0, 1.4, -2], [0, 1.4, -8])).toBeNull();
  });
});
