import { useId, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import type { DayHours } from '../../lib/room-day';
import { clockLabel, SLOT_STEP, slotAt } from '../../lib/room-slot';
import { t } from '../../lib/i18n';

/**
 * 1.29.1 (owner, 4 Dec): one room's day on the Rooms page timeline, where any empty time can be clicked to book
 * it. Under the pointer a 15-minute slot lights up with its time ("3:30 PM"), so the lane is plainly clickable;
 * a click (or a tap) opens the booking window at that time. With the keyboard the lane is one button: the arrow
 * keys move the lit slot 15 minutes (Page Up / Page Down an hour, Home / End to the ends of the day) and Enter
 * or Space books it. The bookings (`children`) sit on top and keep their own behaviour.
 */
export function RoomDayLane({
  label,
  hours,
  firstSlot,
  nowAt,
  onPick,
  children,
}: {
  /** The room's name ("Room 1 · HQ"). */
  label: string;
  hours: DayHours;
  /** Where the keyboard starts (minutes after midnight, room time). */
  firstSlot: number;
  /** Now, in minutes after midnight (room time) — only on today, for the "now" line. */
  nowAt: number | null;
  onPick: (minutes: number) => void;
  children?: ReactNode;
}) {
  const hintId = useId();
  const from = hours.from * 60;
  const span = (hours.to - hours.from) * 60;
  const last = from + span - SLOT_STEP;
  const [hover, setHover] = useState<number | null>(null);
  const [kb, setKb] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const keyAt = Math.max(from, Math.min(last, kb ?? firstSlot));
  const lit = hover ?? (focused ? keyAt : null);
  const pct = (m: number) => ((m - from) / span) * 100;

  const fromPointer = (el: HTMLElement, x: number) => {
    const r = el.getBoundingClientRect();
    const rtl = getComputedStyle(el).direction === 'rtl';
    return slotAt(r.width ? (rtl ? r.right - x : x - r.left) / r.width : 0, hours);
  };
  function onMove(e: PointerEvent<HTMLButtonElement>) {
    // A touch has no hover: its tap books at once.
    if (e.pointerType === 'touch') return;
    setHover(fromPointer(e.currentTarget, e.clientX));
  }
  function onClick(e: MouseEvent<HTMLButtonElement>) {
    // detail 0: Enter or Space (no pointer) — book the lit slot.
    onPick(e.detail > 0 ? fromPointer(e.currentTarget, e.clientX) : keyAt);
  }
  function onKey(e: KeyboardEvent<HTMLButtonElement>) {
    const step: Record<string, number> = { ArrowRight: SLOT_STEP, ArrowLeft: -SLOT_STEP, PageDown: 60, PageUp: -60 };
    let next: number | null = null;
    if (e.key in step) {
      const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
      const d = step[e.key]!;
      next = keyAt + (rtl && e.key.startsWith('Arrow') ? -d : d);
    } else if (e.key === 'Home') next = from;
    else if (e.key === 'End') next = last;
    if (next === null) return;
    e.preventDefault();
    setHover(null);
    setKb(Math.max(from, Math.min(last, next)));
  }

  return (
    <div className="relative min-h-16 flex-1 rounded-lg bg-ground ring-1 ring-inset ring-line/60">
      {/* Hour lines, and faint half-hour lines between them. */}
      {Array.from({ length: (hours.to - hours.from) * 2 - 1 }, (_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 border-s ${i % 2 ? 'border-line' : 'border-dashed border-line/50'}`}
          style={{ insetInlineStart: `${((i + 1) / ((hours.to - hours.from) * 2)) * 100}%` }}
        />
      ))}
      {/* Today: the time already gone is shaded (a click there books from the next 15 minutes). */}
      {nowAt !== null && nowAt > from ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-0 rounded-s-lg bg-ink/[0.04]" style={{ width: `${Math.min(100, pct(nowAt))}%` }} />
      ) : null}
      {nowAt !== null && nowAt > from && nowAt < from + span ? (
        <span aria-hidden="true" data-now-line className="pointer-events-none absolute inset-y-0 z-[1] w-0.5 -translate-x-1/2 bg-danger rtl:translate-x-1/2" style={{ insetInlineStart: `${pct(nowAt)}%` }}>
          <span className="absolute -start-[3px] top-0 h-2 w-2 rounded-full bg-danger" />
        </span>
      ) : null}
      <button
        type="button"
        aria-label={t('Book {room} at {time}', { room: label, time: clockLabel(keyAt) })}
        aria-describedby={hintId}
        className="absolute inset-0 h-full w-full cursor-pointer rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setKb(null);
        }}
        onKeyDown={onKey}
        onClick={onClick}
      />
      <span id={hintId} className="sr-only">
        {t('Arrow keys change the time. Enter books it.')}</span>
      {lit !== null ? (
        <span
          aria-hidden="true"
          data-lit-slot
          className="pointer-events-none absolute inset-y-1 rounded-md border border-dashed border-brand/60 bg-brand/10"
          style={{ insetInlineStart: `${pct(lit)}%`, width: `${(SLOT_STEP / span) * 100}%` }}
        >
          <span className={`absolute top-0.5 z-[2] whitespace-nowrap ${pct(lit) > 85 ? 'end-0 me-1' : 'start-0 ms-1'} rounded bg-brand px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none text-white shadow-sm`}>
            {clockLabel(lit)}
          </span>
        </span>
      ) : null}
      {children}
    </div>
  );
}
