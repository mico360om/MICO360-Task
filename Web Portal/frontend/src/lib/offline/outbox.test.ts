import { describe, expect, it, vi } from 'vitest';
import { memoryOfflineStore, type OfflineStore } from './db';
import { createOutbox, type NewOutboxItem, type OutboxItem } from './outbox';
import type { SendResult, Sender } from './send';

type Reply = SendResult | ((item: OutboxItem) => SendResult | Promise<SendResult>);

/** A Sender that answers from a script, one reply per call (the last one repeats), and records what it was sent. */
function scripted(...replies: Reply[]) {
  const calls: OutboxItem[] = [];
  let i = 0;
  const send: Sender = async (item) => {
    calls.push(JSON.parse(JSON.stringify(item)) as OutboxItem);
    const r = replies[Math.min(i++, replies.length - 1)]!;
    return typeof r === 'function' ? r(item) : r;
  };
  return { send, calls };
}

const ok = (data: unknown = {}, status = 200): SendResult => ({ status, body: { data }, headers: {} });
const err = (status: number, code: string, message = 'No', extra: Record<string, unknown> = {}): SendResult => ({
  status,
  body: { error: { code, message, ...extra } },
  headers: {},
});
const offline: SendResult = { status: 0, network: true, body: null, headers: {} };

let seq = 0;
function opts() {
  let t = 1_000;
  return { now: () => (t += 10), newId: () => `id-${++seq}` };
}

const taskUpdate = (taskId: string, payload: Record<string, unknown>, base?: Record<string, unknown>): NewOutboxItem => ({
  kind: 'task.update',
  target: { type: 'task', id: taskId },
  payload,
  ...(base ? { base } : {}),
  label: 'Edit task',
});

