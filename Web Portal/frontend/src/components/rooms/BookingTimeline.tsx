import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { DayHours } from '../../lib/room-day';
import { clockLabel, dragTimes, hourLabelStep, SLOT_STEP, type DragMode } from '../../lib/room-slot';
import { lengthLabel } from '../../lib/room-booking';
import { currentLang, msg, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/** Owner, 5 Dec 2026 ("drag can be zoomed"): the views — the whole day, 6 hours, 2 hours (minutes; null = all). */
const ZOOMS: Array<{ span: number | null; label: string }> = [
  { span: null, label: msg('Whole day') },
  { span: 360, label: msg('6 hours') },
  { span: 120, label: msg('2 hours') },
];

const ZBTN = 'inline-grid min-h-9 min-w-9 place-items-center rounded-lg border border-line bg-surface px-2 text-sm font-semibold text-ink hover:bg-ground disabled:cursor-default disabled:opacity-40 touch-wide:min-h-11 touch-wide:min-w-11';

const hourWords = (h: number) =>
  currentLang() === 'ar'
    ? new Intl.DateTimeFormat(intlLocale(), { timeZone: 'UTC', hour: 'numeric' }).format(Date.UTC(2000, 0, 1, h % 24))
    : h === 24 || h === 0
      ? '12 AM'
      : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;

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
  // The view: the whole day, or a zoomed window that keeps the booking in sight (moved with Earlier / Later).
  const [zoom, setZoom] = useState(0);
  const [viewStart, setViewStart] = useState<number | null>(null);
  const vs = Math.min(span, ZOOMS[zoom]!.span ?? span);
  const clampView = (x: number) => Math.max(from, Math.min(from + span - vs, Math.round(x / SLOT_STEP) * SLOT_STEP));
  const centred = () => clampView(has ? (start! + end!) / 2 - vs / 2 : from);
  const vf = vs >= span ? from : clampView(viewStart ?? centred());
  // When the booking itself changes (typed times, keys, a drag past the edge) and leaves the view, the view follows
  // it; Earlier / Later alone may look away from it.
  useEffect(() => {
    if (vs >= span || start === null || end === null || end <= start) return;
    if (start < vf) setViewStart(clampView(start));
    else if (end > vf + vs) setViewStart(clampView(end - vs));
    // Only a change of the booking moves the view (not Earlier / Later).
  }, [start, end]);
  const pct = (m: number) => ((m - vf) / vs) * 100;
  const setZoomTo = (z: number) => {
    const nextSpan = Math.min(span, ZOOMS[z]!.span ?? span);
    setZoom(z);
    setViewStart(Math.max(from, Math.min(from + span - nextSpan, Math.round(((has ? (start! + end!) / 2 : from + span / 2) - nextSpan / 2) / SLOT_STEP) * SLOT_STEP)));
  };
  const minuteAt = (fraction: number) => {
    const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
    return Math.max(from, Math.min(from + span - SLOT_STEP, Math.floor((vf + f * vs) / SLOT_STEP) * SLOT_STEP));
  };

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
      const at = minuteAt(r.width ? (rtl ? r.right - e.clientX : e.clientX - r.left) / r.width : 0);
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
    const delta = ((e.clientX - d.x0) / d.width) * vs * (d.rtl ? -1 : 1);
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
  const zoomed = vs < span;
  // Zoomed: a label every hour (6 hours) or half hour (2 hours), lines every half hour / quarter hour.
  const markStep = vs > 180 ? 60 : 30;
  const lineStep = vs > 180 ? 30 : 15;
  const zoomMarks = zoomed ? Array.from({ length: Math.floor(vs / markStep) + 1 }, (_, i) => Math.ceil(vf / markStep) * markStep + i * markStep).filter((m) => m <= vf + vs) : [];
  const lines = zoomed
    ? Array.from({ length: Math.ceil(vs / lineStep) + 1 }, (_, i) => Math.ceil(vf / lineStep) * lineStep + i * lineStep).filter((m) => m > vf && m < vf + vs)
    : Array.from({ length: (hours.to - hours.from) * 2 - 1 }, (_, i) => from + (i + 1) * 30);
  const shownOthers = others.flatMap((b) => {
    const s0 = from + (b.left / 100) * span;
    const e0 = s0 + (b.width / 100) * span;
    const s1 = Math.max(s0, vf);
    const e1 = Math.min(e0, vf + vs);
    return e1 > s1 ? [{ ...b, left: pct(s1), width: ((e1 - s1) / vs) * 100 }] : [];
  });
  const markWords = (m: number) => (m % 60 === 0 ? hourWords(m / 60) : clockLabel(m));
  const words = has ? t('{from} to {to}, {length}', { from: clockLabel(start!), to: clockLabel(end!), length: lengthLabel(end! - start!) }) : t('No time picked');

  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2" data-timeline-zoom>
        <p className="text-xs tabular-nums text-ink-2" aria-live="polite">
          {zoomed ? `${clockLabel(vf)} – ${clockLabel(vf + vs)}` : null}
        </p>
        <div className="flex items-center gap-1.5">
          {zoomed ? (
            <>
              <button type="button" className={ZBTN} aria-label={t('Earlier', undefined, 'time')} title={t('Earlier', undefined, 'time')} disabled={vf <= from} onClick={() => setViewStart(clampView(vf - vs / 2))}>
                <span aria-hidden="true" className="inline-block rtl:-scale-x-100">‹</span>
              </button>
              <button type="button" className={ZBTN} aria-label={t('Later')} title={t('Later')} disabled={vf + vs >= from + span} onClick={() => setViewStart(clampView(vf + vs / 2))}>
                <span aria-hidden="true" className="inline-block rtl:-scale-x-100">›</span>
              </button>
            </>
          ) : null}
          <button type="button" className={ZBTN} aria-label={t('Zoom out')} title={t('Zoom out')} disabled={zoom === 0} onClick={() => setZoomTo(zoom - 1)}>
            −
          </button>
          <span className="min-w-[4.5rem] text-center text-xs font-semibold text-ink">{t(ZOOMS[zoom]!.label)}</span>
          <button type="button" className={ZBTN} aria-label={t('Zoom in')} title={t('Zoom in')} disabled={zoom === ZOOMS.length - 1 || Math.min(span, ZOOMS[zoom + 1]!.span ?? span) >= vs} onClick={() => setZoomTo(zoom + 1)}>
            +
          </button>
        </div>
      </div>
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
        {lines.map((m) => (
          <span
            key={m}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 border-s ${m % 60 === 0 ? 'border-line' : 'border-dashed border-line/50'}`}
            style={{ insetInlineStart: `${pct(m)}%` }}
          />
        ))}
        {shownOthers.map((b) => (
          <span
            key={b.id}
            aria-hidden="true"
            title={t('Booked {time}', { time: b.time })}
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
            aria-label={t('Booking time')}
            aria-valuemin={bounds.min}
            aria-valuemax={bounds.max}
            aria-valuenow={start!}
            aria-valuetext={words}
            aria-describedby={`${hintId} ${othersId}`}
            aria-invalid={clash || undefined}
            className={`absolute inset-y-1 cursor-grab touch-none rounded-md border-2 shadow-sm outline-none transition-colors active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-offset-2 ring-offset-surface ${
              clash ? 'border-danger bg-danger/20 focus-visible:ring-danger' : 'border-brand bg-brand/20 focus-visible:ring-brand'
            }`}
            style={{ insetInlineStart: `${pct(start!)}%`, width: `max(${((end! - start!) / vs) * 100}%, 10px)` }}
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
      {/* Design pass (10 Dec 2026): ink-2, not ink-3 — the hour marks were 4.3:1 over a dark free band. */}
      <div aria-hidden="true" className="relative mt-1 h-4 text-[11px] tabular-nums text-ink-2">
        {zoomed
          ? zoomMarks.map((m, i) => (
              <span
                key={m}
                className={`absolute top-0 whitespace-nowrap ${m === vf ? '' : m === vf + vs ? '-translate-x-full rtl:translate-x-full' : '-translate-x-1/2 rtl:translate-x-1/2'} ${markStep === 30 && i % 2 && m !== vf + vs ? 'max-sm:hidden' : ''}`}
                style={{ insetInlineStart: `${pct(m)}%` }}
              >
                {markWords(m)}
              </span>
            ))
          : hourMarks.map((h, i) => (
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
      <p id={hintId} className="mt-1.5 text-xs text-ink-2">
        {t('Drag the booking to move it, or drag its edges to change how long. Keys: arrows move it 15 minutes, Shift + arrows change how long.')}</p>
      <p id={othersId} className="sr-only">
        {others.length ? t('Already booked: {times}.', { times: others.map((b) => b.time).join(currentLang() === 'ar' ? '، ' : ', ') }) : t('No other bookings in this room on this day.')}
      </p>
    </div>
  );
}
