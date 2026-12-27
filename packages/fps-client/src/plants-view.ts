import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { abs, attribute, cos, dFdx, dFdy, distance, float, int, length, log2, max, mix, normalLocal, normalWorld, normalWorldGeometry, pow, positionLocal, positionWorld, select, sin, smoothstep, step, texture, time, uv, vec2, vec3 } from 'three/tsl';
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  Quaternion,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type Camera,
  type Material,
  type Texture,
  type Object3D,
} from 'three/webgpu';
import { groundLayerIndex, GROUND_LAYERS, groundTextures } from './ground-layers';
import { FOLIAGE_WIND, foliageLit, openGroundLit } from './surface-materials';
import { PLANT_STRIDE, type PlantKind, type Plants } from './surfaces';
import { PICTURE, keeps } from './quality';

/**
 * A map's vegetation and rocks (ticket 29), drawn instanced: each model of
 * the kit is one draw, near and far alike. Every kind keeps its plants in
 * squares of the map, and when the camera has moved a few metres (`refillOf`) its meshes are
 * refilled with what's in range: the full model out to the kind's `near`, its
 * cheaper model out to `far`, nothing past that.
 *
 * Each model's colours come from its materials, with the occlusion baked into
 * its vertices (tools/map/vegetation.py). Leaves, needles, fronds and blades
 * are alpha-tested cards showing the foliage atlas (ticket 62), lit as the
 * mass they make; rocks and trunks are solid. Each plant tints its model,
 * sways in the wind by its own share (its leaves flutter besides), and wears
 * snow on what faces up where the map says so.
 */

/**
 * Metres the camera moves before a kind's meshes are refilled: a sixth of its
 * near ring, so the switch to the cheaper model never strays far from it, and
 * the far kinds, which hold the most plants, refill seldom.
 */
const refillOf = (kind: PlantKind) => Math.min(24, Math.max(6, kind.near / 6));
/** Metres a side of the squares the plants are kept in. */
const TILE = 32;
/**
 * The fewest slots a level has. three binds a smaller instance matrix (under
 * 64 kB) as a uniform buffer and uploads it again on every draw, shadows too;
 * past this it's a vertex attribute, uploaded only when it changes.
 */
export const MIN_SLOTS = 1100;
/** How much of the light baked occlusion takes away in the deepest creases, as the map models do. */
const CREASE = 0.5;
const SNOW = new Color(0xe8edf2);
const up = new Vector3(0, 1, 0);

/** The ground layer a built part's material names (`<finish>@<layer>`), if any. */
function layerOf(material: MeshStandardMaterial): number | null {
  const named = material.name.split('@')[1]?.split('.')[0];
  return named ? groundLayerIndex(named) : null;
}

/**
 * A built part's UVs (see `PlantKind.built`): u the ground layer it wears
 * (its index plus a half), or -1 for none; v how brightly it glows.
 */
function builtUv(material: MeshStandardMaterial, n: number): BufferAttribute {
  const layer = layerOf(material);
  const e = material.emissive;
  const glow = e ? Math.max(e.r, e.g, e.b) * (material.emissiveIntensity ?? 1) : 0;
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) out.set([layer === null ? -1 : layer + 0.5, glow], i * 2);
  return new BufferAttribute(out, 2);
}

/**
 * A model of the kit as one geometry: position, normal, atlas UVs, and its
 * material colours with baked occlusion (in w) per vertex. A built model's
 * UVs say which photo layer and glow each part has instead, and its colours
 * are divided by their layer's mean, so the photo adds detail and the colour
 * keeps its tint.
 */
