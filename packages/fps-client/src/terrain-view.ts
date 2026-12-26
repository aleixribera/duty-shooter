import type { TerrainData, Vec3 } from '@duty-shooter/fps-core';
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  PlaneGeometry,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  type Material,
} from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { chunkStep, TERRAIN_CHUNK, terrainChunkCount, terrainChunkMesh, terrainColorBytes, terrainSeaMesh, terrainWaterMesh, type TerrainMesh } from './surfaces';
import { seabedMaterial, terrainMaterial } from './surface-materials';
import { hasDistanceDetail } from './detail';
import { groundLayerIndex } from './ground-layers';

/** The coarsest step: every chunk has it from the start, so nothing is ever a hole. */
const COARSEST = 8;
/** Finer chunks built a frame, nearest first: one costs about a millisecond. */
const BUILDS_PER_FRAME = 1;
/** Far block merges per frame during normal movement so camera motion never spikes past 100 ms. */
const BLOCK_MERGES_PER_FRAME = 1;
/** Metres the viewer moves between fresh looks at which chunks need what. */
const RECHECK = 16;
/** A move this far in a frame is a teleport: everything catches up at once. */
const TELEPORT = 64;
/** Ground wholly deeper than this can't be seen through the sea, and the seabed stands in for it (m). */
const SEABED = -5.5;
/** How far the sea and seabed reach past the ground (m). */
const SEA_REACH = 3000;

/**
 * Chunks a side of a block (ticket 10). Out where every chunk of a block is at
 * `BLOCK_STEP` or coarser (a couple of hundred metres off), the block draws
 * them as one mesh: one call where there were sixteen, the same triangles.
 */
export const TERRAIN_BLOCK = 4;
/** The finest step a block is drawn whole at. */
const BLOCK_STEP = 4;

interface Block {
  readonly chunks: readonly Chunk[];
  readonly mesh: Mesh;
  /** The steps its mesh was built from, or null before it was. */
  built: string | null;
  /** Cached merged geometries by step signature so LOD transitions never dispose/rebuild repeatedly. */
  readonly cache: Map<string, BufferGeometry>;
}

export interface TerrainViewOptions {
  /** Whether far chunks are drawn in blocks (the default); off, every chunk draws on its own. */
  readonly blocks?: boolean;
  /** The ground layer each palette entry wears (names from `GROUND_LAYERS`), or nothing for plain colour. */
  readonly layers?: readonly string[] | null;
}

interface Chunk {
  readonly x: number;
  readonly z: number;
  readonly mesh: Mesh;
  /** The nearest point's corners in world metres. */
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  step: number;
  /** Cached LOD geometries by step so moving back and forth never disposes/recreates GPU buffers. */
  readonly cache: Map<number, BufferGeometry>;
}

function geometry(m: TerrainMesh): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new BufferAttribute(m.normals, 3));
  if (m.waterDepth) g.setAttribute('waterDepth', new BufferAttribute(m.waterDepth, 1));
  g.setIndex(new BufferAttribute(m.index, 1));
  g.computeBoundingSphere();
  return g;
}

/** The ground as chunks of triangles, finer near the viewer, with the sea round it. */
export class TerrainView {
  readonly root = new Group();
  readonly #data: TerrainData;
  readonly #chunks: Chunk[] = [];
  readonly #colors: DataTexture;
  #lookedFrom: Vec3 | null = null;
  /** Chunks waiting for another step, nearest first: [chunk, step]. */
  #queue: (readonly [Chunk, number])[] = [];
  readonly #blocks: Block[] = [];
  /** Whether a chunk changed since the blocks were last arranged. */
  #changed = true;

