import { STATS, raycastWorld, smokeAmount, smokeCentre, type Material, type MuzzleId, type SmokeCloud, type Solid, type Vec3, type WeaponId, type World } from '@duty-shooter/fps-core';
import { abs, attribute, instanceColor, instanceIndex, texture as textureNode, cameraFar, cameraNear, cameraPosition, cameraViewMatrix, clamp, cos, dot, float, floor, linearDepth, max, mix, normalize, positionWorld, screenSize, screenUV, sin, smoothstep, sqrt, step, time, uniform, uv, vec2, vec3, viewportLinearDepth } from 'three/tsl';
import {
  AddEquation,
  AdditiveBlending,
  CustomBlending,
  DstColorFactor,
  OneFactor,
  SrcColorFactor,
  ZeroFactor,
  NormalBlending,
  DataTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Camera,
  type Node,
  type Scene,
} from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvasToDataTexture, makeCpuCanvas } from './canvas-texture';
import { ambientTint, currentLighting, haze, horizonColor, skyZenith, sunColor, sunDir, type ProbeField } from './surface-materials';
import { cloudAt } from './surface-tiles';
import { PICTURE } from './quality';

/**
 * How each gun's shot reads at the muzzle, against the M4A1's 1: the flash's
 * size and the light it throws, and the smoke it leaves. A 9 mm barely
 * flashes and leaves a thread of smoke; a 12-gauge or a full-power rifle
 * round throws a big flash and a plume. A handgun's muzzle sits near the
 * middle of the view, so the Magnum's flash is kept to a rifle's size there
 * however hard it kicks.
 */
const MUZZLE: Readonly<Record<WeaponId, { readonly flash: number; readonly smoke: number }>> = {
  m4a1: { flash: 1, smoke: 1 },
  burst: { flash: 0.95, smoke: 0.95 },
  smg: { flash: 0.7, smoke: 0.7 },
  pistol: { flash: 0.7, smoke: 0.6 },
  revolver: { flash: 0.8, smoke: 1.2 },
  shotgun: { flash: 1.5, smoke: 1.8 },
  sniper: { flash: 1.45, smoke: 1.6 },
  dmr: { flash: 1.25, smoke: 1.3 },
  lmg: { flash: 1.1, smoke: 1.1 },
};
const PLAIN_MUZZLE = MUZZLE.m4a1;

/**
 * A muzzle device's flash (ticket 19): a suppressor shows none and barely
 * lights the scene, and wisps a little more smoke out of its can; a
 * compensator throws a bigger, brighter flash out of its ports. Both are what
 * every player sees, so the compensator's steadier gun is paid for in sight.
 */
const DEVICE_FLASH: Readonly<Record<MuzzleId, { readonly flash: number; readonly light: number; readonly smoke: number }>> = {
  suppressor: { flash: 0, light: 0.12, smoke: 1.25 },
  compensator: { flash: 1.45, light: 1.35, smoke: 1 },
};

type N = Node<'float'>;
type N3 = Node<'vec3'>;

interface Particle {
  p: Vector3;
  v: Vector3;
  age: number;
  life: number;
  size: number;
  stretch: number;
  grow: number;
  spin: number;
  rot: number;
  alpha: number;
  gravity: number;
  drag: number;
  color: Color;
  /** How much direct sun reaches it, 0 to 1 (what is lit is lit by it). */
  sun: number;
  /** Its own place in the noise, so no two puffs are the same shape. */
  seed: number;
  /** The light round where it was born against open ground's, per channel (see ambientTint): a room's dim warm light indoors. */
  ambient: Vec3;
}

/**
 * What a particle is drawn as. `puff`: smoke and dust, a billow lit by the sun
 * and the sky that breaks up as it dies. `chip`: a solid fragment. `spark`: a
 * bright streak along its own flight. `flame`: fire, white at the heart.
 * `ring`: a thin bright ring, for a blast's shock.
 */
type Kind = 'puff' | 'chip' | 'glass' | 'spark' | 'flame' | 'ring';

/** Rapid-fire barrel heat-wisp tracker: after 6+ rapid shots, emits subtle rising heat-smoke wisps once firing pauses. */
export const BARREL_HEAT_SHOTS = 6;
const BARREL_HEAT_GAP = 0.45;
const BARREL_HEAT_PAUSE = 0.14;
const BARREL_HEAT_DECAY = 0.45;
const BARREL_HEAT_INTERVAL = 0.085;

export class BarrelHeatTracker {
  #burst = 0;
  #lastShot = -Infinity;
  #heat = 0;
  #emitClock = 0;

