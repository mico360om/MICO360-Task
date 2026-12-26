import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { ActionItem, Attendee, MeetingNote } from '../../api/meetings';
import { memoryOfflineStore, type OfflineStore } from './db';
import { createOutbox, type Outbox } from './outbox';
import { reapplyPending, revertChange, replaceCreated, keysOf } from './optimistic';
import { requestFor } from './send';

const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('./mode', () => ({ offlineMode: () => env.mode }));
vi.mock('./sync', () => ({ currentOfflineSession: () => env.session }));

import { actionItemAddAction, actionItemUpdateAction, attendanceAction, noteAddAction, noteEditAction } from './meeting-actions';
import { runOrQueue } from './task-actions';

const NOW = '2026-12-11T08:00:00.000Z';
const note = (over: Partial<MeetingNote> = {}): MeetingNote & { version: number } => ({
  id: 'n1', meetingId: 'm1', agendaItemId: null, authorId: 'u2', type: 'DISCUSSION', body: '<p>Pour on Monday</p>', bodyFormat: 'RICH', highlighted: false,
  taskId: null, actionItemId: null, decisionId: null, createdAt: NOW, editedAt: null, version: 4, ...over,
});
const item = (over: Partial<ActionItem> = {}): ActionItem & { version: number } => ({
  id: 'a1', meetingId: 'm1', agendaItemId: null, sourceNoteId: null, projectId: 'p1', description: 'Book the crane', assigneeId: 'me', priority: 'NORMAL', status: 'OPEN',
  dueDate: '2026-12-20T00:00:00.000Z', progress: 0, completedAt: null, taskId: null, createdById: 'u2', createdAt: NOW, updatedAt: NOW, overdue: false, version: 2, ...over,
});
const attendee = (over: Partial<Attendee> = {}): Attendee => ({
  id: 'at1', meetingId: 'm1', userId: 'me', externalName: null, externalEmail: null, role: 'REQUIRED', attendance: 'INVITED', department: null, createdAt: NOW, ...over,
});

let qc: QueryClient;
let store: OfflineStore;
let outbox: Outbox;
let online: ReturnType<typeof vi.spyOn>;

function seed(c: QueryClient) {
  c.setQueryData(['meeting', 'm1'], { id: 'm1', title: 'Site weekly', projectId: 'p1', attendees: [attendee()] });
  c.setQueryData(['meeting', 'm1', 'notes'], [note()]);
  c.setQueryData(['meeting', 'm1', 'action-items'], [item()]);
  c.setQueryData(['meeting', 'm1', 'attendees'], [attendee(), attendee({ id: 'at2', userId: 'u2' })]);
  c.setQueryData(['my-action-items', 'open'], [item()]);
}

beforeEach(() => {
  qc = new QueryClient();
  store = memoryOfflineStore();
  outbox = createOutbox(store, vi.fn(), { locks: null });
  env.mode = 'installed';
  env.session = { userId: 'me', outbox, qc };
  online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  seed(qc);
});
afterEach(() => vi.restoreAllMocks());

const notes = () => qc.getQueryData<Array<MeetingNote & Record<string, unknown>>>(['meeting', 'm1', 'notes']) ?? [];
const items = (key: unknown[] = ['meeting', 'm1', 'action-items']) => qc.getQueryData<Array<ActionItem & Record<string, unknown>>>(key) ?? [];
const roster = () => qc.getQueryData<Array<Attendee & Record<string, unknown>>>(['meeting', 'm1', 'attendees']) ?? [];

