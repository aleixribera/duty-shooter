import { hitBody, partCentres, zoneCentre, type HitPose, type HitZone } from './combat/hitboxes';
import { bulletDamage } from './combat/damage';
import { blastDamage, moveGrenade, type Grenade, type GrenadeOutput } from './combat/grenade';
import { smokeAmount, type SmokeCloud } from './combat/smoke';
import { advance, raycastWorld, sightBlocked, solidNormal, solidSpan, type Projectile } from './combat/projectiles';
import { PointGrid } from './grid';
import { fallDamage } from './health';
import { DEG, distance, dot, length, lerpVec, sub, viewDirection, type Vec3 } from './math';
import type { MantleBand } from './movement/mantle';
import { createMoveState, lunge, pmove, type MoveState, type MovementState, type Stance } from './movement/pmove';
import { hashString, noise } from './random';
import { STATS, type WeaponId } from './stats';
import { Button, usercmd, type UserCmd } from './usercmd';
import { bandReach, isStock, type Attachments, type MuzzleId } from './weapon/attachments';
import { DEFAULT_LOADOUT, hasPerk, kitOf, type Loadout, type ThrowableId } from './weapon/loadout';
import {
  canFire,
  createWeaponState,
  currentSpread,
  drawWeapon,
  emptyEvents,
  lowerForGrenade,
  raiseAfterGrenade,
  startHolster,
  swayOffset,
  updateWeapon,
  wantsFire,
  rowOf,
  type ReloadKind,
  type WeaponAction,
  type WeaponState,
} from './weapon/weapon';
import type { Material, Solid, World } from './world';

/** Simulation rate in ticks per second, identical on client and server. */
const TICK_RATE = 60;
/** Length of one tick in seconds. */
export const TICK_SECONDS = 1 / TICK_RATE;

/** Highest and lowest view pitch (radians). */
export const MAX_PITCH = 85 * DEG;
/** Recoil owed back smaller than this (a fiftieth of a degree) comes back in one tick, so the view comes to rest. */
const RECOIL_SETTLED = 0.02 * DEG;

/** What is left of `owed` once the aim has moved by `pulled`: a move against it pays it off, never past nothing; a move with it changes nothing. */
function paid(owed: number, pulled: number): number {
  if (owed > 0 && pulled < 0) return Math.max(0, owed + pulled);
  if (owed < 0 && pulled > 0) return Math.min(0, owed + pulled);
  return owed;
}

export type PlayerId = string;
export type TeamId = number;

/** A practice target: a player-shaped body with hitboxes that takes no input. */
export interface DummyOptions {
  /** Moves back and forth between the spawn position and `to` at `speed` m/s. */
  readonly rail?: { readonly to: Vec3; readonly speed: number };
}

export interface PlayerSpawn {
  readonly id: PlayerId;
  readonly team: TeamId;
  /** Feet position in world space (metres). */
  readonly position: Vec3;
  readonly yaw?: number;
  readonly pitch?: number;
  /** Makes this a range dummy instead of a player. */
  readonly dummy?: DummyOptions;
  /** What the player carries; the default loadout when absent. */
  readonly loadout?: Loadout;
}

export type EntityKind = 'player' | 'dummy';

/** How a seat comes back, when not as fresh as a respawn (a Reboot): its health and frags. */
export interface RespawnOptions {
  readonly health?: number;
  readonly frags?: number;
  readonly tacticals?: number;
}

/** A weapon as it changes hands (`giveWeapon`; nothing in play does since Battle Royale went on loadouts, PLAN 9g): which, and the rounds it carries. */
export interface HeldWeapon {
  readonly id: WeaponId;
  /** Rounds in its magazine. */
  readonly ammo: number;
  /** Rounds left to reload from; absent, unlimited. */
  readonly reserve?: number;
  /** What is on it (ticket 19): a gun keeps its attachments when it changes hands. Absent, stock. */
  readonly attachments?: Attachments;
}

/** What the weapon is doing, as reported in the match outputs. */
export interface WeaponOutput {
  /** The weapon in hand. */
  readonly id: WeaponId;
  /** Which slot it's in: 0 the primary, 1 the secondary. */
  readonly slot: number;
  readonly action: WeaponAction;
  /** Seconds into the current action (draw, reload, inspect, melee). */
  readonly actionTime: number;
  readonly reload: ReloadKind | null;
  readonly ammo: number;
  /** ADS fraction: 0 hipfire, 1 fully aimed. */
  readonly ads: number;
  /** Current spread half-angle in degrees (0 when fully aimed). */
  readonly spread: number;
  /** True when a shot could leave the barrel right now (ready, loaded, not locked by sprint). */
  readonly canFire: boolean;
  /** Index into the recoil pattern of the next shot. */
  readonly shotIndex: number;
  /** Scope sway the aim point drifts by (radians, yaw and pitch); zero without a scope. */
  readonly sway: readonly [number, number];
  /** Rounds left to reload from, for a weapon given with a limited reserve (none in play since PLAN 9g). */
  readonly reserve?: number;
}

/** What the simulation reports about one player after a tick. */
export interface PlayerOutput {
  readonly id: PlayerId;
  readonly team: TeamId;
  readonly kind: EntityKind;
  /** Feet position in world space (metres). */
  readonly position: Vec3;
  /** Velocity in metres per second. */
  readonly velocity: Vec3;
  /** View yaw and pitch, including recoil and flinch. */
  readonly yaw: number;
  readonly pitch: number;
  /** What the player is doing this tick. */
  readonly movement: MovementState;
  /** The mantle height band while mantling, otherwise null. */
  readonly mantle: MantleBand | null;
  /** The stance the player is in or moving into. */
  readonly stance: Stance;
  /** Eye height above the feet (m); eases between stances over their transition times. */
  readonly eyeHeight: number;
  readonly health: number;
  readonly alive: boolean;
  /** Set only on the tick the player lands: how far they fell (m) and the fall damage taken. */
  readonly landing: Landing | null;
  readonly weapon: WeaponOutput;
  readonly loadout: Loadout;
  /** Grenades left this life. */
  readonly grenades: number;
  /** Tacticals left this life (ticket 20). */
  readonly tacticals: number;
  /** A grenade or tactical in hand: cooking (held), or just thrown, and for how long (s); null otherwise. `kind` absent is a frag. */
  readonly grenade: { readonly phase: 'cook' | 'throw'; readonly time: number; readonly kind?: ThrowableId } | null;
  /** Downed: seconds to Bleed-out, and how far a Revive is, 0 to 1. Null while standing or dead. */
  readonly downed: { readonly bleedOut: number; readonly revive: number } | null;
  /** How far this seat has Revived a squadmate, 0 to 1; null while it isn't. */
  readonly reviving: number | null;
}

export interface Landing {
  readonly fallHeight: number;
  readonly damage: number;
}

/** Something that happened during a tick. */
export type SimEvent =
  | {
      readonly type: 'shot';
      readonly shooter: PlayerId;
      readonly weapon: WeaponId;
      readonly origin: Vec3;
      readonly direction: Vec3;
      readonly index: number;
      readonly fraction: number;
      /** Direction of every pellet of a shotgun blast; absent for a bullet. */
      readonly pellets?: readonly Vec3[];
      /** The muzzle device on the gun (ticket 19): a suppressed shot is heard nearer and shows no flash, a compensated one carries farther. */
      readonly muzzle?: MuzzleId;
    }
  | {
      readonly type: 'hit';
      readonly shooter: PlayerId;
      readonly victim: PlayerId;
      readonly zone: HitZone;
      readonly damage: number;
      readonly distance: number;
      readonly point: Vec3;
      readonly killed: boolean;
      readonly cause: 'bullet' | 'melee' | 'grenade';
      /** The weapon that did it. */
      readonly weapon: KillWeapon;
      /** Pellets of one shotgun blast that hit, merged into this one hit; 1 for a bullet or melee. */
      readonly pellets: number;
      /** True when the bullet penetrated at least one solid before hitting the victim. */
      readonly penetrated?: boolean;
      /** True when a single bullet took the victim from full health (100) to 0. */
      readonly oneShot?: boolean;
    }
  | {
      readonly type: 'impact';
      readonly shooter: PlayerId;
      readonly point: Vec3;
      readonly normal: Vec3;
      readonly material: Material;
      /** Where the bullet met the surface: going in, or coming out of a solid it penetrated. */
      readonly side: 'entry' | 'exit';
    }
  /** A bullet went through a prop (a mannequin head). Props never slow a bullet. */
  | { readonly type: 'prop'; readonly shooter: PlayerId; readonly prop: string; readonly point: Vec3; readonly direction: Vec3 }
  /** A breakable glass pane shattered (by bullet, melee, grenade blast, or a player moving/mantling through it). */
  | {
      readonly type: 'glassBreak';
      readonly glass: string;
      readonly point: Vec3;
      readonly normal: Vec3;
      readonly direction: Vec3;
      readonly by: PlayerId | null;
      readonly cause: 'bullet' | 'melee' | 'grenade' | 'body';
    }
  | {
      readonly type: 'kill';
      readonly killer: PlayerId | null;
      readonly victim: PlayerId;
      readonly cause: DamageCause | 'bleedOut' | 'wipe';
      readonly zone: HitZone | null;
      /** The weapon that did it (null for a fall). */
      readonly weapon: KillWeapon | null;
    }
  /** A seat reached 0 health and went Downed rather than dying. */
  | { readonly type: 'down'; readonly attacker: PlayerId | null; readonly victim: PlayerId; readonly cause: DamageCause; readonly zone: HitZone | null; readonly weapon: KillWeapon | null }
  /** A Revive finished: `target` is back on its feet. */
  | { readonly type: 'revive'; readonly reviver: PlayerId; readonly target: PlayerId }
  | { readonly type: 'melee'; readonly attacker: PlayerId; readonly victim: PlayerId | null }
  | { readonly type: 'reload'; readonly player: PlayerId; readonly phase: 'start' | 'addAmmo' | 'cancel'; readonly kind: ReloadKind | null }
  /** A grenade: the pin pulled (cook), thrown, or dropped by a player who died cooking it. */
  | { readonly type: 'grenade'; readonly player: PlayerId; readonly phase: 'cook' | 'throw' | 'drop'; readonly kind?: ThrowableId }
  /** A grenade hit a surface hard enough to hear. */
  | { readonly type: 'bounce'; readonly grenade: number; readonly point: Vec3; readonly speed: number }
  | { readonly type: 'explosion'; readonly grenade: number; readonly thrower: PlayerId; readonly point: Vec3 }
  /** A tactical went off (ticket 20): a smoke's first puff, or a flash's bang. */
  | { readonly type: 'pop'; readonly grenade: number; readonly thrower: PlayerId; readonly point: Vec3; readonly kind: 'smoke' | 'flash' }
  /** A flash reached `player`'s eyes: blinded for `duration` (s), `strength` 0 to 1 by how squarely they looked at it and how near. */
  | { readonly type: 'flashed'; readonly player: PlayerId; readonly by: PlayerId; readonly grenade: number; readonly strength: number; readonly duration: number }
  /** A weapon switch: the player started putting `from` away for `to`. */
  | { readonly type: 'switch'; readonly player: PlayerId; readonly from: WeaponId; readonly to: WeaponId };

