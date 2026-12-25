// Bots on their own for three minutes. One file per map and mode, so the slow soaks run in parallel.
import { describe, expect, it } from 'vitest';
import { botMap, soak, chargeToEnd } from './support/bots';
import { BOUNDARY, buildSwitchyard } from '../src/map/switchyard';

const yard = botMap(buildSwitchyard(), BOUNDARY);

describe('Switchyard: bots on their own', () => {
  it.each([3, 6])('play three minutes of Charge, %i a side: rounds are played out', (perTeam) => {
    const r = soak(yard, 'charge', perTeam);
    expect(r.outside).toEqual([]);
    expect(r.longest, r.where).toBeLessThan(8);
    expect(r.rounds).toBeGreaterThanOrEqual(1);
  }, 240_000);

  it('play 3v3 and 6v6 Charge to the end: the charge gets planted, and rounds go both ways', () => {
    const matches = [3, 6].map((size) => ({ size, ...chargeToEnd(yard, size) }));
    const log = JSON.stringify(matches.map(({ size, ended, plants, rounds }) => ({ size, ended, plants, rounds })));
    for (const match of matches) expect(match.ended, log).toBe(true);
    expect(matches.reduce((n, m) => n + m.plants, 0), log).toBeGreaterThan(0);
    const rounds = matches.flatMap((m) => m.rounds);
    expect(rounds.some((r) => r.winner === r.attackers), log).toBe(true);
    expect(rounds.some((r) => r.winner !== r.attackers), log).toBe(true);
  }, 300_000);
});