describe('meeting notes offline', () => {
  it('a new note: queued under its client id (RICH body as the editor gave it), shown at once as mine, "Waiting to send"', async () => {
    const call = vi.fn();
    const r = await runOrQueue(noteAddAction('m1', { body: '<p>Gate <strong>locked</strong></p>', format: 'RICH', type: 'DECISION', highlighted: true }, 'cN1', call));
    expect(r).toBe('queued');
    expect(call).not.toHaveBeenCalled();
    const [q] = await outbox.list();
    expect(q).toMatchObject({ kind: 'note.add', target: { type: 'meeting', id: 'm1' }, clientId: 'cN1', payload: { body: '<p>Gate <strong>locked</strong></p>', format: 'RICH', type: 'DECISION', highlighted: true } });
    expect(requestFor(q!)).toEqual({ method: 'POST', path: '/meetings/m1/notes', body: { body: '<p>Gate <strong>locked</strong></p>', format: 'RICH', type: 'DECISION', highlighted: true } });
    expect(notes().at(-1)).toMatchObject({ id: 'cN1', authorId: 'me', body: '<p>Gate <strong>locked</strong></p>', bodyFormat: 'RICH', type: 'DECISION', highlighted: true, offlinePending: true });
  });

  it('note edit carries baseVersion: the version and words seen when editing started, only the fields changed', async () => {
    const seen = note();
    // Someone else's save lands in the copy while the editor is open: the base stays what the person started from.
    qc.setQueryData(['meeting', 'm1', 'notes'], [note({ body: '<p>Pour on Tuesday</p>', version: 5 })]);
    await runOrQueue(noteEditAction('m1', 'n1', { body: '<p>Pour on Monday, 7 am</p>', format: 'RICH', type: 'DISCUSSION' }, seen, vi.fn()));
    const [q] = await outbox.list();
    expect(q).toMatchObject({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', body: '<p>Pour on Monday, 7 am</p>', format: 'RICH', baseVersion: 4 }, base: { body: '<p>Pour on Monday</p>', format: 'RICH' } });
    expect((q!.payload as Record<string, unknown>).type).toBeUndefined(); // not changed: not sent, not checked
    expect(requestFor(q!)).toEqual({ method: 'PATCH', path: '/meetings/m1/notes/n1', body: { body: '<p>Pour on Monday, 7 am</p>', format: 'RICH', baseVersion: 4, base: { body: '<p>Pour on Monday</p>', format: 'RICH' } } });
    expect(notes()[0]).toMatchObject({ body: '<p>Pour on Monday, 7 am</p>', offlinePending: true, editedById: 'me' });
  });

  it('“Decided by”: sent with its base only when the people changed; gone when the note ends as another category', async () => {
    const ANN = { userId: 'ann', attendeeId: null, name: 'Ann' };
    const OMAR = { userId: 'omar', attendeeId: null, name: 'Omar' };
    const seen = note({ type: 'DECISION', decidedBy: [ANN, OMAR] });
    await runOrQueue(noteEditAction('m1', 'n1', { highlighted: true, decidedBy: [{ ...OMAR, name: 'Omar B' }, ANN] }, seen, vi.fn()));
    expect((await outbox.list())[0]!.payload).not.toHaveProperty('decidedBy');
    await runOrQueue(noteEditAction('m1', 'n1', { type: 'DECISION', decidedBy: [ANN] }, seen, vi.fn()));
    expect((await outbox.list())[0]).toMatchObject({ payload: { decidedBy: [ANN], highlighted: true }, base: { decidedBy: [ANN, OMAR] } });
    expect(notes()[0]).toMatchObject({ decidedBy: [ANN] });
    await runOrQueue(noteEditAction('m1', 'n1', { type: 'ISSUE' }, seen, vi.fn()));
    const list = await outbox.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.payload).toMatchObject({ type: 'ISSUE' });
    expect(list[0]!.payload).not.toHaveProperty('decidedBy');
  });

  it('saved again offline: one change, the first base and key kept, the words the newest', async () => {
    const seen = note();
    await runOrQueue(noteEditAction('m1', 'n1', { body: '<p>One</p>', format: 'RICH' }, seen, vi.fn()));
    const [first] = await outbox.list();
    // The second save starts from the copy as it now shows (my first save): the queued base must not move.
    await runOrQueue(noteEditAction('m1', 'n1', { body: '<p>One two</p>', format: 'RICH' }, { ...notes()[0]!, version: 4 }, vi.fn()));
    await runOrQueue(noteEditAction('m1', 'n1', { highlighted: true }, { ...notes()[0]!, version: 4 }, vi.fn()));
    const list = await outbox.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: first!.id, idempotencyKey: first!.idempotencyKey, payload: { body: '<p>One two</p>', highlighted: true, baseVersion: 4 }, base: { body: '<p>Pour on Monday</p>', highlighted: false } });
    expect(notes()[0]).toMatchObject({ body: '<p>One two</p>', highlighted: true, offlinePending: true });
  });

  it('a save whose online try failed for want of a connection is never folded into (the try may have reached the server)', async () => {
    online.mockReturnValue(true);
    await runOrQueue(noteEditAction('m1', 'n1', { body: '<p>One</p>', format: 'RICH' }, note(), () => Promise.reject(new TypeError('Failed to fetch'))));
    expect((await outbox.list())[0]).toMatchObject({ triedOnline: true });
    online.mockReturnValue(false);
    await runOrQueue(noteEditAction('m1', 'n1', { body: '<p>One two</p>', format: 'RICH' }, { ...notes()[0]!, version: 4 }, vi.fn()));
    const list = await outbox.list();
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ payload: { body: '<p>One two</p>', baseVersion: 4 }, base: { body: '<p>One</p>' } });
    expect(list[1]!.triedOnline).toBeUndefined();
  });

  it('a fold says what the change now is: the newest words when the same, else “edited a note”', async () => {
    await runOrQueue(noteEditAction('m1', 'n1', { highlighted: true }, note(), vi.fn()));
    await runOrQueue(noteEditAction('m1', 'n1', { highlighted: false }, { ...notes()[0]!, version: 4 }, vi.fn()));
    expect((await outbox.list())[0]!.label).toBe('Site weekly: unmarked a key point');
    await runOrQueue(noteEditAction('m1', 'n1', { body: '<p>New</p>', format: 'RICH' }, { ...notes()[0]!, version: 4 }, vi.fn()));
    await runOrQueue(noteEditAction('m1', 'n1', { highlighted: true }, { ...notes()[0]!, version: 4 }, vi.fn()));
    const list = await outbox.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.label).toBe('Site weekly: edited a note');
  });

  it('a highlight toggled offline is a note edit with its own base', async () => {
    await runOrQueue(noteEditAction('m1', 'n1', { highlighted: true }, note(), vi.fn()));
    const [q] = await outbox.list();
    expect(q).toMatchObject({ payload: { meetingId: 'm1', highlighted: true, baseVersion: 4 }, base: { highlighted: false } });
  });

  it('online: the call exactly as today, nothing queued or changed; a tab offline never queues', async () => {
    online.mockReturnValue(true);
    const saved = note({ body: '<p>Saved</p>' });
    const call = vi.fn().mockResolvedValue(saved);
    expect(await runOrQueue(noteEditAction('m1', 'n1', { body: '<p>Saved</p>', format: 'RICH' }, note(), call))).toBe(saved);
    const add = vi.fn().mockResolvedValue(saved);
    expect(await runOrQueue(noteAddAction('m1', { body: '<p>x</p>', format: 'RICH' }, 'cN2', add))).toBe(saved);
    expect(call).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
    expect(await outbox.list()).toEqual([]);
    expect(notes()).toEqual([note()]);

    online.mockReturnValue(false);
    env.mode = 'tab';
    const fail = new TypeError('Failed to fetch');
    await expect(runOrQueue(noteAddAction('m1', { body: '<p>x</p>', format: 'RICH' }, 'cN3', () => Promise.reject(fail)))).rejects.toBe(fail);
    await expect(runOrQueue(noteEditAction('m1', 'n1', { highlighted: true }, note(), () => Promise.reject(fail)))).rejects.toBe(fail);
    expect(await outbox.list()).toEqual([]);
  });

  it('note typed offline shows Waiting and survives reload (persisted outbox)', async () => {
    await runOrQueue(noteAddAction('m1', { body: '<p>Fence moved</p>', format: 'RICH', type: 'ISSUE' }, 'cN9', vi.fn()));
    // Reload: a new outbox read from the same stored data, a fresh copy from the server without the note.
    const reopened = createOutbox(store, vi.fn(), { locks: null });
    const fresh = new QueryClient();
    seed(fresh);
    reapplyPending(fresh, await reopened.list(), { meId: 'me' });
    expect((await reopened.list()).map((i) => i.clientId)).toEqual(['cN9']);
    expect(fresh.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'notes'])?.at(-1)).toMatchObject({ id: 'cN9', body: '<p>Fence moved</p>', offlinePending: true });
  });

  it('refused or discarded: a new note goes, an edit goes back to what was seen; a sent note becomes the server’s', async () => {
    await runOrQueue(noteAddAction('m1', { body: '<p>A</p>', format: 'RICH' }, 'cN1', vi.fn()));
    await runOrQueue(noteEditAction('m1', 'n1', { body: '<p>B</p>', format: 'RICH' }, note(), vi.fn()));
    const [add, edit] = await outbox.list();
    revertChange(qc, edit!);
    expect(notes()[0]).toMatchObject({ body: '<p>Pour on Monday</p>', bodyFormat: 'RICH' });
    replaceCreated(qc, add!, { data: note({ id: 'n77', body: '<p>A</p>' }) });
    expect(notes().map((n) => n.id)).toEqual(['n1', 'n77']);
    revertChange(qc, { ...add!, clientId: 'n77' });
    expect(notes().map((n) => n.id)).toEqual(['n1']);
    expect(keysOf(qc, edit!)).toContainEqual(['meeting', 'm1']);
  });
});

