import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomAiApi } from '../../api/room-ai';
import { ROOMS_KEY } from '../../api/rooms';
import { ApiError } from '../../lib/api-client';
import { timeRange } from '../../lib/room-day';
import { TOUCH_TALL } from '../../lib/touch';
import { t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

const BTN = `rounded-lg px-3 text-sm font-semibold min-h-10 ${TOUCH_TALL}`;
const dayLabel = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat(intlLocale(), {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(iso));

/**
 * Room AI (owner, 16 Dec 2026): "Still need the room?" — bookings of mine the reminder asked about (the room is often
 * left empty). Keep it (not asked again) or Release it (others can book it). `focusId`: the one the bell opened.
 */
export function RoomChecks({ focusId }: { focusId?: string | null }) {
  const api = roomAiApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [...ROOMS_KEY, 'checks'],
    queryFn: () => api.checks(),
  });
  const answer = useMutation({
    mutationFn: (a: { id: string; answer: 'keep' | 'release' }) => api.stillNeeded(a.id, a.answer),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ROOMS_KEY }),
  });
  const ref = useRef<HTMLLIElement>(null);
  const has = !!q.data?.some((c) => c.bookingId === focusId);
  useEffect(() => {
    if (has) ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [has]);
  if (!q.data?.length) return null;
  return (
    <section className="card mb-4 border-warning/40 p-3 sm:p-4" aria-label={t('Still need these rooms?')} data-room-checks>
      <h2 className="font-display text-base font-bold text-ink">{t('Still need these rooms?')}</h2>
      <p className="text-xs text-ink-2">{t('Nobody checked in to several recent bookings like these. Keep the room, or release it so others can book it.')}</p>
      <ul className="mt-2 divide-y divide-line">
        {q.data.map((c) => (
          <li
            key={c.bookingId}
            ref={c.bookingId === focusId ? ref : undefined}
            className={`flex flex-wrap items-center justify-between gap-3 py-2.5 ${c.bookingId === focusId ? 'rounded-lg bg-warning-soft/60 px-2' : ''}`}
            data-check={c.bookingId}
          >
            <div className="min-w-0">
              <p dir="auto" className="font-semibold text-ink [overflow-wrap:anywhere]">{c.title}</p>
              <p className="text-xs text-ink-2">
                <bdi>{c.roomLabel}</bdi> · {dayLabel(c.startAt, c.timeZone)} · {timeRange(c.startAt, c.endAt, c.timeZone)}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={answer.isPending}
                className={`${BTN} bg-brand text-white shadow-brand`}
                onClick={() => answer.mutate({ id: c.bookingId, answer: 'keep' })}
              >
                {t('Keep it')}</button>
              <button
                type="button"
                disabled={answer.isPending}
                className={`${BTN} border border-line text-ink-2 hover:bg-ground`}
                onClick={() => answer.mutate({ id: c.bookingId, answer: 'release' })}
              >
                {t('Release it')}</button>
            </div>
          </li>
        ))}
      </ul>
      {answer.isError ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {answer.error instanceof ApiError && answer.error.message ? answer.error.message : t('Couldn’t save your answer. Please try again.')}
        </p>
      ) : null}
    </section>
  );
}
