import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Phone app (owner, 15 Dec 2026: "it should give a real app feel"): the installed app's edges, its bounce and long
// presses on its own controls. Rules the browser applies, so they are checked in the files themselves.
const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');

/** The body of the `${head} { … }` block that contains `marker`. */
function blockWith(head: string, marker: string): string {
  let from = 0;
  for (;;) {
    const start = css.indexOf(`${head} {`, from);
    if (start < 0) return '';
    let depth = 0;
    for (let i = css.indexOf('{', start); i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) {
        const body = css.slice(start, i + 1);
        if (body.includes(marker)) return body;
        from = i;
        break;
      }
    }
  }
}

describe('the installed app on a phone', () => {
  it('the page reaches under the notch and home bar (viewport-fit=cover), and the sides keep out of them', () => {
    expect(html).toMatch(/name="viewport" content="[^"]*viewport-fit=cover/);
    // The on-screen keyboard still shrinks the page (the keyboard rules depend on it).
    expect(html).toMatch(/name="viewport" content="[^"]*interactive-widget=resizes-content/);
    expect(css).toMatch(/body\s*\{\s*padding-inline: env\(safe-area-inset-left\) env\(safe-area-inset-right\);/);
  });

  it('opened from the home screen: no bounce past the ends, and the top bar sits below the status bar', () => {
    const block = blockWith('@media (display-mode: standalone)', 'overscroll-behavior-y');
    expect(block).toContain('overscroll-behavior-y: none');
    expect(block).toMatch(/\[data-app-header\]\s*\{[^}]*padding-top: env\(safe-area-inset-top\)/);
    // Added to the bar's own height, not taken from it.
    expect(block).toMatch(/\[data-app-header\]\s*\{[^}]*box-sizing: content-box/);
  });

  it('a long press on the app’s own controls selects nothing and opens no link menu — never on content or a field', () => {
    const block = blockWith('@media (max-width: 47.9375em)', 'touch-callout');
    expect(block).toContain('-webkit-touch-callout: none');
    expect(block).toContain('user-select: none');
    for (const part of ['[data-bottom-tabs]', '[data-sheet-handle]', "[role='tab']"]) expect(block).toContain(part);
    // The top bar's buttons and links only: its search box stays a field you can type in and select.
    expect(block).toContain('[data-app-header] :is(a, button)');
    expect(block).not.toMatch(/input|textarea|\[data-app-header\],/);
  });
});
