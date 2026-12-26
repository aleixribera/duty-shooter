import type { MuzzleId, PlayerId, World } from '@duty-shooter/fps-core';

/**
 * Backlit Tactical Minimap / Radar (Cycle 4 Round 1):
 * - Crisp top-left cut-corner plate (152x152 desktop, 112x112 phone/touch-safe)
 * - Static arena floorplan baked once per map to an offscreen 2D canvas
 * - Live overlay redrawn at 18 Hz (player-heading-up) for <= 0.05 ms/frame cost
 * - Unsuppressed enemy gunfire blips (1.8 s fade); suppressed shots stay hidden
 * - Sweeping UAV radar scan line + enemy dots during 3-kill Recon Sweep
 * - Subtle Backlit static-interference overlay during enemy 7-kill Counter-Sweep
 */

/** Seconds an unsuppressed gunfire blip remains visible on radar. */
export const MINIMAP_BLIP_LIFE = 1.8;
/** Seconds per full 360-degree UAV radar sweep. */
export const MINIMAP_UAV_PERIOD = 2.2;
/** World radius (metres) represented from centre to edge of the radar plate. */
export const MINIMAP_RANGE = 40;
/** Live redraw rate (Hz): smooth yet negligible CPU/canvas cost on Intel UHD. */
const REDRAW_INTERVAL = 1 / 18;
/** Offscreen static floorplan texture resolution (px). */
const BAKE_SIZE = 256;

/** Whether a gunshot with `muzzle` reveals the shooter on the enemy radar. Suppressed shots do NOT blip. */
export function shouldRadarBlip(muzzle?: MuzzleId): boolean {
  return muzzle !== 'suppressor';
}

export interface MinimapBlip {
  readonly shooter: PlayerId;
  readonly x: number;
  readonly z: number;
  readonly alpha: number;
}

export interface MinimapAlly {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly team: number;
}

export interface MinimapEnemy {
  readonly x: number;
  readonly z: number;
}

export interface MinimapObjective {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly kind: 'zone' | 'site' | 'planted' | 'charge';
  readonly owner: number;
  readonly contested?: boolean;
}

export interface MinimapState {
  /** Map identifier, used to cache the baked static floorplan. */
  readonly mapId: string;
  readonly self: { readonly x: number; readonly z: number; readonly yaw: number; readonly team: number };
  readonly allies: readonly MinimapAlly[];
  readonly enemies: readonly MinimapEnemy[];
  readonly blips: readonly MinimapBlip[];
  readonly objectives: readonly MinimapObjective[];
  /** Remaining seconds of friendly Recon Sweep (UAV). */
  readonly uav: number;
  /** Current UAV sweep phase [0, 1). */
  readonly uavPhase: number;
  /** Remaining seconds of enemy Counter-Sweep jamming. */
  readonly jammed: number;
  /** Remaining seconds of 5-kill Field Resupply tactical haste. */
  readonly haste: number;
}

/**
 * Pure radar state tracker (zero DOM dependencies): manages unsuppressed gunfire
 * blips, UAV sweep phase, Counter-Sweep jamming, and Field Resupply haste timers.
 */
export class MinimapRadarTracker {
  readonly #blips = new Map<PlayerId, { x: number; z: number; age: number }>();
  #uav = 0;
  #uavPhase = 0;
  #jammed = 0;
  #haste = 0;

  /** Records an enemy gunshot; returns true if it created/refreshed a blip (suppressed shots return false). */
  recordShot(shooter: PlayerId, x: number, z: number, muzzle?: MuzzleId): boolean {
    if (!shouldRadarBlip(muzzle)) return false;
    this.#blips.set(shooter, { x, z, age: 0 });
    return true;
  }

  /** Activates or extends friendly Recon Sweep (UAV) for `duration` seconds. */
  activateUav(duration: number): void {
    if (duration <= 0) return;
    const fresh = this.#uav <= 0;
    this.#uav = Math.max(this.#uav, duration);
    if (fresh) this.#uavPhase = 0;
  }

  /** Activates or extends enemy Counter-Sweep radar jamming for `duration` seconds. */
  activateJam(duration: number): void {
    if (duration <= 0) return;
    this.#jammed = Math.max(this.#jammed, duration);
  }

  /** Activates or extends 5-kill Field Resupply tactical haste indicator for `duration` seconds. */
  activateHaste(duration: number): void {
    if (duration <= 0) return;
    this.#haste = Math.max(this.#haste, duration);
  }

