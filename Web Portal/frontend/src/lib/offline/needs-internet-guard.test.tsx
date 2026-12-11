import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider, useMutation } from '@tanstack/react-query';

// Fix round 1 (coordinator's binding ruling): the safety net. In the installed app offline the api client refuses
// every change (non-GET) that isn't the outbox's own send — at once, with no network call — and the app says
// "Needs internet — this works when you’re back online." A tab, or online, is unchanged.
const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('./mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

import { createApiClient } from '../api-client';
import { createAppQueryClient } from '../query-client';
import { NeedsInternetError, NEEDS_INTERNET_NOW } from './online-only';
import { NeedsInternetNotice } from '../../components/offline/NeedsInternetNotice';
import { noConnection } from './task-actions';

const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  env.mode = 'tab';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const offline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

describe('the api client offline (installed app)', () => {
  it('refuses a change at once, without calling the network', async () => {
    env.mode = 'installed';
    offline();
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    const api = createApiClient({ baseUrl: 'http://api.test', getToken: () => 't' });
    for (const call of [() => api.post('/tasks', { a: 1 }), () => api.patch('/tasks/1', {}), () => api.put('/x', {}), () => api.del('/x'), () => api.upload('/f', new FormData()), () => api.postBlob('/pdf', {})]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NeedsInternetError);
      expect((err as Error).message).toBe(NEEDS_INTERNET_NOW);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a refused change counts as "no connection", so runOrQueue / the chat outbox still keep it', () => {
    env.mode = 'installed';
    offline();
    expect(noConnection(new NeedsInternetError())).toBe(true);
    expect(new NeedsInternetError()).toBeInstanceOf(TypeError);
  });

  it('reads still go (the page may fall back to its copy)', async () => {
    env.mode = 'installed';
    offline();
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    const api = createApiClient({ baseUrl: 'http://api.test', getToken: () => 't', networkRetry: false });
    await api.get('/tasks');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('the outbox’s own send (raw) is never refused', async () => {
    env.mode = 'installed';
    offline();
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    const api = createApiClient({ baseUrl: 'http://api.test', getToken: () => 't' });
    await api.raw('POST', '/tasks', { body: {} });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a normal tab offline, and the installed app online: changes are sent as today', async () => {
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    const api = createApiClient({ baseUrl: 'http://api.test', getToken: () => 't' });
    const spy = offline();
    await api.post('/tasks', {});
    env.mode = 'installed';
    spy.mockReturnValue(true);
    await api.post('/tasks', {});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('an unmarked change offline tells the person', () => {
  it('a mutation refused offline shows "Needs internet — this works when you’re back online."', async () => {
    env.mode = 'installed';
    offline();
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    const api = createApiClient({ baseUrl: 'http://api.test', getToken: () => 't' });
    function Unmarked() {
      const m = useMutation({ mutationFn: () => api.post('/somewhere-new', {}) });
      return (
        <button type="button" onClick={() => m.mutate()}>
          Something new
        </button>
      );
    }
    render(
      <QueryClientProvider client={createAppQueryClient()}>
        <Unmarked />
        <NeedsInternetNotice />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Something new' }));
    expect(await screen.findByText(NEEDS_INTERNET_NOW)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(NEEDS_INTERNET_NOW);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
