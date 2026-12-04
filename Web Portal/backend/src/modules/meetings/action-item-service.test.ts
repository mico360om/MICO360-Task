import { describe, it, expect } from 'vitest';
import { createActionItemService } from './action-item-service';
import type { ActionItemRepository, ActionItemRecord, CreateActionItemData, UpdateActionItemData, AssigneeListFilter } from './action-item-repository';

function inMemory(): ActionItemRepository {
  const rows = new Map<string, ActionItemRecord>();
  let seq = 0;
  return {
    async create(d: CreateActionItemData) {
      const now = new Date();
      const rec: ActionItemRecord = {
        id: `ai${seq++}`, meetingId: d.meetingId ?? null, agendaItemId: d.agendaItemId ?? null, sourceNoteId: d.sourceNoteId ?? null,
        projectId: d.projectId ?? null, description: d.description, assigneeId: d.assigneeId ?? null, priority: d.priority ?? 'NORMAL',
        status: d.status ?? 'OPEN', dueDate: d.dueDate ?? null, progress: 0, completedAt: null, taskId: d.taskId ?? null,
        createdById: d.createdById, createdAt: now, updatedAt: now, copiedFromId: d.copiedFromId ?? null,
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findById(id) { return rows.get(id) ?? null; },
    async listByMeeting(meetingId) { return [...rows.values()].filter((a) => a.meetingId === meetingId); },
    async listByTask(taskId) { return [...rows.values()].filter((a) => a.taskId === taskId); },
    async listForAssignee(userId, filter: AssigneeListFilter = {}) {
      let all = [...rows.values()].filter((a) => a.assigneeId === userId);
      if (filter.status) all = all.filter((a) => a.status === filter.status);
      if (filter.openOnly) all = all.filter((a) => a.status !== 'COMPLETED' && a.status !== 'CANCELLED');
      return all;
    },
    async update(id, patch: UpdateActionItemData) { const u = { ...rows.get(id)!, ...patch, updatedAt: new Date() } as ActionItemRecord; rows.set(id, u); return u; },
    async remove(id) { rows.delete(id); },
  };
}

const at = (iso: string) => new Date(iso);
/** The person may change every older item. */
const ANYONE = { mayClose: async () => true };

describe('ActionItemService', () => {
  it('adds an action item defaulting to OPEN / NORMAL and trims the description', async () => {
    const svc = createActionItemService({ actionItems: inMemory() });
    const a = await svc.addItem('m1', 'u1', { description: '  Draft the OKRs  ', projectId: 'p1' });
    expect(a.description).toBe('Draft the OKRs');
    expect(a.status).toBe('OPEN');
    expect(a.priority).toBe('NORMAL');
    expect(a.meetingId).toBe('m1');
    expect(a.projectId).toBe('p1');
  });

  it('rejects an empty description and an invalid status', async () => {
    const svc = createActionItemService({ actionItems: inMemory() });
    await expect(svc.addItem('m1', 'u1', { description: '   ' })).rejects.toThrow(/description/i);
    const a = await svc.addItem('m1', 'u1', { description: 'x' });
    // @ts-expect-error invalid status
    await expect(svc.setStatus(a.id, 'DONE')).rejects.toThrow(/status/i);
  });

  it('sets completedAt when moved to COMPLETED and clears it when reopened', async () => {
    const svc = createActionItemService({ actionItems: inMemory(), now: () => at('2026-10-01T00:00:00Z') });
    const a = await svc.addItem('m1', 'u1', { description: 'Ship it' });
    const done = await svc.setStatus(a.id, 'COMPLETED');
    expect(done.status).toBe('COMPLETED');
    expect(done.completedAt).toEqual(at('2026-10-01T00:00:00Z'));
    expect(done.progress).toBe(100);
    const reopened = await svc.setStatus(a.id, 'IN_PROGRESS');
    expect(reopened.completedAt).toBeNull();
  });

  it('updates fields (assignee, due date, priority)', async () => {
    const svc = createActionItemService({ actionItems: inMemory() });
    const a = await svc.addItem('m1', 'u1', { description: 'Review' });
    const up = await svc.updateItem(a.id, { assigneeId: 'u2', dueDate: at('2026-11-01T00:00:00Z'), priority: 'HIGH' });
    expect(up.assigneeId).toBe('u2');
    expect(up.priority).toBe('HIGH');
    expect(up.dueDate).toEqual(at('2026-11-01T00:00:00Z'));
  });

  it('lists a user’s own action items and flags overdue ones', async () => {
    const svc = createActionItemService({ actionItems: inMemory(), now: () => at('2026-10-10T00:00:00Z') });
    const a1 = await svc.addItem('m1', 'u1', { description: 'Overdue', assigneeId: 'u2', dueDate: at('2026-10-01T00:00:00Z') });
    await svc.addItem('m1', 'u1', { description: 'Future', assigneeId: 'u2', dueDate: at('2026-12-01T00:00:00Z') });
    await svc.addItem('m1', 'u1', { description: 'Someone else', assigneeId: 'u3' });
    const mine = await svc.listMine('u2');
    expect(mine).toHaveLength(2);
    const overdue = mine.find((x) => x.id === a1.id)!;
    expect(overdue.overdue).toBe(true);
    expect(mine.find((x) => x.description === 'Future')!.overdue).toBe(false);
    // openOnly filter excludes completed
    await svc.setStatus(a1.id, 'COMPLETED');
    expect(await svc.listMine('u2', { openOnly: true })).toHaveLength(1);
  });

  it('a completed item is never flagged overdue even past its due date', async () => {
    const svc = createActionItemService({ actionItems: inMemory(), now: () => at('2026-10-10T00:00:00Z') });
    const a = await svc.addItem('m1', 'u1', { description: 'Done late', assigneeId: 'u2', dueDate: at('2026-10-01T00:00:00Z') });
    await svc.setStatus(a.id, 'COMPLETED');
    const mine = await svc.listMine('u2');
    expect(mine[0]!.overdue).toBe(false);
  });

  it('treats the due date as a calendar day in the company zone (XP-03)', async () => {
    // Due 2026-10-01 (stored as UTC midnight = 04:00 in Muscat).
    const due = at('2026-10-01T00:00:00Z');
    const lateOnDueDay = createActionItemService({ actionItems: inMemory(), timeZone: 'Asia/Muscat', now: () => at('2026-10-01T19:59:00Z') }); // 23:59 Muscat
    const a = await lateOnDueDay.addItem('m1', 'u1', { description: 'Today', assigneeId: 'u2', dueDate: due });
    expect((await lateOnDueDay.listMine('u2')).find((x) => x.id === a.id)!.overdue).toBe(false);
    const nextDay = createActionItemService({ actionItems: inMemory(), timeZone: 'Asia/Muscat', now: () => at('2026-10-01T20:00:00Z') }); // 00:00 Muscat, Oct 2
    await nextDay.addItem('m1', 'u1', { description: 'Yesterday', assigneeId: 'u2', dueDate: due });
    expect((await nextDay.listMine('u2'))[0]!.overdue).toBe(true);
  });

  it('removes an item', async () => {
    const svc = createActionItemService({ actionItems: inMemory() });
    const a = await svc.addItem('m1', 'u1', { description: 'Temp' });
    await svc.removeItem(a.id);
    expect(await svc.listByMeeting('m1')).toHaveLength(0);
  });
});

describe('ActionItemService.followTask (an action item follows the task it is tracked as)', () => {
  async function setup() {
    const changed: Array<string | null> = [];
    const repo = inMemory();
    const svc = createActionItemService({ actionItems: repo, onChanged: (m) => changed.push(m), now: () => at('2026-10-21T08:00:00Z') });
    const open = await svc.addItem('m1', 'u1', { description: 'Book the inspection', taskId: 't1' });
    const doing = await svc.addItem('m2', 'u1', { description: 'Same task, another meeting', taskId: 't1' });
    await svc.setStatus(doing.id, 'IN_PROGRESS');
    const other = await svc.addItem('m1', 'u1', { description: 'Not tracked as t1', taskId: 't2' });
    changed.length = 0;
    return { svc, repo, changed, open, doing, other };
  }

  it('completes the items tracked as a task when the task is done', async () => {
    const { svc, changed, open, doing, other } = await setup();
    await svc.followTask('t1', true);
    for (const id of [open.id, doing.id]) {
      const a = await svc.getItem(id);
      expect(a.status).toBe('COMPLETED');
      expect(a.completedAt).toEqual(at('2026-10-21T08:00:00Z'));
      expect(a.progress).toBe(100);
    }
    expect((await svc.getItem(other.id)).status).toBe('OPEN');
    expect(changed.sort()).toEqual(['m1', 'm2']); // both meetings' pages refresh
  });

  it('opens them again when the task is reopened', async () => {
    const { svc, open } = await setup();
    await svc.followTask('t1', true);
    await svc.followTask('t1', false);
    const a = await svc.getItem(open.id);
    expect(a.status).toBe('OPEN');
    expect(a.completedAt).toBeNull();
  });

  it('leaves cancelled items, and items already in step, alone', async () => {
    const { svc, changed, open, doing } = await setup();
    await svc.setStatus(doing.id, 'CANCELLED');
    changed.length = 0;
    await svc.followTask('t1', false); // the open one is already open
    expect((await svc.getItem(open.id)).status).toBe('OPEN');
    expect(changed).toEqual([]);
    await svc.followTask('t1', true);
    expect((await svc.getItem(doing.id)).status).toBe('CANCELLED');
  });

  describe('1.23.0: an item’s topic (the agenda topic it belongs to)', () => {
    // Topics a1, a2 are on meeting m1; b1 is on meeting m2.
    const topics: Record<string, string> = { a1: 'm1', a2: 'm1', b1: 'm2' };
    const make = () => createActionItemService({ actionItems: inMemory(), topicMeetingOf: async (id) => topics[id] ?? null });

    it('is set when the item is added, if it is a topic of the same meeting', async () => {
      const svc = make();
      const a = await svc.addItem('m1', 'u1', { description: 'Order rebar', agendaItemId: 'a1' });
      expect(a.agendaItemId).toBe('a1');
      await expect(svc.addItem('m1', 'u1', { description: 'x', agendaItemId: 'b1' })).rejects.toThrow(/not on this meeting’s agenda/);
      await expect(svc.addItem('m1', 'u1', { description: 'x', agendaItemId: 'gone' })).rejects.toThrow(/not on this meeting’s agenda/);
      // An item of no meeting has no topic.
      await expect(svc.addItem(null, 'u1', { description: 'x', agendaItemId: 'a1' })).rejects.toThrow(/not on this meeting’s agenda/);
    });

    it('can be changed to another topic of its meeting, or taken off', async () => {
      const svc = make();
      const a = await svc.addItem('m1', 'u1', { description: 'Order rebar', agendaItemId: 'a1' });
      expect((await svc.updateItem(a.id, { agendaItemId: 'a2' })).agendaItemId).toBe('a2');
      expect((await svc.updateItem(a.id, { agendaItemId: null })).agendaItemId).toBeNull();
      await expect(svc.updateItem(a.id, { agendaItemId: 'b1' })).rejects.toThrow(/not on this meeting’s agenda/);
      expect((await svc.getItem(a.id)).agendaItemId).toBeNull();
      // Other fields are untouched by it.
      expect((await svc.getItem(a.id)).description).toBe('Order rebar');
    });

    it('leaves the topic alone when a change doesn’t name it', async () => {
      const svc = make();
      const a = await svc.addItem('m1', 'u1', { description: 'Order rebar', agendaItemId: 'a1' });
      expect((await svc.updateItem(a.id, { priority: 'HIGH' })).agendaItemId).toBe('a1');
    });
  });
});

// Import from previous MOM (owner, 3 Dec 2026): "ticking the new one done also marks the old one done".
describe('ActionItemService — copied items (a chain)', () => {
  it('completing a copy completes every older item of its chain that is still open', async () => {
    const repo = inMemory();
    const changed: Array<string | null> = [];
    const svc = createActionItemService({ actionItems: repo, now: () => at('2026-12-03T08:00:00Z'), onChanged: (m) => changed.push(m) });
    const first = await repo.create({ meetingId: 'm1', description: 'Order rebar', createdById: 'u1', status: 'IN_PROGRESS' });
    const second = await repo.create({ meetingId: 'm2', description: 'Order rebar', createdById: 'u1', copiedFromId: first.id });
    const third = await repo.create({ meetingId: 'm3', description: 'Order rebar', createdById: 'u1', copiedFromId: second.id });
    await svc.setStatus(third.id, 'COMPLETED', ANYONE);
    for (const id of [first.id, second.id, third.id]) {
      const a = (await repo.findById(id))!;
      expect(a.status).toBe('COMPLETED');
      expect(a.progress).toBe(100);
      expect(a.completedAt).toEqual(at('2026-12-03T08:00:00Z'));
    }
    expect(changed).toEqual(expect.arrayContaining(['m1', 'm2', 'm3']));
  });

  it('leaves a cancelled or already completed older item as it is, and never touches newer copies', async () => {
    const repo = inMemory();
    const svc = createActionItemService({ actionItems: repo, now: () => at('2026-12-03T08:00:00Z') });
    const cancelled = await repo.create({ meetingId: 'm1', description: 'x', createdById: 'u1', status: 'CANCELLED' });
    const mid = await repo.create({ meetingId: 'm2', description: 'x', createdById: 'u1', copiedFromId: cancelled.id });
    const newest = await repo.create({ meetingId: 'm3', description: 'x', createdById: 'u1', copiedFromId: mid.id });
    await svc.setStatus(mid.id, 'COMPLETED', ANYONE);
    expect((await repo.findById(cancelled.id))!.status).toBe('CANCELLED');
    expect((await repo.findById(newest.id))!.status).toBe('OPEN');
  });

  it('reopening a copy does not reopen the older item', async () => {
    const repo = inMemory();
    const svc = createActionItemService({ actionItems: repo });
    const old = await repo.create({ meetingId: 'm1', description: 'x', createdById: 'u1' });
    const copy = await repo.create({ meetingId: 'm2', description: 'x', createdById: 'u1', copiedFromId: old.id });
    await svc.setStatus(copy.id, 'COMPLETED', ANYONE);
    await svc.setStatus(copy.id, 'OPEN', ANYONE);
    expect((await repo.findById(old.id))!.status).toBe('COMPLETED');
  });

  it('a broken chain that loops back on itself stops', async () => {
    const repo = inMemory();
    const svc = createActionItemService({ actionItems: repo });
    const a = await repo.create({ meetingId: 'm1', description: 'x', createdById: 'u1' });
    const b = await repo.create({ meetingId: 'm2', description: 'x', createdById: 'u1', copiedFromId: a.id });
    await repo.update(a.id, { copiedFromId: b.id } as never);
    await svc.setStatus(b.id, 'COMPLETED', ANYONE);
    expect((await repo.findById(a.id))!.status).toBe('COMPLETED');
  });

  // Security review (Dec 2026): older items close only through the person's own check.
  it('with no person to check (a client, a sweep), completing a copy completes only the copy', async () => {
    const repo = inMemory();
    const svc = createActionItemService({ actionItems: repo });
    const old = await repo.create({ meetingId: 'm1', description: 'x', createdById: 'u1' });
    const copy = await repo.create({ meetingId: 'm2', description: 'x', createdById: 'u1', copiedFromId: old.id });
    await svc.setStatus(copy.id, 'COMPLETED');
    expect((await repo.findById(copy.id))!.status).toBe('COMPLETED');
    expect((await repo.findById(old.id))!.status).toBe('OPEN');
  });

  it('a task done: its items’ older copies close only through the check handed on (and are told to onClosed)', async () => {
    const repo = inMemory();
    const svc = createActionItemService({ actionItems: repo });
    const mine = await repo.create({ meetingId: 'm1', description: 'x', createdById: 'u1' });
    const notMine = await repo.create({ meetingId: 'm0', description: 'y', createdById: 'u9' });
    await repo.create({ meetingId: 'm2', description: 'x', createdById: 'u1', copiedFromId: mine.id, taskId: 't1' });
    await repo.create({ meetingId: 'm2', description: 'y', createdById: 'u1', copiedFromId: notMine.id, taskId: 't1' });
    const closed: string[] = [];
    await svc.followTask('t1', true, { mayClose: async (o) => o.meetingId === 'm1', onClosed: async (before) => void closed.push(before.id) });
    expect((await repo.findById(mine.id))!.status).toBe('COMPLETED');
    expect((await repo.findById(notMine.id))!.status).toBe('OPEN');
    expect(closed).toEqual([mine.id]);
    // No check handed on: none of the older copies close.
    const other = await repo.create({ meetingId: 'm1', description: 'z', createdById: 'u1' });
    const tracked = await repo.create({ meetingId: 'm2', description: 'z', createdById: 'u1', copiedFromId: other.id, taskId: 't2' });
    await svc.followTask('t2', true);
    expect((await repo.findById(tracked.id))!.status).toBe('COMPLETED');
    expect((await repo.findById(other.id))!.status).toBe('OPEN');
  });
});