describe('outbox v2', () => {
  it('crash between send and ack resends same key', async () => {
    const store = memoryOfflineStore();
    // First run: the request leaves, then the app dies before the answer comes back.
    let started!: () => void;
    const sentOnce = new Promise<void>((r) => (started = r));
    const first = scripted(() => {
      started();
      return new Promise<SendResult>(() => {}); // never answers: the app was killed
    });
    const a = createOutbox(store, first.send, opts());
    const item = await a.add(taskUpdate('t1', { title: 'New title' }, { title: 'Old' }));
    void a.flush();
    await sentOnce;
    const saved = await store.get<OutboxItem>('outbox', item.id);
    expect(saved?.state).toBe('sending');
    expect(saved?.attempts).toBe(1);

    // Next start: the item is pending again and goes with the same Idempotency-Key.
    const second = scripted(ok({ id: 't1' }));
    const b = createOutbox(store, second.send, opts());
    const listed = await b.list();
    expect(listed[0]?.state).toBe('pending');
    const res = await b.flush();
    expect(res.sent).toBe(1);
    expect(second.calls).toHaveLength(1);
    expect(second.calls[0]!.idempotencyKey).toBe(first.calls[0]!.idempotencyKey);
    expect(second.calls[0]!.idempotencyKey).toBe(item.idempotencyKey);
    expect(await b.list()).toEqual([]);
  });

  it('clientId rewrite before sending child', async () => {
    const store = memoryOfflineStore();
    const { send, calls } = scripted(ok({ id: 'real-task-1', key: 'MICO-1' }, 201), ok({ id: 'chk-1' }, 201), ok({ id: 'real-task-1' }));
    const box = createOutbox(store, send, opts());
    await box.add({ kind: 'task.create', target: { type: 'task', id: 'c-task' }, clientId: 'c-task', payload: { title: 'Pour slab', projectId: 'p1' }, label: 'New task' });
    await box.add({ kind: 'checklist.add', target: { type: 'task', id: 'c-task' }, clientId: 'c-chk', payload: { title: 'Rebar', taskId: 'c-task' }, label: 'Checklist item' });
    await box.add(taskUpdate('c-task', { title: 'Pour slab B' }, { title: 'Pour slab' }));
    const res = await box.flush();
    expect(res.sent).toBe(3);
    expect(calls.map((c) => c.kind)).toEqual(['task.create', 'checklist.add', 'task.update']);
    expect(calls[1]!.target.id).toBe('real-task-1');
    expect((calls[1]!.payload as { taskId: string }).taskId).toBe('real-task-1');
    expect(calls[2]!.target.id).toBe('real-task-1');
    expect(await store.get('meta', 'idmap:c-task')).toBe('real-task-1');
  });

  it('idmap persisted across restart', async () => {
    const store = memoryOfflineStore();
    // The create was acknowledged in an earlier run; the child is still queued with the client id.
    await store.put('meta', 'idmap:c-task', 'real-task-9');
    const a = createOutbox(store, scripted(offline).send, opts());
    await a.add({ kind: 'comment.add', target: { type: 'task', id: 'c-task' }, clientId: 'c-com', payload: { body: 'Done', taskId: 'c-task' }, label: 'Comment' });
    const { send, calls } = scripted(ok({ id: 'com-1' }, 201));
    const b = createOutbox(store, send, opts());
    await b.flush();
    expect(calls[0]!.target.id).toBe('real-task-9');
    expect((calls[0]!.payload as { taskId: string }).taskId).toBe('real-task-9');
  });

  it('clash holds later changes to same task only', async () => {
    const store = memoryOfflineStore();
    const clash = err(409, 'EDIT_CONFLICT', 'Someone else changed this meanwhile.', {
      clashes: [{ field: 'title', mine: 'Mine', theirs: 'Theirs', changedBy: { id: 'u2', name: 'Omar' }, changedAt: '2026-12-11T10:42:00.000Z' }],
      applied: ['priority'],
    });
    const { send, calls } = scripted((item) => (item.target.id === 't1' ? clash : ok({ id: item.target.id })));
    const box = createOutbox(store, send, opts());
    const held = await box.add(taskUpdate('t1', { title: 'Mine', priority: 'HIGH' }, { title: 'Old' }));
    const later = await box.add(taskUpdate('t1', { description: 'More' }, { description: '' }));
    const other = await box.add(taskUpdate('t2', { title: 'Other' }, { title: 'O' }));
    const res = await box.flush();
    expect(res.clashes).toBe(1);
    expect(res.sent).toBe(1);
    expect(calls.map((c) => c.id)).toEqual([held.id, other.id]);
    const list = await box.list();
    const byId = new Map(list.map((i) => [i.id, i]));
    expect(byId.get(held.id)?.state).toBe('clash');
    expect(byId.get(held.id)?.clash?.clashes[0]).toMatchObject({ field: 'title', mine: 'Mine', theirs: 'Theirs', changedBy: { name: 'Omar' } });
    expect(byId.get(held.id)?.clash?.applied).toEqual(['priority']);
    expect(byId.get(later.id)?.state).toBe('pending');
    expect(byId.has(other.id)).toBe(false);
  });

  it('403 marks failed with access words', async () => {
    const store = memoryOfflineStore();
    const { send } = scripted(err(403, 'FORBIDDEN', 'You do not have permission to do that.'), err(403, 'FORBIDDEN'));
    const box = createOutbox(store, send, opts());
    const t = await box.add(taskUpdate('t1', { title: 'x' }));
    const m = await box.add({ kind: 'attendance.set', target: { type: 'meeting', id: 'm1' }, payload: { attendeeId: 'a1', attendance: 'PRESENT' }, label: 'Attendance' });
    const res = await box.flush();
    expect(res.failed).toBe(2);
    const byId = new Map((await box.list()).map((i) => [i.id, i]));
    expect(byId.get(t.id)).toMatchObject({ state: 'failed', lastError: 'You no longer have access to this task' });
    expect(byId.get(m.id)).toMatchObject({ state: 'failed', lastError: 'You no longer have access to this meeting' });
  });

  // Final review (I1): Super Urgent is for managers (v1.36.0). A change queued offline that the server refuses for
  // that reason fails cleanly with the server's own words, not "no longer have access".
  it('a Super Urgent change refused when sent fails with the rule in plain words', async () => {
    const store = memoryOfflineStore();
    const { send } = scripted(err(403, 'FORBIDDEN', 'Only managers can set Super Urgent.'));
    const box = createOutbox(store, send, opts());
    const t = await box.add(taskUpdate('t1', { priority: 'SUPER_URGENT' }, { priority: 'HIGH' }));
    const res = await box.flush();
    expect(res.failed).toBe(1);
    expect((await box.list()).find((i) => i.id === t.id)).toMatchObject({ state: 'failed', lastError: 'This change couldn’t be saved: Only managers can set Super Urgent.' });
  });

  it('404, merged task and refused changes say why in plain words', async () => {
    const store = memoryOfflineStore();
    const { send } = scripted(
      err(404, 'TASK_DELETED', 'This task was deleted.'),
      err(409, 'TASK_MERGED', 'MICO-4 was merged into MICO-143.', { details: { mainTaskId: 't143', mainKey: 'MICO-143' } }),
      err(400, 'VALIDATION', 'Title is too long.'),
      err(404, 'NOT_FOUND', 'Note not found.'),
      err(409, 'CLIENT_ID_IN_USE', 'That id was already used.'),
    );
    const box = createOutbox(store, send, opts());
    const a = await box.add(taskUpdate('t1', { title: 'a' }));
    const b = await box.add(taskUpdate('t4', { title: 'b' }));
    const c = await box.add(taskUpdate('t5', { title: 'c'.repeat(600) }));
    const d = await box.add({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', body: 'x' }, label: 'Note' });
    const e = await box.add({ kind: 'note.add', target: { type: 'meeting', id: 'm2' }, clientId: 'c-n', payload: { body: 'y' }, label: 'Note' });
    await box.flush();
    const byId = new Map((await box.list()).map((i) => [i.id, i]));
    expect(byId.get(a.id)?.lastError).toBe('This task was deleted');
    expect(byId.get(b.id)?.lastError).toBe('Merged into MICO-143');
    expect(byId.get(c.id)?.lastError).toBe('This change couldn’t be saved: Title is too long.');
    expect(byId.get(d.id)?.lastError).toBe('This note was deleted');
    expect(byId.get(e.id)?.lastError).toBe('This note was deleted');
    for (const i of byId.values()) expect(i.state).toBe('failed');
  });

  it('resolve mine resends with theirs as base', async () => {
    const store = memoryOfflineStore();
    const clash = err(409, 'EDIT_CONFLICT', 'x', {
      clashes: [{ field: 'title', mine: 'Mine', theirs: 'Theirs', changedBy: null, changedAt: null }],
      applied: ['priority'],
    });
    const { send, calls } = scripted(clash, ok({ id: 't1' }));
    const box = createOutbox(store, send, opts());
    const item = await box.add(taskUpdate('t1', { title: 'Mine', priority: 'HIGH' }, { title: 'Old', priority: 'LOW' }));
    await box.flush();
    await box.resolve(item.id, 'mine');
    const [requeued] = await box.list();
    expect(requeued?.state).toBe('pending');
    expect(requeued?.idempotencyKey).not.toBe(item.idempotencyKey);
    const res = await box.flush();
    expect(res.sent).toBe(1);
    expect(calls[1]!.base).toEqual({ title: 'Theirs' });
    // the field already saved is not sent again
    expect(calls[1]!.payload).toEqual({ title: 'Mine' });
    expect(await box.list()).toEqual([]);
  });

  it('resolve theirs drops the change; per-field choice keeps only the mine fields', async () => {
    const store = memoryOfflineStore();
    const clash = err(409, 'EDIT_CONFLICT', 'x', {
      clashes: [
        { field: 'title', mine: 'M', theirs: 'T', changedBy: null, changedAt: null },
        { field: 'description', mine: 'Md', theirs: 'Td', changedBy: null, changedAt: null },
      ],
      applied: [],
    });
    const { send, calls } = scripted(clash, clash, ok({ id: 't1' }));
    const box = createOutbox(store, send, opts());
    const one = await box.add(taskUpdate('t1', { title: 'M', description: 'Md' }, { title: 'O', description: 'Od' }));
    await box.flush();
    await box.resolve(one.id, 'theirs');
    expect(await box.list()).toEqual([]);

    const two = await box.add(taskUpdate('t1', { title: 'M', description: 'Md' }, { title: 'O', description: 'Od' }));
    await box.flush();
    await box.resolve(two.id, { title: 'mine', description: 'theirs' });
    await box.flush();
    expect(calls.at(-1)!.payload).toEqual({ title: 'M' });
    expect(calls.at(-1)!.base).toEqual({ title: 'T' });
  });

  it('resolve both adds a new note', async () => {
    const store = memoryOfflineStore();
    const clash = err(409, 'EDIT_CONFLICT', 'x', {
      clashes: [{ field: 'body', mine: '<p>Mine</p>', theirs: '<p>Theirs</p>', changedBy: { id: 'u2', name: 'Omar' }, changedAt: null }],
      applied: [],
    });
    const { send, calls } = scripted(clash, ok({ id: 'note-new' }, 201));
    const box = createOutbox(store, send, opts());
    const edit = await box.add({
      kind: 'note.edit',
      target: { type: 'note', id: 'n1' },
      payload: { meetingId: 'm1', body: '<p>Mine</p>', format: 'RICH', baseVersion: 3 },
      base: { body: '<p>Before</p>' },
      label: 'Meeting note',
    });
    await box.flush();
    await box.resolve(edit.id, 'both');
    const [added] = await box.list();
    expect(added).toMatchObject({ kind: 'note.add', state: 'pending', target: { type: 'meeting', id: 'm1' }, payload: { body: '<p>Mine</p>', format: 'RICH' } });
    expect(added!.clientId).toBeTruthy();
    expect(added!.base).toBeUndefined();
    expect((added!.payload as Record<string, unknown>).baseVersion).toBeUndefined();
    expect(added!.madeAt).toBe(edit.madeAt);
    await box.flush();
    expect(calls[1]!.kind).toBe('note.add');
    expect(await box.list()).toEqual([]);
    // 'both' is for meeting notes only
    const t = await box.add(taskUpdate('t1', { title: 'M' }, { title: 'O' }));
    const s2 = scripted(err(409, 'EDIT_CONFLICT', 'x', { clashes: [{ field: 'title', mine: 'M', theirs: 'T', changedBy: null, changedAt: null }], applied: [] }));
    const box2 = createOutbox(store, s2.send, opts());
    await box2.flush();
    await expect(box2.resolve(t.id, 'both')).rejects.toThrow();
  });

  it('set clash shape: resolve mine rebuilds the base list from theirs', async () => {
    const store = memoryOfflineStore();
    const clash = err(409, 'EDIT_CONFLICT', 'x', {
      clashes: [
        { id: 'u-omar', mine: 'add', theirs: 'remove', changedBy: null, changedAt: null },
        { id: 'u-sara', mine: 'remove', theirs: 'add', changedBy: null, changedAt: null },
      ],
      applied: ['u-layla'],
    });
    const { send, calls } = scripted(clash, ok({}));
    const box = createOutbox(store, send, opts());
    const item = await box.add({
      kind: 'assignees.merge',
      target: { type: 'task', id: 't1' },
      payload: { add: ['u-omar', 'u-layla'], remove: ['u-sara'] },
      base: ['u-omar'],
      label: 'Assignees',
    });
    await box.flush();
    const [held] = await box.list();
    expect(held!.clash!.clashes[0]).toEqual({ id: 'u-omar', mine: 'add', theirs: 'remove', changedBy: null, changedAt: null });
    await box.resolve(item.id, 'mine');
    await box.flush();
    // Omar was removed by them (not in base any more → mine adds him); Sara was added by them (in base → mine removes her).
    expect(calls[1]!.base).toEqual(['u-sara']);
  });

  it('a categories clash is resolved like assignees (Keep mine rebuilds the base from theirs)', async () => {
    const store = memoryOfflineStore();
    const clash = err(409, 'EDIT_CONFLICT', 'x', { clashes: [{ id: 'k-elec', mine: 'remove', theirs: 'add', changedBy: null, changedAt: null }], applied: ['k-civil'] });
    const { send, calls } = scripted(clash, ok({}));
    const box = createOutbox(store, send, opts());
    const item = await box.add({ kind: 'categories.merge', target: { type: 'task', id: 't1' }, payload: { add: [], remove: ['k-elec', 'k-civil'] }, base: ['k-civil'], label: 'Categories' });
    await box.flush();
    await box.resolve(item.id, 'mine');
    await box.flush();
    // The same rebuild as assignees: Electrical (they added it) joins the base, so mine takes it off.
    expect(calls[1]!.base).toEqual(['k-civil', 'k-elec']);
    expect(calls[1]!.payload).toEqual({ add: [], remove: ['k-elec'] });
  });

  it('offline pause keeps order', async () => {
    const store = memoryOfflineStore();
    const first = scripted(ok({ id: 't1' }), offline);
    const box = createOutbox(store, first.send, opts());
    const a = await box.add(taskUpdate('t1', { title: 'a' }));
    const b = await box.add(taskUpdate('t2', { title: 'b' }));
    const c = await box.add(taskUpdate('t3', { title: 'c' }));
    const res = await box.flush();
    expect(res.paused).toBe('offline');
    expect(res.sent).toBe(1);
    expect(first.calls.map((x) => x.id)).toEqual([a.id, b.id]); // stopped at b, never tried c
    const left = await box.list();
    expect(left.map((i) => i.id)).toEqual([b.id, c.id]);
    expect(left.map((i) => i.state)).toEqual(['pending', 'pending']);
    expect(left[0]!.attempts).toBe(1);
    expect(left[1]!.attempts).toBe(0);

    const second = scripted(ok({}));
    const again = createOutbox(store, second.send, opts());
    await again.flush();
    expect(second.calls.map((x) => x.id)).toEqual([b.id, c.id]);
    expect(second.calls[0]!.idempotencyKey).toBe(b.idempotencyKey);
  });

  it('pauses on 401, 429 and 503 without failing anything', async () => {
    for (const [status, reason] of [[401, 'signed-out'], [429, 'rate-limited'], [503, 'server-busy']] as const) {
      const store = memoryOfflineStore();
      const { send, calls } = scripted(err(status, 'X'));
      const box = createOutbox(store, send, opts());
      await box.add(taskUpdate('t1', { title: 'a' }));
      await box.add(taskUpdate('t2', { title: 'b' }));
      const res = await box.flush();
      expect(res.paused).toBe(reason);
      expect(calls).toHaveLength(1);
      expect((await box.list()).map((i) => i.state)).toEqual(['pending', 'pending']);
    }
  });

  it('a still-running original pauses (IDEMPOTENCY_IN_PROGRESS)', async () => {
    const { send } = scripted(err(409, 'IDEMPOTENCY_IN_PROGRESS'));
    const box = createOutbox(memoryOfflineStore(), send, opts());
    await box.add(taskUpdate('t1', { title: 'a' }));
    expect((await box.flush()).paused).toBe('still-sending');
    expect((await box.list())[0]!.state).toBe('pending');
  });

  it('5 server errors in a row mark the item failed; other targets keep flowing', async () => {
    const store = memoryOfflineStore();
    const { send, calls } = scripted((item) => (item.target.id === 't1' ? err(500, 'INTERNAL') : ok({})));
    const box = createOutbox(store, send, opts());
    const bad = await box.add(taskUpdate('t1', { title: 'a' }));
    await box.add(taskUpdate('t2', { title: 'b' }));
    await box.flush();
    expect(calls.map((c) => c.target.id)).toEqual(['t1', 't2']);
    for (let i = 0; i < 3; i++) await box.flush();
    expect((await box.list())[0]).toMatchObject({ id: bad.id, state: 'pending' });
    await box.flush();
    expect((await box.list())[0]).toMatchObject({ id: bad.id, state: 'failed', lastError: 'The server couldn’t save this. Try again later.', attempts: 5 });
  });

  it('sending items are recovered on start; retry and discard', async () => {
    const store = memoryOfflineStore();
    const base: OutboxItem = {
      id: 'x1', kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'a' }, madeAt: '2026-12-11T08:00:00.000Z',
      syncToken: null, idempotencyKey: 'k1', queuedAt: 5, attempts: 2, state: 'sending', label: 'Edit task',
    };
    await store.put('outbox', 'x1', base);
    const { send } = scripted(err(403, 'FORBIDDEN'));
    const box = createOutbox(store, send, opts());
    expect((await box.list())[0]!.state).toBe('pending');
    expect((await store.get<OutboxItem>('outbox', 'x1'))!.state).toBe('pending');
    await box.flush();
    expect((await box.list())[0]!.state).toBe('failed');
    await box.retry('x1');
    const retried = (await box.list())[0]!;
    expect(retried.state).toBe('pending');
    expect(retried.lastError).toBeUndefined();
    expect(retried.idempotencyKey).not.toBe('k1'); // the refusal is stored under the old key
    await box.discard('x1');
    expect(await box.list()).toEqual([]);
    expect(await store.get('outbox', 'x1')).toBeUndefined();
  });

  it('add records when the change was made and the sync token; subscribe hears every change', async () => {
    const store: OfflineStore = memoryOfflineStore();
    await store.put('meta', 'syncToken', 'tok-1');
    const { send } = scripted(ok({}));
    const box = createOutbox(store, send, { now: () => Date.parse('2026-12-11T07:30:00.000Z'), newId: () => `n${++seq}` });
    const heard: number[] = [];
    const stop = box.subscribe((list) => heard.push(list.length));
    const item = await box.add(taskUpdate('t1', { title: 'a' }));
    expect(item).toMatchObject({ madeAt: '2026-12-11T07:30:00.000Z', syncToken: 'tok-1', state: 'pending', attempts: 0 });
    expect(item.idempotencyKey).toBeTruthy();
    await box.flush();
    stop();
    expect(heard).toContain(1);
    expect(heard.at(-1)).toBe(0);
  });

  it('runs the old queue first and shares one flush at a time', async () => {
    const order: string[] = [];
    const send: Sender = async () => {
      order.push('new');
      return ok({});
    };
    const before = vi.fn(async () => void order.push('old'));
    const box = createOutbox(memoryOfflineStore(), send, { ...opts(), before });
    await box.add(taskUpdate('t1', { title: 'a' }));
    const [r1, r2] = await Promise.all([box.flush(), box.flush()]);
    expect(r1).toBe(r2);
    expect(before).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['old', 'new']);
  });
});

