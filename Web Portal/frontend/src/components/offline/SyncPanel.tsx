import { useId, useState, type ReactNode } from 'react';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { buttonClass } from '../ui/Button';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { TOUCH_SQUARE, TOUCH_TALL } from '../../lib/touch';
import { useDateSettings } from '../../lib/useDatePrefs';
import { requestSync } from '../../lib/offline/sync';
import { useOfflineSyncState } from '../../lib/offline/sync-state';
import type { OutboxItem } from '../../lib/offline/outbox';
import { describeChange, discardChange, flushOfflineQueue, retryChange } from '../../lib/offline-replay';
import { NeedsInternet } from './NeedsInternet';
import { ClashReview } from './ClashReview';
import { closeSyncPanel, useSyncPanel } from './sync-panel-store';
import { SYNC_WORDS, whenText } from './sync-words';
import { useSyncItems } from './useSyncItems';
import { t } from '../../lib/i18n';

const SMALL = (extra = '') => buttonClass('secondary', 'sm', `${TOUCH_TALL} ${extra}`.trim());

/** One group of the panel: a named region (its heading says what the rows are — never colour alone). */
function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const id = useId();
  if (count === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-xs font-semibold uppercase tracking-wide text-ink-2">
        {title}{' '}
        <span aria-hidden="true" className="tabular-nums">
          ({count})
        </span>
      </h3>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}

function Row({ label, note, tone = 'plain', children }: { label: string; note?: string | null; tone?: 'plain' | 'danger'; children?: ReactNode }) {
  return (
    <li className="rounded-lg border border-line p-2.5 text-sm">
      <p dir="auto" className="break-words font-medium text-ink">
        {label}
      </p>
      {note ? (
        <p dir="auto" className={`mt-0.5 break-words text-xs ${tone === 'danger' ? 'text-danger' : 'text-ink-2'}`}>
          {note}
        </p>
      ) : null}
      {children ? <div className="mt-2 flex flex-wrap gap-2">{children}</div> : null}
    </li>
  );
}

/**
 * Offline app (Task 15, design §7): everything on this device that hasn't reached the server, from the top bar's
 * chip or the account menu's "Sync" — Waiting to send, Needs your review (clashes: Keep mine / Keep theirs, a
 * note also Keep both), Couldn't send (Retry / Discard; a refused file named, its kept copy dropped on Discard)
 * and Sent recently (this window's last 20). The older queues (task creates and moves kept by the earlier offline
 * queue, chat messages, inspection answers) are in it too. A dialog (Escape, focus kept inside); full screen on a
 * phone.
 */
