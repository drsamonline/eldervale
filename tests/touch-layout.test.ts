// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The on-screen button layout, checked as geometry instead of by eye.
 *
 * `game/index.html` ships two placements for the nine touch buttons: the base
 * sheet (mouse pointers) and the `pointer: coarse` block (phones and tablets).
 * This file parses both out of the HTML and asserts what a thumb needs:
 * no two buttons overlap, nothing hangs off the screen, every coarse-pointer
 * target is at least 44 px (WCAG 2.5.8's comfortable size), and the right-hand
 * cluster stays out of the left half where the virtual stick listens.
 *
 * Landscape only, on purpose: the cluster is 268 px wide and the stick zone is
 * 45 % of the width, so any viewport at least 488 px wide keeps them apart.
 * Portrait phones are narrower than that and rely on the buttons sitting above
 * the stick zone in DOM order.
 */

const html = readFileSync('game/index.html', 'utf8');

const BUTTON_IDS = [
  'attack',
  'heavy',
  'jump',
  'interact',
  'block',
  'dodge',
  'lock',
  'inv',
  'pause',
] as const;

type Side = 'right' | 'left' | 'bottom' | 'top';

interface Rect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A placement as written: which edges it hangs from, and how far off them. */
interface Anchor {
  id: string;
  hSide: Side;
  hOffset: number;
  vSide: Side;
  vOffset: number;
  w: number;
  h: number;
}

function toRect(anchor: Anchor, vw: number, vh: number): Rect {
  const x = anchor.hSide === 'right' ? vw - anchor.hOffset - anchor.w : anchor.hOffset;
  const y = anchor.vSide === 'bottom' ? vh - anchor.vOffset - anchor.h : anchor.vOffset;
  return { id: anchor.id, x, y, w: anchor.w, h: anchor.h };
}

function overlaps(a: Rect, b: Rect): boolean {
  const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return x > 0 && y > 0;
}

function pairwiseCollisions(rects: Rect[]): string[] {
  const hits: string[] = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (overlaps(rects[i], rects[j])) hits.push(`${rects[i].id} × ${rects[j].id}`);
    }
  }
  return hits;
}

// ---------------------------------------------------------------- parsing

/** `#btn-attack { right: 34px; bottom: 96px; width: 78px; height: 78px; }` */
const BASE_RULE = /#btn-([\w-]+) \{ (right|left): (\d+)px; (bottom|top): (\d+)px; width: (\d+)px; height: (\d+)px;/g;
/** `#touch #btn-attack { right: calc(18px + env(safe-area-inset-right)); … }` */
const COARSE_RULE =
  /#touch #btn-([\w-]+) \{ (right|left): calc\((\d+)px \+ env\(safe-area-inset-(?:right|left)\)\); (bottom|top): calc\((\d+)px \+ env\(safe-area-inset-(?:bottom|top)\)\);/g;

function parseRules(re: RegExp, widthOf: (id: string) => number, heightOf: (id: string) => number): Anchor[] {
  const out: Anchor[] = [];
  for (const m of html.matchAll(re)) {
    const [, id, hSide, hOffset, vSide, vOffset] = m;
    out.push({
      id,
      hSide: hSide as Side,
      hOffset: Number(hOffset),
      vSide: vSide as Side,
      vOffset: Number(vOffset),
      w: widthOf(id),
      h: heightOf(id),
    });
  }
  return out;
}

function numbers(pattern: RegExp, fallback = 0): number {
  const m = html.match(pattern);
  return m ? Number(m[1]) : fallback;
}

/** Base sheet: sizes are per-button width/height in the rule itself. */
const baseAnchors: Anchor[] = (() => {
  const out: Anchor[] = [];
  for (const m of html.matchAll(BASE_RULE)) {
    const [, id, hSide, hOffset, vSide, vOffset, w, h] = m;
    out.push({
      id,
      hSide: hSide as Side,
      hOffset: Number(hOffset),
      vSide: vSide as Side,
      vOffset: Number(vOffset),
      w: Number(w),
      h: Number(h),
    });
  }
  return out;
})();

