import { describe, it, expect, vi } from 'vitest';
import { createWebPush, type PushWorld } from './web-push';
import type { WebPushApi } from '../api/web-push';

interface FakeSub { endpoint: string; toJSON(): { endpoint: string; keys: { p256dh: string; auth: string } }; unsubscribe: () => Promise<boolean> }

function world(over: { supported?: boolean; permission?: NotificationPermission; grant?: NotificationPermission; existing?: boolean; noWorker?: boolean } = {}) {
  let sub: FakeSub | null = null;
  const makeSub = (endpoint: string): FakeSub => ({
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: 'BKey', auth: 'Auth' } }),
    unsubscribe: vi.fn(async () => ((sub = null), true)),
  });
  if (over.existing) sub = makeSub('https://fcm.googleapis.com/fcm/send/old');
  let permission: NotificationPermission = over.permission ?? 'default';
  const store = new Map<string, string>();
  const subscribe = vi.fn(async (opts: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => {
    expect(opts.userVisibleOnly).toBe(true);
    sub ??= makeSub('https://fcm.googleapis.com/fcm/send/new');
    return sub;
  });
  const w: PushWorld = {
    supported: over.supported ?? true,
    permission: () => permission,
    requestPermission: vi.fn(async () => (permission = over.grant ?? 'granted')),
    registration: async () => (over.noWorker ? null : { pushManager: { getSubscription: async () => sub, subscribe } }),
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
  };
  return { w, store, subscribe, current: () => sub };
}

function api(): WebPushApi & { saved: unknown[]; removed: string[] } {
  const saved: unknown[] = [];
  const removed: string[] = [];
  return {
    saved,
    removed,
    key: vi.fn(async () => 'BPublicKey_-'),
    save: vi.fn(async (s) => void saved.push(s)),
    remove: vi.fn(async (e) => void removed.push(e)),
  };
}

describe('web push on this device', () => {
  it('unsupported where the browser has no push, or no service worker runs', async () => {
    expect(await createWebPush(world({ supported: false }).w, api()).state('u1')).toBe('unsupported');
    expect(await createWebPush(world({ noWorker: true }).w, api()).state('u1')).toBe('unsupported');
  });

  it('blocked when the browser refuses notices for the site', async () => {
    expect(await createWebPush(world({ permission: 'denied' }).w, api()).state('u1')).toBe('blocked');
  });

  it('turning on: asks the browser, subscribes with the server key, saves it, remembers whose it is', async () => {
    const { w, subscribe, store } = world();
    const a = api();
    const wp = createWebPush(w, a);
    expect(await wp.state('u1')).toBe('off');
    expect(await wp.turnOn('u1')).toBe('on');
    expect(w.requestPermission).toHaveBeenCalled();
    const key = (subscribe.mock.calls[0]![0] as { applicationServerKey: Uint8Array }).applicationServerKey;
    expect([...key]).toEqual([...Buffer.from('BPublicKey_-', 'base64url')]);
    expect(a.saved).toEqual([{ endpoint: 'https://fcm.googleapis.com/fcm/send/new', keys: { p256dh: 'BKey', auth: 'Auth' } }]);
    expect(await wp.state('u1')).toBe('on');
    // Someone else signing in on this browser doesn't inherit it.
    expect(await wp.state('u2')).toBe('off');
    expect([...store.values()]).toEqual(['u1']);
  });

  it('the browser says no: blocked, nothing saved', async () => {
    const a = api();
    const wp = createWebPush(world({ grant: 'denied' }).w, a);
    expect(await wp.turnOn('u1')).toBe('blocked');
    expect(a.saved).toEqual([]);
  });

  it('turning off: removed on the server and in the browser', async () => {
    const { w, current } = world();
    const a = api();
    const wp = createWebPush(w, a);
    await wp.turnOn('u1');
    await wp.turnOff();
    expect(a.removed).toEqual(['https://fcm.googleapis.com/fcm/send/new']);
    expect(current()).toBeNull();
    expect(await wp.state('u1')).toBe('off');
  });

  it('resync after a page load saves it again for its owner only', async () => {
    const { w } = world({ existing: true, permission: 'granted' });
    const a = api();
    const wp = createWebPush(w, a);
    await wp.resync('u1');
    expect(a.saved).toEqual([]); // not turned on by u1 on this browser
    w.storage!.setItem('mico360.webPush.owner', 'u1');
    await wp.resync('u1');
    expect(a.saved).toHaveLength(1);
  });

  it('a server that can’t save it leaves the switch off (and says so)', async () => {
    const { w } = world();
    const a = api();
    a.save = vi.fn(async () => { throw new Error('offline'); });
    await expect(createWebPush(w, a).turnOn('u1')).rejects.toThrow();
    expect(await createWebPush(w, a).state('u1')).toBe('off');
  });

  it('resync: a subscription made with a key the server replaced is made again with the new key', async () => {
    const { w, subscribe, current } = world({ existing: true, permission: 'granted' });
    const old = current()! as unknown as { options: { applicationServerKey: ArrayBuffer } };
    old.options = { applicationServerKey: new Uint8Array([1, 2, 3]).buffer };
    w.storage!.setItem('mico360.webPush.owner', 'u1');
    const a = api();
    await createWebPush(w, a).resync('u1');
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(a.saved).toEqual([{ endpoint: 'https://fcm.googleapis.com/fcm/send/new', keys: { p256dh: 'BKey', auth: 'Auth' } }]);
  });
});

describe('notification clarity: this device’s permission and subscription', () => {
  it('says whether the browser allows notices (or hasn’t asked yet) and whether this device is subscribed for this person', async () => {
    expect(await createWebPush(world({ supported: false }).w, api()).device('u1')).toEqual({ permission: 'unsupported', subscribed: false });
    expect(await createWebPush(world({ noWorker: true }).w, api()).device('u1')).toEqual({ permission: 'unsupported', subscribed: false });
    expect(await createWebPush(world({ permission: 'denied' }).w, api()).device('u1')).toEqual({ permission: 'denied', subscribed: false });
    expect(await createWebPush(world().w, api()).device('u1')).toEqual({ permission: 'default', subscribed: false });
    // Allowed, with a subscription someone else turned on here: not subscribed for this person.
    const other = world({ permission: 'granted', existing: true });
    other.store.set('mico360.webPush.owner', 'someone-else');
    expect(await createWebPush(other.w, api()).device('u1')).toEqual({ permission: 'granted', subscribed: false });
    const { w } = world({ permission: 'granted' });
    const wp = createWebPush(w, api());
    await wp.turnOn('u1');
    expect(await wp.device('u1')).toEqual({ permission: 'granted', subscribed: true });
  });
});
