import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { io } from 'socket.io-client';
import { apiBaseUrl } from '../api/client';
import type { DoorAction, DoorStaff, DoorStatus, DoorWeek } from '../api/rooms';
import type { WeatherAnswer, WeatherNow } from '../api/weather';
import { SOCKET_URL } from '../lib/authedSocket';
import { DoorScreen } from '../components/rooms/DoorScreen';
import { RoomsOffDoor } from '../components/rooms-switch/RoomsOffDoor';
import { clearSavedDoorStatus, readSavedDoorStatus, saveDoorStatus } from '../components/rooms/door/door-saved';
import { currentChoice, currentLang, rememberChoice, setLanguage, t as tx } from '../lib/i18n';
import { isLang, type Lang } from '../lib/i18n/core';
import { AuthLanguageSwitch } from '../components/i18n/LanguageSwitch';
import { doorMessage } from '../components/rooms/door/door-messages';

/**
 * 1.28 Meeting rooms stage 1b (owner: a web door screen until the tablet app is signed): /door on any tablet's
 * browser. Paired once with the one-time code from Admin › Manage rooms → Door screens; it then keeps its own
 * device token (this browser only — not anyone's sign-in) and shows the room full screen, live. A turned-off
 * screen goes back to pairing.
 */
export const DOOR_TOKEN_KEY = 'mico360-door-token';

/**
 * Door screen templates (Dec 2026): the Room Display App shows this page in a WebView. It puts its token in
 * localStorage (DOOR_TOKEN_KEY) and sets window.MICO360_DOOR_APP = { version, platform }; the page's heartbeat says
 * the app's version (the app sends none of its own). Unpaired: the app is told at once (it also watches for it).
 */
declare global {
  interface Window {
    MICO360_DOOR_APP?: { version?: string; platform?: string };
    ReactNativeWebView?: { postMessage(message: string): void };
  }
}
export const doorAppVersion = (): string => (typeof window !== 'undefined' && window.MICO360_DOOR_APP?.version) || 'web';
export function tellAppUnpaired(): void {
  try {
    if (typeof window !== 'undefined') window.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'mico-door:unpaired' }));
  } catch {
    /* not inside the app */
  }
}

const readToken = () => {
  try {
    return localStorage.getItem(DOOR_TOKEN_KEY);
  } catch {
    return null;
  }
};
const writeToken = (t: string | null) => {
  try {
    if (t) localStorage.setItem(DOOR_TOKEN_KEY, t);
    else localStorage.removeItem(DOOR_TOKEN_KEY);
  } catch {
    /* private window: paired for this visit only */
  }
};

class DoorRequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function doorFetch<T>(token: string | null, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiBaseUrl}${path}`, {
    method,
    headers: { ...(token ? { 'X-Door-Token': token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { code?: string; message?: string } } | null;
  if (!res.ok) throw new DoorRequestError(json?.error?.message ?? tx('That didn’t work. Please try again.'), json?.error?.code ?? 'ERROR', res.status);
  return json!.data as T;
}

async function batteryLevel(): Promise<number | null> {
  try {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
    return nav.getBattery ? Math.round((await nav.getBattery()).level * 100) : null;
  } catch {
    return null;
  }
}

/**
 * Owner rule (4 Dec 2026): a door screen fits the whole screen with no scrollbars at any size — the page itself
 * (html, body, #root) never scrolls while a door page is shown, and every door state sits in this full-window box.
 */
export function DoorRoot({ children, className = '' }: { children: ReactNode; className?: string }) {
  useLayoutEffect(() => {
    const els = [document.documentElement, document.body, document.getElementById('root')].filter((e): e is HTMLElement => !!e);
    const before = els.map((e) => [e.style.overflow, e.style.height, e.style.overscrollBehavior] as const);
    for (const e of els) {
      e.style.overflow = 'hidden';
      e.style.height = '100dvh';
      e.style.overscrollBehavior = 'none';
    }
    return () =>
      els.forEach((e, i) => {
        [e.style.overflow, e.style.height, e.style.overscrollBehavior] = before[i]!;
      });
  }, []);
  return (
    <main className={`h-dvh w-full overflow-hidden ${className}`} data-door-root>
      {children}
    </main>
  );
}

/** Before the room's day has arrived (or while the server can't be reached). */
export function DoorLoading({ online }: { online: boolean }) {
  return <DoorRoot className="grid place-items-center bg-ground text-ink-2">{online ? tx('Loading the room…') : tx('Reconnecting…')}</DoorRoot>;
}

export function PairForm({ onPaired }: { onPaired: (token: string) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await doorFetch<{ token: string }>(null, 'POST', '/door/pair', { code, appVersion: doorAppVersion() });
      onPaired(r.token);
    } catch (err) {
      setError(err instanceof Error ? doorMessage(err.message) : tx('That code didn’t work.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <DoorRoot className="grid place-items-center bg-ground p-4 text-ink">
      <form onSubmit={submit} className="card w-full max-w-md space-y-4 p-6 [@media(max-height:480px)]:space-y-2 [@media(max-height:480px)]:p-4">
        <AuthLanguageSwitch className="justify-end" />
        <h1 className="font-display text-2xl font-bold">{tx('Set up this door screen')}</h1>
        <p className="text-sm text-ink-2">{tx('An administrator adds the screen in Admin › Manage rooms → Door screens and gives you a code. It lasts 15 minutes.')}</p>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {tx('Pairing code')}
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={PAIRING_EXAMPLE}
            dir="ltr"
            className="min-h-12 rounded-lg border border-line bg-surface px-3 text-xl tracking-widest"
          />
        </label>
        {error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <button type="submit" disabled={busy || code.replace(/[^A-Z0-9]/gi, '').length < 8} className="min-h-12 w-full rounded-xl bg-brand font-semibold text-white disabled:opacity-50">
          {busy ? tx('Pairing…') : tx('Pair this screen')}
        </button>
      </form>
    </DoorRoot>
  );
}

/** What a pairing code looks like (letters and digits, never translated). */
const PAIRING_EXAMPLE = 'ABCD-1234';

/**
 * Arabic version (Dec 2026): a door screen has no signed-in person — its room decides the language (Manage rooms →
 * Screen language). Shown at once, and kept on this device so the next start (also offline) begins in it.
 */
export function useDoorLanguage(language: string | null | undefined): void {
  useEffect(() => {
    if (!isLang(language) || currentChoice() === language) return;
    rememberChoice(language);
    void setLanguage(language);
  }, [language]);
}

/**
 * Owner, 16 Dec 2026: a language chosen on this screen with its language button that the server hasn't confirmed yet
 * (no connection) — kept on this device so a restart still shows it and still tells the room.
 */
export const DOOR_PENDING_LANG_KEY = 'mico360-door-lang-pending';
const readPendingLang = (): Lang | null => {
  try {
    const v = localStorage.getItem(DOOR_PENDING_LANG_KEY);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
};
const writePendingLang = (v: Lang | null) => {
  try {
    if (v) localStorage.setItem(DOOR_PENDING_LANG_KEY, v);
    else localStorage.removeItem(DOOR_PENDING_LANG_KEY);
  } catch {
    /* private window: for this visit only */
  }
};

const browserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/**
 * Door clarity (16 Dec 2026): how long the live connection must be down — after the page loads or after a drop —
 * before the screen looks offline ("Last known" tag, the buttons' reasons). The first second or so of every load,
 * before the socket is up, read as offline. Not waited for: the browser saying it is offline, or a screen that started
 * from its saved copy because the network is truly down.
 */
export const DOOR_OFFLINE_GRACE_MS = 5000;

/** live, or down for less than the grace (and not `now`): treated as live. */
function useGraceLive(raw: boolean, now: boolean, ms = DOOR_OFFLINE_GRACE_MS): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    setOver(false);
    if (raw) return;
    const t = setTimeout(() => setOver(true), ms);
    return () => clearTimeout(t);
  }, [raw, ms]);
  return raw || (!now && !over);
}

export function DoorPage() {
  const [token, setToken] = useState<string | null>(readToken);
  // Offline start (owner, 5 Dec 2026): the last schedule this screen had, until the server answers (door-saved.ts).
  const [saved] = useState(() => readSavedDoorStatus(token));
  const [status, setStatus] = useState<DoorStatus | null>(() => saved?.status ?? null);
  const [syncedAt, setSyncedAt] = useState<number | null>(() => saved?.savedAt ?? null);
  // Until the first answer, a screen started from its saved copy counts as offline (its buttons stay off).
  const [online, setOnline] = useState(() => !saved && browserOnline());
  const [socketUp, setSocketUp] = useState(false);
  const [netUp, setNetUp] = useState(browserOnline);
  // An offline start: no answer yet and the first read failed for want of a network (shown offline at once).
  const answered = useRef(false);
  const [firstFailed, setFirstFailed] = useState(false);
  // Owner, 16 Dec 2026: the language button — shown at once; the room's language until the server confirms it.
  // pending.saved: the server took it — the next status read after that is the truth again.
  const [pendingLang, setPendingLangState] = useState<{ lang: Lang; saved: boolean; seq: number } | null>(() => {
    const lang = readPendingLang();
    return lang ? { lang, saved: false, seq: 0 } : null;
  });
  const pendingRef = useRef(pendingLang);
  const setPendingLang = useCallback((p: { lang: Lang; saved: boolean; seq: number } | null) => {
    pendingRef.current = p;
    setPendingLangState(p);
    writePendingLang(p && !p.saved ? p.lang : null);
  }, []);
  const loadSeq = useRef(0);
  useDoorLanguage(pendingLang?.lang ?? status?.language);
  // Dec 2026: meeting rooms turned off (System Settings) — "not in use"; still paired (the token is kept).
  const [roomsOff, setRoomsOff] = useState(false);

  const unpair = useCallback(() => {
    tellAppUnpaired();
    clearSavedDoorStatus();
    writeToken(null);
    setToken(null);
    setStatus(null);
    setSyncedAt(null);
    setPendingLang(null); // a language not yet sent belonged to that room
  }, [setPendingLang]);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const seq = ++loadSeq.current;
      const s = await doorFetch<DoorStatus>(token, 'GET', '/door/status');
      // A read begun after the language was saved: the room's language is the server's again.
      const p = pendingRef.current;
      if (p?.saved && seq > p.seq) setPendingLang(null);
      const at = Date.now();
      setStatus(s);
      setSyncedAt(at);
      saveDoorStatus(token, s, at);
      answered.current = true;
      setFirstFailed(false);
      setOnline(true);
      setRoomsOff(false);
    } catch (err) {
      if (err instanceof DoorRequestError && err.code === 'DOOR_UNPAIRED') unpair();
      else if (err instanceof DoorRequestError && err.code === 'ROOMS_OFF') {
        clearSavedDoorStatus();
        setRoomsOff(true);
        setOnline(true);
      } else {
        setRoomsOff(false);
        setOnline(false);
        if (!answered.current) setFirstFailed(true);
      }
    }
  }, [token, unpair, setPendingLang]);

  /** Send the screen's language to the room. later: no connection (sent again soon); refused: the server said no. */
  const saveLanguage = useCallback(
    async (lang: Lang, roomId: string): Promise<'saved' | 'later' | 'refused'> => {
      if (!token) return 'refused';
      try {
        await doorFetch(token, 'POST', '/door/language', { language: lang, roomId });
        if (pendingRef.current?.lang !== lang) return 'saved'; // tapped again meanwhile: that one is sent too
        setStatus((s) => (s ? { ...s, language: lang } : s));
        setPendingLang({ lang, saved: true, seq: loadSeq.current });
        void load();
        return 'saved';
      } catch (err) {
        const status = err instanceof DoorRequestError ? err.status : 0;
        if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
          if (err instanceof DoorRequestError && err.code === 'DOOR_UNPAIRED') unpair();
          if (pendingRef.current?.lang === lang) setPendingLang(null);
          return 'refused';
        }
        return 'later';
      }
    },
    [token, load, unpair, setPendingLang],
  );
  const roomId = status?.room.id ?? null;
  const tapped = useRef(false);
  const changeLanguage = useCallback(
    async (lang: Lang): Promise<'saved' | 'later' | 'refused'> => {
      if (!roomId) return 'refused';
      const before = currentLang();
      setPendingLang({ lang, saved: false, seq: loadSeq.current });
      tapped.current = true; // this tap sends it itself (the retry below waits its turn)
      // The screen changes at once (its words loaded first), whatever the network does.
      rememberChoice(lang);
      await setLanguage(lang).catch(() => undefined);
      const r = await saveLanguage(lang, roomId);
      // Refused: back to the language it had (before its note is written).
      if (r === 'refused') {
        rememberChoice(before);
        await setLanguage(before).catch(() => undefined);
      }
      return r;
    },
    [roomId, saveLanguage, setPendingLang],
  );
  // Not saved yet (no connection): sent again each time the room is read again — every 30 seconds, when the live
  // channel or the network comes back, and on every change the server announces.
  const unsaved = pendingLang && !pendingLang.saved ? pendingLang.lang : null;
  // Door clarity (owner, 16 Dec 2026): what became of a language sent again — the screen says it was saved, or plainly
  // that the room refused it (the screen has gone back to the room's language).
  const [languageNotice, setLanguageNotice] = useState<{ result: 'saved' | 'refused'; seq: number } | null>(null);
  useEffect(() => {
    if (!unsaved || !roomId) return;
    if (tapped.current) tapped.current = false; // the tap is sending it now
    else
      void saveLanguage(unsaved, roomId).then((r) => {
        if (r !== 'later') setLanguageNotice((n) => ({ result: r, seq: (n?.seq ?? 0) + 1 }));
      });
  }, [unsaved, roomId, syncedAt, saveLanguage]);

  // The room's day: now, every 30 seconds (Starting soon, Busy…), and whenever the server says it changed.
  useEffect(() => {
    if (!token) return;
    void load();
    const t = setInterval(() => void load(), 30_000);
    const socket = io(SOCKET_URL, { auth: { doorToken: token }, transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      setSocketUp(true);
      void load();
    });
    socket.on('disconnect', () => setSocketUp(false));
    socket.on('door:changed', () => void load());
    // Dec 2026: an administrator turned meeting rooms on or off — ask again at once (the 30-second check would too).
    socket.on('config:changed', () => void load());
    socket.on('door:unpaired', unpair);
    // Every minute: still here (battery, version) — an administrator is told when a screen goes quiet.
    const beat = async () => {
      try {
        await doorFetch(token, 'POST', '/door/heartbeat', { battery: await batteryLevel(), appVersion: doorAppVersion() });
      } catch (err) {
        if (err instanceof DoorRequestError && err.code === 'DOOR_UNPAIRED') unpair();
      }
    };
    void beat();
    const h = setInterval(() => void beat(), 60_000);
    // The network is back (or gone): ask at once rather than at the next 30-second check.
    const up = () => {
      setNetUp(true);
      void load();
    };
    const down = () => {
      setNetUp(false);
      setOnline(false);
    };
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      clearInterval(t);
      clearInterval(h);
      socket.close();
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [token, load, unpair]);

  // Offline only once really down a moment (see DOOR_OFFLINE_GRACE_MS); at once when the browser says so or on an offline start.
  const live = useGraceLive(online && socketUp && netUp, !netUp || firstFailed);
  if (!token) {
    return (
      <PairForm
        onPaired={(t) => {
          writeToken(t);
          setToken(t);
        }}
      />
    );
  }
  if (roomsOff) return <RoomsOffDoor />;
  if (!status) {
    return <DoorLoading online={online} />;
  }
  const setFresh = (s: DoorStatus) => {
    const at = Date.now();
    setStatus(s);
    setSyncedAt(at);
    saveDoorStatus(token, s, at);
  };
  return <PairedDoor token={token} status={status} setStatus={setFresh} live={live} syncedAt={syncedAt} load={load} changeLanguage={changeLanguage} languagePending={!!unsaved} languageNotice={languageNotice} />;
}

/**
 * Weather (owner, 16 Dec 2026): the room's weather (its building's city, else its company's) from the server — never
 * from Open-Meteo or the tablet's location. Read when the screen starts, every 10 minutes, and soon after the room's
 * data changes (an administrator turned it off for this design, or chose a city): at most every 15 seconds. A failed
 * read keeps what is shown; switched off or no reading: nothing.
 */
export const DOOR_WEATHER_EVERY_MS = 10 * 60_000;
const DOOR_WEATHER_GAP_MS = 15_000;
function useDoorWeather(token: string, changed: unknown): WeatherNow | null {
  const [weather, setWeather] = useState<WeatherNow | null>(null);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const read = useCallback(async () => {
    last.current = Date.now();
    try {
      const r = await doorFetch<WeatherAnswer>(token, 'GET', '/door/weather');
      setWeather(r.enabled ? r.weather : null);
    } catch {
      /* keep what is shown */
    }
  }, [token]);
  useEffect(() => {
    const wait = Math.max(0, last.current + DOOR_WEATHER_GAP_MS - Date.now());
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void read(), wait);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [read, changed]);
  useEffect(() => {
    const every = setInterval(() => void read(), DOOR_WEATHER_EVERY_MS);
    return () => clearInterval(every);
  }, [read]);
  return weather;
}

function PairedDoor({ token, status, setStatus, live, syncedAt, load, changeLanguage, languagePending, languageNotice }: { token: string; status: DoorStatus; setStatus: (s: DoorStatus) => void; live: boolean; syncedAt: number | null; load: () => Promise<void>; changeLanguage: (lang: Lang) => Promise<'saved' | 'later' | 'refused'>; languagePending: boolean; languageNotice: { result: 'saved' | 'refused'; seq: number } | null }) {
  // Owner 4 Dec: "Who are you?" for a booking made at the door — the staff who may book the room.
  const staff = useCallback((q: string) => doorFetch<{ people: DoorStaff[]; more: boolean }>(token, 'GET', `/door/people${q ? `?q=${encodeURIComponent(q)}` : ''}`), [token]);
  const onDone = useCallback(() => void load(), [load]);
  // Owner, 5 Dec 2026: the Next 7 days list (look only).
  const week = useCallback(() => doorFetch<DoorWeek>(token, 'GET', '/door/week'), [token]);
  const weather = useDoorWeather(token, status);
  return (
    <DoorRoot>
      <DoorScreen
        status={status}
        online={live}
        lastSynced={syncedAt}
        act={(action: DoorAction, minutes, person) => doorFetch<{ message: string; status: DoorStatus }>(token, 'POST', '/door/actions', { action, minutes, ...(person ? { userId: person.userId, pin: person.pin } : {}) }).then((r) => {
          setStatus(r.status);
          return r;
        })}
        qr={(action, minutes) => doorFetch(token, 'POST', '/door/qr', { action, minutes })}
        qrState={(t) => doorFetch(token, 'GET', `/door/qr/${encodeURIComponent(t)}`)}
        staff={staff}
        week={week}
        changeLanguage={changeLanguage}
        languagePending={languagePending}
        languageNotice={languageNotice}
        onDone={onDone}
        weather={weather}
      />
    </DoorRoot>
  );
}
