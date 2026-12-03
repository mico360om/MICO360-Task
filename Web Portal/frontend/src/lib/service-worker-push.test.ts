import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

// 1.28 Notices on the installed website: the real public/sw.js's push and notificationclick handlers.
const SOURCE = readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8');
const ORIGIN = 'https://task.mico360.test';

function worker(windows: { url: string; focus?: () => Promise<unknown>; navigate?: (u: string) => Promise<unknown> }[] = []) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners[type] = fn),
    skipWaiting: async () => undefined,
    registration: { showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => void shown.push({ title, options })), unregister: async () => true },
    clients: { claim: async () => undefined, matchAll: vi.fn(async () => windows), openWindow: vi.fn(async (u: string) => void opened.push(u)) },
  };
  class URLPattern {
    constructor(public init: { pathname: string }) {}
  }
  vm.runInContext(SOURCE, vm.createContext({ self, caches: {}, fetch: async () => new Response(''), URL, URLPattern, Response, Headers, console, setTimeout, clearTimeout }));
  async function push(data: unknown) {
    let done: unknown;
    listeners.push!({
      data: data === undefined ? null : { json: () => (typeof data === 'string' ? JSON.parse(data) : data) },
      waitUntil: (p: unknown) => void (done = p),
    });
    await done;
  }
  async function click(data: unknown) {
    let done: unknown;
    const close = vi.fn();
    listeners.notificationclick!({ notification: { data, close }, waitUntil: (p: unknown) => void (done = p) });
    await done;
    return close;
  }
  return { shown, opened, push, click, self };
}

describe('sw.js — push', () => {
  it('shows the notice with its text, tag and where a tap goes', async () => {
    const w = worker();
    await w.push({ title: 'Task due today', body: 'NW-12 Pour slab', url: '/my-tasks?task=t1', tag: 'due-t1' });
    expect(w.shown).toEqual([
      {
        title: 'Task due today',
        options: { body: 'NW-12 Pour slab', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'due-t1', renotify: true, data: { url: '/my-tasks?task=t1' } },
      },
    ]);
  });

  it('a push it can’t read still shows something (browsers require a notice for every push)', async () => {
    const w = worker();
    await w.push(undefined);
    await w.push('not json{');
    expect(w.shown.map((s) => s.title)).toEqual(['MICO360 Tasks', 'MICO360 Tasks']);
    expect(w.shown[0]!.options.data).toEqual({ url: '/notifications' });
  });

  it('only a path on this site is kept as the tap target', async () => {
    const w = worker();
    await w.push({ title: 'x', url: 'https://evil.example/' });
    await w.push({ title: 'x', url: '//evil.example/' });
    expect(w.shown.map((s) => (s.options.data as { url: string }).url)).toEqual(['/notifications', '/notifications']);
  });
});

describe('sw.js — tapping a notice', () => {
  it('uses an open window of the site: focuses it and goes to the task', async () => {
    const focus = vi.fn(async () => undefined);
    const navigate = vi.fn(async () => undefined);
    const w = worker([{ url: 'https://other.example/', focus: vi.fn(), navigate: vi.fn() }, { url: `${ORIGIN}/dashboard`, focus, navigate }]);
    const close = await w.click({ url: '/my-tasks?task=t1' });
    expect(close).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/my-tasks?task=t1`);
    expect(w.opened).toEqual([]);
  });

  it('no window open: opens one at the meeting', async () => {
    const w = worker();
    await w.click({ url: '/meetings/m1' });
    expect(w.opened).toEqual([`${ORIGIN}/meetings/m1`]);
  });

  it('a window that can’t be moved: a new one opens', async () => {
    const w = worker([{ url: `${ORIGIN}/x`, focus: async () => undefined, navigate: async () => { throw new Error('not controlled'); } }]);
    await w.click({ url: '/meetings/m1' });
    expect(w.opened).toEqual([`${ORIGIN}/meetings/m1`]);
  });

  it('a target that isn’t a path on this site goes to the Notifications page', async () => {
    const w = worker();
    await w.click({ url: 'javascript:alert(1)' });
    expect(w.opened).toEqual([`${ORIGIN}/notifications`]);
  });
});