describe('action items offline', () => {
  it('a new action item keeps its client id until the real one comes back', async () => {
    const call = vi.fn();
    await runOrQueue(actionItemAddAction('m1', { description: 'Order rebar', assigneeId: 'me', dueDate: '2026-12-22T00:00:00.000Z', priority: 'HIGH' }, 'cA1', call));
    expect(call).not.toHaveBeenCalled();
    const [q] = await outbox.list();
    expect(q).toMatchObject({ kind: 'actionItem.add', target: { type: 'meeting', id: 'm1' }, clientId: 'cA1', payload: { description: 'Order rebar', assigneeId: 'me', priority: 'HIGH' } });
    expect(requestFor(q!).path).toBe('/meetings/m1/action-items');
    expect(items().at(-1)).toMatchObject({ id: 'cA1', description: 'Order rebar', status: 'OPEN', createdById: 'me', offlinePending: true });
    expect(items(['my-action-items', 'open']).map((i) => i.id)).toEqual(['a1', 'cA1']);
    replaceCreated(qc, q!, { data: item({ id: 'a9', description: 'Order rebar' }) });
    expect(items().map((i) => i.id)).toEqual(['a1', 'a9']);
    expect(items(['my-action-items', 'open']).map((i) => i.id)).toEqual(['a1', 'a9']);
  });

  it('an update carries baseVersion and each field as seen; shown everywhere the item is listed', async () => {
    await runOrQueue(actionItemUpdateAction('a1', { status: 'COMPLETED' }, vi.fn()));
    const [q] = await outbox.list();
    expect(q).toMatchObject({ kind: 'actionItem.update', target: { type: 'actionItem', id: 'a1' }, payload: { meetingId: 'm1', status: 'COMPLETED', baseVersion: 2 }, base: { status: 'OPEN' } });
    expect(requestFor(q!)).toEqual({ method: 'PATCH', path: '/action-items/a1', body: { status: 'COMPLETED', baseVersion: 2, base: { status: 'OPEN' } } });
    expect(items()[0]).toMatchObject({ status: 'COMPLETED', offlinePending: true });
    expect(items(['my-action-items', 'open'])[0]).toMatchObject({ status: 'COMPLETED', offlinePending: true });
    revertChange(qc, q!);
    expect(items()[0]).toMatchObject({ status: 'OPEN' });
  });

  it('an item the page shows from elsewhere (not cached): its base from what the page saw', async () => {
    await runOrQueue(actionItemUpdateAction('a5', { dueDate: '2026-12-31T00:00:00.000Z' }, vi.fn(), { meetingId: 'm4', dueDate: null, version: 7 }));
    const [q] = await outbox.list();
    expect(q).toMatchObject({ payload: { meetingId: 'm4', dueDate: '2026-12-31T00:00:00.000Z', baseVersion: 7 }, base: { dueDate: null } });
  });

  it('a carried item from an earlier meeting (series copy, Table view) shows its new status at once and goes back if refused', async () => {
    qc.setQueryData(['meeting', 'm2', 'series'], { openFromEarlier: [{ id: 'a7', status: 'OPEN', description: 'Fix fence', meeting: { id: 'm1', title: 'Site weekly', startAt: NOW } }] });
    await runOrQueue(actionItemUpdateAction('a7', { status: 'PENDING' }, vi.fn(), { id: 'a7', meetingId: 'm1', status: 'OPEN', description: 'Fix fence' }));
    const carried = () => qc.getQueryData<{ openFromEarlier: Array<Record<string, unknown>> }>(['meeting', 'm2', 'series'])!.openFromEarlier[0];
    expect(carried()).toMatchObject({ status: 'PENDING', offlinePending: true });
    revertChange(qc, (await outbox.list())[0]!);
    expect(carried()).toMatchObject({ status: 'OPEN' });
  });

  it('online: the call as today; a tab offline never queues', async () => {
    online.mockReturnValue(true);
    const call = vi.fn().mockResolvedValue(item({ status: 'COMPLETED' }));
    await runOrQueue(actionItemUpdateAction('a1', { status: 'COMPLETED' }, call));
    const add = vi.fn().mockResolvedValue(item({ id: 'a2' }));
    await runOrQueue(actionItemAddAction('m1', { description: 'x' }, 'cA2', add));
    expect(call).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
    expect(await outbox.list()).toEqual([]);
    expect(items()).toEqual([item()]);
    env.mode = 'tab';
    online.mockReturnValue(false);
    const fail = new TypeError('Failed to fetch');
    await expect(runOrQueue(actionItemUpdateAction('a1', { status: 'COMPLETED' }, () => Promise.reject(fail)))).rejects.toBe(fail);
    await expect(runOrQueue(actionItemAddAction('m1', { description: 'x' }, 'cA3', () => Promise.reject(fail)))).rejects.toBe(fail);
    expect(await outbox.list()).toEqual([]);
  });
});

