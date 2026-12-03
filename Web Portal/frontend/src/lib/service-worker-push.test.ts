import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

// 1.28 Notices on the installed website: the real public/sw.js's push and notificationclick handlers.
const SOURCE = readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8');
const ORIGIN = 'https://task.mico360.test';

type Win = {
  url: string;
  focused?: boolean;
  visibilityState?: string;
  focus?: () => Promise<unknown>;
  navigate?: (u: string) => Promise<unknown>;
  postMessage?: (message: unknown, transfer?: unknown[]) => void;
};
function worker(windows: Win[] = []) {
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
  const context = vm.createContext({ self, caches: {}, fetch: async () => new Response(''), URL, URLPattern, Response, Headers, console, setTimeout, clearTimeout, MessageChannel });
  vm.runInContext(SOURCE, context);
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
  return { shown, opened, push, click, self, context: context as unknown as { pickNoticeWindow: (w: Win[], origin: string) => Win | undefined } };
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

/** A page of the app that answers "open this path" (as lib/notice-open.ts does). */
function appWindow(url: string, extra: Partial<Win> = {}) {
  const got: unknown[] = [];
  const win: Win = {
    url,
    focus: vi.fn(async () => undefined),
    navigate: vi.fn(async () => undefined),
    postMessage: vi.fn((message: unknown, transfer?: unknown[]) => {
      got.push(message);
      const port = transfer?.[0] as MessagePort | undefined;
      port?.postMessage({ type: 'mico360-notice-opened' });
      port?.close();
    }),
    ...extra,
  };
  return { win, got };
}

describe('sw.js — tapping a notice keeps unsaved work (no reload)', () => {
  it('tells an open staff page to go there itself (the app moves without reloading)', async () => {
    const { win, got } = appWindow(`${ORIGIN}/dashboard`, { focused: true });
    const w = worker([win]);
    await w.click({ url: '/my-tasks?task=t1' });
    expect(win.focus).toHaveBeenCalled();
    expect(got).toEqual([{ type: 'mico360-open-notice', path: '/my-tasks?task=t1' }]);
    expect(win.navigate).not.toHaveBeenCalled();
    expect(w.opened).toEqual([]);
  });

  it('never uses a client’s page or a door screen: a new window opens instead', async () => {
    const client = appWindow(`${ORIGIN}/client/p1`, { focused: true });
    const door = appWindow(`${ORIGIN}/door`, { visibilityState: 'visible' });
    const w = worker([client.win, door.win]);
    await w.click({ url: '/meetings/m1' });
    expect(client.got).toEqual([]);
    expect(door.got).toEqual([]);
    expect(client.win.navigate).not.toHaveBeenCalled();
    expect(door.win.navigate).not.toHaveBeenCalled();
    expect(w.opened).toEqual([`${ORIGIN}/meetings/m1`]);
  });

  it('a page that doesn’t answer (an older version) is moved the old way', async () => {
    const navigate = vi.fn(async () => undefined);
    const w = worker([{ url: `${ORIGIN}/dashboard`, focus: vi.fn(async () => undefined), navigate, postMessage: vi.fn() }]);
    await w.click({ url: '/meetings/m1' });
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/meetings/m1`);
    expect(w.opened).toEqual([]);
  });

  it('picks the focused staff window, then a visible one, then the first; never another site, a client page or a door', () => {
    const w = worker();
    const pick = (list: Win[]) => w.context.pickNoticeWindow(list, ORIGIN)?.url;
    const other = { url: 'https://other.example/', focused: true };
    const client = { url: `${ORIGIN}/client/p1`, focused: true };
    const clientRoot = { url: `${ORIGIN}/client`, focused: true };
    const door = { url: `${ORIGIN}/door/confirm/abc`, visibilityState: 'visible' };
    const hidden = { url: `${ORIGIN}/board`, visibilityState: 'hidden' };
    const visible = { url: `${ORIGIN}/calendar`, visibilityState: 'visible' };
    const focused = { url: `${ORIGIN}/meetings`, focused: true, visibilityState: 'visible' };
    expect(pick([other, client, hidden, visible, focused])).toBe(`${ORIGIN}/meetings`);
    expect(pick([hidden, visible])).toBe(`${ORIGIN}/calendar`);
    expect(pick([hidden])).toBe(`${ORIGIN}/board`);
    expect(pick([other, client, clientRoot, door])).toBeUndefined();
    expect(pick([{ url: `${ORIGIN}/doorway` }])).toBe(`${ORIGIN}/doorway`);
  });
});
