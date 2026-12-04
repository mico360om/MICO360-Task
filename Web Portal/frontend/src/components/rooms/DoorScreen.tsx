import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { assetUrl } from '../../api/client';
import type { DoorAction, DoorBooking, DoorCompany, DoorPerson, DoorStaff, DoorStatus } from '../../api/rooms';
import logo from '../../assets/logo.png';
import { QrCode } from '../training/QrCode';
import { doorClock, doorDate, doorPlan, filterPeople, initialsColour, initialsOf, progressOf, roomSubtitle, timeRange, timelineOf, type StateLook } from './door-layout';

/**
 * 1.28 Meeting rooms: the door screen — the same screen on a paired tablet's browser (/door) and as the preview in
 * Admin › Manage rooms (the tablet app draws the same design: Room Display App/src/screens/DoorScreen.tsx).
 *
 * Door design (4 Dec 2026): a white top bar (the MICO360 logo, the room, its building and seats, a big clock and
 * the date); a big rounded panel in the state's colour (Free green, Starting soon amber, In use the MICO360 red —
 * never the room's own colour) with the booking, who booked it and their company's logo (initials when it has
 * none; nothing for a private booking), its times and a bar of the time used; on the right today's mini timeline,
 * Next up, the rest of today and the buttons the room has turned on. Each button asks who is at the door the
 * room's way (tap your name, then your PIN; a QR code for a signed-in phone; or nobody — Book now never needs a
 * PIN). A booking made at the door: any staff member who may book the room (a search list). Offline it says
 * "Reconnecting…" and its buttons wait (a door action is never kept to send later).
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
  /** A booking made at the door: the staff who may act on it (typed words narrow it). */
  staff?(q: string): Promise<{ people: DoorStaff[]; more: boolean }>;
  /** After an action: read the room again. */
  onDone?(): void;
}

const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That didn’t work. Please try again.');

/** The door's own fixed light look (a kiosk: the same in the light and dark themes, like the tablet app). */
const C = { ground: '#F5F2F0', surface: '#FFFFFF', ink: '#211B1A', ink2: '#6C625F', line: '#E6DFDC', track: '#F1ECE9', brand: '#8B1E1E', brandHover: '#761818', danger: '#B42318' };

/**
 * people: who may do it (the booking's people) — PIN rooms. anyone: a booking made at the door — any staff member
 * who may book the room (the search list).
 */
type Pending = { action: DoorAction; minutes: number | null; label: string; people: DoorPerson[]; anyone: boolean; primary: boolean };