/** navigator.locks as two windows of one browser share it (exclusive, ifAvailable supported). */
function sharedLocks() {
  const held = new Set<string>();
  const waiting = new Map<string, Array<() => void>>();
  return {
    async request<T>(name: string, opts: { ifAvailable?: boolean }, cb: (lock: unknown) => Promise<T>): Promise<T> {
      if (held.has(name)) {
        if (opts.ifAvailable) return cb(null);
        await new Promise<void>((r) => waiting.set(name, [...(waiting.get(name) ?? []), r]));
      }
      held.add(name);
      try {
        return await cb({ name });
      } finally {
        held.delete(name);
        const next = waiting.get(name)?.shift();
        if (next) next();
      }
    },
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('outbox v2: two windows, discards in flight (fix round 1)', () => {
  it('a second window sees the first window’s items and never resends one already sent', async () => {
    const store = memoryOfflineStore();
    const locks = sharedLocks();
    const a = scripted(ok({}));
    const b = scripted(ok({}));
    const winA = createOutbox(store, a.send, { ...opts(), locks, lockName: 'outbox:u1' });
    const winB = createOutbox(store, b.send, { ...opts(), locks, lockName: 'outbox:u1' });
    await winB.list(); // B opened first, before the change was made in A
    const item = await winA.add(taskUpdate('t1', { title: 'a' }));
    expect((await winB.list()).map((i) => i.id)).toEqual([item.id]);
    await winA.flush();
    expect(a.calls).toHaveLength(1);
    await winB.flush();
    expect(b.calls).toHaveLength(0);
    expect(await store.all('outbox')).toEqual([]);
  });

  it('two windows flushing at once: only one sends; the other says another window is sending', async () => {
    const store = memoryOfflineStore();
    const locks = sharedLocks();
    const gate = deferred<SendResult>();
    const a = scripted(() => gate.promise);
    const b = scripted(ok({}));
    const winA = createOutbox(store, a.send, { ...opts(), locks, lockName: 'outbox:u1' });
    const winB = createOutbox(store, b.send, { ...opts(), locks, lockName: 'outbox:u1' });
    await winA.add(taskUpdate('t1', { title: 'a' }));
    const flushA = winA.flush();
    await vi.waitFor(() => expect(a.calls).toHaveLength(1));
    const resB = await winB.flush();
    expect(resB.paused).toBe('other-window');
    expect(b.calls).toHaveLength(0);
    gate.resolve(ok({}));
    expect((await flushA).sent).toBe(1);
  });

  it('e2e fix 1: the first flush while this window’s own start-up check holds the lock waits for it and sends (never “other window”)', async () => {
    const store = memoryOfflineStore();
    // Something waits from before (made in an earlier session).
    await createOutbox(store, scripted().send, { ...opts(), locks: null }).add(taskUpdate('t1', { title: 'a' }));
    const locks = sharedLocks();
    const s = scripted(ok({}));
    const box = createOutbox(store, s.send, { ...opts(), locks, lockName: 'outbox:u1' });
    box.subscribe(() => {}); // the session's first read: ensureReady takes the lock now
    const res = await box.flush();
    expect(res.paused).toBeNull();
    expect(res.sent).toBe(1);
    expect(s.calls).toHaveLength(1);
  });

  it('e2e fix 1: exclusive and flush wait for this window’s own short holds; only another window counts as busy', async () => {
    const store = memoryOfflineStore();
    const locks = sharedLocks();
    const box = createOutbox(store, scripted(ok({})).send, { ...opts(), locks, lockName: 'outbox:u1' });
    await box.list();
    const gate = deferred<string>();
    const mine = box.exclusive(() => gate.promise);
    const ran = vi.fn(async () => 'second');
    const second = box.exclusive(ran);
    const flushed = box.flush();
    gate.resolve('first');
    expect(await mine).toBe('first');
    expect(await second).toBe('second');
    expect((await flushed).paused).toBeNull();
    // Another window holding it is still busy.
    const other = createOutbox(store, scripted().send, { ...opts(), locks, lockName: 'outbox:u1' });
    const hold = deferred<void>();
    const held = other.exclusive(() => hold.promise);
    expect((await box.flush()).paused).toBe('other-window');
    expect(await box.exclusive(ran)).toBeNull();
    hold.resolve();
    await held;
  });

  it('exclusive: runs while no other window holds the lock; null (not run) while one does', async () => {
    const store = memoryOfflineStore();
    const locks = sharedLocks();
    const winA = createOutbox(store, scripted().send, { ...opts(), locks, lockName: 'outbox:u1' });
    const winB = createOutbox(store, scripted().send, { ...opts(), locks, lockName: 'outbox:u1' });
    const gate = deferred<string>();
    const inA = winA.exclusive(() => gate.promise);
    const ranB = vi.fn(async () => 'b');
    expect(await winB.exclusive(ranB)).toBeNull();
    expect(ranB).not.toHaveBeenCalled();
    gate.resolve('a');
    expect(await inA).toBe('a');
    expect(await winB.exclusive(ranB)).toBe('b');
  });

  it('a change retried or discarded in another window is not written back with its old state', async () => {
    const store = memoryOfflineStore();
    const locks = sharedLocks();
    const a = scripted(err(403, 'FORBIDDEN'), ok({}));
    const winA = createOutbox(store, a.send, { ...opts(), locks, lockName: 'outbox:u1' });
    const winB = createOutbox(store, scripted(ok({})).send, { ...opts(), locks, lockName: 'outbox:u1' });
    const item = await winA.add(taskUpdate('t1', { title: 'a' }));
    await winA.flush();
    await winB.list();
    await winB.retry(item.id); // B retries: a new key
    await winA.flush(); // A must send B's retried copy, with B's new key
    expect(a.calls).toHaveLength(2);
    expect(a.calls[1]!.idempotencyKey).not.toBe(item.idempotencyKey);
    const again = await winA.add(taskUpdate('t2', { title: 'b' }));
    await winB.discard(again.id);
    await winA.flush();
    expect(a.calls).toHaveLength(2);
  });

  it('discard while sending drops the answer instead of bringing the change back', async () => {
    const store = memoryOfflineStore();
    const gate = deferred<SendResult>();
    const { send, calls } = scripted(() => gate.promise);
    const box = createOutbox(store, send, opts());
    const item = await box.add(taskUpdate('t1', { title: 'a' }));
    const flushing = box.flush();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await box.discard(item.id);
    gate.resolve(err(403, 'FORBIDDEN'));
    await flushing;
    expect(await box.list()).toEqual([]);
    expect(await store.get('outbox', item.id)).toBeUndefined();
  });

  it('a discard asked for while sending, then the app closed: gone on next start', async () => {
    const store = memoryOfflineStore();
    const { send, calls } = scripted(() => new Promise<SendResult>(() => {}));
    const box = createOutbox(store, send, opts());
    const item = await box.add(taskUpdate('t1', { title: 'a' }));
    void box.flush();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await box.discard(item.id);
    const next = scripted(ok({}));
    const restarted = createOutbox(store, next.send, opts());
    expect(await restarted.list()).toEqual([]);
    await restarted.flush();
    expect(next.calls).toHaveLength(0);
  });

  it('creates need a client id', async () => {
    const box = createOutbox(memoryOfflineStore(), scripted(ok({})).send, opts());
    for (const kind of ['task.create', 'checklist.add', 'comment.add', 'note.add', 'actionItem.add'] as const) {
      await expect(box.add({ kind, target: { type: 'task', id: 't1' }, payload: {}, label: 'x' })).rejects.toThrow();
    }
  });

  it('retry is for failed changes only (a clash is settled with resolve)', async () => {
    const clash = err(409, 'EDIT_CONFLICT', 'x', { clashes: [{ field: 'title', mine: 'M', theirs: 'T', changedBy: null, changedAt: null }], applied: [] });
    const box = createOutbox(memoryOfflineStore(), scripted(clash).send, opts());
    const item = await box.add(taskUpdate('t1', { title: 'M' }, { title: 'O' }));
    await box.flush();
    await box.retry(item.id);
    expect((await box.list())[0]).toMatchObject({ state: 'clash', idempotencyKey: item.idempotencyKey });
  });

  it('a note body kept as theirs drops its format too', async () => {
    const clash = err(409, 'EDIT_CONFLICT', 'x', {
      clashes: [
        { field: 'body', mine: 'M', theirs: 'T', changedBy: null, changedAt: null },
        { field: 'type', mine: 'DECISION', theirs: 'NOTE', changedBy: null, changedAt: null },
      ],
      applied: [],
    });
    const { send, calls } = scripted(clash, ok({}));
    const box = createOutbox(memoryOfflineStore(), send, opts());
    const item = await box.add({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', body: 'M', format: 'RICH', type: 'DECISION' }, base: { body: 'B', type: 'NOTE' }, label: 'Note' });
    await box.flush();
    await box.resolve(item.id, { body: 'theirs', type: 'mine' });
    await box.flush();
    expect(calls[1]!.payload).toEqual({ meetingId: 'm1', type: 'DECISION' });
  });

  it('502 and 504 pause like 503 and reset the server-error count', async () => {
    for (const status of [502, 504]) {
      const { send, calls } = scripted(err(500, 'X'), err(status, 'X'));
      const box = createOutbox(memoryOfflineStore(), send, opts());
      await box.add(taskUpdate('t1', { title: 'a' }));
      await box.add(taskUpdate('t2', { title: 'b' }));
      await box.flush(); // t1: 500 (skipped), t2: 502/504 → pause
      const res = await box.flush(); // t1: 502/504 → pause
      expect(res.paused).toBe('server-busy');
      expect(calls).toHaveLength(3);
      const list = await box.list();
      expect(list.map((i) => i.state)).toEqual(['pending', 'pending']);
      expect(list[0]!.serverErrors ?? 0).toBe(0);
    }
  });

  it('VERSION_CONFLICT is tried again, and counts toward the five', async () => {
    const { send } = scripted(err(409, 'VERSION_CONFLICT', 'Changed meanwhile'));
    const box = createOutbox(memoryOfflineStore(), send, opts());
    await box.add(taskUpdate('t1', { title: 'a' }));
    await box.flush();
    expect((await box.list())[0]).toMatchObject({ state: 'pending', serverErrors: 1 });
    for (let i = 0; i < 4; i++) await box.flush();
    expect((await box.list())[0]).toMatchObject({ state: 'failed', lastError: 'The server couldn’t save this. Try again later.' });
  });

  it('a store that fails to read once is read again next time', async () => {
    const store = memoryOfflineStore();
    const realAll = store.all.bind(store);
    let fail = true;
    store.all = (async (name: Parameters<OfflineStore['all']>[0]) => {
      if (fail) {
        fail = false;
        throw new Error('IDB hiccup');
      }
      return realAll(name);
    }) as OfflineStore['all'];
    const box = createOutbox(store, scripted(ok({})).send, opts());
    await expect(box.list()).rejects.toThrow('IDB hiccup');
    expect(await box.list()).toEqual([]);
  });
});

describe('outbox v2: one waiting change folded into (Task 12)', () => {
  const noteEdit = (payload: Record<string, unknown>, base: Record<string, unknown>, extra: Partial<NewOutboxItem> = {}): NewOutboxItem => ({
    kind: 'note.edit',
    target: { type: 'note', id: 'n1' },
    payload: { meetingId: 'm1', ...payload },
    base,
    label: 'Note',
    ...extra,
  });
  const isNote = (it: OutboxItem) => it.kind === 'note.edit' && it.target.id === 'n1';

  it('amend folds a change into the waiting one: same item, key and place; the newest time and label', async () => {
    const box = createOutbox(memoryOfflineStore(), scripted(ok()).send, opts());
    const first = await box.add(noteEdit({ body: '<p>A</p>', baseVersion: 3 }, { body: '<p>Was</p>' }));
    const heard = vi.fn();
    box.subscribe(heard);
    const folded = await box.amend(isNote, (old) => ({ payload: { ...(old.payload as object), body: '<p>AB</p>' }, base: old.base, label: 'Note again' }));
    expect(folded).toMatchObject({ id: first.id, idempotencyKey: first.idempotencyKey, queuedAt: first.queuedAt, label: 'Note again', payload: { body: '<p>AB</p>', baseVersion: 3 }, base: { body: '<p>Was</p>' } });
    // An edit's time is its latest save (fix round 1, minor 4).
    expect(Date.parse(folded!.madeAt)).toBeGreaterThan(Date.parse(first.madeAt));
    // Counted, so the sync kicks a flush as it does for a new change (fix round 2).
    expect(folded!.folds).toBe(1);
    const list = await box.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.payload).toEqual({ meetingId: 'm1', body: '<p>AB</p>', baseVersion: 3 });
    await vi.waitFor(() => expect(heard.mock.calls.at(-1)?.[0][0].payload.body).toBe('<p>AB</p>'));
  });

  it('a create folded into keeps the time it was made', async () => {
    const box = createOutbox(memoryOfflineStore(), scripted(ok()).send, opts());
    const made = await box.add({ kind: 'note.add', target: { type: 'meeting', id: 'm1' }, payload: { body: 'a' }, clientId: 'cN', label: 'n' });
    const folded = await box.amend((i) => i.clientId === 'cN', (old) => ({ payload: { ...(old.payload as object), body: 'ab' } }));
    expect(folded!.madeAt).toBe(made.madeAt);
  });

  it('nothing waiting, or the last one for it is already sending / held / failed: null (a new item is added instead)', async () => {
    const store = memoryOfflineStore();
    const box = createOutbox(store, scripted(err(409, 'EDIT_CONFLICT', 'Clash', { clashes: [{ field: 'body', mine: 'a', theirs: 'b' }], applied: [] })).send, opts());
    expect(await box.amend(isNote, (old) => ({ payload: old.payload }))).toBeNull();
    const it1 = await box.add(noteEdit({ body: 'a' }, { body: 'x' }));
    await box.flush();
    expect((await box.list())[0]!.state).toBe('clash');
    expect(await box.amend(isNote, (old) => ({ payload: old.payload }))).toBeNull();
    await store.put('outbox', it1.id, { ...(await store.get<OutboxItem>('outbox', it1.id))!, state: 'sending' });
    expect(await box.amend(isNote, (old) => ({ payload: old.payload }))).toBeNull();
  });

  it('a fold into a paused, attempted item ends up as a new item (its first send may have reached the server)', async () => {
    const box = createOutbox(memoryOfflineStore(), scripted(offline).send, opts());
    await box.add(noteEdit({ body: 'first' }, { body: 'x' }));
    await box.flush();
    const [paused] = await box.list();
    expect(paused).toMatchObject({ state: 'pending', attempts: 1 });
    expect(await box.amend(isNote, (old) => ({ payload: { ...(old.payload as object), body: 'second' } }))).toBeNull();
  });

  it('an item queued after its online try failed for want of a connection is never folded into', async () => {
    const box = createOutbox(memoryOfflineStore(), scripted(ok()).send, opts());
    await box.add(noteEdit({ body: 'first' }, { body: 'x' }, { triedOnline: true }));
    expect((await box.list())[0]!.triedOnline).toBe(true);
    expect(await box.amend(isNote, (old) => ({ payload: old.payload }))).toBeNull();
  });

  it('a fold during sendOne keeps the new text (as a second item)', async () => {
    const store = memoryOfflineStore();
    let during: OutboxItem | null | undefined;
    const ref: { box?: ReturnType<typeof createOutbox> } = {};
    const s = scripted(async () => {
      if (during === undefined) {
        // The person saves again while the first save is on its way.
        during = await ref.box!.amend(isNote, (old) => ({ payload: { ...(old.payload as object), body: 'second' } }));
        if (!during) await ref.box!.add(noteEdit({ body: 'second' }, { body: 'first' }));
      }
      return ok({ id: 'n1', body: 'first', version: 4 });
    });
    const box = (ref.box = createOutbox(store, s.send, { ...opts(), locks: null }));
    // A change of another thing goes first: the note's save still waits (pending) while it is on its way.
    await box.add({ kind: 'task.update', target: { type: 'task', id: 't9' }, payload: { body: 'task' }, label: 't' });
    await box.add(noteEdit({ body: 'first' }, { body: 'x' }));
    await box.flush();
    expect(during).toBeNull();
    expect(s.calls.map((c) => (c.payload as { body: string }).body)).toEqual(['task', 'first', 'second']);
  });

  it('another window flushing holds the lock: no fold (a new item is added)', async () => {
    const store = memoryOfflineStore();
    const locks = sharedLocks();
    const gate = deferred<SendResult>();
    const winA = createOutbox(store, async () => gate.promise, { ...opts(), locks, lockName: 'outbox:u1' });
    const winB = createOutbox(store, scripted(ok()).send, { ...opts(), locks, lockName: 'outbox:u1' });
    await winA.add({ kind: 'task.update', target: { type: 'task', id: 't9' }, payload: { title: 'x' }, label: 't' });
    await winA.add(noteEdit({ body: 'first' }, { body: 'x' }));
    const flushing = winA.flush();
    await vi.waitFor(async () => expect((await winB.list()).some((i) => i.state === 'sending')).toBe(true));
    expect(await winB.amend(isNote, (old) => ({ payload: old.payload }))).toBeNull();
    gate.resolve(ok());
    await flushing;
  });

  it('a sent edit re-bases the same note’s next change on its answer: the body as the server cleaned it — no clash with my own save', async () => {
    // The server: its version and body; a change made against an older version is checked field by field.
    let stored = { id: 'n1', body: '<p>Was</p>', bodyFormat: 'RICH', version: 3 };
    const s = scripted((item) => {
      const p = item.payload as { body: string; baseVersion?: number };
      const base = item.base as { body?: string };
      if (p.baseVersion !== stored.version && base.body !== undefined && base.body !== stored.body) {
        return err(409, 'EDIT_CONFLICT', 'Clash', { clashes: [{ field: 'body', mine: p.body, theirs: stored.body }], applied: [] });
      }
      // The cleaner rewrites the HTML it keeps.
      stored = { ...stored, body: `${p.body.replace(/&nbsp;/g, ' ')}<p></p>`.replace('<p></p>', ''), version: stored.version + 1 };
      stored = { ...stored, body: stored.body.replace('<p>', '<p class="x">') };
      return ok(stored);
    });
    const box = createOutbox(memoryOfflineStore(), s.send, opts());
    await box.add(noteEdit({ body: '<p>A&nbsp;B</p>', format: 'RICH', baseVersion: 3 }, { body: '<p>Was</p>', format: 'RICH' }));
    // The second save could not fold (the first was tried): its base is my first save as the screen showed it.
    await box.add(noteEdit({ body: '<p>A B C</p>', format: 'RICH', baseVersion: 3 }, { body: '<p>A&nbsp;B</p>', format: 'RICH' }));
    const r = await box.flush();
    expect(r).toMatchObject({ sent: 2, clashes: 0 });
    // Only the base fields that were what I sent move to the answer; the version stays as I saw it (fix round 2).
    expect(s.calls[1]).toMatchObject({ payload: { baseVersion: 3 }, base: { body: '<p class="x">A B</p>', format: 'RICH' } });
  });

  it('a sent note made offline re-bases a later edit of it (its real id and cleaned body)', async () => {
    const s = scripted(ok({ id: 'n-real', body: '<p class="x">Hi</p>', bodyFormat: 'RICH', version: 0 }), ok({}));
    const box = createOutbox(memoryOfflineStore(), s.send, opts());
    await box.add({ kind: 'note.add', target: { type: 'meeting', id: 'm1' }, payload: { body: '<p>Hi</p>', format: 'RICH' }, clientId: 'cN', label: 'n' });
    await box.add({ kind: 'note.edit', target: { type: 'note', id: 'cN' }, payload: { meetingId: 'm1', body: '<p>Hi all</p>', format: 'RICH' }, base: { body: '<p>Hi</p>', format: 'RICH' }, label: 'e' });
    await box.flush();
    expect(s.calls[1]).toMatchObject({ target: { id: 'n-real' }, base: { body: '<p class="x">Hi</p>' } });
    expect(s.calls[1]!.payload).not.toHaveProperty('baseVersion');
  });

  /** The server's check: the version I saw, else field by field for the fields both in base and in the change. */
  function server(row: Record<string, unknown>) {
    let stored = { ...row };
    const send = (item: OutboxItem): SendResult => {
      const { baseVersion, ...rest } = item.payload as Record<string, unknown>;
      const p = Object.fromEntries(Object.entries(rest).filter(([f]) => f !== 'meetingId'));
      const base = (item.base ?? {}) as Record<string, unknown>;
      if (baseVersion !== stored.version) {
        const clashes = Object.keys(p).filter((f) => f in base && JSON.stringify(base[f]) !== JSON.stringify(stored[f]));
        if (clashes.length) return err(409, 'EDIT_CONFLICT', 'Clash', { clashes: clashes.map((field) => ({ field, mine: p[field], theirs: stored[field] })), applied: [] });
      }
      stored = { ...stored, ...p, version: (stored.version as number) + 1 };
      return ok(stored);
    };
    return { send, colleague: (p: Record<string, unknown>) => (stored = { ...stored, ...p, version: (stored.version as number) + 1 }), now: () => stored };
  }

  it('a star sent first does not lift my queued body edit past a colleague’s body change: it comes back as a clash (fix round 2)', async () => {
    const srv = server({ id: 'n1', body: 'Was', highlighted: false, version: 3 });
    const s = scripted((item) => srv.send(item));
    const box = createOutbox(memoryOfflineStore(), s.send, opts());
    await box.add(noteEdit({ highlighted: true, baseVersion: 3 }, { highlighted: false }, { triedOnline: true }));
    srv.colleague({ body: 'Theirs' });
    await box.add(noteEdit({ body: 'Mine', baseVersion: 3 }, { body: 'Was' }));
    const r = await box.flush();
    expect(r).toMatchObject({ sent: 1, clashes: 1 });
    expect(srv.now().body).toBe('Theirs');
    expect((await box.list())[0]).toMatchObject({ state: 'clash', payload: { body: 'Mine' } });
  });

  it('an action item: my status sent first does not lift my queued description past a colleague’s (fix round 2)', async () => {
    const srv = server({ id: 'a1', status: 'OPEN', description: 'Crane', version: 2 });
    const s = scripted((item) => srv.send(item));
    const box = createOutbox(memoryOfflineStore(), s.send, opts());
    const upd = (payload: Record<string, unknown>, base: Record<string, unknown>): NewOutboxItem => ({ kind: 'actionItem.update', target: { type: 'actionItem', id: 'a1' }, payload: { meetingId: 'm1', ...payload, baseVersion: 2 }, base, label: 'a', triedOnline: true });
    await box.add(upd({ status: 'COMPLETED' }, { status: 'OPEN' }));
    srv.colleague({ description: 'Crane hire' });
    await box.add(upd({ description: 'Crane booked' }, { description: 'Crane' }));
    const r = await box.flush();
    expect(r).toMatchObject({ sent: 1, clashes: 1 });
    expect(srv.now()).toMatchObject({ status: 'COMPLETED', description: 'Crane hire' });
  });
});