describe('attendance offline', () => {
  it('attendance offline queued: with the attendance seen as base, shown at once in the roster and the meeting', async () => {
    const call = vi.fn();
    await runOrQueue(attendanceAction('m1', 'at1', 'PRESENT', call));
    expect(call).not.toHaveBeenCalled();
    const [q] = await outbox.list();
    expect(q).toMatchObject({ kind: 'attendance.set', target: { type: 'meeting', id: 'm1' }, payload: { attendeeId: 'at1', attendance: 'PRESENT' }, base: { attendance: 'INVITED' } });
    expect(requestFor(q!)).toEqual({ method: 'PATCH', path: '/meetings/m1/attendees/at1', body: { attendance: 'PRESENT', base: { attendance: 'INVITED' } } });
    expect(roster()[0]).toMatchObject({ attendance: 'PRESENT', offlinePending: true });
    expect(roster()[1]).not.toHaveProperty('offlinePending');
    expect(qc.getQueryData<{ attendees: Attendee[] }>(['meeting', 'm1'])?.attendees[0]).toMatchObject({ attendance: 'PRESENT' });
    revertChange(qc, q!);
    expect(roster()[0]).toMatchObject({ attendance: 'INVITED' });
  });

  it('online: the call as today; a tab offline never queues', async () => {
    online.mockReturnValue(true);
    const call = vi.fn().mockResolvedValue(attendee({ attendance: 'PRESENT' }));
    await runOrQueue(attendanceAction('m1', 'at1', 'PRESENT', call));
    expect(call).toHaveBeenCalledTimes(1);
    expect(await outbox.list()).toEqual([]);
    expect(roster()[0]!.attendance).toBe('INVITED');
    env.mode = 'tab';
    online.mockReturnValue(false);
    const fail = new TypeError('Failed to fetch');
    await expect(runOrQueue(attendanceAction('m1', 'at1', 'LATE', () => Promise.reject(fail)))).rejects.toBe(fail);
    expect(await outbox.list()).toEqual([]);
  });
});
