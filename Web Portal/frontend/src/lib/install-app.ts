import { useSyncExternalStore } from 'react';

/**
 * Installable website (13 Nov 2026; the smart prompt, 25 Dec 2026): "Install App" where the browser can install the
 * site (Chrome, Edge, Samsung Internet, Opera — its `beforeinstallprompt`), and the steps for this browser where the
 * person does it by hand (iPhone and iPad, Safari on a Mac, Firefox on Android, a page opened inside another app).
 * Nothing is offered once the site runs installed (its own window: display-mode standalone, or iOS's
 * navigator.standalone), after `appinstalled`, or where the browser can't install.
 *
 * Two places offer it: the account menu's Install App (whenever there is something to offer) and the small prompt in
 * the corner (components/install/InstallPromptHost), which also needs `mayAsk`: from the second day the site is used
 * on this device, and only while the person hasn't put it off, dismissed it or installed the app.
 *
 * What the person chose is kept per device. Storage may be unusable (a private window, blocked site data): every
 * access is guarded, and without it the prompt never shows — it couldn't remember the answer (the menu item stays).
 */

/** The old Dashboard card's "Not now" (until 25 Dec 2026): still respected for its 90 days, never written any more. */
export const NOT_NOW_KEY = 'mico360.installApp.notNowAt';
export const NOT_NOW_FOR_MS = 90 * 24 * 60 * 60 * 1000;
/** Device-wide (like the theme): the prompt is about this device, whoever is signed in. */
const KEYS = 'mico360.installApp.';
/** The first day the site was used on this device (local, YYYY-MM-DD). */
export const FIRST_DAY_KEY = `${KEYS}firstDay`;
/** Remind Me Later: when, and how many times — `<ms>|<count>`. */
export const LATER_KEY = `${KEYS}later`;
export const LATER_FOR_MS = 7 * 24 * 60 * 60 * 1000;
/** The third Remind Me Later is a Dismiss. */
export const LATER_MAX = 3;
/** Dismiss: when. For good. */
export const DISMISSED_KEY = `${KEYS}dismissed`;
/** The app is installed here, as far as this device knows: when that was noticed. */
export const INSTALLED_KEY = `${KEYS}installed`;
/** The prompt last came up here (in any tab): a reload or a second tab doesn't show it again the same day. */
export const SHOWN_KEY = `${KEYS}shownAt`;
export const SHOWN_FOR_MS = 24 * 60 * 60 * 1000;
/** The browser's list of installed apps is waited for this long. */
const RELATED_WAIT_MS = 3000;

/** Chrome's event: the site can be installed; `prompt()` opens the browser's own install window, once. */
export interface BeforeInstallPromptEvent {
  preventDefault: () => void;
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface DeviceFacts {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
}

export interface InstallWorld {
  addEventListener: (type: 'beforeinstallprompt' | 'appinstalled', fn: (e: unknown) => void) => void;
  /** Running in its own window (display-mode standalone, fullscreen, minimal-ui or window controls overlay). */
  displayModeStandalone: () => boolean;
  onDisplayModeChange: (fn: () => void) => void;
  navigator: DeviceFacts & { standalone?: boolean };
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } | null;
  /** Another tab changed this device's storage (null: all of it was cleared). */
  onStorageChange?: (fn: (key: string | null) => void) => void;
  /** navigator.getInstalledRelatedApps, where the browser has it (the manifest names the site itself). */
  installedApps?: () => Promise<{ platform: string }[]>;
  now: () => number;
}

/** 'prompt': the browser's own install; 'steps': this browser's steps, done by hand; 'none': nothing to offer. */
export type InstallOffer = 'prompt' | 'steps' | 'none';

/** Whose steps. 'in-app': the page is open inside another app (a chat app's own browser), which can't install. */
export type InstallSteps = 'ios-safari' | 'ios-chrome' | 'ios-edge' | 'ios-other' | 'mac-safari' | 'android' | 'in-app';

