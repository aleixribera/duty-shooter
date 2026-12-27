import { BoxGeometry, Color, Group, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { DRILL_START_PLATE, DRILL_TARGETS, type DrillTargetSpec } from './range-drill';

/**
 * 3D visuals for the Practice Range 30 s Target Drill:
 * - The Backlit `TARGET DRILL` start plate suspended at the firing line (dark graphite plate with warm backlit rim).
 * - Reactive pop-up steel silhouettes across 15–45 m that spring upright with a warm highlighted bullseye & headzone
 *   when active and snap flat when hit or idle.
 */

interface TargetRig {
  readonly id: string;
  readonly pivot: Group;
  readonly glowMeshes: readonly Mesh[];
  /** 0 = flat down, 1 = raised upright. */
  lift: number;
}

export class RangeDrillView {
  readonly root = new Group();
  readonly #rigs: TargetRig[] = [];
  readonly #startRim: MeshBasicNodeMaterial;
  readonly #geometries: BoxGeometry[] = [];
  readonly #materials: (MeshStandardNodeMaterial | MeshBasicNodeMaterial)[] = [];

  constructor(targets: readonly DrillTargetSpec[] = DRILL_TARGETS) {
    this.root.name = 'range-drill-view';

    // Shared materials (few draw calls, zero per-frame allocations).
    const plateMat = new MeshStandardNodeMaterial({ color: new Color(0x14171a), roughness: 0.45, metalness: 0.55 });
    const postMat = new MeshStandardNodeMaterial({ color: new Color(0x2c3035), roughness: 0.6, metalness: 0.5 });
    const targetMat = new MeshStandardNodeMaterial({ color: new Color(0x181b1f), roughness: 0.5, metalness: 0.45 });
    const headMat = new MeshStandardNodeMaterial({ color: new Color(0x282c32), roughness: 0.42, metalness: 0.5 });
    const rimMat = new MeshBasicNodeMaterial({ color: new Color(0xffe2b0) });
    const headGlowMat = new MeshBasicNodeMaterial({ color: new Color(0xffb85c) });
    this.#startRim = rimMat;
    this.#materials.push(plateMat, postMat, targetMat, headMat, rimMat, headGlowMat);

    // 1. Shoot-to-Start Backlit plate at the firing line.
    const sp = DRILL_START_PLATE;
    const sx = (sp.min[0] + sp.max[0]) / 2;
    const sy = (sp.min[1] + sp.max[1]) / 2;
    const sz = (sp.min[2] + sp.max[2]) / 2;
    const sw = sp.max[0] - sp.min[0];
    const sh = sp.max[1] - sp.min[1];
    const sd = sp.max[2] - sp.min[2];

    const startGroup = new Group();
    const bodyG = new BoxGeometry(sw, sh, sd);
    const rimG = new BoxGeometry(sw + 0.08, sh + 0.08, sd * 0.55);
    const postG = new BoxGeometry(0.08, sp.min[1], 0.08);
    this.#geometries.push(bodyG, rimG, postG);

    const startPlate = new Mesh(bodyG, plateMat);
    startPlate.position.set(sx, sy, sz);
    startPlate.matrixAutoUpdate = false;
    startPlate.updateMatrix();
    const startRim = new Mesh(rimG, rimMat);
    startRim.position.set(sx, sy, sz - 0.02);
    startRim.matrixAutoUpdate = false;
    startRim.updateMatrix();
    const startPost = new Mesh(postG, postMat);
    startPost.position.set(sx, sp.min[1] / 2, sz);
    startPost.matrixAutoUpdate = false;
    startPost.updateMatrix();
    startGroup.add(startPlate, startRim, startPost);
    this.root.add(startGroup);

    // 2. Reactive 15–45 m pop-up targets.
    const baseG = new BoxGeometry(0.76, 0.08, 0.42);
    const torsoG = new BoxGeometry(0.62, 0.92, 0.08);
    const torsoTrimG = new BoxGeometry(0.68, 0.98, 0.04);
    const headG = new BoxGeometry(0.3, 0.34, 0.08);
    const headTrimG = new BoxGeometry(0.35, 0.39, 0.04);
    const stemG = new BoxGeometry(0.14, 0.55, 0.08);
    this.#geometries.push(baseG, torsoG, torsoTrimG, headG, headTrimG, stemG);

    for (const spec of targets) {
      const [x, y, z] = spec.position;
      const base = new Mesh(baseG, postMat);
      base.position.set(x, y + 0.04, z);
      base.matrixAutoUpdate = false;
      base.updateMatrix();
      this.root.add(base);

      const pivot = new Group();
      pivot.position.set(x, y + 0.06, z);

      const stem = new Mesh(stemG, postMat);
      stem.position.set(0, 0.275, 0);
      const torso = new Mesh(torsoG, targetMat);
      torso.position.set(0, 1.0, 0);
      const torsoTrim = new Mesh(torsoTrimG, rimMat);
      torsoTrim.position.set(0, 1.0, -0.025);
      const head = new Mesh(headG, headMat);
      head.position.set(0, 1.65, 0);
      const headTrim = new Mesh(headTrimG, headGlowMat);
      headTrim.position.set(0, 1.65, -0.025);

      pivot.add(stem, torso, torsoTrim, head, headTrim);
      // Start laid flat until the drill raises it.
      pivot.rotation.x = -Math.PI / 2;
      this.root.add(pivot);
      this.#rigs.push({ id: spec.id, pivot, glowMeshes: [torsoTrim, headTrim], lift: 0 });
    }
  }

  /** Smoothly springs active targets upright and flips inactive targets flat. */
  update(dt: number, activeIds: readonly string[], drillActive: boolean): void {
    this.#startRim.color.setHex(drillActive ? 0xff9a3c : 0xffe2b0);
    const rate = Math.min(1, dt * 16);
    for (const rig of this.#rigs) {
      const raised = activeIds.includes(rig.id);
      const target = raised ? 1 : 0;
      rig.lift += (target - rig.lift) * rate;
      rig.pivot.rotation.x = -(1 - rig.lift) * (Math.PI / 2);
      for (const m of rig.glowMeshes) m.visible = raised;
    }
  }

  dispose(): void {
    for (const g of this.#geometries) g.dispose();
    for (const m of this.#materials) m.dispose();
  }
}
