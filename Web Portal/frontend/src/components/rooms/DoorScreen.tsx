import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { DoorAction, DoorBooking, DoorPerson, DoorStatus } from '../../api/rooms';
import { QrCode } from '../training/QrCode';

/**
 * 1.28 Meeting rooms stage 1b: the door screen — the same screen on a paired tablet's browser (/door) and as the
 * preview in Admin › Manage rooms. Landscape: the room's state (Free / Busy / Starting soon) big in the room's
 * colour, the meeting in the room now, the rest of today, and the buttons the room has turned on — each asks who is
 * at the door the room's way (tap your name from the booking's people, then your PIN; a QR code for a signed-in
 * phone; or nobody — Book now never needs a PIN, owner change 3 Dec). Offline it says
 * "Reconnecting" and its buttons wait (a door action is never kept to send later).
 */
export interface DoorScreenProps {
  status: DoorStatus;
  /** false: the connection dropped — the last known day is shown with "Reconnecting". */
  online: boolean;
  /** The preview: buttons shown, not usable. */
  readOnly?: boolean;
  /** person: who tapped their name and the PIN they typed (null: nobody needs to say). */
  act?(action: DoorAction, minutes: number | null, person: { userId: string; pin: string } | null): Promise<{ message: string }>;
  qr?(action: DoorAction, minutes: number | null): Promise<{ token: string; url: string; expiresAt: string }>;
  qrState?(token: string): Promise<{ done: boolean; expired: boolean; result: string | null }>;
  /** After an action: read the room again. */
  onDone?(): void;
}