  constructor(data: TerrainData, colors: readonly number[], water: Material, options: TerrainViewOptions = {}) {
    this.#data = data;
    this.root.matrixAutoUpdate = false;
    this.root.updateMatrix();
    const layers = options.layers ? options.layers.map(groundLayerIndex) : null;
    const t = new DataTexture(terrainColorBytes(data, colors, layers), data.columns, data.rows, RGBAFormat, UnsignedByteType);
    t.colorSpace = SRGBColorSpace;
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    this.#colors = t;
    const width = data.columns * data.cell;
    const depth = data.rows * data.cell;
    const material = terrainMaterial({ texture: t, origin: data.origin, size: [width, depth], layered: layers !== null });
    const { columns, rows } = terrainChunkCount(data);
    const span = TERRAIN_CHUNK * data.cell;
    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < columns; x++) {
        if (this.#drowned(x, z)) continue;
        const initial = geometry(terrainChunkMesh(data, x, z, COARSEST));
        const coarseBlock = geometry(terrainChunkMesh(data, x, z, BLOCK_STEP));
        const mesh = new Mesh(initial, material);
        mesh.name = 'ground';
        // The ground takes the sun's shadow but casts none: the shadow map reaches 45 m, and a low sun would have every hill redrawn into it.
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        const x0 = data.origin[0] + x * span;
        const z0 = data.origin[1] + z * span;
        this.#chunks.push({
          x,
          z,
          mesh,
          step: COARSEST,
          x0,
          x1: Math.min(x0 + span, data.origin[0] + width),
          z0,
          z1: Math.min(z0 + span, data.origin[1] + depth),
          cache: new Map([
            [COARSEST, initial],
            [BLOCK_STEP, coarseBlock],
          ]),
        });
        this.root.add(mesh);
      }
    }
    if (options.blocks ?? hasDistanceDetail()) {
      const groups = new Map<string, Chunk[]>();
      for (const chunk of this.#chunks) {
        const key = `${Math.floor(chunk.x / TERRAIN_BLOCK)},${Math.floor(chunk.z / TERRAIN_BLOCK)}`;
        groups.set(key, [...(groups.get(key) ?? []), chunk]);
      }
      for (const chunks of groups.values()) {
        const steps = chunks.map((c) => c.step).join();
        const merged = mergeGeometries(chunks.map((c) => c.mesh.geometry)) ?? new BufferGeometry();
        merged.computeBoundingSphere();
        const steps4 = chunks.map(() => BLOCK_STEP).join();
        const merged4 = mergeGeometries(chunks.map((c) => c.cache.get(BLOCK_STEP)!)) ?? new BufferGeometry();
        merged4.computeBoundingSphere();
        const mesh = new Mesh(merged, material);
        mesh.name = 'ground';
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.visible = true;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        for (const c of chunks) c.mesh.visible = false;
        this.#blocks.push({
          chunks,
          mesh,
          built: steps,
          cache: new Map([
            [steps, merged],
            [steps4, merged4],
          ]),
        });
        this.root.add(mesh);
      }
    }
    const middleX = data.origin[0] + width / 2;
    const middleZ = data.origin[1] + depth / 2;
    const plane = (y: number, m: Material) => {
      const g = new PlaneGeometry(SEA_REACH * 2 + width, SEA_REACH * 2 + depth).rotateX(-Math.PI / 2);
      const mesh = new Mesh(g, m);
      mesh.position.set(middleX, y, middleZ);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      return mesh;
    };
    const seaMesh = new Mesh(geometry(terrainSeaMesh(data, SEA_REACH)), water);
    seaMesh.matrixAutoUpdate = false;
    seaMesh.updateMatrix();
    this.root.add(plane(SEABED - 0.5, seabedMaterial(0x1b6476)), seaMesh);
    const river = terrainWaterMesh(data);
    if (river.index.length > 0) {
      const riverMesh = new Mesh(geometry(river), water);
      riverMesh.matrixAutoUpdate = false;
      riverMesh.updateMatrix();
      this.root.add(riverMesh);
    }
  }

  /** Whether a whole chunk lies deep under the sea. */
  #drowned(chunkX: number, chunkZ: number): boolean {
    const { columns, rows, heights } = this.#data;
    const stride = columns + 1;
    for (let j = chunkZ * TERRAIN_CHUNK, end = Math.min(rows, j + TERRAIN_CHUNK); j <= end; j++) {
      for (let i = chunkX * TERRAIN_CHUNK, last = Math.min(columns, i + TERRAIN_CHUNK); i <= last; i++) {
        if (heights[j * stride + i]! > SEABED) return false;
      }
    }
    return true;
  }

  /** Each frame: moves chunks toward the detail the viewer's position wants. */
  update(viewer: Vec3): void {
    const from = this.#lookedFrom;
    const moved = from ? Math.hypot(viewer[0] - from[0], viewer[2] - from[2]) : Infinity;
    if (moved >= RECHECK) {
      this.#lookedFrom = viewer.slice() as unknown as Vec3;
      this.#queue = this.#wanted(viewer);
    }
    const immediate = moved >= TELEPORT;
    let built = 0;
    const remaining: (readonly [Chunk, number])[] = [];
    for (const item of this.#queue) {
      const [chunk, step] = item;
      const cached = chunk.cache.get(step);
      if (cached) {
        chunk.mesh.geometry = cached;
        chunk.step = step;
        this.#changed = true;
      } else if (immediate || built < BUILDS_PER_FRAME) {
        const g = geometry(terrainChunkMesh(this.#data, chunk.x, chunk.z, step));
        chunk.cache.set(step, g);
        chunk.mesh.geometry = g;
        chunk.step = step;
        this.#changed = true;
        built++;
      } else {
        remaining.push(item);
      }
    }
    this.#queue = remaining;
    if (this.#changed) this.#arrange(immediate);
  }

  /** Draws each block whole when all its chunks are coarse enough, throttled to at most one uncached merge per frame during normal movement. */
  #arrange(immediate = false): void {
    this.#changed = false;
    let merges = 0;
    for (const block of this.#blocks) {
      const whole = block.chunks.every((c) => c.step >= BLOCK_STEP);
      if (whole) {
        const steps = block.chunks.map((c) => c.step).join();
        if (block.built !== steps) {
          let g = block.cache.get(steps);
          if (!g) {
            if (!immediate && merges >= BLOCK_MERGES_PER_FRAME) {
              block.mesh.visible = false;
              for (const c of block.chunks) c.mesh.visible = true;
              this.#changed = true;
              continue;
            }
            g = mergeGeometries(block.chunks.map((c) => c.mesh.geometry)) ?? new BufferGeometry();
            g.computeBoundingSphere();
            block.cache.set(steps, g);
            merges++;
          }
          block.mesh.geometry = g;
          block.built = steps;
        }
      }
      block.mesh.visible = whole;
      for (const c of block.chunks) c.mesh.visible = !whole;
    }
  }

  /** The chunks not at the step they should be, nearest first. */
  #wanted(viewer: Vec3): (readonly [Chunk, number])[] {
    const found: { chunk: Chunk; step: number; distance: number }[] = [];
    for (const chunk of this.#chunks) {
      const dx = Math.max(chunk.x0 - viewer[0], 0, viewer[0] - chunk.x1);
      const dz = Math.max(chunk.z0 - viewer[2], 0, viewer[2] - chunk.z1);
      const distance = Math.hypot(dx, dz);
      const step = chunkStep(distance, chunk.step);
      if (step !== chunk.step) found.push({ chunk, step, distance });
    }
    found.sort((a, b) => a.distance - b.distance);
    return found.map((f) => [f.chunk, f.step] as const);
  }

  /** For the benchmark and the tests of a page: how many chunks stand at each step. */
  counts(): Readonly<Record<number, number>> {
    const out: Record<number, number> = {};
    for (const c of this.#chunks) out[c.step] = (out[c.step] ?? 0) + 1;
    return out;
  }

  /** Frees what the scene's own traversal doesn't. */
  dispose(): void {
    this.#colors.dispose();
    for (const chunk of this.#chunks) {
      for (const g of chunk.cache.values()) g.dispose();
      chunk.cache.clear();
    }
    for (const block of this.#blocks) {
      for (const g of block.cache.values()) g.dispose();
      block.cache.clear();
    }
  }
}
