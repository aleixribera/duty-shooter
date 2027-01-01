import type { AmbientSource } from './map-sound';
import { isBreakableGlassSolid, type ChargeSite, type Material, type Solid, type TerrainData, type Vec3, type Zone } from '@duty-shooter/fps-core';
import { abs, attribute, clamp, color, dot, float, fract, fwidth, length, max, min, mix, normalView, normalWorld, normalize, positionView, positionWorld, positionWorldDirection, pow, select, smoothstep, uniform, uv } from 'three/tsl';
import { Vector2 } from 'three/webgpu';
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  type Camera,
  type Texture,
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  FrontSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Scene,
  SphereGeometry,
  Shape,
  SRGBColorSpace,
  Vector3,
  type Object3D,
  type WebGPURenderer,
} from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { atlasUv, GRIME_MARKS, grimeQuads, layoutSurfaces, LIGHTING, SCATTER_FINISHES, scatterModels, type BakeFile, type Decoration, type EndingShot, type Finish, type FreightTrain, type GrimeQuad, type Lamp, type Lighting, type Look, type MapModels, type Plants, type Scatter, type Stencil, type SurfaceLayout } from './surfaces';
import { cornerCreases, cornerEdges, creaseEdges, openEdges } from './surfaces/edges';
import { TerrainView } from './terrain-view';
import { SurfaceBlocks, surfaceBlocks } from './surface-blocks';
import { canvasToDataTexture, makeCpuCanvas } from './canvas-texture';
import { hasDistanceDetail } from './detail';
import { PICTURE, keeps, type QualityProfile } from './quality';
import { Train } from './train';
import { depthFirst, isDepthTwin, loadMapModels, shouldUseDepthFirst } from './map-models';
import { cloudySky } from './surface-sky';
import { sunShadowFilter } from './sun-shadow';
import { tilesLoaded } from './surface-tiles';
import { groundLoaded } from './ground-layers';
import { PlantsView } from './plants-view';
import { currentLighting, grassTuftWindNode, grimeMaterial, lightmapNode, lightmapTexture, ProbeField, probeLit, reflectedSky, setShadowReach, showLighting, shownLighting, showSkyField, showsWorld, showWorld, skyFieldMap, type SkyFieldMap, surfaceMaterial, useLighting } from './surface-materials';
import { lastMinuteLighting } from './last-minute';
import { buildSkyField } from './sky-field';
import { SurfaceHits } from './surface-hit';
import { distantTown, dustMotes, farGroundGeometry, mountains, PopulationSign, stencilMesh, type Horizon, type SignPlacement } from './world-details';

/** A sloped surface drawn as a ramp (collision is the map's business). Rises along -Z from z0 to z1. */
export interface RampShape {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  readonly h0: number;
  readonly h1: number;
  readonly material: Material;
}

export interface WorldLabel {
  readonly text: string;
  readonly position: Vec3;
  readonly yaw: number;
  readonly size: number;
  /** Maximum world width (m): scales the label down proportionally so it fits inside its signboard. */
  readonly maxWidth?: number;
}

export interface WorldContent {
  /** Solids to draw (collision-only solids are left out by the map). */
  readonly solids: readonly Solid[];
  /** How the solids look (see SurfaceSpec): named finishes, a look per solid, decoration and the indoor zones. */
  readonly finishes: Readonly<Record<string, Finish>>;
  readonly looks: readonly (Look | null)[];
  readonly decorations: readonly Decoration[];
  /** Modelled things drawn in place of the solids they stand for (see ModelPlacement). */
  readonly models?: MapModels | null;
  /** Vegetation and rocks, drawn instanced (see PlantsView). */
  readonly plants?: Plants | null;
  readonly indoorZones: readonly { readonly min: Vec3; readonly max: Vec3 }[];
  /** The Outposts zones, for the HUD's markers (none on a map without them). */
  readonly zones?: readonly Zone[];
  /** The Charge sites, for the HUD's markers (none on a map without them). */
  readonly sites?: readonly ChargeSite[];
  readonly ramps?: readonly RampShape[];
  readonly labels?: readonly WorldLabel[];
  /** Where the population sign's live face goes, if the map has one. */
  readonly populationSign?: SignPlacement | null;
  /** Lettering painted on its faces (see Stencil). */
  readonly stencils?: readonly Stencil[];
  /** The far ground and mountains round the map, if it has them. */
  readonly horizon?: Horizon | null;
  /** The ground, for a map on terrain (see Terrain), and the sRGB colour of each palette entry. */
  readonly terrain?: TerrainData | null;
  readonly terrainColors?: readonly number[];
  /** The ground layer each palette entry wears (see `GROUND_LAYERS`), for ground that wears photos. */
  readonly terrainLayers?: readonly string[];
  /** The named places the island map letters; a map with them and terrain gets the Battle Royale's Ring and island map. */
  readonly places?: readonly { readonly name: string; readonly x: number; readonly z: number }[];
  /** The end-of-match nuke's ground zero, siren and the camera's shot of it, if the map has one (see Nuke). */
  readonly nuke?: { readonly groundZero: Vec3; readonly siren: Vec3; readonly shot?: EndingShot } | null;
  /** The end-of-match freight train, if the map has one (see Train). */
  readonly train?: FreightTrain | null;
  /** The map's sun and sky (the afternoon if not given). */
  readonly lighting?: Lighting;
  /** Static lamps on the map (used for dusk sodium ground-pool decals beneath streetlamps). */
  readonly lamps?: readonly Lamp[];
  /** The map's ambient sound sources (see Ambience). */
  readonly ambience?: readonly AmbientSource[];
  /** Small visual-only fires emitted by the game's effects. */
  readonly fires?: readonly Vec3[];
  /** The rocks and dry shrubs strewn over its ground (see Scatter). */
  readonly scatter?: Scatter;
}

/**
 * The sun's shadow map is the look's (`quality.ts`): its size
 * (texels), how far it reaches either side of the player (m), and its redraws a
 * second at most, so a fast display doesn't redraw every caster on every frame.
 * 2048 texels over 45 m either side, 60 times a second.
 */

/** Base tint, roughness and metalness per surface: a polished studio blockout palette. */
const LOOK: Readonly<Record<Material, { tint: number; line: number; roughness: number; metalness: number }>> = {
  concrete: { tint: 0xb9bcc0, line: 0x6f7378, roughness: 0.82, metalness: 0 },
  plaster: { tint: 0xd9d6cf, line: 0x9a968e, roughness: 0.9, metalness: 0 },
  metal: { tint: 0x6f7c88, line: 0x3c4650, roughness: 0.45, metalness: 0.65 },
  wood: { tint: 0xc08a52, line: 0x7a5530, roughness: 0.7, metalness: 0 },
  dirt: { tint: 0x8c7a62, line: 0x5e5040, roughness: 0.95, metalness: 0 },
  grass: { tint: 0x6f8a58, line: 0x4c6340, roughness: 0.95, metalness: 0 },
  glass: { tint: 0x9fc4d4, line: 0x6a8c99, roughness: 0.1, metalness: 0.1 },
  brick: { tint: 0xa8624c, line: 0x6e3e30, roughness: 0.88, metalness: 0 },
  asphalt: { tint: 0x55585c, line: 0x35373a, roughness: 0.92, metalness: 0 },
  gravel: { tint: 0x8f887c, line: 0x625c52, roughness: 0.95, metalness: 0 },
  sand: { tint: 0xc9b48a, line: 0x9a8662, roughness: 0.96, metalness: 0 },
  sheetMetal: { tint: 0x9aa4ae, line: 0x5c666e, roughness: 0.5, metalness: 0.55 },
  plastic: { tint: 0xe6e0d4, line: 0xa8a294, roughness: 0.55, metalness: 0 },
};

