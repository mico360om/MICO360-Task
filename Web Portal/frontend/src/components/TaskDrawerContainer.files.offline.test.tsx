import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAuthStore } from '../stores/auth-store';
import { memoryOfflineStore, type OfflineStore } from '../lib/offline/db';
import { createOutbox, type Outbox } from '../lib/offline/outbox';

// Offline app (Task 13): photos and files attached in the task panel of the installed app without a connection.
const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient; store?: OfflineStore } }));
vi.mock('../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));
vi.mock('../lib/offline/sync', () => ({ currentOfflineSession: () => env.session }));
vi.mock('socket.io-client', () => ({ io: () => ({ on: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }) }));

import { TaskDrawerContainer } from './TaskDrawerContainer';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const TASK = { id: 't1', key: 'ACME-1', title: 'Prepare report', description: 'Do it', projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' };
const SERVER_FILE = { id: 'f1', taskId: 't1', uploadedById: 'u1', filename: 'spec.pdf', mimeType: 'application/pdf', sizeBytes: 2048, url: '/uploads/spec.pdf', createdAt: '2026-12-10T08:00:00.000Z' };
const UPLOADED = { id: 'f2', taskId: 't1', uploadedById: 'u1', filename: 'site.png', mimeType: 'image/png', sizeBytes: 64, url: '/uploads/site.png', createdAt: '2026-12-11T08:00:00.000Z' };

/** Uploads go over XMLHttpRequest (for progress): each one is recorded with its headers. */
let uploads: Array<{ url: string; headers: Record<string, string> }>;
let connected: boolean;
let qc: QueryClient;
let outbox: Outbox;
let store: OfflineStore;
let online: boolean;

class RecordingXhr {
  upload = { onprogress: null };
  status = 0;
  responseText = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private url = '';
  private headers: Record<string, string> = {};
  open(_m: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  getResponseHeader() {
    return null;
  }
  send() {
    uploads.push({ url: this.url, headers: this.headers });
    setTimeout(() => {
      if (!connected) return this.onerror?.();
      this.status = 201;
      this.responseText = JSON.stringify({ data: UPLOADED });
      this.onload?.();
    }, 0);
  }
}

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@acme.test', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  uploads = [];
  connected = true;
  online = true;
  vi.stubGlobal('XMLHttpRequest', RecordingXhr);
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  let made = 0;
  URL.createObjectURL = vi.fn(() => `blob:local-${++made}`);
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      if (!connected) throw new TypeError('Failed to fetch');
      if (u.includes('/members')) return json({ data: [{ id: 'u1', username: 'ada', email: '', firstName: 'Ada', lastName: 'L', role: 'MEMBER' }] });
      if (u.includes('/attachments')) return json({ data: [SERVER_FILE] });
      if (u.includes('/dependencies')) return json({ data: { blockedBy: [], blocks: [] } });
      if (u.includes('/checklist')) return json({ data: { items: [], progress: 0 } });
      if (u.includes('/tasks?')) return json({ data: [TASK] });
      if (u.endsWith('/tasks/t1')) return json({ data: TASK });
      return json({ data: [] });
    }),
  );
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { networkMode: 'always' } } });
  store = memoryOfflineStore();
  outbox = createOutbox(store, vi.fn(), { locks: null });
  env.mode = 'installed';
  env.session = { userId: 'u1', outbox, qc, store };
});
afterEach(() => {
  // React Query heard "offline" too: back online for the next test.
  online = true;
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open() {
  const view = render(
    <QueryClientProvider client={qc}>
      <TaskDrawerContainer taskId="t1" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByText('Prepare report')).toBeInTheDocument());
  await screen.findByText('spec.pdf');
  return view;
}

function loseConnection() {
  connected = false;
  online = false;
  act(() => {
    window.dispatchEvent(new Event('offline'));
  });
}

const photo = () => new File([new Uint8Array(64).fill(3)], 'site.png', { type: 'image/png' });

describe('task files offline (installed app)', () => {
  it('a photo attached offline shows at once, "Waiting to upload", previewed from the device; nothing is sent', async () => {
    const view = await open();
    loseConnection();
    await userEvent.upload(screen.getByLabelText('Attach files'), photo());
    await waitFor(async () => expect((await outbox.list()).map((i) => i.kind)).toEqual(['file.upload']));
    expect(uploads).toEqual([]);
    expect(await store.all('blobs')).toHaveLength(1);
    const row = (await screen.findByText(/^Waiting to upload$/)).closest('li')!;
    expect(within(row).getByText('site.png')).toBeInTheDocument();
    // The picture is shown and opened from this device.
    await waitFor(() => expect(within(row).getByRole('img', { name: 'site.png' })).toHaveAttribute('src', 'blob:local-1'));
    expect(within(row).getByRole('link', { name: 'site.png' })).toHaveAttribute('href', 'blob:local-1');
    // Not on the server yet: no Delete (discard it from the Sync panel).
    expect(within(row).queryByRole('button', { name: /Delete/ })).toBeNull();
    // Its address is let go when it is no longer shown.
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-1');
  });

  it('a file kept offline refreshes the panel’s file list and the task views (card counts), as an upload does', async () => {
    await open();
    loseConnection();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await userEvent.upload(screen.getByLabelText('Attach files'), photo());
    await waitFor(async () => expect(await outbox.list()).toHaveLength(1));
    await waitFor(() => {
      const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey?: unknown[] } | undefined)?.queryKey));
      expect(keys).toEqual(expect.arrayContaining([JSON.stringify(['attachments', 't1']), JSON.stringify(['board'])]));
    });
    // Still listed, waiting (the refresh never hides it).
    expect(await screen.findByText(/^Waiting to upload$/)).toBeInTheDocument();
  });

  it('a file on the server can’t be opened offline: "Needs internet to open", no link, no preview', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'spec.pdf' })).toBeInTheDocument();
    loseConnection();
    const row = (await screen.findByText('Needs internet to open')).closest('li')!;
    expect(within(row).getByText('spec.pdf')).toBeInTheDocument();
    expect(within(row).queryByRole('link')).toBeNull();
    expect(within(row).queryByRole('button', { name: /Preview/ })).toBeNull();
    // Back online: it opens again.
    connected = true;
    online = true;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(await screen.findByRole('link', { name: 'spec.pdf' })).toBeInTheDocument();
    expect(screen.queryByText('Needs internet to open')).toBeNull();
  });

  it('an over-size file is refused when picked, with the words used online; nothing kept', async () => {
    await open();
    loseConnection();
    const big = photo();
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    await userEvent.upload(screen.getByLabelText('Attach files'), big);
    expect(await screen.findByRole('alert')).toHaveTextContent('site.png: That file is too large to upload.');
    expect(await outbox.list()).toEqual([]);
    expect(await store.all('blobs')).toEqual([]);
  });

  it('no space on the device: the plain words, nothing queued', async () => {
    await open();
    loseConnection();
    store.put = async () => {
      throw new DOMException('quota', 'QuotaExceededError');
    };
    await userEvent.upload(screen.getByLabelText('Attach files'), photo());
    expect(await screen.findByRole('alert')).toHaveTextContent('Not enough space on this device to keep this file offline. Free some space or connect to the internet.');
    expect(await outbox.list()).toEqual([]);
  });

  it('online (installed app): uploaded as today, once, with its X-Client-Id and Idempotency-Key; nothing kept', async () => {
    await open();
    await userEvent.upload(screen.getByLabelText('Attach files'), photo());
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]!.url).toContain('/tasks/t1/attachments');
    expect(uploads[0]!.headers['X-Client-Id']).toMatch(/^c[0-9a-z]+$/);
    expect(uploads[0]!.headers['Idempotency-Key']).toEqual(expect.any(String));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(await outbox.list()).toEqual([]);
    expect(await store.all('blobs')).toEqual([]);
    expect(screen.queryByText('Waiting to upload')).toBeNull();
  });

  it('a tab never keeps a file: offline it tries the upload as today (no extra ids) and says it failed', async () => {
    env.mode = 'tab';
    await open();
    loseConnection();
    // A tab offline: the server file's link stays as before.
    expect(screen.getByRole('link', { name: 'spec.pdf' })).toBeInTheDocument();
    expect(screen.queryByText('Needs internet to open')).toBeNull();
    await userEvent.upload(screen.getByLabelText('Attach files'), photo());
    expect(await screen.findByRole('alert')).toHaveTextContent('site.png: Couldn’t upload that file. Check your connection and try again.');
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.headers['X-Client-Id']).toBeUndefined();
    expect(uploads[0]!.headers['Idempotency-Key']).toBeUndefined();
    expect(await outbox.list()).toEqual([]);
    expect(await store.all('blobs')).toEqual([]);
  });
});
