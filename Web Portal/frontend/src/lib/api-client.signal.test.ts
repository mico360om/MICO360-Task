import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from './api-client';

// A caller can stop its own request (Learning Hub helper: the person left, or pressed Stop).
afterEach(() => vi.unstubAllGlobals());

describe('a request with a signal', () => {
  it('is stopped with it, and any other request carries none', async () => {
    const seen: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => {
      seen.push(init.signal);
      if (!init.signal) return Promise.resolve(new Response('{"data":1}', { status: 200 }));
      return new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    }));
    const api = createApiClient({ baseUrl: '/api', getToken: () => null });
    const stop = new AbortController();
    const asked = api.post('/x', { a: 1 }, { signal: stop.signal });
    stop.abort();
    await expect(asked).rejects.toMatchObject({ name: 'AbortError' });
    await api.post('/x', { a: 1 });
    expect(seen).toEqual([stop.signal, undefined]);
  });
});
