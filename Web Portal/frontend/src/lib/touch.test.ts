import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TOUCH_SQUARE, TOUCH_TALL } from './touch';

// Go-live (owner 3 Dec 2026): on a touch screen every button and link is at least 44px tall; with a mouse
// the layout stays compact. The floor lives in index.css (`@media (pointer: coarse)`); the QA sweep had
// found ~390 controls at 32–39px because that floor was 2rem.
const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
/** The body of the first `@media (pointer: coarse) { … }` block in the base layer. */
function coarseBlock(): string {
  const start = css.indexOf('@media (pointer: coarse) {');
  expect(start).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error('unclosed block');
}
/** The declarations of the rule whose selector list includes `selector`, inside the coarse block. */
function ruleFor(selector: string): string {
  const block = coarseBlock();
  const at = block.indexOf(selector);
  expect(at, selector).toBeGreaterThan(-1);
  const open = block.indexOf('{', at);
  return block.slice(open, block.indexOf('}', open));
}

describe('touch screens: 44px buttons and links (go-live)', () => {
  it('buttons, links, tabs, menu items, options, selects and summaries are at least 2.75rem (44px) tall', () => {
    for (const sel of ["button:not([role='switch'])", 'a[href]', "[role='button']", "[role='tab']", "[role='menuitem']", "[role='option']", 'select', 'summary']) {
      expect(ruleFor(sel), sel).toMatch(/min-height: 2\.75rem/);
    }
  });

  it('a stand-alone text link (`tap`) is 44px tall too', () => {
    expect(ruleFor('.tap')).toMatch(/min-height: 2\.75rem/);
  });

  it('only with a coarse pointer: no 44px floor outside the touch-screen block', () => {
    const outside = css.replace(coarseBlock(), '');
    expect(outside).not.toMatch(/button:not\(\[role='switch'\]\)[^{]*\{[^}]*min-height: 2\.75rem/);
  });

  it('the shared classes are the important 44px ones', () => {
    expect(TOUCH_TALL).toBe('[@media(pointer:coarse)]:!min-h-11');
    expect(TOUCH_SQUARE).toContain('[@media(pointer:coarse)]:!min-w-11');
  });

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
  it('no control forces itself under 44px on a touch screen (an important min-height or height below 11 / 44px)', () => {
    const small = /\[@media\(pointer:coarse\)\]:!(?:min-h|h)-(?:(\d+(?:\.5)?)|\[(\d+)px\])(?![\d.])/g;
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
