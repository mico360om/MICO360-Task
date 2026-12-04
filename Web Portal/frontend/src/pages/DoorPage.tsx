import { useCallback, useEffect, useLayoutEffect, useState, type FormEvent, type ReactNode } from 'react';
import { io } from 'socket.io-client';
import { apiBaseUrl } from '../api/client';
import type { DoorAction, DoorStaff, DoorStatus } from '../api/rooms';
import { SOCKET_URL } from '../lib/authedSocket';
import { DoorScreen } from '../components/rooms/DoorScreen';
import { RoomsOffDoor } from '../components/rooms-switch/RoomsOffDoor';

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
  if (!res.ok) throw new DoorRequestError(json?.error?.message ?? 'That didn’t work. Please try again.', json?.error?.code ?? 'ERROR', res.status);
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
  return <DoorRoot className="grid place-items-center bg-ground text-ink-2">{online ? 'Loading the room…' : 'Reconnecting…'}</DoorRoot>;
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
      setError(err instanceof Error ? err.message : 'That code didn’t work.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <DoorRoot className="grid place-items-center bg-ground p-4 text-ink">
      <form onSubmit={submit} className="card w-full max-w-md space-y-4 p-6 [@media(max-height:480px)]:space-y-2 [@media(max-height:480px)]:p-4">
        <h1 className="font-display text-2xl font-bold">Set up this door screen</h1>
        <p className="text-sm text-ink-2">An administrator adds the screen in Admin › Manage rooms → Door screens and gives you a code. It lasts 15 minutes.</p>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Pairing code
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="ABCD-1234"
            className="min-h-12 rounded-lg border border-line bg-surface px-3 text-xl tracking-widest"
          />
        </label>
        {error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <button type="submit" disabled={busy || code.replace(/[^A-Z0-9]/gi, '').length < 8} className="min-h-12 w-full rounded-xl bg-brand font-semibold text-white disabled:opacity-50">
          {busy ? 'Pairing…' : 'Pair this screen'}
        </button>
      </form>
    </DoorRoot>
  );
}

export function DoorPage() {
  const [token, setToken] = useState<string | null>(readToken);
  const [status, setStatus] = useState<DoorStatus | null>(null);
  const [online, setOnline] = useState(true);
  const [socketUp, setSocketUp] = useState(false);
  // Dec 2026: meeting rooms turned off (System Settings) — "not in use"; still paired (the token is kept).
  const [roomsOff, setRoomsOff] = useState(false);

  const unpair = useCallback(() => {
    tellAppUnpaired();
    writeToken(null);
    setToken(null);
    setStatus(null);
  }, []);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setStatus(await doorFetch<DoorStatus>(token, 'GET', '/door/status'));
      setOnline(true);
      setRoomsOff(false);
    } catch (err) {
      if (err instanceof DoorRequestError && err.code === 'DOOR_UNPAIRED') unpair();
      else if (err instanceof DoorRequestError && err.code === 'ROOMS_OFF') {
        setRoomsOff(true);
        setOnline(true);
      } else {
        setRoomsOff(false);
        setOnline(false);
      }
    }
  }, [token, unpair]);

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
    return () => {
      clearInterval(t);
      clearInterval(h);
      socket.close();
    };
  }, [token, load, unpair]);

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
  return <PairedDoor token={token} status={status} setStatus={setStatus} live={online && socketUp && (typeof navigator === 'undefined' || navigator.onLine !== false)} load={load} />;
}

function PairedDoor({ token, status, setStatus, live, load }: { token: string; status: DoorStatus; setStatus: (s: DoorStatus) => void; live: boolean; load: () => Promise<void> }) {
  // Owner 4 Dec: "Who are you?" for a booking made at the door — the staff who may book the room.
  const staff = useCallback((q: string) => doorFetch<{ people: DoorStaff[]; more: boolean }>(token, 'GET', `/door/people${q ? `?q=${encodeURIComponent(q)}` : ''}`), [token]);
  const onDone = useCallback(() => void load(), [load]);
  return (
    <DoorRoot>
      <DoorScreen
        status={status}
        online={live}
        act={(action: DoorAction, minutes, person) => doorFetch<{ message: string; status: DoorStatus }>(token, 'POST', '/door/actions', { action, minutes, ...(person ? { userId: person.userId, pin: person.pin } : {}) }).then((r) => {
          setStatus(r.status);
          return r;
        })}
        qr={(action, minutes) => doorFetch(token, 'POST', '/door/qr', { action, minutes })}
        qrState={(t) => doorFetch(token, 'GET', `/door/qr/${encodeURIComponent(t)}`)}
        staff={staff}
        onDone={onDone}
      />
    </DoorRoot>
  );
}
