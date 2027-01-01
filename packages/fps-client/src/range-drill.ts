import type { Vec3 } from '@duty-shooter/fps-core';
import { escapeHtml } from './ui/theme';

/**
 * Practice Range Shoot-to-Start 30 s Target Drill:
 * Shooting the Backlit `TARGET DRILL` start plate in the firing lane begins a
 * 30 s timed drill with reactive pop-up targets across 15–45 m, live Backlit
 * score / accuracy % / headshot % readout, Bronze / Silver / Gold par grades,
 * and `drillBest` persisted in Profile + save-code export/import.
 */

export const DRILL_DURATION = 30;
export const DRILL_RESULT_SECONDS = 8;

export interface DrillPar {
  readonly bronze: number;
  readonly silver: number;
  readonly gold: number;
}

export const DRILL_PAR: DrillPar = { bronze: 800, silver: 1600, gold: 2400 };
export const DRILL_POINTS = { body: 100, head: 150 } as const;

export type DrillGrade = 'gold' | 'silver' | 'bronze';

export interface DrillBox {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Shootable Backlit start plate beside the firing lane (visible and shootable from rangeSpawn without blocking the 25 m / 50 m dummies). */
export const DRILL_START_PLATE: DrillBox = {
  min: [-44.95, 1.55, -9.28],
  max: [-43.45, 2.19, -9.12],
};

export interface DrillTargetSpec {
  readonly id: string;
  /** World base centre [x, y, z] on the range floor. */
  readonly position: Vec3;
  /** Distance (m) from the firing line at z = 0. */
  readonly distance: number;
}

/** Reactive pop-up target positions spanning 15–45 m across the Practice Range firing lanes. */
export const DRILL_TARGETS: readonly DrillTargetSpec[] = [
  { id: 'drill-15-w', position: [-56.0, 0, -15], distance: 15 },
  { id: 'drill-18-c', position: [-47.2, 0, -18], distance: 18 },
  { id: 'drill-22-e', position: [-39.5, 0, -22], distance: 22 },
  { id: 'drill-27-w', position: [-54.5, 0, -27], distance: 27 },
  { id: 'drill-30-c', position: [-46.0, 0, -30], distance: 30 },
  { id: 'drill-35-e', position: [-38.8, 0, -35], distance: 35 },
  { id: 'drill-40-w', position: [-53.0, 0, -40], distance: 40 },
  { id: 'drill-45-c', position: [-44.8, 0, -45], distance: 45 },
];

/** Body and head hitboxes for a raised pop-up silhouette target at `spec.position`. */
export function drillTargetBoxes(spec: DrillTargetSpec): { readonly body: DrillBox; readonly head: DrillBox } {
  const [x, y, z] = spec.position;
  return {
    body: { min: [x - 0.34, y + 0.55, z - 0.14], max: [x + 0.34, y + 1.48, z + 0.14] },
    head: { min: [x - 0.17, y + 1.48, z - 0.14], max: [x + 0.17, y + 1.82, z + 0.14] },
  };
}

/** Ray-AABB intersection returning hit distance along `dir` (> 0), or null on miss. */
export function rayHitsBox(origin: Vec3, dir: Vec3, box: DrillBox, maxDist = 120): number | null {
  let tmin = 0;
  let tmax = maxDist;
  for (let i = 0; i < 3; i++) {
    const o = origin[i]!;
    const d = dir[i]!;
    const lo = box.min[i]!;
    const hi = box.max[i]!;
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null;
      continue;
    }
    const inv = 1 / d;
    let t1 = (lo - o) * inv;
    let t2 = (hi - o) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin > 0 ? tmin : null;
}

/** Grade earned for `score` against `par`, or null below bronze. */
export function drillGrade(score: number, par: DrillPar = DRILL_PAR): DrillGrade | null {
  if (score >= par.gold) return 'gold';
  if (score >= par.silver) return 'silver';
  if (score >= par.bronze) return 'bronze';
  return null;
}

export interface DrillHitResult {
  readonly targetId: string;
  readonly head: boolean;
  readonly points: number;
  readonly point: Vec3;
  readonly distance: number;
}

export interface DrillResult {
  readonly score: number;
  readonly hits: number;
  readonly shots: number;
  readonly headshots: number;
  readonly accuracyPct: number;
  readonly headshotPct: number;
  readonly grade: DrillGrade | null;
}

export interface DrillSnapshot {
  readonly active: boolean;
  readonly timeLeft: number;
  readonly score: number;
  readonly hits: number;
  readonly shots: number;
  readonly headshots: number;
  readonly accuracyPct: number;
  readonly headshotPct: number;
  readonly activeIds: readonly string[];
}

/** Number of pop-up targets raised simultaneously during a drill. */
const SIMULTANEOUS_TARGETS = 2;

/**
 * Deterministic 30 s Target Drill state machine.
 * Keeps `SIMULTANEOUS_TARGETS` active targets raised across 15–45 m; hitting one
 * scores immediately and pops up a fresh target at another depth.
 */
export class RangeDrill {
  readonly targets: readonly DrillTargetSpec[];
  readonly duration: number;
  readonly par: DrillPar;
  #active = false;
  #endsAt = 0;
  #score = 0;
  #hits = 0;
  #shots = 0;
  #headshots = 0;
  #activeSet: string[] = [];
  #rng: number;