function assetGeometry(scene: Object3D, name: string, built = false): BufferGeometry {
  const root = scene.getObjectByName(name);
  if (!root) throw new Error(`The kit has no "${name}"`);
  const toRoot = root.matrixWorld.clone().invert();
  const parts: BufferGeometry[] = [];
  root.traverse((o: Object3D) => {
    if (!(o instanceof Mesh)) return;
    const source = (o.geometry as BufferGeometry).clone().applyMatrix4(toRoot.clone().multiply(o.matrixWorld));
    const material = (Array.isArray(o.material) ? o.material[0] : o.material) as MeshStandardMaterial;
    const n = source.getAttribute('position').count;
    const ao = source.getAttribute('color');
    // Colour and occlusion share one attribute: WebGPU allows a pipeline 8 vertex buffers, and the instances take 3 of them.
    const colour = new Float32Array(n * 4);
    const layer = built ? layerOf(material) : null;
    const mean = layer === null ? [1, 1, 1] : GROUND_LAYERS[layer]!.mean;
    for (let i = 0; i < n; i++) {
      colour.set([material.color.r / mean[0]!, material.color.g / mean[1]!, material.color.b / mean[2]!, ao ? ao.getX(i) : 1], i * 4);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', source.getAttribute('position'));
    g.setAttribute('normal', source.getAttribute('normal'));
    g.setAttribute('uv', built ? builtUv(material, n) : (source.getAttribute('uv') ?? new BufferAttribute(new Float32Array(n * 2).fill(SOLID_UV), 2)));
    g.setAttribute('plantColor', new BufferAttribute(colour, 4));
    const index = source.index ? Array.from(source.index.array) : Array.from({ length: n }, (_, i) => i);
    g.setIndex(index);
    parts.push(g);
  });
  const merged = parts.length > 1 ? mergeGeometries(parts) : parts[0];
  if (!merged) throw new Error(`The kit's "${name}" has no mesh`);
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Where the atlas's opaque white cell is (u and v alike, as glTF has them):
 * bark and stems sample it and keep their own colour; anything far from it is
 * a leaf card (vegetation.py's `SOLID_UV`).
 */
const SOLID_UV = 0.875;
/** The atlas's size (px): its mip level, from how fast the UVs change on screen, keeps far leaves from thinning out. */
const ATLAS_SIZE = 2048;
/** How much a leaf's alpha grows per mip level down, so its coverage holds as the mipmaps average its edges away. */
const ALPHA_PER_MIP = 0.22;
/** The most snow a leaf wears, where it faces the sky. */
const LEAF_SNOW = 0.45;
/** Metres a leaf card's tip flutters, and how fast. */
const FLUTTER = 0.03;
const FLUTTER_RATE = 4.3;

/** The ground layer a rock wears when its kind names none, read from three sides (see `ground-layers.ts`), and its metres a tile. */
const ROCK_LAYER = 'rock';
const ROCK_METRES = 2.6;

/**
 * Metres a tile of photo covers on what a Region's kit builds (ticket 17), and
 * how much its baked occlusion darkens: more than a plant's, so a bunker's
 * inside reads as indoors.
 */
const BUILT_METRES = 2.4;
const BUILT_CREASE = 0.7;

type N = ReturnType<typeof float>;
type N3 = ReturnType<typeof vec3>;

export type PlantMaterialKind = 'solid' | 'leaf' | 'rock' | 'built';

/** Classifies a plant kind into its material family: only foliage (`'leaf'`) receives backlit subsurface scattering. */
export function plantMaterialKind(kind: Pick<PlantKind, 'asset' | 'built'>): PlantMaterialKind {
  if (kind.built) return 'built';
  if (/^(rock|rubble)-/.test(kind.asset)) return 'rock';
  return kind.asset.endsWith('-trunk') ? 'solid' : 'leaf';
}

/** Whether a plant material kind represents backlit-translucent foliage (tree crowns, bushes, grass/ferns — never rocks, trunks, or built structures). */
export function hasFoliageSss(kind: PlantMaterialKind): boolean {
  return kind === 'leaf';
}

/** Whether a plant material kind receives TSL vertex wind sway: strictly foliage cards (`'leaf'`), keeping trunks, rocks, and buildings 100% rigid. */
export function hasFoliageWindSway(kind: PlantMaterialKind): boolean {
  return kind === 'leaf';
}

/**
 * The plants' materials: their own colours and occlusion, swaying from the
 * ground up, snow on what faces up.
 *
 * - `rock`: also wears the ground's rock photo, from whichever side faces
 *   most (triplanar), its mean divided out so their colour stays the tint's.
 * - `solid`: trunks, as their materials colour them.
 * - `leaf`: cards showing the foliage atlas, cut to the leaves' outline,
 *   lit as foliage (see `foliageLit`) with backlit SSS on leaf cards only,
 *   their leaves fluttering.
 */
function plantMaterial(kind: PlantMaterialKind, atlas: Texture | null, rockLayer = ROCK_LAYER, bakedStatic = false): Material {
  // x: snow, y: the plant's own phase in the wind, z: metres its sway reaches per square metre of the model's height.
  const base = attribute<'vec4'>('plantColor', 'vec4');
  const crease = kind === 'built' ? BUILT_CREASE : CREASE;
  let own = (bakedStatic ? base.xyz : base.xyz.mul(attribute<'vec3'>('plantTint', 'vec3'))).mul(mix(float(1 - crease), float(1), base.w));
  let glow: N3 | null = null;
  if (kind === 'built') {
    // u: the part's photo layer (plus a half), or below 0 for none; v: its glow.
    const at = uv();
    const photos = groundTextures().color;
    const p = positionWorld.div(BUILT_METRES);
    const n = normalWorld;
    const w = pow(abs(n), vec3(4, 4, 4));
    const ws = w.div(w.x.add(w.y).add(w.z));
    const layer = int(at.x.max(0));
    const read = (u: N, v: N) => texture(photos, vec3(u, v, 0).xy as never).depth(layer).rgb;
    const photo = read(p.z as N, p.y.negate() as N).mul(ws.x).add(read(p.x as N, p.z as N).mul(ws.y)).add(read(p.x as N, p.y.negate() as N).mul(ws.z));
    own = own.mul(select(at.x.lessThan(0), vec3(1, 1, 1), photo.clamp(0, 3)));
    glow = base.xyz.mul(at.y) as unknown as N3;
  }
  if (kind === 'rock') {
    const layer = groundLayerIndex(rockLayer);
    const mean = GROUND_LAYERS[layer]!.mean;
    const photos = groundTextures().color;
    // The old sandstone keeps the scale it was tuned at; the others their photo's own (ticket 78).
    const p = positionWorld.div(rockLayer === ROCK_LAYER ? ROCK_METRES : GROUND_LAYERS[layer]!.metres);
    const n = normalWorld;
    const w = pow(abs(n), vec3(4, 4, 4));
    const ws = w.div(w.x.add(w.y).add(w.z));
    const read = (u: N, v: N) => texture(photos, vec3(u, v, 0).xy as never).depth(int(layer)).rgb;
    const photo = read(p.z as N, p.y.negate() as N).mul(ws.x).add(read(p.x as N, p.z as N).mul(ws.y)).add(read(p.x as N, p.y.negate() as N).mul(ws.z));
    own = own.mul(photo.div(max(vec3(...mean), vec3(0.01, 0.01, 0.01))).clamp(0, 3));
  }
  if (bakedStatic) {
    return openGroundLit(own, glow ?? undefined);
  }
  const extra = attribute<'vec3'>('plantExtra', 'vec3');
  // A leaf's normal is its plant's volume, the same from either side of the card.
  const normal = kind === 'leaf' ? normalWorldGeometry : normalWorld;
  // Snow lies on what faces up; on leaves only the crown's top, and never hiding the needles under it.
  const up = kind === 'leaf' ? smoothstep(float(0.6), float(0.95), normal.y).mul(extra.x).mul(LEAF_SNOW) : smoothstep(float(0.35), float(0.75), normal.y).mul(extra.x);
  const snow = vec3(SNOW.r, SNOW.g, SNOW.b);
  let m: Material & { positionNode: unknown };
  if (hasFoliageSss(kind) && atlas) {
    const at = uv();
    const leaf = texture(atlas, at);
    const px = at.mul(ATLAS_SIZE);
    const mip = log2(max(max(length(dFdx(px)), length(dFdy(px))), float(1)));
    const alpha = leaf.a.mul(mip.mul(ALPHA_PER_MIP).add(1));
    // Bark and stems sit on the atlas's opaque white cell (`SOLID_UV`); only leaf/frond/blade cards transmit backlit sun.
    const onCard = step(float(0.06), distance(at, vec2(SOLID_UV, SOLID_UV)));
    const translucency = onCard.mul(float(1).sub(up));
    m = foliageLit(mix(own.mul(leaf.rgb), snow, up), alpha, normal, translucency) as typeof m;
  } else {
    m = openGroundLit(mix(own, snow, up), glow ?? undefined) as typeof m;
  }
  if (hasFoliageWindSway(kind)) {
    // Height-weighted, world-phase-offset vertex sine sway strictly on foliage cards; trunks, rocks, and built structures stay 100% rigid.
    const onCard = step(float(0.06), distance(uv(), vec2(SOLID_UV, SOLID_UV)));
    const p = attribute<'vec3'>('position', 'vec3');
    const height = p.y.max(0);
    const phase = time.mul(FOLIAGE_WIND.rate).add(extra.y).add(positionWorld.x.mul(FOLIAGE_WIND.worldPhaseX)).add(positionWorld.z.mul(FOLIAGE_WIND.worldPhaseZ));
    const bend = height.mul(height).mul(extra.z).mul(onCard);
    let moved = positionLocal.add(vec3(sin(phase).mul(bend), float(0), cos(phase.mul(FOLIAGE_WIND.crossRatio)).mul(bend).mul(0.6)));
    // Leaves flutter along their plant's normal, each spot of the plant to its own beat; bark and stems (on the white cell) hold still.
    const beat = sin(time.mul(FLUTTER_RATE).add(p.x.mul(2.9)).add(p.z.mul(3.7)).add(p.y.mul(1.7)).add(extra.y));
    moved = moved.add(normalLocal.mul(beat.mul(FLUTTER).mul(onCard)));
    m.positionNode = moved;
  }
  return m;
}

/** The foliage atlas, as glTF reads textures (v down the image), mipmapped. */
async function loadAtlas(url: string): Promise<Texture> {
  const t = await new TextureLoader().loadAsync(url);
  t.flipY = false;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

const matrix = new Matrix4();
const turn = new Quaternion();
const euler = new Euler();
const at = new Vector3();
const size = new Vector3();
const tint = new Color();

/** Deterministic -1..1 hash from world coordinates for organic boulder pitch/roll tilt (±10°). */
function tiltHash(x: number, z: number, salt: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** Max pitch/roll tilt (rad, ±10°) applied to natural rock outcrops so boulders never stand uniformly upright. */
const ROCK_TILT_RAD = 0.175;

/** One model of one kind: an instanced mesh with room for all of the kind's plants. */
class Level {
  readonly mesh: InstancedMesh;
  readonly #extra: InstancedBufferAttribute;
  readonly #tint: InstancedBufferAttribute;
  readonly #tilt: boolean;

  constructor(geometry: BufferGeometry, material: Material, plants: number, shadow: boolean, tilt = false) {
    const capacity = Math.max(plants, MIN_SLOTS);
    this.#tilt = tilt;
    // Each level its own geometry object (the kind's attributes are its own), sharing the model's buffers.
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(geometry.attributes)) g.setAttribute(name, a);
    g.setIndex(geometry.index);
    g.boundingSphere = geometry.boundingSphere;
    // Static usage, though a refill rewrites them: three uploads a dynamic attribute again on every draw.
    this.#extra = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    g.setAttribute('plantExtra', this.#extra);
    this.#tint = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    g.setAttribute('plantTint', this.#tint);
    this.mesh = new InstancedMesh(g, material, capacity);
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
  }

  /** Puts plant `p` of `data` in slot `slot`. */
  put(slot: number, data: Float32Array, p: number, sway: number): void {
    const o = p * PLANT_STRIDE;
    at.set(data[o]!, data[o + 1]!, data[o + 2]!);
    const yaw = data[o + 3]!;
    size.set(data[o + 4]!, data[o + 5]!, data[o + 6]!);
    if (this.#tilt) {
      const pitch = tiltHash(at.x, at.z, 1.3) * ROCK_TILT_RAD;
      const roll = tiltHash(at.x, at.z, 2.7) * ROCK_TILT_RAD;
      euler.set(pitch, yaw, roll, 'YXZ');
      turn.setFromEuler(euler);
      // Sink slightly proportional to tilt so angled boulder bases stay embedded on slopes.
      at.y -= Math.max(Math.abs(pitch), Math.abs(roll)) * Math.min(size.x, size.z) * 0.45;
    } else {
      turn.setFromAxisAngle(up, yaw);
    }
    this.mesh.setMatrixAt(slot, matrix.compose(at, turn, size));
    const c = data[o + 7]!;
    tint.setRGB(((c >> 16) & 0xff) / 255, ((c >> 8) & 0xff) / 255, (c & 0xff) / 255).convertSRGBToLinear();
    this.#tint.setXYZ(slot, tint.r, tint.g, tint.b);
    // The sway grows with the square of the model's height, scaled as the plant is.
    this.#extra.setXYZ(slot, data[o + 8]!, (at.x * 0.37 + at.z * 0.61) % 6.283, sway * size.y * 0.5);
  }

  finish(count: number): void {
    if (count === 0 && this.mesh.count === 0 && !this.mesh.visible) return;
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    // Only the slots in use go to the GPU, not the room for every plant of the kind.
    for (const a of [this.mesh.instanceMatrix, this.#extra, this.#tint]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, count * a.itemSize);
      a.needsUpdate = true;
    }
    this.mesh.computeBoundingSphere();
  }
}

/** One kind of plant: its full and cheap meshes, kept filled with the plants in range. Exported for tests. */
export class KindView {
  readonly near: Level;
  readonly lod: Level | null;
  readonly #kind: PlantKind;
  /** The plants in each square, by key. */
  readonly #tiles = new Map<number, number[]>();
  readonly #refill: number;
  #at: readonly [number, number, number] | null = null;
  #zoom = 1;
  /** How far this kind draws, as a share of its own distance (the picture's). */
  readonly #reach: number;

  constructor(kind: PlantKind, geometry: (name: string) => BufferGeometry, material: (kind: PlantKind) => Material) {
    this.#kind = kind;
    this.#refill = refillOf(kind);
    const count = kind.instances.length / PLANT_STRIDE;
    // The look thins and shortens only blades and fronds: a rock, a trunk or a bush is cover (and often a solid), and is drawn for everyone, at least as far as it always was.
    const quality = PICTURE;
    const density = kind.thin ? quality.scatterDensity : 1;
    this.#reach = kind.thin ? quality.scatterDistance : Math.max(1, quality.scatterDistance);
    // Hard cover and bushes cast shadows near; blades and fronds don't (cheaper, and they'd only speckle the ground).
    const shadow = !kind.thin;
    const isRock = kind.asset.startsWith('rock-') || kind.asset.startsWith('rubble-');
    this.near = new Level(geometry(kind.asset), material(kind), count, shadow, isRock);
    this.lod = kind.lod ? new Level(geometry(kind.lod), material(kind), count, false, isRock) : null;
    for (let p = 0; p < count; p++) {
      if (!keeps(p, density)) continue;
      const key = KindView.key(kind.instances[p * PLANT_STRIDE]!, kind.instances[p * PLANT_STRIDE + 2]!);
      const list = this.#tiles.get(key);
      if (list) list.push(p);
      else this.#tiles.set(key, [p]);
    }
  }

  /** Its meshes that cast a shadow on show for the warm-up frame (see `PlantsView.showCasters`). Returns what puts them back. */
  showCasters(): () => void {
    const restore: (() => void)[] = [];
    for (const mesh of [this.near.mesh, this.lod?.mesh]) {
      if (!mesh?.castShadow) continue;
      const { visible, frustumCulled, count } = mesh;
      restore.push(() => {
        mesh.visible = visible;
        mesh.frustumCulled = frustumCulled;
        mesh.count = count;
      });
      mesh.visible = true;
      mesh.frustumCulled = false;
      // An empty mesh's first slot holds a stale plant, or the one placeholder every level starts with: drawn once, behind the loading screen.
      mesh.count = Math.max(1, count);
    }
    return () => {
      for (const put of restore) put();
    };
  }

  static key(x: number, z: number): number {
    return (Math.floor(x / TILE) + 1024) * 4096 + Math.floor(z / TILE) + 1024;
  }

  /**
   * How overdue this kind is for a refill at `(x, y, z)` and `zoom`: `0` when
   * still within `#refill`, `>= 1` when due, `Infinity` before its first fill
   * or after a zoom change.
   */
  urgency(x: number, y: number, z: number, zoom: number): number {
    if (!this.#at || zoom !== this.#zoom) return Infinity;
    const d = Math.hypot(x - this.#at[0], y - this.#at[1], z - this.#at[2]);
    return d >= this.#refill ? d / this.#refill : 0;
  }

  /** Refills the meshes round (x, y, z) once the camera has moved far enough from the last fill, or the zoom changed. */
  follow(x: number, y: number, z: number, zoom: number): void {
    if (this.urgency(x, y, z, zoom) === 0) return;
    this.#at = [x, y, z];
    this.#zoom = zoom;
    this.fill(x, y, z, zoom);
  }

  /**
   * Fills the meshes with the plants in range of the camera at (x, y, z): from
   * high up, less is near. Through a scope of magnification `zoom` every ring
   * reaches that much farther, so a bush a sniper hides in is still drawn.
   */
  fill(x: number, y: number, z: number, zoom = 1): void {
    const { instances, sway } = this.#kind;
    const far = this.#kind.far * zoom * this.#reach;
    const near = this.#kind.near * zoom * this.#reach;
    let nears = 0;
    let lods = 0;
    const visit = (list: readonly number[]) => {
      for (const p of list) {
        const px = instances[p * PLANT_STRIDE]! - x;
        const py = instances[p * PLANT_STRIDE + 1]! - y;
        const pz = instances[p * PLANT_STRIDE + 2]! - z;
        const d2 = px * px + py * py + pz * pz;
        if (d2 > far * far) continue;
        if (d2 <= near * near || !this.lod) this.near.put(nears++, instances, p, sway);
        else this.lod.put(lods++, instances, p, sway);
      }
    };
    const span = Math.ceil(far / TILE) + 1;
    if ((2 * span + 1) ** 2 > this.#tiles.size) {
      // Reaching most of the map: every square there is.
      for (const list of this.#tiles.values()) visit(list);
    } else {
      const [ci, cj] = [Math.floor(x / TILE), Math.floor(z / TILE)];
      for (let i = ci - span; i <= ci + span; i++) {
        for (let j = cj - span; j <= cj + span; j++) {
          const list = this.#tiles.get((i + 1024) * 4096 + j + 1024);
          if (list) visit(list);
        }
      }
    }
    this.near.finish(nears);
    this.lod?.finish(lods);
  }
}

/** Metres a side of the spatial tiles for pre-built static plant chunks. */
const CHUNK_TILE = 64;
/** Tiles a side of a mid-LOD quadrant (128 m × 128 m). */
const CHUNK_QUAD = 2;
/** Quadrants a side of a far-LOD block (256 m × 256 m): keeps frustum culling tight while cutting far draws. */
const CHUNK_BLOCK = 2;
/** Sparse localized kinds (<= 64 instances within 160 m) skip spatial tiling and use 1 near + 1 lod mesh. */
const SINGLE_TILE_LIMIT = 64;
const SINGLE_TILE_SPAN = 160;
/** Metres a side of merged static built-kit cells (tight 128 m cells keep shadow/frustum culling and near-LOD crisp). */
const BUILT_MERGE_CELL = 128;
const BUILT_MERGED_REGULAR_NEAR = 60;
const BUILT_MERGED_LANDMARK_NEAR = 140;
/** Distance (m) within which static plant/built chunks cast sun shadows (tightly bound to the shadow map extent). */
const SHADOW_REACH = PICTURE.shadowDistance + 8;
const SHADOW_REACH2 = SHADOW_REACH * SHADOW_REACH;
/** Meshes warmed per batch behind the loading screen so no single warm-up frame stalls. */
const WARMUP_BATCH_SIZE = 320;
/** Small soft-cover bushes skip casting shadows to trim shadow-pass draws while hard cover, trees, and buildings keep them. */
const skipsShadow = (kind: PlantKind): boolean => kind.thin || kind.asset.startsWith('bush-') || kind.asset === 'juniper';
/**
 * Maximum instances per static chunk mesh: keeps every chunk under the 64 kB
 * uniform-buffer threshold so all chunks of a kind share one shader variant
 * and upload their matrices once (never again, via three-patch).
 */
const MAX_CHUNK_INSTANCES = 1024;

function setMeshesVisible(meshes: readonly InstancedMesh[], visible: boolean): void {
  for (const m of meshes) {
    if (m.visible !== visible) m.visible = visible;
  }
}

const _cullBox = new Box3();
const _cullFrustum = new Frustum();
const _cullProj = new Matrix4();
const _camFwd = new Vector3();

/** Margin (m) padded onto tile/quad/block bounds during frustum tests so tall tree crowns & sway never clip at screen edges. */
const FRUSTUM_PAD = 8;

function boxInFrustum(frustum: Frustum, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): boolean {
  _cullBox.min.set(x0 - FRUSTUM_PAD, y0 - 4, z0 - FRUSTUM_PAD);
  _cullBox.max.set(x1 + FRUSTUM_PAD, y1 + 18, z1 + FRUSTUM_PAD);
  return frustum.intersectsBox(_cullBox);
}

function boxDist2(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, x: number, y: number, z: number): number {
  const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
  const dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
  const dz = z < z0 ? z0 - z : z > z1 ? z - z1 : 0;
  return dx * dx + dy * dy + dz * dz;
}

/** Builds static InstancedMesh chunks populated once, with bounding spheres precomputed for frustum culling. */
function buildStaticMeshes(
  geometry: BufferGeometry,
  material: Material,
  data: Float32Array,
  indices: readonly number[],
  sway: number,
  shadow: boolean,
  tilt = false,
): InstancedMesh[] {
  const out: InstancedMesh[] = [];
  for (let start = 0; start < indices.length; start += MAX_CHUNK_INSTANCES) {
    const end = Math.min(start + MAX_CHUNK_INSTANCES, indices.length);
    const count = end - start;
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(geometry.attributes)) g.setAttribute(name, a);
    g.setIndex(geometry.index);
    g.boundingSphere = geometry.boundingSphere;
    const extra = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const tintAttr = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    g.setAttribute('plantExtra', extra);
    g.setAttribute('plantTint', tintAttr);
    const mesh = new InstancedMesh(g, material, count);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.count = count;
    mesh.visible = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    for (let slot = 0; slot < count; slot++) {
      const p = indices[start + slot]!;
      const o = p * PLANT_STRIDE;
      at.set(data[o]!, data[o + 1]!, data[o + 2]!);
      const yaw = data[o + 3]!;
      size.set(data[o + 4]!, data[o + 5]!, data[o + 6]!);
      if (tilt) {
        const pitch = tiltHash(at.x, at.z, 1.3) * ROCK_TILT_RAD;
        const roll = tiltHash(at.x, at.z, 2.7) * ROCK_TILT_RAD;
        euler.set(pitch, yaw, roll, 'YXZ');
        turn.setFromEuler(euler);
        at.y -= Math.max(Math.abs(pitch), Math.abs(roll)) * Math.min(size.x, size.z) * 0.45;
      } else {
        turn.setFromAxisAngle(up, yaw);
      }
      mesh.setMatrixAt(slot, matrix.compose(at, turn, size));
      const c = data[o + 7]!;
      tint.setRGB(((c >> 16) & 0xff) / 255, ((c >> 8) & 0xff) / 255, (c & 0xff) / 255).convertSRGBToLinear();
      tintAttr.setXYZ(slot, tint.r, tint.g, tint.b);
      extra.setXYZ(slot, data[o + 8]!, (at.x * 0.37 + at.z * 0.61) % 6.283, sway * size.y * 0.5);
    }
    mesh.instanceMatrix.needsUpdate = true;
    extra.needsUpdate = true;
    tintAttr.needsUpdate = true;
    mesh.computeBoundingSphere();
    if (mesh.boundingSphere) mesh.boundingSphere.radius += 2;
    out.push(mesh);
  }
  return out;
}

interface PlantTile {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
  readonly nearMeshes: readonly InstancedMesh[];
  readonly lodMeshes: readonly InstancedMesh[] | null;
}

interface PlantQuad {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
  readonly tiles: readonly PlantTile[];
  readonly lodMeshes: readonly InstancedMesh[] | null;
}

interface PlantBlock {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
  readonly quads: readonly PlantQuad[];
  readonly lodMeshes: readonly InstancedMesh[] | null;
}

/**
 * One kind of plant laid out as pre-built static spatial tile chunks (64 m near
 * tiles grouped into 128 m mid-LOD quadrants and 256 m far-LOD blocks; sparse
 * localized kinds use a single near + lod mesh). After initial build, camera
 * movement only toggles `.visible` — zero `queue.writeBuffer` uploads and zero
 * `computeBoundingSphere()` calls during play, plus tight per-tile frustum culling.
 * Exported for tests.
 */
export class TiledKindView {
  readonly meshes: InstancedMesh[] = [];
  readonly #kind: PlantKind;
  readonly #blocks: PlantBlock[] = [];
  readonly #reach: number;
  readonly #shadow: boolean;
  readonly #firstNear: InstancedMesh | null = null;
  readonly #firstLod: InstancedMesh | null = null;

  constructor(kind: PlantKind, geometry: (name: string) => BufferGeometry, material: (kind: PlantKind) => Material) {
    this.#kind = kind;
    const count = kind.instances.length / PLANT_STRIDE;
    const quality = PICTURE;
    const density = kind.thin ? quality.scatterDensity : 1;
    this.#reach = kind.thin ? quality.scatterDistance : Math.max(1, quality.scatterDistance);
    this.#shadow = !skipsShadow(kind);
    const nearGeom = geometry(kind.asset);
    const lodGeom = kind.lod ? geometry(kind.lod) : null;
    const mat = material(kind);
    const isRock = kind.asset.startsWith('rock-') || kind.asset.startsWith('rubble-');

    let singleTile = false;
    if (count > 0 && count <= SINGLE_TILE_LIMIT) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let p = 0; p < count; p++) {
        const px = kind.instances[p * PLANT_STRIDE]!;
        const pz = kind.instances[p * PLANT_STRIDE + 2]!;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      singleTile = kind.built === true || Math.max(maxX - minX, maxZ - minZ) <= SINGLE_TILE_SPAN;
    }

    type RawTile = { ti: number; tj: number; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; indices: number[] };
    const tileMap = new Map<string, RawTile>();
    for (let p = 0; p < count; p++) {
      if (!keeps(p, density)) continue;
      const o = p * PLANT_STRIDE;
      const px = kind.instances[o]!;
      const py = kind.instances[o + 1]!;
      const pz = kind.instances[o + 2]!;
      const ti = singleTile ? 0 : Math.floor(px / CHUNK_TILE);
      const tj = singleTile ? 0 : Math.floor(pz / CHUNK_TILE);
      const key = singleTile ? '0,0' : `${ti},${tj}`;
      let t = tileMap.get(key);
      if (!t) {
        t = { ti, tj, x0: px, x1: px, y0: py, y1: py, z0: pz, z1: pz, indices: [] };
        tileMap.set(key, t);
      } else {
        if (px < t.x0) t.x0 = px;
        if (px > t.x1) t.x1 = px;
        if (py < t.y0) t.y0 = py;
        if (py > t.y1) t.y1 = py;
        if (pz < t.z0) t.z0 = pz;
        if (pz > t.z1) t.z1 = pz;
      }
      t.indices.push(p);
    }

    type RawQuad = { qi: number; qj: number; tiles: RawTile[] };
    const quadMap = new Map<string, RawQuad>();
    for (const t of tileMap.values()) {
      const qi = Math.floor(t.ti / CHUNK_QUAD);
      const qj = Math.floor(t.tj / CHUNK_QUAD);
      const key = `${qi},${qj}`;
      let q = quadMap.get(key);
      if (!q) quadMap.set(key, (q = { qi, qj, tiles: [] }));
      q.tiles.push(t);
    }

    const blockMap = new Map<string, RawQuad[]>();
    for (const q of quadMap.values()) {
      const bi = Math.floor(q.qi / CHUNK_BLOCK);
      const bj = Math.floor(q.qj / CHUNK_BLOCK);
      const key = `${bi},${bj}`;
      const list = blockMap.get(key);
      if (list) list.push(q);
      else blockMap.set(key, [q]);
    }

    for (const rawQuads of blockMap.values()) {
      let bx0 = Infinity;
      let bx1 = -Infinity;
      let by0 = Infinity;
      let by1 = -Infinity;
      let bz0 = Infinity;
      let bz1 = -Infinity;
      const blockIndices: number[] = [];
      const quads: PlantQuad[] = [];
      for (const rq of rawQuads) {
        let qx0 = Infinity;
        let qx1 = -Infinity;
        let qy0 = Infinity;
        let qy1 = -Infinity;
        let qz0 = Infinity;
        let qz1 = -Infinity;
        const quadIndices: number[] = [];
        const tiles: PlantTile[] = [];
        for (const rt of rq.tiles) {
          if (rt.x0 < qx0) qx0 = rt.x0;
          if (rt.x1 > qx1) qx1 = rt.x1;
          if (rt.y0 < qy0) qy0 = rt.y0;
          if (rt.y1 > qy1) qy1 = rt.y1;
          if (rt.z0 < qz0) qz0 = rt.z0;
          if (rt.z1 > qz1) qz1 = rt.z1;
          const nearMeshes = buildStaticMeshes(nearGeom, mat, kind.instances, rt.indices, kind.sway, this.#shadow, isRock);
          const lodMeshes = lodGeom ? buildStaticMeshes(lodGeom, mat, kind.instances, rt.indices, kind.sway, false, isRock) : null;
          for (const m of nearMeshes) {
            this.meshes.push(m);
            if (!this.#firstNear) this.#firstNear = m;
          }
          if (lodMeshes) {
            for (const m of lodMeshes) {
              this.meshes.push(m);
              if (!this.#firstLod) this.#firstLod = m;
            }
            for (const idx of rt.indices) quadIndices.push(idx);
          }
          tiles.push({ x0: rt.x0, x1: rt.x1, y0: rt.y0, y1: rt.y1, z0: rt.z0, z1: rt.z1, nearMeshes, lodMeshes });
        }
        if (qx0 < bx0) bx0 = qx0;
        if (qx1 > bx1) bx1 = qx1;
        if (qy0 < by0) by0 = qy0;
        if (qy1 > by1) by1 = qy1;
        if (qz0 < bz0) bz0 = qz0;
        if (qz1 > bz1) bz1 = qz1;
        for (const idx of quadIndices) blockIndices.push(idx);
        const quadLod = lodGeom && tiles.length > 1 ? buildStaticMeshes(lodGeom, mat, kind.instances, quadIndices, kind.sway, false, isRock) : null;
        if (quadLod) {
          for (const m of quadLod) {
            this.meshes.push(m);
            if (!this.#firstLod) this.#firstLod = m;
          }
        }
        quads.push({ x0: qx0, x1: qx1, y0: qy0, y1: qy1, z0: qz0, z1: qz1, tiles, lodMeshes: quadLod });
      }
      const blockLod = lodGeom && quads.length > 1 ? buildStaticMeshes(lodGeom, mat, kind.instances, blockIndices, kind.sway, false, isRock) : null;
      if (blockLod) {
        for (const m of blockLod) {
          this.meshes.push(m);
          if (!this.#firstLod) this.#firstLod = m;
        }
      }
      this.#blocks.push({ x0: bx0, x1: bx1, y0: by0, y1: by1, z0: bz0, z1: bz1, quads, lodMeshes: blockLod });
    }
  }

  /** Shows one near and one lod chunk before the first camera update so shaders compile with the rest. */
  showInitial(): void {
    if (this.#firstNear) this.#firstNear.visible = true;
    if (this.#firstLod) this.#firstLod.visible = true;
  }

  /** Toggles tile/quad/block visibility around `(x, y, z)` at magnification `zoom` without touching any GPU buffers. */
  update(x: number, y: number, z: number, zoom = 1, frustum: Frustum | null = null): void {
    const far = this.#kind.far * zoom * this.#reach;
    const near = this.#kind.near * zoom * this.#reach;
    const far2 = far * far;
    const near2 = near * near;
    // Keep tighter 128 m quad LODs out to at least 160 m so frustum culling drops off-screen half-blocks cleanly.
    const blockLodMin2 = Math.max(near * 2.5, 160) ** 2;
    for (const block of this.#blocks) {
      const bd2 = boxDist2(block.x0, block.x1, block.y0, block.y1, block.z0, block.z1, x, y, z);
      const outOfView = frustum !== null && bd2 > SHADOW_REACH2 && !boxInFrustum(frustum, block.x0, block.x1, block.y0, block.y1, block.z0, block.z1);
      if (bd2 > far2 || outOfView) {
        if (block.lodMeshes) setMeshesVisible(block.lodMeshes, false);
        for (const q of block.quads) {
          if (q.lodMeshes) setMeshesVisible(q.lodMeshes, false);
          for (const t of q.tiles) {
            setMeshesVisible(t.nearMeshes, false);
            if (t.lodMeshes) setMeshesVisible(t.lodMeshes, false);
          }
        }
      } else if (block.lodMeshes && bd2 > blockLodMin2) {
        setMeshesVisible(block.lodMeshes, true);
        for (const q of block.quads) {
          if (q.lodMeshes) setMeshesVisible(q.lodMeshes, false);
          for (const t of q.tiles) {
            setMeshesVisible(t.nearMeshes, false);
            if (t.lodMeshes) setMeshesVisible(t.lodMeshes, false);
          }
        }
      } else {
        if (block.lodMeshes) setMeshesVisible(block.lodMeshes, false);
        for (const q of block.quads) {
          const qd2 = boxDist2(q.x0, q.x1, q.y0, q.y1, q.z0, q.z1, x, y, z);
          const qOut = frustum !== null && qd2 > SHADOW_REACH2 && !boxInFrustum(frustum, q.x0, q.x1, q.y0, q.y1, q.z0, q.z1);
          if (qd2 > far2 || qOut) {
            if (q.lodMeshes) setMeshesVisible(q.lodMeshes, false);
            for (const t of q.tiles) {
              setMeshesVisible(t.nearMeshes, false);
              if (t.lodMeshes) setMeshesVisible(t.lodMeshes, false);
            }
          } else if (q.lodMeshes && qd2 > near2) {
            setMeshesVisible(q.lodMeshes, true);
            for (const t of q.tiles) {
              setMeshesVisible(t.nearMeshes, false);
              if (t.lodMeshes) setMeshesVisible(t.lodMeshes, false);
            }
          } else {
            if (q.lodMeshes) setMeshesVisible(q.lodMeshes, false);
            for (const t of q.tiles) {
              const td2 = boxDist2(t.x0, t.x1, t.y0, t.y1, t.z0, t.z1, x, y, z);
              const tOut = frustum !== null && td2 > SHADOW_REACH2 && !boxInFrustum(frustum, t.x0, t.x1, t.y0, t.y1, t.z0, t.z1);
              if (td2 > far2 || tOut) {
                setMeshesVisible(t.nearMeshes, false);
                if (t.lodMeshes) setMeshesVisible(t.lodMeshes, false);
              } else if (td2 <= near2 || !t.lodMeshes) {
                setMeshesVisible(t.nearMeshes, true);
                const casts = this.#shadow && td2 <= SHADOW_REACH2;
                for (const m of t.nearMeshes) {
                  if (m.castShadow !== casts) m.castShadow = casts;
                }
                if (t.lodMeshes) setMeshesVisible(t.lodMeshes, false);
              } else {
                setMeshesVisible(t.nearMeshes, false);
                setMeshesVisible(t.lodMeshes, true);
              }
            }
          }
        }
      }
    }
  }

  /** Shows one shadow-casting chunk for the warm-up frame, returning what puts it back. */
  showCasters(): () => void {
    const mesh = this.#shadow ? this.#firstNear : null;
    if (!mesh) return () => undefined;
    const { visible, frustumCulled, castShadow } = mesh;
    mesh.visible = true;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    return () => {
      mesh.visible = visible;
      mesh.frustumCulled = frustumCulled;
      mesh.castShadow = castShadow;
    };
  }

  /** Collects every chunk mesh of this kind with whether it may cast a shadow, for batched GPU warm-up. */
  collectWarmup(out: { mesh: InstancedMesh; shadow: boolean }[]): void {
    const shadowSet = new Set<InstancedMesh>();
    if (this.#shadow) {
      for (const block of this.#blocks) {
        for (const q of block.quads) {
          for (const t of q.tiles) {
            for (const m of t.nearMeshes) shadowSet.add(m);
          }
        }
      }
    }
    for (const mesh of this.meshes) out.push({ mesh, shadow: shadowSet.has(mesh) });
  }

  get drawn(): number {
    let n = 0;
    for (const m of this.meshes) if (m.visible) n += m.count;
    return n;
  }
}

interface MergedBuiltCell {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
  readonly near: number;
  readonly far: number;
  readonly count: number;
  readonly nearMesh: Mesh;
  readonly lodMesh: Mesh | null;
}

/** Bakes a single built-kit instance into world-space geometry with tint folded into `plantColor`. */
function bakeBuiltInstance(source: BufferGeometry, data: Float32Array, p: number): BufferGeometry {
  const o = p * PLANT_STRIDE;
  at.set(data[o]!, data[o + 1]!, data[o + 2]!);
  turn.setFromAxisAngle(up, data[o + 3]!);
  size.set(data[o + 4]!, data[o + 5]!, data[o + 6]!);
  const g = source.clone().applyMatrix4(matrix.compose(at, turn, size));
  const c = data[o + 7]!;
  tint.setRGB(((c >> 16) & 0xff) / 255, ((c >> 8) & 0xff) / 255, (c & 0xff) / 255).convertSRGBToLinear();
  const colorAttr = g.getAttribute('plantColor') as BufferAttribute;
  const arr = colorAttr.array as Float32Array;
  for (let i = 0; i < arr.length; i += 4) {
    arr[i] = arr[i]! * tint.r;
    arr[i + 1] = arr[i + 1]! * tint.g;
    arr[i + 2] = arr[i + 2]! * tint.b;
  }
  return g;
}

/**
 * Merges sparse static built-kit kinds (`kind.built && count <= 64`, ~67 region
 * kinds on Zero Island) into per-cell static meshes (split into landmark vs
 * regular bands) so an entire region draws in 1-2 draw calls instead of 15-20.
 */
function buildMergedBuiltCells(
  kinds: readonly PlantKind[],
  geometryOf: (k: PlantKind, name: string) => BufferGeometry,
  material: Material,
): MergedBuiltCell[] {
  type Bucket = {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
    z0: number;
    z1: number;
    near: number;
    far: number;
    count: number;
    nearParts: BufferGeometry[];
    lodParts: BufferGeometry[];
  };
  const buckets = new Map<string, Bucket>();
  for (const k of kinds) {
    const count = k.instances.length / PLANT_STRIDE;
    const nearGeom = geometryOf(k, k.asset);
    const lodGeom = k.lod ? geometryOf(k, k.lod) : nearGeom;
    const band = k.far > 700 ? 'landmark' : 'regular';
    for (let p = 0; p < count; p++) {
      const o = p * PLANT_STRIDE;
      const px = k.instances[o]!;
      const py = k.instances[o + 1]!;
      const pz = k.instances[o + 2]!;
      const cx = Math.floor(px / BUILT_MERGE_CELL);
      const cz = Math.floor(pz / BUILT_MERGE_CELL);
      const key = `${band}:${cx},${cz}`;
      let b = buckets.get(key);
      if (!b) {
        b = { x0: px, x1: px, y0: py, y1: py, z0: pz, z1: pz, near: k.near, far: k.far, count: 0, nearParts: [], lodParts: [] };
        buckets.set(key, b);
      } else {
        if (px < b.x0) b.x0 = px;
        if (px > b.x1) b.x1 = px;
        if (py < b.y0) b.y0 = py;
        if (py > b.y1) b.y1 = py;
        if (pz < b.z0) b.z0 = pz;
        if (pz > b.z1) b.z1 = pz;
        if (k.near > b.near) b.near = k.near;
        if (k.far > b.far) b.far = k.far;
      }
      b.count++;
      b.nearParts.push(bakeBuiltInstance(nearGeom, k.instances, p));
      b.lodParts.push(bakeBuiltInstance(lodGeom, k.instances, p));
    }
  }
  const cells: MergedBuiltCell[] = [];
  for (const [key, b] of buckets) {
    const nearCap = key.startsWith('landmark:') ? BUILT_MERGED_LANDMARK_NEAR : BUILT_MERGED_REGULAR_NEAR;
    const near = Math.min(b.near, nearCap);
    const nearMerged = b.nearParts.length > 1 ? mergeGeometries(b.nearParts, false)! : b.nearParts[0]!;
    if (b.nearParts.length > 1) for (const g of b.nearParts) g.dispose();
    nearMerged.computeBoundingSphere();
    const nearMesh = new Mesh(nearMerged, material);
    nearMesh.castShadow = true;
    nearMesh.receiveShadow = true;
    nearMesh.visible = false;
    nearMesh.matrixAutoUpdate = false;
    nearMesh.updateMatrix();

    let lodMesh: Mesh | null = null;
    if (b.lodParts.length > 0) {
      const lodMerged = b.lodParts.length > 1 ? mergeGeometries(b.lodParts, false)! : b.lodParts[0]!;
      if (b.lodParts.length > 1) for (const g of b.lodParts) g.dispose();
      lodMerged.computeBoundingSphere();
      lodMesh = new Mesh(lodMerged, material);
      lodMesh.castShadow = false;
      lodMesh.receiveShadow = true;
      lodMesh.visible = false;
      lodMesh.matrixAutoUpdate = false;
      lodMesh.updateMatrix();
    }
    cells.push({ x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, z0: b.z0, z1: b.z1, near, far: b.far, count: b.count, nearMesh, lodMesh });
  }
  return cells;
}

export class PlantsView {
  readonly root = new Group();
  /** Settles once the kit has loaded and its meshes are in `root` (or it failed, which leaves no plants). */
  readonly loaded: Promise<void>;
  #kinds: TiledKindView[] = [];
  #builtCells: MergedBuiltCell[] = [];

  constructor(plants: Plants) {
    this.root.name = 'plants';
    this.root.matrixAutoUpdate = false;
    this.root.updateMatrix();
    this.loaded = this.#load(plants).catch((error: unknown) => console.error(`Plants failed to load: ${String(error)}`));
  }

  async #load(plants: Plants): Promise<void> {
    // The plants' own kit, and any Region's kit a kind comes from.
    const urls = [...new Set([plants.url, ...plants.kinds.map((k) => k.url ?? plants.url)])];
    const [atlas, ...files] = await Promise.all([loadAtlas(plants.atlas), ...urls.map((u) => new GLTFLoader().loadAsync(u))]);
    const scenes = new Map(urls.map((u, i) => [u, files[i]!.scene]));
    for (const s of scenes.values()) s.updateMatrixWorld(true);
    const geometries = new Map<string, BufferGeometry>();
    const materials = {
      solid: plantMaterial('solid', null),
      leaf: plantMaterial('leaf', atlas),
      built: plantMaterial('built', null),
      builtStatic: plantMaterial('built', null, ROCK_LAYER, true),
    };
    // A rock material per photo layer the rocks wear (ticket 78).
    const rocks = new Map<string, Material>();
    const rock = (layer: string) => rocks.get(layer) ?? rocks.set(layer, plantMaterial('rock', null, layer)).get(layer)!;
    const material = (k: PlantKind) => {
      const kind = plantMaterialKind(k);
      if (kind === 'rock') return rock(k.layer ?? ROCK_LAYER);
      return materials[kind];
    };
    const geometryOf = (k: PlantKind, name: string) => {
      const url = k.url ?? plants.url;
      const key = `${url}#${name}`;
      let g = geometries.get(key);
      if (!g) geometries.set(key, (g = assetGeometry(scenes.get(url)!, name, k.built === true)));
      return g;
    };
    const nonEmpty = plants.kinds.filter((k) => k.instances.length > 0);
    const sparseBuilt = nonEmpty.filter((k) => k.built === true && k.instances.length / PLANT_STRIDE <= SINGLE_TILE_LIMIT);
    const instancedKinds = nonEmpty.filter((k) => !(k.built === true && k.instances.length / PLANT_STRIDE <= SINGLE_TILE_LIMIT));

    this.#builtCells = buildMergedBuiltCells(sparseBuilt, geometryOf, materials.builtStatic);
    for (const cell of this.#builtCells) {
      this.root.add(cell.nearMesh);
      if (cell.lodMesh) this.root.add(cell.lodMesh);
    }
    if (this.#builtCells[0]) {
      this.#builtCells[0].nearMesh.visible = true;
      if (this.#builtCells[0].lodMesh) this.#builtCells[0].lodMesh.visible = true;
    }

    this.#kinds = instancedKinds.map((k) => new TiledKindView(k, (name) => geometryOf(k, name), material));
    for (const k of this.#kinds) {
      for (const m of k.meshes) this.root.add(m);
      k.showInitial();
    }
  }

  #zoom = 1;
  #lastZoom = 1;
  #lastPos: readonly [number, number, number] | null = null;
  #lastFwd: readonly [number, number, number] | null = null;

  /**
   * Toggles pre-built spatial tile chunks by visibility around the camera,
   * skipping frustum-outside tiles/quads/blocks beyond shadow reach — zero GPU buffer writes.
   */
  update(position: readonly [number, number, number], camera: Camera | null = null): void {
    if (this.#kinds.length === 0 && this.#builtCells.length === 0) return;
    const [x, y, z] = position;
    let frustum: Frustum | null = null;
    let turned = false;
    if (camera) {
      camera.updateMatrixWorld();
      camera.getWorldDirection(_camFwd);
      if (this.#lastFwd === null) {
        turned = true;
      } else {
        const dotFwd = _camFwd.x * this.#lastFwd[0] + _camFwd.y * this.#lastFwd[1] + _camFwd.z * this.#lastFwd[2];
        turned = dotFwd < 0.996;
      }
      _cullProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _cullFrustum.setFromProjectionMatrix(_cullProj);
      frustum = _cullFrustum;
    }
    if (!turned && this.#lastPos !== null && this.#zoom === this.#lastZoom) {
      const moved = Math.hypot(x - this.#lastPos[0], y - this.#lastPos[1], z - this.#lastPos[2]);
      if (moved < 8) return;
    }
    this.#lastPos = [x, y, z];
    this.#lastZoom = this.#zoom;
    if (camera) this.#lastFwd = [_camFwd.x, _camFwd.y, _camFwd.z];
    for (const k of this.#kinds) k.update(x, y, z, this.#zoom, frustum);
    const zoom = this.#zoom;
    for (const c of this.#builtCells) {
      const far = c.far * zoom;
      const near = c.near * zoom;
      const d2 = boxDist2(c.x0, c.x1, c.y0, c.y1, c.z0, c.z1, x, y, z);
      const out = frustum !== null && d2 > SHADOW_REACH2 && !boxInFrustum(frustum, c.x0, c.x1, c.y0, c.y1, c.z0, c.z1);
      if (d2 > far * far || out) {
        c.nearMesh.visible = false;
        if (c.lodMesh) c.lodMesh.visible = false;
      } else if (d2 <= near * near || !c.lodMesh) {
        c.nearMesh.visible = true;
        const casts = d2 <= SHADOW_REACH2;
        if (c.nearMesh.castShadow !== casts) c.nearMesh.castShadow = casts;
        if (c.lodMesh) c.lodMesh.visible = false;
      } else {
        c.nearMesh.visible = false;
        c.lodMesh.visible = true;
      }
    }
  }

  /** The view's magnification (1 unscoped): the rings reach farther through a scope, from the next `update`. */
  zoom(zoom: number): void {
    // In half-octave steps (1, 1.4, 2, 2.8, 4 ...): a scope's zoom eases in, and every step is a refill.
    const z = zoom <= 1 ? 1 : 2 ** (Math.round(Math.log2(zoom) * 2) / 2);
    this.#zoom = z;
  }

  /**
   * For the warm-up frame: every merged built cell and representative plant
   * shadow caster on show, with culling off, so shaders and GPU buffers warm
   * behind the loading screen. Returns what puts them back.
   */
  showCasters(): () => void {
    const restore = this.#kinds.map((k) => k.showCasters());
    for (const cell of this.#builtCells) {
      for (const [mesh, casts] of [
        [cell.nearMesh, true],
        [cell.lodMesh, false],
      ] as const) {
        if (!mesh) continue;
        const { visible, frustumCulled, castShadow } = mesh;
        mesh.visible = true;
        mesh.frustumCulled = false;
        mesh.castShadow = casts;
        restore.push(() => {
          mesh.visible = visible;
          mesh.frustumCulled = frustumCulled;
          mesh.castShadow = castShadow;
        });
      }
    }
    return () => {
      for (const put of restore) put();
    };
  }

  /**
   * Splits warming EVERY merged built cell and EVERY static plant tile/quad/block
   * across small batches so all GPU buffers and bind groups are created behind
   * the loading screen without stalling any single warm-up frame.
   */
  showWarmupBatches(): (() => () => void)[] {
    const items: { mesh: Mesh; shadow: boolean }[] = [];
    for (const cell of this.#builtCells) {
      items.push({ mesh: cell.nearMesh, shadow: true });
      if (cell.lodMesh) items.push({ mesh: cell.lodMesh, shadow: false });
    }
    for (const k of this.#kinds) k.collectWarmup(items as { mesh: InstancedMesh; shadow: boolean }[]);
    const batches: (() => () => void)[] = [];
    for (let i = 0; i < items.length; i += WARMUP_BATCH_SIZE) {
      const slice = items.slice(i, i + WARMUP_BATCH_SIZE);
      batches.push(() => {
        const restore: (() => void)[] = [];
        for (const { mesh, shadow } of slice) {
          const { visible, frustumCulled, castShadow } = mesh;
          mesh.visible = true;
          mesh.frustumCulled = false;
          mesh.castShadow = shadow;
          restore.push(() => {
            mesh.visible = visible;
            mesh.frustumCulled = frustumCulled;
            mesh.castShadow = castShadow;
          });
        }
        return () => {
          for (const put of restore) put();
        };
      });
    }
    return batches;
  }

  /** How many plants each level draws now, for `?stats`. */
  get drawn(): number {
    let n = 0;
    for (const k of this.#kinds) n += k.drawn;
    for (const c of this.#builtCells) if (c.nearMesh.visible || c.lodMesh?.visible) n += c.count;
    return n;
  }
}
