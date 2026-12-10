import { describe, it, expect, vi } from 'vitest';
import { createMeetingService } from './meeting-service';
import type { MeetingRepository, MeetingRecord, CreateMeetingData } from './meeting-repository';

function inMemory(): MeetingRepository {
  const rows = new Map<string, MeetingRecord>();
  let seq = 0;
  return {
    async create(d: CreateMeetingData) {
      const now = new Date();
      const rec: MeetingRecord = {
        id: `m${seq++}`, title: d.title, description: d.description ?? null, category: d.category ?? null,
        status: d.status ?? 'DRAFT', projectId: d.projectId ?? null, organizerId: d.organizerId,
        location: d.location ?? null, onlineLink: d.onlineLink ?? null, startAt: d.startAt, endAt: d.endAt ?? null,
        timeZone: d.timeZone ?? null, recurrenceRule: d.recurrenceRule ?? null, recurrenceParentId: d.recurrenceParentId ?? null,
        templateId: d.templateId ?? null, transcript: null, invitesSentAt: null, reminderSentAt: null, createdById: d.createdById, createdAt: now, updatedAt: now,
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findById(id) { return rows.get(id) ?? null; },
    async list() { return [...rows.values()]; },
    async update(id, patch) { const u = { ...rows.get(id)!, ...patch, updatedAt: new Date() } as MeetingRecord; rows.set(id, u); return u; },
    async softDelete(id) { rows.delete(id); },
    async markInvitesSent() {},
    async markReminderSent(id, at) { const m = rows.get(id); if (m) rows.set(id, { ...m, reminderSentAt: at }); },
   
    async accessCore(id) { const m = rows.get(id); return m ? { organizerId: m.organizerId, createdById: m.createdById, projectId: m.projectId, attendeeUserIds: [] } : null; },
  };
}

const base = { organizerId: 'u1', createdById: 'u1', startAt: new Date('2026-10-01T09:00:00Z') };

describe('MeetingService', () => {
  it('creates a meeting (standalone: no project) and trims the title', async () => {
    const svc = createMeetingService({ meetings: inMemory() });
    const m = await svc.createMeeting({ ...base, title: '  Kickoff  ' });
    expect(m.title).toBe('Kickoff');
    expect(m.projectId).toBeNull();
    expect(m.status).toBe('DRAFT');
  });

  it('rejects an empty title and an end-before-start', async () => {
    const svc = createMeetingService({ meetings: inMemory() });
    await expect(svc.createMeeting({ ...base, title: '   ' })).rejects.toThrow(/title/i);
    await expect(svc.createMeeting({ ...base, title: 'x', endAt: new Date('2026-10-01T08:00:00Z') })).rejects.toThrow(/end before it starts/i);
  });

  it('updates fields and fires onChanged', async () => {
    const onChanged = vi.fn();
    const svc = createMeetingService({ meetings: inMemory(), onChanged });
    const m = await svc.createMeeting({ ...base, title: 'Sync' });
    const up = await svc.updateMeeting(m.id, { status: 'SCHEDULED', location: 'Room 2' });
    expect(up.status).toBe('SCHEDULED');
    expect(up.location).toBe('Room 2');
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ id: m.id }), 'created');
    expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ id: m.id }), 'updated');
  });

  it('cancel sets status CANCELLED and signals cancelled', async () => {
    const onChanged = vi.fn();
    const svc = createMeetingService({ meetings: inMemory(), onChanged });
    const m = await svc.createMeeting({ ...base, title: 'Standup' });
    const c = await svc.cancelMeeting(m.id);
    expect(c.status).toBe('CANCELLED');
    expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'CANCELLED' }), 'cancelled');
  });

  it('duplicates into a fresh DRAFT titled "Copy of …" without the recurrence', async () => {
    const svc = createMeetingService({ meetings: inMemory() });
    const src = await svc.createMeeting({ ...base, title: 'Weekly', status: 'SCHEDULED', recurrenceRule: { freq: 'WEEKLY', interval: 1 } });
    const copy = await svc.duplicateMeeting(src.id, 'u2');
    expect(copy.id).not.toBe(src.id);
    expect(copy.title).toBe('Copy of Weekly');
    expect(copy.status).toBe('DRAFT');
    expect(copy.recurrenceRule).toBeNull();
    expect(copy.createdById).toBe('u2');
    // N4 (owner, 13 Nov): the copy is the duplicator's own meeting; the original keeps its organizer.
    expect(copy.organizerId).toBe('u2');
    expect((await svc.getMeeting(src.id)).organizerId).toBe('u1');
  });

  it('1.25.3: a long title still duplicates — "Copy of …" is shortened to fit the 191-character title', async () => {
    const svc = createMeetingService({ meetings: inMemory() });
    const long = `Reliability review — ${'x'.repeat(170)}`;
    expect(long.length).toBeLessThanOrEqual(191);
    const copy = await svc.duplicateMeeting((await svc.createMeeting({ ...base, title: long })).id, 'u1');
    expect(copy.title.length).toBeLessThanOrEqual(191);
    expect(copy.title.startsWith('Copy of Reliability review — xxx')).toBe(true);
    expect(copy.title.endsWith('…')).toBe(true);
    expect((await svc.duplicateMeeting((await svc.createMeeting({ ...base, title: 'Short' })).id, 'u1')).title).toBe('Copy of Short');
  });

  it('1.23: a duplicate keeps a hand-pasted link but not a Teams-made one (that one belongs to its meeting)', async () => {
    const repo = inMemory();
    const svc = createMeetingService({ meetings: repo });
    const pasted = await svc.createMeeting({ ...base, title: 'Pasted', onlineLink: 'https://meet.example.com/abc' });
    expect((await svc.duplicateMeeting(pasted.id, 'u1')).onlineLink).toBe('https://meet.example.com/abc');
    const teams = await svc.createMeeting({ ...base, title: 'Teams', onlineLink: 'https://teams.microsoft.com/l/meetup-join/x' });
    await repo.update(teams.id, { onlineMeetingProvider: 'TEAMS' });
    const copy = await svc.duplicateMeeting(teams.id, 'u1');
    expect(copy.onlineLink).toBeNull();
    expect(copy.onlineMeetingProvider ?? null).toBeNull();
  });

  it('stores the company time zone on new meetings and shows it for legacy ones (MTG-01)', async () => {
    const repo = inMemory();
    const svc = createMeetingService({ meetings: repo, defaultTimeZone: 'Asia/Muscat' });
    expect((await svc.createMeeting({ ...base, title: 'Zoned' })).timeZone).toBe('Asia/Muscat');
    expect((await svc.createMeeting({ ...base, title: 'London', timeZone: 'Europe/London' })).timeZone).toBe('Europe/London');
    const legacy = await repo.create({ ...base, title: 'Old', timeZone: null });
    expect((await svc.getMeeting(legacy.id)).timeZone).toBe('Asia/Muscat');
  });

  it('clears the reminder marker when a meeting is rescheduled (MTG-02)', async () => {
    const repo = inMemory();
    const svc = createMeetingService({ meetings: repo });
    const m = await svc.createMeeting({ ...base, title: 'Sync' });
    await repo.markReminderSent(m.id, new Date('2026-10-01T08:10:00Z'));
    const same = await svc.updateMeeting(m.id, { location: 'Room 1' });
    expect(same.reminderSentAt).not.toBeNull();
    const moved = await svc.updateMeeting(m.id, { startAt: new Date('2026-10-02T09:00:00Z') });
    expect(moved.reminderSentAt).toBeNull();
    expect((await repo.findById(m.id))!.reminderSentAt).toBeNull();
  });

  it('signals cancelled only on the transition, and deleted with the record as it was', async () => {
    const onChanged = vi.fn();
    const svc = createMeetingService({ meetings: inMemory(), onChanged });
    const m = await svc.createMeeting({ ...base, title: 'Sync' });
    await svc.updateMeeting(m.id, { status: 'CANCELLED' });
    expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ id: m.id }), 'cancelled');
    await svc.updateMeeting(m.id, { status: 'CANCELLED', title: 'Still off' });
    expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ id: m.id }), 'updated');
    const gone = await svc.deleteMeeting(m.id);
    expect(gone.title).toBe('Still off');
    expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ id: m.id }), 'deleted');
  });

  it('only accepts an active user as organizer', async () => {
    const svc = createMeetingService({ meetings: inMemory(), isActiveUser: async (id) => id === 'u1' });
    await expect(svc.createMeeting({ ...base, title: 'x', organizerId: 'ghost' })).rejects.toThrow(/organizer/i);
    const m = await svc.createMeeting({ ...base, title: 'x' });
    await expect(svc.updateMeeting(m.id, { organizerId: 'ghost' })).rejects.toThrow(/organizer/i);
  });

  // Security review (1.23): an administrator could hand a meeting to a client account; its calendar file
  // then named the client as organizer, so everyone's calendar replies went to the client's mailbox.
  it('never accepts a client account as organizer (409 NOT_STAFF), made or handed over', async () => {
    const svc = createMeetingService({ meetings: inMemory(), isActiveUser: async () => true, isClientAccount: async (id) => id === 'client-1' });
    await expect(svc.createMeeting({ ...base, title: 'x', organizerId: 'client-1' })).rejects.toMatchObject({ status: 409, code: 'NOT_STAFF' });
    const m = await svc.createMeeting({ ...base, title: 'x' });
    await expect(svc.updateMeeting(m.id, { organizerId: 'client-1' })).rejects.toMatchObject({ status: 409, code: 'NOT_STAFF' });
    expect((await svc.updateMeeting(m.id, { organizerId: 'staff-2' })).organizerId).toBe('staff-2');
  });

  it('lets only the organizer, creator or an admin edit by default', async () => {
    const svc = createMeetingService({ meetings: inMemory() });
    const m = await svc.createMeeting({ ...base, organizerId: 'org', createdById: 'maker', title: 'x' });
    expect(await svc.canEditMeeting('org', [], m.id)).toBe(true);
    expect(await svc.canEditMeeting('maker', [], m.id)).toBe(true);
    expect(await svc.canEditMeeting('admin', ['ADMIN'], m.id)).toBe(true);
    expect(await svc.canEditMeeting('attendee', [], m.id)).toBe(false);
  });

  it('404s an unknown meeting on get/update/delete', async () => {
    const svc = createMeetingService({ meetings: inMemory() });
    await expect(svc.getMeeting('nope')).rejects.toThrow(/not found/i);
    await expect(svc.updateMeeting('nope', { title: 'x' })).rejects.toThrow(/not found/i);
    await expect(svc.deleteMeeting('nope')).rejects.toThrow(/not found/i);
  });
});

