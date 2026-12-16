import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { DoorBooking, DoorWeek } from '../../../api/rooms';
import { doorClock, doorDate, seatingWord, wallTimeOf } from '../door-layout';

import { buildingOf, seatsOf, u } from './door-kit';
import { FitPager } from './fit';
import { CompanyBadge, DOOR_COLOURS as C, PRIVATE_BLOCK, ProjectTag, fs } from './parts';
import type { DoorController } from './useDoorController';
import { currentLang, plural, t } from '../../../lib/i18n';
import { formatDate } from '../../../lib/i18n/core';

/** How long the list stays without a touch before the door screen comes back by itself (owner, 5 Dec 2026). */
export const WEEK_IDLE_MS = 60_000;

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Today", "Tomorrow", then "Thursday, 14 January" (day: YYYY-MM-DD in the building's time). */
export function weekDayName(day: string, index: number): string {
  if (index === 0) return t('Today');
  if (index === 1) return t('Tomorrow');
  return doorDate(new Date(`${day}T12:00:00Z`), 'UTC');
}

/** The week strip's words for a day: "Today" / "Tomorrow" / "Thu", and "14 Jan". */
export function weekDayShort(day: string, index: number): { name: string; date: string } {
  const d = new Date(`${day}T12:00:00Z`);
  const lang = currentLang();
  const dayName = lang === 'en' ? SHORT_DAYS[d.getUTCDay()]! : formatDate(d, lang, { weekday: 'long', timeZone: 'UTC' });
  const name = index === 0 ? t('Today') : index === 1 ? t('Tomorrow') : dayName;
  return { name, date: lang === 'en' ? `${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]}` : formatDate(d, lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }) };
}

/** "3 bookings", "1 booking", "Free all day". */
export const bookingCount = (n: number): string => (n ? plural(n, { one: '{count} booking', other: '{count} bookings' }) : t('Free all day'));

/**
 * Door designs pass (owner, 16 Dec 2026 — "improve the design" of Next 7 days): one span of hours for the whole
 * week (the room's open hours, else 7 AM–8 PM; wider when a booking is earlier or later), so the seven day bars line
 * up and the week reads at a glance. Each booking is a block on its day's bar (percent of the span).
 */
export function weekSpan(days: DoorWeek['days'], tz: string, hours?: { openFrom: number | null; openUntil: number | null } | null) {
  let from = hours?.openFrom ?? 7 * 60;
  let to = hours?.openUntil ?? 20 * 60;
  const spans = days.map((d) =>
    d.bookings.map((b) => {
      const a = wallTimeOf(new Date(b.startAt), tz);
      const z = wallTimeOf(new Date(b.endAt), tz);
      const start = a.day < d.day ? 0 : a.minutes;
      const end = z.day > d.day ? 24 * 60 : Math.max(z.minutes, start);
      from = Math.min(from, Math.floor(start / 60) * 60);
      to = Math.max(to, Math.ceil(end / 60) * 60);
      return { id: b.id, start, end, private: b.private };
    }),
  );
  const width = Math.max(60, to - from);
  const pct = (m: number) => Math.round(((m - from) / width) * 10000) / 100;
  return {
    from,
    to,
    days: spans.map((list) => list.map((x) => ({ id: x.id, private: x.private, left: pct(x.start), width: Math.max(1.5, pct(x.end) - pct(x.start)) }))),
    pct,
  };
}

/** The list's look: the door's light page, or a dark one for the dark templates (Executive, Photo). */
type WeekLook = { ground: string; surface: string; ink: string; ink2: string; line: string; track: string; block: string; free: string };
const LIGHT: WeekLook = { ground: C.ground, surface: C.surface, ink: C.ink, ink2: C.ink2, line: C.line, track: C.track, block: '#5B524F', free: '#256F4B' };
const DARK: WeekLook = { ground: C.charcoal, surface: C.charcoal2, ink: '#FFFFFF', ink2: 'rgba(255,255,255,0.8)', line: 'rgba(255,255,255,0.16)', track: 'rgba(255,255,255,0.1)', block: '#D9CFCB', free: '#9FD9B7' };

