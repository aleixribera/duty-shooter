/**
 * Local Bot Match server running in a Web Worker off the render thread, so
 * bot AI, raycasts, and navigation never stall the main thread during play.
 * Mirrors `local-royale.ts` over the worker's message channel (`servePort`).
 */
import {
  GameServer,
  MAX_BOTS_PER_TEAM,
  buildNavGraph,
  createWorld,
  messageData,
  servePort,
  skilledProfile,
  type BotProfile,
  type BotSkill,
  type ModeId,
  type NavGraph,
  type PortLike,
} from '@duty-shooter/fps-core';
import { TickClock } from './local-royale';
import { buildMapById, mapConcealment, mapSolids, type MapId } from './map/maps';

/** Seconds of silence before a paused or backgrounded player is dropped. */
const IDLE_SECONDS = 600;

export type ToBotMatchWorker =
  | {
      readonly t: 'start';
      readonly map: MapId;
      readonly mode: ModeId;
      readonly botsPerTeam: number;
      readonly hvb: boolean;
      readonly skill: BotSkill;
      readonly navGraph: NavGraph | null;
      readonly timeLimit?: number;
    }
  | { readonly t: 'pause'; readonly paused: boolean };

export type FromBotMatchWorker = { readonly t: 'ready' } | { readonly t: 'failed'; readonly reason: string };

/**
 * The worker's side: on `start`, builds the map's collision world and starts
 * `GameServer` on a 60 Hz loop over `servePort`. Pauses cleanly on `pause`.
 * Returns a stop function for tests.
 */
export function serveLocalBotMatch(scope: PortLike): () => void {
  const transport = servePort(scope);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let paused = false;
  let clock: TickClock | null = null;
  let server: GameServer | null = null;

  const loop = () => {
    if (stopped || !server || !clock) return;
    if (paused) {
      timer = setTimeout(loop, 50);
      return;
    }
    const due = clock.due(performance.now());
    for (let i = 0; i < due; i++) server.tick();
    timer = setTimeout(loop, clock.wait(performance.now()));
  };

  let started = false;
  scope.addEventListener('message', (e) => {
    const message = messageData(e) as Partial<ToBotMatchWorker> | null;
    if (!message) return;
    if (message.t === 'pause') {
      const wasPaused = paused;
      paused = !!message.paused;
      if (wasPaused && !paused && clock) clock = new TickClock(performance.now());
      return;
    }
    if (started || message.t !== 'start') return;
    started = true;
    try {
      const msg = message as Extract<ToBotMatchWorker, { readonly t: 'start' }>;
      const map = buildMapById(msg.map);
      if (!map.nav) throw new Error(`Map "${msg.map}" has no nav options`);
      const world = createWorld(mapSolids(map), {
        ladders: map.ladders ?? [],
        terrain: map.terrain,
        concealment: mapConcealment(map),
        traps: map.soundTraps ?? [],
      });
      const perTeam = Math.max(0, Math.min(MAX_BOTS_PER_TEAM, msg.botsPerTeam));
      const nav = msg.navGraph ?? buildNavGraph(world, map.nav);
      server = new GameServer(transport, {
        world,
        map: map.id,
        mode: msg.mode,
        ...(msg.hvb ? { hvb: true } : {}),
        spawns: map.spawns.ffa,
        ...(map.spawns.teams ? { teamSpawns: map.spawns.teams } : {}),
        ...(map.zones ? { zones: map.zones } : {}),
        ...(map.sites ? { sites: map.sites } : {}),
        passphrase: '',
        idleTimeout: IDLE_SECONDS,
        bots: {
          nav,
          perTeam,
          maxPerTeam: MAX_BOTS_PER_TEAM,
          ...(msg.skill === 'normal' ? {} : { profile: (_name: string, base: BotProfile) => skilledProfile(base, msg.skill) }),
        },
        lobby: true,
        ...(msg.timeLimit === undefined
          ? {}
          : {
              modes: {
                tdm: { timeLimit: msg.timeLimit },
                ffa: { timeLimit: msg.timeLimit },
                outposts: { timeLimit: msg.timeLimit },
                gungame: { timeLimit: msg.timeLimit },
              },
            }),
      });
      scope.postMessage({ t: 'ready' } satisfies FromBotMatchWorker);
      clock = new TickClock(performance.now());
      loop();
    } catch (error: unknown) {
      scope.postMessage({ t: 'failed', reason: String(error) } satisfies FromBotMatchWorker);
    }
  });
  scope.start?.();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
