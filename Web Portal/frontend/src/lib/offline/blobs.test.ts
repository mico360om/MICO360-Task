import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { RawRequester, RawRequestOptions } from '../api-client';
import { ApiError } from '../api-client';
import { memoryOfflineStore, type OfflineStore } from './db';
import { createOutbox, type Outbox } from './outbox';
import { createSender } from './send';
import { followOutbox } from './follow';

// Offline app (Task 13): photos and files attached in the installed app without a connection.
const env = vi.hoisted(() => ({
  mode: 'installed' as 'installed' | 'tab',
  online: false,
  session: null as null | { userId: string; outbox: Outbox; qc: QueryClient; store?: OfflineStore },
}));
vi.mock('./mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('./sync', () => ({ currentOfflineSession: () => env.session }));

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ALLOWED_FILE_TYPES,
  fileTypeRefused,
  SHRINK_FROM_BYTES,
  FILE_TOO_LARGE,
  MAX_FILE_BYTES,
  NO_SPACE_FOR_FILE,
  OfflineFileError,
  readBlob,
  saveBlob,
  shrinkPicture,
  uploadOrQueue,
  type PictureTools,
} from './blobs';

type Call = { method: string; path: string; opts: RawRequestOptions };

/** The server: answers each upload in turn ('lost' = it got there, its answer never came back). */
function fakeServer(answers: Array<'lost' | 'offline' | { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const client: RawRequester = {
    raw: async (method, path, opts = {}) => {
      const next = answers.shift() ?? { status: 500, body: {} };
      if (next === 'offline') throw new TypeError('Failed to fetch');
      calls.push({ method, path, opts });
      if (next === 'lost') throw new TypeError('Failed to fetch');
      return { status: next.status, text: JSON.stringify(next.body), headers: {} };
    },
  };
  return { client, calls };
}

const photo = (name = 'site.png', bytes = 64) => new File([new Uint8Array(bytes).fill(7)], name, { type: 'image/png' });
const SERVER_ROW = { id: 'att-1', taskId: 't1', uploadedById: 'u1', filename: 'site.png', mimeType: 'image/png', sizeBytes: 64, url: '/uploads/att-1.png', createdAt: '2026-12-11T09:00:00.000Z' };

let store: OfflineStore;
let qc: QueryClient;

function session(sender: ReturnType<typeof fakeServer>) {
  const outbox = createOutbox(store, createSender(sender.client, { blobs: store }), { locks: null });
  env.session = { userId: 'u1', outbox, qc, store };
  return outbox;
}

beforeEach(() => {
  env.mode = 'installed';
  env.online = false;
  store = memoryOfflineStore();
  qc = new QueryClient();
  qc.setQueryData(['task', 't1'], { id: 't1', key: 'ACME-7', title: 'Site visit' });
  qc.setQueryData(['attachments', 't1'], []);
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => env.online });
});
afterEach(() => {
  env.session = null;
  vi.restoreAllMocks();
});

