import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Layout regression guard.
 *
 * The save-slot picker and the settings panel are opened *from* the main menu, so
 * a modal that stacks below `#menu` is invisible and unclickable — the symptom is
 * "I click New Game and nothing happens". These tests read the shipped stylesheet
 * and assert the stacking order instead of trusting it.
 */
const html = readFileSync(new URL('../game/index.html', import.meta.url), 'utf8');
// Comments sit between rules and would otherwise be glued to the next selector.
const css = html.replace(/\/\*[\s\S]*?\*\//g, '');

function zIndexFor(selector: string): number {
  // Find the rule whose selector list contains `selector`, then its z-index.
  const rulePattern = /([^{}]+)\{([^}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = rulePattern.exec(css)) !== null) {
    const selectors = match[1]!.split(',').map((s) => s.trim());
    if (!selectors.includes(selector)) continue;
    const z = /z-index:\s*(-?\d+)/.exec(match[2]!);
    if (z) return Number(z[1]);
  }
  throw new Error(`no z-index found for ${selector}`);
}

describe('overlay stacking', () => {
  it('keeps modals above the main menu', () => {
    const modal = zIndexFor('.modal');
    const menu = zIndexFor('#menu');
    expect(modal).toBeGreaterThan(menu);
  });

  it('keeps modals above the loading screen', () => {
    expect(zIndexFor('.modal')).toBeGreaterThan(zIndexFor('#loading'));
  });

  it('keeps the HUD below every modal', () => {
    expect(zIndexFor('#hud')).toBeLessThan(zIndexFor('.modal'));
  });

  it('gives the slot picker and settings panel real markup', () => {
    for (const id of ['slots', 'slots-list', 'slots-close', 'settings', 'crafting']) {
      expect(html).toContain(`id="${id}"`);
    }
  });
});