  constructor(targets: readonly DrillTargetSpec[] = DRILL_TARGETS, duration = DRILL_DURATION, par: DrillPar = DRILL_PAR, seed = 1955) {
    this.targets = targets;
    this.duration = duration;
    this.par = par;
    this.#rng = seed >>> 0;
  }

  get active(): boolean {
    return this.#active;
  }

  get activeIds(): readonly string[] {
    return this.#activeSet;
  }

  /** Starts (or restarts) a 30 s drill at `now` (s). */
  start(now: number): void {
    this.#active = true;
    this.#endsAt = now + this.duration;
    this.#score = 0;
    this.#hits = 0;
    this.#shots = 0;
    this.#headshots = 0;
    this.#activeSet = [];
    for (let i = 0; i < Math.min(SIMULTANEOUS_TARGETS, this.targets.length); i++) {
      const pick = this.#pickNext(null);
      if (pick) this.#activeSet.push(pick);
    }
  }

  /** Resets the drill to idle (e.g. leaving the Practice Range). */
  reset(): void {
    this.#active = false;
    this.#activeSet = [];
  }

  /** Records a fired shot while the drill is running. */
  recordShot(now: number): void {
    if (!this.#active || now >= this.#endsAt) return;
    this.#shots += 1;
  }

  /**
   * Tests a shot ray against all currently raised targets (headbox first, then body).
   * Returns hit details if an active target was struck, and immediately swaps it for a new target.
   */
  shootRay(origin: Vec3, dir: Vec3, now: number): DrillHitResult | null {
    if (!this.#active || now >= this.#endsAt) return null;
    let best: { target: DrillTargetSpec; head: boolean; dist: number } | null = null;
    for (const id of this.#activeSet) {
      const target = this.targets.find((t) => t.id === id);
      if (!target) continue;
      const boxes = drillTargetBoxes(target);
      const headDist = rayHitsBox(origin, dir, boxes.head);
      if (headDist !== null && (!best || headDist < best.dist)) {
        best = { target, head: true, dist: headDist };
      }
      const bodyDist = rayHitsBox(origin, dir, boxes.body);
      if (bodyDist !== null && (!best || bodyDist < best.dist)) {
        best = { target, head: false, dist: bodyDist };
      }
    }
    if (!best) return null;
    const points = this.recordHit(best.target.id, best.head, now);
    if (points === null) return null;
    const point: Vec3 = [origin[0] + dir[0] * best.dist, origin[1] + dir[1] * best.dist, origin[2] + dir[2] * best.dist];
    return { targetId: best.target.id, head: best.head, points, point, distance: best.dist };
  }

  /** Registers a hit on `targetId` directly (used by `shootRay` and unit tests). Returns points awarded or null. */
  recordHit(targetId: string, head: boolean, now: number): number | null {
    if (!this.#active || now >= this.#endsAt) return null;
    const idx = this.#activeSet.indexOf(targetId);
    if (idx < 0) return null;
    const points = head ? DRILL_POINTS.head : DRILL_POINTS.body;
    this.#hits += 1;
    if (head) this.#headshots += 1;
    this.#score += points;
    const next = this.#pickNext(targetId);
    if (next) this.#activeSet[idx] = next;
    return points;
  }

  /** Advances clock to `now`; returns `DrillResult` once when the 30 s timer expires. */
  update(now: number): DrillResult | null {
    if (!this.#active || now < this.#endsAt) return null;
    this.#active = false;
    this.#activeSet = [];
    const accuracyPct = this.#shots > 0 ? Math.min(100, Math.round((this.#hits / this.#shots) * 100)) : 0;
    const headshotPct = this.#hits > 0 ? Math.round((this.#headshots / this.#hits) * 100) : 0;
    return {
      score: this.#score,
      hits: this.#hits,
      shots: this.#shots,
      headshots: this.#headshots,
      accuracyPct,
      headshotPct,
      grade: drillGrade(this.#score, this.par),
    };
  }

  /** Current live snapshot for the HUD and 3D view. */
  snapshot(now: number): DrillSnapshot {
    const timeLeft = this.#active ? Math.max(0, this.#endsAt - now) : 0;
    const accuracyPct = this.#shots > 0 ? Math.min(100, Math.round((this.#hits / this.#shots) * 100)) : 0;
    const headshotPct = this.#hits > 0 ? Math.round((this.#headshots / this.#hits) * 100) : 0;
    return {
      active: this.#active,
      timeLeft,
      score: this.#score,
      hits: this.#hits,
      shots: this.#shots,
      headshots: this.#headshots,
      accuracyPct,
      headshotPct,
      activeIds: [...this.#activeSet],
    };
  }

  #pickNext(excludeId: string | null): string | null {
    const pool = this.targets.filter((t) => t.id !== excludeId && !this.#activeSet.includes(t.id));
    if (pool.length === 0) return this.targets[0]?.id ?? null;
    this.#rng = (Math.imul(this.#rng, 1664525) + 1013904223) >>> 0;
    return pool[this.#rng % pool.length]!.id;
  }
}

/* ---------- Backlit HUD for the 30 s Target Drill ---------- */

export type DrillFace =
  | { readonly kind: 'running'; readonly snapshot: DrillSnapshot; readonly best: number | null }
  | { readonly kind: 'result'; readonly result: DrillResult; readonly before: number | null };

const DRILL_HUD_CSS = `
.ds-drill { position: absolute; top: calc(var(--ds-safe-t, 0px) + 18px); left: 50%; transform: translateX(-50%); min-width: 340px; padding: 10px 18px 12px; pointer-events: none; font-variant-numeric: tabular-nums; --ds-ch: 12px; }
.ds-drill[hidden] { display: none; }
.ds-drill .head { display: flex; align-items: baseline; justify-content: space-between; gap: 18px; margin-bottom: 6px; }
.ds-drill .tag { font-family: var(--ds-font-display); font-size: var(--ds-type-small); font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--ds-text-2); }
.ds-drill .clock { font-family: var(--ds-font-display); font-size: var(--ds-type-heading); font-weight: 700; color: var(--ds-light); text-shadow: 0 0 18px var(--ds-light-glow); line-height: 1; }
.ds-drill .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; border-top: 1px solid var(--ds-line); padding-top: 6px; }
.ds-drill .stats > div { display: flex; flex-direction: column; gap: 1px; }
.ds-drill .stats span { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ds-text-3); }
.ds-drill .stats b { font-family: var(--ds-font-display); font-size: var(--ds-type-heading); font-weight: 700; color: var(--ds-text); line-height: 1.05; }
.ds-drill .foot { margin-top: 6px; font-size: var(--ds-type-small); color: var(--ds-text-2); display: flex; justify-content: space-between; gap: 12px; }
.ds-drill.is-lit .foot b { color: var(--ds-light); }
`;

export function drillHudHtml(face: DrillFace): { readonly html: string; readonly lit: boolean } {
  if (face.kind === 'running') {
    const s = face.snapshot;
    const bestText = face.best !== null ? `Best ${face.best.toLocaleString('en-US')}` : `Gold ${DRILL_PAR.gold.toLocaleString('en-US')}`;
    const html =
      `<div class="head"><span class="tag">Target Drill</span><span class="clock">${s.timeLeft.toFixed(1)} s</span></div>` +
      `<div class="stats">` +
      `<div><span>Score</span><b>${s.score.toLocaleString('en-US')}</b></div>` +
      `<div><span>Hits</span><b>${s.hits}</b></div>` +
      `<div><span>Accuracy</span><b>${s.accuracyPct}%</b></div>` +
      `<div><span>Headshot</span><b>${s.headshotPct}%</b></div>` +
      `</div>` +
      `<div class="foot"><span>15–45 m reactive targets</span><span>${escapeHtml(bestText)}</span></div>`;
    return { html, lit: false };
  }
  const r = face.result;
  const isNewBest = r.score > 0 && (face.before === null || r.score > face.before);
  const gradeLabel = r.grade ? r.grade.toUpperCase() : 'COMPLETE';
  const bestNote = isNewBest ? '<b>NEW BEST</b>' : face.before !== null ? `Best ${face.before.toLocaleString('en-US')}` : 'Shoot plate to retry';
  const html =
    `<div class="head"><span class="tag">Target Drill · ${escapeHtml(gradeLabel)}</span><span class="clock">${r.score.toLocaleString('en-US')}</span></div>` +
    `<div class="stats">` +
    `<div><span>Hits</span><b>${r.hits}</b></div>` +
    `<div><span>Shots</span><b>${r.shots}</b></div>` +
    `<div><span>Accuracy</span><b>${r.accuracyPct}%</b></div>` +
    `<div><span>Headshot</span><b>${r.headshotPct}%</b></div>` +
    `</div>` +
    `<div class="foot"><span>Gold ${DRILL_PAR.gold.toLocaleString('en-US')} · Silver ${DRILL_PAR.silver.toLocaleString('en-US')} · Bronze ${DRILL_PAR.bronze.toLocaleString('en-US')}</span><span>${bestNote}</span></div>`;
  return { html, lit: isNewBest };
}

/** Backlit cut-corner HUD plate for the Practice Range 30 s Target Drill. */
export class DrillHud {
  readonly #el: HTMLDivElement;
  #last = '';

  constructor(host: HTMLElement) {
    if (!document.getElementById('ds-drill-css')) {
      const style = document.createElement('style');
      style.id = 'ds-drill-css';
      style.textContent = DRILL_HUD_CSS;
      document.head.append(style);
    }
    this.#el = document.createElement('div');
    this.#el.className = 'ds-drill ds-plate';
    this.#el.hidden = true;
    host.append(this.#el);
  }

  paint(face: DrillFace | null): void {
    if (!face) {
      this.#el.hidden = true;
      return;
    }
    const { html, lit } = drillHudHtml(face);
    this.#el.hidden = false;
    const cls = `ds-drill ds-plate${lit ? ' is-lit' : ''}`;
    if (this.#el.className !== cls) this.#el.className = cls;
    if (html !== this.#last) {
      this.#last = html;
      this.#el.innerHTML = html;
    }
  }

  dispose(): void {
    this.#el.remove();
  }
}
