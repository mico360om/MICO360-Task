import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY } from '../../api/rooms';
import { useDialog } from '../../hooks/useDialog';
import { Button } from '../ui/Button';
import { LoadError } from '../ui/LoadError';
import { ModalPortal } from '../ui/ModalPortal';
import { t } from '../../lib/i18n';

/**
 * 1.34.0 (owner, 6 Dec 2026: "click a row to open it"): a booking's history in a side panel — each step says what
 * happened, who did it, where (Website, Door screen, From the desk, Meeting, By itself) and when, in the building's
 * time. Administrators only (the Reports page).
 */
export default function RoomBookingHistoryPanel({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const dialogRef = useDialog(onClose);
  const titleId = useId();
  const q = useQuery({
    queryKey: [...ROOMS_KEY, 'booking-history', bookingId],
    queryFn: () => roomsApi(apiClient).admin.bookingHistory(bookingId),
  });
  const h = q.data;
  return (
    <ModalPortal>
      <div className="above-keyboard fixed inset-0 z-50 flex justify-end">
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="card relative flex h-full w-full flex-col overflow-hidden max-sm:rounded-none max-sm:border-0 sm:max-w-md sm:rounded-e-none"
        >
          <div className="border-b border-line px-5 py-4">
            <h2 id={titleId} className="font-display text-lg font-semibold text-ink">
              {t('History')}<span className="sr-only">{h ? `: ${h.title}` : ''}</span>
            </h2>
            {h ? (
              <div className="mt-1 text-sm text-ink-2">
                <p dir="auto" className="font-medium text-ink [overflow-wrap:anywhere]">
                  {h.title}
                </p>
                <p>
                  {h.day}, {h.time} · <bdi>{h.room}</bdi>
                </p>
                <p>
                  {h.status} · {t('Organizer: {name}', { name: '\u0000' }).split('\u0000')[0]}
                  <bdi>{h.organizer}</bdi>
                  {t('Organizer: {name}', { name: '\u0000' }).split('\u0000')[1]}
                  {h.company ? ' · ' : ''}
                  {h.company ? <bdi>{h.company}</bdi> : null}
                  {h.project ? ' · ' : ''}
                  {h.project ? <bdi>{h.project}</bdi> : null}
                </p>
              </div>
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {q.isError ? (
              <LoadError what={t('the booking’s history')} onRetry={() => void q.refetch()} />
            ) : !h ? (
              <p className="text-sm text-ink-2">{t('Loading…')}</p>
            ) : (
              <>
                {h.note ? <p className="mb-3 rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">{h.note}</p> : null}
                <ol className="relative flex flex-col gap-4 border-s border-line ps-4" aria-label={t('Steps')}>
                  {h.steps.map((s, i) => (
                    <li key={`${s.at}-${i}`} className="relative">
                      <span className="absolute -start-[1.3rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-brand" aria-hidden="true" />
                      <p dir="auto" className="text-sm font-semibold text-ink">{s.what}</p>
                      {s.details.length ? (
                        <div className="mt-0.5 text-sm text-ink [overflow-wrap:anywhere]">
                          {s.details.map((d) => (
                            <p key={d} dir="auto">
                              {d}
                            </p>
                          ))}
                        </div>
                      ) : null}
                      <p className="mt-0.5 text-xs text-ink-2">
                        <bdi>{s.who ?? t('Not recorded')}</bdi> · {s.where ?? t('Not recorded')} · <time dateTime={s.at}>{s.when}</time>
                      </p>
                    </li>
                  ))}
                </ol>
                <p className="mt-4 text-xs text-ink-3">{t('Times are in the building’s time zone.')}</p>
              </>
            )}
          </div>
          <div className="flex justify-end border-t border-line px-5 py-3">
            <Button variant="secondary" size="sm" onClick={onClose}>
              {t('Close')}</Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