describe('photos and files offline', () => {
  it('photo offline stored and listed', async () => {
    const outbox = session(fakeServer([]));
    const online = vi.fn();
    expect(await uploadOrQueue('t1', photo(), online)).toBe('queued');
    expect(online).not.toHaveBeenCalled();
    // Kept on the device…
    const blobs = await store.all<{ blob: Blob; name: string }>('blobs');
    expect(blobs).toHaveLength(1);
    expect(blobs[0]!.blob).toBeInstanceOf(Blob);
    expect(blobs[0]!.name).toBe('site.png');
    // …waiting to upload, with its own id and key…
    const [item] = await outbox.list();
    expect(item).toMatchObject({ kind: 'file.upload', target: { type: 'task', id: 't1' }, payload: { name: 'site.png', mimeType: 'image/png', sizeBytes: 64 }, label: 'ACME-7: attached “site.png”' });
    expect(item!.blobIds).toHaveLength(1);
    expect(item!.clientId).toMatch(/^c[0-9a-z]+$/);
    // …and listed at once, marked, with its device copy for the preview.
    const rows = qc.getQueryData<Array<Record<string, unknown>>>(['attachments', 't1'])!;
    expect(rows).toEqual([expect.objectContaining({ id: item!.clientId, filename: 'site.png', sizeBytes: 64, offlinePending: true, localBlobId: item!.blobIds![0], uploadedById: 'u1' })]);
  });

  it('uploaded once after reconnect (same key)', async () => {
    // The first send got there but its answer was lost; the next one is answered (the server's repeat answer).
    const server = fakeServer(['lost', { status: 201, body: { data: SERVER_ROW } }]);
    const outbox = session(server);
    await uploadOrQueue('t1', photo(), vi.fn());
    const [item] = await outbox.list();
    env.online = true;
    expect((await outbox.flush()).paused).toBe('offline');
    expect((await outbox.flush()).sent).toBe(1);
    expect((await outbox.flush()).sent).toBe(0);
    expect(server.calls).toHaveLength(2);
    for (const c of server.calls) {
      expect(c).toMatchObject({ method: 'POST', path: '/tasks/t1/attachments' });
      expect(c.opts.headers).toMatchObject({ 'Idempotency-Key': item!.idempotencyKey, 'X-Client-Id': item!.clientId, 'X-Offline-Change': '1' });
      const sent = c.opts.form!.get('file') as File;
      expect(sent.name).toBe('site.png');
      expect(sent.size).toBe(64);
    }
    expect(await outbox.list()).toEqual([]);
  });

  it('the page’s own try that finds no connection and the kept copy go with the same ids', async () => {
    env.online = true;
    const outbox = session(fakeServer([]));
    const online = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await uploadOrQueue('t1', photo(), online)).toBe('queued');
    const ids = (online.mock.calls[0] as unknown[])[0] as { clientId: string; idempotencyKey: string };
    const [item] = await outbox.list();
    expect(item).toMatchObject({ clientId: ids.clientId, idempotencyKey: ids.idempotencyKey, triedOnline: true });
  });

  it('blob removed after upload', async () => {
    const outbox = session(fakeServer([{ status: 201, body: { data: SERVER_ROW } }]));
    const stop = followOutbox(qc, outbox, { meId: 'u1' });
    await uploadOrQueue('t1', photo(), vi.fn());
    expect(await store.all('blobs')).toHaveLength(1);
    env.online = true;
    await outbox.flush();
    expect(await store.all('blobs')).toEqual([]);
    // The waiting row is the server's file now.
    expect(qc.getQueryData(['attachments', 't1'])).toEqual([SERVER_ROW]);
    stop();
  });

  it('the saved file stays while the server hasn’t confirmed it (a failed send keeps it for Retry)', async () => {
    const outbox = session(fakeServer([{ status: 400, body: { error: { code: 'VALIDATION', message: 'That file type isn’t allowed.' } } }]));
    await uploadOrQueue('t1', photo(), vi.fn());
    env.online = true;
    await outbox.flush();
    expect((await outbox.list())[0]!.state).toBe('failed');
    expect(await store.all('blobs')).toHaveLength(1);
  });

  it('discard deletes the blob, and the waiting row goes', async () => {
    const outbox = session(fakeServer([]));
    const stop = followOutbox(qc, outbox, { meId: 'u1' });
    await uploadOrQueue('t1', photo(), vi.fn());
    const [item] = await outbox.list();
    await outbox.discard(item!.id);
    expect(await store.all('blobs')).toEqual([]);
    expect(qc.getQueryData(['attachments', 't1'])).toEqual([]);
    stop();
  });

  it('a discard asked for while it is on its way deletes the blob when its answer comes', async () => {
    let release!: () => void;
    const outbox = createOutbox(
      store,
      async () => {
        await new Promise<void>((r) => (release = r));
        return { status: 201, body: { data: SERVER_ROW }, headers: {} };
      },
      { locks: null },
    );
    env.session = { userId: 'u1', outbox, qc, store };
    await uploadOrQueue('t1', photo(), vi.fn());
    const [item] = await outbox.list();
    const flushing = outbox.flush();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await outbox.discard(item!.id);
    release();
    await flushing;
    expect(await store.all('blobs')).toEqual([]);
  });

  it('quota error shows words: nothing kept, nothing queued, nothing shown', async () => {
    const outbox = session(fakeServer([]));
    const put = store.put.bind(store);
    store.put = async (s, k, v) => {
      if (s === 'blobs') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put(s, k, v);
    };
    const err = await uploadOrQueue('t1', photo(), vi.fn()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OfflineFileError);
    expect((err as Error).message).toBe(NO_SPACE_FOR_FILE);
    expect(NO_SPACE_FOR_FILE).toBe('Not enough space on this device to keep this file offline. Free some space or connect to the internet.');
    expect(await outbox.list()).toEqual([]);
    expect(qc.getQueryData(['attachments', 't1'])).toEqual([]);
  });

  it('an outbox that can’t keep the change: the saved file goes too, and the same words', async () => {
    const outbox = session(fakeServer([]));
    outbox.add = async () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    await expect(uploadOrQueue('t1', photo(), vi.fn())).rejects.toThrow(NO_SPACE_FOR_FILE);
    expect(await store.all('blobs')).toEqual([]);
    expect(qc.getQueryData(['attachments', 't1'])).toEqual([]);
  });

  it('an over-size file is refused when picked, with the words the panel uses online; nothing kept', async () => {
    const outbox = session(fakeServer([]));
    const big = photo('huge.png');
    Object.defineProperty(big, 'size', { value: MAX_FILE_BYTES + 1 });
    await expect(uploadOrQueue('t1', big, vi.fn())).rejects.toThrow(FILE_TOO_LARGE);
    expect(FILE_TOO_LARGE).toBe('That file is too large to upload.');
    expect(await store.all('blobs')).toEqual([]);
    expect(await outbox.list()).toEqual([]);
    // A file right at the limit is kept.
    const edge = photo('edge.png');
    Object.defineProperty(edge, 'size', { value: MAX_FILE_BYTES });
    expect(await uploadOrQueue('t1', edge, vi.fn())).toBe('queued');
  });

  it('a file type the server refuses (.heic, .doc, no type) is refused when picked, with the server’s words; nothing kept', async () => {
    const outbox = session(fakeServer([]));
    const cases: Array<[File, string]> = [
      [new File([new Uint8Array(8)], 'IMG_2041.HEIC', { type: 'image/heic' }), '“.heic” files can’t be attached. Try a document, image, PDF or zip instead.'],
      [new File([new Uint8Array(8)], 'old.doc', { type: 'application/msword' }), '“.doc” files can’t be attached. Try a document, image, PDF or zip instead.'],
      [new File([new Uint8Array(8)], 'README', { type: '' }), 'This kind of file can’t be attached. Try a document, image, PDF or zip instead.'],
    ];
    for (const [file, words] of cases) {
      const err = await uploadOrQueue('t1', file, vi.fn()).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(OfflineFileError);
      expect((err as Error).message).toBe(words);
    }
    expect(await outbox.list()).toEqual([]);
    expect(await store.all('blobs')).toEqual([]);
    expect(qc.getQueryData(['attachments', 't1'])).toEqual([]);
  });

  it.skipIf(!existsSync(resolve(__dirname, '../../../../backend/src/config/env.ts')))('the allowed types and their words are the server’s (drift)', () => {
    const env = readFileSync(resolve(__dirname, '../../../../backend/src/config/env.ts'), 'utf8');
    const list = /UPLOAD_ALLOWED_MIME:[\s\S]*?\.default\('([^']+)'\)/.exec(env)![1]!.split(',').map((s) => s.trim()).sort();
    expect([...ALLOWED_FILE_TYPES].sort()).toEqual(list);
    const safety = readFileSync(resolve(__dirname, '../../../../backend/src/lib/upload-safety.ts'), 'utf8');
    expect(safety).toContain('const what = ext ? `“${ext}” files` : \'This kind of file\';');
    expect(safety).toContain('return `${what} can’t be attached. Try a document, image, PDF or zip instead.`;');
    expect(fileTypeRefused('a.PDFX')).toBe('“.pdfx” files can’t be attached. Try a document, image, PDF or zip instead.');
  });

  it('online (installed app): the upload as today, with the ids — nothing kept, nothing queued', async () => {
    env.online = true;
    const outbox = session(fakeServer([]));
    const online = vi.fn(async () => SERVER_ROW);
    expect(await uploadOrQueue('t1', photo(), online)).toEqual(SERVER_ROW);
    expect(online).toHaveBeenCalledTimes(1);
    expect((online.mock.calls[0] as unknown[])[0]).toEqual({ clientId: expect.stringMatching(/^c/), idempotencyKey: expect.any(String) });
    expect(await outbox.list()).toEqual([]);
    expect(await store.all('blobs')).toEqual([]);
    expect(qc.getQueryData(['attachments', 't1'])).toEqual([]);
  });

  it('online (installed app): the server’s refusal is the page’s, as today (not kept)', async () => {
    env.online = true;
    const outbox = session(fakeServer([]));
    const refusal = new ApiError(400, 'VALIDATION', 'That file type isn’t allowed.');
    await expect(uploadOrQueue('t1', photo(), async () => Promise.reject(refusal))).rejects.toBe(refusal);
    expect(await outbox.list()).toEqual([]);
    expect(await store.all('blobs')).toEqual([]);
  });

  it('a tab never queues: the upload exactly as today (no extra ids), its failure the page’s', async () => {
    env.mode = 'tab';
    const outbox = session(fakeServer([]));
    const online = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(uploadOrQueue('t1', photo(), online)).rejects.toBeInstanceOf(TypeError);
    expect(online).toHaveBeenCalledWith();
    expect(await outbox.list()).toEqual([]);
    expect(await store.all('blobs')).toEqual([]);
  });

  it('installed but no offline session (offline use turned off): the upload as today', async () => {
    env.session = null;
    const online = vi.fn(async () => SERVER_ROW);
    expect(await uploadOrQueue('t1', photo(), online)).toEqual(SERVER_ROW);
    expect(online).toHaveBeenCalledWith();
  });

  it('a change naming the file waits for its upload, then points at the uploaded file', async () => {
    const server = fakeServer([{ status: 201, body: { data: SERVER_ROW } }, { status: 200, body: { data: {} } }]);
    const outbox = session(server);
    await uploadOrQueue('t1', photo(), vi.fn());
    const [upload] = await outbox.list();
    // (No change refers to a file today; any later one that does must wait for it and get the real id.)
    await outbox.add({ kind: 'comment.add', target: { type: 'task', id: 't1' }, payload: { body: 'see photo', attachmentIds: [upload!.clientId] }, clientId: 'c-comment', label: 'comment' });
    env.online = true;
    await outbox.flush();
    expect(server.calls.map((c) => c.path)).toEqual(['/tasks/t1/attachments', '/tasks/t1/comments']);
    expect(server.calls[1]!.opts.body).toMatchObject({ attachmentIds: ['att-1'] });
  });
});