  /** Advances timers by `dt` seconds. Returns true on the frame a UAV sweep completes a pass (for sonar ping). */
  step(dt: number): boolean {
    if (dt <= 0) return false;
    for (const [id, b] of this.#blips) {
      b.age += dt;
      if (b.age >= MINIMAP_BLIP_LIFE) this.#blips.delete(id);
    }
    let ping = false;
    if (this.#uav > 0) {
      this.#uav = Math.max(0, this.#uav - dt);
      const prev = this.#uavPhase;
      this.#uavPhase = (this.#uavPhase + dt / MINIMAP_UAV_PERIOD) % 1;
      if (this.#uavPhase < prev && this.#uav > 0) ping = true;
    } else {
      this.#uavPhase = 0;
    }
    if (this.#jammed > 0) this.#jammed = Math.max(0, this.#jammed - dt);
    if (this.#haste > 0) this.#haste = Math.max(0, this.#haste - dt);
    return ping;
  }

  /** Current active blips with fade alpha in (0, 1]. Empty while jammed. */
  blips(): MinimapBlip[] {
    if (this.#jammed > 0) return [];
    const out: MinimapBlip[] = [];
    for (const [shooter, b] of this.#blips) {
      const alpha = Math.max(0, 1 - b.age / MINIMAP_BLIP_LIFE);
      if (alpha > 0) out.push({ shooter, x: b.x, z: b.z, alpha });
    }
    return out;
  }

  get uav(): number {
    return this.#uav;
  }

  get uavPhase(): number {
    return this.#uavPhase;
  }

  get jammed(): number {
    return this.#jammed;
  }

  get haste(): number {
    return this.#haste;
  }

  clear(): void {
    this.#blips.clear();
    this.#uav = 0;
    this.#uavPhase = 0;
    this.#jammed = 0;
    this.#haste = 0;
  }
}

export interface MinimapBake {
  readonly canvas: HTMLCanvasElement;
  readonly minX: number;
  readonly minZ: number;
  readonly span: number;
}

/**
 * Bakes a map's static structural solids once to an offscreen 2D canvas.
 * Floors/ground slabs and props are skipped so cover, walls, and buildings read cleanly.
 */
export function bakeMinimapFloorplan(world: World): MinimapBake {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const solids: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number; readonly top: number; readonly yaw: number; readonly cx: number; readonly cz: number; readonly hx: number; readonly hz: number }[] = [];

  for (const s of world.solids) {
    if (s.blocks === 'players' || s.prop !== null) continue;
    const height = s.max[1] - s.min[1];
    // Skip ground slabs (flat floors below waist height that span large areas).
    const sx = s.max[0] - s.min[0];
    const sz = s.max[2] - s.min[2];
    if (s.max[1] <= 0.35 && (sx > 14 || sz > 14)) continue;
    if (height < 0.45 && s.max[1] <= 0.5) continue;
    if (s.min[1] > 5.5) continue; // High roofs/sky-level beams shouldn't obscure playable streets.
    if (s.min[0] < minX) minX = s.min[0];
    if (s.max[0] > maxX) maxX = s.max[0];
    if (s.min[2] < minZ) minZ = s.min[2];
    if (s.max[2] > maxZ) maxZ = s.max[2];
    const o = s.orientation;
    const yaw = o ? -o.yaw : 0;
    solids.push({
      minX: s.min[0],
      maxX: s.max[0],
      minZ: s.min[2],
      maxZ: s.max[2],
      top: s.max[1],
      yaw,
      cx: o ? o.center[0] : (s.min[0] + s.max[0]) * 0.5,
      cz: o ? o.center[2] : (s.min[2] + s.max[2]) * 0.5,
      hx: o ? o.half[0] : sx * 0.5,
      hz: o ? o.half[2] : sz * 0.5,
    });
  }

  if (!Number.isFinite(minX)) {
    minX = -40;
    maxX = 40;
    minZ = -40;
    maxZ = 40;
  }
  const pad = 6;
  minX -= pad;
  maxX += pad;
  minZ -= pad;
  maxZ += pad;
  const span = Math.max(20, maxX - minX, maxZ - minZ);
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  minX = cx - span * 0.5;
  minZ = cz - span * 0.5;

  const canvas = document.createElement('canvas');
  canvas.width = BAKE_SIZE;
  canvas.height = BAKE_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const scale = BAKE_SIZE / span;
    // Draw low cover first, taller walls/buildings on top for crisp figure-ground readability.
    solids.sort((a, b) => a.top - b.top);
    for (const s of solids) {
      const tall = s.top >= 2.6;
      ctx.save();
      ctx.translate((s.cx - minX) * scale, (s.cz - minZ) * scale);
      if (Math.abs(s.yaw) > 1e-4) ctx.rotate(s.yaw);
      const w = Math.max(1.5, s.hx * 2 * scale);
      const h = Math.max(1.5, s.hz * 2 * scale);
      ctx.fillStyle = tall ? '#262b33' : '#1d2128';
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.strokeStyle = tall ? 'rgba(251, 246, 236, 0.24)' : 'rgba(179, 181, 184, 0.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-w * 0.5 + 0.5, -h * 0.5 + 0.5, Math.max(0.5, w - 1), Math.max(0.5, h - 1));
      ctx.restore();
    }
  }
  return { canvas, minX, minZ, span };
}

export const MINIMAP_CSS = `
/* Backlit Tactical Minimap / Radar: crisp top-left cut-corner graphite plate, zero blur, zero decorative gradients. */
.ds-minimap { position: absolute; left: calc(var(--ds-gutter) + var(--ds-safe-l)); top: calc(24px + var(--ds-safe-t)); width: 152px; height: 152px; padding: 1px; box-sizing: border-box; --ds-ch: 12px; display: none; pointer-events: none; }
.ds-minimap.on { display: block; }
.ds-minimap canvas { display: block; width: 100%; height: 100%; clip-path: polygon(calc(var(--ds-ch) - 1px) 0, 100% 0, 100% calc(100% - var(--ds-ch) + 1px), calc(100% - var(--ds-ch) + 1px) 100%, 0 100%, 0 calc(var(--ds-ch) - 1px)); }
.ds-minimap .tag { position: absolute; left: 6px; bottom: 5px; padding: 1px 6px; background: var(--ds-scrim); font-family: var(--ds-font-display); font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ds-light); line-height: 1.25; display: none; }
.ds-minimap .tag.on { display: block; }
.ds-minimap .tag.alert { color: var(--ds-alert); }
.ds-minimap .tag.haste { left: auto; right: 14px; color: var(--ds-light); }
/* When the minimap is shown on desktop, the FPS/ping readout sits cleanly underneath it. */
.ds-hud.has-minimap .ds-stats { top: calc(182px + var(--ds-safe-t)); }
.ds-hud.boarded .ds-minimap, .ds-hud.out .ds-minimap { visibility: hidden; }
/* Landscape phone / compact viewport: 112x112 px, clear of the match bar. */
@media (max-width: 960px), (max-height: 520px) {
  .ds-minimap { width: 112px; height: 112px; --ds-ch: 10px; top: calc(8px + var(--ds-safe-t)); }
  .ds-hud.has-minimap .ds-stats { top: auto; }
}
/* Portrait phone: drop below the centred match bar so they never overlap. */
@media (max-width: 640px) {
  .ds-minimap { top: calc(var(--ds-match-foot) + 8px); left: calc(var(--ds-gutter) + var(--ds-safe-l)); }
}
/* Touch controls: sit beside the top-left Pause/Scoreboard/Map button column, clear of the match bar. */
html.ds-touch .ds-minimap { width: 112px; height: 112px; --ds-ch: 10px; left: calc(var(--ds-safe-l) + 68px); top: calc(var(--ds-safe-t) + 8px); }
html.ds-touch .ds-hud.has-minimap .ds-stats { left: calc(var(--ds-safe-l) + 68px); top: calc(var(--ds-safe-t) + 126px); }
`;

export class MinimapView {
  readonly #root: HTMLDivElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #ctx: CanvasRenderingContext2D | null;
  readonly #statusTag: HTMLDivElement;
  readonly #hasteTag: HTMLDivElement;
  #bake: { readonly mapId: string; readonly data: MinimapBake } | null = null;
  #world: World | null = null;
  #worldMapId = '';
  #accum = REDRAW_INTERVAL;
  #shown = false;
  #lastStatus = '';
  #lastHaste = '';

  constructor(parent: HTMLElement) {
    this.#root = document.createElement('div');
    this.#root.className = 'ds-minimap ds-plate';
    this.#canvas = document.createElement('canvas');
    this.#canvas.width = 152;
    this.#canvas.height = 152;
    this.#statusTag = document.createElement('div');
    this.#statusTag.className = 'tag';
    this.#hasteTag = document.createElement('div');
    this.#hasteTag.className = 'tag haste';
    this.#root.append(this.#canvas, this.#statusTag, this.#hasteTag);
    parent.append(this.#root);
    this.#ctx = this.#canvas.getContext('2d');
  }

  /** Registers the current map's World so its static floorplan can be baked once. */
  setWorld(mapId: string, world: World): void {
    if (this.#worldMapId === mapId && this.#world === world) return;
    this.#worldMapId = mapId;
    this.#world = world;
    this.#bake = null;
    this.#accum = REDRAW_INTERVAL;
  }

  get shown(): boolean {
    return this.#shown;
  }

  update(state: MinimapState | null, dt: number): void {
    const show = state !== null;
    if (show !== this.#shown) {
      this.#shown = show;
      this.#root.classList.toggle('on', show);
      if (show) this.#accum = REDRAW_INTERVAL;
    }
    if (!state) return;

    // Update status tags only when text changes.
    const status = state.jammed > 0 ? `JAMMED ${Math.ceil(state.jammed)}s` : state.uav > 0 ? `UAV ${Math.ceil(state.uav)}s` : '';
    if (status !== this.#lastStatus) {
      this.#lastStatus = status;
      this.#statusTag.textContent = status;
      this.#statusTag.classList.toggle('on', status !== '');
      this.#statusTag.classList.toggle('alert', state.jammed > 0);
    }
    const haste = state.haste > 0 ? `HASTE ${Math.ceil(state.haste)}s` : '';
    if (haste !== this.#lastHaste) {
      this.#lastHaste = haste;
      this.#hasteTag.textContent = haste;
      this.#hasteTag.classList.toggle('on', haste !== '');
    }

    // Throttle live canvas redraws to 18 Hz.
    this.#accum += dt;
    if (this.#accum < REDRAW_INTERVAL) return;
    this.#accum %= REDRAW_INTERVAL;
    this.#draw(state);
  }

  #ensureBake(mapId: string): MinimapBake | null {
    if (this.#bake && this.#bake.mapId === mapId) return this.#bake.data;
    if (!this.#world) return null;
    const data = bakeMinimapFloorplan(this.#world);
    this.#bake = { mapId, data };
    return data;
  }

  #draw(state: MinimapState): void {
    const ctx = this.#ctx;
    if (!ctx) return;
    const size = this.#canvas.width;
    const half = size * 0.5;
    const pxPerM = half / MINIMAP_RANGE;
    const { x: px, z: pz, yaw } = state.self;
    // Player forward in world XZ is (-sin(yaw), -cos(yaw)); rotating world by +yaw puts player forward straight UP (-Y).
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toRadar = (wx: number, wz: number): readonly [number, number] => {
      const dx = wx - px;
      const dz = wz - pz;
      const rx = dx * cosY - dz * sinY;
      const rz = dx * sinY + dz * cosY;
      return [half + rx * pxPerM, half + rz * pxPerM];
    };

    ctx.clearRect(0, 0, size, size);
    // Opaque dark graphite radar bed.
    ctx.fillStyle = '#0e1013';
    ctx.fillRect(0, 0, size, size);

    // 1. Baked static arena floorplan transformed around player position & heading.
    const bake = this.#ensureBake(state.mapId);
    if (bake) {
      ctx.save();
      ctx.translate(half, half);
      ctx.rotate(yaw);
      const drawW = bake.span * pxPerM;
      const ox = (bake.minX - px) * pxPerM;
      const oz = (bake.minZ - pz) * pxPerM;
      ctx.drawImage(bake.canvas, ox, oz, drawW, drawW);
      ctx.restore();
    }

    // Subtle tactical range ring and crosshairs.
    ctx.strokeStyle = 'rgba(251, 246, 236, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(half, 6);
    ctx.lineTo(half, size - 6);
    ctx.moveTo(6, half);
    ctx.lineTo(size - 6, half);
    ctx.stroke();

    // Subtle player FOV cone pointing up.
    ctx.fillStyle = 'rgba(255, 226, 176, 0.07)';
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.arc(half, half, half * 0.85, -Math.PI * 0.5 - 0.58, -Math.PI * 0.5 + 0.58);
    ctx.closePath();
    ctx.fill();

    // 2. Objective zones / Charge sites.
    for (const obj of state.objectives) {
      const [ox, oz] = toRadar(obj.x, obj.z);
      const clampedX = Math.max(10, Math.min(size - 10, ox));
      const clampedZ = Math.max(10, Math.min(size - 10, oz));
      const color = obj.kind === 'planted' || obj.kind === 'charge' ? '#ff4a3d' : obj.owner === 1 ? '#4d94ff' : obj.owner === 2 ? '#ff8a2a' : '#b3b5b8';
      ctx.save();
      ctx.translate(clampedX, clampedZ);
      ctx.strokeStyle = obj.contested ? '#ff4a3d' : color;
      ctx.fillStyle = obj.kind === 'planted' ? 'rgba(255, 74, 61, 0.35)' : 'rgba(17, 19, 21, 0.85)';
      ctx.lineWidth = 1.5;
      if (obj.kind === 'zone') {
        ctx.beginPath();
        ctx.arc(0, 0, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(-6, -6, 12, 12);
        ctx.strokeRect(-6, -6, 12, 12);
      }
      ctx.fillStyle = '#fbf6ec';
      ctx.font = '700 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(obj.id, 0, 0.5);
      ctx.restore();
    }

    // 3. Sweeping UAV radar scan line + revealed enemy dots (when UAV active and not jammed).
    if (state.uav > 0 && state.jammed <= 0) {
      const sweepAngle = state.uavPhase * Math.PI * 2 - Math.PI * 0.5;
      ctx.save();
      ctx.translate(half, half);
      // Trailing wedge.
      ctx.fillStyle = 'rgba(255, 226, 176, 0.14)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, half * 1.15, sweepAngle - 0.45, sweepAngle);
      ctx.closePath();
      ctx.fill();
      // Crisp leading scan ray.
      ctx.strokeStyle = 'rgba(255, 226, 176, 0.78)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(sweepAngle) * half * 1.15, Math.sin(sweepAngle) * half * 1.15);
      ctx.stroke();
      ctx.restore();

      for (const enemy of state.enemies) {
        const [ex, ez] = toRadar(enemy.x, enemy.z);
        const clampedX = Math.max(6, Math.min(size - 6, ex));
        const clampedZ = Math.max(6, Math.min(size - 6, ez));
        ctx.fillStyle = '#ff4a3d';
        ctx.beginPath();
        ctx.arc(clampedX, clampedZ, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 226, 176, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 4. Unsuppressed enemy gunfire blips (1.8 s fade, hidden when jammed).
    if (state.jammed <= 0) {
      for (const blip of state.blips) {
        const [bx, bz] = toRadar(blip.x, blip.z);
        const clampedX = Math.max(6, Math.min(size - 6, bx));
        const clampedZ = Math.max(6, Math.min(size - 6, bz));
        const pulse = 3.5 + (1 - blip.alpha) * 5.5;
        ctx.strokeStyle = `rgba(255, 74, 61, ${(blip.alpha * 0.75).toFixed(2)})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(clampedX, clampedZ, pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = `rgba(255, 74, 61, ${Math.min(1, blip.alpha * 1.15).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(clampedX, clampedZ, 3.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Teammate directional arrows.
    for (const ally of state.allies) {
      const [ax, az] = toRadar(ally.x, ally.z);
      const clampedX = Math.max(7, Math.min(size - 7, ax));
      const clampedZ = Math.max(7, Math.min(size - 7, az));
      ctx.save();
      ctx.translate(clampedX, clampedZ);
      ctx.rotate(yaw - ally.yaw);
      ctx.fillStyle = ally.team === 2 ? '#ff8a2a' : '#4d94ff';
      ctx.beginPath();
      ctx.moveTo(0, -4.5);
      ctx.lineTo(3.5, 4);
      ctx.lineTo(0, 2);
      ctx.lineTo(-3.5, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 6. North marker on the perimeter so orientation is always clear.
    const [nx, nz] = toRadar(px, pz - MINIMAP_RANGE * 0.88);
    const ndx = nx - half;
    const ndz = nz - half;
    const nScale = Math.min((half - 9) / Math.max(1e-4, Math.abs(ndx)), (half - 9) / Math.max(1e-4, Math.abs(ndz)));
    const nEdgeX = half + ndx * Math.min(1, nScale);
    const nEdgeZ = half + ndz * Math.min(1, nScale);
    ctx.fillStyle = 'rgba(255, 226, 176, 0.85)';
    ctx.font = '700 9px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nEdgeX, nEdgeZ);

    // 7. Local player chevron at centre.
    ctx.save();
    ctx.translate(half, half);
    ctx.fillStyle = '#fbf6ec';
    ctx.strokeStyle = '#0b0c0e';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(0, 2.4);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 8. Enemy Counter-Sweep static-interference overlay.
    if (state.jammed > 0) {
      ctx.fillStyle = 'rgba(11, 12, 14, 0.52)';
      ctx.fillRect(0, 0, size, size);
      const t = Math.floor(state.jammed * 24);
      for (let i = 0; i < 14; i++) {
        const seed = (t * 37 + i * 97) % 1000;
        const y = (seed % (size - 4)) + 2;
        const h = 1 + (seed % 3);
        ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 74, 61, 0.28)' : 'rgba(251, 246, 236, 0.16)';
        ctx.fillRect(0, y, size, h);
      }
    }
  }
}
