import { MODE_IDS, type MatchResult, type ModeEvent, type ModeId, type ObjectiveState, type Score, type TeamScore } from '../modes/game-mode';
import type { GrenadeOutput } from '../combat/grenade';
import type { PlayerId, PlayerOutput, PlayerState, SimEvent } from '../simulation';
import { parseLoadout, type Loadout } from '../weapon/loadout';
import { ALL_BUTTONS, CMD_PITCH_LIMIT, type UserCmd } from '../usercmd';
import { WIDE_SCALE } from '../modes/scale';
import type { SquadSize } from '../modes/battle-royale';
import { decodeSnapshot, type StickyField } from './codec';
import type { WireData } from './transport';
import { parsePing, type PingRequest } from '../pings';

export { STICKY_FIELDS, type StickyField } from './codec';

/** Bumped whenever the messages change; client and server must agree. */
export const PROTOCOL_VERSION = 36;

/** Usercmds a client repeats in every packet, so a lost packet's usercmds arrive with the next one. */
export const REDUNDANT_CMDS = 8;

/** Events stay in snapshots for this many ticks, so a lost snapshot's events arrive with a later one. */
export const EVENT_RESEND_TICKS = 20;

/** Longest seat token accepted in a join. */
const MAX_TOKEN = 64;

export type RejectReason = 'passphrase' | 'full' | 'protocol' | 'name' | 'kicked';

/** A usercmd tagged with the client's sequence number. */
export interface SequencedCmd {
  readonly seq: number;
  readonly cmd: UserCmd;
}

/**
 * The host's choices for the next match: mode, bots, humans vs bots, and map.
 * A pick changes only what it names. `fill` turns bots on (filling to the
 * map's team size for the mode) or off; `bots` sets a size of the host's own,
 * a side, kept until the map or mode changes.
 */
export type LobbyPick = { readonly mode?: ModeId; readonly fill?: boolean; readonly bots?: number; readonly hvb?: boolean; readonly map?: string; readonly squads?: SquadSize };

export type ClientMessage =
  | {
      readonly t: 'join';
      readonly name: string;
      readonly passphrase: string;
      readonly protocol: number;
      /** The mode the joiner would like; honoured only on an empty server. */
      readonly mode?: ModeId;
      /** Bots a side the joiner would like (within the server's cap); honoured only on an empty server. */
      readonly bots?: number;
      /** Humans vs bots, as the joiner would like it; honoured only on an empty server. */
      readonly hvb?: boolean;
      /** The seat token from an earlier welcome: a player back within the grace period takes up where they left off. */
      readonly resume?: string;
      /** Set by the smoke and load-test scripts, so the event log doesn't count them as people. */
      readonly script?: boolean;
      /** What the joiner carries; the default loadout when absent. */
      readonly loadout?: Loadout;
    }
  /** A new loadout, carried from the player's next spawn. */
  | { readonly t: 'loadout'; readonly loadout: Loadout }
  /**
   * Usercmds, with the round trip (ms) the client last measured, for everyone's
   * scoreboard, and the newest snapshot tick it has, which tells the server how
   * much is still on its way to it.
   */
  | { readonly t: 'cmds'; readonly cmds: readonly SequencedCmd[]; readonly ping?: number; readonly seen?: number }
  /** A vote for the next match's mode, changeable until the vote window closes. */
  | { readonly t: 'vote'; readonly mode: ModeId }
  /** The host's choices for the next match, in the lobby. */
  | ({ readonly t: 'lobby' } & LobbyPick)
  /** The host starts the next match from the lobby. */
  | { readonly t: 'start' }
  /** At a match's end, the host turns the random next match (on by default) off, or on again. */
  | { readonly t: 'random'; readonly on: boolean }
  /** The host puts a person in the lobby on a side (1 or 2) for the next match. */
  | { readonly t: 'side'; readonly id: string; readonly team: 1 | 2 }
  /** The host evens the lobby's sides out. */
  | { readonly t: 'even' }
  /** The host removes a person from the lobby (or the match), for good. */
  | { readonly t: 'kick'; readonly id: string }
  /** Anyone in a Battle Royale lobby: the Squad (from 1) they'd like to play in, if it has room; the host may move another person (`id`). */
  | { readonly t: 'squad'; readonly squad: number; readonly id?: string }
  /** A Battle Royale's Preparation: this player has picked and is ready to drop (it can't be taken back). */
  | { readonly t: 'ready' }
  /** This player's page has what the match needs on screen (the load gate). */
  | { readonly t: 'loaded' }
  /** Out of the fight: the seat this player is watching (null for none), so it is sent that seat's surroundings. */
  | { readonly t: 'watch'; readonly id: string | null }
  /** A ping: what this player marks for their Squad or team (see `pings.ts`). */
  | ({ readonly t: 'ping' } & PingRequest);

