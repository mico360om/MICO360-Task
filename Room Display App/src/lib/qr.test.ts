import { describe, expect, it } from 'vitest';
import { qrPath } from './qr';

describe('qrPath', () => {
  it('a confirm link becomes a square path with a quiet zone', () => {
    const q = qrPath('https://task.mico360.com/door/confirm/abcdefghijklmnopqrstuvwxyz012345')!;
    expect(q.side).toBeGreaterThanOrEqual(21 + 8);
    expect(q.d.startsWith('M')).toBe(true);
  });
  it('nothing for an empty value', () => {
    expect(qrPath('')).toBeNull();
  });
});