/** What can take a seat to 0 health. */
export type DamageCause = 'bullet' | 'melee' | 'fall' | 'grenade' | 'ring';

/** What a kill is credited to: a weapon, or a grenade. */
export type KillWeapon = WeaponId | 'frag';

/** Everything observable about the match after a tick. Plain data. */
export interface TickOutput {
  /** Number of ticks stepped so far; 0 before the first step. */
  readonly tick: number;
  /** Players and dummies in the order they were added. */
  readonly players: readonly PlayerOutput[];
  /** What happened during the tick, in order. */
  readonly events: readonly SimEvent[];
  /** Grenades in flight or on the ground, in the order they were thrown. */
  readonly grenades: readonly GrenadeOutput[];
}

/**
 * Usercmds for one tick, keyed by player. A single usercmd steps the player
 * once. An array steps the player once per usercmd, in order (an empty array
 * leaves the player untouched this tick: the server uses this while a
 * client's usercmds are late). A missing entry means one tick of no input.
 */
export type TickCmds = Readonly<Partial<Record<PlayerId, UserCmd | readonly UserCmd[]>>>;

export interface SimulationOptions {
  /** Whether `attacker` may damage `victim` (friendly fire rules). Defaults to anyone but yourself. */
  readonly canDamage?: (attacker: PlayerInfo, victim: PlayerInfo) => boolean;
  /** Whether a player's own grenade may hurt them now (the server's intermission says no). Defaults to always. */
  readonly selfDamage?: (victim: PlayerInfo) => boolean;
  /** HP a second the ground at `position` takes from whoever stands there (the Ring). Defaults to none. */
  readonly hazard?: (position: Vec3) => number;
  /** Frags a fresh set of weapons comes with; the usual allowance by default. */
  readonly frags?: () => number;
  /** Tacticals a fresh set of weapons comes with; the usual allowance by default. */
  readonly tacticals?: () => number;
  /** Whether `victim` may go Downed at 0 health (Battle Royale with Squads). Defaults to never. */
  readonly downs?: (victim: PlayerInfo) => boolean;
  /**
   * Prediction only (a client's local copy): thrown grenades leave the hand
   * but aren't simulated, since the server's snapshots carry the real ones.
   */
  readonly predictOnly?: boolean;
}

export interface PlayerInfo {
  readonly id: PlayerId;
  readonly team: TeamId;
  readonly kind: EntityKind;
}

/**
 * The full simulation state of one player: everything client prediction
 * needs to resume from a server snapshot. Plain, JSON-safe data.
 */
export interface PlayerState {
  readonly id: PlayerId;
  team: TeamId;
  readonly kind: EntityKind;
  move: MoveState;
  /** The primary's and the secondary's state; each keeps its own magazine across switches. */
  weapons: WeaponState[];
  /** The slot in hand (0 primary, 1 secondary). */
  slot: number;
  loadout: Loadout;
  grenades: number;
  tacticals: number;
  /** Raw usercmd view angles of the last processed usercmd. */
  cmdYaw: number;
  cmdPitch: number;
  /** Recoil and flinch accumulated on top of the usercmd view angles (radians). */
  viewYaw: number;
  viewPitch: number;
  /**
   * The part of that offset owed back to the view (radians): most of each kick and all of a flinch, less what the
   * player's own pull has already paid. It comes back once the gun is quiet (see `#recover`).
   */
  recoilYaw: number;
  recoilPitch: number;
  health: number;
  /** Simulation time (s) of the last damage, for regeneration. */
  lastDamage: number;
  landing: Landing | null;
  /** Simulation time (s) the player died, or null while alive. */
  diedAt: number | null;
  /** Counts respawns, so lag-compensated hits cannot reach a later life. */
  life: number;
  readonly spawn: { readonly position: Vec3; readonly yaw: number };
  readonly dummy: DummyOptions | null;
  /** A grenade in hand: cooking since the weapon clock time `since`, or thrown at `since` while the weapon comes back up. */
  grenade: { phase: 'cook' | 'throw'; since: number; kind?: ThrowableId } | null;
  /** Downed since `since` by `by`, who is credited if it never gets up; `revive` is the squadmate at it, and since when. Health is the Downed pool meanwhile. */
  downed: { since: number; by: PlayerId | null; revive: { by: PlayerId; since: number } | null } | null;
  /** The Downed squadmate this seat is Reviving, and since when. */
  reviving: { target: PlayerId; since: number } | null;
  /** Simulation time (s) until which 5-kill Field Resupply tactical haste is active; absent when inactive. */
  hasteUntil?: number;
}

interface HistoryPose extends HitPose {
  readonly alive: boolean;
  readonly life: number;
}

/** Everyone's hitboxes at one moment, in player order, and the grid that finds them. */
interface Bodies {
  readonly seats: readonly (readonly [PlayerId, HistoryPose])[];
  readonly grid: PointGrid;
}

/** Deep copy of plain data (objects, arrays, primitives). */
function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clone) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = clone(v);
    return out as T;
  }
  return value;
}

/** The usercmds to apply to one player this tick (see {@link TickCmds}). */
function cmdList(sent: UserCmd | readonly UserCmd[] | undefined): readonly (UserCmd | undefined)[] {
  if (sent === undefined) return [undefined];
  return Array.isArray(sent) ? sent : [sent as UserCmd];
}

/** A fresh set of weapons for `loadout`: the primary in hand and drawing, the secondary put away, grenades and tacticals full. */
function arms(loadout: Loadout, frags: number, tacticals: number): Pick<PlayerState, 'weapons' | 'slot' | 'loadout' | 'grenades' | 'tacticals'> {
  return {
    weapons: [createWeaponState(loadout.primary, undefined, kitOf(loadout, 'primary')), createWeaponState(loadout.secondary, undefined, kitOf(loadout, 'secondary'))],
    slot: 0,
    loadout,
    grenades: loadout.grenade ? frags : 0,
    tacticals: loadout.tactical ? tacticals : 0,
  };
}

/** A weapon in hand as it changes hands: its rounds and what is on it. */
function held(w: WeaponState): HeldWeapon {
  return { id: w.id, ammo: w.ammo, ...(w.reserve === undefined ? {} : { reserve: w.reserve }), ...(w.attachments ? { attachments: w.attachments } : {}) };
}

/** Whether Field Resupply tactical haste is currently active on `p`. */
function hasteFactor(p: PlayerState, time: number): number {
  return p.hasteUntil !== undefined && time < p.hasteUntil - 1e-9 ? STATS.score.resupplyHasteSpeed.value : 1;
}

/** How much faster a player's hands are (reloads, draws, putting a gun away): 1, or more with Fast Hands / Field Resupply haste. */
function handSpeed(p: PlayerState, time: number): number {
  return (hasPerk(p.loadout, 'fastHands') ? STATS.perks.fastHands.value : 1) * hasteFactor(p, time);
}

/** The button a thrown thing in hand is held on: the frag's, or the tactical's. */
function throwButton(kind: ThrowableId | undefined): number {
  return kind === 'smoke' || kind === 'flash' ? Button.Tactical : Button.Grenade;
}

/** The weapon in the player's hand. */
function activeWeapon(p: PlayerState): WeaponState {
  return p.weapons[p.slot] as WeaponState;
}

/** Turns -0 into 0 so outputs compare cleanly with deep equality. */
function clean(v: Vec3): Vec3 {
  return [v[0] + 0, v[1] + 0, v[2] + 0];
}

const C = STATS.combat;
const H = STATS.health;
const R = STATS.royale;
export const LAG_WINDOW_TICKS = C.lagCompensationWindow.value * TICK_RATE;
const MELEE_CONE = Math.cos(35 * DEG);
/** How much of the body each hitbox stands for when a blast is partly blocked (relative weights, normalised over the pose's boxes). */
const BLAST_SHARE: Record<HitZone, number> = { head: 0.1, neck: 0.04, upperTorso: 0.26, lowerTorso: 0.2, arm: 0.1, leg: 0.1, foot: 0 };

