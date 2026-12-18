import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { tasksApi } from '../api/tasks';
import { EarlierTaskList, earlierOf } from '../lib/earlier-tasks';
import { plural, t } from '../lib/i18n';

/**
 * Task dependencies (18 Dec 2026): "Waiting on 2" — how many of a task's earlier tasks ("Blocked by") aren't
 * finished (the count comes with the list rows; a Done task never shows it). Hover, focus or tap shows which
 * (GET /tasks/:id/earlier, read only then; the ones the person can't open counted, never named). It sits on
 * cards and rows that open the task: its own clicks and presses stay with it (no open, no drag).
 */
export function WaitingBadge({ taskId, count, className = '' }: { taskId: string; count: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const q = useQuery({ queryKey: ['task-earlier', taskId], queryFn: () => tasksApi(apiClient).earlier(taskId), enabled: open, staleTime: 15_000 });

  useEffect(() => {
    if (!open) return;
    const r = ref.current?.getBoundingClientRect();
    if (r) setAt({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 296)) });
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
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', away);
    };
  }, [open]);

  if (count <= 0) return null;
  const stop = (e: SyntheticEvent) => e.stopPropagation();
  const label = plural(count, { one: 'Waiting on {count} earlier task', other: 'Waiting on {count} earlier tasks' });
  const list = q.data ? earlierOf(q.data) : null;
  return (
    <>
      <button
        ref={ref}
        type="button"
        data-testid="waiting-badge"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={(e) => {
          stop(e);
          setPinned(!pinned);
          setOpen(!pinned);
        }}
        onPointerDown={stop}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') stop(e);
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => {
          if (!pinned) setOpen(false);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          if (!pinned) setOpen(false);
        }}
        className={`inline-flex flex-none items-center gap-1 whitespace-nowrap rounded-md bg-info-soft px-1 py-0.5 text-[11px] font-semibold text-info outline-none focus-visible:ring-2 focus-visible:ring-brand ${className}`}
      >
        <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1 1" />
          <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1-1" />
        </svg>
        {plural(count, { one: 'Waiting on {count}', other: 'Waiting on {count}' })}
      </button>
      {open && at
        ? createPortal(
            <div
              role="tooltip"
              data-testid="waiting-list"
              onPointerDown={stop}
              onClick={stop}
              style={{ top: at.top, left: at.left }}
              className="card fixed z-50 w-72 p-3 text-start text-xs text-ink-2 shadow-card animate-fade-in"
            >
              <p className="font-semibold text-ink">{t('Waiting on these earlier tasks:')}</p>
              {list ? <EarlierTaskList earlier={list} /> : q.isError ? <p className="mt-2">{t('Couldn’t load the earlier tasks.')}</p> : <p className="mt-2">{t('Loading…')}</p>}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
