import { afterEach, describe, expect, it } from 'vitest';
import { DOOR_SAVED_KEY, ageDoorStatus, clearSavedDoorStatus, offlineWords, readSavedDoorStatus, saveDoorStatus, syncedWords, tokenTag } from './door-saved';
import { sampleDoorStatus } from './sample-status';

// Owner, 5 Dec 2026 (option A): a door screen that starts offline shows the last schedule it had, in its template,
// with "Offline · last synced <time>".
afterEach(() => localStorage.clear());

const NOW = new Date('2026-12-05T06:00:00Z'); // 10:00 AM in Muscat

describe('the door screen’s saved schedule', () => {
  it('keeps the last status with the time it was fetched, under a fingerprint of the token (never the token)', () => {
    const s = sampleDoorStatus('BUSY', NOW);
    saveDoorStatus('tok-abc', s, NOW.getTime());
    const raw = localStorage.getItem(DOOR_SAVED_KEY)!;
    expect(raw).not.toContain('tok-abc');
    expect(raw).toContain(tokenTag('tok-abc'));
    expect(readSavedDoorStatus('tok-abc')).toEqual({ status: s, savedAt: NOW.getTime() });
  });

  it('another screen’s copy is never shown, and is removed', () => {
    saveDoorStatus('tok-old', sampleDoorStatus('FREE', NOW), NOW.getTime());
    expect(readSavedDoorStatus('tok-new')).toBeNull();
    expect(localStorage.getItem(DOOR_SAVED_KEY)).toBeNull();
  });

  it('nothing, no token, or an unreadable copy: null (the unreadable one is removed)', () => {
    expect(readSavedDoorStatus('tok')).toBeNull();
    saveDoorStatus('tok', sampleDoorStatus('FREE', NOW), NOW.getTime());
    expect(readSavedDoorStatus(null)).toBeNull();
    localStorage.setItem(DOOR_SAVED_KEY, '{oops');
    expect(readSavedDoorStatus('tok')).toBeNull();
    expect(localStorage.getItem(DOOR_SAVED_KEY)).toBeNull();
    localStorage.setItem(DOOR_SAVED_KEY, JSON.stringify({ v: 1, tag: tokenTag('tok'), savedAt: 1, status: { room: {} } }));
    expect(readSavedDoorStatus('tok')).toBeNull();
  });

  it('clear removes it', () => {
    saveDoorStatus('tok', sampleDoorStatus('FREE', NOW), NOW.getTime());
    clearSavedDoorStatus();
    expect(readSavedDoorStatus('tok')).toBeNull();
  });

  it('different tokens, different fingerprints', () => {
    expect(tokenTag('a')).not.toBe(tokenTag('b'));
    expect(tokenTag('abc')).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('the last day moved on to now (offline)', () => {
  it('a meeting that has ended drops off: In use becomes Free, the next one stays', () => {
    const s = sampleDoorStatus('BUSY', NOW); // meeting until about 10:40, next at about 12:00
    const later = new Date(NOW.getTime() + 60 * 60_000);
    const aged = ageDoorStatus(s, later);
    expect(aged.state).toBe('FREE');
    expect(aged.current).toBeNull();
    expect(aged.next?.id).toBe('s2');
    expect(aged.today.map((b) => b.id)).toEqual(['s2', 's3']);
    expect(aged.bookNow).toEqual([]);
    expect(aged.extend).toEqual([]);
    expect(aged.checkInId).toBeNull();
  });

  it('nothing changed yet: the same buttons stay (shown off)', () => {
    const busy = sampleDoorStatus('BUSY', NOW);
    expect(ageDoorStatus(busy, NOW).extend).toEqual([15, 30]);
    const free = sampleDoorStatus('FREE', NOW);
    expect(ageDoorStatus(free, NOW).bookNow).toEqual([15, 30, 45, 60, 90, 120]);
  });

  it('a booking about to start: Starting soon; when its time comes: In use', () => {
    const s = sampleDoorStatus('FREE', NOW);
    const start = Date.parse(s.next!.startAt);
    expect(ageDoorStatus(s, new Date(start - 10 * 60_000)).state).toBe('SOON');
    const on = ageDoorStatus(s, new Date(start + 60_000));
    expect(on.state).toBe('BUSY');
    expect(on.current?.id).toBe('s2');
  });

  it('a cancelled booking never makes the room busy', () => {
    const s = sampleDoorStatus('FREE', NOW);
    s.today = s.today.map((b) => ({ ...b, status: 'CANCELLED' }));
    expect(ageDoorStatus(s, new Date(Date.parse(s.today[0]!.startAt) + 60_000)).state).toBe('FREE');
  });
});

describe('the offline words', () => {
  it('today: the time; another day: the day too; never fetched: Reconnecting…', () => {
    const at = Date.parse('2026-12-05T06:42:00Z');
    expect(syncedWords(at, NOW, 'Asia/Muscat')).toBe('10:42 AM');
    expect(offlineWords(at, NOW, 'Asia/Muscat')).toBe('Offline · last synced 10:42 AM');
    expect(offlineWords(at, new Date('2026-12-06T06:00:00Z'), 'Asia/Muscat')).toMatch(/^Offline · last synced Sat 5 Dec, 10:42 AM$/);
    expect(offlineWords(null, NOW, 'Asia/Muscat')).toBe('Reconnecting…');
  });
});
