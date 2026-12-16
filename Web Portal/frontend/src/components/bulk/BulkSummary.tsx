import { useEffect, useId, useRef, useState } from 'react';
import { apiClient } from '../../api/client';
import { bulkApi, type BulkResult } from '../../api/bulk';
import { ApiError } from '../../lib/api-client';
import { BULK_UNDO_SECONDS, summaryText, undoText } from '../../lib/bulk-words';
import { TOUCH_SQUARE, TOUCH_TALL } from '../../lib/touch';
import { TaskKey } from '../TaskKey';
import { plural, t } from '../../lib/i18n';

export interface BulkSummaryProps {
  /** What the change did. */
  result: BulkResult;
  /** "Select the 2 skipped": they become the selection (for another try). */
  onSelectSkipped: (ids: string[]) => void;
  /** Open a task (a duplicate's copy). */
  onOpenTask: (id: string) => void;
  onDismiss: () => void;
  /** Undo put tasks back: the views refresh. */
  onUndone: () => void;
  /**
   * Just applied: keyboard focus comes here (the bar and the dialog it came from are gone) — on its words,
   * so the countdown still runs; Tab reaches Undo (which holds it).
   */
  autoFocus?: boolean;
}

/** How long Undo's answer stays (it can be dismissed sooner). */
const UNDONE_MS = 8000;

const linkButton = `rounded-full px-2 font-semibold text-brand hover:underline disabled:opacity-60 ${TOUCH_TALL}`;

/**
 * After a bulk change (owner, 10 Nov): "18 updated · 2 not changed", the skipped ones listed on demand
 * (number, title, reason — a task they can't open is never named), "Select the 2 skipped" for another
 * try, and Undo for 15 seconds (counting down; pointed at or focused, it waits) — then what Undo did
 * ("12 put back · 1 left as it was: changed since"). A duplicate's copies can be opened from it.
 */
