import { describe, expect, it } from 'vitest';
import { GUN_GAME_KILLS_PER_GUN, type LobbyState } from '@duty-shooter/fps-core';
import { royaleLocal, royaleOpens, royaleServer, royaleSession, royaleSquads, royaleSteps, type RoyaleSessionState } from '../src/ui/royale-lobby';
import { royaleGoHtml } from '../src/ui/royale-screen';
import { ONLINE_MODE_CHOICES } from '../src/ui/menu';

const lobby = (over: Partial<LobbyState>): LobbyState => ({
  host: 'p1',
  players: ['p1'],
  capacity: 8,
  mode: 'battle-royale',
  bots: 0,
  custom: false,
  maxBots: 6,
  hvb: false,
  maps: ['zero-island'],
  map: 'zero-island',
  squadSize: 3,
  squads: { p1: 1 },
  ...over,
});
const names = { p1: 'Aleix', p2: 'Marta', p3: 'Joan', p4: 'Pau' };

describe('the Battle Royale screen’s Squads', () => {
  it('fills the seats of your Squad left empty with bots', () => {
    const s = royaleSquads(lobby({}), 'p1', names);
    expect(s.mine?.slots).toEqual([
      { id: 'p1', name: 'Aleix', role: 'You · host', you: true },
      { id: null, name: 'Bot fills this seat', role: '', you: false },
      { id: null, name: 'Bot fills this seat', role: '', you: false },
    ]);
    expect(s.others).toEqual([]);
    expect(s.people).toBe(1);
    expect(s.bots).toBe(59);
  });

  it('shows friends in your Squad and the other Squads with room to join', () => {
    const s = royaleSquads(lobby({ players: ['p1', 'p2', 'p3', 'p4'], squadSize: 2, squads: { p1: 1, p2: 2, p3: 1, p4: 2 } }), 'p2', names);
    expect(s.mine).toMatchObject({ squad: 2, open: false });
    expect(s.mine?.slots.map((x) => [x.name, x.role])).toEqual([
      ['Marta', 'You'],
      ['Pau', 'Friend'],
    ]);
    expect(s.others).toEqual([{ squad: 1, open: false, slots: [{ id: 'p1', name: 'Aleix', role: 'Host', you: false }, { id: 'p3', name: 'Joan', role: 'Friend', you: false }] }]);
    expect(s.bots).toBe(56);
  });

  it('keeps a friend whose connection dropped in their seat, coming back', () => {
    const s = royaleSquads(lobby({ players: ['p1'], squadSize: 2, squads: { p1: 1, p2: 1 }, held: { p2: 'Marta' } }), 'p1', names);
    expect(s.mine?.slots).toEqual([
      { id: 'p1', name: 'Aleix', role: 'You · host', you: true },
      { id: 'p2', name: 'Marta', role: 'Coming back', you: false, held: true },
    ]);
    expect(s.mine?.open).toBe(false);
    expect(s.free).toBe(2);
    expect(s.bots).toBe(58);
  });

  it('offers a new Squad only to someone who has company in theirs', () => {
    expect(royaleSquads(lobby({ players: ['p1', 'p2'], squads: { p1: 1, p2: 1 } }), 'p2', names).newSquad).toBe(2);
    expect(royaleSquads(lobby({ players: ['p1', 'p2'], squads: { p1: 1, p2: 3 } }), 'p2', names).newSquad).toBeNull();
    // A free number, not the next one up.
    expect(royaleSquads(lobby({ players: ['p1', 'p2', 'p3'], squads: { p1: 2, p2: 2, p3: 3 } }), 'p1', names).newSquad).toBe(1);
  });

  it('plays Solos with no Squads to join', () => {
    const s = royaleSquads(lobby({ players: ['p1', 'p2'], squadSize: 1, squads: { p1: 1, p2: 2 } }), 'p1', names);
    expect(s.mine?.slots).toHaveLength(1);
    expect(s.others).toEqual([{ squad: 2, open: false, slots: [{ id: 'p2', name: 'Marta', role: 'Friend', you: false }] }]);
    expect(s.newSquad).toBeNull();
  });

  it('marks a Squad with an empty seat as open', () => {
    const s = royaleSquads(lobby({ players: ['p1', 'p2'], squads: { p1: 1, p2: 2 } }), 'p1', names);
    expect(s.others[0]).toMatchObject({ squad: 2, open: true });
  });
});

