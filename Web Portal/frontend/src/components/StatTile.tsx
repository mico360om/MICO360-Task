import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { DUE_SOON_CLASS, HEALTH_CLASS, OVERDUE_CLASS, STATUS_CLASS } from '../lib/colour-classes';

/** 1.23.8: `overdue` and `soon` are the one colour scheme's (lib/colour-classes) — a count of late or due-soon work. */
type Tone = 'brand' | 'success' | 'warning' | 'info' | 'danger' | 'overdue' | 'soon' | 'done' | 'late';

export interface StatTileProps {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
  tone?: Tone;
  /** Makes the tile a button that opens what is behind the number. */
  onClick?: () => void;
  /** The button's accessible name (say the number and what clicking shows). */
  actionLabel?: string;
  /** With onClick, for a tile that is a choice on its page (a filter): whether it is on. */
  pressed?: boolean;
}

const TONE: Record<Tone, { bubble: string; text: string }> = {
  brand: { bubble: 'bg-brand/10 text-brand', text: 'text-brand' },
  success: { bubble: 'bg-success-soft text-success', text: 'text-success' },
  warning: { bubble: 'bg-warning-soft text-warning', text: 'text-warning' },
  info: { bubble: 'bg-info-soft text-info', text: 'text-info' },
  danger: { bubble: 'bg-danger-soft text-danger', text: 'text-danger' },
  overdue: { bubble: OVERDUE_CLASS.chip, text: OVERDUE_CLASS.text },
  soon: { bubble: DUE_SOON_CLASS.chip, text: DUE_SOON_CLASS.text },
  done: { bubble: STATUS_CLASS.DONE.chip, text: STATUS_CLASS.DONE.text },
  /** A project's health: late (the Management page's "In red"). */
  late: { bubble: HEALTH_CLASS.LATE.chip, text: HEALTH_CLASS.LATE.text },
};

/** Counts a number up from 0 on mount; passes strings ("—") straight through. */
function useCountUp(value: string | number) {
  const [display, setDisplay] = useState<string | number>(typeof value === 'number' ? 0 : value);
  const raf = useRef<number>();
  useEffect(() => {
    if (typeof value !== 'number') {
      setDisplay(value);
      return;
    }
    // Animate only in a real browser that reports motion preferences; otherwise
    // (tests/SSR) show the final value immediately so it's readable at once.
    const canAnimate =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
      typeof requestAnimationFrame !== 'undefined';
    if (!canAnimate) {
      setDisplay(value);
      return;
    }
    const from = 0;
    const duration = 700;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(from + (value - from) * eased));
      if (t < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [value]);
  return display;
}

export function StatTile({ label, value, hint, icon, tone = 'brand', onClick, actionLabel, pressed }: StatTileProps) {
  const display = useCountUp(value);
  const t = TONE[tone];
  // The icon sits in the top corner beside the number only; the label and the hint under them have
  // the tile's whole width. (Beside all three, a phone's half-width tile split "workspaces" in two.)
  const body = (
    <>
      <span className="pointer-events-none absolute -end-8 -top-10 block h-24 w-24 rounded-full bg-brand/5 blur-2xl transition-opacity duration-300 group-hover:opacity-80" />
      {icon ? (
        <span data-stat-icon aria-hidden="true" className={`absolute end-4 top-4 grid h-10 w-10 place-items-center rounded-xl ${t.bubble}`}>{icon}</span>
      ) : null}
      <span className={`block font-display text-3xl font-extrabold tracking-tightish text-ink ${icon ? 'pe-12' : ''}`}>{display}</span>
      <span className="eyebrow mt-1 block">{label}</span>
      {hint ? <span className="mt-1 block text-xs text-ink-2">{hint}</span> : null}
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={actionLabel} aria-pressed={pressed} className={`card card-hover group relative block h-full w-full overflow-hidden p-4 text-start transition-colors hover:border-brand/30 ${pressed ? '!border-brand ring-1 ring-brand' : ''}`}>
        {body}
      </button>
    );
  }
  return <div className="card card-hover group relative h-full overflow-hidden p-4">{body}</div>;
}