/** A company's logo on a white tile, or its initials in a coloured circle. */
function CompanyBadge({ company, size, ring = false }: { company: DoorCompany; size: number; ring?: boolean }) {
  const src = company.logoUrl ? assetUrl(company.logoUrl) : undefined;
  const [failed, setFailed] = useState<string | null>(null);
  const box: CSSProperties = { width: size, height: size, flex: 'none' };
  if (src && failed !== src) {
    return (
      <span className="grid place-items-center overflow-hidden rounded-xl bg-white" style={{ ...box, padding: Math.max(2, size * 0.1), boxShadow: ring ? '0 0 0 1px rgba(0,0,0,0.08)' : undefined }}>
        <img src={src} alt={`${company.name} logo`} onError={() => setFailed(src)} className="h-full w-full object-contain" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={`${company.name} logo`}
      className="grid place-items-center rounded-full font-display font-bold text-white"
      style={{ ...box, backgroundColor: initialsColour(company.id), fontSize: size * 0.38, boxShadow: ring ? '0 0 0 2px #fff' : undefined }}
    >
      {initialsOf(company.name)}
    </span>
  );
}

/** A person in the staff list: their small photo, or their initials. */
function PersonFace({ person }: { person: DoorStaff }) {
  const src = person.avatarUrl ? assetUrl(person.avatarUrl) : undefined;
  const [failed, setFailed] = useState(false);
  if (src && !failed) return <img src={src} alt="" onError={() => setFailed(true)} className="h-11 w-11 flex-none rounded-full object-cover" />;
  return (
    <span aria-hidden="true" className="grid h-11 w-11 flex-none place-items-center rounded-full text-base font-bold text-white" style={{ backgroundColor: initialsColour(person.id) }}>
      {initialsOf(person.name)}
    </span>
  );
}

/** The big panel's booking: its title, who booked it and their company, its times and the time used. */
function FeaturedBooking({ booking }: { booking: DoorBooking }) {
  return (
    <div className="mt-5 space-y-4 md:mt-6">
      <p className="font-display text-2xl font-bold leading-tight [overflow-wrap:anywhere] md:text-4xl">{booking.private ? 'Booked' : booking.title}</p>
      {!booking.private && (booking.organizerName || booking.company) ? (
        <div className="flex items-center gap-3">
          {booking.company ? <CompanyBadge company={booking.company} size={72} /> : null}
          <div className="min-w-0">
            {booking.organizerName ? <p className="text-xl font-semibold leading-snug md:text-2xl">{booking.organizerName}</p> : null}
            {booking.company ? <p className="text-base leading-snug opacity-90 md:text-lg">{booking.company.name}</p> : null}
          </div>
        </div>
      ) : booking.private ? (
        <p className="text-base opacity-90">Private booking</p>
      ) : null}
    </div>
  );
}

/** The panel's foot: the booking's times and a bar of the time used (or when it starts). */
function BookingTime({ booking, tz, now, look }: { booking: DoorBooking; tz: string; now: Date; look: StateLook }) {
  const progress = progressOf(booking, now);
  const started = Date.parse(booking.startAt) <= now.getTime();
  return (
      <div className="relative mt-6 space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-lg font-semibold tabular-nums md:text-xl">{timeRange(booking, tz)}</p>
          <p className="text-base font-semibold">{progress.words}</p>
        </div>
        {started ? (
          <div
            className="h-3 overflow-hidden rounded-full"
            style={{ backgroundColor: 'rgba(0,0,0,0.22)' }}
            role="progressbar"
            aria-label="Time used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress.fraction * 100)}
          >
            <div className="h-full rounded-full bg-white" style={{ width: `${Math.max(2, progress.fraction * 100)}%`, boxShadow: `0 0 0 1px ${look.to}` }} />
          </div>
        ) : null}
      </div>
  );
}

export function DoorScreen({ status, online, readOnly = false, act, qr, qrState, staff, onDone }: DoorScreenProps) {
  const tz = status.room.timeZone;
  const [now, setNow] = useState(() => new Date());
  const [asking, setAsking] = useState<Pending | null>(null);
  const [pin, setPin] = useState('');
  const [who, setWho] = useState<DoorPerson | null>(null);
  const [qrCode, setQrCode] = useState<{ token: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ people: DoorStaff[]; more: boolean } | null>(null);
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
    setSearch('');
    setFound(null);
  };
  const open = (p: Pending) => {
    if (!asking) openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsking(p);
  };
  const isOpen = !!asking;
  // Into the dialog on open and on each step (the search box or the first name, the keypad, or the QR's Cancel).
  useEffect(() => {
    if (!isOpen) return;
    const first = dialogRef.current?.querySelector<HTMLElement>('input, button:not([disabled])');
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

  // A booking made at the door: the staff list, asked again as the person types (a short pause first).
  const anyone = !!asking?.anyone && !who && !qrCode;
  useEffect(() => {
    if (!anyone || !staff) return;
    let stop = false;
    const t = setTimeout(async () => {
      try {
        const r = await staff(search.trim());
        if (!stop) setFound(r);
      } catch (err) {
        if (!stop) say(errorText(err), false);
      }
    }, found ? 250 : 0);
    return () => {
      stop = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `found` only picks the first read's delay
  }, [anyone, search, staff]);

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

  const current = status.current;
  const plan = doorPlan(status, now);
  const look = plan.look;
  const timeline = useMemo(() => timelineOf(status, now), [status, now]);
  const checkInBooking = [current, status.next].find((b) => b && b.id === status.checkInId) ?? null;
  const buttons: Pending[] = [
    ...status.bookNow.map((m) => ({ action: 'BOOK_NOW' as const, minutes: m, label: `Book ${m} min`, people: [], anyone: false, primary: true })),
    // QA 1.28 #6: less than the shortest length free — the real end, never a length silently cut short.
    ...(status.bookNowUntil ? [{ action: 'BOOK_NOW' as const, minutes: null, label: `Book until ${doorClock(status.bookNowUntil, tz)}`, people: [], anyone: false, primary: true }] : []),
    ...(checkInBooking ? [{ action: 'CHECK_IN' as const, minutes: null, label: 'Check in', people: checkInBooking.people, anyone: !!checkInBooking.atDoor, primary: true }] : []),
    ...status.extend.map((m) => ({ action: 'EXTEND' as const, minutes: m, label: `Extend +${m}`, people: current?.people ?? [], anyone: !!current?.atDoor, primary: false })),
    ...(current && status.door.endEarly ? [{ action: 'END_EARLY' as const, minutes: null, label: 'End now', people: current.people, anyone: !!current.atDoor, primary: false }] : []),
  ];
  const disabled = !online || busy;
  const staffShown = found ? filterPeople(found.people, search) : [];

  return (
    <div className="relative flex h-full min-h-[420px] w-full flex-col overflow-hidden font-sans" style={{ backgroundColor: C.ground, color: C.ink }} data-door-state={status.state}>
      <header className="flex flex-none items-center gap-3 border-b px-4 py-3 sm:gap-5 md:px-7" style={{ backgroundColor: C.surface, borderColor: C.line }}>
        <img src={logo} alt="MICO360" width={409} height={192} className="h-9 w-auto flex-none object-contain sm:h-11 md:h-12" />
        <span aria-hidden="true" className="hidden h-10 w-px flex-none sm:block" style={{ backgroundColor: C.line }} />
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 font-display text-xl font-extrabold leading-tight tracking-tightish md:text-3xl">
            <span className="truncate">{status.room.name}</span>
          </h1>
          {roomSubtitle(status.room) ? <p className="truncate text-sm md:text-base" style={{ color: C.ink2 }}>{roomSubtitle(status.room)}</p> : null}
        </div>
        <div className="flex-none text-right">
          <p className="font-display text-2xl font-bold leading-none tabular-nums md:text-5xl">{doorClock(now, tz)}</p>
          <p className="mt-1 text-xs sm:text-sm md:text-base" style={{ color: C.ink2 }}>{doorDate(now, tz)}</p>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 sm:p-4 md:p-5 md:landscape:flex-row md:landscape:gap-5 md:landscape:overflow-hidden">
        <section
          aria-label="Room status"
          className="relative flex flex-none flex-col justify-between overflow-hidden rounded-3xl p-6 text-white md:p-9 md:landscape:w-[52%]"
          style={{ backgroundImage: `linear-gradient(140deg, ${look.from} 0%, ${look.to} 100%)`, backgroundColor: look.solid, boxShadow: '0 18px 40px -22px rgba(33,27,26,0.55)' }}
        >
          <span aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full" style={{ border: '36px solid rgba(255,255,255,0.07)' }} />
          <div className="relative">
            <p className="font-display text-5xl font-extrabold leading-none tracking-tightish sm:text-6xl md:text-7xl" role="status" aria-live="polite">
              {look.word}
            </p>
            {plan.featured ? <FeaturedBooking booking={plan.featured} /> : <p className="mt-4 text-2xl font-semibold opacity-95 md:text-3xl">{plan.freeLine}</p>}
          </div>
          {plan.featured ? <BookingTime booking={plan.featured} tz={tz} now={now} look={look} /> : null}
          {!online ? (
            <p role="alert" className="relative mt-6 inline-flex w-fit items-center gap-2 rounded-full px-4 py-2 text-base font-semibold" style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}>
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" aria-hidden="true" /> Reconnecting…
            </p>
          ) : null}
        </section>

        <section aria-label="Today" className="flex min-h-0 flex-col gap-3 md:gap-4 md:landscape:flex-1">
          <div className="rounded-2xl border px-4 pb-3 pt-3.5" style={{ backgroundColor: C.surface, borderColor: C.line }}>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-display text-lg font-bold">Today</h2>
              <p className="text-sm" style={{ color: C.ink2 }}>
                {status.today.length ? `${status.today.length} booking${status.today.length === 1 ? '' : 's'} left` : 'Nothing booked'}
              </p>
            </div>
            <div className="relative mt-2.5 h-12 rounded-xl" style={{ backgroundColor: C.track }} data-door-timeline>
              {timeline.blocks.map((b) => (
                <div
                  key={b.id}
                  title={`${b.private ? 'Booked' : b.title} · ${b.when}`}
                  aria-label={`${b.private ? 'Booked' : b.title}, ${b.when}`}
                  role="img"
                  className="absolute bottom-1 top-1 grid place-items-center overflow-hidden rounded-lg"
                  style={{
                    left: `${b.left}%`,
                    width: `${b.width}%`,
                    backgroundColor: b.isNow ? look.solid : b.private ? '#B9AEA9' : '#FFFFFF',
                    border: b.isNow || b.private ? 'none' : `1.5px solid ${C.line}`,
                    backgroundImage: b.private && !b.isNow ? 'repeating-linear-gradient(135deg, rgba(255,255,255,0.35) 0 4px, transparent 4px 8px)' : undefined,
                  }}
                >
                  {b.company && b.width >= 5 ? <CompanyBadge company={b.company} size={26} ring /> : null}
                </div>
              ))}
              {timeline.now != null ? (
                <span aria-hidden="true" className="absolute -bottom-1 -top-1 w-0.5 rounded-full" style={{ left: `${timeline.now}%`, backgroundColor: C.brand }}>
                  <span className="absolute -left-1 -top-1 h-2.5 w-2.5 rounded-full" style={{ backgroundColor: C.brand }} />
                </span>
              ) : null}
            </div>
            <div aria-hidden="true" className="relative mt-1 h-4 text-[11px] tabular-nums" style={{ color: C.ink2 }}>
              {timeline.marks.map((m, i) => (
                <span key={m.label + i} className="absolute whitespace-nowrap" style={{ left: `${m.left}%`, transform: m.left < 4 ? 'none' : m.left > 96 ? 'translateX(-100%)' : 'translateX(-50%)' }}>
                  {m.label}
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border p-4" style={{ backgroundColor: C.surface, borderColor: C.line }}>
            <p className="text-xs font-bold uppercase tracking-wider" style={{ color: C.ink2 }}>Next up</p>
            {plan.nextUp ? (
              <div className="mt-2 flex items-center gap-3">
                {plan.nextUp.company ? <CompanyBadge company={plan.nextUp.company} size={44} ring /> : null}
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{plan.nextUp.title}</p>
                  <p className="text-sm" style={{ color: C.ink2 }}>
                    {timeRange(plan.nextUp, tz)}
                    {plan.nextUp.organizerName ? ` · ${plan.nextUp.organizerName}` : ''}
                  </p>
                </div>
                <p className="flex-none font-display text-2xl font-bold tabular-nums">{doorClock(plan.nextUp.startAt, tz)}</p>
              </div>
            ) : (
              <p className="mt-1 text-base" style={{ color: C.ink2 }}>Nothing else booked today.</p>
            )}
          </div>

          {plan.later.length ? (
            <ul aria-label="Later today" className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
              {plan.later.map((b) => (
                <li key={b.id} className="flex items-center gap-3 rounded-xl px-3 py-2" style={{ backgroundColor: 'rgba(255,255,255,0.6)' }}>
                  <span className="w-[9.75rem] flex-none whitespace-nowrap text-sm tabular-nums" style={{ color: C.ink2 }}>{timeRange(b, tz)}</span>
                  {b.company ? <CompanyBadge company={b.company} size={26} ring /> : null}
                  <span className="min-w-0 truncate text-sm font-medium">{b.title}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="hidden flex-1 md:landscape:block" />
          )}

          {message ? (
            <p role="status" className="rounded-xl px-4 py-3 text-base font-semibold" style={message.ok ? { backgroundColor: '#E3F1E9', color: '#1D5E40' } : { backgroundColor: '#FBEAE7', color: C.danger }}>
              {message.text}
            </p>
          ) : null}
          {buttons.length ? (
            <div className="flex flex-wrap gap-2.5">
              {buttons.map((b) => (
                <button
                  key={`${b.action}-${b.minutes ?? ''}`}
                  type="button"
                  disabled={disabled}
                  aria-disabled={readOnly || undefined}
                  onClick={() => void start(b)}
                  className={`min-h-14 min-w-[8.5rem] flex-1 whitespace-nowrap rounded-2xl px-4 text-lg font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${readOnly ? 'cursor-default' : ''} ${
                    b.primary ? 'text-white shadow-brand enabled:hover:brightness-110' : 'border-2 enabled:hover:bg-[#F5F2F0]'
                  }`}
                  style={b.primary ? { backgroundColor: C.brand } : { backgroundColor: C.surface, borderColor: b.action === 'END_EARLY' ? '#E8B9B2' : C.line, color: b.action === 'END_EARLY' ? C.danger : C.ink }}
                >
                  {b.label}
                </button>
              ))}
            </div>
          ) : null}
          {readOnly ? <p className="text-xs" style={{ color: C.ink2 }}>Preview: the buttons work on a paired door screen.</p> : null}
        </section>
      </div>

      {asking ? (
        <div ref={dialogRef} onKeyDown={onDialogKey} role="dialog" aria-modal="true" aria-label={asking.label} className="absolute inset-0 z-10 grid place-items-center bg-scrim p-4">
          <div className="w-full max-w-md space-y-4 rounded-3xl p-5 text-center shadow-lift" style={{ backgroundColor: C.surface, color: C.ink }}>
            <p className="font-display text-2xl font-bold">{asking.label}</p>
            {qrCode ? (
              <>
                <div className="mx-auto w-fit rounded-xl bg-white p-2 text-black">
                  <QrCode value={qrCode.url} size={220} label="QR code to confirm on your phone" />
                </div>
                <p className="text-sm" style={{ color: C.ink2 }}>Scan with your phone (signed in to MICO360 Tasks) and confirm.</p>
              </>
            ) : !who && asking.anyone ? (
              <>
                <p className="text-base font-semibold">Who are you?</p>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Type your name"
                  aria-label="Type your name"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-h-14 w-full rounded-xl border-2 px-4 text-lg outline-none focus:border-[#8B1E1E]"
                  style={{ borderColor: C.line, backgroundColor: C.surface, color: C.ink }}
                />
                <div className="grid max-h-72 gap-2 overflow-y-auto text-left" aria-label="People" role="group">
                  {!found ? (
                    <p className="py-3 text-center text-sm" style={{ color: C.ink2 }}>Loading the names…</p>
                  ) : staffShown.length ? (
                    staffShown.map((p) => (
                      <button key={p.id} type="button" onClick={() => setWho({ id: p.id, name: p.name })} className="flex min-h-14 items-center gap-3 rounded-xl border px-3 text-lg font-semibold hover:bg-[#F5F2F0] [overflow-wrap:anywhere]" style={{ borderColor: C.line }}>
                        <PersonFace person={p} />
                        {p.name}
                      </button>
                    ))
                  ) : (
                    <p className="py-3 text-center text-sm" style={{ color: C.ink2 }}>No one by that name can book this room.</p>
                  )}
                  {found?.more ? <p className="text-center text-xs" style={{ color: C.ink2 }}>Keep typing to find your name.</p> : null}
                </div>
              </>
            ) : !who ? (
              asking.people.length ? (
                <>
                  <p className="text-base font-semibold">Who are you?</p>
                  <div className="grid max-h-72 gap-2 overflow-y-auto">
                    {asking.people.map((p) => (
                      <button key={p.id} type="button" onClick={() => setWho(p)} className="min-h-14 rounded-xl border px-3 text-lg font-semibold hover:bg-[#F5F2F0] [overflow-wrap:anywhere]" style={{ borderColor: C.line }}>
                        {p.name}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-sm" style={{ color: C.ink2 }}>No one from this booking can do this here. Use the Rooms page on the website instead.</p>
              )
            ) : (
              <>
                <p className="text-sm" style={{ color: C.ink2 }}>
                  {who.name}, enter your room PIN. <span className="whitespace-nowrap">(It starts as 1234 — change it on the Rooms page.)</span>
                </p>
                <p aria-live="polite" aria-label={`${pin.length} digits`} className="flex min-h-4 justify-center gap-2">
                  {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
                    <span key={i} className="h-4 w-4 rounded-full" style={{ backgroundColor: i < pin.length ? C.ink : C.line }} />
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
                      className="min-h-14 rounded-xl border text-xl font-semibold hover:bg-[#F5F2F0] disabled:opacity-50"
                      style={{ borderColor: C.line }}
                    >
                      {k === 'clear' ? 'Clear' : k === 'back' ? '⌫' : k}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={busy || pin.length < 4}
                  onClick={() => void run(asking, { userId: who.id, pin })}
                  className="min-h-14 w-full rounded-xl text-lg font-bold text-white disabled:opacity-45"
                  style={{ backgroundColor: C.brand }}
                >
                  OK
                </button>
                {asking.people.length > 1 || asking.anyone ? (
                  <button type="button" onClick={() => { setWho(null); setPin(''); }} className="text-sm font-medium underline" style={{ color: C.ink2 }}>
                    Not {who.name}?
                  </button>
                ) : null}
              </>
            )}
            {message && !message.ok ? <p className="text-sm font-medium" style={{ color: C.danger }}>{message.text}</p> : null}
            <button type="button" onClick={close} className="min-h-12 w-full rounded-xl border font-semibold hover:bg-[#F5F2F0]" style={{ borderColor: C.line }}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