  /** Records a local firearm shot at simulation time `time` (s). */
  recordShot(time: number): void {
    if (time - this.#lastShot <= BARREL_HEAT_GAP) this.#burst += 1;
    else this.#burst = 1;
    this.#lastShot = time;
    if (this.#burst >= BARREL_HEAT_SHOTS) {
      this.#heat = Math.min(1, 0.55 + (this.#burst - BARREL_HEAT_SHOTS) * 0.09);
    }
  }

  /** Clears heat (on weapon switch, death, or respawn). */
  reset(): void {
    this.#burst = 0;
    this.#lastShot = -Infinity;
    this.#heat = 0;
    this.#emitClock = 0;
  }

  get heat(): number {
    return this.#heat;
  }

  get burst(): number {
    return this.#burst;
  }

  /** Advances heat cooling and reports whether a rising barrel heat-smoke wisp should emit this frame. */
  update(time: number, dt: number): { readonly active: boolean; readonly intensity: number; readonly shouldEmit: boolean } {
    if (this.#heat <= 0) return { active: false, intensity: 0, shouldEmit: false };
    const since = time - this.#lastShot;
    if (since < BARREL_HEAT_PAUSE) return { active: false, intensity: this.#heat, shouldEmit: false };
    this.#heat = Math.max(0, this.#heat - dt * BARREL_HEAT_DECAY);
    if (this.#heat < 0.05) {
      this.#heat = 0;
      this.#burst = 0;
      return { active: false, intensity: 0, shouldEmit: false };
    }
    this.#emitClock += dt;
    const shouldEmit = this.#emitClock >= BARREL_HEAT_INTERVAL;
    if (shouldEmit) this.#emitClock -= BARREL_HEAT_INTERVAL;
    return { active: true, intensity: this.#heat, shouldEmit };
  }
}

const tmp = new Object3D();
const tmpQ = new Quaternion();
const tmpEye = new Vector3();
const tmpLook = new Vector3();
const tmpScale = new Vector3();
/** A spent case's length (m): a 5.56 case. */
export const CASING_LENGTH = 0.045;
/** The longest a case is drawn, as a share of the screen's height (40 px at 1080). */
export const CASING_MAX_SCREEN = 40 / 1080;

/** Weapon-specific ejected casing specification: Harrow 12 ejects red 12ga hulls; pistol/smg/rifle/sniper brass scales to caliber. */
export interface CasingSpec {
  readonly kind: 'brass' | 'hull';
  /** Physical length (m), used for CASING_MAX_SCREEN clamping. */
  readonly length: number;
  /** Scale along cylinder axis (length) relative to the base mesh. */
  readonly lengthScale: number;
  /** Scale across cylinder radius relative to the base mesh. */
  readonly radiusScale: number;
}

const CASING_SPECS: Readonly<Record<WeaponId, CasingSpec>> = {
  shotgun: { kind: 'hull', length: 0.068, lengthScale: 1, radiusScale: 1 },
  pistol: { kind: 'brass', length: 0.024, lengthScale: 0.54, radiusScale: 0.94 },
  smg: { kind: 'brass', length: 0.024, lengthScale: 0.54, radiusScale: 0.94 },
  m4a1: { kind: 'brass', length: CASING_LENGTH, lengthScale: 1, radiusScale: 1 },
  burst: { kind: 'brass', length: CASING_LENGTH, lengthScale: 1, radiusScale: 1 },
  lmg: { kind: 'brass', length: 0.052, lengthScale: 1.15, radiusScale: 1.06 },
  revolver: { kind: 'brass', length: 0.036, lengthScale: 0.8, radiusScale: 1.05 },
  dmr: { kind: 'brass', length: 0.06, lengthScale: 1.33, radiusScale: 1.16 },
  sniper: { kind: 'brass', length: 0.064, lengthScale: 1.42, radiusScale: 1.22 },
};

export function casingSpec(weapon: WeaponId): CasingSpec {
  return CASING_SPECS[weapon] ?? CASING_SPECS.m4a1;
}
const tmpRight = new Vector3();
const tmpUp = new Vector3();
const Z = new Vector3(0, 0, 1);
const WHITE: Vec3 = [1, 1, 1];
/** A puff gathers the room's light from every side, so in a dim room it stays paler than the walls behind it rather than soot-dark. */
const scattered = (c: Vec3): Vec3 => [c[0] ** 0.7, c[1] ** 0.7, c[2] ** 0.7];
const tmpU = new Vector3();
const tmpV = new Vector3();
const tmpW = new Vector3();
/**
 * The newest shot's light, for the smoke round the muzzle to catch: where it is (xyz) and how strong now (w, 1 at a
 * plain rifle's flash, 0 when out). The scene's surfaces get it from the shot's point light; puffs are unlit quads.
 */
export const shotGlow = uniform(new Vector4(0, 0, 0, 0));
/** The flash's light on smoke: orange-white, the colour of the flash's tongues. */
const GLOW_COLOR = vec3(1, 0.7, 0.42);
/** How far (m) from the flash its light on smoke falls to half. */
const GLOW_REACH = 0.55;
/**
 * Muzzle smoke's own shade: pale, as burnt powder's is. A mid grey (0xb4b6b8) drew a burst's haze in a room at half
 * the brightness of the plaster behind it, a dark smudge over the sights (review 2026-11-12d).
 */
const MUZZLE_SMOKE = 0xd6d6d4;
/** How far (m) behind a puff a surface must be for the puff to show in full: nearer, it fades, so smoke meets a wall or the ground without a hard line. */
const SOFT = 0.35;
/** How much longer than wide a spark is drawn, per m/s of its speed. */
const STREAK = 0.55;
/**
 * A chip or drop nearer the eye than this (m) is not drawn, and it shows in full only from CHIP_CLEAR out. Debris is
 * thrown back towards the shooter, and a splinter passing a hand from the camera drew as a flat grey card taller than
 * the gun, standing over the crosshair (review 2026-11-12g, 05).
 */
export const CHIP_GONE = 0.15;
export const CHIP_CLEAR = 0.4;
/** The most of the view (rad) a chip may span along its length: a fleck stays a fleck however near it flies. */
export const CHIP_ARC = 0.08;
const camAt = new Vector3();
/**
 * Where your own muzzle flash and smoke part round the aim point, the middle of the screen, as fractions of the view's
 * height: clear inside the first, in full from the second out. Down the sights your muzzle sits just under the aim
 * point, and its flash and the haze of a burst stood over the very target you were shooting, so most kills were hidden
 * (review 2026-11-14b, defect 2). Well-loved shooters keep the sight picture readable while firing: the flash plays
 * round the front sight, not over the target. ~43 px clear and ~92 px to full on a 1080 px view: a man at 25 m stands
 * about 45 px tall.
 */
const SIGHT_CLEAR = [0.04, 0.085] as const;
/**
 * Below the aim point the clearing reaches this many times further: a body you kill at 15-40 m falls to the ground 30-60
 * px under the aim point, beside the front sight, where the flash's tongues and a burst's haze stood, and a held trigger
 * hid every rifle kill but one there (review 2026-11-14e). ~73 px clear and ~156 px to full straight down.
 */
const SIGHT_CLEAR_BELOW = 1.7;
/** Smoke nearer the eye than the first (m) parts round the aim point in full, and from the second out not at all: that near, it is mostly your own muzzle's. */
const SIGHT_SMOKE_NEAR = [2.5, 4] as const;
/** 0 at the aim point, rising to 1 at SIGHT_CLEAR[1] of the view's height from it (SIGHT_CLEAR_BELOW times that below it). */
function sightline(): N {
  const off = screenUV.sub(0.5);
  // screenUV runs top to bottom, so below the aim point is y > 0.5.
  const down = mix(float(1), float(1 / SIGHT_CLEAR_BELOW), step(float(0), off.y));
  const d = vec2(off.x.mul(screenSize.x.div(screenSize.y)), off.y.mul(down)).length();
  return smoothstep(float(SIGHT_CLEAR[0]), float(SIGHT_CLEAR[1]), d);
}

function particleMaterial(kind: Kind, clearSight = false): MeshBasicNodeMaterial {
  const additive = kind === 'spark' || kind === 'flame' || kind === 'ring';
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: additive ? AdditiveBlending : NormalBlending });
  // alpha, roll (rad), age (0 to 1), sun (0 to 1).
  const data = attribute<'vec4'>('pData', 'vec4');
  const tint = attribute<'vec3'>('pColor', 'vec3') as unknown as N3;
  const seed = attribute<'float'>('pSeed', 'float');
  const alpha = data.x;
  const roll = data.y;
  const age = data.z;
  const sun = data.w;
  const p = uv().sub(0.5).mul(2);
  const r = p.length();
  // The noise every soft shape is cut from: the sky's fine billows, each particle reading its own patch.
  const billow = (cloudAt(uv().mul(0.21).add(vec2(seed, seed.mul(7.31))) as never) as unknown as { b: N }).b;
  // Fades where the world stands just behind, so a cloud has no hard edge where it meets a wall.
  const soft = clamp(viewportLinearDepth.sub(linearDepth()).mul(cameraFar.sub(cameraNear)).div(SOFT), 0, 1);

  if (kind === 'puff') {
    // Smoke and dust take the sky's light scaled to the light round them: under a roof, a dark room's, not the open sky's
    // (review 2026-11-12d: muzzle smoke indoors was a pale blue cloud in a dim beige room).
    const around = attribute<'vec3'>('pAmbient', 'vec3') as unknown as N3;
    // A ball's normal, roughened by the billows, in view space (the quad is rolled, so the normal is rolled back).
    const c = cos(roll);
    const s = sin(roll);
    const bump = billow.sub(0.5).mul(0.9);
    const n = normalize(vec3(p.x.mul(c).sub(p.y.mul(s)).add(bump), p.x.mul(s).add(p.y.mul(c)).add(bump), sqrt(max(float(1).sub(r.mul(r)), float(0.02)))));
    const toSun = sunDir.transformDirection(cameraViewMatrix);
    const facing = dot(n, toSun).mul(0.5).add(0.5);
    const ambient = horizonColor.add(skyZenith).mul(0.5).mul(sun.mul(0.3).add(0.7)).mul(around);
    // Lit by the shot as well, so a burst's haze flickers orange at the barrel with each round (review 2026-11-12d: no
    // readable flash in a firing frame; indoors the haze was a dark smudge while the walls round it lit up with each shot).
    const near = positionWorld.sub(shotGlow.xyz).length().div(GLOW_REACH);
    const glow = GLOW_COLOR.mul(shotGlow.w.mul(1.6).div(near.mul(near).add(1)));
    const lit = tint.mul(ambient.add(sunColor.mul(sun).mul(facing.mul(facing)).mul(0.6)).add(glow)) as N3;
    material.colorNode = haze(lit) as never;
    // Breaks into wisps as it ages: the noise eats further in.
    const body = float(1).sub(r).sub(billow.mul(age.mul(0.65).add(0.22)));
    const opacity = smoothstep(float(0), float(0.3), body).mul(alpha).mul(soft);
    if (clearSight) {
      const near = float(1).sub(smoothstep(float(SIGHT_SMOKE_NEAR[0]), float(SIGHT_SMOKE_NEAR[1]), positionWorld.sub(cameraPosition).length()));
      material.opacityNode = opacity.mul(mix(float(1), sightline(), near));
    } else material.opacityNode = opacity;
  } else if (kind === 'chip') {
    const around = attribute<'vec3'>('pAmbient', 'vec3') as unknown as N3;
    const ambient = horizonColor.add(skyZenith).mul(0.5).mul(sun.mul(0.3).add(0.7)).mul(around);
    // Two faces: one side of the shard catches the light and the other is in its own shade, and the tumble turns which
    // face is lit, so a chip glints as it spins instead of lying flat and even as a card.
    const facet = mix(float(0.62), float(1.2), smoothstep(float(-0.8), float(0.8), p.x.add(p.y.mul(0.25))));
    const glint = cos(roll.mul(2).add(seed.mul(6.28))).mul(0.2).add(1);
    material.colorNode = haze(tint.mul(ambient.add(sunColor.mul(sun).mul(0.3))).mul(facet.mul(glint)) as N3) as never;
    // A shard: a lopsided diamond.
    material.opacityNode = step(abs(p.x).add(abs(p.y).mul(0.62)).add(p.x.mul(p.y).mul(0.4)), float(0.86)).mul(alpha);
  } else if (kind === 'glass') {
    const around = attribute<'vec3'>('pAmbient', 'vec3') as unknown as N3;
    const ambient = horizonColor.add(skyZenith).mul(0.5).mul(sun.mul(0.35).add(0.65)).mul(around);
    // Glittering crystalline shard: sharp faceted specular flash as it tumbles in flight (multiply instead of pow to avoid WGSL NaN).
    const s = clamp(cos(roll.mul(3.0).add(seed.mul(12.56))).mul(0.5).add(0.5), 0, 1);
    const sparkle = s.mul(s).mul(s);
    const edge = smoothstep(float(0.35), float(0.88), abs(p.x).add(abs(p.y).mul(0.7)));
    const spec = vec3(1.0, 0.99, 0.96).mul(sparkle.mul(1.85).add(edge.mul(0.45)));
    material.colorNode = haze(tint.mul(ambient.add(sunColor.mul(sun).mul(0.5))).add(spec) as N3) as never;
    // Sharp triangular/polygonal glass splinter.
    const tri = step(abs(p.x).add(abs(p.y).mul(0.55)).add(p.x.mul(p.y).mul(0.48)), float(0.88));
    material.opacityNode = tri.mul(alpha.mul(mix(float(0.68), float(0.98), clamp(sparkle.add(edge), 0, 1))));
  } else if (kind === 'spark') {
    const across = clamp(float(1).sub(abs(p.x)), 0, 1);
    const along = clamp(float(1).sub(abs(p.y)), 0, 1);
    const shape = across.mul(across).mul(along);
    material.colorNode = tint.mul(shape.mul(5)).add(vec3(1, 0.95, 0.8).mul(shape.mul(shape).mul(6))) as never;
    material.opacityNode = shape.mul(alpha);
  } else if (kind === 'flame') {
    const body = clamp(float(1).sub(r).sub(billow.mul(age.mul(0.5).add(0.3))).mul(2.2), 0, 1);
    // White at the heart, the particle's own colour around it, a dull red where it thins and as it dies.
    const heart = smoothstep(float(0.55), float(1), body).mul(float(1).sub(age));
    const ember = mix(vec3(0.7, 0.1, 0.02), tint, smoothstep(float(0.1), float(0.6), body.mul(float(1.15).sub(age))));
    material.colorNode = ember.mul(body.mul(3.2)).add(vec3(1, 0.9, 0.7).mul(heart.mul(7))) as never;
    material.opacityNode = body.mul(alpha).mul(soft);
  } else {
    const width = float(0.2).sub(age.mul(0.12));
    const band = clamp(float(1).sub(abs(r.sub(float(1).sub(width))).div(width)), 0, 1);
    material.colorNode = tint.mul(band.mul(2.5)) as never;
    material.opacityNode = band.mul(band).mul(alpha).mul(soft);
  }
  return material;
}

/** A pool of camera-facing quads drawn in one instanced draw call, each with its own colour, age and light. */
class ParticleLayer {
  readonly mesh: InstancedMesh;
  readonly #data: InstancedBufferAttribute;
  readonly #color: InstancedBufferAttribute;
  readonly #seed: InstancedBufferAttribute;
  readonly #ambient: InstancedBufferAttribute | null;
  readonly #particles: Particle[] = [];
  /** The baked light probes, for the light round a puff or chip where it is born; null on a map without them. */
  probes: ProbeField | null = null;
  readonly #max: number;
  readonly #kind: Kind;
  /** What the picture's share of particles owes this layer: an emission is drawn each time it reaches one. */
  #owed = 1;
  /** Drawn in full whatever the picture's particle share: what it shows decides a fight (a smoke cloud). */
  readonly #essential: boolean;
  /** Holds its alpha through its life and fades only at the end, instead of fading from the start. */
  readonly #steady: boolean;

  constructor(max: number, kind: Kind, options: { essential?: boolean; steady?: boolean; clearSight?: boolean } = {}) {
    this.#max = max;
    this.#kind = kind;
    this.#essential = options.essential === true;
    this.#steady = options.steady === true;
    const geometry = new PlaneGeometry(1, 1);
    this.#data = new InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.#color = new InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.#seed = new InstancedBufferAttribute(new Float32Array(max), 1);
    const probeLit = kind === 'puff' || kind === 'chip' || kind === 'glass';
    this.#ambient = probeLit ? new InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3) : null;
    for (const a of [this.#data, this.#color, this.#seed]) a.setUsage(DynamicDrawUsage);
    geometry.setAttribute('pData', this.#data);
    geometry.setAttribute('pColor', this.#color);
    geometry.setAttribute('pSeed', this.#seed);
    if (this.#ambient) {
      this.#ambient.setUsage(DynamicDrawUsage);
      geometry.setAttribute('pAmbient', this.#ambient);
    }
    this.mesh = new InstancedMesh(geometry, particleMaterial(kind, options.clearSight === true), max);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    // Hidden while empty: a soft particle asks for a copy of the frame's depth, which nothing should pay for when there is no smoke.
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = kind === 'puff' || kind === 'chip' || kind === 'glass' ? 2 : 3;
  }

  emit(p: Partial<Particle> & { p: Vector3 }): void {
    // The look may draw a share of the particles: every nth emission, so a burst thins evenly and a lone puff still shows.
    const share = this.#essential ? 1 : PICTURE.particles;
    if (share < 1) {
      this.#owed += share;
      if (this.#owed < 1) return;
      this.#owed -= 1;
    }
    if (this.#particles.length >= this.#max) this.#particles.shift();
    this.#particles.push({
      v: new Vector3(),
      age: 0,
      life: 1,
      size: 0.1,
      stretch: 1,
      grow: 0,
      spin: 0,
      rot: Math.random() * Math.PI * 2,
      alpha: 1,
      gravity: 0,
      drag: 0,
      color: new Color(1, 1, 1),
      sun: 1,
      seed: Math.random(),
      ambient: this.probes && (this.#kind === 'puff' || this.#kind === 'chip' || this.#kind === 'glass') ? scattered(ambientTint(this.probes.sample([p.p.x, p.p.y, p.p.z]))) : WHITE,
      ...p,
    });
  }

  update(dt: number, camera: Camera): void {
    const list = this.#particles;
    if (list.length === 0) {
      this.mesh.count = 0;
      this.mesh.visible = false;
      return;
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const q = list[i] as Particle;
      q.age += dt;
      if (q.age >= q.life) {
        list.splice(i, 1);
        continue;
      }
      q.v.y -= q.gravity * dt;
      q.v.multiplyScalar(Math.exp(-q.drag * dt));
      q.p.addScaledVector(q.v, dt);
      q.rot += q.spin * dt;
    }
    const streaks = this.#kind === 'spark';
    const debris = this.#kind === 'chip' || this.#kind === 'glass';
    // Where the eye is this frame: the camera has moved since its world matrix was last made, at the last render.
    if (debris) camera.getWorldPosition(camAt);
    if (streaks) {
      tmpRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
      tmpUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    }
    for (let i = 0; i < list.length; i++) {
      const q = list[i] as Particle;
      const t = q.age / q.life;
      let roll = q.rot;
      let stretch = q.stretch;
      if (streaks) {
        // Drawn along its flight as the camera sees it, longer the faster it goes.
        const x = q.v.dot(tmpRight);
        const y = q.v.dot(tmpUp);
        roll = Math.atan2(y, x) - Math.PI / 2;
        stretch = 1 + Math.min(14, Math.hypot(x, y) * STREAK);
      }
      tmp.position.copy(q.p);
      tmp.quaternion.copy(camera.quaternion).multiply(tmpQ.setFromAxisAngle(Z, roll));
      let size = Math.max(0, q.size + q.grow * q.age);
      let near = 1;
      if (debris) {
        const d = q.p.distanceTo(camAt);
        const span = size * Math.max(1, stretch);
        if (span > d * CHIP_ARC) size *= (d * CHIP_ARC) / span;
        near = Math.min(1, Math.max(0, (d - CHIP_GONE) / (CHIP_CLEAR - CHIP_GONE)));
      }
      tmp.scale.set(size, size * stretch, size);
      tmp.updateMatrix();
      this.mesh.setMatrixAt(i, tmp.matrix);
      // Quick fade in, long fade out.
      const fade = near * (this.#steady ? Math.min(1, t * 5) * (1 - t * t * t) : Math.min(1, t * 12) * (1 - t) * (1 - t));
      this.#data.setXYZW(i, q.alpha * fade, roll, t, q.sun);
      this.#color.setXYZ(i, q.color.r, q.color.g, q.color.b);
      this.#seed.setX(i, q.seed);
      this.#ambient?.setXYZ(i, q.ambient[0], q.ambient[1], q.ambient[2]);
    }
    this.mesh.count = list.length;
    this.mesh.visible = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.#data.needsUpdate = true;
    this.#color.needsUpdate = true;
    this.#seed.needsUpdate = true;
    if (this.#ambient) this.#ambient.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicNodeMaterial).dispose();
  }
}

/**
 * A bullet hole, for a decal that modulates the surface under it (×2, so 0.5 leaves it as it is) and so takes whatever light
 * that surface has, sun, shade or a dark room: a small dark core in a jagged, splintered crater of knocked-off material, shaded as
 * a dent lit from above (texture up is laid along the wall's up), a faint dust halo and a few chips thrown out of it.
 * Linear values; transparent outside. Drawn from one height field: flat surface, a sharp spalled rim, the crater falling away to the core.
 */
function holeTile(S: number): Uint8ClampedArray<ArrayBuffer> {
  const mid = S / 2 - 0.5;
  // A ragged radius round the centre: random reaches at even steps, softened with their neighbours and eased between.
  const outline = (radius: number, wobble: number): ((a: number) => number) => {
    const n = 18;
    const raw = Array.from({ length: n }, () => 1 + (Math.random() * 2 - 1) * wobble);
    const soft = raw.map((v, i) => (raw[(i + n - 1) % n]! + v * 2 + raw[(i + 1) % n]!) / 4);
    return (a) => {
      const f = ((a / (Math.PI * 2)) * n + n) % n;
      const i = Math.floor(f);
      const e = (1 - Math.cos((f - i) * Math.PI)) / 2;
      return radius * (soft[i % n]! * (1 - e) + soft[(i + 1) % n]! * e);
    };
  };
  // The crater is a little over twice the core's width: wide enough to read as wood or plaster knocked off round the hole,
  // not so wide that up close it reads as a pale disc stuck on the wall.
  const rim = outline(S * (0.1 + Math.random() * 0.03), 0.5);
  const core = outline(S * 0.048, 0.22);
  // Splinters: the broken surface in streaks running out from the hole, each angle its own, with a little fine grit over them.
  // Two scales of angular noise, fine over coarse, so the streaks run irregular rather than in even petals.
  const noise = (n: number): ((a: number) => number) => {
    const v = Array.from({ length: n }, () => Math.random());
    return (a) => {
      const f = ((a / (Math.PI * 2)) * n + n) % n;
      const i = Math.floor(f);
      return v[i % n]! * (1 - (f - i)) + v[(i + 1) % n]! * (f - i);
    };
  };
  const fine = noise(157);
  const coarse = noise(23);
  const streak = (a: number): number => fine(a) * 0.6 + coarse(a) * 0.4;
  const grit = new Float32Array(S * S).map(() => Math.random());
  const height = new Float32Array(S * S);
  const ring = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = x - mid;
      const dy = y - mid;
      const r = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      const rc = rim(a);
      const rh = core(a);
      const i = y * S + x;
      // 0 on the surface; inside the rim a step down, then a slope to the core, which is deeper still.
      const t = Math.min(1, Math.max(0, (rc - r) / Math.max(1, rc - rh)));
      height[i] = r < rh ? -1.6 : r < rc ? -0.35 - 0.65 * t + (streak(a) - 0.5) * 0.16 + (grit[i]! - 0.5) * 0.08 : 0;
      ring[i] = r / rc;
    }
  const at = (x: number, y: number): number => height[Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))]!;
  const chips = Array.from({ length: 7 }, () => {
    const a = Math.random() * Math.PI * 2;
    const d = rim(a) * (1.1 + Math.random() * 0.6);
    return { x: mid + Math.cos(a) * d, y: mid + Math.sin(a) * d, r: (S / 128) * (0.8 + Math.random() * 1.3) };
  });
  // Light from above and in front: canvas up is the wall's up.
  const L = [0, 0.6, 0.8] as const;
  const data = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const h = height[i]!;
      const q = ring[i]!;
      let value: number;
      let alpha: number;
      if (h < -1) {
        value = 0.05;
        alpha = 1;
      } else if (q < 1) {
        // The crater's slopes: canvas y runs down, so its slope up the wall flips sign.
        const nx = -(at(x + 1, y) - at(x - 1, y)) * 2.2 * (S / 128);
        const ny = (at(x, y + 1) - at(x, y - 1)) * 2.2 * (S / 128);
        const lit = Math.max(0.15, (nx * L[0] + ny * L[1] + L[2]) / Math.hypot(nx, ny, 1) / L[2]);
        // Lit about as the surface is, so the dent shows by its shading and its lit lower lip rather than as a pale fill.
        value = 0.56 * lit * (0.8 + 0.2 * q) * (0.85 + streak(Math.atan2(y - mid, x - mid)) * 0.3);
        alpha = 1;
      } else {
        // Dust: a thin darker haze falling off over about the crater's own width, and a few pale chips.
        const fall = Math.max(0, 1 - (q - 1) / 0.8);
        // The chips lie within 1.7 of the crater's radius, plus their own size: past 2 there are none to test.
        const chip = q < 2 && chips.some((c) => Math.hypot(x - c.x, y - c.y) < c.r);
        value = chip ? 0.62 : 0.4;
        alpha = chip ? 0.9 : 0.35 * fall * fall;
      }
      const v = Math.min(1, value) * 255;
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
      data[i * 4 + 3] = alpha * 255;
    }
  return data;
}

/** Four bullet holes (`holeTile`), two by two: a decal shows the one its slot picks. Linear: 128 is the neutral grey of a ×2 modulate. */
function holeTexture(): DataTexture {
  // 256 px a hole, so one a hand from the eye is still sharp.
  const S = 256;
  const { canvas: c, ctx: g } = makeCpuCanvas(S * 2, S * 2);
  for (let k = 0; k < 4; k++) g?.putImageData(new ImageData(holeTile(S), S, S), (k % 2) * S, Math.floor(k / 2) * S);
  return canvasToDataTexture(c);
}

function splatTexture(): DataTexture {
  const { canvas: c, ctx: g } = makeCpuCanvas(64, 64);
  if (g) {
    g.fillStyle = 'rgba(255,255,255,1)';
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * 20;
      g.beginPath();
      g.arc(32 + Math.cos(a) * d, 32 + Math.sin(a) * d, 4 + Math.random() * 9, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = canvasToDataTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/**
 * Instanced, ring-buffered decals laid flat on surfaces. A `modulate` layer doesn't light itself: it multiplies the surface
 * under it by twice its texture (0.5 leaves it be), tinted by each decal's colour where it covers, so it carries that
 * surface's own light (baked shade, a dark room) and can't stand out from it the way a lit sticker does. Its decals also
 * stand upright on walls.
 */
class DecalLayer {
  readonly mesh: InstancedMesh;
  #next = 0;
  readonly #max: number;
  readonly #upright: boolean;
  /** Each decal's point, normal and size, for a modulate layer's overlap test. */
  readonly #laid: Float32Array;

  constructor(max: number, texture: DataTexture, modulate = false) {
    this.#max = max;
    this.#upright = modulate;
    this.#laid = new Float32Array(modulate ? max * 7 : 0);
    const laid = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    let material: MeshStandardNodeMaterial | MeshBasicNodeMaterial;
    if (modulate) {
      const m = new MeshBasicNodeMaterial({ ...laid, fog: false, toneMapped: false });
      // Four decals to the texture, two by two: the slot picks which.
      const t = textureNode(texture, uv().mul(0.5).add(vec2(float(instanceIndex.mod(2)), float(instanceIndex.div(2).mod(2))).mul(0.5)));
      // The instance colour multiplies the colour node afterwards: divided out where the decal is clear, so it tints only what it covers.
      m.colorNode = mix(vec3(0.5).div(instanceColor), t.rgb, t.a);
      m.blending = CustomBlending;
      m.blendEquation = AddEquation;
      m.blendSrc = DstColorFactor;
      m.blendDst = SrcColorFactor;
      m.blendSrcAlpha = ZeroFactor;
      m.blendDstAlpha = OneFactor;
      material = m;
    } else material = new MeshStandardNodeMaterial({ map: texture, ...laid, roughness: 0.9 });
    this.mesh = new InstancedMesh(new PlaneGeometry(1, 1), material, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.setColorAt(0, new Color(1, 1, 1));
  }

  add(point: Vec3, normal: Vec3, size: number, color: Color): void {
    // A modulate decal multiplies what is under it, so stacked ones compound into a dark blot: a shot into a hole already
    // there widens nothing new, and lays no second decal.
    if (this.#laid.length > 0 && this.#overlaps(point, normal, size)) return;
    const n = new Vector3(normal[0], normal[1], normal[2]);
    tmp.position.set(point[0], point[1], point[2]).addScaledVector(n, 0.004);
    tmp.quaternion.setFromUnitVectors(Z, n);
    // On a wall an upright decal's texture up runs up the wall, a little askew; on a floor or ceiling, any way round.
    let spin = Math.random() * Math.PI * 2;
    if (this.#upright && Math.abs(n.y) < 0.9) {
      const up = tmpV.set(0, 1, 0).applyQuaternion(tmp.quaternion);
      const want = tmpW.set(0, 1, 0).addScaledVector(n, -n.y).normalize();
      spin = Math.atan2(tmpU.crossVectors(up, want).dot(n), up.dot(want)) + (Math.random() - 0.5) * 0.5;
    }
    tmp.quaternion.multiply(tmpQ.setFromAxisAngle(Z, spin));
    tmp.scale.setScalar(size);
    tmp.updateMatrix();
    const i = this.#next;
    if (this.#laid.length > 0) this.#laid.set([point[0], point[1], point[2], normal[0], normal[1], normal[2], size], i * 7);
    this.mesh.setMatrixAt(i, tmp.matrix);
    this.mesh.setColorAt(i, color);
    this.#next = (i + 1) % this.#max;
    this.mesh.count = Math.max(this.mesh.count, i + 1);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Whether a decal laid at `point` would sit in one already there: its centre inside that one's crater, on the same face. */
  #overlaps(point: Vec3, normal: Vec3, size: number): boolean {
    const d = this.#laid;
    for (let i = 0; i < this.mesh.count; i++) {
      const o = i * 7;
      if (normal[0] * d[o + 3]! + normal[1] * d[o + 4]! + normal[2] * d[o + 5]! < 0.9) continue;
      // The crater reaches 0.10 to 0.13 of a decal's size, up to about 0.2 where its outline wobbles out, and its dust a
      // little past that: a shot landing further off leaves a hole of its own.
      const reach = 0.24 * Math.min(size, d[o + 6]!);
      const dx = point[0] - d[o]!;
      const dy = point[1] - d[o + 1]!;
      const dz = point[2] - d[o + 2]!;
      if (dx * dx + dy * dy + dz * dz < reach * reach) return true;
    }
    return false;
  }
}

interface Casing {
  p: Vector3;
  v: Vector3;
  q: Quaternion;
  spin: Vector3;
  age: number;
  resting: boolean;
  bounces: number;
  kind: 'brass' | 'hull';
  length: number;
  lengthScale: number;
  radiusScale: number;
}

interface GroundRing {
  p: Vector3;
  age: number;
  life: number;
  startSize: number;
  endSize: number;
  alpha: number;
  rot: number;
  seed: number;
  sun: number;
  color: Color;
}

/**
 * Horizontal ground-plane expanding dust shockwave ring for frag blasts:
 * laid flat just above the ground surface with turbulent billowing dust edges.
 */
class GroundRingLayer {
  readonly mesh: InstancedMesh;
  readonly #data: InstancedBufferAttribute;
  readonly #color: InstancedBufferAttribute;
  readonly #seed: InstancedBufferAttribute;
  readonly #rings: GroundRing[] = [];
  readonly #max: number;

  constructor(capacity: number) {
    this.#max = capacity;
    const geometry = new PlaneGeometry(1, 1);
    geometry.rotateX(-Math.PI / 2);
    this.#data = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.#color = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.#seed = new InstancedBufferAttribute(new Float32Array(capacity), 1);
    for (const a of [this.#data, this.#color, this.#seed]) a.setUsage(DynamicDrawUsage);
    geometry.setAttribute('pData', this.#data);
    geometry.setAttribute('pColor', this.#color);
    geometry.setAttribute('pSeed', this.#seed);

    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: NormalBlending });
    const data = attribute<'vec4'>('pData', 'vec4');
    const tint = attribute<'vec3'>('pColor', 'vec3') as unknown as N3;
    const seed = attribute<'float'>('pSeed', 'float');
    const alpha = data.x;
    const age = data.z;
    const sun = data.w;
    const p = uv().sub(0.5).mul(2);
    const r = p.length();
    const billow = (cloudAt(uv().mul(0.32).add(vec2(seed, seed.mul(5.17))) as never) as unknown as { b: N }).b;
    const bandWidth = float(0.28).sub(age.mul(0.14));
    const ringDist = abs(r.sub(float(0.86).sub(bandWidth.mul(0.5)))).div(max(bandWidth, float(0.05)));
    const crest = clamp(float(1).sub(ringDist).add(billow.sub(0.5).mul(0.55)), 0, 1);
    const body = smoothstep(float(0.08), float(0.72), crest).mul(step(r, float(1)));
    const ambient = horizonColor.add(skyZenith).mul(0.5).mul(sun.mul(0.35).add(0.65));
    const lit = tint.mul(ambient.add(sunColor.mul(sun).mul(0.55))) as N3;
    material.colorNode = haze(lit) as never;
    material.opacityNode = body.mul(alpha);

    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.name = 'blast-ground-rings';
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  emit(ring: Omit<GroundRing, 'age' | 'rot' | 'seed'>): void {
    if (this.#rings.length >= this.#max) this.#rings.shift();
    this.#rings.push({ ...ring, age: 0, rot: Math.random() * Math.PI * 2, seed: Math.random() });
  }

  update(dt: number): void {
    const list = this.#rings;
    if (list.length === 0) {
      this.mesh.count = 0;
      this.mesh.visible = false;
      return;
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const r = list[i]!;
      r.age += dt;
      if (r.age >= r.life) list.splice(i, 1);
    }
    for (let i = 0; i < list.length; i++) {
      const r = list[i]!;
      const t = Math.min(1, r.age / r.life);
      // Fast initial shockwave expansion that decelerates into a rolling dust ring.
      const expand = 1 - Math.pow(1 - t, 2.4);
      const size = r.startSize + (r.endSize - r.startSize) * expand;
      tmp.position.copy(r.p);
      tmp.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), r.rot);
      tmp.scale.set(size, 1, size);
      tmp.updateMatrix();
      this.mesh.setMatrixAt(i, tmp.matrix);
      const fade = Math.min(1, t * 14) * Math.pow(1 - t, 1.5);
      this.#data.setXYZW(i, r.alpha * fade, r.rot, t, r.sun);
      this.#color.setXYZ(i, r.color.r, r.color.g, r.color.b);
      this.#seed.setX(i, r.seed);
    }
    this.mesh.count = list.length;
    this.mesh.visible = list.length > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.#data.needsUpdate = true;
    this.#color.needsUpdate = true;
    this.#seed.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicNodeMaterial).dispose();
  }
}

/** Red 12-gauge shotgun hull material: crimson ribbed plastic body (upper 74%) with bright brass base/rim (lower 26%). */
function shotgunHullMaterial(): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  const isBrass = step(uv().y, float(0.26));
  const rib = sin(uv().x.mul(Math.PI * 24)).mul(0.06).add(0.96);
  const crimson = vec3(0.68, 0.055, 0.05).mul(rib);
  const brass = vec3(0.84, 0.67, 0.28);
  m.colorNode = mix(crimson, brass, isBrass);
  m.metalnessNode = mix(float(0.06), float(0.84), isBrass);
  m.roughnessNode = mix(float(0.42), float(0.28), isBrass);
  // Subtle warm emissive floor so ejected red hulls stay legible in shadow just like brass casings.
  m.emissiveNode = mix(vec3(0.18, 0.018, 0.015), vec3(0.24, 0.17, 0.05), isBrass);
  return m;
}

const HOLE_TINT: Readonly<Record<Material, number>> = {
  concrete: 0xffffff,
  plaster: 0xffffff,
  metal: 0xe4e8ec,
  wood: 0xf0dcc0,
  dirt: 0x907860,
  grass: 0x907860,
  glass: 0xe0f0ff,
  brick: 0xc89a88,
  asphalt: 0x8a8a8a,
  gravel: 0x9a9080,
  sand: 0xb8a582,
  sheetMetal: 0xe4e8ec,
  plastic: 0xf0f0f0,
};

/** Dust and chip colour per material (sparks are used for metal and glass instead). */
const DUST: Partial<Record<Material, number>> = {
  // Sawdust and fresh splinters: pale, whatever the paint. Review 2026-11-12f (05) found the old dark brown hanging on
  // painted siding as soft brown blots round every burst.
  wood: 0xd4cab8,
  dirt: 0x7c6a52,
  grass: 0x7c6a52,
  plaster: 0xd8d4cc,
  brick: 0xa8604a,
  asphalt: 0x55575a,
  gravel: 0x8c8478,
  sand: 0xc9b58c,
  plastic: 0xe8e4dc,
};

const BLAST_COLOR = 0xffa860;
/** A flash's light: white with a cold edge. */
const FLASH_COLOR = 0xeef4ff;
/** Puffs a smoke cloud keeps standing at full size, and how long each lasts (s). */
const CLOUD_PUFFS = 56;
const CLOUD_PUFF_LIFE = 4.2;
/** A cloud thinned to this hides nothing (smokeHides), and is no longer fed. */
const CLOUD_FEED_FLOOR = 0.35;

export type SmokePuffLayer = 'core' | 'outer';

export interface SmokePuffProfile {
  readonly layer: SmokePuffLayer;
  readonly hex: number;
  readonly alpha: number;
  readonly size: number;
  readonly grow: number;
  readonly sunScale: number;
  readonly upward: number;
  readonly buoyancy: number;
  readonly drag: number;
}

/**
 * Two-stage volumetric smoke plume profile: darker, denser inner core puffs
 * beneath brighter sun-rimmed outer billows with slow upward curl.
 */
export function smokePuffProfile(layer: SmokePuffLayer, amount: number, rising: boolean): SmokePuffProfile {
  const a = Math.max(0.3, Math.min(1, amount));
  if (layer === 'core') {
    return {
      layer,
      hex: 0x8c8f8a,
      alpha: 0.95,
      size: 1.32 + 0.85 * a,
      grow: 0.14,
      sunScale: 0.58,
      upward: 0.05,
      buoyancy: -0.015,
      drag: rising ? 1.55 : 0.45,
    };
  }
  return {
    layer,
    hex: 0xdcdad2,
    alpha: 0.84,
    size: 1.05 + 0.72 * a,
    grow: 0.22,
    sunScale: 1,
    upward: 0.14,
    buoyancy: -0.045,
    drag: rising ? 1.35 : 0.36,
  };
}
/** The Preparation's key light: a soft warm white, bright enough to lift a Squad out of the dusk from a few metres. */
const KEY_COLOR = 0xffe6cc;
const KEY_INTENSITY = 26;

/** The muzzle light's falloff exponent, and the nearest a surface may sit before the light dims to spare it (m). */
const FLASH_DECAY = 1.6;
const FLASH_CLEAR = 1;
export function flashClearance(world: World, p: Vec3): number {
  let near = FLASH_CLEAR;
  // Exact, not sampled: a 6 cm handrail beside the light slips between any handful of rays.
  for (const i of world.bullets.inRect(p[0] - FLASH_CLEAR, p[2] - FLASH_CLEAR, p[0] + FLASH_CLEAR, p[2] + FLASH_CLEAR)) {
    const s = world.solids[i] as Solid;
    if (s.blocks !== 'players') near = Math.min(near, distanceToSolid(p, s));
  }
  if (world.terrain) near = Math.min(near, Math.max(0, p[1] - world.terrain.heightAt(p[0], p[2])));
  return (Math.max(near, 0.05) / FLASH_CLEAR) ** FLASH_DECAY;
}

/** How far `p` is from the solid's nearest point (0 inside it). */
function distanceToSolid(p: Vec3, s: Solid): number {
  const o = s.orientation;
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    let out: number;
    if (o) {
      const axis = o.axes[k] as Vec3;
      const along = (p[0] - o.center[0]) * axis[0] + (p[1] - o.center[1]) * axis[1] + (p[2] - o.center[2]) * axis[2];
      out = Math.abs(along) - (o.half[k] as number);
    } else out = Math.max((s.min[k] as number) - (p[k] as number), (p[k] as number) - (s.max[k] as number));
    if (out > 0) sum += out * out;
  }
  return Math.sqrt(sum);
}

/**
 * Combat effects: a muzzle flash that lights the scene, muzzle smoke after
 * sustained fire, ejected casings that bounce and settle, bullet-hole decals,
 * sparks or dust by surface material, and blood on player hits.
 */
export class Effects {
  readonly #world: World;
  readonly #root = new Group();
  readonly #lights: PointLight[] = [];
  readonly #lightAge: number[] = [];
  /** Each shot light's strength, by the gun that fired it. */
  readonly #lightPower: number[] = [];
  /** How much of each light reaches the surfaces round it: less with one a hand off (flashClearance). */
  readonly #lightClear: number[] = [];
  #nextLight = 0;
  readonly #sparks = new ParticleLayer(280, 'spark');
  readonly #dust = new ParticleLayer(260, 'puff');
  readonly #chips = new ParticleLayer(240, 'chip');
  /** Glittering angular glass shards (pre-warmed via #layers() / showSamples() so first shatter has 0 shader hitch). */
  readonly #glassShards = new ParticleLayer(180, 'glass', { essential: true });
  /** Muzzle, frag and flash smoke; it parts round the aim point when it drifts within a few metres of the eye (SIGHT_CLEAR). */
  readonly #smoke = new ParticleLayer(150, 'puff', { clearSight: true });
  readonly #blood = new ParticleLayer(60, 'puff');
  readonly #flames = new ParticleLayer(40, 'flame');
  readonly #rings = new ParticleLayer(6, 'ring');
  readonly #groundRings = new GroundRingLayer(6);
  /** The smoke tacticals' clouds (ticket 20): drawn in full whatever the particle share, since they decide who sees whom. */
  readonly #cloud = new ParticleLayer(CLOUD_PUFFS * 12, 'puff', { essential: true, steady: true });
  /** Each standing cloud's puffs and vent sparks owed (emitted as they reach one), by canister id. */
  readonly #clouds = new Map<number, { owed: number; sparkOwed: number; burst: boolean }>();
  /** The blast light now: a frag's orange, or a flash's brighter, shorter white. */
  #blastHex = BLAST_COLOR;
  #blastPeak = 80;
  #blastFor = 0.25;
  readonly #fires: readonly Vec3[];
  readonly #fire: ParticleLayer | null;
  readonly #fireSmoke: ParticleLayer | null;
  #fireClock = 0;
  #fireSmokeClock = 0;
  readonly #holes: DecalLayer;
  readonly #splats: DecalLayer;
  readonly #casingMesh: InstancedMesh;
  readonly #hullMesh: InstancedMesh;
  readonly #casings: Casing[] = [];
  /** Flashes on show, by age (s); a new one is -1 until the frame that first draws it, so a slow frame can't hide it unseen. */
  readonly #flashes: { mesh: Mesh; age: number }[] = [];
  readonly #falling: { mesh: Mesh; v: Vector3; spin: Vector3; age: number; resting: boolean }[] = [];
  readonly #flashMaterial: MeshBasicNodeMaterial;
  /** Your own gun's flash: parts round the aim point (SIGHT_CLEAR). */
  readonly #ownFlashMaterial: MeshBasicNodeMaterial;
  readonly #recentShots: number[] = [];
  /** A frag's flash: brighter and longer than a muzzle's. */
  readonly #blastLight = new PointLight(BLAST_COLOR, 0, 22, 1.4);
  #blastAge = 1;
  /** The Preparation's key light on the Squad, which borrows the frag's light (nothing explodes while it is on). */
  #key: Vec3 | null = null;
  #time = 0;
  /** Called when a casing hits a surface hard enough to be heard. */
  onCasingBounce: ((position: Vec3, material: Material, intensity: number) => void) | null = null;

  constructor(scene: Scene, world: World, fires: readonly Vec3[] = []) {
    this.#world = world;
    this.#fires = fires;
    this.#fire = fires.length ? new ParticleLayer(96, 'flame') : null;
    this.#fireSmoke = fires.length ? new ParticleLayer(64, 'puff') : null;
    if (this.#fire && this.#fireSmoke) {
      this.#fire.mesh.name = 'ambient-fire';
      this.#fireSmoke.mesh.name = 'ambient-fire-smoke';
    }
    for (let i = 0; i < 2; i++) {
      const light = new PointLight(0xffb468, 0, 9, FLASH_DECAY);
      this.#lights.push(light);
      this.#lightAge.push(1);
      this.#lightPower.push(1);
      this.#lightClear.push(1);
      this.#root.add(light);
    }
    this.#holes = new DecalLayer(220, holeTexture(), true);
    this.#splats = new DecalLayer(60, splatTexture());
    const casingGeometry = new CylinderGeometry(0.0048, 0.0048, CASING_LENGTH, 8);
    casingGeometry.rotateZ(Math.PI / 2);
    // Brass that stays brass: all metal, a case turned away from the sun reflected only the dim sky and ground and flew
    // as a black rod (review 2026-11-12d). A little diffuse takes the light round it and a faint warmth keeps it off black.
    this.#casingMesh = new InstancedMesh(casingGeometry, new MeshStandardNodeMaterial({ color: 0xc9a24a, metalness: 0.8, roughness: 0.36, emissive: 0x4a3510 }), 80);
    this.#casingMesh.count = 0;
    this.#casingMesh.frustumCulled = false;
    this.#casingMesh.castShadow = true;
    // Red 12-gauge shotgun hull (2.75" = 0.068 m long, ~18.5 mm diameter) with crimson ribbed body + brass base.
    const hullGeometry = new CylinderGeometry(0.0102, 0.0105, 0.068, 10);
    hullGeometry.rotateZ(Math.PI / 2);
    this.#hullMesh = new InstancedMesh(hullGeometry, shotgunHullMaterial(), 32);
    this.#hullMesh.name = 'shotgun-hulls';
    this.#hullMesh.count = 0;
    this.#hullMesh.frustumCulled = false;
    this.#hullMesh.castShadow = true;
    this.#flashMaterial = flashMaterial();
    this.#ownFlashMaterial = flashMaterial(true);
    this.#root.add(this.#blastLight);
    this.#root.add(...this.#layers().map((l) => l.mesh), this.#groundRings.mesh, this.#holes.mesh, this.#splats.mesh, this.#casingMesh, this.#hullMesh);
    scene.add(this.#root);
  }

  /** Every particle pool there is. */
  #layers(): ParticleLayer[] {
    const combat = [this.#sparks, this.#dust, this.#chips, this.#glassShards, this.#smoke, this.#cloud, this.#blood, this.#flames, this.#rings];
    return this.#fire && this.#fireSmoke ? [...combat, this.#fire, this.#fireSmoke] : combat;
  }

  /** The baked light probes, so smoke, dust and chips take the light round them (null: the sky's, as on open ground). */
  set probes(field: ProbeField | null) {
    for (const l of this.#layers()) l.probes = field;
  }

  /** Lights the Preparation's Squad from `at` (world), or puts the light out (null). */
  set keyLight(at: Vec3 | null) {
    this.#key = at;
  }

  /** A muzzle-flash star mesh, for attaching to a weapon's muzzle socket; `own` for the gun in your hands, whose flash parts round the aim point. */
  createFlash(own = false): Mesh {
    const mesh = new Mesh(flashGeometry(), own ? this.#ownFlashMaterial : this.#flashMaterial);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    return mesh;
  }

  /** Shows a flash mesh for one or two frames with a random twist and size, sized for `weapon`'s round. */
  flash(mesh: Mesh, weapon?: WeaponId, device?: MuzzleId): void {
    const size = (weapon ? MUZZLE[weapon] : PLAIN_MUZZLE).flash * (device ? DEVICE_FLASH[device].flash : 1);
    if (size <= 0) return;
    mesh.visible = true;
    mesh.rotation.z = Math.random() * Math.PI * 2;
    mesh.scale.setScalar((0.8 + Math.random() * 0.5) * size);
    const existing = this.#flashes.find((f) => f.mesh === mesh);
    if (existing) existing.age = -1;
    else this.#flashes.push({ mesh, age: -1 });
  }

  /** How much direct sun reaches `p`, 0 or 1: what a puff thrown up there is lit by. */
  #sunlit(p: Vector3): number {
    const d = currentLighting().sunDirection;
    const from: Vec3 = [p.x + d[0] * 0.15, p.y + d[1] * 0.15, p.z + d[2] * 0.15];
    return raycastWorld(this.#world, from, [p.x + d[0] * 60, p.y + d[1] * 60, p.z + d[2] * 60]) ? 0 : 1;
  }

  /**
   * A shot fired at `origin` (world) toward `direction` by `weapon`: lights the scene and builds up smoke on sustained fire.
   * `eye` is where the shooter looks from, when the muzzle is drawn ahead of it (your own gun).
   */
  shot(origin: Vec3, direction: Vec3, weapon?: WeaponId, device?: MuzzleId, eye: Vec3 = origin): void {
    const plain = weapon ? MUZZLE[weapon] : PLAIN_MUZZLE;
    const fx = device ? DEVICE_FLASH[device] : null;
    const look = fx ? { flash: plain.flash * fx.light, smoke: plain.smoke * fx.smoke } : plain;
    const i = this.#nextLight;
    this.#nextLight = (i + 1) % this.#lights.length;
    const light = this.#lights[i] as PointLight;
    // 0.6 m past `origin`, but kept 12 cm on the shooter's side of any wall between the eye and there. The light casts no
    // shadow, and your own gun's muzzle is drawn up to a metre ahead of the eye, past a wall you stand pressed against: from
    // the far side it lit the treads and rail beyond a stair stringer through the wood (review 2026-11-12e).
    const end: Vec3 = [origin[0] + direction[0] * 0.6, origin[1] + direction[1] * 0.6, origin[2] + direction[2] * 0.6];
    const wall = raycastWorld(this.#world, eye, end);
    if (wall) {
      const span = Math.hypot(end[0] - eye[0], end[1] - eye[1], end[2] - eye[2]);
      const k = span > 0 ? Math.max(0, wall.t - 0.12 / span) : 0;
      light.position.set(eye[0] + (end[0] - eye[0]) * k, eye[1] + (end[1] - eye[1]) * k, eye[2] + (end[2] - eye[2]) * k);
    } else light.position.set(end[0], end[1], end[2]);
    // Fresh until the next update: that frame draws it at full strength however long the frame took.
    this.#lightAge[i] = -1;
    this.#lightPower[i] = look.flash;
    this.#lightClear[i] = flashClearance(this.#world, [light.position.x, light.position.y, light.position.z]);
    this.#recentShots.push(this.#time);
    while ((this.#recentShots[0] ?? Infinity) < this.#time - 1.2) this.#recentShots.shift();
    const heat = this.#recentShots.length;
    const at = new Vector3(origin[0] + direction[0] * 0.75, origin[1] + direction[1] * 0.75 - 0.05, origin[2] + direction[2] * 0.75);
    // Every shot leaves a wisp at the muzzle; a long burst leaves a haze that hangs.
    // Non-suppressed shots also spit 2-4 fast bright muzzle sparks, and bursts leave a thin lingering barrel wisp.
    if (look.flash > 0.15) {
      const sparkCount = Math.min(4, Math.max(2, Math.round(2 + look.flash * 1.4)));
      const sideX = -direction[2];
      const sideZ = direction[0];
      const sideLen = Math.hypot(sideX, sideZ) || 1;
      const sx = sideX / sideLen;
      const sz = sideZ / sideLen;
      for (let s = 0; s < sparkCount; s++) {
        const spreadA = (Math.random() - 0.5) * 4.2;
        const spreadY = (Math.random() - 0.35) * 3.2;
        const fwd = 7 + Math.random() * 8;
        this.#sparks.emit({
          p: new Vector3(origin[0] + direction[0] * 0.2, origin[1] + direction[1] * 0.2 - 0.02, origin[2] + direction[2] * 0.2),
          v: new Vector3(direction[0] * fwd + sx * spreadA, direction[1] * fwd + spreadY, direction[2] * fwd + sz * spreadA),
          life: 0.065 + Math.random() * 0.065,
          size: 0.008 + Math.random() * 0.005,
          gravity: 5,
          drag: 2.8,
          color: new Color(1, 0.84 + Math.random() * 0.14, 0.44),
        });
      }
    }
    // A big round's smoke builds a haze sooner.
    const n = heat * look.smoke >= 12 ? 2 : heat * look.smoke >= 5 ? 1 : 0;
    const sun = this.#sunlit(at);
    this.#smoke.emit({
      p: at.clone(),
      v: new Vector3(direction[0] * 1.6, 0.15, direction[2] * 1.6),
      life: (0.35 + Math.random() * 0.2) * Math.sqrt(look.smoke),
      size: 0.08 * look.smoke,
      grow: 0.9,
      alpha: Math.min(0.3, 0.16 * look.smoke),
      drag: 5,
      sun,
      color: new Color(MUZZLE_SMOKE),
    });
    // Subtle lingering barrel smoke wisp after a 3+ round burst (respects clearSight).
    if (heat >= 3) {
      this.#smoke.emit({
        p: new Vector3(origin[0] + direction[0] * 0.45, origin[1] + direction[1] * 0.45 - 0.03, origin[2] + direction[2] * 0.45),
        v: new Vector3(direction[0] * 0.22 + (Math.random() - 0.5) * 0.08, 0.28 + Math.random() * 0.16, direction[2] * 0.22 + (Math.random() - 0.5) * 0.08),
        life: 1.35 + Math.random() * 0.65,
        size: 0.055 * Math.sqrt(look.smoke),
        stretch: 1.45,
        grow: 0.22,
        spin: (Math.random() - 0.5) * 0.6,
        alpha: 0.14,
        drag: 1.6,
        sun,
        color: new Color(MUZZLE_SMOKE),
      });
    }
    // Each haze puff its own place along the barrel, size and stretch: the same disc at the same spot every shot laid a
    // turning burst out as a row of evenly spaced grey discs (review 2026-11-12d).
    for (let k = 0; k < n; k++) {
      const ahead = (Math.random() - 0.3) * 0.35;
      this.#smoke.emit({
        p: at.clone().add(new Vector3(direction[0] * ahead + (Math.random() - 0.5) * 0.1, (Math.random() - 0.5) * 0.08, direction[2] * ahead + (Math.random() - 0.5) * 0.1)),
        v: new Vector3(direction[0] * 0.4 + (Math.random() - 0.5) * 0.15, 0.35 + Math.random() * 0.2, direction[2] * 0.4 + (Math.random() - 0.5) * 0.15),
        life: 1.6 + Math.random() * 0.8,
        size: 0.12 * Math.sqrt(look.smoke) * (0.6 + Math.random() * 0.8),
        stretch: 1 + Math.random() * 0.9,
        grow: 0.32,
        spin: (Math.random() - 0.5) * 0.8,
        alpha: 0.2,
        drag: 1.2,
        sun,
        color: new Color(MUZZLE_SMOKE),
      });
    }
  }

  /** A casing ejected from `position` (world) with the shooter's right and up vectors, sized/styled for `weapon`. */
  eject(position: Vec3, right: Vec3, up: Vec3, carry: Vec3, weapon: WeaponId = 'm4a1'): void {
    const spec = casingSpec(weapon);
    if (this.#casings.length >= 100) this.#casings.shift();
    const s = (spec.kind === 'hull' ? 1.4 : 1.6) + Math.random() * 0.8;
    const lift = spec.kind === 'hull' ? 1.15 : 1.4;
    this.#casings.push({
      p: new Vector3(position[0], position[1], position[2]),
      v: new Vector3(right[0] * s + up[0] * lift + carry[0], right[1] * s + up[1] * lift + carry[1], right[2] * s + up[2] * lift + carry[2]),
      q: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.random() * Math.PI),
      spin: new Vector3((Math.random() - 0.5) * 28, (Math.random() - 0.5) * 28, (Math.random() - 0.5) * 28),
      age: 0,
      resting: false,
      bounces: 0,
      kind: spec.kind,
      length: spec.length,
      lengthScale: spec.lengthScale,
      radiusScale: spec.radiusScale,
    });
  }

  /**
   * A bullet hitting the world: a hole, and what that surface throws back.
   * Metal and glass spit sparks with a flash at the strike; wood splinters;
   * earth and sand go up in a tall plume; masonry puffs and chips.
   */
  impact(point: Vec3, normal: Vec3, material: Material): void {
    const m = material;
    // Loose ground closes over a bullet: a small dark pock, not a cracked hole.
    const loose = m === 'dirt' || m === 'grass' || m === 'sand' || m === 'gravel';
    this.#holes.add(point, normal, loose ? 0.04 + Math.random() * 0.015 : 0.065 + Math.random() * 0.03, new Color(HOLE_TINT[m]));
    const n = new Vector3(normal[0], normal[1], normal[2]);
    const p = new Vector3(point[0], point[1], point[2]).addScaledVector(n, 0.03);
    const sun = this.#sunlit(p);
    const spread = () => new Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2);
    if (m === 'metal' || m === 'glass' || m === 'sheetMetal') {
      for (let i = 0; i < 13; i++) {
        this.#sparks.emit({
          p: p.clone(),
          v: n.clone().multiplyScalar(3.5 + Math.random() * 8.5).add(spread().multiplyScalar(3.8)),
          life: 0.15 + Math.random() * 0.28,
          size: 0.013 + Math.random() * 0.009,
          gravity: 9.2,
          drag: 1.5,
          color: new Color(1, 0.78 + Math.random() * 0.2, 0.38),
        });
      }
      this.#flames.emit({ p: p.clone(), life: 0.075, size: 0.19, grow: 1.8, alpha: 0.92, color: new Color(1, 0.86, 0.55) });
      this.#dust.emit({ p: p.clone(), v: n.clone().multiplyScalar(0.6), life: 0.5, size: 0.075, grow: 0.38, alpha: 0.34, drag: 3, sun, color: new Color(0x8c8c8c) });
      if (m === 'glass') {
        for (let i = 0; i < 6; i++) {
          this.#chips.emit({ p: p.clone(), v: n.clone().multiplyScalar(1.5 + Math.random() * 2.5).add(spread().multiplyScalar(1.6)), life: 0.6, size: 0.014 + Math.random() * 0.012, spin: (Math.random() - 0.5) * 30, gravity: 9.8, drag: 0.4, sun, color: new Color(0xd6e6ea) });
        }
      }
      return;
    }
    const color = DUST[m] ?? 0xb2b0ac;
    // Hard masonry/asphalt impacts kick a crisp brief spark glint alongside the dust plume.
    if (m === 'concrete' || m === 'brick' || m === 'asphalt') {
      this.#flames.emit({ p: p.clone(), life: 0.05, size: 0.12, grow: 1.1, alpha: 0.55, color: new Color(1, 0.82, 0.52) });
      for (let i = 0; i < 3; i++) {
        this.#sparks.emit({
          p: p.clone(),
          v: n.clone().multiplyScalar(2.6 + Math.random() * 4.5).add(spread().multiplyScalar(2.4)),
          life: 0.08 + Math.random() * 0.09,
          size: 0.009 + Math.random() * 0.006,
          gravity: 9,
          drag: 1.9,
          color: new Color(1, 0.78, 0.42),
        });
      }
    }
    // The puff: thrown out along the surface's normal, slowing fast and hanging.
    for (let i = 0; i < 5; i++) {
      this.#dust.emit({
        p: p.clone(),
        v: n.clone().multiplyScalar(1.0 + Math.random() * 2.2).add(spread().multiplyScalar(0.55)),
        life: 0.65 + Math.random() * 0.7,
        size: 0.08,
        grow: 0.55,
        spin: (Math.random() - 0.5) * 1.6,
        alpha: 0.62,
        gravity: 0.3,
        drag: 3.0,
        sun,
        color: new Color(color),
      });
    }
    if (loose) {
      // Loose ground jumps: a taller, thinner column.
      for (let i = 0; i < 3; i++) {
        this.#dust.emit({ p: p.clone(), v: n.clone().multiplyScalar(2.6 + Math.random() * 2.4).add(spread().multiplyScalar(0.35)), life: 0.5 + Math.random() * 0.5, size: 0.05, grow: 0.42, alpha: 0.5, gravity: 2.2, drag: 3.6, sun, color: new Color(color) });
      }
    }
    // Debris: small, fast, falling. Wood comes off in long splinters.
    const splinters = m === 'wood';
    for (let i = 0; i < 5; i++) {
      this.#chips.emit({
        p: p.clone(),
        v: n.clone().multiplyScalar(1.8 + Math.random() * 2.4).add(spread().multiplyScalar(1.5)),
        life: 0.5 + Math.random() * 0.2,
        size: splinters ? 0.008 + Math.random() * 0.006 : 0.012 + Math.random() * 0.014,
        stretch: splinters ? 3 + Math.random() * 3 : 1,
        spin: (Math.random() - 0.5) * 26,
        gravity: 9.8,
        drag: 0.5,
        sun,
        color: new Color(color).multiplyScalar(splinters ? 1.15 : 0.7),
      });
    }
  }

  /**
   * Shatters a breakable glass pane: directional glittering glass-shard burst biased along `direction`,
   * plus fine crystalline sparkle dust. Uses the pre-warmed `#glassShards` layer for zero shader hitch.
   */
  glassShatter(point: Vec3, normal: Vec3, direction: Vec3): void {
    const d = new Vector3(direction[0], direction[1], direction[2]);
    if (d.lengthSq() < 1e-4) d.set(normal[0], normal[1], normal[2]);
    d.normalize();
    const p = new Vector3(point[0], point[1], point[2]);
    const sun = this.#sunlit(p);
    // Tangent plane across the window opening so shards burst from across the fractured pane, not a single point.
    const up = Math.abs(d.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    const right = new Vector3().crossVectors(up, d).normalize();
    const planeUp = new Vector3().crossVectors(d, right).normalize();
    for (let i = 0; i < 36; i++) {
      const rx = (Math.random() - 0.5) * 1.15;
      const ry = (Math.random() - 0.5) * 0.9;
      const origin = p.clone().addScaledVector(right, rx).addScaledVector(planeUp, ry);
      // Most shards blow forward along the impact direction; a third kick back off the frame so both sides read crisply.
      const sign = i % 3 === 0 ? -0.65 : 1;
      const speed = 1.6 + Math.random() * 4.2;
      const v = d
        .clone()
        .multiplyScalar(speed * sign)
        .addScaledVector(right, rx * 2.2 + (Math.random() - 0.5) * 2.0)
        .addScaledVector(planeUp, ry * 1.8 + 0.8 + Math.random() * 1.9);
      const cool = 0.84 + Math.random() * 0.16;
      this.#glassShards.emit({
        p: origin,
        v,
        life: 0.65 + Math.random() * 0.6,
        size: 0.052 + Math.random() * 0.052,
        stretch: 1.35 + Math.random() * 1.5,
        spin: (Math.random() - 0.5) * 34,
        gravity: 9.8,
        drag: 0.32,
        alpha: 0.96,
        sun,
        color: new Color(cool * 0.86, cool * 0.96, cool),
      });
    }
    // Fine glittering mist puff at the fracture point.
    for (let i = 0; i < 4; i++) {
      this.#dust.emit({
        p: p.clone().addScaledVector(right, (Math.random() - 0.5) * 0.45).addScaledVector(planeUp, (Math.random() - 0.5) * 0.45),
        v: d.clone().multiplyScalar(0.8 + Math.random() * 1.1).add(new Vector3((Math.random() - 0.5) * 0.8, 0.25, (Math.random() - 0.5) * 0.8)),
        life: 0.38 + Math.random() * 0.28,
        size: 0.14 + Math.random() * 0.08,
        grow: 0.45,
        alpha: 0.22,
        drag: 3.4,
        sun,
        color: new Color(0xdceef5),
      });
    }
    for (let i = 0; i < 5; i++) {
      this.#sparks.emit({
        p: p.clone(),
        v: d.clone().multiplyScalar(2.5 + Math.random() * 4.5).add(new Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3)),
        life: 0.1 + Math.random() * 0.14,
        size: 0.011 + Math.random() * 0.008,
        gravity: 6,
        drag: 1.8,
        color: new Color(0.92, 0.98, 1),
      });
    }
  }

  /**
   * Subtle rising barrel heat-smoke wisp after a sustained burst (6+ rapid shots).
   * Emits into `#smoke` which strictly obeys `SIGHT_CLEAR`, keeping ADS sight picture 100% unobstructed.
   */
  barrelHeatWisp(muzzle: Vec3, intensity: number, ads: number): void {
    const k = Math.min(1, Math.max(0, intensity));
    if (k <= 0) return;
    const p = new Vector3(muzzle[0], muzzle[1], muzzle[2]);
    const sun = this.#sunlit(p);
    const adsTrim = 1 - 0.38 * Math.min(1, Math.max(0, ads));
    this.#smoke.emit({
      p,
      v: new Vector3((Math.random() - 0.5) * 0.08, 0.36 + Math.random() * 0.22, (Math.random() - 0.5) * 0.08),
      life: 0.62 + Math.random() * 0.34,
      size: 0.026 + Math.random() * 0.014,
      grow: 0.16,
      spin: (Math.random() - 0.5) * 1.4,
      alpha: (0.14 + 0.1 * k) * adsTrim,
      gravity: -0.18,
      drag: 1.8,
      sun,
      color: new Color(0xd6d2c9),
    });
  }

  /**
   * A frag going off at `point`: a white flash and a shock ring, a fireball
   * that is gone in a third of a second, sparks and embers, dust rolling out
   * along the ground, a column of smoke that hangs for seconds, and a scorch.
   */
  explosion(point: Vec3): void {
    const p = new Vector3(point[0], point[1] + 0.1, point[2]);
    this.#blastLight.position.copy(p).add(new Vector3(0, 0.6, 0));
    this.#blastAge = 0;
    this.#blastHex = BLAST_COLOR;
    this.#blastPeak = 80;
    this.#blastFor = 0.25;
    const sun = this.#sunlit(new Vector3(point[0], point[1] + 0.8, point[2]));
    const dir = () => {
      const u = Math.random() * Math.PI * 2;
      const up = Math.random();
      const r = Math.sqrt(1 - up * up);
      return new Vector3(Math.cos(u) * r, up, Math.sin(u) * r);
    };
    this.#flames.emit({ p: p.clone().add(new Vector3(0, 0.3, 0)), life: 0.09, size: 2.2, grow: 14, alpha: 1, rot: 0, color: new Color(1, 0.92, 0.75) });
    this.#rings.emit({ p: p.clone().add(new Vector3(0, 0.3, 0)), life: 0.2, size: 0.8, grow: 46, alpha: 0.4, rot: 0, color: new Color(1, 0.86, 0.66) });
    for (let i = 0; i < 8; i++) {
      this.#flames.emit({ p: p.clone().add(dir().multiplyScalar(0.35)), v: dir().multiplyScalar(2.2 + Math.random() * 2), life: 0.26 + Math.random() * 0.22, size: 1.0, grow: 7, spin: (Math.random() - 0.5) * 3, alpha: 0.9, drag: 4, color: new Color(1, 0.5 + Math.random() * 0.12, 0.16) });
    }
    for (let i = 0; i < 40; i++) {
      this.#sparks.emit({ p: p.clone(), v: dir().multiplyScalar(8 + Math.random() * 16), life: 0.2 + Math.random() * 0.4, size: 0.02 + Math.random() * 0.015, gravity: 9, drag: 1.5, color: new Color(1, 0.7 + Math.random() * 0.25, 0.35) });
    }
    // Embers: longer-lived hot orange-gold sparks drifting up through the smoke column well after the fireball clears.
    for (let i = 0; i < 26; i++) {
      this.#sparks.emit({
        p: p.clone().add(dir().multiplyScalar(0.35)),
        v: dir().multiplyScalar(2.2 + Math.random() * 4.5).add(new Vector3(0, 2.4 + Math.random() * 2.2, 0)),
        life: 1.4 + Math.random() * 1.4,
        size: 0.015 + Math.random() * 0.01,
        gravity: 2.4,
        drag: 1.35,
        color: new Color(1, 0.42 + Math.random() * 0.28, 0.1 + Math.random() * 0.08),
      });
    }
    // Ground-plane expanding dust shockwave ring radiating out along the terrain/floor.
    const ground = raycastWorld(this.#world, [point[0], point[1] + 0.3, point[2]], [point[0], point[1] - 1, point[2]]);
    const ringY = ground ? ground.point[1] + 0.08 : point[1] + 0.08;
    this.#groundRings.emit({
      p: new Vector3(point[0], ringY, point[2]),
      life: 0.65,
      startSize: 0.9,
      endSize: 11.5,
      alpha: 0.68,
      sun,
      color: new Color(0xb8a890),
    });
    // Dust driven out along the ground.
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
      this.#dust.emit({
        p: p.clone().add(new Vector3(Math.cos(a) * 0.4, 0.05, Math.sin(a) * 0.4)),
        v: new Vector3(Math.cos(a) * (6 + Math.random() * 4), 0.5 + Math.random() * 0.6, Math.sin(a) * (6 + Math.random() * 4)),
        life: 1.3 + Math.random() * 0.9,
        size: 0.7,
        grow: 1.2,
        spin: (Math.random() - 0.5) * 0.8,
        alpha: 0.55,
        drag: 4.5,
        sun,
        color: new Color(0x9a8f7d).multiplyScalar(0.8 + Math.random() * 0.3),
      });
    }
    // The column: dark at first where the fire was, paler as it climbs and thins.
    for (let i = 0; i < 16; i++) {
      this.#smoke.emit({
        p: p.clone().add(dir().multiplyScalar(0.5)),
        v: dir().multiplyScalar(1.6 + Math.random() * 2.2).add(new Vector3(0, 1.4 + Math.random() * 1.4, 0)),
        life: 3.4 + Math.random() * 2.6,
        size: 0.9,
        grow: 1.0,
        spin: (Math.random() - 0.5) * 0.5,
        alpha: 0.72,
        drag: 1.9,
        gravity: -0.25,
        sun,
        color: new Color(0x5a554e).multiplyScalar(0.55 + Math.random() * 0.6),
      });
    }
    // Dirt and grit thrown up and falling back.
    for (let i = 0; i < 30; i++) {
      this.#chips.emit({ p: p.clone(), v: dir().multiplyScalar(3 + Math.random() * 6).add(new Vector3(0, 2.5, 0)), life: 0.9 + Math.random() * 0.7, size: 0.02 + Math.random() * 0.03, spin: (Math.random() - 0.5) * 20, gravity: 9.8, drag: 0.4, sun, color: new Color(0x4a4238) });
    }
    if (ground) this.#splats.add(ground.point, ground.normal, 1.8 + Math.random() * 0.5, new Color(0.06, 0.055, 0.05));
  }

  /**
   * A flash going off at `point` (ticket 20): a white light far brighter and
   * shorter than a frag's, a hard white star and ring, a spray of white
   * sparks, and a little grey smoke where the canister lies. No fire, no scorch.
   */
  flashPop(point: Vec3): void {
    const p = new Vector3(point[0], point[1] + 0.12, point[2]);
    this.#blastLight.position.copy(p).add(new Vector3(0, 0.4, 0));
    this.#blastAge = 0;
    this.#blastHex = FLASH_COLOR;
    this.#blastPeak = 220;
    this.#blastFor = 0.14;
    const sun = this.#sunlit(p);
    const dir = () => {
      const u = Math.random() * Math.PI * 2;
      const up = Math.random() * 1.3 - 0.3;
      const r = Math.sqrt(Math.max(0, 1 - up * up));
      return new Vector3(Math.cos(u) * r, up, Math.sin(u) * r);
    };
    this.#flames.emit({ p: p.clone(), life: 0.07, size: 1.6, grow: 22, alpha: 1, rot: 0, color: new Color(1, 1, 1) });
    this.#rings.emit({ p: p.clone(), life: 0.14, size: 0.6, grow: 40, alpha: 0.5, rot: 0, color: new Color(0.95, 0.97, 1) });
    for (let i = 0; i < 30; i++) {
      this.#sparks.emit({ p: p.clone(), v: dir().multiplyScalar(6 + Math.random() * 10), life: 0.12 + Math.random() * 0.2, size: 0.016 + Math.random() * 0.01, gravity: 6, drag: 2, color: new Color(1, 0.98, 0.92) });
    }
    for (let i = 0; i < 6; i++) {
      this.#smoke.emit({
        p: p.clone().add(dir().multiplyScalar(0.25)),
        v: dir().multiplyScalar(0.6 + Math.random() * 0.8).add(new Vector3(0, 0.6, 0)),
        life: 1.8 + Math.random() * 1.2,
        size: 0.5,
        grow: 0.6,
        spin: (Math.random() - 0.5) * 0.6,
        alpha: 0.4,
        drag: 2.2,
        gravity: -0.2,
        sun,
        color: new Color(0x8e8c88),
      });
    }
  }

  /**
   * Stage 1 of a smoke grenade pop at `point`: initial ground-hugging radial
   * smoke burst + subtle floor dust ring + canister hissing ignition sparks/embers.
   */
  smokePop(point: Vec3): void {
    const p = new Vector3(point[0], point[1] + 0.14, point[2]);
    const sun = this.#sunlit(new Vector3(point[0], point[1] + 0.8, point[2]));
    const ground = raycastWorld(this.#world, [point[0], point[1] + 0.35, point[2]], [point[0], point[1] - 1, point[2]]);
    const ringY = ground ? ground.point[1] + 0.06 : point[1] + 0.06;
    this.#groundRings.emit({
      p: new Vector3(point[0], ringY, point[2]),
      life: 0.55,
      startSize: 0.45,
      endSize: 5.2,
      alpha: 0.42,
      sun,
      color: new Color(0xc4c1b8),
    });
    // Ground-hugging radial smoke burst shooting out from the canister vents before rising.
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = 3.2 + Math.random() * 2.0;
      const shade = 0.86 + Math.random() * 0.14;
      this.#cloud.emit({
        p: p.clone().add(new Vector3(Math.cos(a) * 0.18, 0.02, Math.sin(a) * 0.18)),
        v: new Vector3(Math.cos(a) * spd, 0.18 + Math.random() * 0.32, Math.sin(a) * spd),
        life: 1.5 + Math.random() * 0.7,
        size: 0.68 + Math.random() * 0.32,
        grow: 0.85,
        spin: (Math.random() - 0.5) * 0.7,
        alpha: 0.78,
        drag: 2.6,
        gravity: -0.05,
        sun: sun * 0.85,
        color: new Color(0xbebcb4).multiplyScalar(shade),
      });
    }
    // Brief hot vent ignition flash + hissing spark/ember spray from the canister.
    this.#flames.emit({ p: p.clone(), life: 0.06, size: 0.36, grow: 2.4, alpha: 0.72, rot: 0, color: new Color(1, 0.76, 0.36) });
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = 1.1 + Math.random() * 2.1;
      this.#sparks.emit({
        p: p.clone(),
        v: new Vector3(Math.cos(a) * rad, 1.8 + Math.random() * 2.4, Math.sin(a) * rad),
        life: 0.18 + Math.random() * 0.24,
        size: 0.013 + Math.random() * 0.008,
        gravity: 7.5,
        drag: 2.1,
        color: new Color(1, 0.62 + Math.random() * 0.28, 0.22),
      });
    }
  }

  /**
   * The smoke clouds standing at `time` (ticket 20), stepped by `dt`: two-stage
   * volumetric tactical smoke (ground-hugging burst + hissing canister embers,
   * followed by darker dense inner core puffs and brighter sun-rimmed outer
   * billows with slow upward curl). A cloud first met already standing is filled
   * at once, and stops feeding once thinned past `CLOUD_FEED_FLOOR`.
   */
  smokeClouds(clouds: readonly SmokeCloud[], time: number, dt: number): void {
    const S = STATS.tactical.smoke;
    const live = new Set<number>();
    const step = Math.max(0, dt);
    for (const c of clouds) {
      live.add(c.id);
      const amount = smokeAmount(c, time);
      const age = time - c.popped;
      let state = this.#clouds.get(c.id);
      if (!state) {
        state = { owed: 0, sparkOwed: 0, burst: age > 0.35 };
        this.#clouds.set(c.id, state);
        if (!state.burst && age >= 0) {
          state.burst = true;
          this.smokePop(c.at);
        }
        // Met already risen: filled at once, its puffs at every age.
        if (age > S.rise.value * 0.5 && amount > CLOUD_FEED_FLOOR) {
          for (let i = 0; i < Math.round(CLOUD_PUFFS * amount); i++) this.#cloudPuff(c, amount, time, Math.random());
        }
      }
      if (age < 0 || (amount <= CLOUD_FEED_FLOOR && age > S.rise.value)) continue;
      // Canister hissing vent embers while actively billowing out.
      const ventWindow = Math.min(S.rise.value, 1.35);
      if (age < ventWindow) {
        const sparkRate = 16 * (1 - age / ventWindow);
        state.sparkOwed = Math.min(6, state.sparkOwed + sparkRate * step);
        while (state.sparkOwed >= 1) {
          state.sparkOwed -= 1;
          const a = Math.random() * Math.PI * 2;
          const rad = 0.6 + Math.random() * 1.4;
          this.#sparks.emit({
            p: new Vector3(c.at[0], c.at[1] + 0.14, c.at[2]),
            v: new Vector3(Math.cos(a) * rad, 1.2 + Math.random() * 1.8, Math.sin(a) * rad),
            life: 0.16 + Math.random() * 0.2,
            size: 0.011 + Math.random() * 0.006,
            gravity: 6.5,
            drag: 2.0,
            color: new Color(1, 0.54 + Math.random() * 0.28, 0.16),
          });
        }
      }
      // Pours out fast while it swells, then only tops itself up.
      const rate = age < S.rise.value ? (CLOUD_PUFFS * 1.45) / S.rise.value : CLOUD_PUFFS / CLOUD_PUFF_LIFE;
      // However slow the frame, it is fed for all of it (a slow frame must not let it drain), up to one full cloud at once.
      state.owed = Math.min(CLOUD_PUFFS, state.owed + rate * step);
      while (state.owed >= 1) {
        state.owed -= 1;
        this.#cloudPuff(c, amount, time, 0);
      }
    }
    for (const id of [...this.#clouds.keys()]) if (!live.has(id)) this.#clouds.delete(id);
  }

  /** One puff of `cloud`, `along` (0..1) of the way through its life already. */
  #cloudPuff(cloud: SmokeCloud, amount: number, time: number, along: number): void {
    const S = STATS.tactical.smoke;
    const age = time - cloud.popped;
    const c = smokeCentre(cloud);
    const layer: SmokePuffLayer = Math.random() < 0.45 ? 'core' : 'outer';
    const rising = age < S.rise.value;
    const prof = smokePuffProfile(layer, amount, rising);
    const u = Math.random() * Math.PI * 2;
    const y = layer === 'core' ? (Math.random() * 1.6 - 0.9) : (Math.random() * 1.9 - 0.85);
    const r = layer === 'core' ? Math.cbrt(Math.random()) * 0.56 : 0.56 + Math.random() * 0.38;
    const across = Math.sqrt(Math.max(0.04, 1 - Math.min(0.92, y * y * 0.72))) * r;
    const rx = S.width.value / 2;
    const ry = S.height.value / 2;
    const place = new Vector3(c[0] + Math.cos(u) * across * rx, c[1] + y * r * ry, c[2] + Math.sin(u) * across * rx);
    // Still swelling: born near the canister and carried out to its place.
    const at = rising ? new Vector3(cloud.at[0], cloud.at[1] + 0.22, cloud.at[2]) : place;
    // Outer billows get a gentle tangential swirl + upward curl; inner core settles heavy and slow.
    const curl = layer === 'outer' ? 0.16 : 0.05;
    const v = rising
      ? place.clone().sub(at).multiplyScalar(prof.drag)
      : new Vector3(-Math.sin(u) * curl + (Math.random() - 0.5) * 0.08, prof.upward + Math.random() * 0.07, Math.cos(u) * curl + (Math.random() - 0.5) * 0.08);
    // Its last puffs last only as long as it hides anything.
    const hides = S.life.value - age - S.fade.value * CLOUD_FEED_FLOOR;
    const life = Math.max(0.6, Math.min(CLOUD_PUFF_LIFE, hides + 0.5));
    const shade = layer === 'core' ? 0.86 + Math.random() * 0.12 : 0.92 + Math.random() * 0.1;
    const sun = this.#sunlit(new Vector3(c[0], c[1] + 1, c[2])) * prof.sunScale;
    this.#cloud.emit({
      p: at,
      v,
      age: along * life,
      life,
      size: prof.size,
      grow: prof.grow,
      spin: (Math.random() - 0.5) * (layer === 'outer' ? 0.34 : 0.2),
      alpha: prof.alpha,
      drag: prof.drag,
      gravity: prof.buoyancy,
      sun,
      color: new Color(prof.hex).multiplyScalar(shade),
    });
  }

  /** A hit on a player or dummy at `point`, travelling along `direction`. */
  blood(point: Vec3, direction: Vec3, heavy: boolean): void {
    const p = new Vector3(point[0], point[1], point[2]);
    const d = new Vector3(direction[0], direction[1], direction[2]).normalize();
    const k = heavy ? 1.6 : 1;
    const sun = this.#sunlit(p);
    // Drops, carried on by the bullet.
    for (let i = 0; i < Math.round(7 * k); i++) {
      this.#chips.emit({
        p: p.clone(),
        v: d.clone().multiplyScalar(1.2 + Math.random() * 2.4).add(new Vector3((Math.random() - 0.5) * 1.6, Math.random() * 1.2, (Math.random() - 0.5) * 1.6)),
        life: 0.35 + Math.random() * 0.3,
        size: 0.014 + Math.random() * 0.016,
        stretch: 1.6,
        spin: (Math.random() - 0.5) * 12,
        gravity: 7,
        drag: 2,
        sun,
        color: new Color(0.3 + Math.random() * 0.08, 0.012, 0.012),
      });
    }
    // The mist at the wound: a headshot throws a fuller, slightly brighter plume so it reads past 20 m against dark interiors and foliage.
    for (let i = 0; i < (heavy ? 4 : 2); i++) {
      this.#blood.emit({
        p: p.clone(),
        v: d.clone().multiplyScalar(0.5 + Math.random() * 0.9).add(new Vector3((Math.random() - 0.5) * 0.35, 0.2 + Math.random() * 0.15, (Math.random() - 0.5) * 0.35)),
        life: (heavy ? 0.48 : 0.4) + Math.random() * 0.2,
        size: heavy ? 0.15 : 0.11,
        grow: heavy ? 0.85 : 0.6,
        alpha: heavy ? 0.68 : 0.56,
        drag: 3.5,
        sun,
        color: heavy ? new Color(0.46, 0.045, 0.035) : new Color(0.36, 0.03, 0.03),
      });
    }
    // Headshot helmet-spark burst: brief, tight warm-amber streaks + core glint that cut through shadow and foliage past 20 m without looking like confetti.
    if (heavy) {
      this.#flames.emit({ p: p.clone(), life: 0.055, size: 0.14, grow: 1.4, alpha: 0.65, color: new Color(1, 0.82, 0.45) });
      for (let i = 0; i < 6; i++) {
        const spray = new Vector3((Math.random() - 0.5) * 2.6, 0.6 + Math.random() * 2.2, (Math.random() - 0.5) * 2.6);
        this.#sparks.emit({
          p: p.clone(),
          v: d.clone().multiplyScalar(-1.2 - Math.random() * 2.2).add(spray),
          life: 0.09 + Math.random() * 0.07,
          size: 0.014 + Math.random() * 0.008,
          gravity: 8,
          drag: 2.2,
          color: new Color(1, 0.78 + Math.random() * 0.14, 0.36),
        });
      }
    }
    // A splat on whatever is behind the target.
    const end: Vec3 = [point[0] + d.x * 2.5, point[1] + d.y * 2.5 - 0.4, point[2] + d.z * 2.5];
    const hit = raycastWorld(this.#world, point, end);
    if (hit) this.#splats.add(hit.point, hit.normal, 0.25 + Math.random() * 0.25, new Color(0.35, 0.02, 0.02));
  }

  update(dt: number, camera: Camera): void {
    this.#time += dt;
    if (this.#fire && this.#fireSmoke) {
      // Ambient fire has its own bounded pools so it cannot evict combat smoke
      // or sparks. Cap catch-up after a background tab resumes.
      this.#fireClock += Math.min(dt,0.1);
      this.#fireSmokeClock += Math.min(dt,0.1);
      while (this.#fireClock >= 0.05) {
        this.#fireClock -= 0.05;
        for (const [x,y,z] of this.#fires) {
          this.#fire.emit({p:new Vector3(x+(Math.random()-0.5)*0.32,y+0.08,z+(Math.random()-0.5)*0.32),
            v:new Vector3((Math.random()-0.5)*0.12,0.7+Math.random()*0.4,(Math.random()-0.5)*0.12),
            life:0.55+Math.random()*0.2,size:0.35+Math.random()*0.12,stretch:2.1,grow:-0.12,alpha:1,rot:0,
            color:new Color(1,0.27+Math.random()*0.22,0.025)});
        }
      }
      while (this.#fireSmokeClock >= 0.32) {
        this.#fireSmokeClock -= 0.32;
        for (const [x,y,z] of this.#fires) {
          this.#fireSmoke.emit({p:new Vector3(x,y+0.48,z),v:new Vector3(0.12,0.55+Math.random()*0.2,0.04),
            life:1.8+Math.random()*0.6,size:0.32,grow:0.23,alpha:0.22,
            spin:(Math.random()-0.5)*0.4,color:new Color(0x55534d)});
        }
      }
    }
    let glow = 0;
    for (let i = 0; i < this.#lights.length; i++) {
      const before = this.#lightAge[i] ?? 1;
      const age = before < 0 ? 0 : before + dt;
      this.#lightAge[i] = age;
      const light = this.#lights[i] as PointLight;
      // The smoke round the muzzle glows at the flash's full power: it is lit from inside, however near a wall.
      const power = age < 0.05 ? (14 * (1 - age / 0.05) + 4) * (this.#lightPower[i] ?? 1) : 0;
      light.intensity = power * (this.#lightClear[i] ?? 1);
      if (power / 18 > glow) {
        glow = power / 18;
        shotGlow.value.set(light.position.x, light.position.y, light.position.z, glow);
      }
    }
    if (glow === 0) shotGlow.value.w = 0;
    this.#blastAge += dt;
    const key = this.#key;
    if (key) {
      this.#blastLight.position.set(key[0], key[1], key[2]);
      this.#blastLight.color.setHex(KEY_COLOR);
      this.#blastLight.intensity = KEY_INTENSITY;
    } else {
      if (this.#blastLight.color.getHex() !== this.#blastHex) this.#blastLight.color.setHex(this.#blastHex);
      this.#blastLight.intensity = this.#blastAge < this.#blastFor ? this.#blastPeak * (1 - this.#blastAge / this.#blastFor) ** 2 : 0;
    }
    for (let i = this.#flashes.length - 1; i >= 0; i--) {
      const f = this.#flashes[i]!;
      // Shown since the last frame: drawn once at least, then aged.
      f.age = f.age < 0 ? 0 : f.age + dt;
      if (f.age > 0.035) {
        f.mesh.visible = false;
        this.#flashes.splice(i, 1);
      }
    }
    for (const layer of this.#layers()) layer.update(dt, camera);
    this.#groundRings.update(dt);
    this.#updateCasings(dt, camera);
    this.#updateFalling(dt);
  }

  /** Drops a knocked-off prop (a mannequin head): it flies off along the shot, tumbles, bounces and is cleared after a while. Presentation only. */
  fall(mesh: Mesh, direction: Vec3): void {
    this.#root.add(mesh);
    const v = new Vector3(direction[0], direction[1], direction[2]).multiplyScalar(3.5).add(new Vector3(0, 1.8, 0));
    const spin = new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(14);
    this.#falling.push({ mesh, v, spin, age: 0, resting: false });
  }

  #updateFalling(dt: number): void {
    for (let i = this.#falling.length - 1; i >= 0; i--) {
      const f = this.#falling[i]!;
      f.age += dt;
      if (f.age > 12) {
        f.mesh.removeFromParent();
        this.#falling.splice(i, 1);
        continue;
      }
      if (f.resting) continue;
      f.v.y -= 9.81 * dt;
      const p = f.mesh.position;
      const a: Vec3 = [p.x, p.y, p.z];
      const b: Vec3 = [p.x + f.v.x * dt, p.y + f.v.y * dt, p.z + f.v.z * dt];
      const hit = raycastWorld(this.#world, a, b);
      if (hit) {
        const n = new Vector3(hit.normal[0], hit.normal[1], hit.normal[2]);
        const into = f.v.dot(n);
        f.v.addScaledVector(n, -into * 1.35).multiplyScalar(0.5);
        f.spin.multiplyScalar(0.5);
        p.set(hit.point[0], hit.point[1], hit.point[2]).addScaledVector(n, 0.12);
        if (n.y > 0.7 && Math.abs(into) < 1) f.resting = true;
      } else {
        p.set(b[0], b[1], b[2]);
        const w = f.spin.length();
        if (w > 0) f.mesh.quaternion.premultiply(tmpQ.setFromAxisAngle(f.spin.clone().divideScalar(w), w * dt));
      }
    }
  }

  /** The muzzle-flash light's current strength, 0 to 1 (drives the bloom boost). */
  get flashStrength(): number {
    return Math.max(0, ...this.#lightAge.map((a) => (a < 0 ? 1 : a < 0.05 ? 1 - a / 0.05 : 0)));
  }

  #updateCasings(dt: number, camera: Camera): void {
    const list = this.#casings;
    if (list.length === 0) {
      this.#casingMesh.count = 0;
      this.#hullMesh.count = 0;
      return;
    }
    const m = new Matrix4();
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i]!;
      c.age += dt;
      if (c.age > 8) {
        list.splice(i, 1);
        continue;
      }
      if (c.resting) continue;
      c.v.y -= 9.81 * dt;
      const a: Vec3 = [c.p.x, c.p.y, c.p.z];
      const b: Vec3 = [c.p.x + c.v.x * dt, c.p.y + c.v.y * dt, c.p.z + c.v.z * dt];
      const hit = raycastWorld(this.#world, a, b);
      if (hit) {
        const n = new Vector3(hit.normal[0], hit.normal[1], hit.normal[2]);
        const into = c.v.dot(n);
        const speed = Math.abs(into);
        c.v.addScaledVector(n, -into * 1.4).multiplyScalar(0.55);
        c.p.set(hit.point[0], hit.point[1], hit.point[2]).addScaledVector(n, c.kind === 'hull' ? 0.01 : 0.005);
        c.spin.multiplyScalar(0.5);
        c.bounces += 1;
        if (speed > 0.6) this.onCasingBounce?.([c.p.x, c.p.y, c.p.z], hit.material, Math.min(1, speed / 4));
        if (n.y > 0.7 && (speed < 0.8 || c.bounces > 4)) {
          c.resting = true;
          // Lie flat on the surface.
          const yaw = Math.random() * Math.PI * 2;
          c.q.setFromAxisAngle(new Vector3(0, 1, 0), yaw);
          c.p.y += c.kind === 'hull' ? 0.0102 : 0.0048;
        }
      } else {
        c.p.set(b[0], b[1], b[2]);
        const w = c.spin.length();
        if (w > 0) c.q.multiply(tmpQ.setFromAxisAngle(c.spin.clone().divideScalar(w), w * dt));
      }
    }
    // A real-size case a hand's width from the eye filled a sixth of the screen and hid the kill popup (review
    // 2026-11-13b): one that near is drawn smaller, so no case looks longer than CASING_MAX_SCREEN of the screen's height.
    const halfTan = camera instanceof PerspectiveCamera ? Math.tan((camera.fov * Math.PI) / 360) / camera.zoom : 0.6;
    camera.getWorldPosition(tmpEye);
    camera.getWorldDirection(tmpLook);
    let brassCount = 0;
    let hullCount = 0;
    for (const c of list) {
      // Off the screen's centre a case is drawn bigger than its distance says (by distance / depth², the most it
      // stretches across the line of sight there), and a case to the side of or behind the eye is not drawn at all.
      const d = c.p.distanceTo(tmpEye);
      const depth = Math.max(1e-3, tmpV.subVectors(c.p, tmpEye).dot(tmpLook));
      const fit = Math.min(1, (CASING_MAX_SCREEN * 2 * halfTan * ((depth * depth) / Math.max(d, depth))) / c.length);
      tmpScale.set(c.lengthScale * fit, c.radiusScale * fit, c.radiusScale * fit);
      m.compose(c.p, c.q, tmpScale);
      if (c.kind === 'hull') {
        if (hullCount < 32) this.#hullMesh.setMatrixAt(hullCount++, m);
      } else {
        if (brassCount < 80) this.#casingMesh.setMatrixAt(brassCount++, m);
      }
    }
    this.#casingMesh.count = brassCount;
    this.#casingMesh.instanceMatrix.needsUpdate = true;
    this.#hullMesh.count = hullCount;
    this.#hullMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Draws, for one frame, one unseen instance of each particle layer, decal
   * layer and the casings, so their shaders compile before a match needs
   * them. Returns what puts them back.
   */
  showSamples(): () => void {
    const meshes = [...this.#layers().map((l) => l.mesh), this.#groundRings.mesh, this.#holes.mesh, this.#splats.mesh, this.#casingMesh, this.#hullMesh];
    const before = meshes.map((m) => [m.count, m.visible] as const);
    const unseen = new Matrix4().makeScale(0, 0, 0);
    for (const m of meshes) {
      if (m.count > 0) continue;
      m.setMatrixAt(0, unseen);
      m.instanceMatrix.needsUpdate = true;
      m.count = 1;
      m.visible = true;
    }
    return () =>
      meshes.forEach((m, i) => {
        m.count = before[i]![0];
        m.visible = before[i]![1];
      });
  }

  dispose(): void {
    this.#root.removeFromParent();
    for (const layer of this.#layers()) layer.dispose();
    this.#groundRings.dispose();
    this.#casingMesh.geometry.dispose();
    (this.#casingMesh.material as MeshStandardNodeMaterial).dispose();
    this.#hullMesh.geometry.dispose();
    (this.#hullMesh.material as MeshStandardNodeMaterial).dispose();
    // The glow is shared by every puff material: a flash still lit when a match ends mustn't light the next one's smoke.
    shotGlow.value.w = 0;
  }
}

/**
 * Multi-plane volumetric muzzle flash: a front directional star plane plus two intersecting
 * longitudinal flame planes jetting forward along -Z so every shot has crisp 3D volume from
 * both hipfire and ADS angles instead of reading as a flat horizontal card.
 */
function flashGeometry(): BufferGeometry {
  const star = new PlaneGeometry(0.24, 0.24);
  // Axial flame planes along -Z (shifted forward so the bright core starts at the muzzle).
  const finA = new PlaneGeometry(0.28, 0.14);
  finA.rotateY(Math.PI / 2);
  finA.rotateZ(Math.PI / 6);
  finA.translate(0, 0, -0.11);
  const finB = new PlaneGeometry(0.28, 0.14);
  finB.rotateY(Math.PI / 2);
  finB.rotateZ(-Math.PI / 3);
  finB.translate(0, 0, -0.11);
  const merged = mergeGeometries([star, finA, finB], false);
  star.dispose();
  finA.dispose();
  finB.dispose();
  return merged ?? new PlaneGeometry(0.24, 0.24);
}

/**
 * A crisp volumetric directional star with a hot white-gold core and 5 ragged amber flame spikes,
 * shifting shape every frame so consecutive shots never repeat; `clearSight` parts around the aim point.
 */
function flashMaterial(clearSight = false): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide });
  const p = uv().sub(0.5).mul(2);
  const r = p.length();
  const turn = p.y.atan(p.x).div(Math.PI * 2);
  const shot = floor(time.mul(75));
  const ragged = (cloudAt(vec2(turn, shot.mul(0.173)) as never) as unknown as { b: N }).b;
  const spikes = cos(turn.mul(Math.PI * 10).add(shot.mul(2.1))).mul(0.5).add(0.5);
  const reach = float(0.20).add(spikes.mul(spikes).mul(0.54)).add(ragged.mul(0.24));
  const shape = float(1).sub(smoothstep(reach.mul(0.22), reach, r));
  const core = float(1).sub(smoothstep(float(0), float(0.32), r));
  const hotCore = core.mul(core);
  m.colorNode = vec3(1, 0.58, 0.18).mul(shape.mul(5.2)).add(vec3(1, 0.96, 0.84).mul(hotCore.mul(9.5)));
  m.opacityNode = clearSight ? shape.mul(sightline()) : shape;
  return m;
}