export function BulkSummary({ result, onSelectSkipped, onOpenTask, onDismiss, onUndone, autoFocus = false }: BulkSummaryProps) {
  const [seconds, setSeconds] = useState(BULK_UNDO_SECONDS);
  const [held, setHeld] = useState(false);
  const [phase, setPhase] = useState<'result' | 'undoing' | 'undone'>('result');
  const [undone, setUndone] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Undo was refused (too late, or the connection): it is gone, and the summary stays to say why.
  const [undoClosed, setUndoClosed] = useState(false);
  const words = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (autoFocus) words.current?.focus();
  }, [autoFocus]);
  const [open, setOpen] = useState<'skipped' | 'copies' | null>(null);
  const listId = useId();
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  const skipped = result.skipped;
  const copies = result.changed.flatMap((c) => (c.copy ? [c.copy] : []));
  const stays = skipped.length > 0 || copies.length > 1 || problem !== null;

  // Undo's 15 seconds, one at a time (waiting while pointed at or focused).
  useEffect(() => {
    if (held || phase !== 'result') return;
    const t = setInterval(() => setSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [held, phase]);
  // Time's up: a summary with nothing more to read goes.
  useEffect(() => {
    if (seconds === 0 && phase === 'result' && !stays) dismiss.current();
  }, [seconds, phase, stays]);
  // Undo's answer stays a while.
  useEffect(() => {
    if (phase !== 'undone' || held) return;
    const t = setTimeout(() => dismiss.current(), UNDONE_MS);
    return () => clearTimeout(t);
  }, [phase, held]);

  async function undo() {
    if (!result.undo || phase !== 'result') return;
    setPhase('undoing');
    setProblem(null);
    try {
      const r = await bulkApi(apiClient).undo(result.undo.id);
      setUndone(undoText(r));
      setPhase('undone');
      setOpen(null);
      onUndone();
      // The Undo button (focused) is gone: focus stays in the summary, on its answer.
      setTimeout(() => words.current?.focus(), 0);
    } catch (e) {
      setProblem(e instanceof ApiError && e.message ? e.message : t('Couldn’t undo it. Check your connection and try again.'));
      setPhase('result');
      setUndoClosed(true);
    }
  }

  const canUndo = phase !== 'undone' && result.undo !== null && seconds > 0 && !undoClosed;
  return (
    <div
      data-bulk-summary
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      // Its words taking focus don't hold it (only its buttons do, as the pointer does).
      onFocus={(e) => {
        if (e.target !== words.current) setHeld(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false);
      }}
      className="pointer-events-auto flex w-full max-w-xl flex-col gap-1 rounded-2xl border border-line bg-surface py-2 pe-2 ps-4 text-sm text-ink shadow-lift"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p ref={words} role="status" tabIndex={-1} className="me-auto font-semibold outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
          {undone ?? summaryText(result)}
        </p>
        {canUndo ? (
          <button type="button" onClick={() => void undo()} disabled={phase === 'undoing'} className={linkButton}>
            {phase === 'undoing' ? t('Undoing…') : t('Undo ({seconds} s)', { seconds })}
          </button>
        ) : null}
        {phase === 'result' && skipped.length ? (
          <>
            <button type="button" aria-expanded={open === 'skipped'} aria-controls={open === 'skipped' ? listId : undefined} onClick={() => setOpen(open === 'skipped' ? null : 'skipped')} className={linkButton}>
              {plural(skipped.length, { one: 'Show the {count} skipped', other: 'Show the {count} skipped' })}
            </button>
            <button type="button" onClick={() => onSelectSkipped(skipped.map((s) => s.id))} className={linkButton}>
              {plural(skipped.length, { one: 'Select the {count} skipped', other: 'Select the {count} skipped' })}
            </button>
          </>
        ) : null}
        {phase === 'result' && copies.length === 1 ? (
          <button type="button" onClick={() => onOpenTask(copies[0]!.id)} className={linkButton}>
            {t('Open {key}', { key: copies[0]!.key })}
          </button>
        ) : null}
        {phase === 'result' && copies.length > 1 ? (
          <button type="button" aria-expanded={open === 'copies'} aria-controls={open === 'copies' ? listId : undefined} onClick={() => setOpen(open === 'copies' ? null : 'copies')} className={linkButton}>
            {plural(copies.length, { one: 'Show the {count} copy', other: 'Show the {count} copies' })}
          </button>
        ) : null}
        <button type="button" onClick={onDismiss} aria-label={t('Dismiss')} className={`grid h-8 w-8 place-items-center rounded-full text-ink-2 hover:text-ink ${TOUCH_SQUARE}`}>
          ✕
        </button>
      </div>
      {problem ? (
        <p role="alert" className="me-2 rounded-lg bg-danger-soft px-3 py-1.5 text-danger">
          {problem}
        </p>
      ) : null}
      {open === 'skipped' ? (
        <ul id={listId} aria-label={t('Not changed')} className="me-2 flex max-h-56 flex-col gap-1.5 overflow-y-auto border-t border-line pt-2">
          {skipped.map((s) => (
            <li key={s.id} className="flex flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5">
                {s.key ? (
                  <>
                    <TaskKey value={s.key} dense="compact" />
                    <span dir="auto" className="min-w-0 truncate font-medium">
                      {s.title}
                    </span>
                  </>
                ) : (
                  <span className="font-medium text-ink-2">{t('A task you can’t open')}</span>
                )}
              </span>
              <span className="text-xs text-ink-2">{s.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {open === 'copies' ? (
        <ul id={listId} aria-label={t('Copies')} className="me-2 flex max-h-56 flex-wrap gap-1.5 overflow-y-auto border-t border-line pt-2">
          {copies.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onOpenTask(c.id)} className={`rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-brand hover:border-brand ${TOUCH_TALL}`}>
                {t('Open {key}', { key: c.key })}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