/** Coarse block: every button shares `.touch-btn`'s 78 px, pause shrinks itself. */
const COARSE_W = numbers(/#touch \.touch-btn \{ min-width: (\d+)px; min-height: \d+px;/);
const COARSE_H = numbers(/#touch \.touch-btn \{ min-width: \d+px; min-height: (\d+)px;/);
const coarseAnchors = parseRules(COARSE_RULE, (id) => (id === 'pause' ? numbers(/#touch #btn-pause \{[^}]*min-width: (\d+)px;/, COARSE_W) : COARSE_W), (id) => (id === 'pause' ? numbers(/#touch #btn-pause \{[^}]*min-width: \d+px; min-height: (\d+)px;/, COARSE_H) : COARSE_H));

/** Phone-sized viewports, landscape — see the header note on portrait. */
const VIEWPORTS: Array<[number, number]> = [
  [926, 428],
  [844, 390],
  [667, 375],
  [568, 320],
];

describe('touch button markup', () => {
  it.each([...BUTTON_IDS])('renders %s as a labelled button', (id) => {
    const re = new RegExp(`<button type="button" class="touch-btn" id="btn-${id}" aria-label="[^"]+">`);
    expect(re.test(html), `btn-${id} must be a <button> with an aria-label`).toBe(true);
  });
});

describe('touch button geometry', () => {
  it('places all nine buttons in both the base and the coarse-pointer sheet', () => {
    expect(baseAnchors.map((a) => a.id).sort()).toEqual([...BUTTON_IDS].sort());
    expect(coarseAnchors.map((a) => a.id).sort()).toEqual([...BUTTON_IDS].sort());
  });

  it('never overlaps two buttons in the base layout', () => {
    for (const [vw, vh] of [[1280, 800], [667, 375]] as Array<[number, number]>) {
      const hits = pairwiseCollisions(baseAnchors.map((a) => toRect(a, vw, vh)));
      expect(hits, `overlap at ${vw}×${vh}`).toEqual([]);
    }
  });

  it('never overlaps two buttons on a coarse pointer', () => {
    for (const [vw, vh] of VIEWPORTS) {
      const hits = pairwiseCollisions(coarseAnchors.map((a) => toRect(a, vw, vh)));
      expect(hits, `overlap at ${vw}×${vh}`).toEqual([]);
    }
  });

  it('keeps every coarse-pointer target on the screen', () => {
    for (const [vw, vh] of VIEWPORTS) {
      for (const a of coarseAnchors) {
        const r = toRect(a, vw, vh);
        expect(r.x, `btn-${a.id} off-screen at ${vw}×${vh}`).toBeGreaterThanOrEqual(0);
        expect(r.y, `btn-${a.id} off-screen at ${vw}×${vh}`).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w, `btn-${a.id} off-screen at ${vw}×${vh}`).toBeLessThanOrEqual(vw);
        expect(r.y + r.h, `btn-${a.id} off-screen at ${vw}×${vh}`).toBeLessThanOrEqual(vh);
      }
    }
  });

  it('gives a coarse pointer targets of at least 44 px', () => {
    for (const a of coarseAnchors) {
      expect(a.w, `btn-${a.id} width`).toBeGreaterThanOrEqual(44);
      expect(a.h, `btn-${a.id} height`).toBeGreaterThanOrEqual(44);
    }
  });

  it('keeps the coarse-pointer cluster out of the virtual stick zone', () => {
    for (const [vw, vh] of VIEWPORTS) {
      // #stick-zone: left 0, bottom 0, 45% of the width, 55% of the height.
      const zone: Rect = { id: 'stick-zone', x: 0, y: vh * 0.45, w: vw * 0.45, h: vh * 0.55 };
      for (const a of coarseAnchors) {
        const r = toRect(a, vw, vh);
        expect(overlaps(r, zone), `btn-${a.id} sits on the stick zone at ${vw}×${vh}`).toBe(false);
      }
    }
  });
});