/**
 * Where the match is: playing, or in the intermission after `matchEnd`
 * (the nuke, then the scoreboard and vote, then `matchStart`). A server with
 * a lobby has no vote: after the scoreboard everyone goes back to the
 * `lobby`, until the host starts the next match.
 */
export type Phase = 'playing' | 'nuke' | 'vote' | 'lobby';

/** The intermission's default phase lengths (s): the nuke, then the scoreboard and vote (just the scoreboard on a server with a lobby). */
export const INTERMISSION = { nuke: 6, vote: 14, scoreboard: 10, victory: 3 } as const;

/**
 * Seconds a mode's ending waits before the nuke (or the train): a Battle
 * Royale's winning Squad gets a moment of its own (ticket 69). The nuke's
 * phase is this much longer, and its shot and sound start this much later.
 */
export const victoryBeat = (mode: string | undefined): number => (mode === 'battle-royale' ? INTERMISSION.victory : 0);

/**
 * Seconds every match opens with, everyone held at their spawn (free to look
 * around and change loadout) while the HUD counts down. Charge has none: its
 * first round's freeze is the same countdown.
 */
export const MATCH_COUNTDOWN = 5;

/**
 * A Battle Royale opens with a Preparation instead of the countdown (s): the
 * whole of it, the camera's dive to the spawn that ends it, and how long past
 * the dive's moment it waits for a page still loading before a bot holds
 * that seat until it is.
 */
export const PREPARATION = { seconds: 20, dive: 5, loadLimit: 10 } as const;

/** A Battle Royale's Preparation, while it runs. */
export interface PreparationState {
  /** Simulation time (s) it began. */
  readonly start: number;
  /** The people in it who are ready, and how many people it has. */
  readonly ready: readonly string[];
  readonly people: number;
  /** People whose page is still loading (the dive waits for them, up to a limit). */
  readonly loading: number;
}

/** The lobby between matches, as every client needs it. */
export interface LobbyState {
  /** The person who picks and starts the next match: the first one in, until they leave. */
  readonly host: string | null;
  /** The people in the lobby (bots aside), in the order they joined, and how many it holds. */
  readonly players: readonly string[];
  readonly capacity: number;
  /** The host's picks for the next match. */
  readonly mode: ModeId;
  /** Bots a side the match fills to (0: bots off): the map's team size for the mode, or the host's own size. */
  readonly bots: number;
  /** Whether `bots` is the host's own size rather than the map's. */
  readonly custom: boolean;
  /** The most bots a side the host may pick; 0 when the server has none. */
  readonly maxBots: number;
  /** Humans vs bots for the next match (team modes only). */
  readonly hvb: boolean;
  /** The maps the lobby can play, and the one picked. */
  readonly maps: readonly string[];
  readonly map: string;
  /** Battle Royale: seats a Squad for the next match, and the Squad (from 1) each person is in. */
  readonly squadSize: SquadSize;
  readonly squads: Readonly<Record<string, number>>;
  /** Battle Royale: seats held in a Squad for people whose connection dropped, by id, with their names; they come back into them. */
  readonly held?: Readonly<Record<string, string>>;
  /** The side (1 or 2) each person plays on in the next match, where it has sides; the host may move them. */
  readonly sides?: Readonly<Record<string, number>>;
  /** At a match's end: a random next match is on (by default, until the host turns it off), and starts when the scoreboard's time runs out, in place of the lobby. */
  readonly random?: boolean;
}

/** The match as every client needs it: map, mode, phase and its deadline, limits, team scores and the vote. */
export interface MatchStatus {
  /** The map the match is on (it changes only at a match's start). */
  readonly map: string;
  readonly mode: ModeId;
  readonly phase: Phase;
  /** Simulation time (s) the phase ends: the time limit while playing (null without one), the next phase in the intermission. */
  readonly phaseEnds: number | null;
  /** Simulation time (s) the match's opening countdown ends, while it runs (see {@link MATCH_COUNTDOWN}); null otherwise. */
  readonly countdownEnds: number | null;
  /** A Battle Royale's Preparation, while it runs (`countdownEnds` is when it ends); null otherwise. */
  readonly preparation: PreparationState | null;
  readonly killLimit: number | null;
  /** Team points that win an objective mode; null for none. */
  readonly scoreLimit: number | null;
  readonly timeLimit: number | null;
  /** Seconds a dead player waits before respawning. */
  readonly respawnDelay: number;
  readonly teamScores: readonly TeamScore[] | null;
  /** Votes cast so far for each mode. */
  readonly votes: Readonly<Record<ModeId, number>>;
  /** The mode the next match will be if the vote ended now. */
  readonly next: ModeId;
  /** How the match ended, during the intermission. */
  readonly result: MatchResult | null;
  /** The mode's own state (Outposts zones, the Charge round, gun game's ladder), or null. */
  readonly objective: ObjectiveState | null;
  /** The lobby, on a server that has one (null on one that runs matches back to back). */
  readonly lobby: LobbyState | null;
}

