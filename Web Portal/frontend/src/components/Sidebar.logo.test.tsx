import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Owner, 10 Dec 2026: "Center the logo placement" — the logo sits in the middle of the menu's top box.
describe('Sidebar logo', () => {
  it('is centred in the box above the menu', () => {
    const src = readFileSync(resolve(__dirname, 'Sidebar.tsx'), 'utf8');
    const line = src.split('\n').find((l) => l.includes('data-sidebar-brand'));
    expect(line).toBeDefined();
    expect(line).toMatch(/\bjustify-center\b/);
  });
});
