import type { WebPushApi } from '../api/web-push';

/**
 * 1.28 Notices on this device (Web Push). The switch's state is this browser's own: its push subscription,
 * plus who turned it on here (design R3) — someone else signing in on the same browser doesn't inherit it.
 * Signing out on this device turns it off first (forgetOnSignOut).
 */
export type PushState = 'unsupported' | 'blocked' | 'off' | 'on';
/** This device for the Phone column: the browser's permission (or no push here) and whether it is subscribed for the person. */
export interface PushDevice {
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
}

interface SubscriptionLike {
  endpoint: string;
  /** The server key it was made with (ArrayBuffer in browsers). */
  options?: { applicationServerKey?: ArrayBuffer | null };
  toJSON(): { endpoint?: string; keys?: Record<string, string> };
  unsubscribe(): Promise<boolean>;
}
interface PushManagerLike {
  getSubscription(): Promise<SubscriptionLike | null>;
  subscribe(opts: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }): Promise<SubscriptionLike>;
}

export interface PushWorld {
  /** Service workers, the Push API and notices all exist here. */
  supported: boolean;
  permission(): NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  /** The site's service worker registration (null: none runs, e.g. the development server). */
  registration(): Promise<{ pushManager: PushManagerLike } | null>;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

export const OWNER_KEY = 'mico360.webPush.owner';

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function storageGet(w: PushWorld, key: string): string | null {
  try {
    return w.storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function storageSet(w: PushWorld, key: string, value: string | null): void {
  try {
    if (value === null) w.storage?.removeItem(key);
    else w.storage?.setItem(key, value);
  } catch {
    /* private window: the switch just shows off next time */
  }
}

const asSaved = (s: SubscriptionLike) => {
  const j = s.toJSON();
  return { endpoint: j.endpoint ?? s.endpoint, keys: { p256dh: j.keys?.p256dh ?? '', auth: j.keys?.auth ?? '' } };
};

export function createWebPush(w: PushWorld, api: WebPushApi) {
  async function manager(): Promise<PushManagerLike | null> {
    if (!w.supported) return null;
    try {
      return (await w.registration())?.pushManager ?? null;
    } catch {
      return null;
    }
  }

  async function state(userId: string | null | undefined): Promise<PushState> {
    const pm = await manager();
    if (!pm) return 'unsupported';
    if (w.permission() === 'denied') return 'blocked';
    if (w.permission() !== 'granted' || !userId) return 'off';
    const sub = await pm.getSubscription().catch(() => null);
    return sub && storageGet(w, OWNER_KEY) === userId ? 'on' : 'off';
  }

  /**
   * Notification clarity (Dec 2026): this device as Settings → Notifications shows it beside the Phone column — whether
   * the browser allows notices ('default': it hasn't asked yet) and whether this device is subscribed for this person.
   */
  async function device(userId: string | null | undefined): Promise<PushDevice> {
    const pm = await manager();
    if (!pm) return { permission: 'unsupported', subscribed: false };
    const permission = w.permission();
    if (permission !== 'granted' || !userId) return { permission, subscribed: false };
    const sub = await pm.getSubscription().catch(() => null);
    return { permission, subscribed: !!sub && storageGet(w, OWNER_KEY) === userId };
  }

  async function turnOn(userId: string): Promise<PushState> {
    const pm = await manager();
    if (!pm) return 'unsupported';
    const permission = w.permission() === 'granted' ? 'granted' : await w.requestPermission();
    if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
    const key = fromBase64Url(await api.key());
    const sub = await pm.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await api.save(asSaved(sub));
    storageSet(w, OWNER_KEY, userId);
    return 'on';
  }

  async function turnOff(): Promise<void> {
    const pm = await manager();
    storageSet(w, OWNER_KEY, null);
    const sub = pm ? await pm.getSubscription().catch(() => null) : null;
    if (!sub) return;
    await api.remove(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe().catch(() => false);
  }

  /**
   * After a page load: tell the server again (it may have dropped it, or the sign-in changed). A subscription
   * made with a key the server no longer has (its key pair was replaced) is made again with the new one. Silent.
   */
  async function resync(userId: string): Promise<void> {
    try {
      if ((await state(userId)) !== 'on') return;
      const pm = await manager();
      let sub = await pm?.getSubscription().catch(() => null);
      if (!pm || !sub) return;
      const key = fromBase64Url(await api.key());
      const made = sub.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
      if (made && (made.length !== key.length || made.some((b, i) => b !== key[i]))) {
        await sub.unsubscribe().catch(() => false);
        sub = await pm.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      }
      await api.save(asSaved(sub));
    } catch {
      /* the switch shows what is true at its next look */
    }
  }

  return { state, device, turnOn, turnOff, resync };
}

export type WebPush = ReturnType<typeof createWebPush>;

/** The browser's own world. */
export function browserPushWorld(): PushWorld {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const supported = !!nav && 'serviceWorker' in nav && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
  let storage: PushWorld['storage'] = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  return {
    supported,
    permission: () => (supported ? Notification.permission : 'denied'),
    requestPermission: () => Notification.requestPermission(),
    registration: async () => {
      // A first visit may still be registering it: wait a little for `ready` (on the development server
      // no worker ever comes, so never for long).
      const reg =
        (await nav!.serviceWorker.getRegistration('/')) ??
        (await Promise.race([nav!.serviceWorker.ready, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 3000))]));
      return reg ? (reg as unknown as { pushManager: PushManagerLike }) : null;
    },
    storage,
  };
}

/**
 * Sign out on this device (design R3): its notices stop — the server forgets the subscription (with the
 * session that is ending) and the browser drops it. Fire and forget: a sign-out never waits for it.
 */
export function forgetOnSignOut(apiBase: string, accessToken: string | null): void {
  try {
    const w = browserPushWorld();
    storageSet(w, OWNER_KEY, null);
    if (!w.supported) return;
    void (async () => {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return;
      if (accessToken) {
        await fetch(`${apiBase}/web-push/subscriptions/remove`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ endpoint: sub.endpoint }),
          keepalive: true,
        }).catch(() => undefined);
      }
      await sub.unsubscribe().catch(() => false);
    })().catch(() => undefined);
  } catch {
    /* never stops a sign-out */
  }
}
