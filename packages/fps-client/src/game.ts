import {
  STATS,
  heldRow,
  kitInHand,
  moddedRow,
  reloadPace,
  TICK_SECONDS,
  Button,
  angleDelta,
  inSite,
  inZone,
  isShellReload,
  teamMode,
  raycastWorld,
  sightBlocked,
  botSees,
  smokeHides,
  wading,
  viewDirection,
  type ChargeSite,
  type BattleRoyaleState,
  type ChargeState,
  type KillWeapon,
  type MatchStatus,
  type Material,
  type ModeId,
  type PlayerId,
  type PlayerOutput,
  type Score,
  type TeamId,
  type UserCmd,
  type MuzzleId,
  type Vec3,
  type TrapKind,
  type WeaponId,
  type World,
  type Zone,
  type GrenadeOutput,
  type SmokeCloud,
  hasPerk,
  pickedLoadouts,
} from '@duty-shooter/fps-core';
import { DEFUSE_RANGE, standProps } from '@duty-shooter/fps-core/modes';
import { ACESFilmicToneMapping, Vector3, type Mesh, type Object3D, type WebGPURenderer } from 'three/webgpu';
import { ArsenalView } from './arsenal-view';
import type { SoundEventName, SoundParams, SoundSystem, TacticalCalloutKind } from './audio';
import { CalloutLimiter } from './audio/soldier-voice';
import { tinnitusStrength } from './audio/danger';
import { modeEventSound } from './audio/ui';
import { lowAmmoIntensity } from './audio/weapon';
import { speechVolume } from './audio/mix';
import { matchScene } from './audio/music/scene';
import { SIREN_OVERLAP } from './audio/countdown';
import { clockRan, clockSpeaks, colourDrain, countdownCall, countdownLine, countdownVoice, eased, lastMinuteLight, lastMinuteSky, lastTenBeat, type MapEnding } from './last-minute';
import { LAST_MINUTE } from './hud/match-clock';
import { grenadeWarnings } from './hud/grenade-warnings';
import { COUNTDOWN_VOICES, CountdownSounds, sirenSpot } from './countdown-sounds';
import { DEATH_CAM_DURATION, FirstPersonCamera, SLOW_MO_DURATION, deathCamPose, shotPose, slowMoTimeScale } from './camera';
import { BarrelHeatTracker, Effects } from './effects';
import { Tracers } from './tracers';
import { Hud, blindRecovery, climaxBannerFor, hitKind, type ChargeHud, type FinalKillState, type ZoneMarker } from './hud/hud';
import { InputController } from './input';
import { AUTO_FIRE_IDLE, BODY_RADIUS, aimAt, aimSlowdown, autoFire, autoFireRange, type AimRead, type AutoFireState } from './touch/logic';
import { hintLine, hintState, stepHints, type HintLine, type HintNames } from './hints';
import { hintMemory, hintMemoryCleared, saveHintMemory } from './hint-store';
import { FixedTickLoop } from './loop';
import { ChargeSounds } from './charge-sounds';
import { DETONATION, Nuke, nukeFrame, sinceMatchEnd, victoryTime } from './nuke';
import { TrainSounds } from './train';
import { Ambience, environmentAt, muffled } from './map-sound';
import { GamePipeline, hasHeatShimmer, smokeVeilStrength } from './pipeline';
import { STEP_LENGTH } from './motion';
import { useColourVision } from './team-colours';
import { hudScaleFor } from './tv';
import { HUD_SCALE_LIMITS } from './hud/scale';
import { pipelinesReady } from './renderer';
import { PlayersView } from './players-view';
import type { GameDriver, PresentedEvent } from './session';
import { PAD_LAYOUTS, padActuator, padButtonLabel } from './gamepad';
import { aimSees } from './aim-sight';
import { Rumbler, blastRumble, hitRumble, hurtRumble, landRumble, shotRumble, type Rumble } from './rumble';
import { RangeStats } from './range-stats';
import { setReticles } from './viewmodel/optics';
import { bindingLabel, mixOf, verticalFov, type Settings } from './settings';
import { Viewmodel } from './viewmodel/viewmodel';
import { WorldView, type WorldContent } from './world-view';
import { ZoneRings } from './zone-rings';
import { RingWall } from './ring-wall';
import { SupplyDropView } from './supply-drop-view';
import { RebootView } from './reboot-view';
import { RingSounds } from './ring-sounds';
import { preparationShot, preparationTime, type PreparationShot, type PreparationTime } from './preparation-shot';
import { PreparationSounds } from './preparation-sounds';
import { Spectator, followCamera, withRoster, type SpectateView } from './spectate';
import { spectatorNotice, type SpectatorPanelState } from './hud/spectator-panel';
import type { MatchCardState } from './hud/match-card';
import { GAIN_RANK_UP_AT } from './hud/match-gain';
import { RosterNotices } from './hud/roster-notices';
import { scoreFeedEntry } from './hud/score-feed';
import { chargeHudState, matchCardState, minimapState, royaleHudState } from './hud/hud-state';
import { MinimapRadarTracker } from './hud/minimap';
import { WORDY, eventWords, killedWith, type EventWords } from './hud/event-words';
import { MatchKeeper, masteryOf, openLoadout, type ProfileStore } from './profile';
import type { KitPlatesState } from './hud/loadout-plates';
import { camoOn } from './customize';
import { CourseRun, courseGrade, type CourseGates } from './course-run';
import { CourseClockView, RESULT_SECONDS, type CourseFace } from './hud/course-clock';
import { DRILL_RESULT_SECONDS, DRILL_START_PLATE, DrillHud, RangeDrill, rayHitsBox, type DrillFace, type DrillSnapshot } from './range-drill';
import { RangeDrillView } from './range-drill-view';
import { MatchLog, type RecapLookup } from './ui/recap';
import type { SpectateInput } from './input';
import type { RoyaleHudState } from './hud/royale-hud';
import { pinMarker, spreadMarkers, type CornerPanel } from './hud/markers';
import { AllySight, alliesOf, allyTags, type AllySeen, type AllyTag } from './hud/ally-tags';
import { RING_STAGES, ringNow, ringStatus, victoryCard, type RingPhase } from './ui/royale';
import { terrainBounds, type MapBounds } from './ui/island-map';
import { dropPrompt, gridCell } from './ui/supply-drop';
import { rebootPrompt } from './ui/reboot';
import { PingBoard, aimPing } from './ui/pings';
import type { PingScreenMark } from './hud/ping-marks';
import type { BakeFile, EndingShot } from './surfaces';
import { ambientScale, currentLighting, setHaze } from './surface-materials';
import { cloudySky } from './surface-sky';
import { Announcer, LeadCalls, browserSpeaker, closesRange, leadOf, leftLine, liveLine, loadRangeControl } from './announcer';
import { VOICE_LINES, VOICE_ON_THE_SECOND, type VoiceLineId } from './voice-lines';
import { newGunOffer, newGunPasses, passNewGun, tookNewGun } from './new-gun-offer';

const TICK_MS = TICK_SECONDS * 1000;
/** How far the nuke's shock shakes the ending's shot at its strongest (radians, peak to peak). */
const SHOT_SHAKE = 0.012;
/** A spectator switching to someone nearer than this (m) glides there; farther, it cuts. */
const SPECTATE_GLIDE = 40;
/** How long (ms) the death recap stays on the spectator's panel once you're out (ticket 73); the map keeps its mark. */
const RECAP_OUT_MS = 20_000;
/** How long (ms) the spectator's notice of who put out the one watched stays up. */
const SPECTATE_NOTICE_MS = 4000;
/** How long the goal plate stands for someone who joined a match under way (s): the countdown's plate, without its count. */
const JOINED_GOAL_SECONDS = 4;
/** How long (s) the death screen's loadout plates take to fade once you are back in the fight; a click or tap in it still picks. */
const KIT_FADE = 0.4;
/** A binding as a short key cap for the spectator's panel. */
const shortKey = (code: string): string => (code === 'Mouse0' ? 'LMB' : code === 'Mouse2' ? 'RMB' : code === 'Mouse1' ? 'MMB' : bindingLabel(code));

export interface GameOptions {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: WebGPURenderer;
  readonly content: WorldContent;
  /** The map's baked lighting (see loadBake); the world draws unbaked until it arrives, or for good if it is null. */
  readonly bake?: Promise<BakeFile | null>;
  /** Collision world, for footstep surfaces, casings, blood splats and the range distance readout. */
  readonly world: World;
  readonly settings: Settings;
  readonly sound: SoundSystem;
  /** Where to look from while there is no local player (connecting, spectating). */
  readonly overview: { readonly position: Vec3; readonly yaw: number; readonly pitch: number };
  /** Builds a third-person rifle for other players, or null for none. */
  readonly thirdPersonWeapon?: (() => Object3D) | null;
  /** Where Use opens the loadout screen (the range's station), if the map has one. */
  readonly loadoutStation?: { readonly position: Vec3; readonly radius: number } | null;
  /** The range's firing lanes, west of this x, where the TTK overlay shows; null (the default) on a map without them. */
  readonly rangeLanesWestOf?: number | null;
  /** This browser's Profile: a match played to its end is banked in it. Without one, nothing is kept. */
  readonly profile?: ProfileStore | null;
  /** The map's timed movement Course (the Practice Range's), clocked while no match is on; null (the default) for none. */
  readonly course?: CourseGates | null;
}

/**
 * How far into its action a player's weapon is, for the animation: a reload
 * with an extended or speed magazine runs slower or faster than the stock
 * one, so its hands play the stock track at that pace.
 */
function animTime(p: PlayerOutput, alpha: number): number {
  const t = p.weapon.actionTime + alpha * TICK_SECONDS;
  return p.weapon.action === 'reload' ? t / reloadPace(kitInHand(p.loadout, p.weapon)) : t;
}

/** Per-action timings for the weapon's foley, in seconds into the action. */
function foleyCues(self: PlayerOutput): readonly (readonly [number, SoundEventName])[] {
  const w = self.weapon;
  const row = heldRow(self);
  if (w.action === 'reload') {
    const r = row.reload;
    if (isShellReload(r)) {
      // One shell going in at each add point; the reload ends when the tube is full, so later cues never come.
      return Array.from({ length: row.handling.magazineSize.value }, (_, k) => [r.start.value + k * r.perShell.value - 0.05, 'shellInsert'] as const);
    }
    const empty = w.reload === 'empty';
    const add = empty ? r.emptyAddAmmo.value : r.tacticalAddAmmo.value;
    // A belt and a cylinder are reloads of their own; these are the times of their hands (the tracks in viewmodel.ts).
    if (row.traits.reload === 'belt') {
      const shut = add - (empty ? 0.62 : 0.06);
      const belt: [number, SoundEventName][] = [[0.5, 'coverOpen'], [1.32, 'reloadMagOut'], [shut * 0.79 - 0.09, 'reloadMagIn'], [shut - 0.09, 'coverShut']];
      if (empty) belt.push([shut + 0.26, 'reloadChargingHandle']);
      return belt;
    }
    if (row.traits.reload === 'cylinder') return [[0.16 * (add / 2), 'cylinderOpen'], [(1.56 * add) / 2 - 0.15, 'cylinderLoad'], [add - 0.035, 'cylinderShut']];
    const cues: [number, SoundEventName][] = [
      [0.32, 'reloadMagOut'],
      [add - (empty ? 0.55 : 0.22), 'reloadMagIn'],
    ];
    // An empty gun is made ready its own way: the .308's bolt worked by hand, a catch or slide stop let go, a handle racked.
    if (empty && w.id === 'sniper') cues.push([add - 0.34, 'boltOpen'], [add - 0.08, 'boltClose']);
    else if (empty) cues.push([add - 0.08, w.id === 'm4a1' || w.id === 'pistol' || w.id === 'dmr' || w.id === 'burst' ? 'reloadBoltRelease' : 'reloadChargingHandle']);
    return cues;
  }
  if (w.action === 'cycle') {
    const cycle = row.handling.cycleTime?.value ?? 0;
    if (row.traits.fireMode === 'pump') return [[cycle * 0.15, 'pumpRack']];
    return [[cycle * 0.12, 'boltOpen'], [cycle * 0.5, 'boltClose']];
  }
  if (w.action === 'draw') return [[0.02, 'weaponRaise']];
  if (w.action === 'inspect') return w.id === 'm4a1' ? [[0.45, 'inspectRattle'], [2.1, 'inspectRattle'], [3.6, 'reloadChargingHandle']] : [[0.45, 'inspectRattle'], [2.1, 'inspectRattle']];
  if (w.action === 'melee') return [[0.01, 'meleeSwing']];
  return [];
}

/** How hard each gun kicks the camera, against the M4A1's 1. */
const CAMERA_KICK: Readonly<Record<WeaponId, number>> = { m4a1: 1, smg: 0.7, pistol: 0.9, shotgun: 1.8, sniper: 1.5, lmg: 0.85, dmr: 1.2, burst: 0.8, revolver: 2 };

/** Each sound trap's sound (ticket 72). */
const TRAP_SOUNDS: Readonly<Record<TrapKind, SoundEventName>> = { birds: 'trapBirds', metal: 'trapMetal', gravel: 'trapGravel' };
/** The guns whose rounds crack past the listener, and how near (m) a miss must pass to be heard cracking. */
const SUPERSONIC: ReadonlySet<WeaponId> = new Set<WeaponId>(['m4a1', 'sniper', 'lmg', 'dmr', 'burst']);
const CRACK_MISS = 5;

interface Tracked {
  stepDistance: number;
  last: Vec3;
  /** The player as last seen, for their movement and weapon sounds (other players only). */
  seen: PlayerOutput | null;
}

/** The least time between one soldier's grunts (s): another's, and your own; and the damage one hit has to do before your own body says anything. */
const GRUNT_EVERY = 0.7;
const OWN_GRUNT_EVERY = 1.4;
const OWN_GRUNT_FROM = 25;

/** How fast the picture's moods move, a second: the colour drains and returns in a third of one, the last minute's light follows its clock and leaves over two. */
const MOOD_RATES = { drain: 3, dreadIn: 4, dreadOut: 0.5 } as const;

/**
 * One running game in the page: the fixed-tick loop over a driver (offline
 * or online), the camera, viewmodel, other players, effects, sound and HUD,
 * all fed from the simulation's output and events.
 */
/** The smoke clouds standing among `grenades`: each smoke that has popped (ticket 20). */
function smokeCloudsOf(grenades: readonly GrenadeOutput[]): SmokeCloud[] {
  const out: SmokeCloud[] = [];
  for (const g of grenades) if (g.kind === 'smoke' && g.popped !== undefined) out.push({ id: g.id, at: g.position, popped: g.popped });
  return out;
}