/** A simulation or game-mode event, stamped with its tick and position in that tick for de-duplication. */
export interface StampedEvent {
  readonly tick: number;
  readonly index: number;
  readonly event: SimEvent | ModeEvent;
}

export interface Snapshot {
  readonly t: 'snap';
  readonly tick: number;
  /** Highest usercmd sequence number the server has processed for this client. */
  readonly ack: number;
  /** The client's own full state, for reconciliation (null while not in the simulation). */
  readonly self: PlayerState | null;
  /** Everyone else, as seen after `tick`. */
  readonly players: readonly PlayerOutput[];
  readonly events: readonly StampedEvent[];
  readonly scores: readonly Score[];
  /** Display names by player id. */
  readonly names: Readonly<Record<string, string>>;
  /** Each player's round trip (ms) as their client measured it. */
  readonly pings: Readonly<Record<string, number>>;
  /** Ids of the props shot this match (mannequin heads knocked off), in the order they went. */
  readonly popped: readonly string[];
  /** Ids of breakable glass panes shattered this round/match, in the order they broke. */
  readonly brokenGlass?: readonly string[];
  /** Grenades in flight or on the ground. */
  readonly grenades: readonly GrenadeOutput[];
  readonly match: MatchStatus;
}

/**
 * A snapshot as sent: a sticky field left out is the same as in the one before.
 * `players` holds only the seats sent this time; `held` names those not due
 * yet, which stay as they were, and a seat in neither has gone from this
 * client's view.
 */
export type WireSnapshot = Omit<Snapshot, StickyField> & Partial<Pick<Snapshot, StickyField>> & { readonly held?: readonly PlayerId[] };

export type ServerMessage =
  /** `token` is this seat's secret: joining again with it as `resume` takes the seat back after a drop. */
  | { readonly t: 'welcome'; readonly id: string; readonly tick: number; readonly mode: ModeId; readonly map: string; readonly maxPlayers: number; readonly token: string }
  | { readonly t: 'reject'; readonly reason: RejectReason }
  | WireSnapshot;

/** Everything but a snapshot, as text (see `codec.ts` for why). */
export function encode(message: ClientMessage | Exclude<ServerMessage, WireSnapshot>): string {
  return JSON.stringify(message);
}

