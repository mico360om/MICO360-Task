import { useEffect, useId, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { tasksApi } from '../api/tasks';
import { EarlierTaskList, earlierOf } from '../lib/earlier-tasks';
import { plural, t } from '../lib/i18n';

/** The element whose aria-describedby names `id` (the card or row the badge sits in), if any. */
function hostOf(el: HTMLElement | null, id: string): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    if ((n.getAttribute('aria-describedby') ?? '').split(/\s+/).includes(id)) return n;
  }
  return null;
}

const LIST_WIDTH = 288;
const GAP = 4;
const EDGE = 8;

export type WaitingListPlace = { top: number; left: number; maxHeight: number } | { bottom: number; left: number; maxHeight: number };

/**
 * Where the list goes (release test, 18 Dec 2026: it was cut off near the window's bottom): just below the badge when
 * it fits, else above it (anchored by its bottom edge, so its own height doesn't matter); taller than both, on the
 * roomier side, scrolling inside (maxHeight). Always inside the window, 8px from its edges.
 */
export function placeWaitingList(badge: { top: number; bottom: number; left: number }, height: number, vw: number, vh: number): WaitingListPlace {
  const left = Math.max(EDGE, Math.min(badge.left, vw - LIST_WIDTH - EDGE));
  const below = vh - (badge.bottom + GAP) - EDGE;
  const above = badge.top - GAP - EDGE;
  if (height <= below || below >= above) return { top: badge.bottom + GAP, left, maxHeight: below };
  return { bottom: vh - badge.top + GAP, left, maxHeight: above };
}

/**
 * Task dependencies (18 Dec 2026): "Waiting on 2" — how many of a task's earlier tasks ("Blocked by") aren't
 * finished (the count comes with the list rows; a Done task never shows it). Hover, focus or tap shows which
 * (GET /tasks/:id/earlier, read only then; the ones the person can't open counted, never named).
 *
 * Review (18 Dec): two shapes, so there is never a button inside a button (nested-interactive).
 *  - On its own (a table cell, a list row beside its link): a disclosure button — aria-expanded, and while open
 *    aria-controls / aria-describedby name the list, which is announced as it loads (aria-live).
 *  - Inside a card or row that is itself a button (`describedId`): plain text with that id, and the host says
 *    aria-describedby="{describedId} {describedId}-list". Focusing the host shows the list (a tooltip, so its
 *    description reads it); the list's place is always there (hidden when closed) so the reference stays real.
 *    A tap on the badge shows it too, without opening the card.
 * Release test (18 Dec): always `relative z-[1]`, so on phones it sits above its card's or row's tap box (index.css
 * gives a role=button card a ::after over all of it); the list flips above when there's no room below, stays inside
 * the window, scrolls if tall, and follows the page as it scrolls or resizes (closed once the badge is out of view).
 */
export function WaitingBadge({ taskId, count, className = '', describedId }: { taskId: string; count: number; className?: string; describedId?: string }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const ref = useRef<HTMLElement | null>(null);
  const ownId = useId();
  const listId = describedId ? `${describedId}-list` : `${ownId}-list`;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<WaitingListPlace | null>(null);
  const q = useQuery({ queryKey: ['task-earlier', taskId], queryFn: () => tasksApi(apiClient).earlier(taskId), enabled: open, staleTime: 15_000 });

  // Inside a card: the card's own focus shows and hides the list.
  useEffect(() => {
    if (!describedId || count <= 0) return;
    const host = hostOf(ref.current, describedId);
    if (!host) return;
    const show = () => setOpen(true);
    const hide = () => {
      setOpen(false);
      setPinned(false);
    };
    host.addEventListener('focus', show);
    host.addEventListener('blur', hide);
    return () => {
      host.removeEventListener('focus', show);
      host.removeEventListener('blur', hide);
    };
  }, [describedId, count]);

  const list = q.data ? earlierOf(q.data) : null;
  // Placed when it opens, again once the list is drawn (the first pass can't measure it), and once its rows are in:
  // its height decides below or above. `place` reads refs only, so it isn't a dependency.
  const place = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    if (r.bottom < 0 || r.top > window.innerHeight) {
      setOpen(false);
      setPinned(false);
      return;
    }
    setAt(placeWaitingList(r, panelRef.current?.scrollHeight ?? 0, window.innerWidth, window.innerHeight));
  };
  useLayoutEffect(() => {
    if (open) place();
  }, [open, !!at, q.data, q.isError]);

  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const follow = (e: Event) => {
      if (e.type === 'scroll' && e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPinned(false);
      }
    };
    const away = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setPinned(false);
      }
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', away);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', away);
    };
  }, [open]);

  if (count <= 0) return null;
  const stop = (e: SyntheticEvent) => e.stopPropagation();
  const label = plural(count, { one: 'Waiting on {count} earlier task', other: 'Waiting on {count} earlier tasks' });
  const pointer = {
    onClick: (e: SyntheticEvent) => {
      stop(e);
      setPinned(!pinned);
      setOpen(!pinned);
    },
    onPointerDown: stop,
    onMouseEnter: () => setOpen(true),
    onMouseLeave: () => {
      if (!pinned) setOpen(false);
    },
  };
  const look = `relative z-[1] inline-flex flex-none items-center gap-1 whitespace-nowrap rounded-md bg-info-soft px-1 py-0.5 text-[11px] font-semibold text-info outline-none focus-visible:ring-2 focus-visible:ring-brand ${className}`;
  const icon = (
    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1 1" />
      <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1-1" />
    </svg>
  );
  const short = plural(count, { one: 'Waiting on {count}', other: 'Waiting on {count}' });
  const shown = open && !!at;
  // Inside a card the list's place is always there (hidden when closed); on its own it exists only while open.
  const panel =
    describedId || shown
      ? createPortal(
          <div
            ref={panelRef}
            id={listId}
            {...(describedId ? { role: 'tooltip' } : {})}
            aria-live="polite"
            hidden={!shown}
            data-testid="waiting-list"
            onPointerDown={stop}
            onClick={stop}
            style={at ? { ...at } : undefined}
            className="card fixed z-50 w-72 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain p-3 text-start text-xs text-ink-2 shadow-card animate-fade-in"
          >
            {shown ? (
              <>
                <p className="font-semibold text-ink">{t('Waiting on these earlier tasks:')}</p>
                {list ? <EarlierTaskList earlier={list} /> : q.isError ? <p className="mt-2">{t('Couldn’t load the earlier tasks.')}</p> : <p className="mt-2">{t('Loading…')}</p>}
              </>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  if (describedId) {
    return (
      <>
        <span
          ref={(el) => {
            ref.current = el;
          }}
          id={describedId}
          data-testid="waiting-badge"
          title={label}
          {...pointer}
          className={`${look} cursor-help`}
        >
          {icon}
          <span aria-hidden="true">{short}</span>
          <span className="sr-only">{label}</span>
        </span>
        {panel}
      </>
    );
  }
  return (
    <>
      <button
        ref={(el) => {
          ref.current = el;
        }}
        type="button"
        data-testid="waiting-badge"
        aria-expanded={shown}
        {...(shown ? { 'aria-controls': listId, 'aria-describedby': listId } : {})}
        aria-label={label}
        title={label}
        {...pointer}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') stop(e);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          if (!pinned) setOpen(false);
        }}
        className={look}
      >
        {icon}
        {short}
      </button>
      {panel}
    </>
  );
}