describe('MeetingService: a finished meeting moved to a later time is scheduled again', () => {
  const NOW = new Date('2026-10-21T10:00:00Z');
  async function completedYesterday() {
    const svc = createMeetingService({ meetings: inMemory(), now: () => NOW });
    const m = await svc.createMeeting({ title: 'Site walk', organizerId: 'u1', createdById: 'u1', startAt: new Date('2026-10-20T09:00:00Z'), endAt: new Date('2026-10-20T10:00:00Z'), status: 'SCHEDULED' });
    await svc.updateMeeting(m.id, { status: 'COMPLETED' }); // closed by the sweep (or by hand)
    return { svc, id: m.id };
  }

  it('goes back to Scheduled when it is moved to a time still to come', async () => {
    const { svc, id } = await completedYesterday();
    const moved = await svc.updateMeeting(id, { startAt: new Date('2026-10-22T09:00:00Z'), endAt: new Date('2026-10-22T10:00:00Z') });
    expect(moved.status).toBe('SCHEDULED');
  });

  it('stays Completed when it is edited without moving it into the future', async () => {
    const { svc, id } = await completedYesterday();
    expect((await svc.updateMeeting(id, { title: 'Site walk (east)' })).status).toBe('COMPLETED');
    expect((await svc.updateMeeting(id, { startAt: new Date('2026-10-20T08:00:00Z') })).status).toBe('COMPLETED');
  });

  it('keeps a status set in the same change', async () => {
    const { svc, id } = await completedYesterday();
    const moved = await svc.updateMeeting(id, { startAt: new Date('2026-10-22T09:00:00Z'), endAt: new Date('2026-10-22T10:00:00Z'), status: 'COMPLETED' });
    expect(moved.status).toBe('COMPLETED');
  });
});