/** How close the lunge brings the attacker to the target's feet (m). */
const MELEE_STOP = 0.75;
/** No hitbox reaches farther than this from its player's feet on the ground plane (m): a prone soldier's boots are about 1.05 m off. */
const BODY_REACH = 1.5;
/** How far a melee looks for bodies around the attacker's eye (m). */
const MELEE_REACH = STATS.melee.lungeRange.value + STATS.stance.hullHalfWidth.value + BODY_REACH;

/**
 * The fixed-tick, deterministic simulation. Steps one tick at a time from a
 * set of usercmds; the same world, players and cmds always give the same
 * outputs.
 */
export class Simulation {
  #world: World;
  #tick = 0;
  readonly #players = new Map<PlayerId, PlayerState>();
  #projectiles: Projectile[] = [];
  /** Numbers each shotgun blast, so its pellets' hits merge. */
  #nextGroup = 0;
  #grenades: Grenade[] = [];
  #nextGrenade = 0;
  /** Set while stepping in replay: a throw leaves the hand but spawns nothing. */
  #replaying = false;
  readonly #selfDamage: (victim: PlayerInfo) => boolean;
  readonly #predictOnly: boolean;
  #events: SimEvent[] = [];
  /** Hitbox poses after each recent tick, for lag compensation. */
  readonly #history = new Map<number, Map<PlayerId, HistoryPose>>();
  /** This tick's bodies by how many ticks back they stand: a shooter's rewind is the same for each of its shots. */
  readonly #bodies = new Map<number, Bodies>();
  /** The outputs as of the last change; null once something has changed. */
  #output: TickOutput | null = null;
  readonly #canDamage: (attacker: PlayerInfo, victim: PlayerInfo) => boolean;
  readonly #hazard: ((position: Vec3) => number) | null;
  readonly #fragsOption: (() => number) | null;
  readonly #tacticalsOption: (() => number) | null;
  readonly #downs: (victim: PlayerInfo) => boolean;

  constructor(world: World, options: SimulationOptions = {}) {
    this.#world = world;
    this.#canDamage = options.canDamage ?? ((a, v) => a.id !== v.id);
    this.#selfDamage = options.selfDamage ?? (() => true);
    this.#hazard = options.hazard ?? null;
    this.#fragsOption = options.frags ?? null;
    this.#tacticalsOption = options.tacticals ?? null;
    this.#downs = options.downs ?? (() => false);
    this.#predictOnly = options.predictOnly ?? false;
  }

  get world(): World {
    return this.#world;
  }

  /** Moves the simulation to another map, between matches: shots and grenades in flight are gone; players stay put until respawned. */
  setWorld(world: World): void {
    this.#world = world;
    this.#projectiles = [];
    this.#grenades = [];
    this.#history.clear();
    this.#bodies.clear();
    this.#output = null;
  }

  get tick(): number {
    return this.#tick;
  }

  /** Simulation time in seconds. */
  get time(): number {
    return this.#tick * TICK_SECONDS;
  }