export class Game {
  readonly input: InputController;
  readonly hud: Hud;
  readonly #renderer: WebGPURenderer;
  readonly #canvas: HTMLCanvasElement;
  readonly #worldView: WorldView;
  readonly #world: World;
  readonly #camera = new FirstPersonCamera();
  /** When each ally was last checked for a clear line from the eye, and whether it had one. */
  readonly #allySight = new AllySight();
  readonly #viewmodel: Viewmodel;
  readonly #players: PlayersView;
  readonly #arsenal: ArsenalView;
  /** Explosions already shown (the server repeats important events in case a snapshot is lost). */
  readonly #explosions = new Set<number>();
  /** A flash in your eyes (ticket 20): when (s, page clock), for how long, and how hard; null when you can see. */
  #blind: { at: number; duration: number; strength: number } | null = null;
  readonly #effects: Effects;
  /** Every bullet's tracer, and the sniper's smoke trail. */
  readonly #tracers: Tracers;
  /** The circles on the ground at the Outposts zones. */
  readonly #zoneRings: ZoneRings;
  #pipeline: GamePipeline;
  readonly #loop = new FixedTickLoop();
  readonly #sound: SoundSystem;
  #overview: GameOptions['overview'];
  readonly #worldFlashes: Mesh[] = [];
  #nextWorldFlash = 0;
  #viewFlash: Mesh;
  #settings: Settings;
  #driver: GameDriver | null = null;
  #prev: PlayerOutput | null = null;
  #cur: PlayerOutput | null = null;
  #cmd: UserCmd | null = null;
  #others: readonly PlayerOutput[] = [];
  /** Touch's auto-fire: how long the crosshair has rested on an enemy, and whether its trigger is down. */
  #autoFire: AutoFireState = AUTO_FIRE_IDLE;
  /** The first-match hints (ticket 26): their state, the clear of the memory it was built on, and whether the loadout screen opened since the last frame. */
  #hints = hintState(hintMemory());
  /** Last frame's health and gun (which, and its rounds), to see the player hit or firing for the hints. */
  #hintHealth = 0;
  #hintFighting = false;
  #hintGun: { readonly id: string; readonly ammo: number } | null = null;
  #hintsCleared = hintMemoryCleared();
  #lastFrame: number | null = null;
  #frameStart = 0;
  #fps = 60;
  #lastLook = { yaw: 0, pitch: 0 };
  #simTime = 0;
  readonly #tracked = new Map<PlayerId, Tracked>();
  readonly #rangeStats = new RangeStats(TICK_SECONDS);
  #burstStart = -1;
  #paused = true;
  /** The pad's motors (ticket 13). */
  readonly #rumbler = new Rumbler(padActuator);
  #message: string | null = null;
  readonly #loadoutStation: GameOptions['loadoutStation'];
  readonly #rangeLanesWestOf: number | null;
  readonly #course: { readonly gates: CourseGates; readonly run: CourseRun; readonly clock: CourseClockView } | null;
  readonly #drill: { readonly run: RangeDrill; readonly view: RangeDrillView; readonly hud: DrillHud } | null;
  readonly #profileStore: ProfileStore | null;
  /** The Course's best time as this session knows it (the Profile's, or the session's own without one). */
  #courseBest: number | null = null;
  /** The 30 s Target Drill's best score as this session knows it. */
  #drillBest: number | null = null;
  /** A finished run's result while it is held up, and the sim time it goes. */
  #courseResult: { readonly face: CourseFace; readonly until: number } | null = null;
  #drillResult: { readonly face: DrillFace; readonly until: number } | null = null;
  /** The map's Outposts zones, for their markers. */
  readonly #zones: readonly Zone[];
  /** The map's Charge sites, for their markers. */
  readonly #sites: readonly ChargeSite[];
  /** Who a player out of the fight watches (Charge, Battle Royale), and where the camera following them stood last frame. */
  readonly #spectator = new Spectator();
  #follow: { eye: Vec3; yaw: number; pitch: number; id: PlayerId; eyes: boolean } | null = null;
  /** Who last put the local player out, for the spectator. */
  #killer: PlayerId | null = null;
  /** Behind the one watched, or through their eyes (ticket 32); kept from one watched to the next. */
  #spectateView: 'follow' | 'eyes' = 'follow';
  /** Who put each seat out (by name), from the kill feed, for the spectator's notice. */
  readonly #outBy = new Map<PlayerId, string | null>();
  /** This match as the death recap and the match card tell it (ticket 73); kept in the page, dropped at the next match. */
  readonly #log = new MatchLog();
  /** The spectator's notice of who put out the one watched, and until when (performance.now ms). */
  #spectateNotice: { readonly text: string; readonly until: number } | null = null;
  /** The watched player's view last frame, for the movement of their weapon in your hands. */
  #eyesLook: { readonly id: PlayerId; readonly yaw: number; readonly pitch: number } | null = null;
  /** The spectator's panel as last shown, held while a seat stepped to is on its way. */
  #lastPanel: SpectatorPanelState | null = null;
  /** The Battle Royale's wall in the world and its sound (Zero Island only), and what the Ring was doing last frame. */
  readonly #ringWall: RingWall | null;
  /** The Supply Drops (island maps only). */
  readonly #supplyDrops: SupplyDropView | null;
  /** The Reboot Beacons and the Cards lying on the island (island maps only). */
  readonly #rebootView: RebootView | null;
  /** The island map's square, for saying where a crate lands. */
  readonly #islandBounds: MapBounds | null;
  /** The Squad's pings standing now (ticket 66). */
  readonly #pingBoard = new PingBoard();
  /** Which crates and Beacons each world (the shown one, and prediction's) stands as solids. */
  readonly #propsKeys = new WeakMap<World, string>();
  readonly #ringSounds = new RingSounds();
  #ringPhase: RingPhase | null = null;
  /** The announcer (ticket 72), and the Squads left when it last looked (null outside a Battle Royale). */
  readonly #announcer: Announcer;
  readonly #leadCalls = new LeadCalls();
  /** Friends coming and going mid-match, told in the feed. */
  readonly #rosterNotices = new RosterNotices();
  /** When each soldier last grunted (s). */
  readonly #grunted = new Map<PlayerId, number>();
  #squadsLeft: number | null = null;
  /** The last minute's siren and counter (ticket 24), where the siren stands on this map, and whether the match was under way a frame ago (null: no match). */
  readonly #countdownSounds = new CountdownSounds();
  #sirenAt: Vec3 | null = null;
  #matchLive: boolean | null = null;
  /** Joined a match already under way, so its countdown and goal were never shown: the goal plate is owed, and until when it stands (s, page clock; ticket 103). */
  #goalOwed = false;
  #goalUntil = 0;
  /** The picture's moods as they stand (eased, so neither snaps): low health's drained colour and the last minute's light. */
  #drain = 0;
  #dread = 0;
  /** How far the last minute has turned the sky (`lastMinuteSky`), held through the ending. */
  #sky = 0;
  /** Smoothly damped inside-smoke haze/desaturation veil, 0..1. */
  #smokeVeil = 0;
  /** Strict rate limiter for spatialized tactical combat callouts. */
  readonly #callouts = new CalloutLimiter();
  /** Whether the Victory/Defeat UI stinger has played for the current match end. */
  #endStung = false;
  /** Current life's kill streak for Backlit climax banner milestones (5, 10). */
  #streakCount = 0;
  /** Tactical minimap radar state: unsuppressed gunfire blips, UAV sweep, Counter-Sweep jamming, and Field Resupply haste. */
  readonly #radar = new MinimapRadarTracker();
  /** Sustained-burst barrel heat-wisp tracker (emits rising heat-smoke wisps after 6+ rapid shots once firing pauses). */
  readonly #barrelHeat = new BarrelHeatTracker();
  /** Last kill recorded in the match, for Final-Kill / Round-Win slow-mo climax. */
  #lastKill: { readonly killerId: string | null; readonly killerName: string; readonly victimName: string; readonly weapon: string; readonly distance: number; readonly headshot: boolean; readonly at: number } | null = null;
  /** Last hit distance per victim so death cam and final-kill cards show accurate metres. */
  readonly #lastHitDist = new Map<PlayerId, number>();
  /** Active killer-focus death cam (2.5 s) in arena modes. */
  #deathCam: {
    readonly killerId: string;
    readonly killerName: string;
    readonly killerBot: boolean;
    readonly weapon: string;
    readonly distance: number;
    readonly headshot: boolean;
    readonly startedAt: number;
    readonly deathEye: Vec3;
    yaw: number;
    pitch: number;
    killerHp: number;
    lastKillerPos: Vec3 | null;
  } | null = null;
  /** Active Final-Kill / Round-Win slow-mo climax (1.8 s @ 0.25x, wall-clock bounded). */
  #slowMo: { readonly startedAt: number; readonly duration: number; readonly card: FinalKillState } | null = null;
  #heatPortToggle = false;

  /** Exposes the tactical radar tracker for live HUD verification and inspection. */
  get radar(): MinimapRadarTracker {
    return this.#radar;
  }

  /** Exposes the world view for inspection and verification. */
  get worldView(): WorldView {
    return this.#worldView;
  }

  /** Exposes the collision world (including breakable glass IDs) for inspection and verification. */
  get world(): World {
    return this.#world;
  }

  /** Exposes the effects pool for inspection and verification. */
  get effects(): Effects {
    return this.#effects;
  }

  /** Exposes barrel heat tracker state for inspection and verification. */
  get barrelHeat(): BarrelHeatTracker {
    return this.#barrelHeat;
  }

  /** Starts a 1.8 s Final-Kill / Round-Win slow-mo climax (wall-clock bounded; respects prefers-reduced-motion). */
  triggerFinalKillSlowMo(card: FinalKillState, duration: number = SLOW_MO_DURATION): void {
    this.#slowMo = { startedAt: performance.now() / 1000, duration, card };
    if (!this.#reducedMotion()) this.#sound.slowMo?.(duration);
  }

  #reducedMotion(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  /** The match clock a frame ago, for the calls it passes. */
  #clockWas: number | null = null;
  /** A Battle Royale's Preparation: its sound, and the camera's shot this frame (null outside one). */
  readonly #prepSounds = new PreparationSounds();
  #prepShot: PreparationShot | null = null;
  /** Use held on the last tick, so a press opens the loadout screen once. */
  #useHeld = false;
  /**
   * Use pressed at the range's loadout station, in a round's freeze or the opening Countdown: the page opens the
   * loadout screen. Dead, the death screen's plates are the pick instead (PLAN item 9d).
   */
  onLoadout: ((from: 'station') => void) | null = null;
  /** A gun the match opened, equipped from the results at its end: the page puts it in the loadout (PLAN item 7). */
  onEquip: ((id: WeaponId) => void) | null = null;
  /** Dead in a mode with a next life, 1, 2 or 3 pressed: carry that kept loadout from the next spawn. */
  onPickLoadout: ((index: number) => void) | null = null;
  /** When (sim time) the local player last came back into the fight: the loadout plates fade over the moment after. */
  #respawnedAt = -Infinity;
  /** The new gun whose plate stood on this death screen: passed on it, once the next life begins without it taken. */
  #freshShown: WeaponId | null = null;
  /** The new gun's plate as it stood at the respawn: it fades as it was, and a click in the fade takes that gun. */
  #freshFading: WeaponId | null = null;
  /** Play again at a Bot Match's end: the page starts the same match at once (PLAN item 7). Null where the page can't. */
  onPlayAgain: (() => void) | null = null;
  #resizeObserver: ResizeObserver;
  /** The mode this player voted for in the current intermission. */
  #myVote: ModeId | null = null;
  readonly #nukeAt: WorldContent['nuke'];
  /** The map's ending as a shot of its own (the nuke's, or the train's), or null to stay on the player's view. */
  readonly #endingShot: EndingShot | null;
  /** What the map's clock runs out on, for what the last minute's first call says. */
  readonly #ending: MapEnding;
  readonly #indoorZones: WorldContent['indoorZones'];
  readonly #ambience: Ambience;
  /** Where the listener last was, for placing sounds made with no position. */
  #listener: Vec3 = [0, 0, 0];
  readonly #nuke: Nuke | null;
  /** Which of the nuke's sounds this intermission has already started. */
  #nukeHeard = { siren: false, blast: false };
  readonly #trainSounds: TrainSounds | null;
  /**
   * Shows the map's end-of-match sequence (the nuke, the train) this many
   * seconds after a match ended while no match is on: for screenshots, and
   * for checking it from a dev build's console.
   */
  previewEnding: number | null = null;
  /**
   * A camera of a script's own, over every other view (the player's, a spectated one, the ending's shot):
   * where it stands, where it looks, its roll and its vertical field of view in degrees. For the trailer's shots.
   */
  cinema: { readonly position: Vec3; readonly yaw: number; readonly pitch: number; readonly roll?: number; readonly fov?: number } | null = null;
  /** The field of view the camera had before `cinema` set its own. */
  #cinemaFov: number | null = null;
  /** The ending's shot is on screen instead of the player's view (no crosshair or weapon HUD). */
  #inShot = false;
  readonly #chargeSounds = new ChargeSounds();
  /** Your own match on its way into the Profile; what it gave, once banked, is on the end panel and the match card. */
  readonly #keeper: MatchKeeper;
  /** Seconds the gain has been on screen, for the sounds that go with it. */
  #gainShown = 0;
  readonly #onVoteKey = (e: KeyboardEvent) => {
    // Dead, waiting for the next life: 1, 2 or 3 picks the loadout it carries (its plate lights).
    const pick = (['Digit1', 'Digit2', 'Digit3'] as const).indexOf(e.code as 'Digit1');
    if (pick >= 0 && !e.repeat && this.#picksLoadout()) this.#pickLoadout(pick);
    // 4 takes the new gun on its slim plate.
    else if (e.code === 'Digit4' && !e.repeat && this.#picksLoadout()) this.#takeNewGun();
    else if (e.code === 'Digit1') this.#vote('tdm');
    else if (e.code === 'Digit2') this.#vote('ffa');
    else if (e.code === 'KeyN' && !e.repeat) this.#toggleRandom();
    else if (e.code === 'KeyP' && !e.repeat) this.#playAgain();
    // At the match's end, E equips the next gun it opened (PLAN item 7).
    else if (e.code === 'KeyE' && !e.repeat) this.#equipNext();
  };

  constructor(options: GameOptions) {
    this.#renderer = options.renderer;
    this.#canvas = options.canvas;
    this.#settings = options.settings;
    setReticles(options.settings.reticles);
    this.#world = options.world;
    this.#sound = options.sound;
    loadRangeControl(this.#sound.speech);
    this.#announcer = new Announcer(this.#sound.speech, browserSpeaker(), (seconds) => this.#sound.duckForVoice(seconds));
    this.#overview = options.overview;
    this.#nukeAt = options.content.nuke ?? null;
    this.#endingShot = this.#nukeAt?.shot ?? options.content.train?.shot ?? null;
    this.#ending = this.#nukeAt ? 'nuke' : options.content.train ? 'train' : null;
    this.#loadoutStation = options.loadoutStation ?? null;
    this.#rangeLanesWestOf = options.rangeLanesWestOf ?? null;
    this.#keeper = new MatchKeeper(options.profile ?? null);
    this.#profileStore = options.profile ?? null;
    this.#courseBest = this.#profileStore?.profile.courseBest ?? null;
    this.#drillBest = this.#profileStore?.profile.drillBest ?? null;
    this.#indoorZones = options.content.indoorZones;
    this.#zones = options.content.zones ?? [];
    this.#sites = options.content.sites ?? [];
    this.#ambience = new Ambience(options.content.ambience ?? []);
    this.#trainSounds = options.content.train ? new TrainSounds(options.content.train) : null;
    options.renderer.toneMapping = ACESFilmicToneMapping;
    options.renderer.toneMappingExposure = 0.7;
    options.renderer.shadowMap.enabled = true;
    this.#worldView = new WorldView(options.renderer, options.content, options.bake);
    this.#viewmodel = new Viewmodel(this.#worldView.scene.environment, options.content.lighting);
    this.#effects = new Effects(this.#worldView.scene, options.world, options.content.fires);
    this.#tracers = new Tracers(this.#worldView.scene, options.world);
    this.#effects.probes = this.#worldView.probes;
    this.#effects.onCasingBounce = (position, material, intensity) => this.#play('casing', { position, material, intensity });
    this.#viewFlash = this.#effects.createFlash(true);
    this.#viewmodel.muzzle.add(this.#viewFlash);
    for (let i = 0; i < 4; i++) {
      const flash = this.#effects.createFlash();
      flash.scale.setScalar(1.4);
      this.#worldFlashes.push(flash);
      this.#worldView.scene.add(flash);
    }
    this.#zoneRings = new ZoneRings(this.#worldView.scene, this.#zones);
    this.#ringWall = options.content.places && options.content.terrain ? new RingWall(this.#worldView.scene, options.world.terrain, cloudySky) : null;
    this.#players = new PlayersView(this.#worldView.scene, options.world, options.thirdPersonWeapon ?? null);
    this.#arsenal = new ArsenalView(this.#worldView.scene);
    const island = Boolean(options.content.places && options.content.terrain);
    this.#supplyDrops = island ? new SupplyDropView(this.#worldView.scene) : null;
    this.#rebootView = island ? new RebootView(this.#worldView.scene) : null;
    this.#islandBounds = options.content.places && options.content.terrain ? terrainBounds(options.content.terrain) : null;
    this.#pipeline = new GamePipeline(options.renderer, this.#worldView.scene, this.#camera.camera, this.#viewmodel.scene, this.#viewmodel.camera, {
      heatShimmer: hasHeatShimmer(options.content.lighting),
    });
    this.#nuke = this.#nukeAt ? new Nuke(this.#worldView.scene, this.#nukeAt.groundZero) : null;
    this.input = new InputController(options.canvas, options.settings);
    this.hud = new Hud(document.body);
    this.hud.setMinimapWorld('current', options.world);
    this.#course = options.course ? { gates: options.course, run: new CourseRun(options.course), clock: new CourseClockView(this.hud.root) } : null;
    if (this.#rangeLanesWestOf !== null) {
      const view = new RangeDrillView();
      this.#worldView.scene.add(view.root);
      this.#drill = { run: new RangeDrill(), view, hud: new DrillHud(this.hud.root) };
    } else {
      this.#drill = null;
    }
    if (options.content.places && options.content.terrain) this.hud.setIsland({ terrain: options.content.terrain, colors: options.content.terrainColors ?? [0x808080], places: options.content.places });
    this.hud.visible = false;
    // A game starts paused (`#paused`), its HUD with it.
    this.hud.root.classList.add('paused');
    this.hud.onVote = (mode) => this.#vote(mode);
    this.hud.onRandom = () => this.#toggleRandom();
    this.hud.onEquip = (id) => this.onEquip?.(id);
    this.hud.onPlayAgain = () => this.#playAgain();
    // A server with a lobby holds no vote: there the D-pad's right is the host's Random next match, and its left Play again.
    // Dead, the D-pad's left and right light the loadout plate beside the lit one instead.
    this.input.onPadVote = (side) => {
      if (this.#picksLoadout()) return this.#pickLoadout(this.#settings.loadoutSet + (side === 'left' ? -1 : 1));
      if (this.#driver?.match?.lobby) return side === 'right' ? this.#toggleRandom() : this.#playAgain();
      this.#vote(side === 'left' ? 'tdm' : 'ffa');
    };
    // A loadout plate clicked or tapped: while dead, or in the moment the plates fade after the respawn.
    this.hud.onPickLoadout = (index) => {
      if (this.#picksLoadout() || this.#kitsLeaving()) return index === 'new' ? this.#takeNewGun() : this.#pickLoadout(index);
    };
    // The pad's tactical (the D-pad's down) at a match's end is Equip, as E is.
    // Dead, it takes the new gun on its slim plate, the same press.
    this.input.onPadTactical = () => {
      if (!this.#picksLoadout()) return this.#equipNext();
      this.#takeNewGun();
      return true;
    };
    addEventListener('keydown', this.#onVoteKey);
    this.applySettings(options.settings);
    this.#resizeObserver = new ResizeObserver(() => this.#resize());
    this.#resizeObserver.observe(options.canvas);
    this.#resize();
  }

  /** Show the overview instead of the player's view (behind the lobby), even with a player to follow. */
  overviewOnly = false;

  /** Where the camera sits with no player to follow: the map's overview, a reference spot, or a benchmark path. */
  set overview(view: GameOptions['overview']) {
    this.#overview = view;
  }

  get overview(): GameOptions['overview'] {
    return this.#overview;
  }

  /** For a scripted camera: how far along `from` -> `to` (0..1) the world first blocks it; null when clear. */
  rayHit(from: Vec3, to: Vec3): number | null {
    return raycastWorld(this.#world, from, to)?.t ?? null;
  }

  get fps(): number {
    return this.#fps;
  }

  /** Tracers fired and in flight, and sniper smoke pieces in the air, for scripts that screenshot them. */
  get tracers(): { readonly fired: number; readonly flying: number; readonly smoke: number } {
    return { fired: this.#tracers.fired, flying: this.#tracers.flying, smoke: this.#tracers.smoke };
  }

  get driver(): GameDriver | null {
    return this.#driver;
  }

  /** The local player as of the latest tick, or null with none (for scripts and tests: read, never change). */
  get player(): PlayerOutput | null {
    return this.#cur;
  }

  /**
   * Whether an eye at `from` sees `to` as a bot does (`botSees`): no wall, soft cover or standing smoke between. For
   * scripted players, who should shoot only what a person could see: the review's player fired into smoke, so its
   * kill frames showed a cloud, not the kill (review 2026-11-14c, defect 2).
   */
  sees(from: Vec3, to: Vec3): boolean {
    if (!botSees(this.#world, from, to)) return false;
    const driver = this.#driver;
    if (!driver) return true;
    const time = driver.serverTime;
    return !smokeCloudsOf(driver.grenades()).some((cloud) => smokeHides(cloud, from, to, time));
  }

  /** Lets go of the driver without ending it, for the game on another map to take over. */
  releaseDriver(): GameDriver | null {
    const driver = this.#driver;
    this.#driver = null;
    this.setDriver(null);
    return driver;
  }

  /** Starts playing on `driver`, dropping any previous one. */
  setDriver(driver: GameDriver | null): void {
    this.#driver?.dispose();
    this.#driver = driver;
    this.#prev = null;
    this.#cur = null;
    this.#others = [];
    this.#tracked.clear();
    this.#rangeReset();
    this.#loop.reset();
    this.#newMatch();
    // The picture's moods belong to the game that was left: the menu's backdrop, and the next game, start without them.
    this.#drain = 0;
    this.#dread = 0;
    this.#sky = 0;
    this.#clockWas = null;
    this.#pipeline.setMood(0, 0, 0);
    this.#pipeline.setSmoke(0);
    this.#smokeVeil = 0;
    const shown = this.#worldView.setLastMinute(0);
    if (shown) this.#viewmodel.takeLight(shown);
    // Range Control was talking to the game that was left: it stops mid-word, and the next game's first frame is not this one's last.
    this.#announcer.stop();
    this.#matchLive = null;
    this.#goalOwed = false;
    this.#goalUntil = 0;
    this.#leadCalls.reset();
    this.#rosterNotices.reset();
    this.#grunted.clear();
    this.hud.visible = driver !== null;
    driver?.setPaused?.(this.#paused);
  }

  /** Paused: no input reaches the game (the simulation keeps running so online play stays in sync). */
  set paused(on: boolean) {
    this.#paused = on;
    this.input.enabled = !on;
    // Range Control's caption would read through the menu's pages (the loadout editor mid-match); its voice goes on.
    this.hud.root.classList.toggle('paused', on);
    if (on) this.#rumbler.stop();
    this.#driver?.setPaused?.(on);
  }

  /** Feels `r` on the pad, if the pad is the input in use and the player's play is live. */
  #rumble(r: Rumble | null): void {
    if (this.input.padMode && !this.#paused && !this.#inShot) this.#rumbler.play(r, this.#settings.padRumble);
  }

  get paused(): boolean {
    return this.#paused;
  }

  set message(text: string | null) {
    this.#message = text;
  }

  applySettings(settings: Settings): void {
    this.#settings = settings;
    setReticles(settings.reticles);
    this.input.settings = settings;
    const mix = mixOf(settings);
    this.#sound.setMix(mix);
    // The recorded voice has its bus; the stand-in speaks outside the audio graph, and takes the bus's level and the master as one volume.
    this.#announcer.volume = speechVolume(mix);
    // The team colours and the enemy marker's: the HUD follows at once, the world as its soldiers and rings are next built.
    useColourVision(settings.colourVision);
    this.hud.crosshair = settings.crosshair;
    this.hud.scale = hudScaleFor(settings.hudScale, HUD_SCALE_LIMITS[1]);
    if (!settings.captions) this.hud.caption(null);
  }

  /** The view as last drawn (vertical FOV in degrees, angles in radians): for scripts checking what the motion settings do. */
  get view(): { readonly fov: number; readonly pitch: number; readonly roll: number; readonly y: number } {
    const cam = this.#camera.camera;
    return { fov: cam.fov, pitch: cam.rotation.x, roll: cam.rotation.z, y: cam.position.y };
  }

  /** Starts fetching every weapon's models (first- and third-person) and the frag, settling once all are in. */
  preload(): Promise<void> {
    return Promise.all([this.#viewmodel.prepare(), this.#players.prepare(), this.#arsenal.loaded]).then(() => undefined);
  }

  /**
   * Splits warm-up across small per-category steps so no single frame compiles
   * every weapon, soldier, arsenal, effect, and plant shadow shader at once.
   */
  #warmUpSteps(): (() => (() => void)[])[] {
    return [
      () => {
        const flashes = [this.#viewFlash, this.#worldFlashes[0]!];
        for (const f of flashes) f.visible = true;
        return [
          this.#viewmodel.showAll(),
          () => {
            for (const f of flashes) f.visible = false;
          },
        ];
      },
      () => {
        this.#worldView.redrawShadow();
        return [this.#players.showSamples(this.#camera.camera), () => this.#worldView.redrawShadow()];
      },
      () => {
        this.#worldView.redrawShadow();
        return [this.#arsenal.showSamples(this.#camera.camera), () => this.#worldView.redrawShadow()];
      },
      () => [this.#effects.showSamples()],
      ...this.#worldView.showPlantBatches().map((show) => () => {
        this.#worldView.redrawShadow();
        return [show(), () => this.#worldView.redrawShadow()];
      }),
    ];
  }

  /**
   * Puts on show, for compiling, what only appears later and far from the
   * camera: the map's ending and the Outposts rings. Compiling culls to the
   * camera, so culling goes off with them. Returns what puts them back.
   */
  #showEnding(): () => void {
    // Lighting a material changes its shader, so it goes first.
    this.#worldView.lightMoving();
    const pieces: Object3D[] = [...this.#zoneRings.meshes];
    if (this.#ringWall) pieces.push(this.#ringWall.mesh);
    if (this.#nuke) pieces.push(this.#nuke.root);
    if (this.#worldView.train) pieces.push(this.#worldView.train.root);
    const restore: (() => void)[] = [];
    for (const piece of pieces) {
      piece.traverse((o) => {
        const { visible, frustumCulled } = o;
        restore.push(() => {
          o.visible = visible;
          o.frustumCulled = frustumCulled;
        });
        o.visible = true;
        o.frustumCulled = false;
      });
    }
    return () => {
      for (const put of restore) put();
    };
  }

  /** Set by `prepare`: the next frame drawn warms one category of shaders, then calls `done`. */
  #warmUp: { readonly show: () => (() => void)[]; readonly done: () => void } | null = null;

  /**
   * Gets the first moments of a match ready behind the loading screen: every
   * weapon (first-person and third-person) and the frag fetched, then one frame
   * drawn with all of them and soldiers in every look on show, so their
   * shaders compile now rather than in the first frames of play or at a
   * first weapon switch or kill. Settles within a few
   * seconds even if no frame is drawn (a hidden tab), then waits for those
   * shaders (see `#gpuDone`). The map's shaders go first, in small pieces with
   * nothing drawn until they are in, so that menus stay live throughout. Done
   * once: later calls wait for the same work. The frame with everything on show
   * can't be split up, so it waits for `moment`, when that is given, and
   * each piece before it for `breath`.
   */
  prepare(moment?: () => Promise<void>, breath?: () => Promise<void>): Promise<void> {
    this.#prepared ??= this.#prepare(moment, breath);
    return this.#prepared;
  }

  /** `prepare` is waiting for a frame to draw; a game kept ready off screen gets one from `frame` then. */
  get warming(): boolean {
    return this.#warmUp !== null;
  }

  /** `frame` draws: not while `prepare` builds shaders, when a frame's time says nothing of the picture's cost. */
  get drawing(): boolean {
    return !this.#holding;
  }

  #prepared: Promise<void> | null = null;

  /** Shaders are building: nothing is drawn, or the frame would build them all at once itself. */
  #holding = false;

  async #prepare(moment?: () => Promise<void>, breath?: () => Promise<void>): Promise<void> {
    this.#holding = true;
    // Compiling takes its list of objects at once, so the models have to be in it.
    await this.#worldView.modelsIn;
    await breath?.();
    this.#worldView.ensureReflections();
    const restore = this.#showEnding();
    const compiled = this.#pipeline.compile(breath).catch(() => undefined);
    restore();
    await compiled;
    this.#holding = false;
    await this.preload();
    await moment?.();
    for (const show of this.#warmUpSteps()) {
      await breath?.();
      await new Promise<void>((done) => {
        const timeout = setTimeout(finish, 3000);
        function finish(): void {
          clearTimeout(timeout);
          done();
        }
        this.#warmUp = { show, done: finish };
      });
    }
    this.#warmUp = null;
    await this.#gpuDone(20_000);
  }

  /**
   * Waits (at most `limit` ms) until the shaders asked for so far have compiled
   * and the GPU has finished the frames drawn so far. Nothing freezes without
   * this, but what lacks a shader is left out of the picture until it has one.
   */
  async #gpuDone(limit: number): Promise<void> {
    const queue = (this.#renderer.backend as { device?: { queue: { onSubmittedWorkDone(): Promise<void> } } }).device?.queue;
    if (!queue) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([pipelinesReady(this.#renderer).then(() => queue.onSubmittedWorkDone()), new Promise<void>((done) => (timer = setTimeout(done, limit)))]);
    clearTimeout(timer);
  }

  #resize(): void {
    const width = this.#canvas.clientWidth;
    const height = this.#canvas.clientHeight;
    if (width === 0 || height === 0) return;
    this.#renderer.setSize(width, height, false);
    this.#pipeline.setViewport(window.devicePixelRatio);
    this.#camera.resize(width, height);
    this.#viewmodel.resize(width / height);
  }

  #play(event: SoundEventName, params: SoundParams = {}): void {
    const at = params.position;
    // The nuke is heard through anything.
    const through = at !== undefined && !params.local && !event.startsWith('nuke') && muffled(this.#world, this.#listener, at);
    this.#sound.play(event, {
      ...params,
      environment: params.environment ?? environmentAt(this.#indoorZones, at ?? this.#listener),
      ...(through ? { muffled: true } : {}),
    });
  }

  #materialUnder(position: Vec3): Material {
    const hit = raycastWorld(this.#world, [position[0], position[1] + 0.1, position[2]], [position[0], position[1] - 0.5, position[2]]);
    return hit?.material ?? 'concrete';
  }

  #playerById(id: PlayerId): PlayerOutput | null {
    if (this.#cur && id === this.#driver?.selfId) return this.#cur;
    return this.#others.find((p) => p.id === id) ?? null;
  }

  #eyeOf(id: PlayerId): Vec3 | null {
    const p = this.#playerById(id);
    return p ? [p.position[0], p.position[1] + p.eyeHeight, p.position[2]] : null;
  }

  /** One rendered frame. Call from the renderer's animation loop. */
  frame(now: number, render = true): void {
    // The world's light and sky field are shared with the Practice Range kept behind the menu: this frame's shadow and
    // viewmodel read them before anything else, so they are taken back first.
    this.#worldView.show();
    const dt = this.#lastFrame === null ? 1 / 60 : Math.min(0.1, (now - this.#lastFrame) / 1000);
    this.#frameStart = this.#lastFrame ?? now - TICK_MS;
    this.#lastFrame = now;
    this.#fps = this.#fps * 0.95 + (1 / Math.max(1e-3, dt)) * 0.05;
    this.input.poll(now, dt);
    const driver = this.#driver;
    let alpha = 0;
    // A match that runs in the page holds still while paused; anything online keeps up with its server.
    if (driver && this.#paused && driver.pausesWithGame) this.#loop.reset();
    else if (driver) alpha = this.#loop.frame(now, (start, end) => this.#tick(driver, start, end));

    const realNowS = performance.now() / 1000;
    if (this.#slowMo && realNowS - this.#slowMo.startedAt >= this.#slowMo.duration) this.#slowMo = null;
    const slowScale = this.#slowMo ? slowMoTimeScale(realNowS - this.#slowMo.startedAt, this.#slowMo.duration, this.#reducedMotion()) : 1;
    const visualDt = dt * slowScale;
    const self = this.#cur;
    const look = this.input.angles;
    let eye: Vec3;
    let forward: Vec3;
    if (driver && self && this.#prev && this.#cmd && !this.overviewOnly) {
      const pose = this.#camera.update(
        { prev: this.#prev, cur: self, alpha, look, cmd: { yaw: this.#cmd.yaw, pitch: this.#cmd.pitch }, correction: driver.correction, dt: visualDt },
        this.#settings,
      );
      eye = pose.position;
      forward = viewDirection(pose.yaw, pose.pitch);
      this.input.aiming = self.weapon.ads > 0.5;
      this.input.pitchOffset = self.pitch - this.#cmd.pitch;
      this.input.setWeapon(self.weapon.slot, heldRow(self).handling.zoom.value);
      const speed = Math.hypot(self.velocity[0], self.velocity[2]);
      const lookDelta = { yaw: angleDelta(this.#lastLook.yaw, look.yaw), pitch: look.pitch - this.#lastLook.pitch };
      this.#viewmodel.root.visible = self.alive;
      this.#viewmodel.update(
        {
          weapon: self.weapon.id,
          optic: kitInHand(self.loadout, self.weapon)?.optic ?? null,
          attachments: kitInHand(self.loadout, self.weapon) ?? null,
          camo: camoOn(this.#settings.camos, self.weapon.id, masteryOf(this.#profileStore?.profile.weapons[self.weapon.id]?.kills ?? 0).level),
          grenade: self.grenade,
          action: self.weapon.action,
          actionTime: animTime(self, alpha),
          reload: self.weapon.reload,
          ammo: self.weapon.ammo,
          ads: self.weapon.ads,
          movement: self.movement,
          stance: self.stance,
          speed,
          grounded: self.movement !== 'airborne' && self.movement !== 'mantle' && self.movement !== 'ladder',
          lookDelta,
          velocity: self.velocity,
          yaw: pose.yaw,
          motion: this.#settings.cameraMotion,
          // Downed or Reviving, the hands are on neither gun nor frag.
          alive: self.alive && !self.downed && self.reviving === null,
        },
        visualDt,
        verticalFov(this.#settings.fov),
      );
      if (self.alive && !self.downed && self.reviving === null && self.grenade === null) {
        const heat = this.#barrelHeat.update(this.#simTime, dt);
        if (heat.shouldEmit) {
          this.#heatPortToggle = !this.#heatPortToggle;
          const anchor = self.weapon.ads < 0.35 && this.#heatPortToggle ? this.#viewmodel.ejectionPort : this.#viewmodel.muzzle;
          this.#effects.barrelHeatWisp(this.#viewToWorld(anchor), heat.intensity, self.weapon.ads);
        }
      }
      this.#worldView.follow(self.position);
      this.#lightViewmodel(eye, dt);
    } else {
      const o = this.#overview;
      const cam = this.#camera.camera;
      cam.position.set(o.position[0], o.position[1], o.position[2]);
      cam.rotation.set(o.pitch, o.yaw, 0);
      eye = o.position;
      forward = viewDirection(o.yaw, o.pitch);
      this.#viewmodel.root.visible = false;
      this.#worldView.follow(o.position);
    }
    const prepTime = this.preparation;
    const prep = (this.#prepShot = prepTime && self && !this.overviewOnly ? this.#preparationShot(prepTime, self) : null);
    if (prep) {
      // The Preparation's shot: the island, your Squad, then the dive to your eyes.
      const cam = this.#camera.camera;
      cam.position.set(prep.position[0], prep.position[1], prep.position[2]);
      cam.rotation.set(prep.pitch, prep.yaw, 0);
      eye = prep.position;
      forward = viewDirection(prep.yaw, prep.pitch);
      this.#viewmodel.root.visible = false;
      this.#worldView.follow(prep.stage === 'island' ? [prep.position[0], 0, prep.position[2]] : self!.position);
    }
    this.#effects.keyLight = prep?.light ?? null;
    setHaze(prep?.haze ?? 1);
    for (const c of this.#prepSounds.update(prep ? prepTime : null, performance.now() / 1000)) this.#play(c.event, c.params);
    if (this.#deathCam && (self?.alive || realNowS - this.#deathCam.startedAt >= DEATH_CAM_DURATION || driver?.match?.phase !== 'playing')) {
      this.#deathCam = null;
    }
    const presses = this.input.takeSpectate();
    const deathCam = !this.overviewOnly && !prep && self && !self.alive ? this.#deathCam : null;
    const watched = this.overviewOnly || prep || deathCam ? null : this.#spectated(presses);
    const eyes = watched !== null && this.#spectateView === 'eyes';
    if (deathCam) {
      const killer = this.#playerById(deathCam.killerId);
      if (killer) {
        deathCam.killerHp = killer.alive ? killer.health : 0;
        deathCam.lastKillerPos = [killer.position[0], killer.position[1] + killer.eyeHeight * 0.78, killer.position[2]];
      }
      const next = deathCamPose(deathCam.deathEye, deathCam.yaw, deathCam.pitch, deathCam.lastKillerPos, realNowS - deathCam.startedAt, visualDt);
      deathCam.yaw = next.yaw;
      deathCam.pitch = next.pitch;
      const cam = this.#camera.camera;
      cam.position.set(next.position[0], next.position[1], next.position[2]);
      cam.rotation.set(next.pitch, next.yaw, 0);
      eye = next.position;
      forward = viewDirection(next.yaw, next.pitch);
      this.#viewmodel.root.visible = false;
      this.#worldView.follow(next.position);
    } else if (watched) {
      // Out of the fight: the camera rides behind the watched player, pulled in short of any wall, and eases after them;
      // or it looks through their eyes, with their weapon in hand and their crosshair (ticket 32).
      let target: Vec3;
      let targetPitch: number;
      if (eyes) {
        target = [watched.position[0], watched.position[1] + watched.eyeHeight, watched.position[2]];
        targetPitch = watched.pitch;
      } else {
        // Over the right shoulder, as third-person shooters frame it (ticket 110): the camera orbits with their aim,
        // so the screen's centre runs alongside the line they look down and their body stands left of it, never over it.
        targetPitch = Math.max(-0.7, Math.min(0.55, watched.pitch));
        target = followCamera((a, b) => raycastWorld(this.#world, a, b)?.t ?? null, watched.position, watched.eyeHeight, watched.yaw, targetPitch);
      }
      // The same player is followed smoothly; a switch glides to someone near and cuts to someone far; their eyes are exact.
      const was = this.#follow;
      const same = was?.id === watched.id && was.eyes === eyes ? was : null;
      const glide = !same && was && !eyes && Math.hypot(target[0] - was.eye[0], target[1] - was.eye[1], target[2] - was.eye[2]) < SPECTATE_GLIDE ? was : null;
      const from = same ?? glide ?? { eye: target, yaw: watched.yaw, pitch: targetPitch };
      const k = same || glide ? 1 - Math.exp(-dt * (eyes ? 30 : glide ? 6 : 12)) : 1;
      eye = eyes ? target : [from.eye[0] + (target[0] - from.eye[0]) * k, from.eye[1] + (target[1] - from.eye[1]) * k, from.eye[2] + (target[2] - from.eye[2]) * k];
      const yaw = from.yaw + angleDelta(from.yaw, watched.yaw) * k;
      const pitch = from.pitch + (targetPitch - from.pitch) * k;
      this.#follow = { eye, yaw, pitch, id: watched.id, eyes };
      const cam = this.#camera.camera;
      cam.position.set(eye[0], eye[1], eye[2]);
      cam.rotation.set(pitch, yaw, 0);
      forward = viewDirection(yaw, pitch);
      if (eyes) this.#theirWeapon(watched, eye, yaw, pitch, alpha, dt);
      else {
        this.#viewmodel.root.visible = false;
        this.#eyesLook = null;
      }
      this.#worldView.follow(watched.position);
    } else if (this.#follow && this.#spectator.watching !== null && !this.overviewOnly && !prep) {
      // Stepped to someone too far to have been sent: hold the shot until the server, told whom you watch, sends them.
      const f = this.#follow;
      const cam = this.#camera.camera;
      cam.position.set(f.eye[0], f.eye[1], f.eye[2]);
      cam.rotation.set(f.pitch, f.yaw, 0);
      eye = f.eye;
      forward = viewDirection(f.yaw, f.pitch);
      this.#viewmodel.root.visible = false;
    } else {
      this.#follow = null;
      this.#eyesLook = null;
    }
    const shot = this.#endingShot;
    const ending = shot && !this.#slowMo ? this.#sinceMatchEnd(driver) : null;
    this.#inShot = ending !== null;
    if (shot && ending !== null) {
      // The map's ending plays as a shot of its own, like a cut scene: everyone watches the nuke or the train, wherever they stood.
      const pose = shotPose(shot, ending);
      const shake = this.#nuke ? nukeFrame(ending, this.#nuke.distanceTo(pose.position)).shake * SHOT_SHAKE : 0;
      const cam = this.#camera.camera;
      cam.position.set(pose.position[0], pose.position[1], pose.position[2]);
      cam.rotation.set(pose.pitch + (Math.random() - 0.5) * shake, pose.yaw + (Math.random() - 0.5) * shake, 0);
      if (Math.abs(cam.fov - shot.fov) > 1e-4) {
        cam.fov = shot.fov;
        cam.updateProjectionMatrix();
      }
      eye = pose.position;
      forward = viewDirection(pose.yaw, pose.pitch);
      this.#viewmodel.root.visible = false;
      this.#worldView.follow(eye);
    }
    const cinema = this.cinema;
    const cam = this.#camera.camera;
    if (cinema) {
      this.#cinemaFov ??= cam.fov;
      cam.position.set(cinema.position[0], cinema.position[1], cinema.position[2]);
      cam.rotation.set(cinema.pitch, cinema.yaw, cinema.roll ?? 0, 'YXZ');
      const fov = cinema.fov ?? this.#cinemaFov;
      if (Math.abs(cam.fov - fov) > 1e-4) {
        cam.fov = fov;
        cam.updateProjectionMatrix();
      }
      eye = cinema.position;
      forward = viewDirection(cinema.yaw, cinema.pitch);
      this.#viewmodel.root.visible = false;
      this.#worldView.follow(eye);
    } else if (this.#cinemaFov !== null) {
      cam.fov = this.#cinemaFov;
      cam.updateProjectionMatrix();
      this.#cinemaFov = null;
    }
    this.#lastLook = look;
    this.#sound.setListener(eye, forward, [0, 1, 0]);
    this.#listener = eye;
    for (const c of this.#ambience.update(performance.now() / 1000, environmentAt(this.#indoorZones, eye) === 'indoor')) this.#play(c.event, c.params);

    if (driver) {
      this.#others = driver.others(alpha);
      const teams = driver.match ? teamMode(driver.match.mode) : false;
      // Your own soldier stands with your Squad while the Preparation's camera is on them.
      // Through someone's eyes, their own body would fill the view.
      // A film camera sees your own soldier as one of the others.
      const shown = ((prep && prep.stage !== 'dive') || (this.cinema && this.#cur?.alive)) && this.#cur ? [...this.#others, this.#cur] : eyes && !this.cinema ? this.#others.filter((p) => p.id !== watched.id) : this.#others;
      // Each soldier at its distance's level from the camera (full near, cheap mid, instanced far), nearer through a scope.
      const zoom = Math.tan(verticalFov(this.#settings.fov) / 2) / Math.tan((this.#camera.camera.fov * Math.PI) / 360);
      // A soldier the camera stands inside is not drawn, except in a framed shot (the Preparation, a film, a map's ending), which places its camera itself,
      // and the player watched over the shoulder, whom a camera pulled in short of a wall would otherwise lose.
      const clear = !prep && !cinema && !this.#inShot ? { except: watched && !eyes ? watched.id : null } : null;
      this.#players.update(shown, visualDt, { teams, self: teams ? (this.#cur?.team ?? null) : null }, eye, zoom, clear);
      this.#worldView.zoom(zoom);
      this.#arsenal.grenades(driver.grenades(), alpha);
      const clouds = smokeCloudsOf(driver.grenades());
      this.#effects.smokeClouds(clouds, driver.serverTime, dt);
      const targetSmoke = smokeVeilStrength(eye, clouds, driver.serverTime);
      this.#smokeVeil += (targetSmoke - this.#smokeVeil) * Math.min(1, dt * 10);
      if (this.#smokeVeil < 0.002 && targetSmoke === 0) this.#smokeVeil = 0;
      this.#pipeline.setSmoke(this.#smokeVeil);
      this.#arsenal.glints(this.#others, eye, this.#camera.camera);
      this.#supplyDrops?.update(this.#royale, driver.serverTime, this.#camera.camera, dt);
      this.#rebootView?.update(this.#royale, driver.serverTime, dt);
      this.#standProps(driver);
      this.#sendPings(driver, eye, forward);
    }
    this.#updateNuke(driver, eye);
    this.#updateTrain(driver, eye);
    // Charge's keypad, beeping and tools; the round's state stands through the intermission, so the last defuse is heard too.
    const objective = driver?.match?.objective;
    for (const c of this.#chargeSounds.update(objective?.kind === 'charge' ? objective : null, performance.now() / 1000, (id) => this.#playerById(id)?.position ?? null)) this.#play(c.event, c.params);
    this.#zoneRings.update(driver?.match?.phase === 'playing' && objective?.kind === 'outposts' ? objective.zones : null, performance.now() / 1000);
    this.#updateRing(driver, eye);
    this.#updateScore(driver, dt);
    this.#effects.update(visualDt, this.#camera.camera);
    this.#tracers.update(visualDt, this.#camera.camera);
    // A shot lifts the bloom a little, so the flash itself flares. Lifted further, every bright edge in the frame flared with it:
    // a sunlit handrail over the player's head flashed into a glowing beam on each shot (review 2026-11-12e).
    const blind = this.#blindness();
    this.#pipeline.setBlind(blind);
    this.#pipeline.bloomBoost = this.#effects.flashStrength * 0.12 + blind * 0.45;
    this.#updateHud(dt, eye, forward);
    if (render && !this.#holding) {
      const warm = this.#warmUp;
      this.#worldView.frame(this.#camera.camera);
      const restore = warm ? warm.show() : [];
      this.#worldView.lightMoving();
      this.#pipeline.render();
      for (const put of restore) put();
      if (warm) {
        this.#warmUp = null;
        warm.done();
      }
    }
  }

  /**
   * The end-of-match nuke, from the time since the match ended: the siren
   * as the intermission starts, then the flash, cloud, grade and shake, and
   * the blast (which the sound system delays by its distance, like the
   * shock). A player who joins part-way through sees it from that moment and
   * hears only what is still to come.
   */
  #updateNuke(driver: GameDriver | null, eye: Vec3): void {
    const t = this.#nuke ? this.#sinceMatchEnd(driver) : null;
    this.#nuke?.update(t);
    if (t === null || !this.#nuke || !this.#nukeAt) {
      this.#nukeHeard = { siren: false, blast: false };
      this.#pipeline.setNuke(0, 0);
      return;
    }
    if (!this.#nukeHeard.siren) {
      this.#nukeHeard.siren = true;
      if (t < 1.5) this.#play('nukeSiren', { position: this.#nukeAt.siren });
    }
    if (!this.#nukeHeard.blast && t > DETONATION - 0.1) {
      this.#nukeHeard.blast = true;
      if (t < DETONATION + 0.5) this.#play('nukeBlast', { position: this.#nukeAt.groundZero, when: Math.max(0, DETONATION - t) });
    }
    const f = nukeFrame(t, this.#nuke.distanceTo(eye));
    this.#pipeline.setNuke(f.flash, f.grade);
    if (f.shake > 0.02) {
      const s = f.shake * 0.5;
      this.#camera.kick((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s * 1.5);
    }
  }

  /** Seconds since the match ended, through the intermission (or the previewed moment, with no match on); null while one is played. */
  #sinceMatchEnd(driver: GameDriver | null): number | null {
    return driver ? sinceMatchEnd(driver.match, driver.serverTime) : this.previewEnding;
  }

  /** The end-of-match freight train, from the time since the match ended: where it is, and what it sounds like from here. */
  #updateTrain(driver: GameDriver | null, eye: Vec3): void {
    const t = this.#sinceMatchEnd(driver);
    this.#worldView.train?.update(t);
    for (const c of this.#trainSounds?.update(t, eye) ?? []) this.#play(c.event, c.params);
  }

  /** Votes for the next match's mode, while the vote is open. */
  #vote(mode: ModeId): void {
    const driver = this.#driver;
    if (!driver?.match || driver.match.phase !== 'vote') return;
    this.#myVote = mode;
    driver.vote(mode);
    this.#play('hitMarker');
  }

  /** Whether a loadout change re-arms you where you stand: alive in the opening Countdown or a round's freeze (as the server does it). */
  get picksAtOnce(): boolean {
    return this.#cur?.alive === true && (this.#charge?.phase === 'freeze' || this.#counting());
  }

  /** Whether 1, 2 and 3 pick the next life's loadout now: dead in a match being played that has a next life, the game not paused. */
  #picksLoadout(): boolean {
    const self = this.#cur;
    const match = this.#driver?.match;
    return !this.paused && !!self && !self.alive && (!match || (match.phase === 'playing' && pickedLoadouts(match.mode)));
  }

  /** Whether the match has a next life whose loadout can be picked now: none in a Battle Royale or gun game, nor once it is over. */
  #offersKits(): boolean {
    const match = this.#driver?.match;
    return !match || (match.phase === 'playing' && pickedLoadouts(match.mode));
  }

  /** Back in the fight within the plates' fade: a click or tap still lands, for the life after this one. */
  #kitsLeaving(): boolean {
    return !this.paused && this.#cur?.alive === true && this.#simTime - this.#respawnedAt < KIT_FADE && this.#offersKits();
  }

  /**
   * Picks kept loadout `index` for the next life (PLAN item 9d). The respawn never waits for it: picked after the
   * respawn, it goes with the life after this one, and a notice says so.
   */
  #pickLoadout(index: number): void {
    const set = this.#settings.loadouts[index];
    if (!set || index === this.#settings.loadoutSet) return;
    this.onPickLoadout?.(index);
    this.#play('hitMarker');
    // A round's freeze and the opening Countdown hand the new loadout over at once: no notice for that.
    if (this.#cur?.alive && this.#charge?.phase !== 'freeze' && !this.#counting()) this.hud.toast(`${set.name} from your next life`, 3);
  }

  /**
   * Back in the fight carrying something other than the loadout picked: online, a pick that left in the last moment
   * before the server's respawn goes with the life after. The same notice says so.
   */
  #pickMissed(self: PlayerOutput): void {
    if (!this.#offersKits() || !self.loadout) return;
    const set = this.#settings.loadouts[this.#settings.loadoutSet];
    if (!set) return;
    const xp = this.#profileStore?.profile.xp;
    const want = xp === undefined ? set.loadout : openLoadout(set.loadout, xp);
    const has = self.loadout;
    if (want.primary !== has.primary || want.secondary !== has.secondary || (want.tactical ?? null) !== (has.tactical ?? null)) this.hud.toast(`${set.name} from your next life`, 3);
  }

  /** The death screen's loadout plates (PLAN item 9d): dead with a next life to come, and fading for a moment after it starts. */
  #kitPlates(): KitPlatesState | null {
    const self = this.#cur;
    if (!self || this.#inShot || !this.#offersKits()) return null;
    const leaving = self.alive && this.#simTime - this.#respawnedAt < KIT_FADE;
    if (self.alive && !leaving) return null;
    const xp = this.#profileStore?.profile.xp;
    const sets = this.#settings.loadouts.map((set) => {
      // What the next life would carry: a gun not yet open plays as its slot's first gun.
      const guns = xp === undefined ? set.loadout : openLoadout(set.loadout, xp);
      return { name: set.name, primary: guns.primary, secondary: guns.secondary, tactical: guns.tactical ?? null };
    });
    const fresh = leaving ? this.#freshFading : this.#newGun();
    // Seen, not behind a page of the pause menu: a death sat out in Settings passes on nothing.
    if (!self.alive && !this.paused) this.#freshShown = fresh;
    return { sets, chosen: this.#settings.loadoutSet, input: this.input.padMode ? 'pad' : this.input.touchMode ? 'touch' : 'keys', leaving, fresh };
  }

  /** The gun opened and in none of the kept loadouts that the death screen offers (PLAN item 9d), or null. */
  #newGun(): WeaponId | null {
    const xp = this.#profileStore?.profile.xp;
    if (xp === undefined || !this.onEquip) return null;
    return newGunOffer(this.#settings.loadouts.map((set) => set.loadout), xp, newGunPasses());
  }

  /**
   * Takes the new gun from its slim plate: into the lit loadout's slot for it, with its gunsmith build, for the next
   * life (picked in the fade after the respawn, the life after, with the same notice as a plate's pick).
   */
  #takeNewGun(): void {
    // In the fade, the gun its plate shows; dead, the one offered now.
    const id = this.#cur?.alive ? this.#freshFading : this.#newGun();
    if (!id) return;
    tookNewGun(id);
    this.#freshShown = null;
    this.#freshFading = null;
    this.onEquip?.(id);
    this.#play('hitMarker');
    if (this.#cur?.alive && this.#charge?.phase !== 'freeze' && !this.#counting()) this.hud.toast(`${STATS.weapons[id].traits.name} from your next life`, 3);
  }

  /** At a match's end, puts the next gun it opened into the loadout (PLAN item 7). */
  #equipNext(): void {
    for (const id of this.#keeper.gain?.unlocks ?? []) if (this.hud.equip(id)) break;
  }

  /** Whether Play again stands at this match's end: a Bot Match (its server in this page) over, not a Battle Royale. */
  #canPlayAgain(): boolean {
    const driver = this.#driver;
    const match = driver?.match;
    return !!this.onPlayAgain && driver?.pausesWithGame === true && !!match && (match.phase === 'nuke' || match.phase === 'vote') && match.mode !== 'battle-royale';
  }

  /** Play again pressed at a Bot Match's end: the same match starts at once (PLAN item 7). */
  #playAgain(): void {
    if (this.paused || !this.#canPlayAgain()) return;
    this.#play('hitMarker');
    this.onPlayAgain?.();
  }

  /** The host asks for a random next match at a match's end, or takes it back (ticket 115). */
  #toggleRandom(): void {
    const driver = this.#driver;
    const match = driver?.match;
    if (!driver || !match?.lobby || (match.phase !== 'nuke' && match.phase !== 'vote') || match.mode === 'battle-royale') return;
    if (match.lobby.host === null || match.lobby.host !== driver.selfId) return;
    driver.randomNext(!match.lobby.random);
    this.#play('hitMarker');
  }

  #updateHud(dt: number, eye: Vec3, forward: Vec3): void {
    const driver = this.#driver;
    if (!driver) return;
    // The match card's time alive and route: a Battle Royale in play, past its Preparation, while you're in the fight.
    this.#log.self = driver.selfId;
    const inFight = this.#royale !== null && driver.match?.preparation === null && this.#cur?.alive === true && !this.#inShot;
    this.#log.sample(dt, inFight ? this.#cur!.position : null);
    const match = driver.match;
    if (!match || match.phase === 'playing') this.#myVote = null;
    this.#keepProfile(dt, driver);
    this.#course?.clock.paint(this.#courseFace());
    this.#drill?.view.update(dt, this.#drill.run.activeIds, this.#drill.run.active);
    this.#drill?.hud.paint(this.#drillFace());
    // The population sign: everyone in the lobby (at least you) and this match's kills.
    this.#worldView.setPopulation(Math.max(driver.scores.length, this.#cur ? 1 : 0), driver.scores.reduce((n, s) => n + s.kills, 0));
    const cam = this.#camera.camera;
    const pixelsPerDegree = this.#canvas.clientHeight / 2 / Math.tan((cam.fov * Math.PI) / 360) / (180 / Math.PI);
    const status = driver.status;
    const showOverlay = this.#settings.showRangeOverlay && this.#inRange();
    const action = this.#action();
    // While a crate opens or a Reboot runs, its bar says so in the prompt's place.
    const prompt = action ? null : this.#prompt();
    this.#aimHelp(eye, forward);
    this.#rumbler.update();
    const hint = this.#hint(dt);
    const playing = !match || match.phase === 'playing';
    this.input.touchContext = {
      state: !playing || this.#inShot ? 'over' : this.#cur?.alive ? 'fight' : this.#lastPanel ? 'spectate' : 'wait',
      use: prompt !== null || action !== null,
      board: driver.online && driver.scores.length > 0,
      ping: match !== null && match !== undefined && playing && (teamMode(match.mode) || match.mode === 'battle-royale'),
      map: this.#royale !== null,
      mapOpen: this.input.mapOpen,
      grenades: this.#cur?.grenades ?? 0,
      tactical: this.#cur?.loadout.tactical ?? null,
      tacticals: this.#cur?.tacticals ?? 0,
    };
    // The HUD's own buttons (Play again, Random next match, Equip) show the pad's glyphs while the pad is in use.
    this.hud.root.classList.toggle('pad', this.input.padMode);
    if (this.#radar.step(dt)) this.#play('uavPing');
    this.hud.update({
      self: this.#inShot ? null : this.#cur,
      allies: this.#allyTags(eye),
      spectator: this.#spectatorPanel(),
      spectatorAim: this.#follow?.eyes && !this.#inShot ? (this.#playerById(this.#follow.id) ?? null) : null,
      // Not while a step's shot holds on the last one: the plate would show their gun under the new one's name.
      watched: this.#follow && this.#follow.id === this.#spectator.watching && !this.#inShot && !this.#cur?.alive ? (this.#playerById(this.#follow.id) ?? null) : null,
      pixelsPerDegree,
      fps: this.#fps,
      ping: driver.ping === null ? null : driver.ping * 1000,
      showFps: this.#settings.showFps,
      showPing: this.#settings.showPing,
      showOverlay,
      targetDistance: showOverlay ? this.#rangeStats.distance(this.#simTime, () => this.#targetDistance(eye, forward)) : null,
      scores: driver.scores,
      pings: driver.pings,
      selfId: driver.selfId,
      showScoreboard: this.input.scoreboard && driver.online,
      match: match
        ? {
            status: match,
            // Through the opening countdown the clock stands at the full time limit.
            secondsLeft:
              match.objective?.kind === 'charge' && match.phase === 'playing'
                ? match.objective.remaining
                : match.phaseEnds === null
                  ? null
                  : match.phase === 'playing' && match.timeLimit !== null
                    ? Math.min(match.timeLimit, match.phaseEnds - driver.serverTime)
                    : match.phaseEnds - driver.serverTime,
            countdown: match.countdownEnds === null || match.countdownEnds === undefined ? null : match.countdownEnds - driver.serverTime,
            joined: match.phase === 'playing' && performance.now() / 1000 < this.#goalUntil,
            team: teamMode(match.mode) ? (this.#cur?.team ?? null) : null,
            myVote: this.#myVote,
            playAgain: this.#canPlayAgain(),
            botMatch: driver.pausesWithGame === true,
          }
        : null,
      respawnIn: match && (match.phase !== 'playing' || match.objective?.kind === 'charge') ? null : driver.respawnIn,
      prompt,
      hint,
      message: this.#message ?? (status === 'playing' ? null : status === 'connecting' ? 'Connecting…' : status === 'reconnecting' ? 'Reconnecting…' : status),
      zones: this.#zoneMarkers(eye),
      charge: this.#chargeHud(eye),
      royale: this.#royaleHud(forward),
      victory: victoryTime(driver.match, driver.serverTime) === null ? null : victoryCard(driver.match?.result, driver.scores, driver.selfId),
      matchCard: this.#matchCard(),
      gain: this.#keeper.gain,
      recap: this.#royale && this.#cur?.alive && this.#cur.downed ? this.#log.recap : null,
      pingMarks: { marks: this.#pingMarks(eye), wheel: this.input.pingWheel },
      tactical: this.#cur?.loadout.tactical ?? null,
      blinded: this.#blindness(),
      grenades: grenadeWarnings(this.#cur, driver.grenades(), driver.serverTime, match !== null && match !== undefined && (teamMode(match.mode) || match.mode === 'battle-royale')),
      action,
      kits: this.#kitPlates(),
      killerCard: this.#deathCam
        ? {
            name: this.#deathCam.killerName,
            bot: this.#deathCam.killerBot,
            weapon: this.#deathCam.weapon,
            distance: this.#deathCam.distance,
            hp: this.#deathCam.killerHp,
            headshot: this.#deathCam.headshot,
          }
        : null,
      finalKill: this.#slowMo ? this.#slowMo.card : null,
      minimap: minimapState({
        mapId: match?.map ?? 'arena',
        match: match ?? null,
        self: this.#inShot ? null : this.#cur,
        others: this.#others,
        zones: this.#zones,
        sites: this.#sites,
        radar: this.#radar,
      }),
      dt,
    });
  }

  /** How bright a flash has turned your view (0 to 1): overexposed white-gold burn-in with smooth exponential recovery. */
  #blindness(): number {
    const b = this.#blind;
    if (!b) return 0;
    const t = performance.now() / 1000 - b.at;
    if (t >= b.duration || !this.#cur?.alive) {
      this.#blind = null;
      return 0;
    }
    return blindRecovery(t, b.duration, b.strength);
  }

  /** The crates landed and the Beacons as solids, in the world drawn and in prediction's, so you walk round them as the server has you do. */
  #standProps(driver: GameDriver): void {
    const state = this.#royale;
    for (const world of new Set([this.#world, driver.prediction ?? this.#world])) {
      const key = this.#propsKeys.get(world) ?? '';
      const next = standProps(world, state, driver.serverTime, key);
      if (next !== key) this.#propsKeys.set(world, next);
    }
  }

  /** Sends the pings asked for since the last frame: what the crosshair is on, or the wheel's choice there. */
  #sendPings(driver: GameDriver, eye: Vec3, forward: Vec3): void {
    const asked = this.input.takePings();
    const self = this.#cur;
    if (asked.length === 0 || !self?.alive || driver.match?.phase !== 'playing' || this.#inShot) return;
    const reach = STATS.ping.reach.value;
    const hit = raycastWorld(this.#world, eye, [eye[0] + forward[0] * reach, eye[1] + forward[1] * reach, eye[2] + forward[2] * reach]);
    const teams = teamMode(driver.match.mode);
    const enemies = this.#others
      .filter((p) => p.alive && (!teams || p.team !== self.team))
      .map((p) => ({ id: p.id, at: [p.position[0], p.position[1] + p.eyeHeight * 0.75, p.position[2]] as Vec3 }));
    for (const kind of asked) {
      const ping = aimPing({ eye, forward, hit: hit?.point ?? null, enemies, royale: this.#royale, team: self.team }, kind);
      if (ping) driver.mark(ping);
    }
  }

  /** The pings standing, each where it shows on the screen; none while the island map is open or a shot plays. */
  #pingMarks(eye: Vec3): PingScreenMark[] {
    const driver = this.#driver;
    if (!driver || this.#inShot || this.input.mapOpen) return [];
    return this.#pingBoard.live(driver.serverTime).flatMap((m) => {
      const at: Vec3 = [m.position[0], m.position[1] + (m.kind === 'enemy' ? 0.6 : 0.4), m.position[2]];
      const s = this.#project(at, eye);
      return s ? [{ id: m.id, kind: m.kind, name: m.name, ...s }] : [];
    });
  }

  /** The bar over the prompt while you open a crate or reboot at a Beacon. */
  #action(): { label: string; share: number } | null {
    const state = this.#royale;
    const driver = this.#driver;
    const selfId = driver?.selfId;
    if (!state || !driver || !selfId) return null;
    const share = (since: number, of: number) => Math.max(0, Math.min(1, (driver.serverTime - since) / of));
    const drop = state.drops?.find((d) => d.opening?.by === selfId);
    // The prompt's own words (who is being rebooted, the seconds left) go over the bar.
    if (drop?.opening) return { label: this.#prompt() ?? 'Opening Supply Drop', share: share(drop.opening.since, STATS.royale.supplyDrop.openTime.value) };
    const beacon = state.beacons?.find((b) => b.channel?.by === selfId);
    if (beacon?.channel) return { label: this.#prompt() ?? 'Rebooting', share: share(beacon.channel.since, STATS.royale.reboot.channel.value) };
    return null;
  }

  /** A tag over each ally (ticket 52). Sight lines to them are checked ten times a second, not every frame. */
  #allyTags(eye: Vec3): AllyTag[] {
    const driver = this.#driver;
    const match = driver?.match;
    const self = this.#cur;
    if (!driver || !match || match.phase !== 'playing' || !self || this.#inShot) return [];
    const watched = this.#spectator.watching === null ? null : this.#playerById(this.#spectator.watching);
    const view = self.alive ? self : (watched ?? self);
    const allies = alliesOf(this.#others, view.id, self.team, match.mode);
    if (allies.length === 0) return [];
    const cam = this.#camera.camera;
    const w = this.#canvas.clientWidth;
    const h = this.#canvas.clientHeight;
    const now = performance.now();
    const reach = STATS.royale.reviveReach.value;
    const canRevive = self.alive && !self.downed;
    const seenAllies = allies.map((p): AllySeen => {
      const top = p.position[1] + p.eyeHeight;
      const seen = this.#allySight.seen(p.id, now, () => !sightBlocked(this.#world, eye, [p.position[0], top, p.position[2]]));
      const v = new Vector3(p.position[0], top + 0.55, p.position[2]).project(cam);
      // Behind the camera the projection mirrors: flip it back.
      const behind = v.z > 1;
      const flat = Math.hypot(p.position[0] - view.position[0], p.position[2] - view.position[2]);
      const inReach = p.downed !== null && canRevive && flat <= reach && Math.abs(p.position[1] - self.position[1]) <= reach;
      return { id: p.id, name: driver.nameOf(p.id), distance: flat, downed: p.downed !== null, inReach, seen, x: (((behind ? -v.x : v.x) + 1) / 2) * w, y: ((1 - v.y) / 2) * h, behind };
    });
    // Off screen, only a Battle Royale squad holds the edges; a teammate in the team modes waits until in view.
    return allyTags(seenAllies, w, h, this.input.touchMode, match.mode === 'battle-royale', this.#cornerPanel());
  }

  /** The Charge round, while one is on. */
  get #charge(): ChargeState | null {
    const match = this.#driver?.match;
    return match?.phase === 'playing' && match.objective?.kind === 'charge' ? match.objective : null;
  }

  /** The button prompt: the loadout screen (dead, at the range's station, or in a round's freeze), planting and defusing, or a Revive. */
  #prompt(): string | null {
    const self = this.#cur;
    const match = this.#driver?.match;
    if (!self || (match && match.phase !== 'playing')) return null;
    const charge = this.#charge;
    if (!self.alive && match?.mode === 'battle-royale') return null;
    // Gun game hands out the ladder's gun: no loadout to offer, dead or at the countdown.
    const offers = !match || pickedLoadouts(match.mode);
    // Dead, the loadout plates are the offer (PLAN item 9d), with no prompt over them.
    if (!self.alive) return null;
    if (offers && (this.#atStation(self) || charge?.phase === 'freeze' || this.#counting())) return `${this.#useLabel()}  Loadout`;
    if (charge && !charge.action) {
      if (charge.phase === 'live' && charge.carrier === self.id && this.#sites.some((s) => inSite(s, self.position))) return `Hold ${this.#useLabel()}  Plant`;
      const p = charge.planted?.position;
      if (charge.phase === 'planted' && p && self.team !== charge.attackers && Math.hypot(self.position[0] - p[0], self.position[2] - p[2]) <= DEFUSE_RANGE) return `Hold ${this.#useLabel()}  Defuse`;
    }
    const mate = this.#revivable(self);
    if (mate) return `Hold ${this.#useLabel()}  Revive ${this.#driver?.nameOf(mate.id) ?? ''}`;
    const royale = this.#royale;
    const driver = this.#driver;
    const reboot = royale && driver ? rebootPrompt(self, royale, driver.serverTime, this.#useLabel(), (id) => driver.nameOf(id)) : null;
    if (reboot) return reboot;
    return royale && this.#driver ? dropPrompt(self, royale, this.#driver.serverTime, this.#useLabel()) : null;
  }

  /** The Downed squadmate a Revive would start on (the nearest in reach nobody is at yet), as the simulation picks it. */
  #revivable(self: PlayerOutput): PlayerOutput | null {
    if (self.downed || self.reviving !== null) return null;
    const reach = STATS.royale.reviveReach.value;
    let best: PlayerOutput | null = null;
    let nearest = Infinity;
    for (const p of this.#others) {
      if (!p.downed || p.downed.revive > 0 || p.team !== self.team) continue;
      const flat = Math.hypot(p.position[0] - self.position[0], p.position[2] - self.position[2]);
      if (flat > reach || Math.abs(p.position[1] - self.position[1]) > reach || flat >= nearest) continue;
      best = p;
      nearest = flat;
    }
    return best;
  }

  /**
   * Who a player out of the fight watches (see Spectator), or null. Charge's dead wait for the next round; Battle Royale's are out for the match.
   * Fire and Aim step to the next and previous player, Jump changes the view; when the one watched is put out, it moves on and says who did it.
   */
  #spectated(presses: readonly SpectateInput[]): PlayerOutput | null {
    const driver = this.#driver;
    const match = driver?.match;
    const mode = match?.mode ?? null;
    const playing = match?.phase === 'playing' && (mode !== 'charge' || this.#charge !== null);
    const view = this.#spectateChoice(mode, playing);
    let id = this.#spectator.update(view);
    const lost = this.#spectator.lost;
    if (lost !== null && driver) this.#spectateNotice = { text: spectatorNotice(driver.nameOf(lost), this.#outBy.get(lost) ?? null), until: performance.now() + SPECTATE_NOTICE_MS };
    if (id !== null)
      for (const press of presses) {
        if (press === 'view') this.#spectateView = this.#spectateView === 'follow' ? 'eyes' : 'follow';
        else id = this.#spectator.step(view, press === 'next' ? 1 : -1);
      }
    driver?.watch(id);
    return id === null ? null : (this.#others.find((p) => p.id === id) ?? null);
  }

  /** What the spectator chooses from: the seats in view and, in Battle Royale, the rest of the match from the scoreboard. */
  #spectateChoice(mode: ModeId | null, playing: boolean): SpectateView {
    const driver = this.#driver;
    return { mode, playing, self: this.#cur, players: withRoster(mode, this.#others, driver?.scores ?? [], driver?.selfId ?? null), killer: this.#killer };
  }

  /** Watching through someone's eyes: their weapon in your hands as it moves in theirs, lit where they stand. */
  #theirWeapon(p: PlayerOutput, eye: Vec3, yaw: number, pitch: number, alpha: number, dt: number): void {
    const last = this.#eyesLook?.id === p.id ? this.#eyesLook : null;
    const lookDelta = last ? { yaw: angleDelta(last.yaw, yaw), pitch: pitch - last.pitch } : { yaw: 0, pitch: 0 };
    this.#eyesLook = { id: p.id, yaw, pitch };
    this.#viewmodel.root.visible = true;
    this.#viewmodel.update(
      {
        weapon: p.weapon.id,
        optic: kitInHand(p.loadout, p.weapon)?.optic ?? null,
        attachments: kitInHand(p.loadout, p.weapon) ?? null,
        grenade: p.grenade,
        action: p.weapon.action,
        actionTime: animTime(p, alpha),
        reload: p.weapon.reload,
        ammo: p.weapon.ammo,
        ads: p.weapon.ads,
        movement: p.movement,
        stance: p.stance,
        speed: Math.hypot(p.velocity[0], p.velocity[2]),
        grounded: p.movement !== 'airborne' && p.movement !== 'mantle' && p.movement !== 'ladder',
        lookDelta,
        velocity: p.velocity,
        yaw,
        motion: this.#settings.cameraMotion,
        alive: p.alive && !p.downed && p.reviving === null,
      },
      dt,
      verticalFov(this.#settings.fov),
    );
    this.#lightViewmodel(eye, dt);
  }

  /** The spectator's panel: who you watch, their health, kills and side, and the keys (ticket 32). */
  #spectatorPanel(): SpectatorPanelState | null {
    const driver = this.#driver;
    const id = this.#spectator.watching;
    const watched = id === null || this.#inShot ? null : this.#playerById(id);
    if (!driver || id === null || this.#inShot || this.#cur?.alive || !this.#follow) return (this.#lastPanel = null);
    if (!watched) {
      // Stepped to someone not sent yet: the panel names them while the shot holds.
      const held = this.#lastPanel;
      if (!held) return null;
      const order = this.#spectator.order(this.#spectateChoice(driver.match?.mode ?? null, true));
      return { ...held, name: driver.nameOf(id), bot: driver.scores.some((s) => s.id === id && s.bot), index: order.findIndex((p) => p.id === id) + 1, of: order.length };
    }
    const mode = driver.match?.mode ?? null;
    const scores = driver.scores;
    const side = scores.filter((s) => s.team === watched.team && s.id !== watched.id);
    const solo = mode === 'battle-royale' ? side.length === 0 : !teamMode(mode ?? 'ffa');
    const mates = solo
      ? []
      : side.map((s) => {
          const p = s.id === driver.selfId ? this.#cur : this.#others.find((o) => o.id === s.id);
          return { name: s.id === driver.selfId ? 'You' : driver.nameOf(s.id), state: !p?.alive ? ('out' as const) : p.downed ? ('downed' as const) : ('up' as const) };
        });
    const order = this.#spectator.order(this.#spectateChoice(mode, true));
    const pad = this.input.padMode;
    const b = this.#settings.bindings;
    const notice = this.#spectateNotice && performance.now() < this.#spectateNotice.until ? this.#spectateNotice.text : null;
    return (this.#lastPanel = {
      recap: mode === 'battle-royale' && driver.scores.some((s) => s.id === driver.selfId) ? this.#recapFor(RECAP_OUT_MS) : null,
      name: driver.nameOf(watched.id),
      bot: scores.some((s) => s.id === watched.id && s.bot),
      health: watched.health,
      downed: watched.downed !== null,
      kills: scores.find((s) => s.id === watched.id)?.kills ?? 0,
      back: mode === 'charge' ? 'Back next round' : null,
      group: solo ? null : mode === 'battle-royale' ? 'Squad' : 'Team',
      mates,
      index: order.findIndex((p) => p.id === watched.id) + 1,
      of: order.length,
      view: this.#spectateView,
      notice,
      // On touch the three are buttons on the glass, named by what is drawn on them.
      keys: this.input.touchMode ? { prev: '\u2039', next: '\u203a', view: '\u25c9' } : pad ? { prev: 'LT', next: 'RT', view: 'A' } : { prev: shortKey(b.ads), next: shortKey(b.fire), view: shortKey(b.jump) },
    });
  }

  /** A Battle Royale's Preparation, where it is now, while it runs (online, in the match's opening). */
  get preparation(): PreparationTime | null {
    const driver = this.#driver;
    const match = driver?.match;
    const prep = match?.phase === 'playing' ? match.preparation : null;
    if (!driver || !prep || match?.countdownEnds === null || match?.countdownEnds === undefined) return null;
    return preparationTime(prep.start, match.countdownEnds, driver.serverTime);
  }

  /** The Preparation's camera from where you and your Squad stand, kept short of anything solid between it and them. */
  #preparationShot(time: PreparationTime, self: PlayerOutput): PreparationShot | null {
    const state = this.#royale;
    if (!state) return null;
    const squad = [self, ...this.#others.filter((p) => p.kind === 'player' && p.team === self.team && p.id !== self.id)];
    const eye: Vec3 = [self.position[0], self.position[1] + self.eyeHeight, self.position[2]];
    const shot = preparationShot({ island: state.circle, eye, yaw: self.yaw, squad: squad.map((p) => p.position) }, time);
    if (shot.stage !== 'squad') return shot;
    const hit = raycastWorld(this.#world, eye, shot.position);
    if (!hit) return shot;
    const t = Math.max(0.15, hit.t - 0.05);
    const position: Vec3 = [eye[0] + (shot.position[0] - eye[0]) * t, eye[1] + (shot.position[1] - eye[1]) * t, eye[2] + (shot.position[2] - eye[2]) * t];
    return { ...shot, position };
  }

  /** The Battle Royale in play, or null. */
  get #royale(): BattleRoyaleState | null {
    const match = this.#driver?.match;
    return match?.phase === 'playing' && match.objective?.kind === 'battle-royale' ? match.objective : null;
  }

  /** The Ring's wall where it stands now, its hum and crackle round the listener, and its warning as it starts to close. */
  #updateRing(driver: GameDriver | null, listener: Vec3): void {
    if (!this.#ringWall) return;
    const state = this.#royale;
    const ring = state && driver ? ringNow(state, driver.serverTime) : null;
    const now = performance.now() / 1000;
    this.#ringWall.update(ring, now);
    this.#ringWall.strength = this.#prepShot?.ring ?? 1;
    for (const c of this.#ringSounds.update(ring, now, listener)) this.#play(c.event, c.params);
    const phase = state && driver ? ringStatus(state, driver.serverTime, null).phase : null;
    if (phase === 'closing' && this.#ringPhase === 'hold') {
      this.#play('ringShift');
      this.#sound.music.sting('ringClosing');
      this.hud.toast('The Ring is closing.', 3);
      this.#say('ringClosing', true);
    }
    this.#ringPhase = phase;
    const left = state ? leftLine(this.#squadsLeft, state.squads, state.squadSize === 1) : null;
    if (left) this.#say(left);
    this.#squadsLeft = state ? state.squads : null;
  }

  /**
   * What a hit forces out of whoever took it: a grunt, or the last breath. A kill through the head makes no sound at
   * all, a target dummy has no voice, and one soldier does not grunt at every round of a burst.
   */
  #voice(victim: PlayerId, own: boolean, killed: boolean, head: boolean, damage: number, point: Vec3): void {
    if (victim.startsWith('dummy')) return;
    const at = own ? { local: true } : { position: point };
    if (killed) {
      this.#grunted.delete(victim);
      if (!head) this.#play('death', at);
      return;
    }
    const now = performance.now() / 1000;
    if (now - (this.#grunted.get(victim) ?? -Infinity) < (own ? OWN_GRUNT_EVERY : GRUNT_EVERY)) return;
    // Your own body's hits are already felt (the thump, the red, the flinch): it speaks up only for the heavy ones.
    if (own && damage < OWN_GRUNT_FROM) return;
    this.#grunted.set(victim, now);
    if (this.#grunted.size > 64) this.#grunted.delete(this.#grunted.keys().next().value as PlayerId);
    this.#play('pain', { ...at, intensity: Math.min(1, damage / 50) });
  }

  /**
   * A Charge round opens: Range Control says which side you are on this time. The round card is up through the
   * freeze and writes the round, the side and the goal, so nothing else writes them again (review 2026-11-13b: four
   * lines said "plant the charge" at once). Someone with no side is told nothing.
   */
  #round(attackers: TeamId): void {
    const team = this.#driver ? this.#team(this.#driver) : null;
    if (team === null) return;
    this.#say(team === attackers ? 'roundAttack' : 'roundDefend');
  }

  /** Your team in the match, or null with none (every player for themselves, or only watching). */
  #team(driver: GameDriver): TeamId | null {
    return driver.scores.find((s) => s.id === driver.selfId)?.team ?? null;
  }

  /**
   * Range Control says a line, and everything but the UI makes room under it. `written`: the HUD is writing the same
   * words as it speaks (a toast), so no caption repeats them.
   */
  #say(line: VoiceLineId, written = false): void {
    const seconds = this.#announcer.say(line);
    // The caption does not wait on the voice: it is there for whoever cannot hear it, or has it turned down. The last
    // five seconds are counted on the clock itself.
    if (this.#settings.captions && !written && !VOICE_ON_THE_SECOND.includes(line)) this.hud.caption(VOICE_LINES[line], seconds);
  }

  /** Seconds left on the match's one clock, or null where there is none to run out: Charge is played in rounds, and a Battle Royale ends with its last Squad. */
  #clockLeft(driver: GameDriver | null): number | null {
    const match = driver?.match ?? null;
    const kind = match?.objective?.kind;
    return driver && match && match.phase === 'playing' && match.timeLimit !== null && match.phaseEnds !== null && kind !== 'charge' && kind !== 'battle-royale'
      ? Math.min(match.timeLimit, match.phaseEnds - driver.serverTime)
      : null;
  }

  /**
   * The score, the countdown and the danger state follow the match (tickets 12, 15 and 24):
   * its phase and clock choose the music's scene, its last minute brings the siren and the
   * counter, and your own health the heartbeat. With no game running the menus own the scene
   * (the app's frame loop).
   */
  #updateScore(driver: GameDriver | null, dt: number): void {
    const self = this.#cur;
    const match = driver?.match ?? null;
    // A clock that stands still (a Bot Match paused) holds the sounds that run on it.
    const frozen = driver !== null && this.#paused && driver.pausesWithGame === true;
    // The heart and the dulled world belong to the fight: not to the scoreboard, the vote or a paused game.
    const fighting = driver !== null && !frozen && !this.#inShot && (match === null || match.phase === 'playing');
    this.#sound.setHealth(fighting && self?.alive ? self.health : null);
    const timeLeft = this.#clockLeft(driver);
    // The picture's share: the colour drains with your health, and the last minute changes the light. Both ease, so a
    // hit, a respawn and the match's end move the picture instead of cutting it.
    this.#drain = eased(this.#drain, fighting && self?.alive ? colourDrain(self.health) : 0, MOOD_RATES.drain, dt);
    const light = lastMinuteLight(timeLeft);
    this.#dread = eased(this.#dread, light, light > this.#dread ? MOOD_RATES.dreadIn : MOOD_RATES.dreadOut, dt);
    this.#pipeline.setMood(this.#drain, this.#dread, frozen ? 0 : lastTenBeat(timeLeft));
    // And the place itself: the sky darkens to rust and the sun reddens, evenly with the clock (ticket 100). The ending
    // and the scoreboard over what is left stand under the sky the clock ran out in; it clears with the next match.
    const sky = lastMinuteSky(this.#dread);
    this.#sky = match?.phase === 'nuke' || match?.phase === 'vote' ? Math.max(this.#sky, sky) : sky >= this.#sky ? sky : eased(this.#sky, sky, MOOD_RATES.dreadOut, dt);
    const shown = this.#worldView.setLastMinute(this.#sky);
    if (shown) this.#viewmodel.takeLight(shown);
    // What the announcer says on the way down: at a minute, at half of one, at ten seconds, then each of the last five.
    const call = frozen ? null : countdownCall(this.#clockWas, timeLeft);
    this.#clockWas = clockRan(this.#clockWas, timeLeft);
    if (call) {
      const line = countdownLine(call, this.#ending);
      const voice = countdownVoice(call, this.#ending);
      if (voice) this.#say(voice, line !== null);
      if (line) this.hud.toast(line, 4);
      if (call.blast) this.#play('countdownSirenBlast', { position: [...(this.#sirenAt ??= sirenSpot(this.#world.solids))] });
    }
    if (!driver || frozen) {
      // Left, or paused: no siren over the menu, and none winding on against a clock that isn't running.
      if (this.#countdownSounds.hush(frozen)) this.#sound.stop(COUNTDOWN_VOICES, 0.2);
    } else {
      // Where the siren stands is worked out when a clock first needs it: most modes' matches never do.
      const sirenAt = timeLeft !== null ? (this.#sirenAt ??= sirenSpot(this.#world.solids)) : (this.#sirenAt ?? ([0, 0, 0] as const));
      for (const c of this.#countdownSounds.update(timeLeft, performance.now() / 1000, sirenAt)) {
        if (c.cut) this.#sound.stop(c.cut, SIREN_OVERLAP);
        this.#play(c.event, c.params);
      }
    }
    if (!driver) {
      this.#matchLive = null;
      this.#leadCalls.reset();
      return;
    }
    // The opening countdown running out is the match's first note; joining a match already under way is not.
    const live = match !== null && match.phase === 'playing' && !(match.countdownEnds !== null && match.countdownEnds > driver.serverTime);
    const opened = live && this.#matchLive === false;
    // Stopped with time still on the clock (a limit reached, the last round won): Range Control closes the range. A
    // clock that ran out needs no telling, and a Battle Royale ends on its own beat.
    const stopped = this.#matchLive === true && match !== null && (match.phase === 'nuke' || match.phase === 'vote') && closesRange(match.mode, match.result?.reason ?? null);
    // Live from the first frame: joined under way, past the countdown that says what wins. Charge's own line says it
    // all round, and a Battle Royale has its own screens. It stands once you are in and playing, not behind a menu.
    if (live && match !== null && this.#matchLive === null && match.mode !== 'charge' && match.mode !== 'battle-royale') this.#goalOwed = true;
    if (!live) this.#goalOwed = false;
    else if (this.#goalOwed && self?.alive && !this.#paused) {
      this.#goalOwed = false;
      this.#goalUntil = performance.now() / 1000 + JOINED_GOAL_SECONDS;
    }
    this.#matchLive = match ? live : null;
    if (opened && match) {
      const line = liveLine(match.mode);
      if (line) this.#say(line);
      // Charge opens round by round, and the mode only announces the rounds after the first.
      else if (match.objective?.kind === 'charge') this.#round(match.objective.attackers);
    }
    if (stopped) this.#say('ceaseFire');
    // Who is ahead, as it changes hands.
    if (!live || !match) this.#leadCalls.reset();
    else if (!frozen && !clockSpeaks(timeLeft)) {
      const team = this.#team(driver);
      const lead = this.#leadCalls.update(leadOf(match.mode, match.teamScores, driver.scores, driver.selfId, team), driver.serverTime);
      if (lead) this.#say(lead);
    }
    // Who joined, left or came back, while a match is played online.
    if (driver.online && match?.phase === 'playing') for (const n of this.#rosterNotices.update(driver.scores, driver.selfId, match.mode)) this.hud.objectiveFeed(n.text, n.team, false);
    else this.#rosterNotices.reset();
    const royale = this.#royale;
    const won = this.#won(driver);
    this.#sound.music.setScene(matchScene({ phase: match?.phase ?? null, timeLeft, finalStage: royale !== null && royale.stage >= RING_STAGES, won }), timeLeft);
    if (!this.#endStung && won !== null && match && (match.phase === 'nuke' || match.phase === 'vote')) {
      this.#endStung = true;
      this.#play(won ? 'matchVictory' : 'matchDefeat');
    }
    // After the scene is set: a sting asked of a score that is still silent is dropped.
    if (opened) this.#sound.music.sting('matchStart');
  }

  /** How the match ended for you: won or lost; null while it is played, on a draw, or when you only watched. */
  #won(driver: GameDriver): boolean | null {
    const match = driver.match;
    const me = driver.scores.find((s) => s.id === driver.selfId);
    if (!match || !me || (match.phase !== 'nuke' && match.phase !== 'vote')) return null;
    return this.#wonBy(match, me, driver.selfId);
  }

  /** Whether the seat of row `me` won `match` as it stands: a Battle Royale by its place, anything else by the result; null with neither yet, or on a draw. */
  #wonBy(match: MatchStatus, me: Score, selfId: PlayerId | null): boolean | null {
    if (match.mode === 'battle-royale') return me.place === undefined ? null : me.place === 1;
    const result = match.result;
    if (!result || result.draw || result.winner === null) return null;
    return teamMode(match.mode) ? me.team === result.winner : result.winner === selfId;
  }

  /** What the log looks up as it records: names, bots, the seats as last sent, weapon names. */
  readonly #lookup: RecapLookup = {
    nameOf: (id) => this.#driver?.nameOf(id) ?? id,
    isBot: (id) => this.#driver?.scores.some((s) => s.id === id && s.bot) ?? false,
    seat: (id) => {
      const p = this.#others.find((o) => o.id === id);
      return p?.alive ? p : null;
    },
    weaponName: (cause, weapon) => killedWith(cause, weapon as KillWeapon | null) || null,
  };

  /** A match begins, or the game is left: nothing of the last one is carried over. */
  #newMatch(): void {
    this.#course?.run.reset();
    this.#courseResult = null;
    this.#drill?.run.reset();
    this.#drillResult = null;
    this.#keeper.begin();
    this.#gainShown = 0;
    this.#endStung = false;
    this.#streakCount = 0;
    this.#callouts.reset();
    this.hud.clearScore();
  }

  /** Plays a rate-limited spatial tactical callout for a nearby soldier if within range and off cooldown. */
  #tryCallout(speakerId: PlayerId, position: Vec3 | null, kind: TacticalCalloutKind, team: number | null): void {
    if (!position) return;
    const me = this.#cur;
    const dist = me ? Math.hypot(position[0] - me.position[0], position[1] - me.position[1], position[2] - me.position[2]) : 0;
    if (!this.#callouts.allow(speakerId, team, kind, performance.now() / 1000, dist)) return;
    this.#play('tacticalCallout', { position, callout: kind });
  }

  /**
   * The Profile's side of a match (ticket 17): its time counts while you are
   * in it, and it is banked once, when it ends, or in a Battle Royale as soon
   * as your Squad has its place. Only what the server scored is kept: the
   * Practice Range and a map walked alone bank nothing, nor does a match this
   * page joined after its end or left before it.
   */
  #keepProfile(dt: number, driver: GameDriver): void {
    const match = driver.match;
    const me = driver.scores.find((s) => s.id === driver.selfId);
    if (!driver.online || !match || !me) return;
    const over = match.phase === 'nuke' || match.phase === 'vote';
    this.#keeper.update(dt, {
      playing: match.phase === 'playing' && me.place === undefined,
      over: me.place !== undefined || (over && match.result !== null && match.result !== undefined),
      about: () => ({ mode: match.mode, won: this.#wonBy(match, me, driver.selfId) === true, place: me.place ?? null, row: me }),
    });
    // The strip's sounds, timed to its Rank bar: they wait for the end panel or the card to be up.
    const gain = this.#keeper.gain;
    if (!gain || !over || victoryTime(match, driver.serverTime) !== null) return;
    const before = this.#gainShown;
    const now = (this.#gainShown += dt);
    if (before < 0.5 && now >= 0.5 && gain.challenges.some((c) => c.completed)) this.#play('challengeDone');
    if (before < GAIN_RANK_UP_AT && now >= GAIN_RANK_UP_AT && gain.rankUp) this.#play('rankUp');
  }

  /** Your own match on one card, at a Battle Royale's end, after the victory beat (ticket 73). */
  #matchCard(): MatchCardState | null {
    const driver = this.#driver;
    const match = driver?.match;
    if (!driver || !match) return null;
    return matchCardState({
      match,
      selfId: driver.selfId,
      scores: driver.scores,
      serverTime: driver.serverTime,
      victoryShowing: victoryTime(match, driver.serverTime) !== null,
      gain: this.#keeper.gain,
      card: (place, kills) => this.#cardFor(place, kills),
    });
  }

  /** The card, made once for what it shows: a fresh object would redraw its island every frame. */
  #cardFor(place: { place: number; of: number } | null, kills: number) {
    const key = `${place?.place}/${place?.of}/${kills}`;
    if (this.#cardKey !== key || !this.#cardMade) {
      this.#cardKey = key;
      this.#cardMade = this.#log.card(place, kills);
    }
    return this.#cardMade;
  }

  /** The recap while it is fresh, so out of the fight the spectator's panel gets its room back. */
  #recapFor(ms: number): MatchLog['recap'] {
    const r = this.#log.recap;
    if (r !== this.#recapSeen) {
      this.#recapSeen = r;
      this.#recapAt = performance.now();
    }
    return r && performance.now() - this.#recapAt < ms ? r : null;
  }

  #recapSeen: MatchLog['recap'] = null;
  #recapAt = 0;
  #cardKey = '';
  #cardMade: ReturnType<MatchLog['card']> | null = null;

  /** The Battle Royale HUD: the Ring, the compass from where the view stands, the count, your placement and who you watch. */
  #royaleHud(forward: Vec3): RoyaleHudState | null {
    const state = this.#royale;
    const driver = this.#driver;
    if (!state || !driver) return null;
    return royaleHudState({
      state,
      selfId: driver.selfId,
      scores: driver.scores,
      nameOf: (id) => driver.nameOf(id),
      serverTime: driver.serverTime,
      self: this.#cur,
      watched: this.#spectator.watching === null ? null : this.#playerById(this.#spectator.watching),
      others: this.#others,
      forward,
      islandBounds: this.#islandBounds,
      // On touch the map and the menu are buttons on the glass: no key to name.
      mapKey: this.input.touchMode ? '' : bindingLabel(this.#settings.bindings.map),
      menuKey: this.input.touchMode ? '' : 'Esc',
      mapOpen: this.input.mapOpen,
      pings: this.#pingBoard.live(driver.serverTime),
      attacker: this.#attackerMark(),
    });
  }

  /** Where whoever put you Downed or out stood, for the map, while you're Downed or out. */
  #attackerMark(): { name: string; x: number; z: number } | null {
    const r = this.#log.recap;
    if (!r?.at || !r.name || (this.#cur?.alive && !this.#cur.downed)) return null;
    return { name: r.name, x: r.at[0], z: r.at[1] };
  }

  /** The Charge round for the HUD: your side, who carries and acts, and markers over the sites and the charge. */
  #chargeHud(eye: Vec3): ChargeHud | null {
    const state = this.#charge;
    const driver = this.#driver;
    const self = this.#cur;
    if (!state || !driver || !self) return null;
    return chargeHudState({
      state,
      self,
      selfId: driver.selfId,
      scores: driver.scores,
      nameOf: (id) => driver.nameOf(id),
      others: this.#others,
      sites: this.#sites,
      watching: this.#spectator.watching,
      project: (at) => this.#project(at, eye),
    });
  }

  /** Where a marker over world point `at` goes on screen, kept on screen when it is behind or off to the side, and how far it is. */
  #project(at: Vec3, eye: Vec3): { x: number; y: number; distance: number } | null {
    const cam = this.#camera.camera;
    const w = this.#canvas.clientWidth;
    const h = this.#canvas.clientHeight;
    const p = new Vector3(at[0], at[1], at[2]).project(cam);
    const behind = p.z > 1;
    const { x, y } = pinMarker((((behind ? -p.x : p.x) + 1) / 2) * w, ((1 - p.y) / 2) * h, behind, w, h, this.input.touchMode, this.#cornerPanel());
    return { x, y, distance: Math.hypot(at[0] - eye[0], at[2] - eye[2]) };
  }

  /** The spectator's panel in the canvas's lower left while you're out, which markers keep off (see `pinMarker`). */
  #cornerPanel(): CornerPanel | null {
    return this.#cur?.alive === false ? this.hud.spectatorPanel(this.#canvas.getBoundingClientRect()) : null;
  }

  /** The Outposts zones with their state from the match, each projected to where its marker goes on screen. */
  #zoneMarkers(eye: Vec3): ZoneMarker[] {
    const objective = this.#driver?.match?.objective;
    const states = objective?.kind === 'outposts' ? objective.zones : null;
    if (!states || this.#zones.length === 0) return [];
    const cam = this.#camera.camera;
    const w = this.#canvas.clientWidth;
    const h = this.#canvas.clientHeight;
    const panel = this.#cornerPanel();
    const markers = this.#zones.flatMap((zone) => {
      const s = states.find((x) => x.id === zone.id);
      if (!s) return [];
      const top: Vec3 = [zone.center[0], zone.center[1] + Math.min(zone.height, 2.4), zone.center[2]];
      const p = new Vector3(top[0], top[1], top[2]).project(cam);
      // Behind the camera the projection mirrors: flip it, and pin the marker to the bottom edge.
      const behind = p.z > 1;
      const { x, y } = pinMarker((((behind ? -p.x : p.x) + 1) / 2) * w, ((1 - p.y) / 2) * h, behind, w, h, this.input.touchMode, panel);
      const distance = Math.hypot(zone.center[0] - eye[0], zone.center[2] - eye[2]);
      const inside = this.#cur?.alive === true && inZone(zone, this.#cur.position);
      return [{ id: zone.id, owner: s.owner, capturing: s.capturing, progress: s.progress, contested: s.contested, x, y, distance, inside }];
    });
    // The zone you stand in shows no marker, so it makes no room; the rest keep clear of each other, A first.
    const shown = spreadMarkers(markers.filter((m) => !m.inside).sort((a, b) => a.id.localeCompare(b.id)));
    return markers.map((m) => shown.find((s) => s.id === m.id) ?? m);
  }

  /** Lights the gun like where the player stands: in the sun or not, and how bright the light round them is. */
  #lightViewmodel(eye: Vec3, dt: number): void {
    const d = currentLighting().sunDirection;
    const sun = sightBlocked(this.#world, eye, [eye[0] + d[0] * 80, eye[1] + d[1] * 80, eye[2] + d[2] * 80]) ? 0 : 1;
    this.#viewmodel.setLighting(sun, ambientScale(this.#worldView.probes.sample(eye)), dt);
  }

  /** The Course's clock, a tick at a time: only with no match on, and only for a living body. */
  #timeCourse(driver: GameDriver, self: PlayerOutput | null): void {
    const course = this.#course;
    if (!course) return;
    if (driver.match) {
      course.run.reset();
      return;
    }
    const event = course.run.update(self?.alive ? self.position : null, this.#simTime);
    if (event?.type !== 'finish') return;
    const before = this.#profileStore ? this.#profileStore.bankCourse(event.seconds) : this.#courseBest;
    if (before === null || event.seconds < before) this.#courseBest = event.seconds;
    const grade = courseGrade(event.seconds, course.gates.par);
    this.#courseResult = { face: { kind: 'result', seconds: event.seconds, grade, before }, until: this.#simTime + RESULT_SECONDS };
    this.#play(before === null || event.seconds < before ? 'medal' : 'hitMarker');
  }

  /** What the Course clock shows now: a result while it is held, the run under way, or ready on the start pad. */
  #courseFace(): CourseFace | null {
    const course = this.#course;
    if (!course || this.#driver?.match || this.#inShot) return null;
    if (this.#courseResult && this.#simTime < this.#courseResult.until) return this.#courseResult.face;
    this.#courseResult = null;
    const seconds = course.run.elapsed(this.#simTime);
    if (seconds !== null) return { kind: 'running', seconds, best: this.#courseBest };
    const p = this.#cur?.alive ? this.#cur.position : null;
    const pad = course.gates.start;
    if (p && p[0] >= pad.min[0] && p[0] <= pad.max[0] && p[1] >= pad.min[1] && p[1] <= pad.max[1] && p[2] >= pad.min[2] && p[2] <= pad.max[2]) return { kind: 'ready', best: this.#courseBest, par: course.gates.par };
    return null;
  }

  /** Starts the Practice Range 30 s Target Drill immediately (also triggered by shooting the TARGET DRILL plate). */
  startRangeDrill(): boolean {
    if (!this.#drill || this.#driver?.match) return false;
    this.#drillResult = null;
    this.#drill.run.start(this.#simTime);
    return true;
  }

  /** Current Practice Range 30 s Target Drill snapshot, or null off the Practice Range. */
  drillSnapshot(): DrillSnapshot | null {
    return this.#drill ? this.#drill.run.snapshot(this.#simTime) : null;
  }

  #timeDrill(driver: GameDriver): void {
    const drill = this.#drill;
    if (!drill) return;
    if (driver.match) {
      drill.run.reset();
      return;
    }
    const result = drill.run.update(this.#simTime);
    if (!result) return;
    const before = this.#profileStore ? this.#profileStore.bankDrill(result.score) : this.#drillBest;
    if (result.score > 0 && (before === null || result.score > before)) this.#drillBest = result.score;
    this.#drillResult = { face: { kind: 'result', result, before }, until: this.#simTime + DRILL_RESULT_SECONDS };
    this.#play(result.score > 0 && (before === null || result.score > before) ? 'medal' : 'hitMarker');
  }

  #drillFace(): DrillFace | null {
    const drill = this.#drill;
    if (!drill || this.#driver?.match || this.#inShot) return null;
    if (this.#drillResult && this.#simTime < this.#drillResult.until) return this.#drillResult.face;
    this.#drillResult = null;
    if (!drill.run.active) return null;
    return { kind: 'running', snapshot: drill.run.snapshot(this.#simTime), best: this.#drillBest };
  }

  #onDrillShot(origin: Vec3, dir: Vec3): void {
    const drill = this.#drill;
    if (!drill || this.#driver?.match) return;
    const startHit = rayHitsBox(origin, dir, DRILL_START_PLATE);
    if (startHit !== null) {
      const point: Vec3 = [origin[0] + dir[0] * startHit, origin[1] + dir[1] * startHit, origin[2] + dir[2] * startHit];
      this.#drillResult = null;
      drill.run.start(this.#simTime);
      this.hud.hitMarker('hit');
      this.#effects.impact(point, [0, 0, 1], 'metal');
      this.#play('impact', { position: point, material: 'metal' });
      this.#play('medal');
      return;
    }
    if (!drill.run.active) return;
    drill.run.recordShot(this.#simTime);
    const hit = drill.run.shootRay(origin, dir, this.#simTime);
    if (!hit) return;
    this.hud.hitMarker(hitKind(false, hit.head, hit.points));
    this.#effects.impact(hit.point, [0, 0, 1], 'metal');
    this.#play('impact', { position: hit.point, material: 'metal' });
    this.#play(hit.head ? 'headshotMarker' : 'hitMarker');
  }

  /** The range overlay shows on the firing range and the sniping lane (west of the course), on the Practice Range only. */
  #inRange(): boolean {
    const p = this.#cur?.position;
    return !!p && this.#rangeLanesWestOf !== null && p[0] < this.#rangeLanesWestOf;
  }

  #atStation(self: PlayerOutput): boolean {
    const s = this.#loadoutStation;
    return !!s && Math.hypot(self.position[0] - s.position[0], self.position[2] - s.position[2]) <= s.radius;
  }

  /** A range dummy's report of one hit: the damage beside the point it landed, and how far and how many pellets. */
  #damageNumber(dummy: string, point: Vec3, damage: number, head: boolean, killed: boolean, distance: number, pellets: number, weapon: KillWeapon): void {
    const p = new Vector3(point[0], point[1] + 0.25, point[2]).project(this.#camera.camera);
    if (p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return;
    const x = ((p.x + 1) / 2) * this.#canvas.clientWidth;
    const y = ((1 - p.y) / 2) * this.#canvas.clientHeight;
    const total = STATS.weapons[weapon as WeaponId]?.damage.pellets?.value ?? 1;
    const detail = [`${distance.toFixed(0)} m`, ...(total > 1 ? [`${pellets}/${total} pellets`] : [])].join(' · ');
    this.hud.damageNumber(dummy, x, y, Math.round(damage), head, killed, detail);
  }

  /** In a match's opening Countdown: held at the spawn, free to change the loadout (a Battle Royale's Preparation has its own picker). */
  #counting(): boolean {
    const driver = this.#driver;
    const match = driver?.match;
    return !!driver && !!match && match.phase === 'playing' && match.mode !== 'battle-royale' && match.countdownEnds !== null && match.countdownEnds !== undefined && match.countdownEnds > driver.serverTime;
  }

  /**
   * The first-match hint to show this frame (`hints.ts`), or null. The facts
   * are read off the same state the HUD draws; what the browser has learned
   * is saved the moment it changes, and Settings' "Show them again" starts
   * the state over.
   */
  #hint(dt: number): HintLine | null {
    const driver = this.#driver;
    const input = this.input;
    if (hintMemoryCleared() !== this.#hintsCleared) {
      this.#hintsCleared = hintMemoryCleared();
      this.#hints = hintState(hintMemory());
    }
    if (!driver) return null;
    const self = this.#cur;
    const match = driver.match;
    const playing = !match || match.phase === 'playing';
    const royale = match?.mode === 'battle-royale';
    const held = this.#paused || this.#inShot || !playing || this.#counting() || (match?.preparation ?? null) !== null || this.#charge?.phase === 'freeze';
    const fighting = !held && self !== null && self.alive && !self.downed;
    const w = self?.weapon;
    const size = self && w ? heldRow(self).handling.magazineSize.value : undefined;
    // In a fight: hit since last frame, a round gone from the same gun (a shot; a reload only adds), or an enemy called out.
    // Only between two frames of fighting: a revive or a respawn sets health and rounds afresh.
    const steady = fighting && this.#hintFighting;
    const hit = steady && self !== null && self.health < this.#hintHealth;
    const shot = steady && !!w && this.#hintGun?.id === w.id && w.ammo < this.#hintGun.ammo;
    const called = fighting && this.#pingBoard.live(driver.serverTime).some((m) => m.kind === 'enemy');
    this.#hintHealth = self?.health ?? 0;
    this.#hintFighting = fighting;
    this.#hintGun = w ? { id: w.id, ammo: w.ammo } : null;
    const before = this.#hints.memory;
    this.#hints = stepHints(
      this.#hints,
      {
        fighting,
        // Dead with a respawn coming; the range has no deaths, and no hint for them.
        waiting: !this.#paused && !this.#inShot && playing && self !== null && !self.alive && !royale,
        spare: !!self?.loadout && self.loadout.secondary !== self.loadout.primary,
        moving: self !== null && Math.hypot(self.velocity[0], self.velocity[2]) > 2,
        sprinting: self?.movement === 'sprint' || self?.movement === 'slide',
        aiming: (w?.ads ?? 0) > 0.5,
        reloading: w?.action === 'reload',
        magazine: w && size ? w.ammo / size : 1,
        weapon: w?.id ?? '',
        grenades: self?.grenades ?? 0,
        throwing: self !== null && (self.grenade ?? null) !== null,
        board: driver.online && driver.scores.length > 0,
        scoreboard: input.scoreboard,
        thumbs: input.touchMode,
        firing: input.touchFiring,
        clash: hit || shot || called,
        covered: this.hud.slotTaken,
        climax: (this.#clockLeft(driver) ?? Infinity) < LAST_MINUTE,
      },
      dt,
    );
    if (this.#hints.memory !== before) saveHintMemory(this.#hints.memory);
    const id = this.#hints.current;
    if (id === null) return null;
    return hintLine(id, input.touchMode ? 'touch' : input.padMode ? 'pad' : 'keys', this.#hintNames(), this.#settings.touchAutoFire);
  }

  /** What this player's keys, or their pad's buttons, are called in a hint. */
  #hintNames(): HintNames {
    const b = this.#settings.bindings;
    const key = (code: string) => shortKey(code).replace(/ (Left|Right)$/, '');
    if (this.input.padMode) {
      const pad = PAD_LAYOUTS[this.#settings.padLayout];
      const name = (action: keyof typeof pad, fallback: string) => (pad[action] ? padButtonLabel(pad[action]!) : key(fallback));
      return {
        move: ['Left stick'],
        fire: name('fire', b.fire),
        ads: name('ads', b.ads),
        sprint: name('sprint', b.sprint),
        crouch: name('crouch', b.crouch),
        reload: name('reload', b.reload),
        switchWeapon: name('switchWeapon', b.switchWeapon),
        grenade: name('grenade', b.grenade),
        use: name('use', b.use),
        scoreboard: name('scoreboard', b.scoreboard),
      };
    }
    const move = [b.forward, b.left, b.back, b.right].map(key);
    return {
      // Four letters read as one cap ("WASD"); anything longer keeps its own.
      move: move.every((k) => k.length === 1) ? [move.join('')] : move,
      fire: key(b.fire),
      ads: key(b.ads),
      sprint: key(b.sprint),
      crouch: key(b.crouch),
      reload: key(b.reload),
      switchWeapon: key(b.switchWeapon),
      grenade: key(b.grenade),
      use: key(b.use),
      scoreboard: key(b.scoreboard),
    };
  }

  /** How the Use button is written in prompts: the pad's button in pad mode, else the key. */
  #useLabel(): string {
    // On touch it is the button that says Use, lit while there is something to use.
    if (this.input.touchMode) return 'Use';
    const pad = PAD_LAYOUTS[this.#settings.padLayout].use;
    return this.input.padMode && pad ? padButtonLabel(pad) : bindingLabel(this.#settings.bindings.use);
  }

  /**
   * The aim helps, from where the view points this frame. Touch has two
   * (ticket 23): a drag slows while the crosshair is on or beside an enemy,
   * and the trigger pulls itself once it has rested on one inside the
   * weapon's range. The pad has the first (ticket 13): the look stick slows
   * the same way. All are the player's own client: the view only ever turns
   * by their own drag or stick, and what the simulation gets is a view angle
   * and the fire button, as from a mouse, so they are fair online too. The
   * mouse gets none.
   */
  #aimHelp(eye: Vec3, forward: Vec3): void {
    const input = this.input;
    const self = this.#cur;
    const s = this.#settings;
    const match = this.#driver?.match;
    const live = self !== null && self.alive && !self.downed && !this.#inShot && !this.#paused && (!match || match.phase === 'playing');
    const touch = live && input.touchMode && (s.touchAutoFire || s.touchAimAssist);
    const pad = live && input.padMode && s.padAimAssist;
    if (!touch) {
      input.touchAssist(1, false, false);
      this.#autoFire = AUTO_FIRE_IDLE;
    }
    if (!pad) input.padAssist(1);
    if ((!touch && !pad) || !self) return;
    // Enemies: everyone else, less your own side where there are sides. Downed seats are left to the player's own trigger.
    const sided = match ? teamMode(match.mode) || match.mode === 'battle-royale' : false;
    // The enemy nearest the crosshair that the helps may know of. One behind a wall, in a bush or inside a smoke is
    // no target (the sight line to its chest decides), and it leaves the help to a seen one beside it. Only those
    // near enough the crosshair to matter are looked for.
    const driver = this.#driver;
    let clouds: SmokeCloud[] | null = null;
    let aim: AimRead | null = null;
    for (const p of this.#others) {
      if (!p.alive || p.downed || (sided && p.kind === 'player' && p.team === self.team)) continue;
      const read = aimAt(eye, forward, p.position, p.eyeHeight);
      if (!read || aimSlowdown(read) >= 1 || (aim && read.miss >= aim.miss)) continue;
      clouds ??= driver ? smokeCloudsOf(driver.grenades()) : [];
      if (aimSees(this.#world, clouds, driver?.serverTime ?? 0, eye, [p.position[0], p.position[1] + p.eyeHeight * 0.75, p.position[2]])) aim = read;
    }
    if (pad) input.padAssist(aimSlowdown(aim));
    if (!touch) return;
    const w = self.weapon;
    const row = heldRow(self);
    const range = autoFireRange(Object.values(row.damage.bands).map((band) => band.range?.value));
    // A scoped rifle from the hip hits nothing: auto-fire waits for the glass.
    const sighted = row.traits.sight !== 'scope' || w.ads >= 0.9;
    const onTarget = aim !== null && aim.miss <= BODY_RADIUS && aim.along <= range && sighted;
    const ready = s.touchAutoFire && w.ammo > 0 && (w.action === 'ready' || w.action === 'cycle') && self.grenade === null && self.reviving === null && self.movement !== 'mantle' && self.movement !== 'ladder';
    const out = autoFire(this.#autoFire, { now: performance.now(), onTarget, ready, auto: row.traits.fireMode === 'auto', interval: 60000 / row.handling.fireRate.value });
    this.#autoFire = out.state;
    input.touchAssist(s.touchAimAssist ? aimSlowdown(aim) : 1, out.hold, out.press);
  }

  #rangeReset(): void {
    this.#rangeStats.clear();
    this.#burstStart = -1;
    this.hud.clearRangeStats();
  }

  #targetDistance(eye: Vec3, forward: Vec3): number | null {
    const far: Vec3 = [eye[0] + forward[0] * 200, eye[1] + forward[1] * 200, eye[2] + forward[2] * 200];
    const hit = raycastWorld(this.#world, eye, far);
    let best = hit ? hit.t * 200 : Infinity;
    for (const p of this.#others) {
      if (!p.alive) continue;
      // Ray against a vertical capsule-ish cylinder around the body.
      const c: Vec3 = [p.position[0] - eye[0], p.position[1] + p.eyeHeight * 0.6 - eye[1], p.position[2] - eye[2]];
      const along = c[0] * forward[0] + c[1] * forward[1] + c[2] * forward[2];
      if (along <= 0) continue;
      const off = Math.hypot(c[0] - forward[0] * along, c[2] - forward[2] * along);
      const dy = Math.abs(c[1] - forward[1] * along);
      if (off < 0.35 && dy < p.eyeHeight * 0.6 && along < best) best = along;
    }
    return Number.isFinite(best) ? best : null;
  }

  #tick(driver: GameDriver, start: number, end: number): void {
    // A (re)spawn turns the view to the spawn's facing before this tick's usercmd is built.
    const facing = driver.takeSpawn();
    if (facing) this.input.setAngles(facing.yaw, facing.pitch);
    // A latched sprint ends with the life: dead or downed, and again at a (re)spawn.
    if (facing || (this.#cur && (!this.#cur.alive || this.#cur.downed))) this.input.endSprint();
    const sampled = this.input.sample(start, end);
    // A round's freeze holds you where you stand, free to look around (the server does the same).
    const frozen = this.#charge?.phase === 'freeze';
    const cmd: UserCmd = frozen ? { ...sampled, forward: 0, right: 0, buttons: sampled.buttons & Button.Use, firePresses: [] } : sampled;
    const result = driver.tick(cmd);
    this.#simTime += TICK_SECONDS;
    const before = this.#cur;
    const self = result.self;
    // Respawn or first spawn: skip interpolating across the map.
    if (self?.alive && before && !before.alive) {
      this.#respawnedAt = this.#simTime;
      this.#deathCam = null;
      this.#barrelHeat.reset();
      this.#pickMissed(self);
      // Back in the fight without the new gun its plate offered: passed on one more death.
      if (this.#freshShown && this.#freshShown === this.#newGun()) passNewGun(this.#freshShown);
      this.#freshFading = this.#freshShown;
      this.#freshShown = null;
    }
    if (self && (!before || (!before.alive && self.alive) || Math.hypot(self.position[0] - before.position[0], self.position[2] - before.position[2]) > 4)) this.#prev = self;
    else this.#prev = before;
    this.#cur = self;
    // A gun drawn (a switch, a new loadout, a respawn): the range's readouts were the last gun's, so they start blank.
    if (self && self.weapon.action === 'draw' && (before?.weapon.action !== 'draw' || before.weapon.id !== self.weapon.id)) {
      this.#rangeReset();
      this.#barrelHeat.reset();
    }
    this.#timeCourse(driver, self);
    this.#timeDrill(driver);
    const firePressed = cmd.firePresses.length > 0 || ((cmd.buttons & Button.Fire) !== 0 && ((this.#cmd?.buttons ?? 0) & Button.Fire) === 0);
    this.#cmd = cmd;
    const use = (cmd.buttons & Button.Use) !== 0;
    // Out of a Battle Royale there is no next life to change the loadout for, and gun game hands out the ladder's gun.
    const offers = !driver.match || pickedLoadouts(driver.match.mode);
    // The opening Countdown is the same offer as a round's freeze: held at the spawn, the loadout a press away. Dead,
    // the plates on the death screen are the pick (PLAN item 9d): Use no longer opens the editor there.
    if (use && !this.#useHeld && self?.alive && offers && (this.#atStation(self) || frozen || this.#counting())) {
      this.onLoadout?.('station');
    }
    this.#useHeld = use;
    if (self && before) this.#selfFoley(before, self, firePressed);
    for (const e of result.events) this.#present(e, start);
    if (driver.popped) this.#worldView.hideProps(driver.popped);
    if (driver.brokenGlass) this.#worldView.syncBrokenGlass(driver.brokenGlass);
    this.#footsteps();
  }

  /** Sounds and camera reactions to the local player's own movement and weapon. */
  #selfFoley(before: PlayerOutput, self: PlayerOutput, firePressed: boolean): void {
    const local = { local: true } as const;
    if (self.landing && self.alive) {
      this.#play('land', { ...local, material: this.#materialUnder(self.position), intensity: Math.min(1, self.landing.fallHeight / 6) });
      this.#camera.land(self.landing.fallHeight);
      this.#viewmodel.land(self.landing.fallHeight);
      this.#rumble(landRumble(self.landing.fallHeight));
    }
    if (before.movement !== 'airborne' && self.movement === 'airborne' && self.velocity[1] > 1) this.#play('jump', local);
    if (before.movement !== 'slide' && self.movement === 'slide') {
      this.#play('slide', { ...local, material: this.#materialUnder(self.position), intensity: Math.min(1, Math.hypot(self.velocity[0], self.velocity[2]) / 9) });
    }
    if (before.movement !== 'mantle' && self.movement === 'mantle') this.#play('mantle', local);
    if (before.stance !== self.stance && self.stance === 'prone') this.#play('prone', local);
    if (before.stance === 'stand' && self.stance === 'crouch' && self.movement !== 'slide') this.#play('crouch', local);
    const w = self.weapon;
    const pw = before.weapon;
    if (w.ads > pw.ads && pw.ads === 0) this.#play('adsIn', local);
    if (w.ads < pw.ads && pw.ads === 1) this.#play('adsOut', local);
    // A fresh pull of the trigger on an empty gun falls on nothing; a trigger held as the magazine runs out is not a pull.
    if (firePressed && self.alive && before.alive && pw.ammo === 0 && pw.action === 'ready' && pw.id === w.id) this.#play('dryFire', { ...local, weapon: w.id });
    // Weapon foley at fixed points of each action, paired with tactile camera micro-roll/pitch & viewmodel settle punch.
    const sameAction = pw.action === w.action && w.actionTime >= pw.actionTime;
    const from = sameAction ? pw.actionTime : -1;
    for (const [t, event] of foleyCues(self)) {
      if (t <= from || t > w.actionTime) continue;
      this.#play(event, { ...local, weapon: w.id });
      if (event === 'reloadMagIn' || event === 'shellInsert' || event === 'coverShut' || event === 'cylinderShut') {
        this.#camera.handling('magIn');
        this.#viewmodel.punch(0.14, 0.22, -0.24);
      } else if (event === 'reloadBoltRelease' || event === 'reloadChargingHandle' || event === 'boltClose') {
        this.#camera.handling('boltRelease');
        this.#viewmodel.punch(-0.08, -0.16, 0.32);
      } else if (event === 'pumpRack') {
        this.#camera.handling('pumpRack');
        this.#viewmodel.punch(-0.1, 0.2, 0.38);
      } else if (event === 'weaponRaise') {
        this.#camera.handling('draw');
        this.#viewmodel.punch(-0.08, 0.14, -0.18);
      }
    }
    if (!self.alive) this.#viewmodel.root.visible = false;
  }

  /** Footsteps for everyone, the local player included; other players' movement and weapon sounds. */
  #footsteps(): void {
    const selfId = this.#driver?.selfId ?? null;
    const everyone = this.#cur ? [this.#cur, ...this.#others] : this.#others;
    for (const p of everyone) {
      const t = this.#tracked.get(p.id) ?? { stepDistance: 0, last: p.position, seen: null };
      const d = Math.hypot(p.position[0] - t.last[0], p.position[2] - t.last[2]);
      t.last = p.position;
      this.#tracked.set(p.id, t);
      if (p.id !== selfId) {
        if (t.seen && t.seen.alive && p.alive && d <= 1) this.#otherFoley(t.seen, p);
        t.seen = p;
      }
      const grounded = p.movement !== 'airborne' && p.movement !== 'mantle' && p.movement !== 'slide' && p.movement !== 'ladder';
      if (!p.alive || !grounded || d > 1) continue;
      const mode = p.stance === 'prone' ? 'prone' : p.stance === 'crouch' ? 'crouch' : p.movement === 'sprint' ? 'sprint' : 'walk';
      t.stepDistance += d;
      const length = STEP_LENGTH[mode] / 2;
      if (t.stepDistance >= length) {
        t.stepDistance = 0;
        const own = p.id === selfId;
        if (own) {
          // The bob lands with the sound.
          this.#camera.footfall();
          this.#viewmodel.footfall();
        }
        this.#play('footstep', {
          ...(own ? { local: true } : { position: p.position }),
          material: this.#materialUnder(p.position),
          movement: mode,
          intensity: Math.min(1, Math.hypot(p.velocity[0], p.velocity[2]) / 6),
          // Soft Soles (ticket 20): someone else's steps carry half as far.
          ...(!own && hasPerk(p.loadout, 'softSoles') ? { quieter: STATS.perks.softSoles.value } : {}),
          ...(wading(this.#world, p.position) ? { wading: true } : {}),
        });
      }
    }
  }

  /** Another player's jumps, landings, slides, mantles and weapon handling, from how their state changed. */
  #otherFoley(before: PlayerOutput, p: PlayerOutput): void {
    const at = { position: p.position };
    if (before.movement === 'airborne' && p.movement !== 'airborne' && p.movement !== 'mantle') {
      const fall = p.landing?.fallHeight ?? Math.max(0, -before.velocity[1]) ** 2 / 20;
      this.#play('land', { ...at, material: this.#materialUnder(p.position), intensity: Math.min(1, fall / 6) });
    }
    if (before.movement !== 'airborne' && p.movement === 'airborne' && p.velocity[1] > 1) this.#play('jump', at);
    if (before.movement !== 'slide' && p.movement === 'slide') {
      this.#play('slide', { ...at, material: this.#materialUnder(p.position), intensity: Math.min(1, Math.hypot(p.velocity[0], p.velocity[2]) / 9) });
    }
    if (before.movement !== 'mantle' && p.movement === 'mantle') this.#play('mantle', at);
    const w = p.weapon;
    const pw = before.weapon;
    const sameAction = pw.action === w.action && w.actionTime >= pw.actionTime;
    const from = sameAction ? pw.actionTime : -1;
    if (pw.action !== 'reload' && w.action === 'reload') {
      const myTeam = this.#cur?.team ?? null;
      if (myTeam !== null && p.team === myTeam) this.#tryCallout(p.id, p.position, 'reloading', p.team);
    }
    for (const [t, event] of foleyCues(p)) if (t > from && t <= w.actionTime) this.#play(event, { ...at, weapon: w.id });
  }

  /** Seconds from now until a moment inside the tick that started at `start` (ms), keeping sub-tick spacing. */
  #when(start: number, fraction: number): number {
    return Math.max(0, (start + fraction * TICK_MS - this.#frameStart) / 1000);
  }

  #present(e: PresentedEvent, tickStart: number): void {
    const driver = this.#driver;
    if (!driver) return;
    const selfId = driver.selfId;
    switch (e.type) {
      case 'shot': {
        this.#log.shot(e.shooter, e.origin);
        const own = e.shooter === selfId;
        // The gun's muzzle device, heard and seen by everyone (ticket 19).
        const device = e.muzzle ? { muzzle: e.muzzle } : {};
        if (!own && this.#follow?.eyes && this.#follow.id === e.shooter) {
          // Through their eyes, their shot is fired from your hands.
          this.#play('gunshot', { local: true, weapon: e.weapon, ...device, when: this.#when(tickStart, e.fraction) });
          this.#viewmodel.fire(e.muzzle);
          this.#barrelHeat.recordShot(this.#simTime);
          this.#effects.flash(this.#viewFlash, e.weapon, e.muzzle);
          const muzzle = this.#viewToWorld(this.#viewmodel.muzzle);
          this.#effects.shot(muzzle, e.direction, e.weapon, e.muzzle, e.origin);
          this.#tracer(e, muzzle);
        } else if (own) {
          const shotWhen = this.#when(tickStart, e.fraction);
          this.#play('gunshot', { local: true, weapon: e.weapon, ...device, when: shotWhen });
          const self = this.#cur;
          if (self) {
            const magSize = heldRow(self).handling.magazineSize.value;
            const lowClick = lowAmmoIntensity(self.weapon.ammo, magSize);
            if (lowClick > 0) this.#play('lowAmmoClick', { local: true, intensity: lowClick, when: shotWhen + 0.004 });
          }
          this.#viewmodel.fire(e.muzzle);
          this.#barrelHeat.recordShot(this.#simTime);
          this.#effects.flash(this.#viewFlash, e.weapon, e.muzzle);
          const kick = CAMERA_KICK[e.weapon];
          // Scale visual camera shake inversely with sqrt(zoom) while aimed so magnified scopes don't amplify shake across the lens.
          const zoom = self && self.weapon.ads > 0.5 ? heldRow(self).handling.zoom.value : 1;
          const zScale = 1 / Math.sqrt(Math.max(1, zoom));
          this.#camera.kick(0.35 * kick * zScale, (Math.random() - 0.5) * 0.25 * kick * zScale, (Math.random() - 0.5) * 0.6 * kick * zScale);
          this.#rumble(shotRumble(kick));
          const muzzle = this.#viewToWorld(this.#viewmodel.muzzle);
          this.#effects.shot(muzzle, e.direction, e.weapon, e.muzzle, e.origin);
          this.#tracer(e, muzzle);
          const cam = this.#camera.camera;
          const right = new Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
          const up = new Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
          const v = this.#cur?.velocity ?? [0, 0, 0];
          // A revolver keeps its spent cases until the cylinder is emptied by hand (the reload shows them fall).
          if (STATS.weapons[e.weapon].traits.reload !== 'cylinder') this.#effects.eject(this.#viewToWorld(this.#viewmodel.ejectionPort), [right.x, right.y, right.z], [up.x, up.y, up.z], v, e.weapon);
          const [yaw, pitch] = [Math.atan2(-e.direction[0], -e.direction[2]), Math.asin(Math.max(-1, Math.min(1, e.direction[1])))];
          this.hud.recordShot(yaw, pitch, e.index === 0 || this.#burstStart < 0);
          this.#burstStart = e.index === 0 ? this.#simTime : this.#burstStart;
          this.#rangeStats.shot(this.#simTime);
          const tally = this.#rangeStats.tally;
          this.hud.setRangeTally(tally.fired, tally.landed);
          this.#onDrillShot(e.origin, e.direction);
        } else {
          this.#play('gunshot', { position: e.origin, weapon: e.weapon, ...device, when: this.#when(tickStart, e.fraction) });
          const shooter = this.#playerById(e.shooter);
          const matchMode = driver.match?.mode;
          const isEnemy = !matchMode || !teamMode(matchMode) || !shooter || !this.#cur || shooter.team !== this.#cur.team;
          if (isEnemy) this.#radar.recordShot(e.shooter, e.origin[0], e.origin[2], e.muzzle);
          const muzzle3p = this.#players.fire(e.shooter, e.weapon);
          const flashPos: Vec3 = muzzle3p ?? [e.origin[0] + e.direction[0] * 0.9, e.origin[1] + e.direction[1] * 0.9 - 0.12, e.origin[2] + e.direction[2] * 0.9];
          this.#effects.shot(flashPos, e.direction, e.weapon, e.muzzle, e.origin);
          const flash = this.#worldFlashes[this.#nextWorldFlash] as Mesh;
          this.#nextWorldFlash = (this.#nextWorldFlash + 1) % this.#worldFlashes.length;
          flash.position.set(flashPos[0], flashPos[1], flashPos[2]);
          flash.quaternion.copy(this.#camera.camera.quaternion);
          this.#effects.flash(flash, e.weapon, e.muzzle);
          this.#tracer(e, flashPos);
          this.#crack(e.origin, e.direction, e.weapon, e.muzzle);
        }
        break;
      }
      case 'impact': {
        if (e.side === 'entry') this.#tracers.land(e.shooter, e.point);
        // What the face struck is drawn as: a room's plaster on a wooden outer wall chips and sounds like plaster.
        const material = this.#worldView.hits.materialAt(e.point, e.normal, e.material);
        this.#effects.impact(e.point, e.normal, material);
        this.#play('impact', { position: e.point, material });
        break;
      }
      case 'prop': {
        const head = this.#worldView.popProp(e.prop);
        if (head) {
          this.#effects.fall(head, e.direction);
          this.#play('impact', { position: e.point, material: 'plastic' });
        }
        break;
      }
      case 'glassBreak': {
        this.#worldView.breakGlass(e.glass);
        this.#effects.glassShatter(e.point, e.normal, e.direction);
        this.#play('glassShatter', { position: e.point });
        break;
      }
      case 'hit': {
        this.#lastHitDist.set(e.victim, e.distance);
        this.#log.hit(e, driver.serverTime, this.#cur?.alive ? this.#cur.position : null);
        if (e.cause === 'bullet') this.#tracers.land(e.shooter, e.point);
        const from = this.#eyeOf(e.shooter) ?? e.point;
        const d: Vec3 = [e.point[0] - from[0], e.point[1] - from[1], e.point[2] - from[2]];
        const len = Math.hypot(d[0], d[1], d[2]) || 1;
        const dir: Vec3 = [d[0] / len, d[1] / len, d[2] / len];
        // A seat in its first second Downed takes nothing: no blood, and its own screen stays calm (ticket 54).
        const landed = e.damage > 0 || e.killed;
        if (e.victim !== selfId && landed) {
          this.#effects.blood(e.point, dir, e.zone === 'head');
          this.#players.hit(e.victim, dir, e.damage, e.zone);
        }
        if (landed) this.#voice(e.victim, e.victim === selfId, e.killed, e.zone === 'head', e.damage, e.point);
        if (e.shooter === selfId && e.victim !== selfId) {
          const head = e.zone === 'head';
          const kind = hitKind(e.killed, head, e.damage);
          this.hud.hitMarker(kind);
          this.#rumble(hitRumble(kind));
          if (kind !== 'shielded') {
            this.#play(e.killed ? (head ? 'headshotKill' : 'killMarker') : head ? 'headshotMarker' : 'hitMarker');
            if (e.penetrated) this.#play('wallbangHit');
          }
          if (e.cause === 'melee') {
            this.#play('meleeHit', { local: true });
            this.#camera.handling('meleeHit');
            this.#viewmodel.punch(-0.16, -0.28, 0.5);
          }
          this.hud.setLastHit(e.damage, e.zone, e.distance);
          if (e.victim.startsWith('dummy')) this.#damageNumber(e.victim, e.point, e.damage, e.zone === 'head', e.killed, e.distance, e.pellets, e.weapon);
          // The TTK readout times gunfire: a frag or a melee kill is not an engagement.
          if (e.cause === 'bullet') {
            const travel = e.distance / STATS.weapons[e.weapon as WeaponId].handling.muzzleVelocity.value;
            this.hud.setRangeStats(this.#rangeStats.hit(e.victim, this.#simTime, travel, e.killed));
          } else if (e.killed) this.#rangeStats.end(e.victim);
        }
        if (e.victim === selfId && landed) {
          const attacker = this.#playerById(e.shooter);
          if (attacker && e.shooter !== selfId && this.#cur) {
            const yaw = Math.atan2(-(attacker.position[0] - this.#cur.position[0]), -(attacker.position[2] - this.#cur.position[2]));
            this.hud.damage(yaw, e.damage);
          }
          this.#play('damageTaken', { local: true, intensity: Math.min(1, e.damage / 40) });
          this.#rumble(hurtRumble(e.damage));
          // A blast that hurt and was survived leaves the ears ringing (a grenade's hit carries its distance from the blast).
          if (e.cause === 'grenade' && !e.killed) this.#sound.tinnitus(tinnitusStrength(e.distance, e.damage));
          if (e.cause === 'melee') this.#play('meleeHit', { local: true });
        }
        break;
      }
      case 'down':
        this.#log.down(e, this.#lookup, e.victim === selfId ? (this.#cur?.position ?? null) : null);
        break;
      case 'kill':
        this.#log.kill(e, this.#lookup, e.victim === selfId ? (this.#cur?.position ?? null) : null);
        break;
      case 'killFeed': {
        if (!e.down) {
          const weaponName = e.weapon ? (e.weapon === 'frag' ? 'Frag Grenade' : STATS.weapons[e.weapon].traits.name) : e.cause === 'melee' ? 'Melee' : 'Eliminated';
          const killerOut = e.killer ? this.#playerById(e.killer) : null;
          const victimOut = this.#playerById(e.victim);
          const dist =
            this.#lastHitDist.get(e.victim) ??
            (killerOut && victimOut ? Math.hypot(killerOut.position[0] - victimOut.position[0], killerOut.position[1] - victimOut.position[1], killerOut.position[2] - victimOut.position[2]) : 0);
          this.#lastKill = {
            killerId: e.killer,
            killerName: e.killer === selfId ? 'You' : (e.killerName ?? 'Unknown'),
            victimName: e.victim === selfId ? 'You' : e.victimName,
            weapon: weaponName,
            distance: dist,
            headshot: e.headshot,
            at: performance.now() / 1000,
          };
        }
        if (e.victim === selfId && !e.down) {
          this.#killer = e.killer === selfId ? null : e.killer;
          this.#streakCount = 0;
          this.#barrelHeat.reset();
          const mode = driver.match?.mode;
          if (e.killer && e.killer !== selfId && mode && mode !== 'battle-royale') {
            const killerOut = this.#playerById(e.killer);
            const me = this.#cur;
            const deathEye: Vec3 = me ? [me.position[0], me.position[1] + me.eyeHeight, me.position[2]] : this.#listener;
            const dist =
              this.#lastHitDist.get(selfId) ??
              (killerOut && me ? Math.hypot(killerOut.position[0] - me.position[0], killerOut.position[1] - me.position[1], killerOut.position[2] - me.position[2]) : 0);
            const weaponName = e.weapon ? (e.weapon === 'frag' ? 'Frag Grenade' : STATS.weapons[e.weapon].traits.name) : e.cause === 'melee' ? 'Melee' : 'Eliminated';
            const killerScore = driver.scores.find((s) => s.id === e.killer);
            this.#deathCam = {
              killerId: e.killer,
              killerName: e.killerName ?? 'Unknown',
              killerBot: killerScore?.bot === true,
              weapon: weaponName,
              distance: dist,
              headshot: e.headshot,
              startedAt: performance.now() / 1000,
              deathEye,
              yaw: this.#camera.camera.rotation.y,
              pitch: this.#camera.camera.rotation.x,
              killerHp: killerOut?.alive ? killerOut.health : 0,
              lastKillerPos: killerOut ? [killerOut.position[0], killerOut.position[1] + killerOut.eyeHeight * 0.78, killerOut.position[2]] : null,
            };
          }
        }
        if (!e.down) this.#outBy.set(e.victim, e.killer === null || e.killer === e.victim ? null : e.killer === selfId ? 'You' : e.killerName);
        if (e.victim === selfId && !e.down) this.#keeper.died();
        if (!e.down && e.killer === selfId && e.victim !== selfId) {
          this.#streakCount += 1;
          if (this.#streakCount === 5 || this.#streakCount === 10) {
            const b = climaxBannerFor(this.#streakCount === 10 ? 'streak10' : 'streak5');
            this.hud.climax(b.title, b.detail);
          }
        } else if (!e.down && e.killer && e.killer !== selfId && e.killer !== e.victim) {
          const killer = this.#playerById(e.killer);
          const myTeam = this.#cur?.team ?? null;
          if (killer && myTeam !== null && killer.team === myTeam) {
            this.#tryCallout(e.killer, killer.position, 'enemyDown', killer.team);
          }
        }
        break;
      }
      case 'revive':
        this.#log.revive(e);
        break;
      case 'grenade': {
        const own = e.player === selfId;
        const pos = own ? null : (this.#eyeOf(e.player) ?? ([0, 0, 0] as Vec3));
        const at = own ? { local: true } : { position: pos! };
        if (e.phase === 'cook') this.#play('grenadePin', at);
        else if (e.phase === 'throw') {
          this.#play('grenadeThrow', at);
          if (!own && pos) {
            const thrower = this.#playerById(e.player);
            const calloutKind: TacticalCalloutKind = e.kind === 'flash' ? 'flashOut' : e.kind === 'smoke' ? 'smokeOut' : 'fragOut';
            this.#tryCallout(e.player, pos, calloutKind, thrower?.team ?? null);
          }
        }
        break;
      }
      case 'pop': {
        if (this.#explosions.has(e.grenade)) break;
        this.#explosions.add(e.grenade);
        if (this.#explosions.size > 64) this.#explosions.delete(this.#explosions.values().next().value as number);
        if (e.kind === 'flash') {
          this.#effects.flashPop(e.point);
          this.#play('flashBang', { position: e.point });
          const me = this.#cur;
          if (me?.alive) this.#rumble(blastRumble(Math.hypot(me.position[0] - e.point[0], me.position[1] - e.point[1], me.position[2] - e.point[2]), 12));
        } else {
          this.#effects.smokePop(e.point);
          this.#play('smokePop', { position: e.point });
        }
        break;
      }
      case 'flashed': {
        if (e.player !== selfId) {
          this.#players.flash(e.player, e.duration, e.strength);
          break;
        }
        // The same flash told twice (a resent tick) blinds once.
        const key = -1 - e.grenade;
        if (this.#explosions.has(key)) break;
        this.#explosions.add(key);
        this.#blind = { at: performance.now() / 1000, duration: e.duration, strength: e.strength };
        this.#sound.tinnitus(0.45 + 0.55 * e.strength, e.duration);
        break;
      }
      case 'bounce':
        this.#play('grenadeBounce', { position: e.point, intensity: Math.min(1, e.speed / 10) });
        break;
      case 'explosion': {
        if (this.#explosions.has(e.grenade)) break;
        this.#explosions.add(e.grenade);
        if (this.#explosions.size > 64) this.#explosions.delete(this.#explosions.values().next().value as number);
        this.#effects.explosion(e.point);
        this.#play('explosion', { position: e.point });
        const self = this.#cur;
        if (self?.alive) {
          // Close blasts shake the view and pulse a radial concussive vignette; very close blasts ring the ears.
          const d = Math.hypot(self.position[0] - e.point[0], self.position[1] - e.point[1], self.position[2] - e.point[2]);
          const shake = Math.max(0, 1 - d / 20);
          const concuss = Math.max(0, 1 - d / 16);
          this.#rumble(blastRumble(d));
          if (concuss > 0) this.hud.concussion(concuss);
          if (shake > 0) {
            const punch = shake * (1 + 0.45 * concuss);
            this.#camera.kick(2.6 * punch, (Math.random() - 0.5) * 3.2 * punch, (Math.random() - 0.5) * 4.4 * punch);
          }
          if (d < 7) this.#sound.tinnitus(tinnitusStrength(d, Math.max(18, (1 - d / 7) * 55)));
        }
        break;
      }
      case 'drop':
        if (e.action === 'announce') this.#say('supplyDrop', true);
        break;
      case 'card':
      case 'reboot':
        if (e.type === 'reboot' && e.action === 'done') this.#log.reboot(e);
        break;
      case 'ping': {
        const mine = e.player === selfId;
        // The same ping told twice (a resent tick) is called out once.
        if (!this.#pingBoard.add(e, mine ? 'You' : driver.nameOf(e.player), mine)) return;
        this.#play(e.kind === 'enemy' ? 'pingEnemy' : 'ping', { local: true });
        break;
      }
      case 'trap':
        // Someone ran past a sound trap: the birds, the metal or the gravel, from where it lies.
        this.#play(TRAP_SOUNDS[e.kind], { position: e.position });
        break;
      case 'roundStart':
        this.#worldView.restoreGlass();
        this.#deathCam = null;
        this.#slowMo = null;
        this.#barrelHeat.reset();
        this.#round(e.attackers);
        break;
      case 'roundEnd': {
        const nowS = performance.now() / 1000;
        if (e.reason === 'eliminated' && this.#lastKill && nowS - this.#lastKill.at <= 2.5) {
          this.triggerFinalKillSlowMo({
            label: 'ROUND WINNING KILL',
            killer: this.#lastKill.killerName,
            victim: this.#lastKill.victimName,
            weapon: this.#lastKill.weapon,
            distance: this.#lastKill.distance,
            headshot: this.#lastKill.headshot,
          });
        }
        break;
      }
      case 'charge': {
        if (e.action === 'plant') this.#say('chargePlanted');
        else if (e.action === 'defuse') this.#say('chargeDefused');
        if (e.action === 'detonate') {
          this.#effects.explosion(e.position);
          this.#play('explosion', { position: e.position });
        }
        break;
      }
      case 'level':
      case 'capture':
      case 'killLeader':
        break;
      case 'killstreak': {
        const myTeam = this.#cur?.team ?? null;
        const friendly = e.player === selfId || (myTeam !== null && e.team === myTeam);
        if (e.kind === 'uav') {
          if (friendly) {
            this.#radar.activateUav(e.duration);
            this.#play('streakReady');
            this.#play('uavPing');
            this.hud.notice(e.player === selfId ? `Recon Sweep online · ${e.duration} s` : `${e.playerName} called Recon Sweep`, 4);
          }
        } else if (e.kind === 'resupply') {
          if (e.player === selfId) {
            this.#radar.activateHaste(e.duration);
            this.#play('streakReady');
            this.hud.notice(`Field Resupply · Haste ${e.duration} s`, 4);
          }
        } else if (e.kind === 'counterUav') {
          if (friendly) {
            this.#play('streakReady');
            this.hud.notice(e.player === selfId ? `Counter-Sweep online · ${e.duration} s` : `${e.playerName} called Counter-Sweep`, 4);
          } else {
            this.#radar.activateJam(e.duration);
            this.hud.notice('Enemy Counter-Sweep · Radar jammed', 4);
          }
        }
        break;
      }
      case 'score': {
        // Score you earned (the server tells only you): the stack beside the crosshair, and the match's tally for the Profile.
        if (e.player !== selfId) break;
        this.#keeper.score(e.lines);
        const entry = scoreFeedEntry(e.lines, (id) => driver.nameOf(id));
        this.hud.score(entry);
        const multi = e.lines.some((l) => l.reason === 'multiKill') ? 1 : e.lines.some((l) => l.reason === 'tripleKill') ? 0.65 : e.lines.some((l) => l.reason === 'doubleKill') ? 0.3 : 0;
        if (multi > 0) this.#play('multiKill', { intensity: multi });
        else if (entry.medal !== null) this.#play('medal');
        // A seat put Downed is confirmed as a kill is: the hit that did it was not a killing one.
        if (e.lines.some((line) => line.reason === 'down')) this.#play('killMarker');
        break;
      }
      case 'matchEnd': {
        this.#deathCam = null;
        const nowS = performance.now() / 1000;
        if (driver.match?.mode !== 'battle-royale' && this.#lastKill && nowS - this.#lastKill.at <= 2.5) {
          this.triggerFinalKillSlowMo({
            label: 'FINAL KILL',
            killer: this.#lastKill.killerName,
            victim: this.#lastKill.victimName,
            weapon: this.#lastKill.weapon,
            distance: this.#lastKill.distance,
            headshot: this.#lastKill.headshot,
          });
        }
        // Nothing to say here: the end panel's headline (a Battle Royale's victory beat) already says who won, big. A toast said it twice, and showed through the scoreboard on a phone.
        break;
      }
      case 'matchStart':
        this.#log.reset(selfId);
        this.#newMatch();
        this.#cardMade = null;
        this.#killer = null;
        this.#deathCam = null;
        this.#slowMo = null;
        this.#lastKill = null;
        this.#lastHitDist.clear();
        this.#barrelHeat.reset();
        this.#outBy.clear();
        this.#spectateNotice = null;
        this.#allySight.clear();
        this.#pingBoard.clear();
        this.#radar.clear();
        this.#worldView.restoreProps();
        this.#worldView.restoreGlass();
        break;
    }
    const modeCue = modeEventSound(e, selfId, this.#cur?.team ?? null);
    if (modeCue) this.#play(modeCue.event, modeCue.params);
    if (!WORDY.has(e.type)) return;
    this.#tell(
      eventWords(e, {
        selfId,
        online: driver.online,
        mode: driver.match?.mode ?? null,
        scores: driver.scores,
        self: this.#cur,
        nameOf: (id) => driver.nameOf(id),
        cell: (at) => (this.#islandBounds ? gridCell(this.#islandBounds, at[0], at[2]) : ''),
        useLabel: this.#useLabel(),
        serverTime: driver.serverTime,
        dropLands: (stage) => this.#royale?.drops?.find((d) => d.stage === stage)?.lands,
      }),
    );
  }

  /** Puts what an event says on the HUD. */
  #tell(words: EventWords): void {
    if (words.eliminated) this.hud.eliminated(words.eliminated.victim, words.eliminated.headshot);
    const k = words.kill;
    if (k) this.hud.killFeed(k.killer, k.victim, k.headshot, k.mine, k.bots, k.weapon, k.teams, k.down);
    const f = words.feed;
    if (f) this.hud.objectiveFeed(f.text, f.team, f.mine, f.tail);
    if (words.toast) this.hud.toast(words.toast.text, words.toast.seconds);
  }

  /**
   * The shot's tracers from `muzzle` (one per pellet), onto the path the
   * simulation flies from the eye, stopping where it would: in the world or
   * in a soldier as drawn, not in a teammate.
   */
  #tracer(e: Extract<PresentedEvent, { type: 'shot' }>, muzzle: Vec3): void {
    const mode = this.#driver?.match?.mode ?? 'ffa';
    const team = mode === 'ffa' || mode === 'gungame' ? null : (this.#playerById(e.shooter)?.team ?? null);
    const self = this.#cur && this.#driver?.selfId !== e.shooter ? this.#cur : null;
    if (e.pellets) for (const d of e.pellets) this.#tracers.fire(e.shooter, e.weapon, e.origin, d, muzzle, this.#others, team, self, e.muzzle);
    else this.#tracers.fire(e.shooter, e.weapon, e.origin, e.direction, muzzle, this.#others, team, self, e.muzzle);
  }

  /** A supersonic crack when someone else's rifle round passes close to the listener (the slower guns' rounds don't crack). */
  #crack(origin: Vec3, direction: Vec3, weapon: WeaponId | undefined, device?: MuzzleId): void {
    if (!SUPERSONIC.has(weapon ?? 'm4a1')) return;
    const self = this.#cur;
    if (!self || !self.alive) return;
    const eye: Vec3 = [self.position[0], self.position[1] + self.eyeHeight, self.position[2]];
    const c: Vec3 = [eye[0] - origin[0], eye[1] - origin[1], eye[2] - origin[2]];
    const along = c[0] * direction[0] + c[1] * direction[1] + c[2] * direction[2];
    if (along < 8) return;
    const closest: Vec3 = [origin[0] + direction[0] * along, origin[1] + direction[1] * along, origin[2] + direction[2] * along];
    const miss = Math.hypot(closest[0] - eye[0], closest[1] - eye[1], closest[2] - eye[2]);
    if (miss < CRACK_MISS) {
      const intensity = 1 - miss / CRACK_MISS;
      this.#play('bulletCrack', { position: closest, intensity, when: along / moddedRow(weapon ?? 'm4a1', device ? { muzzle: device } : undefined).handling.muzzleVelocity.value });
      // Side of the player's view (+1 right, -1 left) for subtle visual near-miss micro-flinch.
      const rightX = Math.cos(self.yaw);
      const rightZ = -Math.sin(self.yaw);
      const side = (closest[0] - eye[0]) * rightX + (closest[2] - eye[2]) * rightZ >= 0 ? 1 : -1;
      this.#camera.nearMiss(intensity, side);
    }
  }

  /**
   * Maps a point on the viewmodel (drawn by its own camera at the origin) into
   * the world, as if the viewmodel camera sat at the world camera.
   */
  #viewToWorld(object: Object3D): Vec3 {
    const v = new Vector3();
    object.getWorldPosition(v);
    v.applyMatrix4(this.#viewmodel.camera.matrixWorldInverse);
    v.applyMatrix4(this.#camera.camera.matrixWorld);
    return [v.x, v.y, v.z];
  }

  dispose(): void {
    removeEventListener('keydown', this.#onVoteKey);
    this.setDriver(null);
    this.#resizeObserver.disconnect();
    this.input.dispose();
    this.#course?.clock.dispose();
    this.#drill?.hud.dispose();
    this.#drill?.view.dispose();
    this.hud.dispose();
    this.#pipeline.dispose();
    this.#effects.dispose();
    this.#tracers.dispose();
    this.#zoneRings.dispose();
    this.#ringWall?.dispose();
    this.#supplyDrops?.dispose();
    this.#rebootView?.dispose();
    this.#players.dispose();
    this.#arsenal.dispose();
    this.#worldView.dispose();
  }
}
