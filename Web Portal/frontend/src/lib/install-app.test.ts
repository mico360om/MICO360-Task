import { describe, it, expect, vi } from 'vitest';
import {
  createInstallApp,
  DISMISSED_KEY,
  FIRST_DAY_KEY,
  INSTALLED_KEY,
  isAppleTouchDevice,
  LATER_FOR_MS,
  LATER_KEY,
  NOT_NOW_FOR_MS,
  NOT_NOW_KEY,
  SHOWN_FOR_MS,
  stepsFor,
  type InstallWorld,
} from './install-app';

const UA = {
  chromeDesktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
  iPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iPad: 'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
  // iPad Safari asks for desktop sites by default: it says it is a Mac (only its touch screen gives it away).
  iPadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
  macSafari16: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  iPhoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1',
  iPhoneEdge: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/141.0.0.0 Mobile/15E148 Safari/604.1',
  iPhoneFirefox: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/141.0 Mobile/15E148 Safari/604.1',
  iPhoneFacebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0.0.0]',
  iPhoneInApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  androidInApp: 'Mozilla/5.0 (Linux; Android 14; Pixel 6 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

interface PromptEvent {
  preventDefault: () => void;
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function world(over: { ua?: string; platform?: string; touch?: number; standalone?: boolean; iosStandalone?: boolean; store?: Map<string, string> | 'throws'; now?: number; apps?: () => Promise<{ platform: string }[]> } = {}) {
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const modeListeners: (() => void)[] = [];
  const storageListeners: ((key: string | null) => void)[] = [];
  let standalone = over.standalone ?? false;
  const store = over.store ?? new Map<string, string>();
  let now = over.now ?? Date.UTC(2026, 10, 13);
  const w: InstallWorld = {
    addEventListener: (type, fn) => void (listeners[type] ??= []).push(fn as (e: unknown) => void),
    displayModeStandalone: () => standalone,
    onDisplayModeChange: (fn) => void modeListeners.push(fn),
    navigator: { userAgent: over.ua ?? UA.chromeDesktop, platform: over.platform ?? 'Win32', maxTouchPoints: over.touch ?? 0, standalone: over.iosStandalone },
    storage: {
      getItem: (k) => {
        if (store === 'throws') throw new DOMException('denied', 'SecurityError');
        return store.get(k) ?? null;
      },
      setItem: (k, v) => {
        if (store === 'throws') throw new DOMException('denied', 'SecurityError');
        store.set(k, v);
      },
      removeItem: (k) => {
        if (store === 'throws') throw new DOMException('denied', 'SecurityError');
        store.delete(k);
      },
    },
    onStorageChange: (fn) => void storageListeners.push(fn),
    installedApps: over.apps,
    now: () => now,
  };
  const fire = (type: string, e: unknown = {}) => (listeners[type] ?? []).forEach((fn) => fn(e));
  const promptEvent = (outcome: 'accepted' | 'dismissed' = 'accepted'): PromptEvent => ({ preventDefault: vi.fn(), prompt: vi.fn(async () => undefined), userChoice: Promise.resolve({ outcome }) });
  return {
    w,
    store,
    fire,
    promptEvent,
    setStandalone: (v: boolean) => {
      standalone = v;
      modeListeners.forEach((fn) => fn());
    },
    later: (ms: number) => void (now += ms),
    otherTab: (key: string | null) => storageListeners.forEach((fn) => fn(key)),
  };
}

describe('which devices are iPhones and iPads', () => {
  it('iPhone, iPad, and an iPad asking for desktop sites; never a Mac or another phone', () => {
    expect(isAppleTouchDevice({ userAgent: UA.iPhone, platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouchDevice({ userAgent: UA.iPad, platform: 'iPad', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouchDevice({ userAgent: UA.iPadDesktop, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouchDevice({ userAgent: UA.macSafari, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(isAppleTouchDevice({ userAgent: UA.chromeAndroid, platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe(false);
    expect(isAppleTouchDevice({ userAgent: UA.chromeDesktop, platform: 'Win32', maxTouchPoints: 10 })).toBe(false);
  });
});

describe('whose steps', () => {
  const steps = (ua: string, platform = '', maxTouchPoints = 0) => stepsFor({ userAgent: ua, platform, maxTouchPoints });
  it('iPhone and iPad: Safari, Chrome, Edge and the rest each their own', () => {
    expect(steps(UA.iPhone, 'iPhone', 5)).toBe('ios-safari');
    expect(steps(UA.iPad, 'iPad', 5)).toBe('ios-safari');
    expect(steps(UA.iPadDesktop, 'MacIntel', 5)).toBe('ios-safari');
    expect(steps(UA.iPhoneChrome, 'iPhone', 5)).toBe('ios-chrome');
    expect(steps(UA.iPhoneEdge, 'iPhone', 5)).toBe('ios-edge');
    expect(steps(UA.iPhoneFirefox, 'iPhone', 5)).toBe('ios-other');
  });
  it('a page inside another app: open it in the browser first', () => {
    expect(steps(UA.iPhoneFacebook, 'iPhone', 5)).toBe('in-app');
    expect(steps(UA.iPhoneInApp, 'iPhone', 5)).toBe('in-app');
    expect(steps(UA.androidInApp, 'Linux armv8l', 5)).toBe('in-app');
  });
  it('a Mac: Safari 17 and newer (Add to Dock) only', () => {
    expect(steps(UA.macSafari, 'MacIntel')).toBe('mac-safari');
    expect(steps(UA.macSafari16, 'MacIntel')).toBeNull();
    expect(steps(UA.macChrome, 'MacIntel')).toBeNull();
  });
  it('Android: Firefox; Chrome and Samsung Internet have their own window, and silence there may mean “installed already”', () => {
    expect(steps(UA.androidFirefox, 'Linux armv8l', 5)).toBe('android');
    expect(steps(UA.chromeAndroid, 'Linux armv8l', 5)).toBeNull();
    expect(steps(UA.samsung, 'Linux armv8l', 5)).toBeNull();
    expect(steps(UA.firefox, 'Win32')).toBeNull();
    expect(steps(UA.chromeDesktop, 'Win32')).toBeNull();
  });
});

describe('the install offer', () => {
  it('Chrome, Edge and Android: offered once the browser says the site can be installed (its own bar is held back)', () => {
    const t = world();
    const app = createInstallApp(t.w);
    app.start();
    expect(app.getSnapshot()).toMatchObject({ offer: 'none', showMenu: false });
    const e = t.promptEvent();
    t.fire('beforeinstallprompt', e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(app.getSnapshot()).toMatchObject({ offer: 'prompt', showMenu: true, installed: false });
  });

  it('Install opens the browser’s own install; once installed, nothing is offered any more', async () => {
    const t = world();
    const app = createInstallApp(t.w);
    app.start();
    const e = t.promptEvent('accepted');
    t.fire('beforeinstallprompt', e);
    expect(await app.install()).toBe('accepted');
    expect(e.prompt).toHaveBeenCalledTimes(1);
    t.fire('appinstalled');
    expect(app.getSnapshot()).toMatchObject({ offer: 'none', installed: true, showMenu: false });
  });

  it('closing the browser’s install window counts as Remind Me Later (the menu item stays for later)', async () => {
    const t = world();
    const app = createInstallApp(t.w);
    app.start();
    t.fire('beforeinstallprompt', t.promptEvent('dismissed'));
    expect(await app.install()).toBe('dismissed');
    // The browser's offer is used up until it makes a new one (the next page load).
    expect(app.getSnapshot().showMenu).toBe(false);
    t.fire('beforeinstallprompt', t.promptEvent());
    expect(app.getSnapshot()).toMatchObject({ showMenu: true });
    expect(t.store instanceof Map && t.store.get(LATER_KEY)).toBe(`${Date.UTC(2026, 10, 13)}|1`);
  });

  it('iPhone and iPad (desktop mode too): the steps, prompt and menu item alike', async () => {
    for (const d of [
      { ua: UA.iPhone, platform: 'iPhone', touch: 5 },
      { ua: UA.iPad, platform: 'iPad', touch: 5 },
      { ua: UA.iPadDesktop, platform: 'MacIntel', touch: 5 },
    ]) {
      const app = createInstallApp(world(d).w);
      app.start();
      expect(app.getSnapshot(), d.ua).toMatchObject({ offer: 'steps', steps: 'ios-safari', showMenu: true, guideOpen: false });
      expect(await app.install()).toBe('guide');
      // One guide for the page (the menu that asked for it closes; the guide stays open until Done).
      expect(app.getSnapshot().guideOpen).toBe(true);
      app.closeGuide();
      expect(app.getSnapshot().guideOpen).toBe(false);
    }
  });

  it('hidden when running installed: display-mode standalone, or iOS’s navigator.standalone', () => {
    const chrome = world({ standalone: true });
    const a = createInstallApp(chrome.w);
    a.start();
    chrome.fire('beforeinstallprompt', chrome.promptEvent());
    expect(a.getSnapshot()).toMatchObject({ installed: true, offer: 'none', showMenu: false });
    const iphone = createInstallApp(world({ ua: UA.iPhone, platform: 'iPhone', touch: 5, iosStandalone: true }).w);
    iphone.start();
    expect(iphone.getSnapshot()).toMatchObject({ installed: true, offer: 'none', showMenu: false });
  });

  it('opened in its own window after installing (display mode changes): hidden at once', () => {
    const t = world();
    const app = createInstallApp(t.w);
    app.start();
    t.fire('beforeinstallprompt', t.promptEvent());
    const seen = vi.fn();
    app.subscribe(seen);
    t.setStandalone(true);
    expect(seen).toHaveBeenCalled();
    expect(app.getSnapshot().showMenu).toBe(false);
  });

  it('browsers that can’t install (Firefox on a computer, an older Safari): nothing offered', () => {
    for (const d of [{ ua: UA.firefox }, { ua: UA.macSafari16, platform: 'MacIntel', touch: 0 }]) {
      const app = createInstallApp(world(d).w);
      app.start();
      expect(app.getSnapshot(), d.ua).toMatchObject({ offer: 'none', showMenu: false });
    }
  });
});

const DAY = 24 * 3600_000;
const IPHONE = { ua: UA.iPhone, platform: 'iPhone', touch: 5 };

/** A page load on this device: the site is opened, and the browser offers the install (not on an iPhone). */
function open(t: ReturnType<typeof world>, offer = true) {
  const app = createInstallApp(t.w);
  app.start();
  app.used();
  if (offer) t.fire('beforeinstallprompt', t.promptEvent());
  return app;
}

describe('when the prompt may come up', () => {
  it('not on the first day the site is used on this device; from the second', () => {
    const t = world();
    const app = open(t);
    expect(app.getSnapshot()).toMatchObject({ mayAsk: false, showMenu: true });
    // The page left open overnight and looked at again.
    t.later(DAY);
    app.used();
    expect(app.getSnapshot().mayAsk).toBe(true);
    expect(open(t).getSnapshot().mayAsk).toBe(true);
  });

  it('a first day still to come (the clock was wrong) starts again today', () => {
    const t = world({ store: new Map([[FIRST_DAY_KEY, '2031-01-01']]) });
    expect(open(t).getSnapshot().mayAsk).toBe(false);
    t.later(DAY);
    expect(open(t).getSnapshot().mayAsk).toBe(true);
  });

  it('the browser’s offer may come late, or never: nothing is asked without one, and that isn’t “installed”', () => {
    const t = world();
    open(t);
    t.later(DAY);
    const app = open(t, false);
    expect(app.getSnapshot()).toMatchObject({ mayAsk: false, installed: false, offer: 'none' });
    expect(t.store instanceof Map && t.store.has(INSTALLED_KEY)).toBe(false);
    t.fire('beforeinstallprompt', t.promptEvent());
    expect(app.getSnapshot().mayAsk).toBe(true);
  });

  it('once per page, and not again the same day: a reload, or a second tab', async () => {
    const t = world();
    open(t);
    t.later(DAY);
    const [one, two] = [open(t), open(t)];
    expect(await one.claim()).toBe(true);
    expect(one.getSnapshot()).toMatchObject({ promptOpen: true, mayAsk: false });
    expect(await two.claim()).toBe(false);
    expect(two.getSnapshot().promptOpen).toBe(false);
    expect(await open(t).claim()).toBe(false);
    t.later(SHOWN_FOR_MS);
    one.used();
    expect(one.getSnapshot().mayAsk).toBe(false);
    expect(open(t).getSnapshot().mayAsk).toBe(true);
  });

  it('storage that throws (a private window, blocked site data): never — it couldn’t remember the answer; the menu item stays', async () => {
    const t = world({ ...IPHONE, store: 'throws' });
    const app = createInstallApp(t.w);
    expect(() => app.start()).not.toThrow();
    app.used();
    t.later(3 * DAY);
    app.used();
    expect(await app.claim()).toBe(false);
    expect(() => {
      app.later();
      app.dismiss();
    }).not.toThrow();
    expect(app.getSnapshot()).toMatchObject({ mayAsk: false, showMenu: true });
  });

  it('storage that is full (reads, never writes): not shown either', async () => {
    const t = world({ store: new Map([[FIRST_DAY_KEY, '2026-11-01']]) });
    t.w.storage!.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    const app = open(t);
    expect(app.getSnapshot().mayAsk).toBe(true);
    expect(await app.claim()).toBe(false);
    expect(app.getSnapshot().promptOpen).toBe(false);
  });
});

describe('the three choices', () => {
  async function asked(over: Parameters<typeof world>[0] = {}) {
    const t = world({ store: new Map([[FIRST_DAY_KEY, '2026-11-01']]), ...over });
    const app = open(t, !over.ua);
    expect(await app.claim()).toBe(true);
    return { t, app, store: t.store as Map<string, string> };
  }

  it('Remind Me Later: a week; the third time it is a Dismiss', async () => {
    const { t, app, store } = await asked();
    app.later();
    expect(app.getSnapshot()).toMatchObject({ promptOpen: false, showMenu: true });
    t.later(LATER_FOR_MS - 1000);
    expect(open(t).getSnapshot().mayAsk).toBe(false);
    t.later(1000);
    const second = open(t);
    expect(await second.claim()).toBe(true);
    second.later();
    expect(store.has(DISMISSED_KEY)).toBe(false);
    t.later(LATER_FOR_MS);
    const third = open(t);
    expect(await third.claim()).toBe(true);
    third.later();
    expect(store.has(DISMISSED_KEY)).toBe(true);
    t.later(400 * DAY);
    expect(open(t).getSnapshot()).toMatchObject({ mayAsk: false, showMenu: true });
  });

  it('Dismiss: never again on this device; the menu item stays', async () => {
    const { t, app } = await asked();
    app.dismiss();
    expect(app.getSnapshot()).toMatchObject({ promptOpen: false, showMenu: true });
    t.later(1000 * DAY);
    expect(open(t).getSnapshot()).toMatchObject({ mayAsk: false, showMenu: true });
  });

  it('Install Now, then the browser’s window closed: Remind Me Later', async () => {
    const { t, app, store } = await asked();
    t.fire('beforeinstallprompt', t.promptEvent('dismissed'));
    await app.install();
    expect(store.get(LATER_KEY)).toMatch(/\|1$/);
    t.fire('beforeinstallprompt', t.promptEvent());
    expect(app.getSnapshot()).toMatchObject({ promptOpen: false, mayAsk: false });
  });

  it('answered in another tab: this tab’s prompt goes too', async () => {
    const { t, app, store } = await asked();
    store.set(DISMISSED_KEY, '1');
    t.otherTab(DISMISSED_KEY);
    expect(app.getSnapshot().promptOpen).toBe(false);
  });

  it('the old card’s Not now is respected for its 90 days', () => {
    const now = Date.UTC(2026, 10, 13);
    const t = world({ ...IPHONE, store: new Map([[FIRST_DAY_KEY, '2026-11-01'], [NOT_NOW_KEY, String(now)]]) });
    t.later(NOT_NOW_FOR_MS - 1000);
    expect(open(t, false).getSnapshot()).toMatchObject({ mayAsk: false, showMenu: true });
    t.later(1000);
    expect(open(t, false).getSnapshot().mayAsk).toBe(true);
    // Something that isn't a time is ignored.
    (t.store as Map<string, string>).set(NOT_NOW_KEY, 'soon');
    expect(open(t, false).getSnapshot().mayAsk).toBe(true);
  });

  it('“I’ve added it” under the steps: not asked again; the menu item stays (this browser can’t tell)', async () => {
    const { t, app } = await asked(IPHONE);
    await app.install();
    app.added();
    expect(app.getSnapshot()).toMatchObject({ guideOpen: false, promptOpen: false, showMenu: true });
    t.later(400 * DAY);
    expect(open(t, false).getSnapshot().mayAsk).toBe(false);
  });
});

describe('already installed', () => {
  const second = () => new Map([[FIRST_DAY_KEY, '2026-11-01']]);

  it('the installed app leaves its mark for the browser it shares storage with', () => {
    const store = second();
    createInstallApp(world({ standalone: true, store }).w).start();
    expect(store.has(INSTALLED_KEY)).toBe(true);
    expect(open(world({ ...IPHONE, store }), false).getSnapshot().mayAsk).toBe(false);
  });

  it('installed, then removed: the browser offers again, the mark goes and it may be asked — unless dismissed', () => {
    const store = second();
    const t = world({ store });
    const app = open(t);
    t.fire('appinstalled');
    expect(store.has(INSTALLED_KEY)).toBe(true);
    expect(app.getSnapshot().promptOpen).toBe(false);
    expect(open(t, false).getSnapshot().mayAsk).toBe(false);
    expect(open(t).getSnapshot().mayAsk).toBe(true);
    expect(store.has(INSTALLED_KEY)).toBe(false);
    store.set(DISMISSED_KEY, '1');
    expect(open(t).getSnapshot().mayAsk).toBe(false);
  });

  it('the browser’s own list names the app: not asked, and remembered', async () => {
    const store = second();
    const t = world({ store, apps: async () => [{ platform: 'webapp' }] });
    const app = open(t);
    expect(await app.claim()).toBe(false);
    expect(app.getSnapshot()).toMatchObject({ promptOpen: false, mayAsk: false });
    expect(store.has(INSTALLED_KEY)).toBe(true);
  });

  it('a list that is empty, about another app, fails or never answers: asked all the same', async () => {
    vi.useFakeTimers();
    try {
      for (const apps of [async () => [], async () => [{ platform: 'play' }], () => Promise.reject(new Error('no')), () => new Promise<never>(() => {})]) {
        const app = open(world({ store: second(), apps }));
        const claimed = app.claim();
        await vi.advanceTimersByTimeAsync(3000);
        expect(await claimed).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the snapshot (for React)', () => {
  it('is the same object until something changes', () => {
    const t = world();
    const app = createInstallApp(t.w);
    app.start();
    const first = app.getSnapshot();
    expect(app.getSnapshot()).toBe(first);
    t.fire('beforeinstallprompt', t.promptEvent());
    expect(app.getSnapshot()).not.toBe(first);
  });
});
