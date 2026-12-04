import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Door design (4 Dec): the door's layout rules are one file with two copies — the website's and this app's. They
// must stay the same. Skipped when the website's code isn't next to the app (the app folder copied on its own).
const WEB = resolve(__dirname, '../../../Web Portal/frontend/src/components/rooms/door-layout.ts');
const APP = resolve(__dirname, 'door-layout.ts');
const text = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe.skipIf(!existsSync(WEB))('door-layout.ts: the same as the website’s', () => {
  it('is character for character the same', () => {
    expect(text(APP)).toBe(text(WEB));
  });
});
