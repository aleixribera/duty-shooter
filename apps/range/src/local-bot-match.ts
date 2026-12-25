import { connectPort, type BotSkill, type Connection, type ModeId, type NavGraph } from '@duty-shooter/fps-core';
import type { FromBotMatchWorker, ToBotMatchWorker } from './bot-match-server';
import type { MapId } from './map/maps';

export interface LocalBotMatchHandle {
  readonly connection: Connection;
  readonly setPaused: (paused: boolean) => void;
  readonly stop: () => void;
}

export interface StartLocalBotMatchOptions {
  readonly map: MapId;
  readonly mode: ModeId;
  readonly botsPerTeam: number;
  readonly hvb: boolean;
  readonly skill: BotSkill;
  readonly navGraph: NavGraph | null;
  readonly timeLimit?: number;
}

/**
 * Starts a Bot Match's `GameServer` in a Web Worker off the render thread.
 * Resolves to null if `Worker` is unavailable or fails to start so the caller
 * can fall back to the synchronous in-memory driver.
 */
export function startLocalBotMatch(options: StartLocalBotMatchOptions): Promise<LocalBotMatchHandle | null> {
  if (typeof Worker === 'undefined') return Promise.resolve(null);
  return new Promise((done) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./bot-match-worker.ts', import.meta.url), { type: 'module', name: 'bot-match' });
    } catch {
      done(null);
      return;
    }
    let settled = false;
    let connection: Connection | null = null;
    const stop = () => worker.terminate();
    const setPaused = (paused: boolean) => {
      try {
        worker.postMessage({ t: 'pause', paused } satisfies ToBotMatchWorker);
      } catch {
        // Worker already terminated.
      }
    };
    const fail = () => {
      stop();
      if (!settled) {
        settled = true;
        done(null);
      } else if (connection) {
        connection.close('The bots stopped on this machine.');
      }
    };
    worker.addEventListener('message', (e: MessageEvent<FromBotMatchWorker | { readonly k: string }>) => {
      const m = e.data;
      if (!m || !('t' in m)) return;
      if (m.t === 'ready') {
        if (settled) return;
        settled = true;
        connection = connectPort(worker);
        done({ connection, setPaused, stop });
      } else if (m.t === 'failed') {
        fail();
      }
    });
    worker.addEventListener('error', fail);
    worker.postMessage({
      t: 'start',
      map: options.map,
      mode: options.mode,
      botsPerTeam: options.botsPerTeam,
      hvb: options.hvb,
      skill: options.skill,
      navGraph: options.navGraph,
      ...(options.timeLimit === undefined ? {} : { timeLimit: options.timeLimit }),
    } satisfies ToBotMatchWorker);
  });
}