export interface InstallSnapshot {
  offer: InstallOffer;
  /** The steps, when the offer is 'steps'. */
  steps: InstallSteps | null;
  /** This page runs installed, or was installed just now (not: installed some time before, `mayAsk` knows that). */
  installed: boolean;
  /** The corner prompt may come up on this device today (what else is on the page is the host's matter). */
  mayAsk: boolean;
  /** The corner prompt has its turn (claim) and is waiting for an answer — here or in another tab. */
  promptOpen: boolean;
  /** The account menu's "Install App". */
  showMenu: boolean;
  /** The steps are open (one window for the page: it outlives the menu or prompt that opened it). */
  guideOpen: boolean;
}

/** iPhone, iPad, iPod — and an iPad in desktop mode (a "Mac" with a touch screen). */
export function isAppleTouchDevice(d: DeviceFacts): boolean {
  if (/\b(iPhone|iPad|iPod)\b/.test(d.userAgent)) return true;
  return d.platform === 'MacIntel' && d.maxTouchPoints > 1;
}

/** Apps whose links open in a browser of their own: Facebook, Instagram, WhatsApp, LinkedIn, Teams, the Google app… */
const IN_APP = /\b(FBAN|FBAV|FB_IAB|Instagram|WhatsApp|LinkedInApp|Snapchat|Twitter|MicroMessenger|Line|GSA|musical_ly|BytedanceWebview|TeamsMobile\w*)\b/;

/**
 * The steps for a browser that has no install window of its own, or null: it has one (Chrome, Edge, Samsung Internet
 * and Opera — when they don't offer it the app is installed or can't be, and nothing says which), or it can't install.
 */
