import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { RawRequester, RawRequestOptions } from '../api-client';
import { memoryOfflineStore, type OfflineStore } from './db';
import { createOutbox, type Outbox } from './outbox';
import { createSender } from './send';
import { followOutbox } from './follow';

// Files on meetings (owner, 12 Dec 2026): a photo or file added to a meeting note in the installed app without a
// connection goes through the same outbox as a task's files — kept on the device, shown at once "Waiting to upload",
// uploaded once when the connection returns.
const env = vi.hoisted(() => ({
  mode: 'installed' as 'installed' | 'tab',
  online: false,
  session: null as null | { userId: string; outbox: Outbox; qc: QueryClient; store?: OfflineStore },
}));
vi.mock('./mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('./sync', () => ({ currentOfflineSession: () => env.session }));

import { uploadNoteFileOrQueue } from './blobs';

type Call = { method: string; path: string; opts: RawRequestOptions };
function fakeServer(answers: Array<'lost' | { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const client: RawRequester = {
    raw: async (method, path, opts = {}) => {
      const next = answers.shift() ?? { status: 500, body: {} };
      calls.push({ method, path, opts });
      if (next === 'lost') throw new TypeError('Failed to fetch');
      return { status: next.status, text: JSON.stringify(next.body), headers: {} };
    },
  };
  return { client, calls };
}

const photo = (name = 'site.png', bytes = 64) => new File([new Uint8Array(bytes).fill(7)], name, { type: 'image/png' });
const SERVER_ROW = { id: 'mf-1', noteId: 'n1', meetingId: 'm1', uploadedById: 'u1', filename: 'site.png', mimeType: 'image/png', sizeBytes: 64, url: '/uploads/mf-1.png', createdAt: '2026-12-12T09:00:00.000Z' };

let store: OfflineStore;
let qc: QueryClient;
function session(server: ReturnType<typeof fakeServer>) {
  const outbox = createOutbox(store, createSender(server.client, { blobs: store }), { locks: null });
  env.session = { userId: 'u1', outbox, qc, store };
  return outbox;
}

beforeEach(() => {
  env.mode = 'installed';
  env.online = false;
  store = memoryOfflineStore();
  qc = new QueryClient();
  qc.setQueryData(['meeting', 'm1'], { id: 'm1', title: 'Contoso site meeting' });
  qc.setQueryData(['meeting', 'm1', 'files'], []);
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => env.online });
});
afterEach(() => {
  env.session = null;
  vi.restoreAllMocks();
});

describe('meeting note files offline', () => {
  it('kept on the device, queued for the note, and listed at once as waiting', async () => {
    const outbox = session(fakeServer([]));
    const online = vi.fn();
    expect(await uploadNoteFileOrQueue('m1', 'n1', photo(), online)).toBe('queued');
    expect(online).not.toHaveBeenCalled();
    const [item] = await outbox.list();
    expect(item).toMatchObject({
      kind: 'noteFile.upload',
      target: { type: 'note', id: 'n1' },
      payload: { meetingId: 'm1', name: 'site.png', mimeType: 'image/png', sizeBytes: 64 },
      label: 'Contoso site meeting: attached “site.png”',
    });
    expect(item!.blobIds).toHaveLength(1);
    const rows = qc.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'files'])!;
    expect(rows).toEqual([expect.objectContaining({ id: item!.clientId, noteId: 'n1', meetingId: 'm1', filename: 'site.png', offlinePending: true, localBlobId: item!.blobIds![0] })]);
  });

  it('uploaded once to the note when the connection returns; the waiting row becomes the server’s file, its saved copy goes', async () => {
    const server = fakeServer(['lost', { status: 201, body: { data: SERVER_ROW } }]);
    const outbox = session(server);
    const stop = followOutbox(qc, outbox, { meId: 'u1' });
    await uploadNoteFileOrQueue('m1', 'n1', photo(), vi.fn());
    const [item] = await outbox.list();
    env.online = true;
    await outbox.flush();
    await outbox.flush();
    expect(server.calls).toHaveLength(2);
    for (const c of server.calls) {
      expect(c).toMatchObject({ method: 'POST', path: '/meetings/m1/notes/n1/files' });
      expect(c.opts.headers).toMatchObject({ 'Idempotency-Key': item!.idempotencyKey, 'X-Client-Id': item!.clientId });
      expect((c.opts.form!.get('file') as File).name).toBe('site.png');
    }
    expect(await outbox.list()).toEqual([]);
    expect(await store.all('blobs')).toEqual([]);
    expect(qc.getQueryData(['meeting', 'm1', 'files'])).toEqual([SERVER_ROW]);
    stop();
  });

  it('discarded: its saved copy and its waiting row go', async () => {
    const outbox = session(fakeServer([]));
    const stop = followOutbox(qc, outbox, { meId: 'u1' });
    await uploadNoteFileOrQueue('m1', 'n1', photo(), vi.fn());
    const [item] = await outbox.list();
    await outbox.discard(item!.id);
    expect(await store.all('blobs')).toEqual([]);
    expect(qc.getQueryData(['meeting', 'm1', 'files'])).toEqual([]);
    stop();
  });

  it('online in the installed app: uploaded at once with the ids a kept copy would use', async () => {
    env.online = true;
    session(fakeServer([]));
    const online = vi.fn(async () => SERVER_ROW);
    expect(await uploadNoteFileOrQueue('m1', 'n1', photo(), online)).toEqual(SERVER_ROW);
    expect((online.mock.calls[0] as unknown[])[0]).toMatchObject({ clientId: expect.any(String), idempotencyKey: expect.any(String) });
  });

  it('a normal browser tab uploads exactly as before (nothing kept)', async () => {
    env.mode = 'tab';
    const online = vi.fn(async () => SERVER_ROW);
    expect(await uploadNoteFileOrQueue('m1', 'n1', photo(), online)).toEqual(SERVER_ROW);
    expect(online).toHaveBeenCalledWith();
  });
});
