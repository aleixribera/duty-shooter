import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, MeshBasicNodeMaterial, StaticDrawUsage } from 'three/webgpu';
import { hasFoliageSss, hasFoliageWindSway, KindView, MIN_SLOTS, plantMaterialKind, TiledKindView } from '../src/plants-view';
import { foliageWindWeight } from '../src/surface-materials';
import { PLANT_STRIDE, type PlantKind } from '../src/surfaces';

/** Plants in a row along x, one every `step` m from the origin. */
function row(count: number, step: number): Float32Array {
  const data = new Float32Array(count * PLANT_STRIDE);
  for (let i = 0; i < count; i++) data.set([i * step, 0, 0, 0, 1, 1, 1, 0x808080, 0], i * PLANT_STRIDE);
  return data;
}

const triangle = () => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  return g;
};

const bushes = (instances: Float32Array): PlantKind => ({ asset: 'bush', lod: 'bush-lod', near: 20, far: 100, thin: false, sway: 0, instances });
const view = (kind: PlantKind) => new KindView(kind, triangle, () => new MeshBasicNodeMaterial());

describe('plants view', () => {
  it('draws the full model near, the cheap one out to far, and nothing past it', () => {
    const k = view(bushes(row(30, 10)));
    k.fill(0, 0, 0);
    // 0..20 m in full (3), 30..100 m cheap (8), the rest out of range.
    expect(k.near.mesh.count).toBe(3);
    expect(k.lod!.mesh.count).toBe(8);
  });

  it('counts height in the distance: from high up, less is near', () => {
    const k = view(bushes(row(30, 10)));
    k.fill(0, 50, 0);
    expect(k.near.mesh.count).toBe(0);
    // Within 100 m of a camera 50 m up: x up to 86 m.
    expect(k.lod!.mesh.count).toBe(9);
  });

  it('reaches as much farther through a scope as it magnifies', () => {
    const k = view(bushes(row(60, 10)));
    k.fill(0, 0, 0, 4);
    expect(k.near.mesh.count).toBe(9);
    // Near out to 80 m (9), cheap out to 400 m (32 more).
    expect(k.lod!.mesh.count).toBe(32);
  });

  it('refills after a few steps, or at once when the zoom changes', () => {
    const k = view(bushes(row(30, 10)));
    k.follow(0, 0, 0, 1);
    expect(k.near.mesh.count).toBe(3);
    k.follow(3, 0, 0, 1);
    expect(k.near.mesh.count).toBe(3);
    k.follow(0, 0, 0, 2);
    expect(k.near.mesh.count).toBe(5);
  });

  it('reports refill urgency: Infinity before first fill or zoom change, 0 inside threshold, >= 1 past it', () => {
    const k = view(bushes(row(30, 10)));
    expect(k.urgency(0, 0, 0, 1)).toBe(Infinity);
    k.follow(0, 0, 0, 1);
    expect(k.urgency(1, 0, 0, 1)).toBe(0);
    expect(k.urgency(0, 0, 0, 2)).toBe(Infinity);
    expect(k.urgency(50, 0, 0, 1)).toBeGreaterThanOrEqual(1);
  });

  it('uploads only the slots in use', () => {
    const k = view(bushes(row(30, 10)));
    k.fill(0, 0, 0);
    expect(k.lod!.mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 8 * 16 }]);
  });
});

describe('plants view: warm-up', () => {
  it('puts every mesh that casts a shadow on show, culling off, for the warm-up frame, and back after', () => {
    const k = view(bushes(row(30, 10)));
    k.fill(1000, 0, 0);
    expect(k.near.mesh.visible).toBe(false);
    const restore = k.showCasters();
    // The full model casts a shadow and gets one plant at least; the cheap one casts none and is left alone.
    expect([k.near.mesh.visible, k.near.mesh.frustumCulled, k.near.mesh.count]).toEqual([true, false, 1]);
    expect(k.lod!.mesh.visible).toBe(false);
    restore();
    expect([k.near.mesh.visible, k.near.mesh.frustumCulled, k.near.mesh.count]).toEqual([false, true, 0]);
  });

  it('leaves a kind that casts no shadow alone', () => {
    const k = view({ ...bushes(row(30, 10)), thin: true });
    k.fill(1000, 0, 0);
    k.showCasters();
    expect(k.near.mesh.visible).toBe(false);
  });
});

