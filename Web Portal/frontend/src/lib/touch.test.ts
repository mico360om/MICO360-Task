import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TOUCH_SQUARE, TOUCH_TALL } from './touch';

// Go-live (owner 3 Dec 2026): on a touch screen every button and link is at least 44px to hit; with a mouse
// the layout stays compact. Phone app (owner 15 Dec 2026): on a tablet the control is DRAWN 44px; on a phone it
// keeps its drawn size and an invisible 44 × 44px box centred on it takes the tap (index.css).
const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
/** The body of the first `${head} { … }` block in the base layer. */
function coarseBlock(head = '@media (pointer: coarse)'): string {
  const start = css.indexOf(`${head} {`);
  expect(start).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error('unclosed block');
}
/** The declarations of the rule whose selector list includes `selector`, inside the coarse block. */
function ruleFor(selector: string, head?: string): string {
  const block = coarseBlock(head);
  const at = block.indexOf(selector);
  expect(at, selector).toBeGreaterThan(-1);
  const open = block.indexOf('{', at);
  return block.slice(open, block.indexOf('}', open));
}

describe('touch screens: 44px buttons and links (go-live)', () => {
  const TABLET = '@media (pointer: coarse) and (min-width: 48em)';
  const PHONE = '@media (pointer: coarse) and (max-width: 47.9375em)';
  it('on a tablet, buttons, links, tabs, menu items and options are drawn at least 2.75rem (44px) each way', () => {
    for (const sel of ["button:not([role='switch'])", 'a[href]', "[role='button']", "[role='tab']", "[role='menuitem']", "[role='option']"]) {
      expect(ruleFor(sel, TABLET), sel).toMatch(/min-height: 2\.75rem/);
      expect(ruleFor(sel, TABLET), sel).toMatch(/min-width: 2\.75rem/);
    }
  });

  it('on a phone the same controls keep their drawn size but get a 44 × 44px target centred on them', () => {
    const block = coarseBlock(PHONE);
    expect(block).not.toMatch(/min-height: 2\.75rem/);
    for (const sel of ['button', 'a[href]', "[role='button']", "[role='tab']", "[role='menuitem']", "[role='option']", "[role='switch']", 'summary']) expect(block, sel).toContain(sel);
    const after = block.slice(block.indexOf('::after {'));
    expect(after).toMatch(/content: '';/);
    expect(after).toMatch(/position: absolute;/);
    expect(after).toMatch(/width: max\(100%, 2\.75rem\);/);
    expect(after).toMatch(/height: max\(100%, 2\.75rem\);/);
    expect(after).toMatch(/transform: translate\(-50%, -50%\);/);
    // A card's stretched title link (after:absolute after:inset-0) keeps its own ::after; a link in a sentence is left alone.
    expect(block).toContain(":not([class*='after:'])");
    expect(block).toContain(':not(p a)');
    // No specificity at all — the :not()s too (a :not() counts its argument) — so a component's own position
    // (absolute, fixed, sticky) wins: the chat list's ⋯ button stayed in its corner only with this.
    expect(block).toMatch(/:where\(button,/);
    expect(block).toContain(":where(:not([data-touch-dense]):not([class*='after:']):not(p a))");
    expect(block.replace(/:where\([^{]*?\)\)/g, '')).not.toMatch(/\]:not\(/);
  });

  it('text fields, list boxes and summaries stay 44px tall on every touch screen (typing needs the room)', () => {
    expect(ruleFor('textarea')).toMatch(/min-height: 2\.75rem/);
    expect(ruleFor('select')).toMatch(/min-height: 2\.75rem/);
  });

  it('the 16px field text on a phone is kept (no iPhone zoom on focus)', () => {
    expect(css).toMatch(/@media \(max-width: 47\.9375em\) \{\s*input:not[\s\S]*?font-size: max\(1rem, 16px\) !important;/);
  });

  it('a stand-alone text link (`tap`) is 44px tall too', () => {
    expect(ruleFor('.tap')).toMatch(/min-height: 2\.75rem/);
  });

  it('only with a coarse pointer: no 44px floor outside the touch-screen blocks', () => {
    const outside = css.replace(coarseBlock(), '').replace(coarseBlock(TABLET), '');
    expect(outside).not.toMatch(/button:not\(\[role='switch'\]\)[^{]*\{[^}]*min-height: 2\.75rem/);
  });

  it('the shared classes are the important 44px ones', () => {
    expect(TOUCH_TALL).toBe('touch-wide:!min-h-11');
    expect(TOUCH_SQUARE).toContain('touch-wide:!min-w-11');
  });

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
  it('no control forces itself under 44px on a touch screen (an important min-height or height below 11 / 44px)', () => {
    const small = /touch-wide:!(?:min-h|h)-(?:(\d+(?:\.5)?)|\[(\d+)px\])(?![\d.])/g;
    const offenders: string[] = [];
    for (const f of files(resolve(__dirname, '..'))) {
      for (const m of readFileSync(f, 'utf8').matchAll(small)) {
        const px = m[1] !== undefined ? Number(m[1]) * 4 : Number(m[2]);
        if (px < 44) offenders.push(`${f.split(/[\\/]src[\\/]/)[1]}: ${m[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the calendar’s lane chips opt out to the 32px floor (fixed-height lanes in a day cell); lists of them do not', () => {
    expect(ruleFor('[data-touch-dense] {')).toMatch(/min-height: 2rem/);
    const chips = readFileSync(resolve(__dirname, '../components/calendar/schedule-chips.tsx'), 'utf8');
    expect(chips).toContain("data-touch-dense={detailed ? undefined : ''}");
    expect(chips).toContain("data-touch-dense={tall ? undefined : ''}");
  });
});