function CalendarMark({ size }: { size: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ width: size, height: size }} className="flex-none">
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    </svg>
  );
}

/**
 * Owner, 5 Dec 2026 ("from the room screen use can check the next 7 days booking also"); redesigned 16 Dec 2026
 * ("improve the design"): over the whole door screen — the room (name, building, seats, layout) and a clear Close;
 * a strip of the 7 days, each with its name and date, a bar of its hours with the bookings drawn on it and how many
 * there are ("Free all day" when none), today marked; tap a day to see its bookings below (time, title, who,
 * company, project — a private one only "Booked"), as many as fit with Previous / Next pages (a door screen never
 * scrolls). Look only: Close, or back by itself after a minute without a touch.
 */
export function DoorWeekView({ ctl, narrow = false, dark = false }: { ctl: DoorController; narrow?: boolean; dark?: boolean }) {
  const view = ctl.week.view;
  const close = ctl.week.close;
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [picked, setPicked] = useState(0);
  const open = !!view;

  const restart = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(close, WEEK_IDLE_MS);
  };
  useEffect(() => {
    if (!open) return;
    setPicked(0);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus({ preventScroll: true });
    restart();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  if (!view) return null;
  const L = dark ? DARK : LIGHT;
  const tz = view.data?.timeZone ?? ctl.tz;
  const room = ctl.status.room;
  const facts = [buildingOf(room), seatsOf(room.capacity), seatingWord(room.seatingStyle)].filter(Boolean).join(' · ');
  const days = view.data?.days ?? [];
  const at = Math.min(picked, Math.max(0, days.length - 1));
  const span = view.data ? weekSpan(days, tz, ctl.status.hours) : null;
  const w = wallTimeOf(ctl.now, tz);
  const nowLeft = span && days[0] && w.day === days[0].day && w.minutes >= span.from && w.minutes <= span.to ? span.pct(w.minutes) : null;
  const chosen = days[at];
  const accent = ctl.look.solid;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="door-week-title"
      className="absolute inset-0 z-30 flex flex-col motion-safe:animate-fade-in"
      style={{ backgroundColor: L.ground, color: L.ink }}
      data-door-week={dark ? 'dark' : 'light'}
      onPointerDown={restart}
      onKeyDown={(e) => {
        restart();
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        } else if (e.key === 'Tab') {
          // A modal: Tab goes round its own buttons.
          const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled])')];
          const i = items.indexOf(document.activeElement as HTMLElement);
          const next = items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length];
          if (next) {
            e.preventDefault();
            next.focus({ preventScroll: true });
          }
        }
      }}
    >
      {/* The Room Display App keeps the top-left 88 × 88 px for its menu: the title starts after it. */}
      <header className="flex flex-none items-center" style={{ padding: `${u(2)} ${u(3)} ${u(1)} max(96px, ${u(3)})`, gap: u(2) }}>
        <span className="grid flex-none place-items-center rounded-2xl" style={{ width: u(7), height: u(7), backgroundColor: dark ? 'rgba(255,255,255,0.1)' : `${accent}1A`, color: dark ? '#FFFFFF' : accent }}>
          <CalendarMark size={u(4.2)} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="door-week-title" className="font-display font-extrabold leading-tight" style={fs(3.4)}>
            {t('Next 7 days')}</h2>
          <p className="truncate font-medium" style={{ ...fs(1.9), color: L.ink2 }} data-door-week-room>
            <span className="font-bold" style={{ color: L.ink }}>
              {room.name}
            </span>
            {facts ? ` · ${facts}` : ''}
          </p>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={close}
          aria-label={t('Close')}
          className="inline-flex flex-none items-center rounded-2xl border-2 font-bold transition-[filter] hover:brightness-95 active:brightness-90"
          style={{ backgroundColor: L.surface, borderColor: dark ? 'rgba(255,255,255,0.55)' : C.ink, color: L.ink, minHeight: `max(56px, ${u(6.4)})`, padding: `0 ${u(2.4)}`, gap: u(1), fontSize: `max(18px, ${u(2.2)})`, touchAction: 'manipulation' }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" style={{ width: `max(16px, ${u(2)})`, height: `max(16px, ${u(2)})` }}>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
          {t('Close')}</button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col" style={{ padding: `${u(1)} ${u(3)} ${u(2.4)}`, gap: u(2) }}>
        {view.failed ? (
          <p role="alert" className="font-semibold" style={{ ...fs(2.4), color: dark ? '#F4B4AB' : C.danger }}>
            {t('The next 7 days couldn’t be loaded. Please try again.')}</p>
        ) : !view.data || !span ? (
          <p role="status" style={{ ...fs(2.4), color: L.ink2 }}>
            {t('Loading…')}</p>
        ) : (
          <>
            <div role="group" aria-label={t('Pick a day')} className="grid flex-none" style={{ gridTemplateColumns: `repeat(${Math.max(1, days.length)}, minmax(0, 1fr))`, gap: narrow ? u(0.8) : u(1.2) }} data-week-strip>
              {days.map((d, i) => {
                const { name, date } = weekDayShort(d.day, i);
                const on = i === at;
                const count = bookingCount(d.bookings.length);
                return (
                  <button
                    key={d.day}
                    type="button"
                    aria-pressed={on}
                    aria-label={t('{day}: {count}', { day: i < 2 ? t('{name}, {date}', { name: weekDayName(d.day, i), date: doorDate(new Date(`${d.day}T12:00:00Z`), 'UTC') }) : weekDayName(d.day, i), count })}
                    onClick={() => setPicked(i)}
                    className="flex min-w-0 flex-col items-stretch rounded-2xl text-start transition-[box-shadow] duration-200 motion-reduce:transition-none"
                    style={{
                      backgroundColor: L.surface,
                      boxShadow: on ? `0 0 0 ${narrow ? 3 : 4}px ${dark ? '#FFFFFF' : C.brand}` : `0 0 0 1px ${L.line}`,
                      padding: narrow ? `${u(1.2)} ${u(1)}` : `${u(1.4)} ${u(1.6)}`,
                      gap: u(0.8),
                      minHeight: 56,
                      touchAction: 'manipulation',
                    }}
                    data-week-day={d.day}
                    data-today={i === 0 ? 'yes' : undefined}
                  >
                    <span className="truncate font-display font-extrabold uppercase leading-tight tracking-wide" style={{ ...fs(narrow ? 1.6 : 1.9), color: i === 0 && !dark ? accent : L.ink }}>
                      {name}
                    </span>
                    <span className="truncate font-semibold leading-tight" style={{ ...fs(narrow ? 1.5 : 1.8), color: L.ink2 }}>
                      {date}
                    </span>
                    <DayStripBar blocks={span.days[i]!} now={i === 0 ? nowLeft : null} L={L} nowColour={dark ? '#FFFFFF' : C.brand} height={u(narrow ? 3 : 3.4)} />
                    <span className="truncate font-bold leading-tight" style={{ ...fs(narrow ? 1.5 : 1.7), color: d.bookings.length ? L.ink : L.free }} data-week-count>
                      {narrow ? (d.bookings.length ? plural(d.bookings.length, { one: '{count} booked', other: '{count} booked' }) : t('Free')) : count}
                    </span>
                  </button>
                );
              })}
            </div>
            {chosen ? <DayDetail key={chosen.day} day={chosen} index={at} tz={tz} narrow={narrow} L={L} dark={dark} /> : null}
          </>
        )}
      </div>
    </div>
  );
}

