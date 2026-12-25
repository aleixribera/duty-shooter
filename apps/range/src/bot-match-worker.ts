/** Bot Match worker: runs the local match's GameServer off the render thread. */
import type { PortLike } from '@duty-shooter/fps-core';
import { serveLocalBotMatch } from './bot-match-server';

serveLocalBotMatch(globalThis as unknown as PortLike);
