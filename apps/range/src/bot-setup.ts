import { DEFAULT_MAX_PLAYERS, LOBBY_MODES, MAX_BOTS_PER_TEAM, randomNextMatch, type BotSkill, type LobbyPick, type LobbyState, type ModeId } from '@duty-shooter/fps-core';
import type { LobbyView } from '@duty-shooter/fps-client/ui';
import { MATCH_MAPS, TEAM_SIZES, asMapId, type MapId } from './map/catalogue';

/** The bots a side gets on a map in a mode: the map's team size, within what a side can hold. */
export function teamSize(map: string, mode: ModeId): number {
  return Math.min(MAX_BOTS_PER_TEAM, TEAM_SIZES[asMapId(map) ?? 'survival-town'][mode] ?? 3);
}

/**
 * Which map the Bot Match setup should preview behind the page, or null when
 * the background already matches (or a live match owns the scene). An ended
 * Bot Match keeps its driver attached until a new match starts, so `matchLive`
 * is false once it is over.
 */
export function botPreviewMap(open: boolean, picked: MapId, current: MapId, matchLive: boolean): MapId | null {
  if (!open || matchLive || picked === current) return null;
  return picked;
}

/**
 * Bot Match's setup: the lobby page offline, you alone with the bots the
 * match brings and your picks, kept between visits. The bots fill to the
 * map's team size for the mode, or a size of your own (the hidden + and -
 * keys) until the map or mode changes.
 */
export class BotSetup {
  #state: LobbyState;
  /** The Bot Match just played, shown on the setup page as the online lobby shows its last match. */
  last: Pick<LobbyView, 'mode' | 'result' | 'teamScores'> | null = null;
  /** How well the bots play, kept between visits like the picks. */
  skill: BotSkill = 'normal';

  constructor() {
    const map = MATCH_MAPS[0]!;
    this.#state = { host: 'you', players: ['you'], capacity: DEFAULT_MAX_PLAYERS, mode: 'tdm', bots: teamSize(map, 'tdm'), custom: false, maxBots: MAX_BOTS_PER_TEAM, hvb: false, maps: MATCH_MAPS, map, squadSize: 1, squads: {} };
  }

  get state(): LobbyState {
    return this.#state;
  }

  /** The picked map (Survival Town for one this build doesn't ship). */
  get mapId(): MapId {
    return asMapId(this.#state.map) ?? 'survival-town';
  }

  /** Takes the player's picks. */
  pick(picks: LobbyPick): void {
    const { fill: _fill, bots, squads: _squads, ...rest } = picks;
    const was = this.#state;
    const next = { ...was, ...rest };
    // A size of your own lasts until the map or mode changes (or Bots is switched); offline there is always at least one a side.
    const custom = bots !== undefined || (was.custom && picks.fill === undefined && next.map === was.map && next.mode === was.mode);
    this.#state = { ...next, custom, bots: custom ? Math.max(1, Math.min(MAX_BOTS_PER_TEAM, bots ?? was.bots)) : teamSize(next.map, next.mode) };
  }

  /**
   * The host's random next match (ticket 115): a match map and a mode it
   * plays, unlike the one just played, taken as the picks (the bots back to
   * the map's size; humans vs bots and the skill as they were).
   */
  pickRandom(played: { readonly map: string; readonly mode: ModeId }, random: () => number = Math.random): void {
    const choices = MATCH_MAPS.flatMap((map) => LOBBY_MODES.filter((mode) => TEAM_SIZES[map][mode] !== undefined).map((mode) => ({ map, mode })));
    const pick = randomNextMatch(played, choices, random);
    if (pick) this.pick({ map: pick.map, mode: pick.mode, fill: true });
  }

  /** What the lobby page shows, for a player of this name. */
  view(name: string): LobbyView {
    return {
      lobby: this.#state,
      phase: 'lobby',
      selfId: 'you',
      names: { you: name.trim() || 'You' },
      pings: {},
      mode: this.last?.mode ?? this.#state.mode,
      result: this.last?.result ?? null,
      teamScores: this.last?.teamScores ?? null,
      loading: null,
      offline: true,
      skill: this.skill,
    };
  }
}