function DayStripBar({ blocks, now, L, nowColour, height }: { blocks: Array<{ id: string; left: number; width: number; private: boolean }>; now: number | null; L: WeekLook; nowColour: string; height: string }) {
  return (
    <span aria-hidden="true" className="relative block w-full overflow-hidden rounded-md" style={{ height, backgroundColor: L.track }} data-week-bar>
      {blocks.map((b) => (
        <span key={b.id} className="absolute bottom-0 top-0 rounded-sm" style={{ left: `${b.left}%`, width: `${b.width}%`, backgroundColor: b.private ? PRIVATE_BLOCK : L.block }} />
      ))}
      {now != null ? <span className="absolute bottom-0 top-0 w-[3px] -translate-x-1/2 rounded-full" style={{ left: `${now}%`, backgroundColor: nowColour }} data-week-now /> : null}
    </span>
  );
}

function DayDetail({ day, index, tz, narrow, L, dark }: { day: DoorWeek['days'][number]; index: number; tz: string; narrow: boolean; L: WeekLook; dark: boolean }) {
  const name = weekDayName(day.day, index);
  const full = index < 2 ? `${name} · ${doorDate(new Date(`${day.day}T12:00:00Z`), 'UTC')}` : name;
  const panel: CSSProperties = { backgroundColor: L.surface, boxShadow: `0 0 0 1px ${L.line}`, padding: narrow ? u(1.8) : u(2.4), gap: u(1.4) };
  return (
    <section aria-labelledby={`door-week-${day.day}`} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl" style={panel} data-week-detail={day.day}>
      <div className="flex flex-none items-baseline justify-between" style={{ gap: u(2) }}>
        <h3 id={`door-week-${day.day}`} className="min-w-0 truncate font-display font-extrabold" style={fs(2.8)}>
          {full}
        </h3>
        <p className="flex-none font-semibold" style={{ ...fs(1.9), color: L.ink2 }}>
          {bookingCount(day.bookings.length)}
        </p>
      </div>
      {day.bookings.length ? (
        <FitPager
          items={day.bookings}
          keyOf={(b) => b.id}
          label={name}
          className={narrow ? 'grid-cols-1' : 'grid-cols-2'}
          buttonClassName="font-bold"
          buttonStyle={{ minHeight: 56, minWidth: 120, borderColor: L.line, backgroundColor: L.surface, color: L.ink, fontSize: 'max(16px, calc(var(--u, 8px) * 1.9))' }}
          render={(b) => <WeekRow b={b} tz={tz} L={L} dark={dark} />}
        />
      ) : (
        <div className="grid flex-1 place-items-center text-center">
          <div className="flex flex-col items-center" style={{ gap: u(1), color: L.ink2 }} data-week-free>
            <CalendarMark size={u(7)} />
            <p className="font-display font-extrabold" style={{ ...fs(3), color: L.free }}>
              {t('Free all day')}</p>
            <p style={fs(2)}>{t('No bookings in this room.')}</p>
          </div>
        </div>
      )}
    </section>
  );
}

