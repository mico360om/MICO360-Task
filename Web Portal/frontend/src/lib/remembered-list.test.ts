import { describe, it, expect, beforeEach } from 'vitest';
import { readRemembered, writeRemembered, REMEMBERED_MAX_BYTES } from './remembered-list';
import { clearUserStorage } from './user-storage';

// 1.26.1 (owner, 2 Dec: "Remember and update"): My Tasks shows the person's last list at once, then the fresh one.
const isList = (x: unknown): x is { id: string }[] => Array.isArray(x);
beforeEach(() => localStorage.clear());

describe('remembered lists', () => {
  it('keeps a person’s list and gives it back to them only', () => {
    writeRemembered('u1', 'my-tasks', [{ id: 't1' }]);
    expect(readRemembered('u1', 'my-tasks', isList)).toEqual([{ id: 't1' }]);
    expect(readRemembered('u2', 'my-tasks', isList)).toBeUndefined();
    expect(readRemembered(null, 'my-tasks', isList)).toBeUndefined();
  });

  it('is cleared when they sign out', () => {
    writeRemembered('u1', 'my-tasks', [{ id: 't1' }]);
    clearUserStorage();
    expect(readRemembered('u1', 'my-tasks', isList)).toBeUndefined();
  });

  it('an old copy (over a week), a damaged one or one of another shape is not used', () => {
    const now = Date.parse('2026-12-02T10:00:00Z');
    writeRemembered('u1', 'my-tasks', [{ id: 't1' }], now - 8 * 86400_000);
    expect(readRemembered('u1', 'my-tasks', isList, now)).toBeUndefined();
    localStorage.setItem('mico360.u.u1.cache.my-tasks', '{oops');
    expect(readRemembered('u1', 'my-tasks', isList)).toBeUndefined();
    writeRemembered('u1', 'my-tasks', { not: 'a list' });
    expect(readRemembered('u1', 'my-tasks', isList)).toBeUndefined();
  });

  it('a list too big to keep is not kept (and the old copy is dropped)', () => {
    writeRemembered('u1', 'my-tasks', [{ id: 't1' }]);
    writeRemembered('u1', 'my-tasks', [{ id: 'x'.repeat(REMEMBERED_MAX_BYTES) }]);
    expect(readRemembered('u1', 'my-tasks', isList)).toBeUndefined();
  });
});