const clock = (iso: string, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
const STATE_WORD = { FREE: 'Free', BUSY: 'Busy', SOON: 'Starting soon' } as const;
const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That didn’t work. Please try again.');

/** people: who may do it at the door (the booking's people) — PIN rooms. */
type Pending = { action: DoorAction; minutes: number | null; label: string; people: DoorPerson[] };

export function DoorScreen({ status, online, readOnly = false, act, qr, qrState, onDone }: DoorScreenProps) {
  const tz = status.room.timeZone;
  const [now, setNow] = useState(() => new Date());
  const [asking, setAsking] = useState<Pending | null>(null);
  const [pin, setPin] = useState('');
  const [who, setWho] = useState<DoorPerson | null>(null);
  const [qrCode, setQrCode] = useState<{ token: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // QA 1.28 #5: the dialog is a proper modal — focus moves in, stays in, Escape closes, focus goes back to the opener.
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => () => {
    if (messageTimer.current) clearTimeout(messageTimer.current);
  }, []);

  const say = (text: string, ok: boolean) => {
    setMessage({ text, ok });
    if (messageTimer.current) clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setMessage(null), 8000);
  };
  const close = () => {
    setAsking(null);
    setPin('');
    setWho(null);
    setQrCode(null);
  };
  const open = (p: Pending) => {
    if (!asking) openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsking(p);
  };
  const isOpen = !!asking;
  // Into the dialog on open and on each step (the first name, the keypad, or the QR's Cancel).
  useEffect(() => {
    if (!isOpen) return;
    const first = dialogRef.current?.querySelector<HTMLElement>('button:not([disabled])');
    first?.focus();
  }, [isOpen, who, qrCode]);
  // Closed: back to the button that opened it (when it is still there).
  useEffect(() => {
    if (isOpen) return;
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) opener.focus();
  }, [isOpen]);
  const onDialogKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')];
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  async function run(p: Pending, person: { userId: string; pin: string } | null) {
    if (!act) return;
    setBusy(true);
    try {
      const r = await act(p.action, p.minutes, person);
      close();
      say(r.message, true);
      onDone?.();
    } catch (err) {
      setPin('');
      say(errorText(err), false);
      if (status.door.identify !== 'PIN') close();
    } finally {
      setBusy(false);
    }
  }

  async function start(p: Pending) {
    if (readOnly || !online || busy) return;
    setMessage(null);
    if (status.door.identify === 'ANYONE') return run(p, null);
    if (status.door.identify === 'PIN') return p.action === 'BOOK_NOW' ? run(p, null) : open(p);
    if (!qr) return;
    setBusy(true);
    try {
      const code = await qr(p.action, p.minutes);
      open(p);
      setQrCode({ token: code.token, url: code.url });
    } catch (err) {
      say(errorText(err), false);
    } finally {
      setBusy(false);
    }
  }

  // QR: wait for the phone (asked every 2 seconds; the code lasts 2 minutes).
  useEffect(() => {
    if (!qrCode || !qrState) return;
    let stop = false;
    const t = setInterval(async () => {
      try {
        const s = await qrState(qrCode.token);
        if (stop) return;
        if (s.done) {
          close();
          say(s.result ?? 'Done.', true);
          onDone?.();
        } else if (s.expired) {
          close();
          say('The code ran out. Tap the button again.', false);
        }
      } catch {
        /* offline for a moment: try again */
      }
    }, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [qrCode, qrState, onDone]);

  const colour = status.room.colour && /^#[0-9a-f]{6}$/i.test(status.room.colour) ? status.room.colour : '#2F6B4F';
  const current = status.current;
  const minutesLeft = current ? Math.max(0, Math.round((Date.parse(current.endAt) - now.getTime()) / 60_000)) : 0;
  const checkInPeople = [current, status.next].find((b) => b && b.id === status.checkInId)?.people ?? [];
  const nowPeople = current?.people ?? [];
  const buttons: Pending[] = [
    ...status.bookNow.map((m) => ({ action: 'BOOK_NOW' as const, minutes: m, label: `Book ${m} min`, people: [] })),
    // QA 1.28 #6: less than the shortest length free — the real end, never a length silently cut short.
    ...(status.bookNowUntil ? [{ action: 'BOOK_NOW' as const, minutes: null, label: `Book until ${clock(status.bookNowUntil, tz)}`, people: [] }] : []),
    ...(status.checkInId ? [{ action: 'CHECK_IN' as const, minutes: null, label: 'Check in', people: checkInPeople }] : []),
    ...status.extend.map((m) => ({ action: 'EXTEND' as const, minutes: m, label: `Extend +${m}`, people: nowPeople })),
    ...(current && status.door.endEarly ? [{ action: 'END_EARLY' as const, minutes: null, label: 'End now', people: nowPeople }] : []),
  ];
  const later = status.today.filter((b) => b.id !== current?.id);

  return (
    <div className="relative flex h-full min-h-[420px] w-full flex-col overflow-hidden bg-surface text-ink md:flex-row" data-door-state={status.state}>
      <section aria-label="Room status" className="relative flex flex-col justify-between gap-6 p-6 text-white md:w-[46%] md:p-10" style={{ backgroundColor: colour }}>
        <div className="absolute inset-0" aria-hidden="true" style={{ backgroundColor: 'rgba(0,0,0,0.25)', opacity: status.state === 'BUSY' ? 1 : 0 }} />
        <div className="relative">
          <p className="text-lg font-semibold opacity-90">{status.room.label}</p>
          <p className="text-sm opacity-80">
            {clock(now.toISOString(), tz)}
            {status.room.capacity ? ` · ${status.room.capacity} seats` : ''}
          </p>
        </div>
        <div className="relative">
          <p className="font-display text-6xl font-bold leading-none md:text-7xl" role="status" aria-live="polite">
            {STATE_WORD[status.state]}
          </p>
          {current ? (
            <div className="mt-4 space-y-1">
              <p className="text-2xl font-semibold [overflow-wrap:anywhere]">{current.title}</p>
              <p className="text-base opacity-90">
                {clock(current.startAt, tz)} – {clock(current.endAt, tz)}
                {current.organizerName ? ` · ${current.organizerName}` : ''}
              </p>
              <p className="text-base opacity-90">{minutesLeft} min left</p>
            </div>
          ) : status.next ? (
            <p className="mt-4 text-xl opacity-95">
              Next: {status.next.title} at {clock(status.next.startAt, tz)}
            </p>
          ) : (
            <p className="mt-4 text-xl opacity-95">Nothing else booked today.</p>
          )}
        </div>
        {!online ? (
          <p role="alert" className="relative inline-flex w-fit items-center gap-2 rounded-full bg-black/40 px-3 py-1.5 text-sm font-semibold">
            <span className="h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden="true" /> Reconnecting…
          </p>
        ) : null}
      </section>

      <section aria-label="Today" className="flex min-h-0 flex-1 flex-col gap-4 p-5 md:p-8">
        <h2 className="font-display text-xl font-bold">Rest of today</h2>
        {later.length ? (
          <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
            {later.map((b: DoorBooking) => (
              <li key={b.id} className="flex items-baseline justify-between gap-3 py-2.5">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{b.title}</span>
                <span className="shrink-0 tabular-nums text-ink-2">
                  {clock(b.startAt, tz)} – {clock(b.endAt, tz)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex-1 text-ink-2">Nothing else booked today.</p>
        )}
        {message ? (
          <p role="status" className={`rounded-lg px-3 py-2 text-base font-medium ${message.ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}>
            {message.text}
          </p>
        ) : null}
        {buttons.length ? (
          <div className="flex flex-wrap gap-2">
            {buttons.map((b) => (
              <button
                key={`${b.action}-${b.minutes ?? ''}`}
                type="button"
                disabled={readOnly || !online || busy}
                onClick={() => void start(b)}
                className="min-h-14 flex-1 rounded-xl border-2 border-line bg-surface px-4 text-lg font-semibold text-ink transition-colors hover:border-ink/30 hover:bg-ground disabled:opacity-50"
              >
                {b.label}
              </button>
            ))}
          </div>
        ) : null}
        {readOnly ? <p className="text-xs text-ink-2">Preview: the buttons work on a paired door screen.</p> : null}
      </section>

      {asking ? (
        <div ref={dialogRef} onKeyDown={onDialogKey} role="dialog" aria-modal="true" aria-label={asking.label} className="absolute inset-0 z-10 grid place-items-center bg-scrim p-4">
          <div className="card w-full max-w-sm space-y-4 p-5 text-center shadow-lift">
            <p className="font-display text-xl font-bold">{asking.label}</p>
            {qrCode ? (
              <>
                <div className="mx-auto w-fit rounded-xl bg-white p-2 text-black">
                  <QrCode value={qrCode.url} size={220} label="QR code to confirm on your phone" />
                </div>
                <p className="text-sm text-ink-2">Scan with your phone (signed in to MICO360 Tasks) and confirm.</p>
              </>
            ) : !who ? (
              asking.people.length ? (
                <>
                  <p className="text-base font-semibold">Who are you?</p>
                  <div className="grid max-h-72 gap-2 overflow-y-auto">
                    {asking.people.map((p) => (
                      <button key={p.id} type="button" onClick={() => setWho(p)} className="min-h-14 rounded-xl border border-line px-3 text-lg font-semibold hover:bg-ground [overflow-wrap:anywhere]">
                        {p.name}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-sm text-ink-2">No one from this booking can do this here. Use the Rooms page on the website instead.</p>
              )
            ) : (
              <>
                <p className="text-sm text-ink-2">
                  {who.name}, enter your room PIN. <span className="whitespace-nowrap">(It starts as 1234 — change it on the Rooms page.)</span>
                </p>
                <p aria-live="polite" aria-label={`${pin.length} digits`} className="flex min-h-4 justify-center gap-2">
                  {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
                    <span key={i} className={`h-4 w-4 rounded-full ${i < pin.length ? 'bg-ink' : 'bg-line'}`} />
                  ))}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'].map((k) => (
                    <button
                      key={k}
                      type="button"
                      disabled={busy}
                      aria-label={k === 'clear' ? 'Clear' : k === 'back' ? 'Delete a digit' : k}
                      onClick={() => {
                        if (k === 'clear') return setPin('');
                        if (k === 'back') return setPin(pin.slice(0, -1));
                        setPin((pin + k).slice(0, 6));
                      }}
                      className="min-h-14 rounded-xl border border-line text-xl font-semibold hover:bg-ground disabled:opacity-50"
                    >
                      {k === 'clear' ? 'Clear' : k === 'back' ? '⌫' : k}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={busy || pin.length < 4}
                  onClick={() => void run(asking, { userId: who.id, pin })}
                  className="min-h-14 w-full rounded-xl bg-brand text-lg font-semibold text-white hover:bg-brand/90 disabled:opacity-50"
                >
                  OK
                </button>
                {asking.people.length > 1 ? (
                  <button type="button" onClick={() => { setWho(null); setPin(''); }} className="text-sm font-medium text-ink-2 underline">
                    Not {who.name}?
                  </button>
                ) : null}
              </>
            )}
            {message && !message.ok ? <p className="text-sm font-medium text-danger">{message.text}</p> : null}
            <button type="button" onClick={close} className="min-h-12 w-full rounded-xl border border-line font-semibold hover:bg-ground">
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
