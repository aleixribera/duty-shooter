import { describe, expect, it } from 'vitest';
import { MENU_CSS } from '../src/ui/menu';

/** Every property the menu's rules set on exactly `selector` (as one of a rule's selectors). */
function props(selector: string): Set<string> {
  const set = new Set<string>();
  for (const [, selectors, body] of MENU_CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!selectors!.split(',').some((s) => s.trim() === selector)) continue;
    for (const d of body!.split(';')) {
      const p = d.split(':')[0]!.trim();
      if (p) set.add(p);
    }
  }
  return set;
}

// Ticket 56: ticket 12 removed the base rules for the pause menu's buttons,
// leaving the browser's light grey button under near-white text. Whatever the
// look, the rule has to replace each of the browser's own button styles.
describe("the pause menu's buttons", () => {
  it("set their own background, border and text colour, so none of the browser's button shows", () => {
    const set = props('.ds-pause .ds-item');
    for (const p of ['background', 'border', 'color']) expect(set, p).toContain(p);
  });

  // Backlit (ticket 114): an unlit one's plate edge lights at half; Resume is already lit.
  it('light up when hovered, focused or picked with the pad', () => {
    for (const state of [':hover', ':focus-visible', '[data-pad-focus]']) {
      expect(props(`.ds-pause .ds-item:not(.is-lit)${state}`), state).toContain('--ds-edge');
    }
  });
});

describe('Backlit loadout tiles and details card', () => {
  it('draw loadout and mode tiles as Backlit cut-corner plates', () => {
    const base = props('.ds-mode');
    for (const p of ['--ds-ch', '--ds-edge', '--ds-fill', 'background', 'border']) expect(base, p).toContain(p);
    const lit = props('.ds-mode.on');
    for (const p of ['--ds-edge', '--ds-edge-w', '--ds-fill']) expect(lit, p).toContain(p);
  });

  it('keep no hardcoded navy box background in MENU_CSS', () => {
    expect(MENU_CSS).not.toContain('rgb(18 22 29');
  });

  it('keeps the Loadout screen two-column beside its 3D stage on landscape phones', () => {
    expect(props('.ds-lo-cols')).toContain('grid-template-columns');
    expect(props('.ds-lo-cols .ds-stage')).toContain('height');
  });
});