// 1.34.1 (review 7 Dec 2026, row 39): checked in early at the door (In progress), then moved to another day.
describe('MeetingService: a meeting In progress moved to a later start is scheduled again', () => {
  const NOW = new Date('2026-10-21T08:55:00Z');
  async function checkedInEarly() {
    const svc = createMeetingService({ meetings: inMemory(), now: () => NOW });
    const m = await svc.createMeeting({ title: 'Site walk', organizerId: 'u1', createdById: 'u1', startAt: new Date('2026-10-21T09:00:00Z'), endAt: new Date('2026-10-21T10:00:00Z'), status: 'SCHEDULED' });
    await svc.updateMeeting(m.id, { status: 'IN_PROGRESS' }); // the door's check-in
    return { svc, id: m.id };
  }

  it('moved to another day: Scheduled again (so its reminders go out)', async () => {
    const { svc, id } = await checkedInEarly();
    expect((await svc.updateMeeting(id, { startAt: new Date('2026-10-22T09:00:00Z'), endAt: new Date('2026-10-22T10:00:00Z') })).status).toBe('SCHEDULED');
  });

  it('made longer, or its start moved to a time already started: stays In progress', async () => {
    const { svc, id } = await checkedInEarly();
    expect((await svc.updateMeeting(id, { endAt: new Date('2026-10-21T10:30:00Z') })).status).toBe('IN_PROGRESS');
    expect((await svc.updateMeeting(id, { startAt: new Date('2026-10-21T08:50:00Z') })).status).toBe('IN_PROGRESS');
  });

  // 1.34.1 (final review, 10 Dec 2026): moved a little later while its room stays checked in — the people are in the
  // room: still In progress. Its booking starting fresh (or no room at all): Scheduled again, as before.
  it('moved a little later with its room still checked in: stays In progress', async () => {
    const { svc, id } = await checkedInEarly();
    expect((await svc.updateMeeting(id, { startAt: new Date('2026-10-21T09:05:00Z') }, { roomCheckedIn: true })).status).toBe('IN_PROGRESS');
    expect((await svc.updateMeeting(id, { startAt: new Date('2026-10-21T09:10:00Z') }, { roomCheckedIn: false })).status).toBe('SCHEDULED');
  });
});