export function stepsFor(d: DeviceFacts): InstallSteps | null {
  const ua = d.userAgent;
  if (isAppleTouchDevice(d)) {
    // A page inside another iPhone app: no "Safari" in its name (the installed app hasn't either: asked before).
    if (IN_APP.test(ua) || !/\bSafari\//.test(ua)) return 'in-app';
    if (/\bCriOS\//.test(ua)) return 'ios-chrome';
    if (/\bEdgiOS\//.test(ua)) return 'ios-edge';
    if (/\b(FxiOS|OPiOS|OPT|DuckDuckGo|Ddg|Brave|YaBrowser)\b/.test(ua)) return 'ios-other';
    return 'ios-safari';
  }
  if (/\bAndroid\b/.test(ua)) {
    if (/\b(Firefox|DuckDuckGo)\//.test(ua)) return 'android';
    if (IN_APP.test(ua) || /;\s*wv\)/.test(ua)) return 'in-app';
    return null;
  }
  // Safari 17 added "Add to Dock" (with macOS Sonoma; an older macOS can't be told from here, the steps say so).
  const safari = /\bVersion\/(\d+)[\d.]* Safari\//.exec(ua);
  if (/\bMacintosh\b/.test(ua) && safari && Number(safari[1]) >= 17 && !/\b(Chrome|Chromium|Edg|OPR|Firefox)\//.test(ua)) return 'mac-safari';
  return null;
}

export type InstallResult = 'accepted' | 'dismissed' | 'guide' | 'unavailable';

/** The device's own day. */
function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function createInstallApp(w: InstallWorld) {
  let promptEvent: BeforeInstallPromptEvent | null = null;
  let installedEvent = false;
  /** The browser's own list says the app is installed. */
  let listed = false;
  /** Asked already by this page (once per page, whatever the storage says). */
  let asked = false;
  let promptOpen = false;
  let guideOpen = false;
  let snapshot: InstallSnapshot | null = null;
  const listeners = new Set<() => void>();
  const byHand = stepsFor(w.navigator);

  const runsInstalled = () => w.displayModeStandalone() || w.navigator.standalone === true;
  const installed = () => installedEvent || runsInstalled();

  function get(key: string): string | null {
    try {
      return w.storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
  /** Written and there to be read again? */
  function set(key: string, value: string): boolean {
    try {
      w.storage?.setItem(key, value);
    } catch {
      return false;
    }
    return get(key) === value;
  }
  function remove(key: string): void {
    try {
      w.storage?.removeItem(key);
    } catch {
      // Nothing was kept either.
    }
  }
  /** Less than `ms` since the time kept there (something else there: no). */
  function within(raw: string | null | undefined, ms: number): boolean {
    const at = raw ? Number(raw) : NaN;
    return Number.isFinite(at) && w.now() - at < ms;
  }
  const laterCount = () => Number(get(LATER_KEY)?.split('|')[1]) || 0;

  /** Installed, dismissed or put off on this device. */
  const answered = () =>
    installed() || !!get(INSTALLED_KEY) || !!get(DISMISSED_KEY) || within(get(NOT_NOW_KEY), NOT_NOW_FOR_MS) || within(get(LATER_KEY)?.split('|')[0], LATER_FOR_MS);

  function mayAsk(): boolean {
    const first = get(FIRST_DAY_KEY);
    return !!first && first !== dayOf(w.now()) && !asked && !answered() && !within(get(SHOWN_KEY), SHOWN_FOR_MS);
  }

  function compute(): InstallSnapshot {
    const isInstalled = installed();
    const steps = isInstalled || promptEvent ? null : byHand;
    const offer: InstallOffer = isInstalled ? 'none' : promptEvent ? 'prompt' : steps ? 'steps' : 'none';
    return { offer, steps, installed: isInstalled, mayAsk: offer !== 'none' && mayAsk(), promptOpen: promptOpen && offer !== 'none' && !answered(), showMenu: offer !== 'none', guideOpen: guideOpen && offer === 'steps' };
  }

  function changed() {
    snapshot = null;
    for (const fn of listeners) fn();
  }

  function markInstalled() {
    if (!get(INSTALLED_KEY)) set(INSTALLED_KEY, String(w.now()));
  }

  /** The prompt goes, for this page at least. */
  function close() {
    asked = true;
    promptOpen = false;
    changed();
  }

  function later() {
    if (!get(DISMISSED_KEY)) {
      const count = laterCount() + 1;
      set(LATER_KEY, `${w.now()}|${count}`);
      if (count >= LATER_MAX) set(DISMISSED_KEY, String(w.now()));
    }
    close();
  }

  return {
    start() {
      // The installed app leaves its mark for the browser it shares this storage with.
      if (runsInstalled()) markInstalled();
      w.addEventListener('beforeinstallprompt', (e) => {
        const event = e as BeforeInstallPromptEvent;
        // Our own prompt and menu item offer it: the browser's own bar (Android) is held back.
        event.preventDefault();
        promptEvent = event;
        // Offered (again), so it isn't installed: it was removed since. What the person chose still holds.
        if (!listed && !installed()) remove(INSTALLED_KEY);
        changed();
      });
      w.addEventListener('appinstalled', () => {
        installedEvent = true;
        promptEvent = null;
        markInstalled();
        changed();
      });
      w.onDisplayModeChange(() => {
        if (runsInstalled()) markInstalled();
        changed();
      });
      // Answered or installed in another tab: this one follows.
      w.onStorageChange?.((key) => {
        if (key === null || key.startsWith(KEYS)) changed();
      });
    },
    getSnapshot(): InstallSnapshot {
      return (snapshot ??= compute());
    },
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** The site is in use on this device now (a staff page opened, or shown again): the first day is kept. */
    used() {
      const first = get(FIRST_DAY_KEY);
      // (A first day still to come: the device's clock was wrong then.)
      if (!first || first > dayOf(w.now())) set(FIRST_DAY_KEY, dayOf(w.now()));
      changed();
    },
    /**
     * About to ask: the last look (the browser's own list of installed apps, another tab), and the prompt's turn is
     * taken on this device. False: not now.
     */
    async claim(): Promise<boolean> {
      if (!compute().mayAsk) return false;
      const none: { platform: string }[] = [];
      const apps = await Promise.race([
        (w.installedApps?.() ?? Promise.resolve(none)).catch(() => none),
        new Promise<typeof none>((done) => setTimeout(() => done(none), RELATED_WAIT_MS)),
      ]);
      if (apps.some((a) => a.platform === 'webapp')) {
        listed = true;
        markInstalled();
      }
      const ok = compute().mayAsk && set(SHOWN_KEY, String(w.now()));
      asked = true;
      promptOpen = ok;
      changed();
      return ok;
    },
    later,
    dismiss() {
      set(DISMISSED_KEY, String(w.now()));
      close();
    },
    closeGuide() {
      guideOpen = false;
      changed();
    },
    /** "I've added it", under steps whose browser can't tell: not asked again. */
    added() {
      markInstalled();
      guideOpen = false;
      changed();
    },
    /** Install App: the browser's install window, or 'guide' (this browser's steps open: guideOpen). */
    async install(): Promise<InstallResult> {
      const offer = compute().offer;
      if (offer === 'steps') {
        guideOpen = true;
        changed();
        return 'guide';
      }
      if (offer !== 'prompt' || !promptEvent) return 'unavailable';
      const event = promptEvent;
      // A browser's offer works once.
      promptEvent = null;
      let outcome: 'accepted' | 'dismissed' = 'dismissed';
      try {
        await event.prompt();
        outcome = (await event.userChoice).outcome;
      } catch {
        outcome = 'dismissed';
      }
      if (outcome === 'dismissed') later();
      else close();
      return outcome;
    },
  };
}

export type InstallApp = ReturnType<typeof createInstallApp>;

const DISPLAY_MODES = ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'].map((m) => `(display-mode: ${m})`);

type AppsNavigator = Navigator & { standalone?: boolean; getInstalledRelatedApps?: () => Promise<{ platform: string }[]> };

/** The browser's own world, for main.tsx. */
export function browserInstallWorld(): InstallWorld {
  const queries = typeof window.matchMedia === 'function' ? DISPLAY_MODES.map((q) => window.matchMedia(q)) : [];
  const nav = navigator as AppsNavigator;
  let storage: InstallWorld['storage'] = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  return {
    addEventListener: (type, fn) => window.addEventListener(type, fn),
    displayModeStandalone: () => queries.some((q) => q.matches),
    onDisplayModeChange: (fn) => {
      for (const q of queries) q.addEventListener?.('change', fn);
    },
    navigator: {
      userAgent: navigator.userAgent,
      platform: navigator.platform ?? '',
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      standalone: nav.standalone,
    },
    storage,
    onStorageChange: (fn) => window.addEventListener('storage', (e) => fn(e.key)),
    installedApps: async () => (await nav.getInstalledRelatedApps?.()) ?? [],
    now: () => Date.now(),
  };
}

let current: InstallApp | null = null;

/** Started once by main.tsx, before the page renders: the browser's offer can come at any moment. */
export function startInstallApp(world: InstallWorld = browserInstallWorld()): InstallApp {
  if (!current) {
    current = createInstallApp(world);
    current.start();
  }
  return current;
}

/** Tests: forget the page's install state. */
export function resetInstallAppForTests(): void {
  current = null;
}

const NOTHING: InstallSnapshot = { offer: 'none', steps: null, installed: false, mayAsk: false, promptOpen: false, showMenu: false, guideOpen: false };
const noop = () => () => {};
const nothing = () => {};
type Actions = Pick<InstallApp, 'install' | 'later' | 'dismiss' | 'used' | 'claim' | 'closeGuide' | 'added'>;
const NO_ACTIONS: Actions = { install: async () => 'unavailable', later: nothing, dismiss: nothing, used: nothing, claim: async () => false, closeGuide: nothing, added: nothing };

/** The page's install offer for React (nothing at all where main.tsx didn't start it). */
export function useInstallApp(): InstallSnapshot & Actions {
  const app = current;
  const snap = useSyncExternalStore(app ? app.subscribe : noop, app ? app.getSnapshot : () => NOTHING, () => NOTHING);
  const { install, later, dismiss, used, claim, closeGuide, added } = app ?? NO_ACTIONS;
  return { ...snap, install, later, dismiss, used, claim, closeGuide, added };
}
