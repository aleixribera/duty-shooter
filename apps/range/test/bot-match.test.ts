import { describe, expect, it } from 'vitest';
import { connectPort, usercmd, type PortLike } from '@duty-shooter/fps-core';
import { BotMatchDriver } from '@duty-shooter/fps-client/session';
import { serveLocalBotMatch, type FromBotMatchWorker, type ToBotMatchWorker } from '../src/bot-match-server';
import { BotSetup, botPreviewMap } from '../src/bot-setup';
import { buildMapById, mapSolids } from '../src/map/maps';

describe('Bot Match', () => {
  it('plays on Switchyard, humans vs bots: you on Blue against four bots', () => {
    const map = buildMapById('switchyard');
    const driver = new BotMatchDriver({ map: map.id, solids: mapSolids(map), spawns: map.spawns, zones: map.zones, sites: map.sites, nav: map.nav!, mode: 'outposts', botsPerTeam: 3, hvb: true, name: 'You' });
    try {
      for (let i = 0; i < 120; i++) driver.tick(usercmd());
      expect(driver.match).toMatchObject({ map: 'switchyard', mode: 'outposts', phase: 'playing' });
      expect(driver.scores.filter((s) => s.bot).map((s) => s.team)).toEqual([2, 2, 2, 2]);
      expect(driver.scores.filter((s) => !s.bot).map((s) => s.team)).toEqual([1]);
    } finally {
      driver.dispose();
    }
  });

  it("plays its bots at the setup's skill: Hard bots react faster and aim tighter than the same bots at Normal", () => {
    const map = buildMapById('survival-town');
    const play = (skill: 'normal' | 'hard') => {
      const driver = new BotMatchDriver({ map: map.id, solids: mapSolids(map), spawns: map.spawns, nav: map.nav!, mode: 'tdm', botsPerTeam: 2, skill, name: 'You' });
      try {
        for (let i = 0; i < 30; i++) driver.tick(usercmd());
        return driver.botProfiles;
      } finally {
        driver.dispose();
      }
    };
    const normal = play('normal');
    const hard = play('hard');
    expect(normal.size).toBe(3);
    expect([...hard.keys()].sort()).toEqual([...normal.keys()].sort());
    for (const [name, p] of hard) {
      expect(p.reaction).toBeLessThan(normal.get(name)!.reaction);
      expect(p.aimError).toBeLessThan(normal.get(name)!.aimError);
    }
  });

  it('switches the setup background preview whenever the picked map differs from the map on show', () => {
    const setup = new BotSetup();
    expect(setup.mapId).toBe('survival-town');
    expect(botPreviewMap(true, setup.mapId, 'survival-town', false)).toBeNull();

    setup.pick({ map: 'switchyard' });
    expect(setup.mapId).toBe('switchyard');
    expect(botPreviewMap(true, setup.mapId, 'survival-town', false)).toBe('switchyard');
    // Closed setup or a live match in progress never switches the backdrop out from under the player.
    expect(botPreviewMap(false, setup.mapId, 'survival-town', false)).toBeNull();
    expect(botPreviewMap(true, setup.mapId, 'survival-town', true)).toBeNull();

    setup.pick({ map: 'station-nine' });
    expect(botPreviewMap(true, setup.mapId, 'switchyard', false)).toBe('station-nine');
  });

  it('runs a Bot Match over a worker port and starts playing without main-thread GameServer ticks', async () => {
    const channel = new MessageChannel();
    const stopServer = serveLocalBotMatch(channel.port1 as unknown as PortLike);
    const clientPort = channel.port2;
    const ready = new Promise<void>((done, fail) => {
      const onMsg = (e: MessageEvent<FromBotMatchWorker | { readonly k: string }>) => {
        const m = e.data;
        if (!m || !('t' in m)) return;
        clientPort.removeEventListener('message', onMsg);
        if (m.t === 'ready') done();
        else fail(new Error(m.reason));
      };
      clientPort.addEventListener('message', onMsg);
      clientPort.start();
    });
    clientPort.postMessage({ t: 'start', map: 'survival-town', mode: 'gungame', botsPerTeam: 2, hvb: false, skill: 'normal', navGraph: null } satisfies ToBotMatchWorker);
    await ready;

    const map = buildMapById('survival-town');
    const driver = new BotMatchDriver({
      map: map.id,
      solids: mapSolids(map),
      spawns: map.spawns,
      nav: map.nav!,
      mode: 'gungame',
      botsPerTeam: 2,
      name: 'You',
      worker: {
        connection: connectPort(clientPort as unknown as PortLike),
        setPaused: (paused) => clientPort.postMessage({ t: 'pause', paused } satisfies ToBotMatchWorker),
        stop: () => {
          stopServer();
          channel.port1.close();
          channel.port2.close();
        },
      },
    });
    try {
      for (let i = 0; i < 60 && driver.match?.phase !== 'playing'; i++) {
        driver.tick(usercmd());
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(driver.match).toMatchObject({ map: 'survival-town', mode: 'gungame', phase: 'playing' });
      expect(driver.scores.length).toBeGreaterThan(1);
    } finally {
      driver.dispose();
    }
  });
});