/**
 * A grid-lined physically based material: 1 m minor and 5 m major lines in
 * world space on whichever plane the surface faces, so every surface reads
 * as a measurement grid.
 */
function gridMaterial(material: Material): MeshStandardNodeMaterial {
  const look = LOOK[material];
  const m = new MeshStandardNodeMaterial({ roughness: look.roughness, metalness: look.metalness });
  const n = abs(normalWorld);
  const p = positionWorld;
  const uv = select(n.y.greaterThan(0.57), p.xz, select(n.x.greaterThan(0.57), p.zy, p.xy));
  const line = (scale: number, width: number) => {
    const q = uv.div(scale);
    const d = abs(fract(q.sub(0.5)).sub(0.5)).div(fwidth(q).mul(width));
    return float(1).sub(min(min(d.x, d.y), float(1)));
  };
  const minor = line(1, 1.0);
  const major = line(5, 1.6);
  // Faint 10 cm subdivisions near the eye only: fade them out with distance via their screen-space size.
  const fine = line(0.1, 0.8).mul(smoothstep(float(0.08), float(0.02), max(fwidth(uv.x), fwidth(uv.y))));
  const base = color(look.tint);
  const ink = color(look.line);
  const lines = max(max(minor.mul(0.55), major.mul(0.9)), fine.mul(0.18));
  m.colorNode = mix(base, ink, lines);
  m.roughnessNode = float(look.roughness).add(lines.mul(0.05));
  return m;
}

