import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const plugin = require('../../plugins/with-rotation.js') as { applyRotation(m: unknown): { manifest: Record<string, any> }; ORIENTATION: string };

const manifest = () => ({
  manifest: { $: {}, application: [{ $: {}, activity: [{ $: { 'android:name': '.MainActivity', 'android:screenOrientation': 'landscape', 'android:configChanges': 'keyboard|orientation|uiMode' } }] }] },
});

// Owner, 5 Dec 2026: the door screen follows the tablet's rotation (portrait too), both ways up.
describe('with-rotation: follow the tablet', () => {
  it('MainActivity follows the sensor in all four directions, respecting Android’s rotation lock', () => {
    const a = plugin.applyRotation(manifest()).manifest.application[0].activity[0].$;
    expect(plugin.ORIENTATION).toBe('fullUser');
    expect(a['android:screenOrientation']).toBe('fullUser');
  });
  it('turning never restarts the screen (orientation and size changes are handled in place, once each)', () => {
    const a = plugin.applyRotation(plugin.applyRotation(manifest())).manifest.application[0].activity[0].$;
    const changes = String(a['android:configChanges']).split('|');
    for (const c of ['orientation', 'screenSize', 'screenLayout', 'smallestScreenSize', 'keyboard', 'uiMode']) expect(changes.filter((x) => x === c)).toHaveLength(1);
  });
  it('a manifest without MainActivity is an error', () => {
    expect(() => plugin.applyRotation({ manifest: { application: [{ $: {}, activity: [] }] } })).toThrow(/MainActivity/);
  });
});