describe('the Battle Royale screen’s server line', () => {
  const status = { map: 'survival-town', mode: 'tdm', players: 0, capacity: 8, phase: 'lobby', lobby: true, lobbyMode: 'tdm', royale: true };

  it('says when nothing answers', () => {
    expect(royaleServer(null)).toMatchObject({ tone: 'down', join: false });
  });

  it('opens a lobby on an empty server, as its host', () => {
    expect(royaleServer(status)).toMatchObject({ tone: 'up', join: true });
  });

  it('joins a Battle Royale lobby with people in it', () => {
    const lobby = royaleServer({ ...status, players: 2, lobbyMode: 'battle-royale' });
    expect(lobby).toMatchObject({ tone: 'up', join: true });
    expect(lobby.line).toContain('2');
    expect(lobby.line).not.toBe(royaleServer(status).line);
  });

  it('can’t open one while the server plays a team mode with people', () => {
    const playing = royaleServer({ ...status, players: 3, phase: 'playing' });
    expect(playing).toMatchObject({ tone: 'busy', join: false });
    expect(playing.line).toContain('3');
    expect(playing.line).toMatch(/Team deathmatch/i);
    const waiting = royaleServer({ ...status, players: 1 });
    expect(waiting).toMatchObject({ tone: 'busy', join: false });
    expect(waiting.line).toContain('1');
    expect(waiting.line).toMatch(/Team deathmatch/i);
    expect(waiting.line).not.toBe(playing.line);
  });

  it('joins a Battle Royale under way to wait for the next', () => {
    const underWay = royaleServer({ ...status, players: 2, phase: 'playing', mode: 'battle-royale', lobbyMode: 'battle-royale' });
    expect(underWay).toMatchObject({ tone: 'busy', join: true });
    expect(underWay.line).toContain('2');
  });

  it('says so when the server has no island', () => {
    const none = royaleServer({ ...status, royale: false });
    expect(none).toMatchObject({ tone: 'down', join: false });
    expect(none.line).toBeTruthy();
  });

  it('knows when joining opens a fresh lobby, whose size the joiner picks', () => {
    expect(royaleOpens(null)).toBe(true);
    expect(royaleOpens(status)).toBe(true);
    expect(royaleOpens({ ...status, players: 1, lobbyMode: 'battle-royale' })).toBe(false);
    // Seats held for people who dropped keep a match under way.
    expect(royaleOpens({ ...status, players: 0, away: 2, phase: 'playing', mode: 'battle-royale', lobbyMode: 'battle-royale' })).toBe(false);
  });

  it('says so when the server is full', () => {
    expect(royaleServer({ ...status, players: 8, lobbyMode: 'battle-royale' })).toMatchObject({ tone: 'busy', join: false });
  });
});

describe('the Battle Royale screen on Local bots (ticket 15)', () => {
  it('always opens a lobby of your own, its size yours to pick, with every other seat a bot', () => {
    expect(royaleLocal()).toEqual({ tone: 'up', join: true, line: '' });
  });

  it('names its own steps: the bots start before the island is built', () => {
    expect(royaleSteps('local')).toEqual(['Starting the bots', 'Building Zero Island', 'Joining the lobby']);
    expect(royaleSteps('server')).toEqual(['Reaching the server', 'Building Zero Island', 'Joining the lobby']);
  });
});

describe('the Battle Royale screen once joined', () => {
  const session = (over: Partial<RoyaleSessionState>): RoyaleSessionState => ({ host: true, hostName: 'Aleix', phase: 'lobby', loading: null, seated: false, out: false, reconnecting: false, ...over });

  it('lets the host start, and has everyone else wait for them', () => {
    const host = royaleSession(session({}));
    expect(host).toMatchObject({ tone: 'up', go: { act: 'start' }, picks: true });
    const guest = royaleSession(session({ host: false }));
    expect(guest).toMatchObject({ tone: 'up', go: { act: null }, picks: false });
    // A guest's button says who they wait for; no line under the title says it again (review 2026-11-14b).
    expect(guest.go.label).toBe('Waiting for Aleix');
    expect(guest.line).toBe('');
    expect(host.line).toBe('');
    expect(royaleSession(session({ host: false, hostName: null })).go.label).toBe('Waiting for host');
  });

  it('says the connection is coming back, and holds Start and the picks, while it reconnects (ticket 38)', () => {
    const host = royaleSession(session({ reconnecting: true }));
    expect(host.tone).toBe('busy');
    expect(host.line).toBeTruthy();
    expect(host.line).not.toBe(royaleSession(session({})).line);
    expect(host.go).toEqual({ label: 'Reconnecting…', act: null });
    expect(host.picks).toBe(false);
    expect(royaleSession(session({ reconnecting: true, phase: 'playing', seated: true })).go.act).toBeNull();
  });

  it('offers the match under way once the island is built', () => {
    expect(royaleSession(session({ phase: 'playing', seated: true }))).toMatchObject({ tone: 'busy', go: { label: 'Join the match', act: 'enter' }, picks: false });
    const building = royaleSession(session({ phase: 'playing', loading: 'Zero Island' }));
    expect(building.go.act).toBeNull();
    expect(building.go.label).not.toBe(royaleSession(session({ phase: 'playing', seated: true })).go.label);
    expect(royaleSession(session({ phase: 'playing' })).go.label).toBe('Watch the match');
  });

  it('tells a seat already out of the match, back on the page, that it can only watch (ticket 48)', () => {
    const back = royaleSession(session({ phase: 'playing', seated: true, out: true }));
    expect(back.line).toBeTruthy();
    expect(back.line).not.toBe(royaleSession(session({ phase: 'playing', seated: true })).line);
    expect(back.go).toEqual({ label: 'Watch the match', act: 'enter' });
    expect(back.line).not.toContain('Join');
  });
});

describe('the Battle Royale offline fallback CTA and Gun Game mode copy', () => {
  it('offers a primary Play Local Bots CTA alongside Check again when the server is unreachable', () => {
    const html = royaleGoHtml({ joined: null, joining: false, local: false, checking: false, canJoin: false });
    expect(html).toContain('data-act="refresh"');
    expect(html).toContain('Check again');
    expect(html).toContain('class="ds-btn primary big" data-act="source" data-value="local" data-key="go">Play Local Bots</button>');
  });

  it('describes Gun Game in the Play Online picker with the actual kills-per-gun count', () => {
    const gunGame = ONLINE_MODE_CHOICES.find(([mode]) => mode === 'gungame');
    expect(gunGame).toBeDefined();
    expect(gunGame![1]).toContain(String(GUN_GAME_KILLS_PER_GUN));
    expect(gunGame![1]).not.toContain('Every kill a new gun');
  });
});