function boxGeometry(b: Solid): BufferGeometry {
  const o = b.orientation;
  if (!o) {
    const g = new BoxGeometry(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    g.translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    return g;
  }
  const g = new BoxGeometry(o.half[0] * 2, o.half[1] * 2, o.half[2] * 2);
  const [x, y, z] = o.axes;
  g.applyMatrix4(new Matrix4().makeBasis(new Vector3(...x), new Vector3(...y), new Vector3(...z)));
  g.translate(o.center[0], o.center[1], o.center[2]);
  return g;
}

function rampGeometry(r: RampShape): BufferGeometry {
  // Side profile in (distance along -Z, height), extruded across X.
  const length = Math.abs(r.z1 - r.z0);
  const shape = new Shape();
  shape.moveTo(0, 0);
  shape.lineTo(length, 0);
  shape.lineTo(length, r.h1);
  shape.lineTo(0, r.h0);
  shape.closePath();
  const g = new ExtrudeGeometry(shape, { depth: r.x1 - r.x0, bevelEnabled: false });
  // Shape x -> world -Z, extrusion -> world +X.
  g.rotateY(Math.PI / 2);
  g.translate(r.x0, 0, r.z0);
  return g; // ExtrudeGeometry is already non-indexed
}

/** The picture's margin round each mark (of a cell), so a mipmap's blur doesn't pick up the next. */
const GRIME_INSET = 0.03;

/** A map's weathering marks as one geometry: one draw, however many. */
function grimeGeometry(marks: readonly GrimeQuad[]): BufferGeometry {
  const position = new Float32Array(marks.length * 12);
  const uv = new Float32Array(marks.length * 8);
  const tint = new Float32Array(marks.length * 16);
  const index = new Uint32Array(marks.length * 6);
  marks.forEach((m, k) => {
    const cell = GRIME_MARKS.indexOf(m.mark);
    const left = (cell + GRIME_INSET) / GRIME_MARKS.length;
    const right = (cell + 1 - GRIME_INSET) / GRIME_MARKS.length;
    ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).forEach(([a, b], corner) => {
      const v = k * 4 + corner;
      position.set([0, 1, 2].map((i) => m.origin[i]! + m.u[i]! * a + m.v[i]! * b), v * 3);
      // The picture's top is v = 0: it runs down from the head of a wall.
      uv.set([a ? right : left, b ? GRIME_INSET : 1 - GRIME_INSET], v * 2);
      tint.set(m.tint, v * 4);
    });
    index.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3], k * 6);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  // Nothing lights the marks; the renderer asks every mesh for a normal all the same.
  g.setAttribute('normal', new BufferAttribute(new Float32Array(marks.length * 12), 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setAttribute('grimeTint', new BufferAttribute(tint, 4));
  g.setIndex(new BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * The static surfaces as one geometry per finish: each face a quad with its
 * normal, its own coordinates in metres (uv: along it horizontally and up it,
 * for the finish patterns), its lightmap coordinates (uv1) and how far each
 * corner is from the wall's open edges (faceEdges, for the weathering) and from
 * the creases where another surface meets it (faceCreases, for their shade).
 */
function surfaceGeometries(
  layout: SurfaceLayout,
  solids: readonly Solid[],
  only: readonly number[] | null = null,
  open = openEdges(layout.faces),
  creases = creaseEdges(layout.faces, solids),
  skipFaces: ReadonlySet<number> | null = null,
): Map<string, BufferGeometry> {
  const byFinish = new Map<string, number[]>();
  for (const i of only ?? layout.faces.keys()) {
    const f = layout.faces[i]!;
    if ((f.solid >= 0 && solids[f.solid]!.prop !== null) || skipFaces?.has(i)) continue;
    const list = byFinish.get(f.finish) ?? [];
    list.push(i);
    byFinish.set(f.finish, list);
  }
  const out = new Map<string, BufferGeometry>();
  for (const [finish, faces] of byFinish) {
    const position = new Float32Array(faces.length * 12);
    const normal = new Float32Array(faces.length * 12);
    const uv = new Float32Array(faces.length * 8);
    const uv1 = new Float32Array(faces.length * 8);
    const edges = new Float32Array(faces.length * 16);
    const crease = new Float32Array(faces.length * 16);
    const index = new Uint32Array(faces.length * 6);
    faces.forEach((fi, k) => {
      const f = layout.faces[fi]!;
      const rect = layout.atlas.rects[fi];
      const [nx, ny, nz] = f.normal;
      // Pattern axes: horizontal along the surface, then up it (or along -Z on a floor).
      let h: Vec3 = Math.abs(ny) < 0.99 ? [nz, 0, -nx] : [1, 0, 0];
      const hl = Math.hypot(h[0], h[1], h[2]);
      h = [h[0] / hl, h[1] / hl, h[2] / hl];
      const w: Vec3 = [ny * h[2] - nz * h[1], nz * h[0] - nx * h[2], nx * h[1] - ny * h[0]];
      const corners: [number, number][] = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
      corners.forEach(([a, b], c) => {
        const p: Vec3 = [f.origin[0] + f.u[0] * a + f.v[0] * b, f.origin[1] + f.u[1] * a + f.v[1] * b, f.origin[2] + f.u[2] * a + f.v[2] * b];
        const v = k * 4 + c;
        position.set(p, v * 3);
        normal.set(f.normal, v * 3);
        uv.set([p[0] * h[0] + p[1] * h[1] + p[2] * h[2], p[0] * w[0] + p[1] * w[1] + p[2] * w[2]], v * 2);
        uv1.set(rect ? atlasUv(layout.atlas, rect, a, b) : [0, 0], v * 2);
        edges.set(cornerEdges(f, open[fi]!, a, b), v * 4);
        crease.set(cornerCreases(f, creases, fi, a, b), v * 4);
      });
      index.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3], k * 6);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(position, 3));
    g.setAttribute('normal', new BufferAttribute(normal, 3));
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.setAttribute('uv1', new BufferAttribute(uv1, 2));
    g.setAttribute('faceEdges', new BufferAttribute(edges, 4));
    g.setAttribute('faceCreases', new BufferAttribute(crease, 4));
    g.setIndex(new BufferAttribute(index, 1));
    g.computeBoundingSphere();
    out.set(finish, g);
  }
  return out;
}

/** Whether a static surface geometry lies flush on the ground (road lines, thresholds, hazard strips) and can skip casting shadows. */
export function isGroundFlushGeometry(geometry: BufferGeometry): boolean {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  return bb !== null && bb.max.y <= 0.06 && bb.min.y >= -0.02;
}

/** One contiguous slice of a merged breakable-glass index buffer owned by a single window pane. */
export interface GlassIndexSlice {
  readonly attr: BufferAttribute;
  readonly array: Uint32Array;
  readonly start: number;
  readonly count: number;
  readonly saved: Uint32Array;
}

/** Zeroes a breakable-glass slice in its merged index buffer (degenerate triangles discarded in hardware). */
export function hideGlassSlices(slices: readonly GlassIndexSlice[]): void {
  for (const s of slices) {
    s.array.fill(0, s.start, s.start + s.count);
    s.attr.needsUpdate = true;
  }
}

/** Restores a breakable-glass slice in its merged index buffer. */
export function showGlassSlices(slices: readonly GlassIndexSlice[]): void {
  for (const s of slices) {
    s.array.set(s.saved, s.start);
    s.attr.needsUpdate = true;
  }
}

const _sunZ = new Vector3();
const _sunX = new Vector3();
const _sunY = new Vector3();
const _sunP = new Vector3();
const _sunAt = new Vector3();

/**
 * One static instanced mesh of soft radial ground-pool decals beneath elevated streetlamps & wall lamps,
 * so dusk/dawn lamps visibly bathe the ground below them in warm light without per-lamp point-light cost.
 */
function lampLightPools(lamps: readonly Lamp[]): InstancedMesh | null {
  const elevated = lamps.filter((l) => l.position[1] >= 2.2 && l.range >= 8);
  if (elevated.length === 0) return null;
  const geometry = new PlaneGeometry(2, 2);
  geometry.rotateX(-Math.PI / 2);
  const colors = new Float32Array(elevated.length * 3);
  const poolColorAttr = new InstancedBufferAttribute(colors, 3);
  geometry.setAttribute('poolColor', poolColorAttr);
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const radial = clamp(float(1).sub(length(uv().mul(2).sub(1))), float(0), float(1));
  const falloff = pow(radial, float(2.15));
  material.colorNode = attribute<'vec3'>('poolColor', 'vec3').mul(falloff);
  material.opacityNode = falloff;
  const mesh = new InstancedMesh(geometry, material, elevated.length);
  mesh.name = 'lamp-light-pools';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 1;
  const m = new Matrix4();
  const pos = new Vector3();
  const q = new Quaternion();
  const sc = new Vector3();
  for (let i = 0; i < elevated.length; i++) {
    const l = elevated[i]!;
    const radius = Math.min(9.5, Math.max(3.6, l.range * 0.42));
    const gain = Math.min(0.46, Math.max(0.14, (l.intensity / 34) * 0.36));
    pos.set(l.position[0], 0.025, l.position[2]);
    sc.set(radius, 1, radius);
    mesh.setMatrixAt(i, m.compose(pos, q, sc));
    colors[i * 3] = l.color[0] * gain;
    colors[i * 3 + 1] = l.color[1] * gain;
    colors[i * 3 + 2] = l.color[2] * gain;
  }
  mesh.instanceMatrix.needsUpdate = true;
  poolColorAttr.needsUpdate = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.computeBoundingSphere();
  return mesh;
}

/**
 * Soft additive luminaire halos and faint downward volumetric light-cones under elevated lamps
 * so warm floor pools visibly connect to their glowing fixtures (2 static instanced draw calls total).
 */
function lampLightBeams(lamps: readonly Lamp[]): InstancedMesh[] {
  const elevated = lamps.filter((l) => l.position[1] >= 2.2 && l.range >= 8);
  if (elevated.length === 0) return [];
  const out: InstancedMesh[] = [];
  const m = new Matrix4();
  const pos = new Vector3();
  const q = new Quaternion();
  const sc = new Vector3();

  // 1. Soft spherical luminaire halo directly around the glowing lamp glass (view-dot radial falloff = no hard edges).
  const haloGeom = new SphereGeometry(1, 10, 8);
  const haloColors = new Float32Array(elevated.length * 3);
  const haloColorAttr = new InstancedBufferAttribute(haloColors, 3);
  haloGeom.setAttribute('haloColor', haloColorAttr);
  const haloMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  const viewDir = normalize(positionView).negate();
  const core = pow(clamp(dot(normalView, viewDir), float(0), float(1)), float(2.6));
  haloMat.colorNode = attribute<'vec3'>('haloColor', 'vec3').mul(core);
  haloMat.opacityNode = core;
  const haloMesh = new InstancedMesh(haloGeom, haloMat, elevated.length);
  haloMesh.name = 'lamp-halos';
  haloMesh.castShadow = false;
  haloMesh.receiveShadow = false;
  haloMesh.renderOrder = 2;

  // 2. Soft open-ended volumetric light cone descending from the luminaire toward the ground pool.
  const coneGeom = new CylinderGeometry(0.16, 1.0, 1.0, 14, 1, true);
  // Shift top of cone to y = 0, descending to y = -1.
  coneGeom.translate(0, -0.5, 0);
  const coneColors = new Float32Array(elevated.length * 3);
  const coneColorAttr = new InstancedBufferAttribute(coneColors, 3);
  coneGeom.setAttribute('coneColor', coneColorAttr);
  const coneMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide });
  const v = uv().y;
  const verticalFade = pow(v, float(1.75)).mul(smoothstep(float(1.0), float(0.84), v));
  const edgeFade = pow(abs(dot(normalView, viewDir)), float(1.55));
  const beamAlpha = verticalFade.mul(edgeFade);
  coneMat.colorNode = attribute<'vec3'>('coneColor', 'vec3').mul(beamAlpha);
  coneMat.opacityNode = beamAlpha;
  const coneMesh = new InstancedMesh(coneGeom, coneMat, elevated.length);
  coneMesh.name = 'lamp-cones';
  coneMesh.castShadow = false;
  coneMesh.receiveShadow = false;
  coneMesh.renderOrder = 2;

  for (let i = 0; i < elevated.length; i++) {
    const l = elevated[i]!;
    const headY = l.position[1] + 0.24;
    const strength = Math.min(1, Math.max(0.35, l.intensity / 34));
    const haloR = 0.55 + strength * 0.45;
    pos.set(l.position[0], headY, l.position[2]);
    sc.set(haloR, haloR, haloR);
    haloMesh.setMatrixAt(i, m.compose(pos, q, sc));
    const hGain = 0.62 * strength;
    haloColors[i * 3] = l.color[0] * hGain;
    haloColors[i * 3 + 1] = l.color[1] * hGain;
    haloColors[i * 3 + 2] = l.color[2] * hGain;

    const coneH = Math.min(headY - 0.05, 5.8);
    const coneR = Math.min(3.6, coneH * 0.44);
    pos.set(l.position[0], headY - 0.04, l.position[2]);
    sc.set(coneR, coneH, coneR);
    coneMesh.setMatrixAt(i, m.compose(pos, q, sc));
    const cGain = 0.14 * strength;
    coneColors[i * 3] = l.color[0] * cGain;
    coneColors[i * 3 + 1] = l.color[1] * cGain;
    coneColors[i * 3 + 2] = l.color[2] * cGain;
  }

  for (const [mesh, attr] of [[haloMesh, haloColorAttr], [coneMesh, coneColorAttr]] as const) {
    mesh.instanceMatrix.needsUpdate = true;
    attr.needsUpdate = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.computeBoundingSphere();
    out.push(mesh);
  }
  return out;
}

/**
 * Low-cost static instanced grass-tuft clusters hugging fence posts and concrete house plinths
 * on arena maps with grass lawns (1 draw call, ~1k tris, zero extra network assets).
 */
function lawnEdgeTufts(layout: SurfaceLayout, solids: readonly Solid[]): InstancedMesh | null {
  const lawnFaces = layout.faces.filter((f) => f.normal[1] > 0.99 && layout.finishes[f.finish]?.family === 'grass');
  if (lawnFaces.length === 0) return null;
  const lawnRects = lawnFaces.map((f) => {
    const x0 = Math.min(f.origin[0], f.origin[0] + f.u[0] + f.v[0]);
    const x1 = Math.max(f.origin[0], f.origin[0] + f.u[0] + f.v[0]);
    const z0 = Math.min(f.origin[2], f.origin[2] + f.u[2] + f.v[2]);
    const z1 = Math.max(f.origin[2], f.origin[2] + f.u[2] + f.v[2]);
    return { x0, x1, z0, z1, y: f.origin[1] };
  });
  const onLawn = (x: number, z: number): number | null => {
    for (const r of lawnRects) {
      if (x >= r.x0 + 0.1 && x <= r.x1 - 0.1 && z >= r.z0 + 0.1 && z <= r.z1 - 0.1) return r.y;
    }
    return null;
  };
  const blocked = (x: number, z: number, y: number): boolean =>
    solids.some((s) => s.max[1] > y + 0.04 && x > s.min[0] - 0.16 && x < s.max[0] + 0.16 && z > s.min[2] - 0.16 && z < s.max[2] + 0.16);

  // Collect exterior vertical wall/fence faces touching ground level.
  const wallFeet = layout.faces.filter((f) => {
    if (Math.abs(f.normal[1]) > 0.15 || f.decoration >= 0) return false;
    const ys = [f.origin[1], f.origin[1] + f.u[1], f.origin[1] + f.v[1], f.origin[1] + f.u[1] + f.v[1]];
    return Math.min(...ys) <= 0.15 && Math.max(...ys) >= 0.7;
  });
  if (wallFeet.length === 0) return null;

  let seed = 4159;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const placements: { x: number; y: number; z: number; yaw: number; sx: number; sy: number; shade: number }[] = [];
  for (const f of wallFeet) {
    const along = Math.abs(f.u[1]) < Math.abs(f.v[1]) ? f.u : f.v;
    const len = Math.hypot(along[0], along[2]);
    if (len < 0.6) continue;
    const step = 1.65;
    for (let d = 0.4 + rnd() * 0.6; d < len - 0.3 && placements.length < 220; d += step + rnd() * 1.1) {
      const k = d / len;
      const off = 0.2 + rnd() * 0.22;
      const px = f.origin[0] + along[0] * k + f.normal[0] * off;
      const pz = f.origin[2] + along[2] * k + f.normal[2] * off;
      const py = onLawn(px, pz);
      if (py === null || blocked(px, pz, py)) continue;
      placements.push({ x: px, y: py, z: pz, yaw: rnd() * Math.PI * 2, sx: 0.75 + rnd() * 0.55, sy: 0.65 + rnd() * 0.55, shade: 0.76 + rnd() * 0.34 });
    }
  }
  if (placements.length === 0) return null;

  // Crossed 3-blade tuft cluster (6 triangles per tuft).
  const posArr: number[] = [];
  const normArr: number[] = [];
  const idxArr: number[] = [];
  for (let b = 0; b < 3; b++) {
    const a = (b / 3) * Math.PI + 0.25;
    const c = Math.cos(a) * 0.16;
    const s = Math.sin(a) * 0.16;
    const tipX = Math.cos(a + 0.4) * 0.04;
    const tipZ = Math.sin(a + 0.4) * 0.04;
    const h = 0.22 + (b % 2) * 0.06;
    const v0 = posArr.length / 3;
    posArr.push(-c, 0, -s, c, 0, s, tipX, h, tipZ);
    normArr.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    idxArr.push(v0, v0 + 1, v0 + 2);
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new BufferAttribute(new Float32Array(posArr), 3));
  geom.setAttribute('normal', new BufferAttribute(new Float32Array(normArr), 3));
  geom.setIndex(idxArr);
  const colors = new Float32Array(placements.length * 3);
  const tintAttr = new InstancedBufferAttribute(colors, 3);
  geom.setAttribute('tuftTint', tintAttr);
  const mat = new MeshStandardNodeMaterial({ roughness: 0.94, metalness: 0, side: DoubleSide });
  mat.colorNode = attribute<'vec3'>('tuftTint', 'vec3');
  mat.positionNode = grassTuftWindNode();
  const mesh = new InstancedMesh(geom, mat, placements.length);
  mesh.name = 'lawn-edge-tufts';
  mesh.castShadow = false;
  mesh.receiveShadow = true;

  const baseCol = new Color(0x697044);
  const dryCol = new Color(0x93865c);
  const tmpCol = new Color();
  const m = new Matrix4();
  const p = new Vector3();
  const q = new Quaternion();
  const sc = new Vector3();
  const upAxis = new Vector3(0, 1, 0);
  for (let i = 0; i < placements.length; i++) {
    const t = placements[i]!;
    p.set(t.x, t.y - 0.01, t.z);
    q.setFromAxisAngle(upAxis, t.yaw);
    sc.set(t.sx, t.sy, t.sx);
    mesh.setMatrixAt(i, m.compose(p, q, sc));
    tmpCol.copy(baseCol).lerp(dryCol, (i % 5) / 6).multiplyScalar(t.shade);
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }
  mesh.instanceMatrix.needsUpdate = true;
  tintAttr.needsUpdate = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.computeBoundingSphere();
  return mesh;
}

function labelMesh(label: WorldLabel): Mesh {
  const { canvas, ctx } = makeCpuCanvas(64, 128);
  const font = 96;
  if (ctx) {
    ctx.font = `700 ${font}px system-ui, sans-serif`;
    canvas.width = Math.ceil(ctx.measureText(label.text).width + 48);
    ctx.font = `700 ${font}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(20, 22, 26, 0.92)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f2c14e';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.text, 24, canvas.height / 2 + 4);
  }
  const texture = canvasToDataTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  let height = label.size;
  let width = (height * canvas.width) / canvas.height;
  if (label.maxWidth !== undefined && width > label.maxWidth) {
    const scale = label.maxWidth / width;
    width *= scale;
    height *= scale;
  }
  const mesh = new Mesh(new PlaneGeometry(width, height), new MeshBasicNodeMaterial({ map: texture, side: FrontSide }));
  mesh.position.set(label.position[0], label.position[1], label.position[2]);
  mesh.rotation.y = label.yaw;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

/**
 * The static world: lightmapped surfaces merged per finish, ramps, signs,
 * the sky, and the sun. Static surfaces take their light from the bake;
 * moving objects take theirs from its probe grid and the realtime sun, whose
 * shadows only they cast.
 */
const reflectionMaps = new WeakMap<WebGPURenderer, WeakMap<Lighting, Texture>>();
/** The sky as a room to reflect: one sphere, drawn with whatever light is current. */
let skyRoom: Scene | null = null;

/** Returns an already-built reflection map for `(renderer, lighting)`, or `null` before it has been generated. */
function cachedReflections(renderer: WebGPURenderer, lighting: Lighting = LIGHTING): Texture | null {
  return reflectionMaps.get(renderer)?.get(lighting) ?? null;
}

/**
 * What shiny things reflect under `lighting`: that map's own sky, sun and
 * ground, blurred for rough metal. Made once for each light. The first is
 * slow enough (its shaders) that a page starting up makes one on its own.
 */
export function reflections(renderer: WebGPURenderer, lighting: Lighting = LIGHTING): Texture {
  let maps = reflectionMaps.get(renderer);
  if (!maps) reflectionMaps.set(renderer, (maps = new WeakMap()));
  let map = maps.get(lighting);
  if (!map) {
    if (!skyRoom) {
      const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
      material.colorNode = reflectedSky(positionWorldDirection as never) as never;
      skyRoom = new Scene();
      skyRoom.add(new Mesh(new SphereGeometry(50, 32, 16), material));
    }
    const before = currentLighting();
    useLighting(lighting);
    map = new PMREMGenerator(renderer).fromScene(skyRoom, 0.03).texture;
    useLighting(before);
    maps.set(lighting, map);
  }
  return map;
}

export class WorldView {
  readonly scene = new Scene();
  readonly #sun: DirectionalLight;
  /** The map's own light, which the last minute turns (`setLastMinute`). */
  readonly #lighting: Lighting;
  /** The map's sky field, for a map on terrain until a bake with probes replaces it. */
  #skyField: SkyFieldMap | null;
  /** The last minute's turn of the map's light, as last shown (`setLastMinute`). */
  #lastMinute: Lighting | null = null;
  /** How far the last minute had turned it then (0..1). */
  #lastSky = 0;
  /** Where the realtime shadow map reaches: its centre (x, z) and the radius it fully covers (m). */
  readonly #shadowCentre = uniform(new Vector2(0, 0));
  // The map covers the ground all round that far (its square reaches farther on the ground than across).
  readonly #shadowRadius = uniform(PICTURE.shadowDistance * 0.9);
  /** The shadow map as the look has it: its reach either side of the player (m), one texel (m), and the seconds between redraws. */
  #shadowTexel = (2 * PICTURE.shadowDistance) / PICTURE.shadowMapSize;
  #shadowRefresh = 1 / PICTURE.shadowRate;
  /** The baked light probes, for lighting moving objects. */
  readonly probes = new ProbeField();
  readonly #root = new Group();
  /** The end-of-match freight train, for a map that has one. */
  readonly train: Train | null = null;
  /** The ground, for a map on terrain. */
  readonly terrain: TerrainView | null = null;
  /** A map on terrain's surfaces, near and far by block. */
  readonly #surfaceBlocks: SurfaceBlocks | null = null;
  readonly #plants: PlantsView | null = null;
  /** Props (mannequin heads), drawn on their own so a shot can knock one off. */
  readonly #props = new Map<string, Mesh>();
  readonly #glassSlices = new Map<string, GlassIndexSlice[]>();
  readonly #brokenGlass = new Set<string>();
  /** Standard materials already switched to probe lighting. */
  readonly #lit = new WeakSet<object>();
  readonly #sign: PopulationSign | null = null;
  /** The stencils' textures, which their materials hold in a node rather than as a map. */
  readonly #stencilMaps: DataTexture[] = [];
  /** Settles once the map's models are in the scene, or have failed to load. */
  readonly modelsIn: Promise<void> = Promise.resolve();
  /** Which face a shot struck, for what its impact looks and sounds like. */
  readonly hits: SurfaceHits;

  readonly #renderer: WebGPURenderer;
  #disposed = false;

  constructor(renderer: WebGPURenderer, content: WorldContent, bake: Promise<BakeFile | null> = Promise.resolve(null)) {
    this.#renderer = renderer;
    const scene = this.scene;
    this.#lighting = content.lighting ?? LIGHTING;
    // A map on terrain bakes only its surfaces: its sky field lights the rest (far shadows, and how much sky each place sees).
    this.#skyField = content.terrain ? skyFieldMap(buildSkyField(content.terrain, content.solids, this.#lighting.sunDirection)) : null;
    this.show();
    scene.backgroundNode = cloudySky(positionWorldDirection as never);
    // Reflections only (metals, the viewmodel): the probes carry the ambient light.
    // Reuse an already-built map synchronously; otherwise defer PMREMGenerator.fromScene off the first frame via ensureReflections().
    const env = cachedReflections(renderer, this.#lighting);
    if (env) scene.environment = env;
    scene.environmentIntensity = 0.3;

    this.#sun = this.#makeSun();
    this.follow([0, 0, 0]);

    const layout = layoutSurfaces(content.solids, { finishes: content.finishes, looks: content.looks, decorations: content.decorations, indoor: content.indoorZones, modelled: [...(content.models?.placements.flatMap((p) => p.solids) ?? []), ...(content.plants?.modelled ?? [])] });
    this.hits = new SurfaceHits(layout.faces, layout.finishes);
    const size = uniform(new Vector2(1, 1));
    const baked = { lightmap: lightmapNode(), size: size as never, ready: uniform(0), shadowCentre: this.#shadowCentre as never, shadowRadius: this.#shadowRadius as never };
    const materials = new Map<string, ReturnType<typeof surfaceMaterial>>();
    const materialOf = (key: string) => {
      let m = materials.get(key);
      if (!m) materials.set(key, (m = surfaceMaterial(layout.finishes[key]!, baked, { creases: true })));
      return m;
    };
    const meshes = (geometries: Map<string, BufferGeometry>, castShadow: boolean, allowDepthFirst = true) =>
      [...geometries].map(([key, geometry]) => {
        const mesh = new Mesh(geometry, materialOf(key));
        // Everything near casts into the realtime shadow map: near the player it lights static surfaces more crisply than the bake, and it keeps the sun off soldiers indoors.
        // Ground-flush markings (road lines, sand drifts, thresholds, hazard strips) sit at y ≈ 0 and never cast visible shadows.
        mesh.castShadow = castShadow && !isGroundFlushGeometry(geometry);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        // One mesh per finish across the map draws in no useful order: its depth goes down first, so walls light only what shows.
        // Glass is see-through, a lamp's glow costs nothing to draw twice, and tiny trim finishes cost more in draw calls than they save in overdraw.
        const family = layout.finishes[key]!.family;
        if (allowDepthFirst && family !== 'glass' && family !== 'lamp' && shouldUseDepthFirst(geometry)) mesh.add(depthFirst(mesh));
        return mesh;
      });
    this.#root.matrixAutoUpdate = false;
    this.#root.updateMatrix();
    const glassIds = new Map<number, string>();
    let nextGlass = 0;
    for (let i = 0; i < content.solids.length; i++) {
      if (isBreakableGlassSolid(content.solids[i]!)) glassIds.set(i, `glass-${nextGlass++}`);
    }
    const facesByGlass = new Map<string, number[]>();
    const glassFaceSet = new Set<number>();
    if (glassIds.size > 0) {
      for (let fi = 0; fi < layout.faces.length; fi++) {
        const f = layout.faces[fi]!;
        const solidIdx = f.solid >= 0 ? f.solid : f.decoration >= 0 ? (content.decorations[f.decoration]?.solid ?? -1) : -1;
        const gid = glassIds.get(solidIdx);
        if (!gid) continue;
        glassFaceSet.add(fi);
        const list = facesByGlass.get(gid) ?? [];
        list.push(fi);
        facesByGlass.set(gid, list);
      }
    }
    const open = openEdges(layout.faces);
    const creases = content.terrain && hasDistanceDetail() ? new Float32Array(layout.faces.length * 4).fill(-1) : creaseEdges(layout.faces, content.solids);
    if (content.terrain && hasDistanceDetail()) {
      // A map on terrain is too wide to draw whole: its surfaces go in blocks, the far ones with their big solids alone.
      this.#surfaceBlocks = new SurfaceBlocks(
        surfaceBlocks(layout, content.solids).map((b) => ({
          ...b,
          near: meshes(surfaceGeometries(layout, content.solids, b.near, open, creases, glassFaceSet), true),
          far: meshes(surfaceGeometries(layout, content.solids, b.far, open, creases, glassFaceSet), false),
        })),
      );
      this.#root.add(this.#surfaceBlocks.root);
    } else this.#root.add(...meshes(surfaceGeometries(layout, content.solids, null, open, creases, glassFaceSet), true));
    // Batch all breakable glass panes (and their inner sash bars) into one merged mesh per finish across the map
    // (2–3 draw calls total instead of 60–120 per-window meshes + depth twins). Breaking a pane zeroes its index slice
    // in place, which hides it cleanly on both WebGPU and WebGL2 with zero extra shaders or draw calls.
    if (facesByGlass.size > 0) {
      const orderedGlassFaces: number[] = [];
      const faceRangesByGid = new Map<string, Map<string, { start: number; count: number }>>();
      const finishCounts = new Map<string, number>();
      for (const [gid, faceIndices] of facesByGlass) {
        const perFinish = new Map<string, number[]>();
        for (const fi of faceIndices) {
          const fin = layout.faces[fi]!.finish;
          const list = perFinish.get(fin) ?? [];
          list.push(fi);
          perFinish.set(fin, list);
        }
        const ranges = new Map<string, { start: number; count: number }>();
        for (const [fin, list] of perFinish) {
          const prevFaces = finishCounts.get(fin) ?? 0;
          ranges.set(fin, { start: prevFaces * 6, count: list.length * 6 });
          finishCounts.set(fin, prevFaces + list.length);
          for (const fi of list) orderedGlassFaces.push(fi);
        }
        faceRangesByGid.set(gid, ranges);
      }
      const glassGeos = surfaceGeometries(layout, content.solids, orderedGlassFaces, open, creases, null);
      for (const [gid, ranges] of faceRangesByGid) {
        const slices: GlassIndexSlice[] = [];
        for (const [fin, range] of ranges) {
          const geo = glassGeos.get(fin);
          const idxAttr = geo?.getIndex();
          if (!geo || !(idxAttr instanceof BufferAttribute) || !(idxAttr.array instanceof Uint32Array)) continue;
          const saved = idxAttr.array.slice(range.start, range.start + range.count);
          slices.push({ attr: idxAttr, array: idxAttr.array, start: range.start, count: range.count, saved });
        }
        if (slices.length > 0) this.#glassSlices.set(gid, slices);
      }
      this.#root.add(...meshes(glassGeos, false, false));
    }
    if (content.horizon) {
      const finish = layout.finishes[content.horizon.ground];
      if (!finish) throw new Error(`Unknown horizon finish "${content.horizon.ground}"`);
      const ground = new Mesh(farGroundGeometry(layout, content.horizon), surfaceMaterial(finish, baked));
      ground.castShadow = false;
      ground.receiveShadow = true;
      const { x0, x1, z0, z1 } = content.horizon.inner;
      const range = mountains((x0 + x1) / 2, (z0 + z1) / 2, finish.color);
      const freeze = (o: Object3D) => {
        o.traverse((n) => {
          n.matrixAutoUpdate = false;
          n.updateMatrix();
        });
      };
      freeze(ground);
      freeze(range);
      this.#root.add(ground, range);
      if (content.horizon.town) {
        const town = distantTown(content.horizon.town);
        freeze(town);
        this.#root.add(town);
      }
    }
    if (content.terrain) {
      this.terrain = new TerrainView(content.terrain, content.terrainColors ?? [0x808080], surfaceMaterial({ family: 'glass', color: 0x2a5d6e, accent: 0x2a5d6e }, baked), { layers: content.terrainLayers ?? null });
      this.#root.add(this.terrain.root);
    }
    if (content.models) {
      // Compact arenas split props into 48 m cells so frustum culling skips off-screen props; wide terrain maps keep 160 m cells.
      this.modelsIn = loadMapModels(content.models, layout.finishes, content.terrain ? 160 : 48).then(
        (group) => {
          this.#lightObject(group);
          this.#root.add(group);
        },
        (error: unknown) => console.error(`Map models failed to load: ${String(error)}`),
      );
    }
    if (content.plants) {
      const plants = new PlantsView(content.plants);
      this.#plants = plants;
      const plantsIn = plants.loaded.then(() => {
        this.#lightObject(plants.root);
        this.#root.add(plants.root);
      });
      this.modelsIn = Promise.all([this.modelsIn, plantsIn]).then(() => undefined);
    }
    if (content.scatter) {
      const marks = grimeQuads(layout.faces, content.solids, layout.finishes, content.scatter);
      if (marks.length > 0) {
        const grime = new Mesh(grimeGeometry(marks), grimeMaterial());
        grime.matrixAutoUpdate = false;
        grime.updateMatrix();
        this.#root.add(grime);
      }
      const strewn = scatterModels(layout.faces, content.solids, content.scatter);
      // Strewn rocks and shrubs are for the eye alone: the picture's density says how many are laid out.
      const models = { ...strewn, placements: strewn.placements.filter((_, i) => keeps(i, PICTURE.scatterDensity)) };
      const scatterIn = loadMapModels(models, SCATTER_FINISHES).then(
        (group) => {
          this.#lightObject(group);
          this.#root.add(group);
        },
        (error: unknown) => console.error(`Scatter failed to load: ${String(error)}`),
      );
      this.modelsIn = Promise.all([this.modelsIn, scatterIn]).then(() => undefined);
    }
    if (content.train) {
      this.train = new Train(this.#root, content.train, layout.finishes);
      this.modelsIn = Promise.all([this.modelsIn, this.train.modelsIn]).then(() => undefined);
    }
    this.modelsIn = Promise.all([this.modelsIn, tilesLoaded(), content.terrainLayers ? groundLoaded() : null]).then(() => undefined);
    void bake.then((file) => {
      if (!file) return;
      if (file.key !== layout.key) {
        console.warn(`Baked lighting is for another layout (${file.key}, not ${layout.key}); drawing without it.`);
        return;
      }
      (baked.lightmap as unknown as { value: unknown }).value = lightmapTexture(file);
      size.value.set(file.width, file.height);
      baked.ready.value = 1;
      // A map on terrain bakes its surfaces alone: the sky field goes on lighting its ground, plants and whatever moves.
      if (file.probes.dims[0] === 0) return;
      this.probes.load(file);
      this.#dropSkyField();
    });

    for (const [i, b] of content.solids.entries()) {
      if (b.prop === null) continue;
      // Centred on its own origin, so a knocked-off copy tumbles about its middle.
      const centre: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
      const finish = layout.finishes[content.looks[i]?.side ?? ''];
      let mesh: Mesh;
      if (finish && finish.family !== 'grid') {
        // A mannequin head in its finish: an egg filling the prop's box.
        const geometry = new SphereGeometry(0.5, 20, 14);
        geometry.scale(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
        mesh = new Mesh(geometry, new MeshStandardNodeMaterial({ color: new Color(finish.color), roughness: 0.45 }));
      } else {
        const geometry = boxGeometry(b);
        geometry.translate(-centre[0], -centre[1], -centre[2]);
        mesh = new Mesh(geometry, gridMaterial(b.material));
      }
      mesh.position.set(...centre);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.#props.set(b.prop, mesh);
      this.#root.add(mesh);
    }
    const ramps = new Map<Material, BufferGeometry[]>();
    for (const r of content.ramps ?? []) ramps.set(r.material, [...(ramps.get(r.material) ?? []), rampGeometry(r)]);
    for (const [material, geometries] of ramps) {
      const merged = mergeGeometries(geometries, false);
      if (!merged) continue;
      for (const g of geometries) g.dispose();
      const mesh = new Mesh(merged, gridMaterial(material));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.#root.add(mesh);
    }
    for (const label of content.labels ?? []) this.#root.add(labelMesh(label));
    if (content.populationSign) {
      this.#sign = new PopulationSign(content.populationSign);
      this.#sign.mesh.matrixAutoUpdate = false;
      this.#sign.mesh.updateMatrix();
      this.#root.add(this.#sign.mesh);
    }
    for (const stencil of content.stencils ?? []) {
      const { mesh, map } = stencilMesh(stencil);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.#stencilMaps.push(map);
      this.#root.add(mesh);
    }
    if (content.lamps && content.lamps.length > 0) {
      const pools = lampLightPools(content.lamps);
      if (pools) this.#root.add(pools);
      for (const beam of lampLightBeams(content.lamps)) this.#root.add(beam);
    }
    if (!content.terrain) {
      const tufts = lawnEdgeTufts(layout, content.solids);
      if (tufts) this.#root.add(tufts);
    }
    const dust = dustMotes(content.indoorZones, this.probes);
    if (dust) this.#root.add(dust);
    scene.add(this.#root);
    this.#lightObject(this.#root);
    this.lightMoving();
  }

  /** The scene's one directional light. Three's lights divide by pi where the bake's light does not. */
  #makeSun(): DirectionalLight {
    const l = currentLighting();
    const sun = new DirectionalLight(new Color(...l.sunColor), l.sunIntensity * Math.PI);
    sun.castShadow = true;
    const shadow = sun.shadow;
    shadow.bias = -0.0005;
    // Three's types leave out a shadow's own filter.
    (shadow as unknown as { filterNode: unknown }).filterNode = sunShadowFilter;
    const cam = shadow.camera;
    cam.near = 1;
    cam.far = 220;
    shadow.autoUpdate = false;
    this.scene.add(sun, sun.target);
    this.#shadowQuality(sun, PICTURE);
    return sun;
  }

  /** Sizes the sun's shadow map as the look has it. */
  #shadowQuality(sun: DirectionalLight, quality: QualityProfile): void {
    const shadow = sun.shadow;
    const extent = quality.shadowDistance;
    this.#shadowTexel = (2 * extent) / quality.shadowMapSize;
    this.#shadowRefresh = 1 / quality.shadowRate;
    this.#shadowRadius.value = extent * 0.9;
    // The node that draws the map resizes it to this on its next redraw.
    shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    // About a texel and a half: walls and roofs cast too, so surfaces facing the sun must not shadow themselves.
    shadow.normalBias = this.#shadowTexel * 1.37;
    const cam = shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.updateProjectionMatrix();
    shadow.needsUpdate = true;
    this.#shadowAt = -Infinity;
  }

  /** Shows the lobby's head count and this match's kills on the population sign, if the map has one. */
  setPopulation(population: number, kills: number): void {
    this.#sign?.show(population, kills);
  }

  /**
   * Turns the map's sky, sun and cloud `sky` of the way (0..1) to the last
   * minute's end (`lastMinuteLighting`, ticket 100): the world's materials
   * through their uniforms, the soldiers and props through the sun light.
   * Returns the light now shown when it changed, else null.
   */
  setLastMinute(sky: number): Lighting | null {
    // The uniforms are shared: a light another view put up since is put back too.
    this.show();
    if (sky === this.#lastSky && this.#lastMinute !== null && shownLighting() === this.#lastMinute) return null;
    const l = lastMinuteLighting(this.#lighting, sky);
    this.#lastSky = sky;
    this.#lastMinute = l;
    showLighting(l);
    this.#sun.color.setRGB(...l.sunColor);
    this.#sun.intensity = l.sunIntensity * Math.PI;
    return l;
  }

  /**
   * Light dynamic scene objects before rendering. The static map is handled
   * once at creation (and as its models load), so it need not be walked every frame.
   */
  lightMoving(): void {
    for (const child of this.scene.children) {
      if (child !== this.#root) this.#lightObject(child);
    }
    // The train's models load asynchronously under the otherwise static root.
    if (this.train) this.#lightObject(this.train.root);
  }

  #lightObject(root: Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!(m instanceof MeshStandardNodeMaterial) || this.#lit.has(m)) continue;
        probeLit(m, this.probes, () => this.#sun, { centre: this.#shadowCentre as never, radius: this.#shadowRadius as never });
        m.needsUpdate = true;
        this.#lit.add(m);
      }
    });
  }

  /**
   * Knocks a prop off: hides it and returns a copy for the effects to drop,
   * or null if it was already gone.
   */
  popProp(id: string): Mesh | null {
    const mesh = this.#props.get(id);
    if (!mesh || !mesh.visible) return null;
    mesh.visible = false;
    const copy = mesh.clone();
    copy.visible = true;
    return copy;
  }

  /** Hides props the server says are already gone (a late join), with no falling copy. */
  hideProps(ids: readonly string[]): void {
    for (const id of ids) {
      const mesh = this.#props.get(id);
      if (mesh) mesh.visible = false;
    }
  }

  /** Puts every prop back (a new match). */
  restoreProps(): void {
    for (const mesh of this.#props.values()) mesh.visible = true;
  }

  /** Hides a shattered breakable glass pane immediately on both WebGPU and WebGL2. */
  breakGlass(id: string): boolean {
    if (this.#brokenGlass.has(id)) return false;
    const slices = this.#glassSlices.get(id);
    if (!slices) return false;
    this.#brokenGlass.add(id);
    hideGlassSlices(slices);
    return true;
  }

  /** Syncs shattered glass panes to `ids` (late-joiners and round/match resets). */
  syncBrokenGlass(ids: readonly string[]): void {
    const next = new Set(ids);
    for (const id of [...this.#brokenGlass]) {
      if (!next.has(id)) this.#restoreGlassOne(id);
    }
    for (const id of ids) this.breakGlass(id);
  }

  /** Restores all shattered glass panes intact (new round / match). */
  restoreGlass(): void {
    for (const id of [...this.#brokenGlass]) this.#restoreGlassOne(id);
  }

  #restoreGlassOne(id: string): void {
    const slices = this.#glassSlices.get(id);
    this.#brokenGlass.delete(id);
    if (!slices) return;
    showGlassSlices(slices);
  }

  /**
   * Puts this map's light and sky field back into the uniforms every world material reads, if another view took
   * them since (the Practice Range built behind the menu, or a map played and left while the range waited).
   * Cheap when they are this view's already; the game calls it first thing every frame, and `setLastMinute` again.
   */
  show(): void {
    showWorld(this, this.#lighting, this.#skyField);
  }

  #dropSkyField(): void {
    const sky = this.#skyField;
    if (!sky) return;
    this.#skyField = null;
    if (showsWorld(this)) showSkyField(null);
    sky.map.dispose();
  }

  /** Builds the sky's PMREM reflection map if not yet attached, deferred off the first frame. */
  ensureReflections(): void {
    if (this.#disposed || this.scene.environment) return;
    this.scene.environment = reflections(this.#renderer, this.#lighting);
  }

  /** Frees the GPU resources this view made (switching maps builds a new one). */
  dispose(): void {
    this.#disposed = true;
    this.#dropSkyField();
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh) || isDepthTwin(o)) return;
      o.geometry.dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        (m as { map?: { dispose(): void } | null }).map?.dispose();
        m.dispose();
      }
    });
    this.#sun.shadow.map?.dispose();
    for (const map of this.#stencilMaps) map.dispose();
    this.terrain?.dispose();
  }

  /** The view's magnification (1 unscoped): plants are drawn as far again through a scope, as soldiers are. */
  zoom(zoom: number): void {
    this.#plants?.zoom(zoom);
  }

  /** Where the plants were last asked to be filled round: `follow` may run more than once a frame. */
  #plantsAt: Vec3 | null = null;

  /**
   * Once a frame, just before it's drawn: the plants refill round the last
   * place followed. A frame can follow two places (you, then whom you watch),
   * and refilling for each in turn would upload every plant every frame.
   */
  frame(camera: Camera | null = null): void {
    if (this.#plantsAt) this.#plants?.update(this.#plantsAt, camera);
  }

  /** For the warm-up frame: every plant that casts a shadow and every surface block on show. Returns what puts them back. */
  showPlants(): () => void {
    const restorePlants = this.#plants?.showCasters() ?? (() => undefined);
    const restoreBlocks = this.#surfaceBlocks?.showAll() ?? (() => undefined);
    return () => {
      restorePlants();
      restoreBlocks();
    };
  }

  /** Batched warm-up steps for plants, built cells, and surface blocks so every GPU buffer/bind group warms before play. */
  showPlantBatches(): (() => () => void)[] {
    const batches = this.#plants?.showWarmupBatches() ?? [];
    if (this.#surfaceBlocks) {
      const blocks = this.#surfaceBlocks;
      batches.unshift(() => blocks.showAll());
    }
    return batches;
  }

  /** Redraws the shadow map on the next frame, whatever its refresh rate. */
  redrawShadow(): void {
    this.#sun.shadow.needsUpdate = true;
  }

  /** When the shadow map was last redrawn. */
  #shadowAt = -Infinity;

  /**
   * Keeps the sun's shadow map around the player. It moves in whole texels
   * across the light's view, so the shadows stay put on the ground instead of
   * crawling and jumping as the player walks.
   */
  follow(position: Vec3): void {
    this.terrain?.update(position);
    this.#surfaceBlocks?.update(position);
    this.#plantsAt = position;
    // The map and the light move only on the frames that redraw it, so nothing jumps. A frame a little early still
    // redraws: at the display's rate frames land either side of the interval.
    const now = performance.now() / 1000;
    if (now - this.#shadowAt < this.#shadowRefresh * 0.8) return;
    this.#shadowAt = now;
    this.#sun.shadow.needsUpdate = true;
    const d = currentLighting().sunDirection;
    // The light's view: x and y across it, z toward the sun (as lookAt builds it with +y up).
    _sunZ.set(d[0], d[1], d[2]);
    _sunX.set(0, 1, 0).cross(_sunZ).normalize();
    _sunY.crossVectors(_sunZ, _sunX);
    _sunP.set(position[0], 0, position[2]);
    const t = this.#shadowTexel;
    _sunAt
      .copy(_sunX)
      .multiplyScalar(Math.round(_sunP.dot(_sunX) / t) * t)
      .addScaledVector(_sunY, Math.round(_sunP.dot(_sunY) / t) * t)
      .addScaledVector(_sunZ, _sunP.dot(_sunZ));
    this.#shadowCentre.value.set(_sunAt.x, _sunAt.z);
    setShadowReach(_sunAt.x, _sunAt.z, this.#shadowRadius.value);
    this.#sun.target.position.copy(_sunAt);
    this.#sun.position.copy(_sunAt).addScaledVector(_sunZ, 100);
    this.#sun.target.updateMatrixWorld();
  }
}