describe('saveBlob and shrinking', () => {
  const tools = (width: number, height: number, out = 100, outType?: string) => {
    const encode = vi.fn(async (_s: CanvasImageSource, _w: number, _h: number, type: string) => new Blob([new Uint8Array(out)], { type: outType ?? type }));
    const decode = vi.fn(async () => ({ width, height, source: {} as CanvasImageSource }));
    const t: PictureTools = { decode, encode };
    return { t, encode, decode };
  };
  /** A picture of `size` bytes (only the size is looked at before decoding). */
  const pic = (name: string, type: string, size = 3 * 1024 * 1024) => {
    const f = new File([new Uint8Array(16)], name, { type });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };

  it('a large photo is kept at most 2560 px as JPEG 0.85', async () => {
    const { t, encode } = tools(4000, 3000);
    const id = await saveBlob(store, pic('IMG_1.jpg', 'image/jpeg'), t);
    expect(encode).toHaveBeenCalledWith(expect.anything(), 2560, 1920, 'image/jpeg', 0.85);
    const saved = await readBlob(store, id);
    expect(saved).toMatchObject({ name: 'IMG_1.jpg', type: 'image/jpeg', size: 100 });
  });

  it('a PNG stays PNG; a WebP stays WebP (its transparency kept); a small picture, a non-picture, or one the browser can’t read is kept as it is', async () => {
    const png = tools(3000, 6000);
    expect((await shrinkPicture(pic('plan.png', 'image/png'), png.t)).name).toBe('plan.png');
    expect(png.encode).toHaveBeenCalledWith(expect.anything(), 1280, 2560, 'image/png', 0.85);
    const webp = tools(3000, 3000);
    const shrunk = await shrinkPicture(pic('x.webp', 'image/webp'), webp.t);
    expect(webp.encode).toHaveBeenCalledWith(expect.anything(), 2560, 2560, 'image/webp', 0.85);
    expect(shrunk).toMatchObject({ name: 'x.webp', blob: expect.objectContaining({ type: 'image/webp' }) });
    // A browser that can't write WebP (it answers PNG): the original is kept, never turned into a JPEG.
    const noWebp = pic('y.webp', 'image/webp');
    expect((await shrinkPicture(noWebp, tools(3000, 3000, 100, 'image/png').t)).blob).toBe(noWebp);
    const small = tools(800, 600);
    const f = pic('small.jpg', 'image/jpeg');
    expect((await shrinkPicture(f, small.t)).blob).toBe(f);
    expect(small.encode).not.toHaveBeenCalled();
    const pdf = new File(['%PDF'], 'report.pdf', { type: 'application/pdf' });
    expect((await shrinkPicture(pdf, tools(4000, 4000).t)).blob).toBe(pdf);
    const broken = { decode: async () => Promise.reject(new Error('bad')), encode: vi.fn() } as unknown as PictureTools;
    const jpg = pic('b.jpg', 'image/jpeg');
    expect((await shrinkPicture(jpg, broken)).blob).toBe(jpg);
    // Bigger after drawing: the original is kept.
    const bigger = tools(4000, 3000, 4 * 1024 * 1024);
    const c = pic('c.jpg', 'image/jpeg');
    expect((await shrinkPicture(c, bigger.t)).blob).toBe(c);
  });

  it('a picture under 1.5 MB is not even decoded (a phone photo needing it is larger)', async () => {
    expect(SHRINK_FROM_BYTES).toBe(1.5 * 1024 * 1024);
    const t = tools(4000, 3000);
    const f = pic('screen.png', 'image/png', SHRINK_FROM_BYTES - 1);
    expect((await shrinkPicture(f, t.t)).blob).toBe(f);
    expect(t.decode).not.toHaveBeenCalled();
  });

  it('without a canvas (this test browser), a file is kept as it is', async () => {
    const f = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const saved = await readBlob(store, await saveBlob(store, f));
    expect(saved).toMatchObject({ name: 'notes.txt', type: 'text/plain', size: 5 });
  });
});