describe('plants view: buffers', () => {
  it('keeps even a rare kind past the uniform-buffer size, so its matrices upload only on a refill', () => {
    const k = view(bushes(row(5, 10)));
    expect(k.near.mesh.instanceMatrix.count).toBeGreaterThanOrEqual(MIN_SLOTS);
    expect(MIN_SLOTS * 16 * 4).toBeGreaterThan(65536);
  });
});

describe('plants view: usage', () => {
  it('keeps every per-plant buffer static: three uploads a dynamic one on every draw', () => {
    const k = view(bushes(row(5, 10)));
    for (const level of [k.near, k.lod!]) {
      expect(level.mesh.instanceMatrix.usage).toBe(StaticDrawUsage);
      expect((level.mesh.geometry.getAttribute('plantExtra') as BufferAttribute).usage).toBe(StaticDrawUsage);
      expect((level.mesh.geometry.getAttribute('plantTint') as BufferAttribute).usage).toBe(StaticDrawUsage);
    }
  });
});

describe('plants view: tiled static chunks', () => {
  it('toggles chunk visibility by distance and zoom without touching instanceMatrix versions', () => {
    const k = new TiledKindView(bushes(row(30, 10)), triangle, () => new MeshBasicNodeMaterial());
    const initialVersions = k.meshes.map((m) => m.instanceMatrix.version);
    k.update(0, 0, 0, 1);
    const drawnNear = k.drawn;
    expect(drawnNear).toBeGreaterThan(0);
    // Moving far away hides every chunk without rewriting any GPU buffer.
    k.update(5000, 0, 0, 1);
    expect(k.drawn).toBe(0);
    // Zooming in reaches farther chunks.
    k.update(0, 0, 0, 4);
    expect(k.drawn).toBeGreaterThanOrEqual(drawnNear);
    expect(k.meshes.map((m) => m.instanceMatrix.version)).toEqual(initialVersions);
  });

  it('shows one shadow-casting chunk for warm-up and restores it after', () => {
    const k = new TiledKindView(bushes(row(10, 10)), triangle, () => new MeshBasicNodeMaterial());
    k.update(5000, 0, 0, 1);
    expect(k.drawn).toBe(0);
    const restore = k.showCasters();
    expect(k.drawn).toBeGreaterThan(0);
    restore();
    expect(k.drawn).toBe(0);
  });

  it('skips spatial tiling for sparse kinds (<= 64), freezes static transforms, and skips shadows on small bushes', () => {
    const sparse = new TiledKindView({ ...bushes(row(20, 40)), asset: 'dl-shack', lod: 'dl-shack-lod', built: true }, triangle, () => new MeshBasicNodeMaterial());
    // 1 near + 1 lod mesh instead of per-tile meshes
    expect(sparse.meshes.length).toBe(2);
    expect(sparse.meshes.every((m) => m.matrixAutoUpdate === false)).toBe(true);
    expect(sparse.meshes[0]!.castShadow).toBe(true);

    const smallBush = new TiledKindView({ ...bushes(row(10, 10)), asset: 'bush-leafy', lod: 'bush-leafy-lod' }, triangle, () => new MeshBasicNodeMaterial());
    expect(smallBush.meshes.every((m) => m.castShadow === false)).toBe(true);

    const juniper = new TiledKindView({ ...bushes(row(10, 10)), asset: 'juniper', lod: 'juniper-lod' }, triangle, () => new MeshBasicNodeMaterial());
    expect(juniper.meshes.every((m) => m.castShadow === false)).toBe(true);
  });

  it('restricts shadow casting to within shadowDistance + 8 m and collects every mesh for batched warm-up', () => {
    const rock = new TiledKindView({ asset: 'rock-a', lod: 'rock-a-lod', near: 20, far: 400, thin: false, sway: 0, instances: row(80, 10) }, triangle, () => new MeshBasicNodeMaterial());

    // At 4x zoom, near reaches 80 m, but only tiles within shadowDistance + 8 m (53 m) cast shadows.
    rock.update(0, 0, 0, 4);
    const visibleShadow = rock.meshes.filter((m) => m.visible && m.castShadow);
    const visibleNoShadow = rock.meshes.filter((m) => m.visible && !m.castShadow);
    expect(visibleShadow.length).toBeGreaterThan(0);
    expect(visibleNoShadow.length).toBeGreaterThan(0);

    // collectWarmup includes every mesh for batched GPU warm-up behind the loading screen.
    const warmup: { mesh: unknown; shadow: boolean }[] = [];
    rock.collectWarmup(warmup as never);
    expect(warmup.length).toBe(rock.meshes.length);
  });

  it('skips off-frustum tiles beyond shadow reach while keeping nearby shadow casters', async () => {
    const { Frustum, Matrix4, PerspectiveCamera } = await import('three/webgpu');
    const rock = new TiledKindView({ asset: 'rock-a', lod: 'rock-a-lod', near: 20, far: 400, thin: false, sway: 0, instances: row(40, 10) }, triangle, () => new MeshBasicNodeMaterial());
    // Camera at origin looking toward -X (away from the +X row of rocks).
    const cam = new PerspectiveCamera(60, 16 / 9, 0.1, 1000);
    cam.position.set(0, 2, 0);
    cam.lookAt(-100, 2, 0);
    cam.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    rock.update(0, 2, 0, 1);
    const drawnAll = rock.drawn;
    rock.update(0, 2, 0, 1, frustum);
    const drawnCulled = rock.drawn;
    expect(drawnCulled).toBeLessThan(drawnAll);
    expect(drawnCulled).toBeGreaterThan(0);
  });
});

