import { describe, it, expect } from 'vitest';
import { createMemoryAuditRepository } from '../audit/audit-repository';
import { createMeetingHistory, detailChanges } from './meeting-history';

// 1.26.0 (owner, 2 Dec 2026): every change to a meeting is kept — shown as the meeting's History and
// in the admin Audit log (module 'meetings', the meeting's id).
describe('meeting history', () => {
  function setup() {
    let t = new Date('2026-12-02T10:00:00Z');
    const audit = createMemoryAuditRepository(() => t);
    const history = createMeetingHistory({ audit, now: () => t });
    return { audit, history, advance: (ms: number) => { t = new Date(t.getTime() + ms); } };
  }

  it('records an entry in the audit log and lists the meeting’s entries newest first', async () => {
    const { audit, history, advance } = setup();
    await history.record({ meetingId: 'm1', actorId: 'u1', action: 'meeting.updated', oldValue: { title: 'A' }, newValue: { title: 'B' } });
    advance(1000);
    await history.record({ meetingId: 'm1', actorId: 'u2', action: 'agenda.added', newValue: { title: 'Safety' } });
    await history.record({ meetingId: 'm2', actorId: 'u2', action: 'agenda.added', newValue: { title: 'Other' } });
    expect(audit.rows[0]).toMatchObject({ module: 'meetings', entityId: 'm1', userId: 'u1', action: 'meeting.updated' });
    const page = await history.list('m1');
    expect(page.entries.map((e) => e.action)).toEqual(['agenda.added', 'meeting.updated']);
    expect(page.entries[1]).toMatchObject({ actorId: 'u1', oldValue: { title: 'A' }, newValue: { title: 'B' } });
    expect(page.next).toBeNull();
  });

  it('pages with a cursor', async () => {
    const { history, advance } = setup();
    for (let i = 0; i < 5; i++) {
      await history.record({ meetingId: 'm1', actorId: 'u1', action: 'agenda.added', newValue: { title: `T${i}` } });
      advance(1000);
    }
    const first = await history.list('m1', { limit: 3 });
    expect(first.entries.map((e) => (e.newValue as { title: string }).title)).toEqual(['T4', 'T3', 'T2']);
    expect(first.next).not.toBeNull();
    const second = await history.list('m1', { limit: 3, before: first.next! });
    expect(second.entries.map((e) => (e.newValue as { title: string }).title)).toEqual(['T1', 'T0']);
    expect(second.next).toBeNull();
  });

  it('review: entries made in the same millisecond are never skipped between pages', async () => {
    const { history } = setup(); // the clock doesn't move: all five share one time
    for (let i = 0; i < 5; i++) await history.record({ meetingId: 'm1', actorId: 'u1', action: 'agenda.added', newValue: { title: `T${i}` } });
    const seen: string[] = [];
    let before: string | undefined;
    for (let n = 0; n < 5; n++) {
      const page = await history.list('m1', { limit: 2, before });
      seen.push(...page.entries.map((e) => (e.newValue as { title: string }).title));
      if (!page.next) break;
      before = page.next;
    }
    expect(seen.sort()).toEqual(['T0', 'T1', 'T2', 'T3', 'T4']);
  });

  it('coalesces repeated saves: one Final MOM entry per person per 10 minutes', async () => {
    const { audit, history, advance } = setup();
    await history.record({ meetingId: 'm1', actorId: 'u1', action: 'minutes.saved' }, { coalesceMs: 600_000 });
    advance(60_000);
    await history.record({ meetingId: 'm1', actorId: 'u1', action: 'minutes.saved' }, { coalesceMs: 600_000 });
    await history.record({ meetingId: 'm1', actorId: 'u2', action: 'minutes.saved' }, { coalesceMs: 600_000 });
    advance(600_000);
    await history.record({ meetingId: 'm1', actorId: 'u1', action: 'minutes.saved' }, { coalesceMs: 600_000 });
    expect(audit.rows.map((r) => r.userId)).toEqual(['u1', 'u2', 'u1']);
  });

  it('never fails the change it records (a broken log only warns)', async () => {
    const warned: string[] = [];
    const history = createMeetingHistory({
      audit: { async create() { throw new Error('db down'); }, async list() { return []; }, async modules() { return []; } },
      logger: { warn: (msg) => warned.push(msg) },
    });
    await expect(history.record({ meetingId: 'm1', actorId: 'u1', action: 'meeting.cancelled' })).resolves.toBeUndefined();
    expect(warned).toHaveLength(1);
  });

  it('detailChanges: only the shown fields that really changed, dates as ISO', () => {
    const before = { title: 'Weekly', location: 'Room 1', startAt: new Date('2026-12-10T06:00:00Z'), endAt: null, description: 'x', organizerId: 'u1', updatedAt: new Date() };
    const after = { ...before, title: 'Weekly sync', startAt: new Date('2026-12-10T07:00:00Z'), updatedAt: new Date(0) };
    expect(detailChanges(before, after)).toEqual({
      oldValue: { title: 'Weekly', startAt: '2026-12-10T06:00:00.000Z' },
      newValue: { title: 'Weekly sync', startAt: '2026-12-10T07:00:00.000Z' },
    });
    expect(detailChanges(before, { ...before })).toBeNull();
  });
});