/** Parses a client message, or returns null if it is malformed. Never throws. */
export function decodeClient(data: string): ClientMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObject(value)) return null;
  if (value['t'] === 'join') {
    const { name, passphrase, protocol, mode, bots, hvb, resume, script } = value;
    const loadout = value['loadout'] === undefined ? undefined : parseLoadout(value['loadout']);
    if (loadout === null) return null;
    if (typeof name !== 'string' || typeof passphrase !== 'string' || typeof protocol !== 'number') return null;
    if (mode !== undefined && !isMode(mode)) return null;
    if (bots !== undefined && !(typeof bots === 'number' && Number.isInteger(bots) && bots >= 0 && bots <= WIDE_SCALE.botsPerTeam)) return null;
    if (resume !== undefined && !(typeof resume === 'string' && resume.length <= MAX_TOKEN)) return null;
    if (script !== undefined && typeof script !== 'boolean') return null;
    if (hvb !== undefined && typeof hvb !== 'boolean') return null;
    return {
      t: 'join',
      name,
      passphrase,
      protocol,
      ...(mode === undefined ? {} : { mode }),
      ...(bots === undefined ? {} : { bots }),
      ...(hvb === undefined ? {} : { hvb }),
      ...(resume === undefined ? {} : { resume }),
      ...(script ? { script } : {}),
      ...(loadout ? { loadout } : {}),
    };
  }
  if (value['t'] === 'loadout') {
    const loadout = parseLoadout(value['loadout']);
    return loadout ? { t: 'loadout', loadout } : null;
  }
  if (value['t'] === 'vote') {
    const { mode } = value;
    return isMode(mode) ? { t: 'vote', mode } : null;
  }
  if (value['t'] === 'lobby') {
    const { mode, fill, bots, hvb, map, squads } = value;
    if (mode !== undefined && !isMode(mode)) return null;
    if (fill !== undefined && typeof fill !== 'boolean') return null;
    if (bots !== undefined && !(typeof bots === 'number' && Number.isInteger(bots) && bots >= 0 && bots <= WIDE_SCALE.botsPerTeam)) return null;
    if (hvb !== undefined && typeof hvb !== 'boolean') return null;
    if (map !== undefined && !(typeof map === 'string' && map.length <= 40)) return null;
    if (squads !== undefined && squads !== 1 && squads !== 2 && squads !== 3) return null;
    return { t: 'lobby', ...(mode === undefined ? {} : { mode }), ...(fill === undefined ? {} : { fill }), ...(bots === undefined ? {} : { bots }), ...(hvb === undefined ? {} : { hvb }), ...(map === undefined ? {} : { map }), ...(squads === undefined ? {} : { squads }) };
  }
  if (value['t'] === 'start') return { t: 'start' };
  if (value['t'] === 'random') return typeof value['on'] === 'boolean' ? { t: 'random', on: value['on'] } : null;
  if (value['t'] === 'even') return { t: 'even' };
  if (value['t'] === 'side') {
    const { id, team } = value;
    return typeof id === 'string' && id.length <= 40 && (team === 1 || team === 2) ? { t: 'side', id, team } : null;
  }
  if (value['t'] === 'kick') {
    const { id } = value;
    return typeof id === 'string' && id.length <= 40 ? { t: 'kick', id } : null;
  }
  if (value['t'] === 'ready') return { t: 'ready' };
  if (value['t'] === 'loaded') return { t: 'loaded' };
  if (value['t'] === 'watch') {
    const id = value['id'];
    return id === null || (typeof id === 'string' && id.length <= 40) ? { t: 'watch', id } : null;
  }
  if (value['t'] === 'ping') {
    const ping = parsePing(value);
    return ping ? { t: 'ping', ...ping } : null;
  }
  if (value['t'] === 'squad') {
    const { squad, id } = value;
    if (id !== undefined && (typeof id !== 'string' || id.length > 40)) return null;
    return typeof squad === 'number' && Number.isInteger(squad) && squad >= 1 && squad <= WIDE_SCALE.seats ? { t: 'squad', squad, ...(id === undefined ? {} : { id }) } : null;
  }
  if (value['t'] === 'cmds') {
    const cmds = value['cmds'];
    if (!Array.isArray(cmds) || cmds.length > REDUNDANT_CMDS * 2) return null;
    const out: SequencedCmd[] = [];
    for (const c of cmds) {
      const cmd = isObject(c) ? validCmd(c['cmd']) : null;
      if (!cmd || !isObject(c) || !Number.isInteger(c['seq'])) return null;
      out.push({ seq: c['seq'] as number, cmd });
    }
    const ping = value['ping'];
    const seen = value['seen'];
    return {
      t: 'cmds',
      cmds: out,
      ...(finite(ping) ? { ping: Math.round(Math.min(9999, Math.max(0, ping))) } : {}),
      ...(Number.isInteger(seen) && (seen as number) >= 0 ? { seen: seen as number } : {}),
    };
  }
  return null;
}

/** Parses a message from the server, or returns null if it is malformed. Never throws. */
export function decodeServer(data: WireData): ServerMessage | null {
  try {
    if (typeof data !== 'string') return decodeSnapshot(data);
    const value: unknown = JSON.parse(data);
    return isObject(value) && typeof value['t'] === 'string' ? (value as unknown as ServerMessage) : null;
  } catch {
    return null;
  }
}

function isMode(value: unknown): value is ModeId {
  return typeof value === 'string' && (MODE_IDS as readonly string[]).includes(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates and clamps a usercmd from the wire, so a client cannot send impossible input. */
function validCmd(value: unknown): UserCmd | null {
  if (!isObject(value)) return null;
  const { buttons, forward, right, yaw, pitch, firePresses, viewTick } = value;
  if (!Number.isInteger(buttons) || !finite(forward) || !finite(right) || !finite(yaw) || !finite(pitch)) return null;
  if (!Array.isArray(firePresses) || firePresses.length > 4 || !firePresses.every(finite)) return null;
  if (viewTick !== undefined && !finite(viewTick)) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return {
    buttons: (buttons as number) & ALL_BUTTONS,
    forward: clamp(forward, -1, 1),
    right: clamp(right, -1, 1),
    yaw,
    // Far past straight down or up: the client counts recoil into its pitch limits, and the simulation clamps the view.
    pitch: clamp(pitch, -CMD_PITCH_LIMIT, CMD_PITCH_LIMIT),
    firePresses: firePresses.map((f) => clamp(f, 0, 0.999999)),
    ...(viewTick === undefined ? {} : { viewTick }),
  };
}