export function SyncPanel({ onClose }: { onClose: () => void }) {
  const dialogRef = useDialog(onClose);
  const titleId = useId();
  const { outbox, reading, waiting, review, failed, legacy, refreshLegacy } = useSyncItems();
  const lastSyncAt = useOfflineSyncState((s) => s.lastSyncAt);
  const sent = useOfflineSyncState((s) => s.sent);
  const { timeZone } = useDateSettings();
  const [problem, setProblem] = useState<string | null>(null);

  const act = (fn: () => Promise<unknown> | void) => {
    setProblem(null);
    void Promise.resolve()
      .then(fn)
      .catch((e: unknown) => setProblem(e instanceof Error && e.message ? e.message : t('That didn’t work. Try again.')))
      .finally(refreshLegacy);
  };

  const syncNow = () =>
    act(async () => {
      requestSync();
      await flushOfflineQueue();
    });

  const discard = (it: OutboxItem) => act(() => outbox?.discard(it.id));
  const retry = (it: OutboxItem) =>
    act(async () => {
      await outbox?.retry(it.id);
      requestSync();
    });

  const nothing = !reading && waiting.length + review.length + failed.length + sent.length + legacy.pending.length + legacy.failed.length + legacy.chat + legacy.inspections === 0;

  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} data-sync-panel className={`card relative flex flex-col ${dialogPanel('form')} animate-scale-in`}>
          <header className="flex flex-none items-start justify-between gap-3 border-b border-line p-4">
            <div className="min-w-0">
              <h2 id={titleId} className="font-display text-lg font-semibold text-ink">
                {SYNC_WORDS.title}
              </h2>
              <p className="text-xs text-ink-2">{SYNC_WORDS.lastSynced(whenText(lastSyncAt, timeZone))}</p>
            </div>
            <div className="flex flex-none items-center gap-2">
              <NeedsInternet>
                <button type="button" onClick={syncNow} className={buttonClass('primary', 'sm', TOUCH_TALL)}>
                  {SYNC_WORDS.syncNow}
                </button>
              </NeedsInternet>
              <button type="button" onClick={onClose} aria-label={t('Close')} className={`grid h-9 w-9 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink ${TOUCH_SQUARE}`}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            {problem ? (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {problem}
              </p>
            ) : null}
            {reading ? (
              <p role="status" className="text-sm text-ink-3">
                {SYNC_WORDS.reading}
              </p>
            ) : null}
            {nothing ? <p className="text-sm text-ink-2">{SYNC_WORDS.nothing}</p> : null}

            <Group title={SYNC_WORDS.groups.review} count={review.length}>
              {review.map((it) => (
                <li key={it.id} className="rounded-lg border border-line p-2.5 text-sm">
                  <p dir="auto" className="mb-2 break-words font-medium text-ink">
                    {it.label}
                  </p>
                  <ClashReview
                    item={it}
                    onResolve={async (choice) => {
                      if (!outbox) return;
                      await outbox.resolve(it.id, choice);
                      requestSync();
                    }}
                  />
                </li>
              ))}
            </Group>

            <Group title={SYNC_WORDS.groups.failed} count={failed.length + legacy.failed.length}>
              {failed.map((it) => (
                <Row key={it.id} label={it.label} note={it.lastError} tone="danger">
                  <button type="button" onClick={() => retry(it)} className={SMALL()}>
                    {SYNC_WORDS.retry}
                  </button>
                  <button type="button" onClick={() => discard(it)} className={SMALL('hover:text-danger')}>
                    {SYNC_WORDS.discard}
                  </button>
                </Row>
              ))}
              {legacy.failed.map((m) => (
                <Row key={m.id} label={describeChange(m)} note={m.lastError} tone="danger">
                  <button type="button" onClick={() => act(() => (retryChange(m.id), requestSync(), flushOfflineQueue()))} className={SMALL()}>
                    {SYNC_WORDS.retry}
                  </button>
                  <button type="button" onClick={() => act(() => discardChange(m.id))} className={SMALL('hover:text-danger')}>
                    {SYNC_WORDS.discard}
                  </button>
                </Row>
              ))}
            </Group>

            <Group title={SYNC_WORDS.groups.waiting} count={waiting.length + legacy.pending.length + (legacy.chat ? 1 : 0) + (legacy.inspections ? 1 : 0)}>
              {waiting.map((it) => (
                <Row key={it.id} label={it.label} note={it.state === 'sending' ? SYNC_WORDS.sending : null}>
                  <button type="button" onClick={() => discard(it)} className={SMALL('hover:text-danger')}>
                    {SYNC_WORDS.discard}
                  </button>
                </Row>
              ))}
              {legacy.pending.map((m) => (
                <Row key={m.id} label={describeChange(m)}>
                  <button type="button" onClick={() => act(() => discardChange(m.id))} className={SMALL('hover:text-danger')}>
                    {SYNC_WORDS.discard}
                  </button>
                </Row>
              ))}
              {legacy.chat ? <Row label={`${legacy.chat} chat message${legacy.chat === 1 ? '' : 's'}`} note="Sent from Chat when the connection is back." /> : null}
              {legacy.inspections ? <Row label={`${legacy.inspections} inspection change${legacy.inspections === 1 ? '' : 's'}`} note="Sent from the inspection when the connection is back." /> : null}
            </Group>

            <Group title={SYNC_WORDS.groups.sent} count={sent.length}>
              {sent.map((e) => (
                <Row key={`${e.id}-${e.at}`} label={e.label} note={whenText(e.at, timeZone)} />
              ))}
            </Group>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

/** Rendered once in the app shell: the panel while it is open. */
export function SyncPanelHost() {
  const open = useSyncPanel((s) => s.open);
  return open ? <SyncPanel onClose={closeSyncPanel} /> : null;
}
