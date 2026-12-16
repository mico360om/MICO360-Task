import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiMeetingsApi, type ScheduleOption, type ScheduleResult } from '../../api/ai-meetings';
import { ApiError } from '../../lib/api-client';
import { formatMeetingRange } from '../../lib/meetingFormat';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import type { SchedulePick } from './lazy';
import { plural, t } from '../../lib/i18n';

/**
 * Smart scheduling (16 Dec 2026): "Find a time next week for Omar, Sara and Layla with a room that has a screen" →
 * the best 3 times everyone is free inside the meeting hours, each with a free room that fits (when rooms are on).
 * The request is read into a fixed form (by the AI when it's on, else by rules); the server does all the matching.
 * One click fills the form's time, room and people — nothing is saved until the meeting is.
 */
export function ScheduleFinder({
  peopleIds,
  minutes,
  projectId,
  companyId,
  excludeMeetingId,
  roomsOn,
  onPick,
}: {
  peopleIds: string[];
  minutes: number;
  projectId?: string | null;
  companyId?: string | null;
  excludeMeetingId?: string;
  roomsOn: boolean;
  onPick: (pick: SchedulePick) => void;
}) {
  const timeZone = useCompanyTimeZone();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const find = useMutation({
    mutationFn: () =>
      aiMeetingsApi(apiClient).scheduleSuggest({
        text: text.trim(),
        peopleIds,
        minutes: Math.min(720, Math.max(5, Math.round(minutes))),
        ...(projectId ? { projectId } : companyId ? { companyId } : {}),
        ...(excludeMeetingId ? { excludeMeetingId } : {}),
      }),
    onSuccess: () => setPicked(null),
  });
  const r: ScheduleResult | undefined = find.data && Array.isArray(find.data.options) ? find.data : undefined;
  const pick = (o: ScheduleOption) => {
    setPicked(o.startAt);
    onPick({ startAt: o.startAt, endAt: o.endAt, roomId: o.room?.id ?? null, people: r?.people ?? [] });
  };

  return (
    <section aria-label={t('Find a time')} className="flex flex-col gap-2 rounded-2xl border border-line bg-ground/50 p-3.5" data-testid="schedule-finder">
      <label htmlFor="schedule-finder-text" className="text-sm font-semibold text-ink">{t('Find a time')}</label>
      {/* Not a <form>: this sits inside the meeting form (a form in a form would save the meeting). */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="schedule-finder-text"
          dir="auto"
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            e.stopPropagation();
            if (text.trim() && !find.isPending) find.mutate();
          }}
          placeholder={roomsOn ? t('e.g. Next week with Omar and Sara, a room with a screen') : t('e.g. Next week with Omar and Sara, mornings')}
          className="min-h-10 touch-wide:!min-h-11 w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-sm text-ink placeholder:text-ink-3 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
        />
        <button type="button" onClick={() => text.trim() && find.mutate()} disabled={!text.trim() || find.isPending} className="min-h-10 touch-wide:!min-h-11 shrink-0 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-brand hover:border-brand/40 disabled:opacity-50">
          {find.isPending ? t('Finding…') : t('Find 3 times')}
        </button>
      </div>
      <p className="text-xs text-ink-3">{t('People already in the meeting are included. The times respect everyone’s calendar and the meeting hours.')}</p>
      {find.isError ? <p role="alert" className="text-sm text-danger">{find.error instanceof ApiError ? find.error.message : t('Couldn’t find times. Please try again.')}</p> : null}
      {r ? (
        <div role="status" className="flex flex-col gap-2">
          <p className="text-xs text-ink-2">
            {r.people.length ? (() => {
              const [a, b] = t('For {names}', { names: '\u0000' }).split('\u0000');
              return <>{a}<bdi>{r.people.map((p) => p.name).join(', ')}</bdi>{b} · </>;
            })() : null}
            {plural(r.minutes, { one: '{count} min', other: '{count} min' })}{r.parsedBy === 'ai' ? ` · ${t('read by AI')}` : ''}
          </p>
          {r.unmatched.length ? (() => {
            const [a, b] = t('Not found: {names} — add them in People.', { names: '\u0000' }).split('\u0000');
            return <p className="text-xs text-warning">{a}<bdi>{r.unmatched.join(', ')}</bdi>{b}</p>;
          })() : null}
          {r.options.length ? (
            <ul className="flex flex-col gap-1.5" aria-label={t('Suggested times')}>
              {r.options.map((o) => (
                <li key={`${o.startAt}-${o.room?.id ?? ''}`}>
                  <button
                    type="button"
                    onClick={() => pick(o)}
                    aria-pressed={picked === o.startAt}
                    className={`flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-start text-sm ${picked === o.startAt ? 'border-brand bg-brand/10' : 'border-brand/40 bg-surface hover:bg-brand/10'}`}
                  >
                    <span className="font-medium text-ink">{formatMeetingRange(o.startAt, o.endAt, timeZone)}</span>
                    {o.room ? (
                      <span className="text-xs text-ink-2">
                        <bdi>{o.room.label}</bdi>
                        {o.room.capacity ? ` · ${plural(o.room.capacity, { one: '{count} seats', other: '{count} seats' })}` : ''}
                        {o.room.needsApproval ? ` · ${t('needs approval')}` : ''}
                      </span>
                    ) : r.roomWanted ? (
                      <span className="text-xs text-ink-3">{t('No room')}</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {r.note ? <p className="text-sm text-ink-2">{r.note}</p> : null}
          {picked ? <p className="text-xs font-medium text-success">{t('Filled in. Check the details and save the meeting.')}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

export default ScheduleFinder;