  addPlayer(spawn: PlayerSpawn): void {
    if (this.#players.has(spawn.id)) {
      throw new Error(`Player ${spawn.id} is already in the simulation`);
    }
    this.#output = null;
    const yaw = spawn.yaw ?? 0;
    const pitch = spawn.pitch ?? 0;
    this.#players.set(spawn.id, {
      id: spawn.id,
      team: spawn.team,
      kind: spawn.dummy ? 'dummy' : 'player',
      move: createMoveState(spawn.position, yaw),
      ...arms(spawn.loadout ?? DEFAULT_LOADOUT, this.#frags(), this.#tacticals()),
      cmdYaw: yaw,
      cmdPitch: pitch,
      viewYaw: 0,
      viewPitch: 0,
      recoilYaw: 0,
      recoilPitch: 0,
      health: H.max.value,
      lastDamage: -1e9,
      landing: null,
      diedAt: null,
      life: 0,
      spawn: { position: spawn.position, yaw },
      dummy: spawn.dummy ?? null,
      grenade: null,
      downed: null,
      reviving: null,
    });
  }

  /** Moves a player to another team (team modes rebalance at match start). */
  setTeam(id: PlayerId, team: TeamId): void {
    const p = this.#players.get(id);
    if (p) p.team = team;
    this.#output = null;
  }

  removePlayer(id: PlayerId): void {
    const p = this.#players.get(id);
    if (p) this.#stopRevive(p);
    this.#players.delete(id);
    this.#output = null;
  }

  has(id: PlayerId): boolean {
    return this.#players.has(id);
  }

  /**
   * Brings a player back to life at full health with fresh weapons (the
   * primary drawn), at `position`, carrying `loadout` (or the last one).
   */
  respawn(id: PlayerId, position: Vec3, yaw: number, loadout?: Loadout, options: RespawnOptions = {}): void {
    const p = this.#players.get(id);
    if (!p) throw new Error(`No player ${id}`);
    p.move = createMoveState(position, yaw);
    Object.assign(p, arms(loadout ?? p.loadout, options.frags ?? this.#frags(), options.tacticals ?? this.#tacticals()));
    p.grenade = null;
    this.#stopRevive(p);
    p.downed = null;
    p.viewYaw = 0;
    p.viewPitch = 0;
    p.recoilYaw = 0;
    p.recoilPitch = 0;
    p.cmdYaw = yaw;
    p.cmdPitch = 0;
    p.health = Math.min(H.max.value, options.health ?? H.max.value);
    p.lastDamage = options.health === undefined ? -1e9 : this.time;
    p.diedAt = null;
    p.landing = null;
    delete p.hasteUntil;
    p.life += 1;
    this.#output = null;
  }

  /** Re-arms a player where they stand (the range's loadout station): fresh weapons, the primary drawing. */
  equip(id: PlayerId, loadout: Loadout): void {
    const p = this.#players.get(id);
    if (!p) throw new Error(`No player ${id}`);
    Object.assign(p, arms(loadout, this.#frags(), this.#tacticals()));
    p.grenade = null;
    this.#output = null;
  }

  /**
   * A Supply Drop's resupply: frags and tacticals back up to what a fresh set
   * of weapons comes with in this match (never fewer than held), and full
   * health. The guns, whose reserves are unlimited, stay as they are.
   */
  resupply(id: PlayerId): void {
    const p = this.#players.get(id);
    if (!p || p.diedAt !== null || p.downed) return;
    if (p.loadout.grenade) p.grenades = Math.max(p.grenades, this.#frags());
    if (p.loadout.tactical) p.tacticals = Math.max(p.tacticals, this.#tacticals());
    p.health = H.max.value;
    this.#output = null;
  }

  /**
   * 5-kill Field Resupply: refills frags and tacticals to the match allowance
   * and grants tactical haste (faster reload & sprint-to-fire recovery) for `hasteSeconds`.
   */
  fieldResupply(id: PlayerId, hasteSeconds = STATS.score.resupplyHasteDuration.value): void {
    const p = this.#players.get(id);
    if (!p || p.diedAt !== null || p.downed) return;
    if (p.loadout.grenade) p.grenades = Math.max(p.grenades, this.#frags());
    if (p.loadout.tactical) p.tacticals = Math.max(p.tacticals, this.#tacticals());
    p.hasteUntil = Math.max(p.hasteUntil ?? 0, this.time + hasteSeconds);
    this.#output = null;
  }

  /**
   * Puts `weapon` in a player's primary slot and in their hands, drawing; the
   * secondary and grenades stay as they are. Returns the primary it replaced,
   * as it was, or null for no such player.
   */
  giveWeapon(id: PlayerId, weapon: HeldWeapon): HeldWeapon | null {
    const p = this.#players.get(id);
    if (!p) return null;
    const old = p.weapons[0]!;
    const fresh = createWeaponState(weapon.id, weapon.reserve, weapon.attachments);
    fresh.ammo = Math.min(weapon.ammo, fresh.ammo);
    const clock = activeWeapon(p).clock;
    drawWeapon(fresh, clock, activeWeapon(p).prevButtons);
    p.weapons[0] = fresh;
    if (p.slot !== 0) p.slot = 0;
    p.grenade = null;
    const { primary: _, ...secondary } = p.loadout.attachments ?? {};
    const attachments = isStock(weapon.attachments) ? secondary : { ...secondary, primary: weapon.attachments! };
    p.loadout = { ...p.loadout, primary: weapon.id, attachments };
    this.#output = null;
    return held(old);
  }

  /** A player's primary as it is now, or null for no such player. */
  primary(id: PlayerId): HeldWeapon | null {
    const w = this.#players.get(id)?.weapons[0];
    return w ? held(w) : null;
  }

  /** The full state of a player, deep-copied, for client prediction. */
  playerState(id: PlayerId): PlayerState | null {
    const p = this.#players.get(id);
    return p ? clone(p) : null;
  }

  /** {@link playerState} without the copy, for a reader that keeps nothing and changes nothing: a client's snapshot, packed at once. */
  playerStateView(id: PlayerId): Readonly<PlayerState> | null {
    return this.#players.get(id) ?? null;
  }

  /** When a player died, or null while alive (or unknown): what {@link playerState} says, without the copy. */
  diedAt(id: PlayerId): number | null {
    return this.#players.get(id)?.diedAt ?? null;
  }

  /** Replaces a player's full state (adding the player if needed), e.g. from a server snapshot. */
  setPlayerState(state: PlayerState): void {
    this.#players.set(state.id, clone(state));
    this.#output = null;
  }

  /** Hitbox pose of a player, as of the last step. */
  pose(id: PlayerId): HitPose | null {
    const p = this.#players.get(id);
    return p ? this.#poseOf(p) : null;
  }

  /** Moves the tick counter, e.g. to line client prediction up with the server's tick. */
  setTick(tick: number): void {
    this.#tick = tick;
    this.#output = null;
  }

  /**
   * Advances the simulation by one tick and returns the resulting outputs.
   * With `replay`, only players move and their weapons run: no projectiles,
   * melee, regeneration, history or events. Client prediction uses it to
   * re-apply usercmds the server has not acknowledged yet.
   */
  step(cmds: TickCmds = {}, options: { readonly replay?: boolean } = {}): TickOutput {
    this.#events = [];
    this.#tick += 1;
    if (options.replay) {
      this.#replaying = true;
      for (const player of this.#players.values()) {
        if (player.dummy) continue;
        for (const cmd of cmdList(cmds[player.id])) this.#stepPlayer(player, cmd, [], []);
      }
      this.#replaying = false;
      this.#events = [];
      this.#output = null;
      return this.output();
    }
    const spawned: Projectile[] = [];
    const melees: { attacker: PlayerState; rewind: number }[] = [];
    for (const player of this.#players.values()) {
      player.landing = null;
      if (player.dummy) {
        this.#stepDummy(player);
        continue;
      }
      for (const cmd of cmdList(cmds[player.id])) this.#stepPlayer(player, cmd, spawned, melees);
    }
    this.#hurtByHazard();
    this.#regenerate();
    this.#record();
    for (const m of melees) this.#resolveMelee(m.attacker, m.rewind);
    this.#projectiles.push(...spawned);
    this.#stepProjectiles();
    this.#stepGrenades();
    if (!this.#predictOnly) {
      this.#stepDowned();
      this.#stepRevives();
    }
    this.#output = null;
    return this.output();
  }

  /** Restores all breakable glass panes intact (called on new round or match). */
  resetGlass(): void {
    this.world.glass.reset();
  }

  /** Shatters a breakable glass solid if intact, clearing its collision/bullet obstruction and emitting `glassBreak`. */
  #breakGlass(index: number, point: Vec3, normal: Vec3, direction: Vec3, by: PlayerId | null, cause: 'bullet' | 'melee' | 'grenade' | 'body'): boolean {
    const id = this.world.glass.ids.get(index);
    if (!id || !this.world.glass.break(index)) return false;
    this.#events.push({ type: 'glassBreak', glass: id, point, normal, direction, by, cause });
    return true;
  }

  /** Shatters any breakable glass pane the player is actively moving or mantling into, before `pmove` blocks on it. */
  #breakTouchedGlass(player: PlayerState, cmd: UserCmd, yaw: number): void {
    if (this.world.glass.ids.size === 0) return;
    const pos = player.move.position;
    const vel = player.move.velocity;
    const moving = Math.abs(cmd.forward) > 0.1 || Math.abs(cmd.right) > 0.1 || Math.hypot(vel[0], vel[2]) > 0.4 || player.move.movement === 'mantle';
    if (!moving) return;
    const hw = STATS.stance.hullHalfWidth.value;
    const reach = hw + 0.22;
    const minY = pos[1] + 0.12;
    const maxY = pos[1] + player.move.eyeHeight + 0.18;
    const fwd = viewDirection(yaw, 0);
    const moveDir: Vec3 = Math.hypot(vel[0], vel[2]) > 0.4
      ? [vel[0] / Math.hypot(vel[0], vel[2]), 0, vel[2] / Math.hypot(vel[0], vel[2])]
      : [fwd[0] * cmd.forward - fwd[2] * cmd.right, 0, fwd[2] * cmd.forward + fwd[0] * cmd.right];
    const mLen = Math.hypot(moveDir[0], moveDir[2]) || 1;
    const dir: Vec3 = [moveDir[0] / mLen, 0, moveDir[2] / mLen];
    const probeX = pos[0] + dir[0] * 0.18;
    const probeZ = pos[2] + dir[2] * 0.18;
    for (const index of this.world.movement.inRect(probeX - reach, probeZ - reach, probeX + reach, probeZ + reach)) {
      if (!this.world.glass.ids.has(index)) continue;
      const s = this.world.solids[index] as Solid;
      if (s.max[1] < minY || s.min[1] > maxY) continue;
      if (probeX + reach < s.min[0] || probeX - reach > s.max[0] || probeZ + reach < s.min[2] || probeZ - reach > s.max[2]) continue;
      const cx = Math.max(s.min[0], Math.min(s.max[0], pos[0]));
      const cy = Math.max(s.min[1], Math.min(s.max[1], pos[1] + player.move.eyeHeight * 0.65));
      const cz = Math.max(s.min[2], Math.min(s.max[2], pos[2]));
      const point: Vec3 = [cx, cy, cz];
      this.#breakGlass(index, point, solidNormal(s, point), dir, player.id, 'body');
    }
  }

  /** Shatters breakable glass panes within a frag grenade's blast radius. */
  #shatterGlassInBlast(point: Vec3, thrower: PlayerId): void {
    if (this.world.glass.ids.size === 0) return;
    const r = STATS.grenade.radius.value;
    const candidates = this.world.bullets.inRect(point[0] - r, point[2] - r, point[0] + r, point[2] + r);
    for (const index of candidates) {
      if (!this.world.glass.ids.has(index)) continue;
      const s = this.world.solids[index] as Solid;
      const centre: Vec3 = [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2, (s.min[2] + s.max[2]) / 2];
      const delta = sub(centre, point);
      const d = length(delta);
      if (d > r) continue;
      if (d > 1.5 && sightBlocked(this.world, point, centre)) continue;
      const dir: Vec3 = d > 1e-5 ? [delta[0] / d, delta[1] / d, delta[2] / d] : [0, 1, 0];
      this.#breakGlass(index, centre, solidNormal(s, centre), dir, thrower, 'grenade');
    }
  }

  #stepPlayer(player: PlayerState, sent: UserCmd | undefined, spawned: Projectile[], melees: { attacker: PlayerState; rewind: number }[]): void {
    const alive = player.health > 0;
    // No usercmd means no input; the view keeps its last angles. A dead player's input is ignored apart from the view.
    let cmd = sent && alive ? sent : usercmd({ yaw: sent?.yaw ?? player.cmdYaw, pitch: sent?.pitch ?? player.cmdPitch });
    // Downed: on the ground, crawling and looking, and nothing else. Reviving: knelt beside them, hands busy.
    if (player.downed) cmd = { ...cmd, buttons: Button.Prone, firePresses: [] };
    else if (player.reviving) cmd = { ...cmd, buttons: (cmd.buttons & Button.Use) | Button.Crouch, firePresses: [] };
    // Nor does a click kept from just before (a semi-automatic's) go off in those hands.
    if (player.downed || player.reviving) player.weapons[player.slot]!.pressAt = null;
    // How far the player's own hand moved the aim this tick: a pull against the kick pays the recoil off.
    const pulledYaw = cmd.yaw - player.cmdYaw;
    const pulledPitch = cmd.pitch - player.cmdPitch;
    player.cmdYaw = cmd.yaw;
    player.cmdPitch = cmd.pitch;
    let weapon = activeWeapon(player);
    this.#recover(player, weapon, pulledYaw, pulledPitch);
    // Firing breaks a sprint (the sprint-to-fire time then applies).
    if (wantsFire(cmd) && weapon.action === 'ready') {
      cmd = { ...cmd, buttons: cmd.buttons & ~Button.Sprint };
    }
    const view = this.#viewAngles(player);
    if (alive && !player.downed) this.#breakTouchedGlass(player, cmd, view.yaw);
    pmove(player.move, { ...cmd, yaw: view.yaw, pitch: view.pitch }, this.world, TICK_SECONDS, rowOf(weapon).handling.moveSpeed.value);
    const fell = player.move.landedFrom;
    if (fell !== null) {
      const damage = alive && !player.downed ? fallDamage(fell) : 0;
      player.landing = { fallHeight: fell, damage };
      if (damage > 0) this.#damage(player, damage, null, 'fall', null, null);
    }

    // The switch press puts the weapon in hand away; the other comes up once it's holstered.
    const events = emptyEvents();
    const other = player.weapons[1 - player.slot];
    const switchPress = (cmd.buttons & Button.SwitchWeapon) !== 0 && (weapon.prevButtons & Button.SwitchWeapon) === 0;
    const grenadePress = (cmd.buttons & Button.Grenade) !== 0 && (weapon.prevButtons & Button.Grenade) === 0;
    const tacticalPress = (cmd.buttons & Button.Tactical) !== 0 && (weapon.prevButtons & Button.Tactical) === 0;
    const free = player.health > 0 && !player.downed && weapon.action !== 'holster' && weapon.action !== 'melee' && weapon.action !== 'grenade' && player.move.movement !== 'mantle' && player.move.movement !== 'ladder';
    const tactical = player.loadout.tactical ?? null;
    if (grenadePress && free && player.grenades > 0 && player.grenade === null) {
      lowerForGrenade(weapon, events);
      player.grenade = { phase: 'cook', since: weapon.clock };
      this.#events.push({ type: 'grenade', player: player.id, phase: 'cook' });
    } else if (tacticalPress && free && tactical && player.tacticals > 0 && player.grenade === null) {
      // A tactical comes out as a frag does, but its fuse is lit only as it leaves the hand.
      lowerForGrenade(weapon, events);
      player.grenade = { phase: 'cook', since: weapon.clock, kind: tactical };
      this.#events.push({ type: 'grenade', player: player.id, phase: 'cook', kind: tactical });
    } else if (switchPress && other && free) {
      startHolster(weapon, events);
      this.#events.push({ type: 'switch', player: player.id, from: weapon.id, to: other.id });
    }
    const w = updateWeapon(
      weapon,
      cmd,
      {
        movement: player.move.movement,
        horizontalSpeed: Math.hypot(player.move.velocity[0], player.move.velocity[2]),
        // A weapon in the hand of a Downed seat stops where it is, as a dead one's does.
        alive: player.health > 0 && !player.downed,
        seed: hashString(player.id) + player.slot,
        hands: handSpeed(player, this.time),
        sprintRecovery: hasteFactor(player, this.time),
      },
      TICK_SECONDS,
      events,
    );
    if (w.reloadStarted) this.#events.push({ type: 'reload', player: player.id, phase: 'start', kind: w.reloadStarted });
    if (w.ammoAdded) this.#events.push({ type: 'reload', player: player.id, phase: 'addAmmo', kind: weapon.reload ?? null });
    if (w.reloadCancelled) this.#events.push({ type: 'reload', player: player.id, phase: 'cancel', kind: null });
    this.#handleGrenade(player, weapon, cmd);
    if (w.holstered && other) {
      player.slot = 1 - player.slot;
      drawWeapon(other, weapon.clock, cmd.buttons);
      weapon = other;
    }

    const rewind = cmd.viewTick === undefined ? 0 : Math.min(LAG_WINDOW_TICKS, Math.max(0, this.#tick - cmd.viewTick));
    if (w.melee) melees.push({ attacker: player, rewind });
    const eye: Vec3 = [player.move.position[0], player.move.position[1] + player.move.eyeHeight, player.move.position[2]];
    const row = rowOf(weapon);
    const muzzle = weapon.attachments?.muzzle;
    const reach = bandReach(muzzle);
    for (const shot of w.shots) {
      const aim = this.#viewAngles(player);
      const direction = viewDirection(aim.yaw + shot.spreadYaw, aim.pitch + shot.spreadPitch);
      const speed = row.handling.muzzleVelocity.value;
      const group = shot.projectiles.length > 1 ? this.#nextGroup++ : null;
      for (const [yaw, pitch] of shot.projectiles) {
        const d = viewDirection(aim.yaw + yaw, aim.pitch + pitch);
        spawned.push({
          shooter: player.id,
          weapon: weapon.id,
          group,
          origin: eye,
          position: eye,
          velocity: [d[0] * speed, d[1] * speed, d[2] * speed],
          rewind,
          pending: (1 - shot.fraction) * TICK_SECONDS,
          budget: STATS.penetration.budget.value * row.damage.penetration.value,
          damageScale: 1,
          ...(reach === 1 ? {} : { reach }),
          passed: [],
        });
      }
      const pellets = group === null ? {} : { pellets: shot.projectiles.map(([yaw, pitch]) => viewDirection(aim.yaw + yaw, aim.pitch + pitch)) };
      this.#events.push({ type: 'shot', shooter: player.id, weapon: weapon.id, origin: eye, direction, index: shot.index, fraction: shot.fraction, ...pellets, ...(muzzle ? { muzzle } : {}) });
      // Recoil kicks the view after the shot leaves.
      player.viewYaw += shot.kickYaw;
      player.viewPitch += shot.kickPitch;
      const back = row.accuracy.recoilReturn.value;
      player.recoilYaw += shot.kickYaw * back;
      player.recoilPitch += shot.kickPitch * back;
    }
  }

  /**
   * Recoil that returns. Part of every kick, and all of a flinch, is owed back to the view. The player's own
   * pull against it pays that off, so what a hand has already brought down doesn't come down twice; and once the
   * weapon in hand has been quiet for its delay, what is still owed eases back out of the view.
   */
  #recover(player: PlayerState, weapon: WeaponState, pulledYaw: number, pulledPitch: number): void {
    if (player.recoilYaw === 0 && player.recoilPitch === 0) return;
    player.recoilYaw = paid(player.recoilYaw, pulledYaw);
    player.recoilPitch = paid(player.recoilPitch, pulledPitch);
    const a = rowOf(weapon).accuracy;
    if (weapon.clock - weapon.lastShot < a.recoilReturnDelay.value - 1e-9) return;
    const share = 1 - Math.exp(-TICK_SECONDS / a.recoilReturnTime.value);
    const yaw = Math.abs(player.recoilYaw) < RECOIL_SETTLED ? player.recoilYaw : player.recoilYaw * share;
    const pitch = Math.abs(player.recoilPitch) < RECOIL_SETTLED ? player.recoilPitch : player.recoilPitch * share;
    player.viewYaw -= yaw;
    player.recoilYaw -= yaw;
    player.viewPitch -= pitch;
    player.recoilPitch -= pitch;
  }

  /** A grenade in hand: thrown on release, or blown up in the hand when the fuse runs out; then the weapon comes back up. */
  #handleGrenade(player: PlayerState, weapon: WeaponState, cmd: UserCmd): void {
    const g = player.grenade;
    if (!g) return;
    const held = weapon.clock - g.since;
    if (g.phase === 'cook') {
      // A frag cooked to the end of its fuse goes off in the hand; a tactical's fuse isn't lit until it's thrown.
      if (g.kind === undefined && held >= STATS.grenade.fuse.value - 1e-9) this.#release(player, 'drop');
      else if ((cmd.buttons & throwButton(g.kind)) === 0) this.#release(player, 'throw');
    } else if (held >= STATS.grenade.throwTime.value / handSpeed(player, this.time) - 1e-9) {
      player.grenade = null;
      raiseAfterGrenade(weapon);
    }
  }

  /** The cooked grenade leaves the hand: thrown along the view, or dropped where the player stands, its fuse still running. */
  #release(player: PlayerState, how: 'throw' | 'drop'): void {
    const g = player.grenade;
    if (!g || g.phase !== 'cook') return;
    const weapon = activeWeapon(player);
    const kind = g.kind;
    const fuse = kind === 'smoke' ? STATS.tactical.smoke.fuse.value : kind === 'flash' ? STATS.tactical.flash.fuse.value : Math.max(0, STATS.grenade.fuse.value - (weapon.clock - g.since));
    if (kind) player.tacticals -= 1;
    else player.grenades -= 1;
    player.grenade = kind ? { phase: 'throw', since: weapon.clock, kind } : { phase: 'throw', since: weapon.clock };
    if (how === 'drop' && (player.health <= 0 || player.downed)) player.grenade = null;
    this.#events.push(kind ? { type: 'grenade', player: player.id, phase: how, kind } : { type: 'grenade', player: player.id, phase: how });
    if (this.#replaying || this.#predictOnly) return;
    const eye: Vec3 = [player.move.position[0], player.move.position[1] + player.move.eyeHeight, player.move.position[2]];
    const view = this.#viewAngles(player);
    const speed = how === 'throw' ? STATS.grenade.throwSpeed.value : 0;
    const d = viewDirection(view.yaw, view.pitch + STATS.grenade.throwLift.value * DEG);
    const v = player.move.velocity;
    this.#grenades.push({
      id: this.#nextGrenade++,
      ...(kind ? { kind } : {}),
      thrower: player.id,
      team: player.team,
      position: how === 'throw' ? eye : [player.move.position[0], player.move.position[1] + 0.1, player.move.position[2]],
      velocity: [d[0] * speed + v[0], d[1] * speed + Math.max(0, v[1]), d[2] * speed + v[2]],
      explodeAt: this.time + fuse,
      resting: false,
    });
  }

  #stepGrenades(): void {
    const live: Grenade[] = [];
    const clouds: SmokeCloud[] = [];
    for (const g of this.#grenades) {
      if (g.popped !== undefined) {
        // A smoke lying smoking: it rolls on to rest, its cloud over it, and goes when the cloud has.
        if (this.time > g.popped && smokeAmount({ popped: g.popped }, this.time) <= 0) continue;
        moveGrenade(g, this.world, TICK_SECONDS);
        live.push(g);
        clouds.push({ id: g.id, at: g.position, popped: g.popped });
        continue;
      }
      if (this.time >= g.explodeAt - 1e-9) {
        if (g.kind === 'smoke') {
          g.popped = this.time;
          this.#events.push({ type: 'pop', grenade: g.id, thrower: g.thrower, point: g.position, kind: 'smoke' });
          live.push(g);
          clouds.push({ id: g.id, at: g.position, popped: g.popped });
        } else if (g.kind === 'flash') this.#flash(g);
        else this.#explode(g);
        continue;
      }
      const impact = moveGrenade(g, this.world, TICK_SECONDS);
      if (impact > 2) this.#events.push({ type: 'bounce', grenade: g.id, point: g.position, speed: impact });
      live.push(g);
    }
    this.#grenades = live;
    // The world's smoke is what bots see by: only the simulation that runs the grenades keeps it (a page's prediction has none).
    if (!this.#predictOnly) this.world.smoke?.set(clouds, this.time);
  }

  /**
   * A flash goes off (ticket 20): everyone it may hurt, and its thrower, whose
   * eyes it reaches within its range (no wall or smoke between) is blinded, the
   * longer the more squarely they looked at it and the nearer they stood. A
   * Blast Vest shortens it. The simulation only says who and how long: a page
   * whites out its own view, a bot stops seeing.
   */
  #flash(g: Grenade): void {
    const F = STATS.tactical.flash;
    const point: Vec3 = [g.position[0], g.position[1] + 0.05, g.position[2]];
    this.#events.push({ type: 'pop', grenade: g.id, thrower: g.thrower, point, kind: 'flash' });
    const thrower: PlayerInfo = { id: g.thrower, team: g.team, kind: 'player' };
    for (const p of this.#players.values()) {
      if (p.health <= 0 || p.dummy) continue;
      if (p.id !== g.thrower && !this.#canDamage(thrower, p)) continue;
      const eye: Vec3 = [p.move.position[0], p.move.position[1] + p.move.eyeHeight, p.move.position[2]];
      const to = sub(point, eye);
      const d = length(to);
      if (d >= F.range.value || raycastWorld(this.world, point, eye) || this.world.smoke?.hides(point, eye)) continue;
      const aim = this.#viewAngles(p);
      const facing = d > 1e-6 ? dot(viewDirection(aim.yaw, aim.pitch), [to[0] / d, to[1] / d, to[2] / d]) : 1;
      // Looked at, it fills the eye; from the side it still dazzles; behind, only the glare off what's in front.
      const t = Math.max(0, Math.min(1, (facing + 0.4) / 1.15));
      const look = 0.2 + 0.8 * t * t * (3 - 2 * t);
      const strength = look * (1 - (d / F.range.value) ** 2);
      if (strength < 0.05) continue;
      const vest = hasPerk(p.loadout, 'blastVest') ? STATS.perks.blastVestFlash.value : 1;
      const duration = (F.shortest.value + (F.longest.value - F.shortest.value) * strength) * vest;
      this.#events.push({ type: 'flashed', player: p.id, by: g.thrower, grenade: g.id, strength, duration });
    }
  }

  /**
   * The blast: each player takes the damage for the distance to the
   * nearest part of their body the blast can reach, less the share of the
   * body behind anything that blocks bullets (a player shielded entirely
   * takes nothing). The thrower's own grenade hurts them; teammates are
   * spared as for bullets.
   */
  #explode(g: Grenade): void {
    const point: Vec3 = [g.position[0], g.position[1] + 0.05, g.position[2]];
    this.#events.push({ type: 'explosion', grenade: g.id, thrower: g.thrower, point });
    this.#shatterGlassInBlast(point, g.thrower);
    const thrower: PlayerInfo = { id: g.thrower, team: g.team, kind: 'player' };
    const bodies = this.#bodiesAt(0);
    // Bodies stand as the tick's moves left them; a melee's lunge may have carried one on a little since.
    for (const i of bodies.grid.around(point[0], point[2], STATS.grenade.radius.value + BODY_REACH + STATS.melee.lungeRange.value)) {
      const victim = this.#players.get((bodies.seats[i] as readonly [PlayerId, HistoryPose])[0]);
      if (!victim || victim.health <= 0) continue;
      const own = victim.id === g.thrower;
      if (own ? !this.#selfDamage(victim) : !this.#canDamage(thrower, victim)) continue;
      let nearest: { zone: HitZone; distance: number; centre: Vec3 } | null = null;
      let exposed = 0;
      let whole = 0;
      for (const { zone, centre } of partCentres(this.#poseOf(victim))) {
        whole += BLAST_SHARE[zone];
        const d = distance(point, centre);
        if (d >= STATS.grenade.radius.value || raycastWorld(this.world, point, centre)) continue;
        exposed += BLAST_SHARE[zone];
        if (!nearest || d < nearest.distance) nearest = { zone, distance: d, centre };
      }
      if (!nearest) continue;
      const vest = hasPerk(victim.loadout, 'blastVest') ? STATS.perks.blastVest.value : 1;
      const damage = blastDamage(nearest.distance) * (exposed / whole) * vest;
      const landed = this.#landed(victim, damage);
      const killed = this.#damage(victim, damage, g.thrower, 'grenade', nearest.zone, 'frag');
      this.#events.push({ type: 'hit', shooter: g.thrower, victim: victim.id, zone: nearest.zone, damage: landed, distance: nearest.distance, point: nearest.centre, killed, cause: 'grenade', weapon: 'frag', pellets: 1 });
      this.#flinch(victim);
    }
  }

  /** View angles: usercmd angles plus recoil and flinch, with pitch clamped (the excess is dropped from the offset). */
  #viewAngles(p: PlayerState): { yaw: number; pitch: number } {
    const raw = p.cmdPitch + p.viewPitch;
    const pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, raw));
    if (pitch !== raw) {
      p.viewPitch = pitch - p.cmdPitch;
      // What the limit took off the view is not owed back either.
      p.recoilPitch = paid(p.recoilPitch, pitch - raw);
    }
    return { yaw: p.cmdYaw + p.viewYaw, pitch };
  }

  #stepDummy(d: PlayerState): void {
    const rail = d.dummy?.rail;
    const time = this.time;
    if (d.health <= 0) {
      if (d.diedAt !== null && time - d.diedAt >= C.dummyResetDelay.value - 1e-9) {
        this.respawn(d.id, d.spawn.position, d.spawn.yaw);
      }
      d.move.velocity = [0, 0, 0];
      return;
    }
    if (!rail) return;
    const length = distance(d.spawn.position, rail.to);
    const period = (2 * length) / rail.speed;
    const phase = (time % period) / period;
    const f = phase < 0.5 ? phase * 2 : 2 - phase * 2;
    const next = lerpVec(d.spawn.position, rail.to, f);
    d.move.velocity = [(next[0] - d.move.position[0]) / TICK_SECONDS, 0, (next[2] - d.move.position[2]) / TICK_SECONDS];
    d.move.position = next;
    d.move.movement = rail.speed > STATS.movement.walkSpeed.value + 1e-6 ? 'sprint' : 'walk';
  }

  /** What the mode's hazard takes this tick. A blow like any other, so it holds regeneration back too. */
  #hurtByHazard(): void {
    if (!this.#hazard) return;
    for (const p of this.#players.values()) {
      if (p.dummy || p.health <= 0 || p.downed) continue;
      const rate = this.#hazard(p.move.position);
      if (rate > 0) this.#damage(p, rate * TICK_SECONDS, null, 'ring', null, null);
    }
  }

  /** Frags a fresh set of weapons comes with. */
  #frags(): number {
    return this.#fragsOption?.() ?? STATS.grenade.perLife.value;
  }

  /** Tacticals a fresh set of weapons comes with. */
  #tacticals(): number {
    return this.#tacticalsOption?.() ?? STATS.tactical.perLife.value;
  }

  /** Health regenerates to full over the regen duration, starting the regen delay after the last damage. */
  #regenerate(): void {
    const time = this.time;
    const max = H.max.value;
    for (const p of this.#players.values()) {
      if (p.health <= 0 || p.health >= max || p.downed) continue;
      if (time - p.lastDamage >= H.regenDelay.value - 1e-9) {
        p.health = Math.min(max, p.health + (max / H.regenDuration.value) * TICK_SECONDS);
      }
    }
  }

  #poseOf(p: PlayerState): HistoryPose {
    return {
      position: p.move.position,
      yaw: p.cmdYaw + p.viewYaw,
      stance: p.move.stance,
      eyeHeight: p.move.eyeHeight,
      alive: p.health > 0,
      life: p.life,
    };
  }

  #record(): void {
    const poses = new Map<PlayerId, HistoryPose>();
    for (const p of this.#players.values()) poses.set(p.id, this.#poseOf(p));
    this.#history.set(this.#tick, poses);
    this.#history.delete(this.#tick - Math.ceil(LAG_WINDOW_TICKS) - 2);
    this.#bodies.clear();
  }

  /** Everyone's hitboxes `rewind` ticks ago, built once a tick however many shots ask. */
  #bodiesAt(rewind: number): Bodies {
    let bodies = this.#bodies.get(rewind);
    if (!bodies) {
      const seats = [...this.#posesAt(rewind)];
      bodies = { seats, grid: new PointGrid(seats.map(([, pose]) => pose.position)) };
      this.#bodies.set(rewind, bodies);
    }
    return bodies;
  }

  /** The hitbox pose of every player `rewind` ticks ago (fractional ticks interpolate). */
  #posesAt(rewind: number): Map<PlayerId, HistoryPose> {
    const at = this.#tick - rewind;
    const lo = Math.floor(at);
    const f = at - lo;
    const a = this.#history.get(lo);
    const b = this.#history.get(lo + 1);
    if (!a) return this.#history.get(this.#tick) ?? new Map();
    if (!b || f < 1e-9) return a;
    const out = new Map<PlayerId, HistoryPose>();
    for (const [id, pa] of a) {
      const pb = b.get(id);
      if (!pb) {
        out.set(id, pa);
        continue;
      }
      out.set(id, {
        position: lerpVec(pa.position, pb.position, f),
        yaw: pa.yaw + (pb.yaw - pa.yaw) * f,
        eyeHeight: pa.eyeHeight + (pb.eyeHeight - pa.eyeHeight) * f,
        stance: f < 0.5 ? pa.stance : pb.stance,
        alive: pa.alive && pb.alive && pa.life === pb.life,
        life: pa.life,
      });
    }
    return out;
  }

  #stepProjectiles(): void {
    const maxRange = STATS.weapon.projectileMaxRange.value;
    const next: Projectile[] = [];
    const blasts = new Map<string, { p: Projectile; victim: PlayerState; zone: HitZone; best: number; damage: number; distance: number; point: Vec3; pellets: number; penetrated: boolean }>();
    for (const p of this.#projectiles) {
      const seconds = p.pending;
      p.pending = TICK_SECONDS;
      const { from, to, velocity } = advance(p, seconds);
      let body: { victim: PlayerState; zone: HitZone; t: number } | null = null;
      const shooter = this.#players.get(p.shooter);
      const bodies = this.#bodiesAt(p.rewind);
      const near = bodies.grid.within(Math.min(from[0], to[0]) - BODY_REACH, Math.min(from[2], to[2]) - BODY_REACH, Math.max(from[0], to[0]) + BODY_REACH, Math.max(from[2], to[2]) + BODY_REACH);
      for (const i of near) {
        const [id, pose] = bodies.seats[i] as readonly [PlayerId, HistoryPose];
        const victim = this.#players.get(id);
        if (!victim || id === p.shooter || !pose.alive || pose.life !== victim.life || victim.health <= 0) continue;
        if (shooter && !this.#canDamage(shooter, victim)) continue;
        const hit = hitBody(pose, from, to);
        if (hit && (!body || hit.t < body.t)) body = { victim, zone: hit.zone, t: hit.t };
      }
      const stopped = this.#traceWorld(p, from, to, body?.t ?? Infinity);
      if (body && (stopped === null || body.t <= stopped)) {
        const point = lerpVec(from, to, body.t);
        const dist = distance(p.origin, point);
        // A suppressed gun's bands end nearer: a hit at `dist` does what a stock one does `dist / reach` away.
        const damage = bulletDamage(dist / (p.reach ?? 1), body.zone, p.weapon) * p.damageScale;
        if (p.group !== null) {
          // A pellet: summed with the blast's other pellets on this player, dealt once the tick's projectiles have moved.
          const key = `${p.group}:${body.victim.id}`;
          const merged = blasts.get(key);
          if (!merged) blasts.set(key, { p, victim: body.victim, zone: body.zone, best: damage, damage, distance: dist, point, pellets: 1, penetrated: Boolean(p.penetrated) });
          else {
            merged.damage += damage;
            merged.pellets += 1;
            if (p.penetrated) merged.penetrated = true;
            if (damage > merged.best) Object.assign(merged, { zone: body.zone, best: damage, point });
          }
          continue;
        }
        const beforeHp = body.victim.health;
        const wasDowned = body.victim.downed !== null;
        const landed = this.#landed(body.victim, damage);
        const killed = this.#damage(body.victim, damage, p.shooter, 'bullet', body.zone, p.weapon);
        const oneShot = !wasDowned && beforeHp >= H.max.value - 1e-6 && (killed || body.victim.downed !== null);
        this.#events.push({
          type: 'hit',
          shooter: p.shooter,
          victim: body.victim.id,
          zone: body.zone,
          damage: landed,
          distance: dist,
          point,
          killed,
          cause: 'bullet',
          weapon: p.weapon,
          pellets: 1,
          ...(p.penetrated ? { penetrated: true } : {}),
          ...(oneShot ? { oneShot: true } : {}),
        });
        this.#flinch(body.victim);
        continue;
      }
      if (stopped !== null) continue;
      p.position = to;
      p.velocity = velocity;
      if (distance(p.origin, to) < maxRange) next.push(p);
    }
    this.#projectiles = next;
    for (const b of blasts.values()) {
      const beforeHp = b.victim.health;
      const wasDowned = b.victim.downed !== null;
      const landed = this.#landed(b.victim, b.damage);
      const killed = this.#damage(b.victim, b.damage, b.p.shooter, 'bullet', b.zone, b.p.weapon);
      const oneShot = !wasDowned && beforeHp >= H.max.value - 1e-6 && (killed || b.victim.downed !== null);
      this.#events.push({
        type: 'hit',
        shooter: b.p.shooter,
        victim: b.victim.id,
        zone: b.zone,
        damage: landed,
        distance: b.distance,
        point: b.point,
        killed,
        cause: 'bullet',
        weapon: b.p.weapon,
        pellets: b.pellets,
        ...(b.penetrated ? { penetrated: true } : {}),
        ...(oneShot ? { oneShot: true } : {}),
      });
      this.#flinch(b.victim);
    }
  }

  /**
   * Walks a bullet's segment through the solids it meets before `limit`
   * (where it would hit a body), in order: props report a hit and are passed
   * freely, penetrable solids it can afford are passed at a cost in budget
   * and damage, with an impact on each side. Nothing goes through the ground.
   * Returns where a solid or the ground stopped it (after its entry impact),
   * or null if it got through.
   */
  #traceWorld(p: Projectile, from: Vec3, to: Vec3, limit: number): number | null {
    const met: { index: number; solid: Solid; enter: number; exit: number }[] = [];
    const terrain = this.world.terrain;
    const ground = terrain ? terrain.raycast(from, to, Math.min(limit, 1)) : null;
    const reach = ground ?? limit;
    for (const index of this.world.bullets.alongSegment(from, to)) {
      if (p.passed.includes(index)) continue;
      const solid = this.world.solids[index] as Solid;
      const span = solidSpan(from, to, solid);
      if (span && span.enter < reach) met.push({ index, solid, ...span });
    }
    met.sort((a, b) => a.enter - b.enter || a.index - b.index);
    const length = distance(from, to);
    for (const { index, solid, enter, exit } of met) {
      const point = lerpVec(from, to, enter);
      p.passed.push(index);
      if (solid.prop !== null) {
        const direction: Vec3 = [(to[0] - from[0]) / length, (to[1] - from[1]) / length, (to[2] - from[2]) / length];
        this.#events.push({ type: 'prop', shooter: p.shooter, prop: solid.prop, point, direction });
        continue;
      }
      if (this.world.glass.ids.has(index)) {
        const direction: Vec3 = length > 1e-6 ? [(to[0] - from[0]) / length, (to[1] - from[1]) / length, (to[2] - from[2]) / length] : [0, 0, -1];
        this.#breakGlass(index, point, solidNormal(solid, point), direction, p.shooter, 'bullet');
        const row = STATS.penetration.materials[solid.material];
        if (!row.stops) {
          p.budget -= (exit - enter) * length * row.cost.value;
          p.damageScale *= row.damage.value;
        }
        p.penetrated = true;
        continue;
      }
      this.#events.push({ type: 'impact', shooter: p.shooter, point, normal: solidNormal(solid, point), material: solid.material, side: 'entry' });
      const row = STATS.penetration.materials[solid.material];
      if (row.stops) return enter;
      const cost = (exit - enter) * length * row.cost.value;
      if (cost > p.budget + 1e-9) return enter;
      p.budget -= cost;
      p.damageScale *= row.damage.value;
      p.penetrated = true;
      const out = lerpVec(from, to, exit);
      this.#events.push({ type: 'impact', shooter: p.shooter, point: out, normal: solidNormal(solid, out), material: solid.material, side: 'exit' });
    }
    if (ground === null) return null;
    const point = lerpVec(from, to, ground);
    this.#events.push({ type: 'impact', shooter: p.shooter, point, normal: terrain!.normalAt(point[0], point[2]), material: terrain!.materialAt(point[0], point[2]), side: 'entry' });
    return ground;
  }

  /** Applies damage; returns true if it killed. Emits the kill event, or the down event for a seat that goes Downed instead. */
  #damage(victim: PlayerState, amount: number, attacker: PlayerId | null, cause: DamageCause, zone: HitZone | null, weapon: KillWeapon | null): boolean {
    if (victim.health <= 0) return false;
    // Only an enemy takes a Downed seat's pool: the Ring, a fall and its own frag don't.
    if (victim.downed && (attacker === null || attacker === victim.id)) return false;
    if (this.#shielded(victim)) return false;
    victim.health = Math.max(0, victim.health - amount);
    victim.lastDamage = this.time;
    this.#stopRevive(victim);
    if (victim.health > 0) return false;
    if (!victim.downed && this.#goesDown(victim)) {
      this.#goDown(victim, attacker, cause, zone, weapon);
      return false;
    }
    this.#die(victim, attacker, cause, zone, weapon);
    return true;
  }

  /** A seat that went Downed under {@link STATS.royale.downedGrace} ago: no damage reaches it. */
  #shielded(p: PlayerState): boolean {
    return p.downed !== null && this.time - p.downed.since < R.downedGrace.value - 1e-9;
  }

  /** What a hit of `damage` takes from `victim`, read before it lands: nothing while it is shielded. */
  #landed(victim: PlayerState, damage: number): number {
    return this.#shielded(victim) ? 0 : damage;
  }

  #die(victim: PlayerState, attacker: PlayerId | null, cause: DamageCause | 'bleedOut' | 'wipe', zone: HitZone | null, weapon: KillWeapon | null): void {
    victim.health = 0;
    victim.diedAt = this.time;
    victim.downed = null;
    this.#letGo(victim);
    this.#events.push({ type: 'kill', killer: attacker, victim: victim.id, cause, zone, weapon });
  }

  /** Off the ladder, and a grenade being cooked falls from the hand, still live. */
  #letGo(p: PlayerState): void {
    if (p.move.ladder) {
      p.move.ladder = null;
      p.move.grounded = false;
      p.move.velocity = [0,0,0];
      p.move.airPeak = p.move.position[1];
    }
    if (p.grenade?.phase === 'cook') this.#release(p, 'drop');
  }

  /** Whether a seat's Squad has someone on their feet besides `seat`. */
  #standingMate(seat: PlayerState): boolean {
    for (const p of this.#players.values()) if (p !== seat && p.team === seat.team && !p.dummy && p.health > 0 && !p.downed) return true;
    return false;
  }

  /** A seat at 0 goes Downed if its mode says so, unless the rest of its Squad is out. */
  #goesDown(victim: PlayerState): boolean {
    return this.#downs(victim) && this.#standingMate(victim);
  }

  #goDown(victim: PlayerState, attacker: PlayerId | null, cause: DamageCause, zone: HitZone | null, weapon: KillWeapon | null): void {
    victim.health = R.downedHealth.value;
    victim.downed = { since: this.time, by: attacker, revive: null };
    victim.move.mantle = null;
    victim.move.slide = null;
    this.#letGo(victim);
    if (victim.grenade) {
      victim.grenade = null;
      raiseAfterGrenade(activeWeapon(victim));
    }
    this.#events.push({ type: 'down', attacker, victim: victim.id, cause, zone, weapon });
  }

  /** Ends any Revive `p` is in, on either side of it. */
  #stopRevive(p: PlayerState): void {
    if (p.reviving) {
      const target = this.#players.get(p.reviving.target);
      if (target?.downed) target.downed.revive = null;
      p.reviving = null;
    }
    const by = p.downed?.revive?.by;
    if (by === undefined) return;
    const reviver = this.#players.get(by);
    if (reviver) reviver.reviving = null;
    p.downed!.revive = null;
  }

  /**
   * The Downed clocks: a Squad with nobody standing is out, its Downed seats
   * dying with it, and anyone else Downed for the full Bleed-out dies. The
   * clock is the match's: the Ring doesn't touch it, and nothing runs out
   * through an intermission.
   */
  #stepDowned(): void {
    for (const p of this.#players.values()) {
      if (!p.downed) continue;
      const by = p.downed.by;
      const wiped = !this.#standingMate(p);
      if (!wiped && (this.time - p.downed.since < R.bleedOut.value - 1e-9 || !this.#selfDamage(p))) continue;
      this.#stopRevive(p);
      this.#die(p, by, wiped ? 'wipe' : 'bleedOut', null, null);
    }
  }

  /** Revives: use held near a Downed squadmate starts one, and holding it there for the full time finishes it. */
  #stepRevives(): void {
    for (const p of this.#players.values()) {
      const holding = (p.move.prevButtons & Button.Use) !== 0 && p.health > 0 && !p.downed;
      if (p.reviving) {
        const target = this.#players.get(p.reviving.target);
        if (!holding || !target?.downed || !this.#inReach(p, target)) this.#stopRevive(p);
        else if (this.time - p.reviving.since >= R.reviveTime.value - 1e-9) this.#revive(p, target);
      } else if (holding) {
        const target = this.#downedNear(p);
        if (target?.downed) {
          target.downed.revive = { by: p.id, since: this.time };
          p.reviving = { target: target.id, since: this.time };
        }
      }
    }
  }

  #inReach(a: PlayerState, b: PlayerState): boolean {
    return Math.hypot(a.move.position[0] - b.move.position[0], a.move.position[2] - b.move.position[2]) <= R.reviveReach.value && Math.abs(a.move.position[1] - b.move.position[1]) <= R.reviveReach.value;
  }

  /** The nearest Downed squadmate in reach that nobody is at yet. */
  #downedNear(seat: PlayerState): PlayerState | null {
    let best: PlayerState | null = null;
    let nearest = Infinity;
    for (const p of this.#players.values()) {
      if (!p.downed || p.downed.revive || p.team !== seat.team || !this.#inReach(seat, p)) continue;
      const d = distance(seat.move.position, p.move.position);
      if (d < nearest) {
        best = p;
        nearest = d;
      }
    }
    return best;
  }

  /** Back on its feet at half health, with what it went down with, weapon coming up. */
  #revive(reviver: PlayerState, target: PlayerState): void {
    this.#stopRevive(reviver);
    target.downed = null;
    target.health = H.max.value / 2;
    target.lastDamage = this.time;
    const weapon = activeWeapon(target);
    drawWeapon(weapon, weapon.clock, 0);
    this.#events.push({ type: 'revive', reviver: reviver.id, target: target.id });
  }

  /** Flinch: the victim's view kicks up, with a small fixed-pattern sideways component. */
  #flinch(victim: PlayerState): void {
    const amount = C.flinch.value * DEG;
    const side = noise(hashString(victim.id), this.#tick) < 0.5 ? -1 : 1;
    victim.viewPitch += amount;
    victim.viewYaw += side * amount * 0.25;
    // A flinch is a jolt, not a new aim: all of it comes back.
    victim.recoilPitch += amount;
    victim.recoilYaw += side * amount * 0.25;
  }

  /** Quick melee: hits the nearest damageable body in front within lunge range, lunging the attacker to it. */
  #resolveMelee(attacker: PlayerState, rewind: number): void {
    const view = this.#viewAngles(attacker);
    const forward = viewDirection(view.yaw, 0);
    const eye: Vec3 = [attacker.move.position[0], attacker.move.position[1] + attacker.move.eyeHeight, attacker.move.position[2]];
    let best: { victim: PlayerState; pose: HistoryPose; dist: number } | null = null;
    const bodies = this.#bodiesAt(rewind);
    for (const i of bodies.grid.around(eye[0], eye[2], MELEE_REACH)) {
      const [id, pose] = bodies.seats[i] as readonly [PlayerId, HistoryPose];
      const victim = this.#players.get(id);
      if (!victim || id === attacker.id || !pose.alive || pose.life !== victim.life || victim.health <= 0 || !this.#canDamage(attacker, victim)) continue;
      const chest = zoneCentre(pose, 'upperTorso');
      const flat: Vec3 = [chest[0] - eye[0], 0, chest[2] - eye[2]];
      const flatDist = length(flat);
      const reach = flatDist - STATS.stance.hullHalfWidth.value;
      if (reach > STATS.melee.lungeRange.value) continue;
      if (flatDist > 1e-6 && dot(flat, forward) / flatDist < MELEE_CONE) continue;
      if (raycastWorld(this.world, eye, chest)) continue;
      if (!best || flatDist < best.dist) best = { victim, pose, dist: flatDist };
    }
    if (!best) {
      // Melee swing can shatter a breakable glass pane directly in front of the player.
      if (this.world.glass.ids.size > 0) {
        const aimDir = viewDirection(view.yaw, view.pitch);
        const meleeReach = STATS.melee.lungeRange.value + 0.35;
        const tip: Vec3 = [eye[0] + aimDir[0] * meleeReach, eye[1] + aimDir[1] * meleeReach, eye[2] + aimDir[2] * meleeReach];
        const hitGlass = this.world.bullets.firstHit(eye, tip, (idx) => {
          const s = this.world.solids[idx] as Solid;
          if (s.prop !== null) return null;
          return solidSpan(eye, tip, s)?.enter ?? null;
        });
        if (hitGlass && this.world.glass.ids.has(hitGlass.index)) {
          const solid = this.world.solids[hitGlass.index] as Solid;
          const pt = lerpVec(eye, tip, hitGlass.t);
          this.#breakGlass(hitGlass.index, pt, solidNormal(solid, pt), aimDir, attacker.id, 'melee');
        }
      }
      this.#events.push({ type: 'melee', attacker: attacker.id, victim: null });
      return;
    }
    const toTarget = sub(best.pose.position, attacker.move.position);
    const flat = Math.hypot(toTarget[0], toTarget[2]);
    if (flat > MELEE_STOP) {
      const k = (flat - MELEE_STOP) / flat;
      lunge(attacker.move, this.world, [attacker.move.position[0] + toTarget[0] * k, attacker.move.position[1], attacker.move.position[2] + toTarget[2] * k]);
    }
    const damage = STATS.melee.damage.value;
    const point = zoneCentre(best.pose, 'upperTorso');
    const weapon = activeWeapon(attacker).id;
    const landed = this.#landed(best.victim, damage);
    const killed = this.#damage(best.victim, damage, attacker.id, 'melee', 'upperTorso', weapon);
    this.#events.push({ type: 'melee', attacker: attacker.id, victim: best.victim.id });
    this.#events.push({ type: 'hit', shooter: attacker.id, victim: best.victim.id, zone: 'upperTorso', damage: landed, distance: best.dist, point, killed, cause: 'melee', weapon, pellets: 1 });
    this.#flinch(best.victim);
  }

  /** The outputs as of the last step. */
  output(): TickOutput {
    return (this.#output ??= {
      tick: this.#tick,
      players: [...this.#players.values()].map((p) => this.#outputOf(p)),
      events: this.#events,
      grenades: this.#grenades.map((g) => ({ ...g, position: clean(g.position), velocity: clean(g.velocity) })),
    });
  }

  /** How far a Revive begun at `since` is, 0 to 1. */
  #reviveShare(since: number): number {
    return Math.max(0, Math.min(1, (this.time - since) / R.reviveTime.value));
  }

  #outputOf(p: PlayerState): PlayerOutput {
    const view = this.#viewAngles(p);
    const w = activeWeapon(p);
    const speed = Math.hypot(p.move.velocity[0], p.move.velocity[2]);
    const sway = swayOffset(w);
    return {
      id: p.id,
      team: p.team,
      kind: p.kind,
      position: clean(p.move.position),
      velocity: clean(p.move.velocity),
      yaw: view.yaw,
      pitch: view.pitch,
      movement: p.move.movement,
      mantle: p.move.mantleBand,
      stance: p.move.stance,
      eyeHeight: p.move.eyeHeight,
      health: p.health,
      alive: p.health > 0,
      landing: p.landing,
      weapon: {
        id: w.id,
        slot: p.slot,
        action: w.action,
        actionTime: w.actionTime,
        reload: w.reload,
        ammo: w.ammo,
        ads: w.ads,
        spread: currentSpread(w, p.move.movement, speed),
        canFire: p.health > 0 && !p.downed && !p.reviving && canFire(w, p.move.movement),
        shotIndex: w.shotIndex,
        sway: [sway.yaw, sway.pitch],
        ...(w.reserve === undefined ? {} : { reserve: w.reserve }),
      },
      loadout: p.loadout,
      grenades: p.grenades,
      tacticals: p.tacticals,
      grenade: p.grenade ? { phase: p.grenade.phase, time: w.clock - p.grenade.since, ...(p.grenade.kind ? { kind: p.grenade.kind } : {}) } : null,
      downed: p.downed ? { bleedOut: Math.max(0, p.downed.since + R.bleedOut.value - this.time), revive: p.downed.revive ? this.#reviveShare(p.downed.revive.since) : 0 } : null,
      reviving: p.reviving ? this.#reviveShare(p.reviving.since) : null,
    };
  }
}
