import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');

describe('the loading screen shows the real MICO360 logo (owner, 18 Nov)', () => {
  it('uses the system logo picture, not the drawn tick mark', () => {
    const splash = html.slice(html.indexOf('id="app-splash"'), html.indexOf('</div>', html.indexOf('id="app-splash"')));
    expect(splash).toMatch(/<img[^>]+src="\/src\/assets\/logo\.webp"/);
    expect(splash).not.toMatch(/<svg/);
  });
  it('is the very file the side menu uses, so it is downloaded once (25 Dec 2026)', () => {
    const menu = readFileSync(join(root, 'src', 'components', 'ui', 'BrandLogo.tsx'), 'utf8');
    for (const name of ['logo.webp', 'logo-w.webp']) {
      expect(html).toContain(`/src/assets/${name}`);
      expect(menu).toContain(`assets/${name}`);
      expect(existsSync(join(root, 'src', 'assets', name))).toBe(true);
    }
  });
  it('keeps the older addresses: pages opened before the update still ask for them', () => {
    for (const name of ['logo.png', 'logo-w.png']) expect(existsSync(join(root, 'public', 'brand', name))).toBe(true);
  });
});
