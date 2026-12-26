import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hud, type HudState } from '../src/hud/hud';
import { FakeElement, installFakeDom } from './helpers/fake-dom';

function baseState(over: Partial<HudState> = {}): HudState {
  return {
    self: null,
    pixelsPerDegree: 12,
    fps: 60,
    ping: null,
    showFps: false,
    showPing: false,
    showOverlay: false,
    targetDistance: null,
    scores: [],
    pings: {},
    selfId: 'p1',
    showScoreboard: false,
    match: null,
    respawnIn: null,
    message: null,
    dt: 1 / 60,
    ...over,
  };
}

let dom: ReturnType<typeof installFakeDom>;
let root: FakeElement;
let hud: Hud;

beforeEach(() => {
  dom = installFakeDom();
  root = dom.root;
  // Stub globals that Hud.damageNumber reads.
  (globalThis as Record<string, unknown>)['innerWidth'] = 1920;
  (globalThis as Record<string, unknown>)['innerHeight'] = 1080;
  hud = new Hud(root as unknown as HTMLElement);
});

afterEach(() => {
  dom.restore();
});

describe('HUD Backlit polish', () => {
  it('places the death / respawning message on a Backlit cut-corner plate and clears it when alive', () => {
    const center = root.one('ds-center');
    expect(center.classList.contains('ds-plate')).toBe(true);

    hud.update(
      baseState({
        self: { alive: false, health: 0, yaw: 0, weapon: { id: 'm4a1', ammo: 0, ads: 0, spread: 2, action: 'idle' } } as unknown as HudState['self'],
        respawnIn: 2.3,
      }),
    );
    expect(center.textContent).toContain('You died');
    expect(center.textContent).toContain('Respawning in 3');

    hud.update(
      baseState({
        self: { alive: true, health: 100, yaw: 0, grenades: 1, tacticals: 1, loadout: { tactical: 'smoke' }, weapon: { id: 'm4a1', slot: 'primary', ammo: 30, ads: 0, spread: 2, action: 'idle' } } as unknown as HudState['self'],
        respawnIn: null,
      }),
    );
    expect(center.textContent).toBe('');
  });

  it('puts Practice Range damage totals on a Backlit plate for contrast against bright walls', () => {
    hud.damageNumber('dummy-25', 960, 540, 28, false, false, '25 m');
    const num = root.one('ds-dmgnum');
    expect(num.classList.contains('ds-plate')).toBe(true);
    expect(num.innerHTML).toContain('<b>28</b>');
    expect(num.innerHTML).toContain('25 m');

    // A second hit stacks into the same plate and shows the running hit count.
    hud.damageNumber('dummy-25', 960, 540, 28, true, false, '25 m');
    expect(num.classList.contains('ds-plate')).toBe(true);
    expect(num.classList.contains('head')).toBe(true);
    expect(num.innerHTML).toContain('<b>56</b>');
    expect(num.innerHTML).toContain('2 hits · 25 m');
  });

  it('installs the 90 ms kill hit-marker turn, double-X kill ticks, headshot gold accent, and plate rules in the HUD stylesheet', () => {
    const style = document.getElementById('ds-hud-css')?.textContent ?? '';
    expect(style).toContain('animation: ds-hit-kill 90ms step-end both');
    expect(style).toContain('.ds-hit.kill i::after');
    expect(style).toContain('animation: ds-hit-double 90ms step-end both');
    expect(style).toContain('.ds-hit.head i');
    expect(style).toContain('background: var(--ds-gold)');
    expect(style).toContain('.ds-hit.kill.head i { animation: ds-hit-head-kill 90ms step-end both; }');
    expect(style).toContain('.ds-center:empty { display: none; }');
    expect(style).toContain('.ds-dmgnum { --ds-ch: 8px;');
  });

  it('applies distinct hitmarker classes for body hits, headshots, kills, and headshot kills', () => {
    const hit = root.one('ds-hit');
    hud.hitMarker('hit');
    expect(hit.className).toBe('ds-hit');
    hud.hitMarker('headshot');
    expect(hit.classList.contains('head')).toBe(true);
    expect(hit.classList.contains('kill')).toBe(false);
    hud.hitMarker('kill');
    expect(hit.classList.contains('kill')).toBe(true);
    expect(hit.classList.contains('head')).toBe(false);
    hud.hitMarker('headshotKill');
    expect(hit.classList.contains('kill')).toBe(true);
    expect(hit.classList.contains('head')).toBe(true);
  });

  it('hides the grenade counter on the ammo plate when the loadout carries no grenade slot (Gun Game)', () => {
    let frag: FakeElement | null = null;
    const orig = FakeElement.prototype.querySelector;
    const spy = vi.spyOn(FakeElement.prototype, 'querySelector').mockImplementation(function (this: FakeElement, selector: string) {
      const el = orig.call(this, selector);
      if (selector === '.nade.frag') frag = el;
      return el;
    });
    const localHud = new Hud(new FakeElement('div') as unknown as HTMLElement);
    spy.mockRestore();
    expect(frag).not.toBeNull();

    // Gun Game: loadout.grenade is null and grenades is 0 -> hidden instead of showing a dimmed 0.
    localHud.update(
      baseState({
        self: { alive: true, health: 100, yaw: 0, grenades: 0, tacticals: 0, loadout: { primary: 'm4a1', secondary: 'm4a1', grenade: null, tactical: null, perk: null }, weapon: { id: 'm4a1', slot: 0, ammo: 30, ads: 0, spread: 2, action: 'ready' } } as unknown as HudState['self'],
      }),
    );
    expect(frag!.style['display']).toBe('none');

    // Standard mode with spent frag: loadout.grenade is 'frag' and grenades is 0 -> stays visible and dimmed.
    localHud.update(
      baseState({
        self: { alive: true, health: 100, yaw: 0, grenades: 0, tacticals: 0, loadout: { primary: 'm4a1', secondary: 'pistol', grenade: 'frag', tactical: null, perk: null }, weapon: { id: 'm4a1', slot: 0, ammo: 30, ads: 0, spread: 2, action: 'ready' } } as unknown as HudState['self'],
      }),
    );
    expect(frag!.style['display']).toBe('');
    expect(frag!.classList.contains('none')).toBe(true);

    // Standard mode with a frag available -> visible and un-dimmed.
    localHud.update(
      baseState({
        self: { alive: true, health: 100, yaw: 0, grenades: 1, tacticals: 0, loadout: { primary: 'm4a1', secondary: 'pistol', grenade: 'frag', tactical: null, perk: null }, weapon: { id: 'm4a1', slot: 0, ammo: 30, ads: 0, spread: 2, action: 'ready' } } as unknown as HudState['self'],
      }),
    );
    expect(frag!.style['display']).toBe('');
    expect(frag!.classList.contains('none')).toBe(false);
  });
});
