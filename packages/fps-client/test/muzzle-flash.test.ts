import { afterAll, describe, expect, it, vi } from 'vitest';
import { box, createWorld } from '@duty-shooter/fps-core';
import { PerspectiveCamera, PointLight, Scene } from 'three/webgpu';
import { Effects, flashClearance, shotGlow } from '../src/effects';
import { Viewmodel } from '../src/viewmodel/viewmodel';

// Effects' decal textures can be empty in this non-rendering check.
vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
afterAll(() => vi.unstubAllGlobals());

/** The shot lights' strongest intensity: what lights the scene this frame. */
const shotLight = (scene: Scene) => {
  let most = 0;
  scene.traverse((o) => {
    if (o instanceof PointLight && o.distance === 9) most = Math.max(most, o.intensity);
  });
  return most;
};

describe('a muzzle flash', () => {
  // A frame's events are shown before its effects age: at under 28 fps the old order hid every flash before it was drawn.
  it.each([1 / 60, 1 / 20, 1 / 8])('is drawn in the frame of the shot however long that frame takes (%s s)', (dt) => {
    const scene = new Scene();
    const effects = new Effects(scene, createWorld([]));
    const camera = new PerspectiveCamera();
    const flash = effects.createFlash();
    effects.flash(flash, 'pistol');
    effects.shot([0, 1.6, 0], [0, 0, -1], 'pistol');
    effects.update(dt, camera);
    expect(flash.visible).toBe(true);
    expect(shotLight(scene)).toBeGreaterThan(10);
    // And gone soon after: two slow frames, or a few quick ones.
    for (let t = 0; t < 0.1; t += dt) effects.update(dt, camera);
    expect(flash.visible).toBe(false);
    expect(shotLight(scene)).toBe(0);
    effects.dispose();
  });

  // Review 2026-11-12d: no readable flash in a firing frame, and indoors the haze stayed a dark smudge while the walls lit up.
  it('lights the smoke round the muzzle for as long as it lights the scene', () => {
    const scene = new Scene();
    const effects = new Effects(scene, createWorld([]));
    const camera = new PerspectiveCamera();
    effects.shot([0, 1.6, 0], [0, 0, -1], 'm4a1');
    effects.update(1 / 60, camera);
    expect(shotGlow.value.w).toBeCloseTo(1, 1);
    expect(shotGlow.value.z).toBeCloseTo(-0.6, 5);
    for (let t = 0; t < 0.1; t += 1 / 60) effects.update(1 / 60, camera);
    expect(shotGlow.value.w).toBe(0);
    effects.dispose();
  });

  it('is bigger for a bigger round', () => {
    const scene = new Scene();
    const effects = new Effects(scene, createWorld([]));
    const size = (weapon: 'pistol' | 'smg' | 'm4a1' | 'sniper' | 'shotgun') => {
      const flash = effects.createFlash();
      let total = 0;
      for (let i = 0; i < 200; i++) {
        effects.flash(flash, weapon);
        total += flash.scale.x;
      }
      return total / 200;
    };
    expect(size('pistol')).toBeLessThan(size('m4a1'));
    expect(size('smg')).toBeLessThan(size('m4a1'));
    expect(size('m4a1')).toBeLessThan(size('sniper'));
    expect(size('m4a1')).toBeLessThan(size('shotgun'));
    effects.dispose();
  });

  // Ticket 19: what a muzzle device shows is what everyone sees, so a compensator's steadier gun is paid for in sight.
  it('shows nothing from a suppressor and more from a compensator', () => {
    const scene = new Scene();
    const effects = new Effects(scene, createWorld([]));
    const camera = new PerspectiveCamera();
    const fire = (device?: 'suppressor' | 'compensator') => {
      const flash = effects.createFlash();
      let size = 0;
      let shown = false;
      for (let i = 0; i < 200; i++) {
        effects.flash(flash, 'm4a1', device);
        shown ||= flash.visible;
        size += flash.scale.x;
      }
      effects.shot([0, 1.6, 0], [0, 0, -1], 'm4a1', device);
      effects.update(1 / 60, camera);
      const light = shotLight(scene);
      for (let t = 0; t < 0.2; t += 1 / 60) effects.update(1 / 60, camera);
      return { shown, size: size / 200, light };
    };
    const plain = fire();
    const quiet = fire('suppressor');
    const loud = fire('compensator');
    expect(quiet.shown).toBe(false);
    expect(quiet.light).toBeLessThan(plain.light * 0.2);
    expect(loud.size).toBeGreaterThan(plain.size * 1.3);
    expect(loud.light).toBeGreaterThan(plain.light);
    effects.dispose();
  });

  // Review 2026-11-12f: a stair tread a hand over the muzzle flared a flat tangerine mid-burst, and a handrail beside it
  // a white beam. The light dims so the nearest surface takes no more than one a metre off.
  it('lights a surface a hand from the muzzle no brighter than one a metre off', () => {
    const shoot = (world: ReturnType<typeof createWorld>) => {
      const scene = new Scene();
      const effects = new Effects(scene, world);
      effects.shot([0, 1.6, 0], [0, 0, -1], 'm4a1');
      effects.update(1 / 60, new PerspectiveCamera());
      const out = { light: shotLight(scene), glow: shotGlow.value.w };
      effects.dispose();
      return out;
    };
    const open = shoot(createWorld([]));
    // A tread 15 cm over where the light sits (0.6 m ahead, at 1.6 m).
    const tread = shoot(createWorld([box({ min: [-0.5, 1.75, -1], max: [0.5, 1.8, 0], material: 'wood' })]));
    expect(open.light).toBeGreaterThan(10);
    const atTread = tread.light / 0.15 ** 1.6;
    expect(atTread).toBeLessThanOrEqual(open.light * 1.01);
    expect(atTread).toBeGreaterThan(open.light * 0.9);
    // The smoke round the muzzle still glows at full strength.
    expect(tread.glow).toBeCloseTo(open.glow, 5);
    // A 6 cm handrail running past the light a quarter metre to the side and a little up, off every axis and diagonal.
    const rail = shoot(createWorld([box({ min: [0.22, 1.67, -3], max: [0.28, 1.73, 2], material: 'wood' })]));
    expect(rail.light / Math.hypot(0.22, 0.07) ** 1.6).toBeLessThanOrEqual(open.light * 1.01);
    // Nothing near: all of it.
    expect(flashClearance(createWorld([]), [0, 1.6, -0.6])).toBe(1);
  });

  it('builds a multi-plane volumetric flash mesh and drives the viewmodel muzzle-flash PointLight', () => {
    const scene = new Scene();
    const effects = new Effects(scene, createWorld([]));
    const flash = effects.createFlash(true);
    // Volumetric star: front cross-plane + two axial flame planes (3 quads = 6 triangles = 18 indices).
    const indexCount = flash.geometry.index?.count ?? flash.geometry.getAttribute('position').count;
    expect(indexCount).toBeGreaterThanOrEqual(18);
    effects.dispose();

    const vm = new Viewmodel();
    const idleState = {
      alive: true,
      weapon: 'm4a1' as const,
      ads: 0,
      action: 'ready' as const,
      actionTime: 0,
      reload: null,
      ammo: 30,
      movement: 'walk' as const,
      stance: 'stand' as const,
      grounded: true,
      speed: 0,
      lookDelta: { yaw: 0, pitch: 0 },
    };
    expect(vm.muzzleFlashIntensity).toBe(0);
    vm.fire();
    const peak = vm.muzzleFlashIntensity;
    expect(peak).toBeGreaterThan(0.8);
    vm.update(idleState, 0.016, 1);
    expect(vm.muzzleFlashIntensity).toBeCloseTo(peak, 4);
    vm.update(idleState, 0.022, 1);
    expect(vm.muzzleFlashIntensity).toBeLessThan(peak);
    expect(vm.muzzleFlashIntensity).toBeGreaterThan(0);
    for (let t = 0; t < 0.18; t += 0.016) vm.update(idleState, 0.016, 1);
    expect(vm.muzzleFlashIntensity).toBe(0);

    vm.fire('suppressor');
    const quiet = vm.muzzleFlashIntensity;
    vm.fire('compensator');
    const loud = vm.muzzleFlashIntensity;
    expect(quiet).toBeLessThan(peak * 0.25);
    expect(loud).toBeGreaterThan(peak * 1.2);
    vm.dispose();
  });
});
