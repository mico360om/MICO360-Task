import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomAiApi, type NoShowSeries } from '../../api/room-ai';
import { ROOMS_KEY } from '../../api/rooms';
import { ApiError } from '../../lib/api-client';
import { TOUCH_TALL } from '../../lib/touch';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { fieldClass } from '../ui/Field';
import { plural, t } from '../../lib/i18n';

export const ROOM_INSIGHTS_KEY = ['room-insights'] as const;
const ACTION = `rounded-lg border border-line px-3 text-sm font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink min-h-10 ${TOUCH_TALL}`;
const words = (err: unknown, fallback: string) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : fallback);

/**
 * Room AI (owner, 16 Dec 2026): Rooms › Insights — last month's room use in a few plain sentences (worked out by the
 * server; "Write with AI" has the AI word them from those numbers only, in the reader's language), and the monthly
 * email switch (administrators). Managers see the rooms in their companies' buildings.
 */
export function RoomInsightsCard() {
  const id = useId();
  const api = roomAiApi(apiClient);
  const qc = useQueryClient();
  const [month, setMonth] = useState('');
  const q = useQuery({
    queryKey: [...ROOM_INSIGHTS_KEY, month],
    queryFn: () => api.insights(month || undefined),
    // While the AI writes, look again every few seconds.
    refetchInterval: (query) => (query.state.data?.writing ? 2500 : false),
  });
  const write = useMutation({
    mutationFn: () => api.writeInsights(q.data?.month),
    onSuccess: (d) => qc.setQueryData([...ROOM_INSIGHTS_KEY, month], d),
  });
  const email = useMutation({
    mutationFn: (on: boolean) => api.setInsightsEmail(on),
    onSuccess: () => qc.invalidateQueries({ queryKey: ROOM_INSIGHTS_KEY }),
  });
  // Only a whole answer is shown (an older server, or an unexpected answer, shows nothing rather than failing).
  const d = q.data && Array.isArray(q.data.sentences) && q.data.numbers ? q.data : undefined;
  const ar = d?.lang === 'ar';

  return (
    <section className="card card-pad space-y-3" aria-labelledby={`${id}-h`} data-room-insights>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id={`${id}-h`} className="font-display text-base font-bold text-ink">
            {t('Room usage')}{d ? ` — ${d.numbers.monthLabel}` : ''}
          </h2>
          <p className="text-xs text-ink-2">{t('How the meeting rooms were used, in a few sentences.')}</p>
        </div>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          {t('Month')}<input
            type="month"
            value={month || d?.month || ''}
            onChange={(e) => setMonth(e.target.value)}
            className={fieldClass(false, 'min-h-9 py-1 text-sm')}
          />
        </label>
      </div>

      {q.isError ? (
        <LoadError what={t('the room insights')} onRetry={() => void q.refetch()} />
      ) : !d ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <>
          <ul dir={ar ? 'rtl' : 'ltr'} lang={ar ? 'ar' : 'en'} className="list-disc space-y-1.5 ps-5 text-sm leading-relaxed text-ink" data-source={d.source}>
            {d.sentences.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
          {d.note ? (
            <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs font-medium text-warning" dir="auto">
              {d.note}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" aria-live="polite" className="text-xs text-ink-3">
              {d.writing ? t('The AI is writing the summary…') : d.source === 'ai' ? t('Written by AI from the numbers below.') : t('Worked out from the bookings.')}
            </p>
            {d.aiAvailable ? (
              <button type="button" className={ACTION} disabled={d.writing || write.isPending} onClick={() => write.mutate()}>
                {d.source === 'ai' ? t('Write again with AI') : t('Write with AI')}
              </button>
            ) : null}
          </div>
          {write.isError ? <p className="text-xs font-medium text-danger">{words(write.error, t('Couldn’t start the AI summary. Please try again.'))}</p> : null}
          <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            {[
              [t('Bookings'), String(d.numbers.bookings)],
              [t('Booked time'), `${d.numbers.bookedPercent}%`],
              [t('Rooms'), String(d.numbers.roomCount)],
              [t('No-shows'), d.numbers.noShows ? `${d.numbers.noShows.percent}%` : '—'],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-ground px-2 py-2">
                <dt className="text-[11px] text-ink-2">{k}</dt>
                <dd className="font-display text-lg font-bold tabular-nums text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          {d.emailOn !== null ? (
            <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">{t('Monthly email')}</p>
                <p id={`${id}-e`} className="text-xs text-ink-2">
                  {t('Early each month, administrators and managers get last month’s summary (each in their own language).')}</p>
              </div>
              <Toggle on={d.emailOn} onChange={() => email.mutate(!d.emailOn)} label={t('Monthly email')} describedBy={`${id}-e`} disabled={email.isPending} />
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

/** Repeating meetings that often leave their room empty, with "Release future dates" (asked first; never automatic). */
export function RoomNoShowsCard() {
  const id = useId();
  const api = roomAiApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [...ROOM_INSIGHTS_KEY, 'no-shows'],
    queryFn: () => api.noShows(),
  });
  const [asking, setAsking] = useState<NoShowSeries | null>(null);
  const release = useMutation({
    mutationFn: (s: NoShowSeries) => api.releaseSeries(s.seriesKey),
    onSuccess: () => {
      setAsking(null);
      void qc.invalidateQueries({ queryKey: ROOM_INSIGHTS_KEY });
      void qc.invalidateQueries({ queryKey: ROOMS_KEY });
    },
  });
  return (
    <section className="card card-pad space-y-3" aria-labelledby={`${id}-h`} data-room-no-shows>
      <div>
        <h2 id={`${id}-h`} className="font-display text-base font-bold text-ink">
          {t('Rooms often left empty')}</h2>
        <p className="text-xs text-ink-2">{t('Repeating meetings where nobody checked in at least half the time (last 60 days).')}</p>
      </div>
      {q.isError ? (
        <LoadError what={t('the list')} onRetry={() => void q.refetch()} />
      ) : !Array.isArray(q.data) ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : !q.data.length ? (
        <p className="rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">{t('None — repeating meetings are using their rooms.')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {q.data.map((s) => (
            <li key={s.seriesKey} className="flex flex-wrap items-center justify-between gap-3 py-2.5" data-series={s.title}>
              <div className="min-w-0">
                <p dir="auto" className="font-semibold text-ink [overflow-wrap:anywhere]">{s.title}</p>
                <p className="text-xs text-ink-2">
                  <bdi>{[s.roomName, s.organizerName].filter(Boolean).join(' · ')}</bdi> ·{' '}
                  {plural(
                    s.samples,
                    { one: 'nobody checked in {noShows} of {count} times ({percent}%)', other: 'nobody checked in {noShows} of {count} times ({percent}%)' },
                    { noShows: s.noShows, percent: s.percent },
                  )}
                </p>
              </div>
              {s.upcoming ? (
                <button type="button" className={ACTION} onClick={() => setAsking(s)}>
                  {t('Release future dates ({count})', { count: s.upcoming })}
                </button>
              ) : (
                <span className="text-xs text-ink-3">{t('No future dates')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {asking ? (
        <ConfirmDialog
          title={t('Release the room for “{title}”?', { title: asking.title })}
          confirmLabel={plural(asking.upcoming, { one: 'Release {count} date', other: 'Release {count} dates' })}
          busy={release.isPending}
          error={release.isError ? words(release.error, t('Couldn’t release the room. Please try again.')) : undefined}
          onConfirm={() => release.mutate(asking)}
          onClose={() => setAsking(null)}
        >
          {plural(asking.upcoming, {
            one: 'The room is freed for the meeting’s {count} future date. The meetings stay; the organiser is told and can pick a room again.',
            other: 'The room is freed for the meeting’s {count} future dates. The meetings stay; the organiser is told and can pick a room again.',
          })}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
