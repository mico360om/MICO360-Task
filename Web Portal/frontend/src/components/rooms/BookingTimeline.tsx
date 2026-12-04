import { useId, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { DayHours } from '../../lib/room-day';
import { clockLabel, dragTimes, hourLabelStep, SLOT_STEP, slotAt, type DragMode } from '../../lib/room-slot';
import { lengthLabel } from '../../lib/room-booking';

const hourWords = (h: number) => (h === 24 || h === 0 ? '12 AM' : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`);

/**
 * 1.29.1 (owner, 4 Dec): the booking window's timeline of the room's day, where the booking can be dragged.
 * Drag the booking to move it, or its left or right edge to change its start or end; click an empty time to move
 * it there (and keep dragging). Everything snaps to 15 minutes and stays on the day shown. The room's other
 * bookings are grey; the booking turns red when it clashes. With the keyboard the booking is a slider: Left /
 * Right move it 15 minutes, Shift + Left / Right make it 15 minutes shorter or longer, Page Up / Page Down move
 * it an hour, Home / End to the start or end of the day. Touch works too (pointer events, captured while
 * dragging). Times are minutes after midnight in the room's time.
 */
export function BookingTimeline({
  hours,
  start,
  end,
  clash,
  others,
  onChange,
}: {
  hours: DayHours;
  /** The booking (null while the times aren't complete). */
  start: number | null;
  end: number | null;
  clash: boolean;
  /** The room's other bookings that day: where they sit (% of the width) and their time in words. */
  others: Array<{ id: string; left: number; width: number; time: string }>;
  onChange: (next: { start: number; end: number }, mode: DragMode) => void;
}) {
  const hintId = useId();
  const othersId = useId();
  const track = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: DragMode; x0: number; origin: { start: number; end: number }; width: number; rtl: boolean } | null>(null);
  const from = hours.from * 60;
  const span = (hours.to - hours.from) * 60;
  const bounds = { min: from, max: from + span };
  const has = start !== null && end !== null && end > start;
  const pct = (m: number) => ((m - from) / span) * 100;

  const rtlOf = (el: HTMLElement) => getComputedStyle(el).direction === 'rtl';
  const emit = (next: { start: number; end: number }, mode: DragMode) => {
    if (next.start !== start || next.end !== end) onChange(next, mode);
  };

  function onDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = track.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const rtl = rtlOf(el);
    const target = e.target as HTMLElement;
    const handle = target.closest<HTMLElement>('[data-handle]')?.dataset.handle as 'start' | 'end' | undefined;
    let origin = has ? { start: start!, end: end! } : null;
    let mode: DragMode = handle ?? 'move';
    if (!handle && !target.closest('[data-slot]')) {
      // An empty time: the booking moves there (its length kept), and can be dragged on from there.
      const at = slotAt(r.width ? (rtl ? r.right - e.clientX : e.clientX - r.left) / r.width : 0, hours);
      const len = origin ? origin.end - origin.start : 30;
      const next = dragTimes('move', { start: at, end: at + len }, 0, bounds);
      emit(next, 'move');
      origin = next;
      mode = 'move';
    }
    if (!origin) return;
    e.preventDefault();
    drag.current = { mode, x0: e.clientX, origin, width: r.width || 1, rtl };
    el.setPointerCapture?.(e.pointerId);
    slider.current?.focus({ preventScroll: true });
  }
  function onMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const delta = ((e.clientX - d.x0) / d.width) * span * (d.rtl ? -1 : 1);
    emit(dragTimes(d.mode, d.origin, delta, bounds), d.mode);
  }
  function onUp(e: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    drag.current = null;
    if (track.current?.hasPointerCapture?.(e.pointerId)) track.current.releasePointerCapture(e.pointerId);
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!has) return;
    const at = { start: start!, end: end! };
    const flip = rtlOf(e.currentTarget) ? -1 : 1;
    const arrows: Record<string, number> = { ArrowRight: SLOT_STEP * flip, ArrowLeft: -SLOT_STEP * flip, ArrowUp: SLOT_STEP, ArrowDown: -SLOT_STEP };
    let next: { start: number; end: number } | null = null;
    let mode: DragMode = 'move';
    if (e.key in arrows && e.shiftKey) {
      mode = 'end';
      next = dragTimes('end', at, arrows[e.key]!, bounds);
    } else if (e.key in arrows) next = dragTimes('move', at, arrows[e.key]!, bounds);
    else if (e.key === 'PageUp') next = dragTimes('move', at, 60, bounds);
    else if (e.key === 'PageDown') next = dragTimes('move', at, -60, bounds);
    else if (e.key === 'Home') next = dragTimes('move', at, bounds.min - at.start, bounds);
    else if (e.key === 'End') next = dragTimes('move', at, bounds.max - at.end, bounds);
    if (!next) return;
    e.preventDefault();
    emit(next, mode);
  }

  // Owner 4 Dec: the whole day — a label every few hours so they never run into each other.
  const wideStep = hourLabelStep(hours.to - hours.from, false);
  const narrowStep = hourLabelStep(hours.to - hours.from, true);
  const hourMarks = Array.from({ length: hours.to - hours.from + 1 }, (_, i) => hours.from + i).filter((h) => (h - hours.from) % wideStep === 0 || h === hours.to);
  const words = has ? `${clockLabel(start!)} to ${clockLabel(end!)}, ${lengthLabel(end! - start!)}` : 'No time picked';

  return (
    <div>
      <div
        ref={track}
        data-booking-track
        className="relative h-14 cursor-pointer touch-pan-y select-none rounded-lg bg-ground ring-1 ring-inset ring-line/70"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {/* Hour lines, and faint half-hour lines. */}
        {Array.from({ length: (hours.to - hours.from) * 2 - 1 }, (_, i) => (
          <span
            key={i}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 border-s ${i % 2 ? 'border-line' : 'border-dashed border-line/50'}`}
            style={{ insetInlineStart: `${((i + 1) / ((hours.to - hours.from) * 2)) * 100}%` }}
          />
        ))}
        {others.map((b) => (
          <span
            key={b.id}
            aria-hidden="true"
            title={`Booked ${b.time}`}
            data-other-booking
            className="absolute inset-y-1.5 rounded-md bg-line bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(var(--c-line-2)/0.9)_6px_9px)] ring-1 ring-inset ring-line"
            style={{ insetInlineStart: `${b.left}%`, width: `${b.width}%` }}
          />
        ))}
        {has ? (
          <div
            ref={slider}
            data-slot
            role="slider"
            tabIndex={0}
            aria-label="Booking time"
            aria-valuemin={bounds.min}
            aria-valuemax={bounds.max}
            aria-valuenow={start!}
            aria-valuetext={words}
            aria-describedby={`${hintId} ${othersId}`}
            aria-invalid={clash || undefined}
            className={`absolute inset-y-1 cursor-grab touch-none rounded-md border-2 shadow-sm outline-none transition-colors active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-offset-2 ${
              clash ? 'border-danger bg-danger/20 focus-visible:ring-danger' : 'border-brand bg-brand/20 focus-visible:ring-brand'
            }`}
            style={{ insetInlineStart: `${pct(start!)}%`, width: `max(${((end! - start!) / span) * 100}%, 10px)` }}
            onKeyDown={onKey}
          >
            {(['start', 'end'] as const).map((edge) => (
              <span
                key={edge}
                data-handle={edge}
                aria-hidden="true"
                className={`absolute inset-y-0 z-[1] flex w-3 cursor-ew-resize items-center justify-center before:absolute before:inset-y-0 ${
                  // The grip's reach goes outwards (more on a touch screen), so a short booking's middle still moves it.
                  edge === 'start'
                    ? '-start-1.5 before:-start-2.5 before:end-1 [@media(pointer:coarse)]:before:-start-5'
                    : '-end-1.5 before:-end-2.5 before:start-1 [@media(pointer:coarse)]:before:-end-5'
                }`}
              >
                <span className={`h-6 w-1.5 rounded-full ${clash ? 'bg-danger' : 'bg-brand'} ring-2 ring-surface`} />
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <div aria-hidden="true" className="relative mt-1 h-4 text-[11px] tabular-nums text-ink-3">
        {hourMarks.map((h, i) => (
          <span
            key={h}
            className={`absolute top-0 whitespace-nowrap ${i === 0 ? '' : i === hourMarks.length - 1 ? '-translate-x-full rtl:translate-x-full' : '-translate-x-1/2 rtl:translate-x-1/2'} ${
              i !== hourMarks.length - 1 && ((h - hours.from) % narrowStep || hours.to - h < narrowStep) ? 'max-sm:hidden' : ''
            }`}
            style={{ insetInlineStart: `${((h - hours.from) / (hours.to - hours.from)) * 100}%` }}
          >
            {hourWords(h)}
          </span>
        ))}
      </div>
      <p id={hintId} className="mt-1.5 text-xs text-ink-3">
        Drag the booking to move it, or drag its edges to change how long. Keys: arrows move it 15 minutes, Shift + arrows change how long.
      </p>
      <p id={othersId} className="sr-only">
        {others.length ? `Already booked: ${others.map((b) => b.time).join(', ')}.` : 'No other bookings in this room on this day.'}
      </p>
    </div>
  );
}
