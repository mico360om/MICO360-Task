import { useEffect, useRef, useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { describeChange, discardChange, failedChanges, flushOfflineQueue, pendingCount, retryChange } from '../lib/offline-replay';
import type { QueuedMutation } from '../lib/offline-queue';
import { invalidateTaskQueries } from '../lib/task-cache';
import { plural, t } from '../lib/i18n';

/** Relative "N ago" label for a timestamp (recomputed on a tick). */
function rel(ms: number | null, nowMs: number): string {
  if (ms == null) return t('not yet');
  const s = Math.round((nowMs - ms) / 1000);
  if (s < 5) return t('just now');
  if (s < 60) return t('{count}s ago', { count: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t('{count}m ago', { count: m });
  return t('{count}h ago', { count: Math.floor(m / 60) });
}

/**
 * Header sync indicator (Epic C): shows whether data is refreshing and when it last synced,
 * and offers a manual "Sync now" (refetch everything) — the web equivalent of the extension's
 * connection footer and the mobile Sync status. Freshness is derived from react-query's global
 * fetching state, so it reflects real background refetches and realtime-triggered reloads.
 * Offline changes that could not be synced are listed for the user to retry or discard.
 */
export function SyncStatus() {
  const fetching = useIsFetching();
  const qc = useQueryClient();
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pending, setPending] = useState(() => pendingCount());
  const [failed, setFailed] = useState<QueuedMutation[]>(() => failedChanges());
  const [reviewOpen, setReviewOpen] = useState(false);
  const wasFetching = useRef(false);

  const refreshCounts = () => {
    setPending(pendingCount());
    setFailed(failedChanges());
  };

  useEffect(() => {
    if (fetching > 0) wasFetching.current = true;
    else if (wasFetching.current) {
      wasFetching.current = false;
      setLastSync(Date.now());
    }
  }, [fetching]);

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
      refreshCounts();
    }, 5000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (failed.length === 0) setReviewOpen(false);
  }, [failed.length]);

  async function syncNow() {
    const res = await flushOfflineQueue(); // replay anything queued while offline first
    refreshCounts();
    if (res.synced > 0) void invalidateTaskQueries(qc);
    await qc.invalidateQueries();
  }

  async function retry(id: string) {
    retryChange(id);
    await syncNow();
  }
  function discard(id: string) {
    discardChange(id);
    refreshCounts();
  }

  const syncing = fetching > 0;
  const dot = syncing ? 'animate-pulse bg-warning' : pending > 0 ? 'bg-warning' : 'bg-success';
  const label = syncing ? t('Syncing…') : pending > 0 ? plural(pending, { one: '{count} queued', other: '{count} queued' }) : t('Synced {when}', { when: rel(lastSync, nowMs) });
  // On a phone or tablet the header has no room for "Synced just now", so the control appears only when there
  // is something to act on: changes waiting to sync, or changes that could not be saved.
  const needsAttention = pending > 0 || failed.length > 0;
  return (
    <div className={`relative items-center gap-1.5 lg:inline-flex ${needsAttention ? 'inline-flex' : 'hidden'}`}>
      <button
        onClick={() => void syncNow()}
        aria-label={t('Sync now')}
        title={
          pending > 0
            ? plural(pending, { one: '{count} change waiting to sync — click to sync now', other: '{count} changes waiting to sync — click to sync now' })
            : syncing
              ? t('Syncing…')
              : t('Last synced {when} — click to sync now', { when: rel(lastSync, nowMs) })
        }
        className="inline-flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-ink-2 transition-all hover:-translate-y-0.5 hover:border-brand/30 hover:bg-ground [@media(pointer:coarse)]:!min-h-11"
      >
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
        {pending > 0 ? (
          // Waiting changes: the count alone on a phone (the words would push into the search box).
          <>
            <span className="tabular-nums sm:hidden" aria-hidden="true">{pending}</span>
            <span className="hidden sm:inline">{label}</span>
          </>
        ) : (
          <span className="hidden lg:inline">{label}</span>
        )}
      </button>

      {failed.length > 0 ? (
        <button
          onClick={() => setReviewOpen((o) => !o)}
          aria-expanded={reviewOpen}
          aria-label={plural(failed.length, { one: '{count} not synced', other: '{count} not synced' })}
          className="inline-flex items-center gap-1 rounded-lg border border-danger/30 bg-danger-soft px-2 py-1.5 text-xs font-semibold text-danger [@media(pointer:coarse)]:!min-h-11"
        >
          <span className="sm:hidden" aria-hidden="true">! {failed.length}</span>
          <span className="hidden sm:inline">{plural(failed.length, { one: '{count} not synced', other: '{count} not synced' })}</span>
        </button>
      ) : null}

      {reviewOpen && failed.length > 0 ? (
        <div role="dialog" aria-label={t('Changes that could not be synced')} className="fixed inset-x-2 top-14 z-40 rounded-xl border border-line bg-surface p-3 shadow-lift lg:absolute lg:inset-x-auto lg:end-0 lg:top-full lg:mt-2 lg:w-80">
          <p className="mb-2 text-xs text-ink-2">{t('These offline changes couldn’t be saved. Retry them, or discard them.')}</p>
          <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
            {failed.map((m) => (
              <li key={m.id} className="rounded-lg border border-line p-2 text-xs">
                <p dir="auto" className="font-medium text-ink">{describeChange(m)}</p>
                {m.lastError ? <p dir="auto" className="mt-0.5 text-danger">{m.lastError}</p> : null}
                <div className="mt-1.5 flex gap-2">
                  <button onClick={() => void retry(m.id)} className="rounded-md border border-line px-2 py-0.5 font-medium text-brand hover:border-brand">
                    {t('Retry')}
                  </button>
                  <button onClick={() => discard(m.id)} className="rounded-md px-2 py-0.5 font-medium text-ink-2 hover:bg-ground hover:text-danger">
                    {t('Discard')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