describe('plants view: foliage SSS gating', () => {
  it('enables backlit SSS only on foliage (tree crowns, bushes, grass, ferns) and never on rocks, trunks, or built structures', () => {
    for (const asset of ['pine-a', 'oak-a', 'bush-leafy', 'juniper', 'fern-a', 'grass-a', 'palm-a']) {
      const kind = plantMaterialKind({ asset });
      expect(kind).toBe('leaf');
      expect(hasFoliageSss(kind)).toBe(true);
    }
    for (const asset of ['rock-a', 'rubble-b']) {
      const kind = plantMaterialKind({ asset });
      expect(kind).toBe('rock');
      expect(hasFoliageSss(kind)).toBe(false);
    }
    for (const asset of ['pine-a-trunk', 'oak-a-trunk']) {
      const kind = plantMaterialKind({ asset });
      expect(kind).toBe('solid');
      expect(hasFoliageSss(kind)).toBe(false);
    }
    const built = plantMaterialKind({ asset: 'dl-shack', built: true });
    expect(built).toBe('built');
    expect(hasFoliageSss(built)).toBe(false);
  });

  it('enables TSL vertex wind sway strictly on foliage cards and keeps trunks, rocks, and buildings 100% rigid', () => {
    for (const asset of ['pine-a', 'oak-a', 'bush-leafy', 'juniper', 'fern-a', 'grass-a', 'palm-a']) {
      expect(hasFoliageWindSway(plantMaterialKind({ asset }))).toBe(true);
    }
    for (const asset of ['pine-a-trunk', 'oak-a-trunk', 'rock-a', 'rubble-b']) {
      expect(hasFoliageWindSway(plantMaterialKind({ asset }))).toBe(false);
    }
    expect(hasFoliageWindSway(plantMaterialKind({ asset: 'dl-shack', built: true }))).toBe(false);
    expect(foliageWindWeight(0)).toBe(0);
    expect(foliageWindWeight(-0.5)).toBe(0);
    expect(foliageWindWeight(0.25)).toBeGreaterThan(0);
    expect(foliageWindWeight(1.5)).toBeGreaterThan(foliageWindWeight(0.5));
  });
});
