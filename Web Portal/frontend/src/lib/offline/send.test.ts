import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, SessionChangedError, type RawRequester, type RawRequestOptions } from '../api-client';
import { memoryOfflineStore } from './db';
import type { OutboxItem } from './outbox';
import { createSender, offlineHeaders, requestFor } from './send';

const item = (over: Partial<OutboxItem> = {}): OutboxItem => ({
  id: 'o1',
  kind: 'task.update',
  target: { type: 'task', id: 't1' },
  payload: { title: 'New' },
  base: { title: 'Old' },
  madeAt: '2026-12-11T07:30:00.000Z',
  syncToken: 'sync-tok',
  idempotencyKey: 'key-1',
  queuedAt: 1,
  attempts: 1,
  state: 'sending',
  label: 'Edit task',
  ...over,
});

function fakeRaw(answer: { status: number; text: string; headers?: Record<string, string> } | Error) {
  const calls: Array<{ method: string; path: string; opts: RawRequestOptions }> = [];
  const client: RawRequester = {
    raw: async (method, path, opts = {}) => {
      calls.push({ method, path, opts });
      if (answer instanceof Error) throw answer;
      return { status: answer.status, text: answer.text, headers: answer.headers ?? {} };
    },
  };
  return { client, calls };
}

describe('offline sender', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the offline headers', () => {
    expect(offlineHeaders(item({ clientId: 'c-1' }))).toEqual({
      'Idempotency-Key': 'key-1',
      'X-Offline-Change': '1',
      'X-Made-At': '2026-12-11T07:30:00.000Z',
      'X-Sync-Token': 'sync-tok',
      'X-Client-Id': 'c-1',
    });
    const bare = offlineHeaders(item({ syncToken: null }));
    expect(bare).not.toHaveProperty('X-Sync-Token');
    expect(bare).not.toHaveProperty('X-Client-Id');
  });

  it('routes every kind to its endpoint', () => {
    const r = (over: Partial<OutboxItem>) => requestFor(item({ base: undefined, ...over }));
    expect(r({ kind: 'task.create', target: { type: 'task', id: 'c-t' }, payload: { title: 'A' } })).toEqual({ method: 'POST', path: '/tasks', body: { title: 'A' } });
    expect(r({ kind: 'task.update', base: { title: 'Old' } })).toEqual({ method: 'PUT', path: '/tasks/t1', body: { title: 'New', base: { title: 'Old' } } });
    expect(r({ kind: 'task.move', payload: { columnId: 'col2' } })).toEqual({ method: 'PATCH', path: '/tasks/t1/move', body: { columnId: 'col2' } });
    expect(r({ kind: 'checklist.add', payload: { title: 'x', taskId: 't1' } })).toEqual({ method: 'POST', path: '/tasks/t1/checklist', body: { title: 'x' } });
    expect(r({ kind: 'checklist.update', target: { type: 'checklistItem', id: 'ci1' }, payload: { done: true }, base: { done: false } })).toEqual({ method: 'PUT', path: '/checklist/ci1', body: { done: true, base: { done: false } } });
    expect(r({ kind: 'checklist.remove', target: { type: 'checklistItem', id: 'ci1' }, payload: {} })).toEqual({ method: 'DELETE', path: '/checklist/ci1' });
    expect(r({ kind: 'comment.add', payload: { body: 'hi', taskId: 't1' } })).toEqual({ method: 'POST', path: '/tasks/t1/comments', body: { body: 'hi' } });
    expect(r({ kind: 'comment.edit', target: { type: 'comment', id: 'cm1' }, payload: { body: 'hi2' } })).toEqual({ method: 'PUT', path: '/comments/cm1', body: { body: 'hi2' } });
    expect(r({ kind: 'assignees.merge', payload: { add: ['u1'], remove: [] }, base: ['u2'] })).toEqual({ method: 'POST', path: '/tasks/t1/assignees/merge', body: { add: ['u1'], remove: [], base: ['u2'] } });
    expect(r({ kind: 'tags.merge', payload: { add: ['Urgent'], remove: [] }, base: [] })).toEqual({ method: 'POST', path: '/tasks/t1/tags/merge', body: { add: ['Urgent'], remove: [], base: [] } });
    expect(r({ kind: 'categories.merge', payload: { add: ['k2'], remove: ['k1'] }, base: ['k1'] })).toEqual({ method: 'POST', path: '/tasks/t1/categories/merge', body: { add: ['k2'], remove: ['k1'], base: ['k1'] } });
    // An older queued categories.set (the whole set, no base): through the merge, base null = no clash check.
    expect(r({ kind: 'categories.set', payload: { categoryIds: ['k1', 'k2'] } })).toEqual({ method: 'POST', path: '/tasks/t1/categories/merge', body: { add: ['k1', 'k2'], remove: [], base: null } });
    expect(r({ kind: 'note.add', target: { type: 'meeting', id: 'm1' }, payload: { body: 'n', meetingId: 'm1' } })).toEqual({ method: 'POST', path: '/meetings/m1/notes', body: { body: 'n' } });
    expect(r({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', body: 'n2', baseVersion: 3 }, base: { body: 'n' } })).toEqual({ method: 'PATCH', path: '/meetings/m1/notes/n1', body: { body: 'n2', baseVersion: 3, base: { body: 'n' } } });
    expect(r({ kind: 'actionItem.add', target: { type: 'meeting', id: 'm1' }, payload: { description: 'd' } })).toEqual({ method: 'POST', path: '/meetings/m1/action-items', body: { description: 'd' } });
    expect(r({ kind: 'actionItem.update', target: { type: 'actionItem', id: 'ai1' }, payload: { status: 'DONE', baseVersion: 2 } })).toEqual({ method: 'PATCH', path: '/action-items/ai1', body: { status: 'DONE', baseVersion: 2 } });
    expect(r({ kind: 'attendance.set', target: { type: 'meeting', id: 'm1' }, payload: { attendeeId: 'at1', attendance: 'PRESENT' }, base: { attendance: 'ABSENT' } })).toEqual({ method: 'PATCH', path: '/meetings/m1/attendees/at1', body: { attendance: 'PRESENT', base: { attendance: 'ABSENT' } } });
    expect(r({ kind: 'file.upload', payload: { name: 'site.jpg' }, blobIds: ['b1'] })).toEqual({ method: 'POST', path: '/tasks/t1/attachments', upload: true });
    // Files on meetings (12 Dec 2026): a file on a meeting note goes to the note, under its meeting.
    expect(r({ kind: 'noteFile.upload', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', name: 'site.jpg' }, blobIds: ['b1'] })).toEqual({ method: 'POST', path: '/meetings/m1/notes/n1/files', upload: true });
    expect(() => r({ kind: 'noteFile.upload', target: { type: 'note', id: 'n1' }, payload: { name: 'site.jpg' }, blobIds: ['b1'] })).toThrow();
    expect(() => r({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { body: 'x' } })).toThrow();
  });

  it('ids in paths are escaped', () => {
    expect(requestFor(item({ target: { type: 'task', id: 'a/b' } })).path).toBe('/tasks/a%2Fb');
  });

  it('normalises an answer: status, parsed body, headers', async () => {
    const { client, calls } = fakeRaw({ status: 409, text: '{"error":{"code":"EDIT_CONFLICT","clashes":[],"applied":[]}}', headers: { 'idempotent-replay': 'true' } });
    const send = createSender(client);
    const res = await send(item({ clientId: 'c-9' }));
    expect(res).toEqual({ status: 409, body: { error: { code: 'EDIT_CONFLICT', clashes: [], applied: [] } }, headers: { 'idempotent-replay': 'true' } });
    expect(calls[0]).toMatchObject({ method: 'PUT', path: '/tasks/t1', opts: { body: { title: 'New', base: { title: 'Old' } } } });
    expect(calls[0]!.opts.headers).toMatchObject({ 'Idempotency-Key': 'key-1', 'X-Offline-Change': '1', 'X-Client-Id': 'c-9' });
  });

  it('a non-JSON body comes back as text; empty as null', async () => {
    expect((await createSender(fakeRaw({ status: 502, text: '<html>Bad gateway</html>' }).client)(item())).body).toBe('<html>Bad gateway</html>');
    expect((await createSender(fakeRaw({ status: 204, text: '' }).client)(item())).body).toBeNull();
  });

  it('no connection is a network failure; someone else signed in is a 401', async () => {
    expect(await createSender(fakeRaw(new TypeError('Failed to fetch')).client)(item())).toMatchObject({ status: 0, network: true });
    expect(await createSender(fakeRaw(new SessionChangedError()).client)(item())).toMatchObject({ status: 401, body: { error: { code: 'SESSION_CHANGED' } } });
  });

  it('a file upload sends the saved file as multipart', async () => {
    const store = memoryOfflineStore();
    await store.put('blobs', 'b1', new Blob(['jpeg'], { type: 'image/jpeg' }));
    const { client, calls } = fakeRaw({ status: 201, text: '{"data":{"id":"att1"}}' });
    const res = await createSender(client, { blobs: store })(item({ kind: 'file.upload', payload: { name: 'site.jpg' }, blobIds: ['b1'], base: undefined }));
    expect(res.status).toBe(201);
    const form = calls[0]!.opts.form!;
    expect(form).toBeInstanceOf(FormData);
    const file = form.get('file') as File;
    expect(file.name).toBe('site.jpg');
    expect(calls[0]!.path).toBe('/tasks/t1/attachments');
  });

  it('a file whose saved copy is gone is refused, not sent', async () => {
    const { client, calls } = fakeRaw({ status: 201, text: '{}' });
    const res = await createSender(client, { blobs: memoryOfflineStore() })(item({ kind: 'file.upload', payload: { name: 'x.jpg' }, blobIds: ['gone'] }));
    expect(calls).toHaveLength(0);
    expect(res).toMatchObject({ status: 422, body: { error: { code: 'FILE_MISSING' } } });
  });

  it('the API client raw request: auth and company headers, never throws on a refusal', async () => {
    const fetchMock = vi.fn(async () => new Response('{"error":{"code":"FORBIDDEN","message":"No"}}', { status: 403, headers: { 'Content-Type': 'application/json', 'Idempotent-Replay': 'true' } }));
    vi.stubGlobal('fetch', fetchMock);
    const api = createApiClient({ baseUrl: 'http://api.test/v1', getToken: () => 'tok', getHeaders: () => ({ 'X-Company-Id': 'co1' }), networkRetry: false });
    const answer = await api.raw('PUT', '/tasks/t1', { body: { title: 'x' }, headers: { 'Idempotency-Key': 'k' } });
    expect(answer.status).toBe(403);
    expect(answer.text).toContain('FORBIDDEN');
    expect(answer.headers['idempotent-replay']).toBe('true');
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'X-Company-Id': 'co1', 'Idempotency-Key': 'k', 'Content-Type': 'application/json' });
    expect(init.body).toBe('{"title":"x"}');
  });
});