function WeekRow({ b, tz, L, dark }: { b: DoorBooking; tz: string; L: WeekLook; dark: boolean }) {
  return (
    <div className="flex h-full min-w-0 items-center rounded-2xl" style={{ backgroundColor: dark ? 'rgba(255,255,255,0.06)' : C.ground, padding: `${u(1.2)} ${u(1.6)}`, gap: u(1.6) }} data-week-row>
      <div className="flex-none tabular-nums leading-tight" style={{ width: u(11) }}>
        <p className="font-bold" style={fs(2.2)}>
          {doorClock(b.startAt, tz)}
        </p>
        <p style={{ ...fs(1.6), color: L.ink2 }}>{t('to {time}', { time: doorClock(b.endAt, tz) })}</p>
      </div>
      <span aria-hidden="true" className="w-1 flex-none self-stretch rounded-full" style={{ backgroundColor: b.private ? PRIVATE_BLOCK : L.block }} />
      {b.company && !b.private ? <CompanyBadge company={b.company} size={u(4.6)} ring={!dark} /> : null}
      <div className="min-w-0 flex-1 leading-snug">
        <p className="truncate font-bold" style={fs(2.2)} data-week-title>
          {b.private ? t('Booked') : b.title}
        </p>
        {b.private ? (
          <p style={{ ...fs(1.7), color: L.ink2 }}>{t('Private booking')}</p>
        ) : b.organizerName || b.company ? (
          <p className="truncate" style={{ ...fs(1.7), color: L.ink2 }}>
            {b.organizerName ? <span>{b.organizerName}</span> : null}
            {b.organizerName && b.company ? ' · ' : null}
            {b.company ? <span>{b.company.name}</span> : null}
          </p>
        ) : null}
        {!b.private && b.project ? <ProjectTag name={b.project} color={L.ink2} size={1.6} /> : null}
      </div>
    </div>
  );
}
