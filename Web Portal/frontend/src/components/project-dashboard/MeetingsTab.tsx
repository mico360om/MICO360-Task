import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ACTION_STATUS_LABELS, MEETING_STATUS_LABELS, type MeetingPhase, type ProjectMeeting, type ProjectMeetingsOverview } from '../../api/meetings';
import { Badge } from '../ui/Badge';
import { DateLeaf, MINUTES } from '../meeting/meeting-card-parts';
import { Button } from '../ui/Button';
import { formatMeetingTimes, meetingStatusTone } from '../../lib/meetingFormat';
import { meetingRepeatText } from '../../lib/meeting-repeat';
import { zonedDayKey } from '../../lib/due-date';
import { EmptyNote, RepeatIcon, SectionCard } from './parts';
import { dayWords as dayText } from './words';
import { msg, plural, t } from '../../lib/i18n';
import { fmtDate } from '../../lib/i18n/format';
import { TOUCH_TALL } from '../../lib/touch';
import { OVERDUE_CLASS } from '../../lib/colour-classes';

type Filter = MeetingPhase | 'all';
const FILTERS: Array<{ v: Filter; label: string; none: string; show: string }> = [
  { v: 'upcoming', label: msg('Upcoming'), none: msg('No upcoming meetings.'), show: msg('Show upcoming ({count})') },
  { v: 'ongoing', label: msg('Under way'), none: msg('No under way meetings.'), show: msg('Show under way ({count})') },
  { v: 'completed', label: msg('Held'), none: msg('No held meetings.'), show: msg('Show held ({count})') },
  { v: 'cancelled', label: msg('Cancelled'), none: msg('No cancelled meetings.'), show: msg('Show cancelled ({count})') },
  { v: 'all', label: msg('All'), none: msg('No all meetings.'), show: msg('Show all ({count})') },
];

const ITEMS_SHOWN = 8;
/** Meetings listed before "Show all" (a daily series alone has 26 ahead). */
const MEETINGS_SHOWN = 12;

function MeetingCard({ m, timeZone }: { m: ProjectMeeting; timeZone: string }) {
  const zone = m.timeZone || timeZone;
  const minutes = MINUTES[m.minutes];
  const muted = m.phase === 'cancelled' || m.phase === 'completed';
  const day = fmtDate(m.startAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: zone });
  return (
    <li className="flex gap-3 rounded-xl border border-line bg-surface p-3 transition-colors hover:border-brand/30 sm:p-4" data-meeting={m.id}>
      <DateLeaf iso={m.startAt} timeZone={zone} tone={muted ? 'muted' : 'upcoming'} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link to={`/meetings/${m.id}`} className={`min-w-0 break-words font-semibold hover:text-brand [@media(pointer:coarse)]:inline-flex touch-wide:min-h-11 [@media(pointer:coarse)]:items-center ${m.phase === 'cancelled' ? 'text-ink-3 line-through' : 'text-ink'}`}>
            <bdi>{m.title}</bdi>
          </Link>
          {m.phase === 'ongoing' ? <Badge tone="brand" dot>{t('Under way')}</Badge> : m.status !== 'SCHEDULED' ? <Badge tone={meetingStatusTone(m.status)}>{t(MEETING_STATUS_LABELS[m.status])}</Badge> : null}
          {m.seriesId ? (
            <span className="inline-flex items-center gap-1 text-xs text-ink-3" title={t('A repeating meeting')}><RepeatIcon /> {t('Repeats')}</span>
          ) : null}
        </div>
        <p className="mt-0.5 text-sm text-ink-2">
          <span className="sr-only">{day}, </span>
          {formatMeetingTimes(m.startAt, m.endAt, zone)}
          {m.location ? <> · <bdi>{m.location}</bdi></> : m.onlineLink ? ` · ${t('Online', undefined, 'meeting')}` : ''}
        </p>
        <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-2">
          <li title={m.attendees.join(t(', ', undefined, 'list'))}>
            {m.attendeeCount === 0 ? t('No attendees yet') : plural(m.attendeeCount, { one: '{count} person', other: '{count} people' })}
            {m.attendees.length ? <span className="text-ink-3"> · <bdi>{m.attendees.slice(0, 3).join(t(', ', undefined, 'list'))}</bdi>{m.attendeeCount > 3 ? ` +${m.attendeeCount - 3}` : ''}</span> : null}
          </li>
          {minutes ? <li><Badge tone={minutes.tone}>{t(minutes.label)}</Badge></li> : null}
          {m.decisionCount ? <li>{plural(m.decisionCount, { one: '{count} decision', other: '{count} decisions' })}</li> : null}
          {m.openActionItemCount ? <li className="font-medium text-warning">{plural(m.openActionItemCount, { one: '{count} open action item', other: '{count} open action items' })}</li> : null}
        </ul>
      </div>
    </li>
  );
}

/**
 * The project's meetings by where they stand — upcoming, under way, held, cancelled — with their
 * people, minutes, decisions and open action items; and beside them the project's repeating
 * series, its latest decisions and its action items.
 */
export function MeetingsTab({
  projectId,
  data,
  loading,
  failed,
  onRetry,
  timeZone,
  onNew,
}: {
  projectId: string;
  data: ProjectMeetingsOverview | null;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  timeZone: string;
  /** Schedule a meeting in this project (absent when the project takes no new work). */
  onNew?: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('upcoming');
  const [allItems, setAllItems] = useState(false);
  const [allMeetings, setAllMeetings] = useState(false);
  const meetings = data?.meetings ?? [];
  const counts: Record<Filter, number> = {
    upcoming: data?.stats.upcoming ?? 0,
    ongoing: data?.stats.ongoing ?? 0,
    completed: data?.stats.completed ?? 0,
    cancelled: data?.stats.cancelled ?? 0,
    all: meetings.length,
  };
  const shown = useMemo(() => {
    const list = filter === 'all' ? meetings : meetings.filter((m) => m.phase === filter);
    // Coming meetings soonest first; past ones latest first.
    const latestFirst = filter === 'completed' || filter === 'cancelled';
    return [...list].sort((a, b) => (latestFirst ? -1 : 1) * (Date.parse(a.startAt) - Date.parse(b.startAt)));
  }, [meetings, filter]);

  // Nothing under this filter: the next one that has meetings (held, usually, once nothing is coming up).
  const elsewhere = shown.length === 0 ? FILTERS.find((f) => f.v !== filter && f.v !== 'all' && counts[f.v] > 0) ?? null : null;

  if (failed && !data) {
    return (
      <p role="alert" className="card card-pad text-sm text-danger">
        {t('Couldn’t load the project’s meetings.')} <button type="button" className="font-semibold underline" onClick={onRetry}>{t('Retry')}</button>
      </p>
    );
  }
  if (loading && !data) return <div className="skeleton h-48 rounded-xl" role="status" aria-label={t('Loading meetings')} />;

  const items = data?.actionItems ?? [];
  const openItems = items.filter((x) => x.status !== 'COMPLETED' && x.status !== 'CANCELLED');
  const itemsShown = allItems ? items : openItems.slice(0, ITEMS_SHOWN);

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="min-w-0 space-y-3 lg:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label={t('Show meetings')} className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-ground p-1">
            {FILTERS.map((f) => (
              <button
                key={f.v}
                type="button"
                aria-pressed={filter === f.v}
                onClick={() => {
                  setFilter(f.v);
                  setAllMeetings(false);
                }}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${TOUCH_TALL} touch-wide:!min-w-11 ${filter === f.v ? 'bg-surface text-ink shadow-soft' : 'text-ink-2 hover:text-ink'}`}
              >
                {t(f.label)} <span className="tabular-nums text-ink-3">{counts[f.v]}</span>
              </button>
            ))}
          </div>
          {onNew ? <Button size="sm" onClick={onNew} className={TOUCH_TALL}>{t('+ New meeting')}</Button> : null}
        </div>
        {shown.length === 0 ? (
          // On the page itself (not in a card), so it gets a box of its own.
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink-2">
            <p>
              {meetings.length === 0
                ? t('No meetings in this project yet. Schedule one — it can repeat daily, weekly or monthly.')
                : t(FILTERS.find((f) => f.v === filter)!.none)}
            </p>
            {elsewhere ? (
              <button type="button" onClick={() => setFilter(elsewhere.v)} className={`text-sm font-semibold text-brand hover:underline ${TOUCH_TALL}`}>
                {t(elsewhere.show, { count: counts[elsewhere.v] })}
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <ul aria-label={t('Meetings')} className="flex flex-col gap-2">
              {(allMeetings ? shown : shown.slice(0, MEETINGS_SHOWN)).map((m) => <MeetingCard key={m.id} m={m} timeZone={timeZone} />)}
            </ul>
            {shown.length > MEETINGS_SHOWN ? (
              <button
                type="button"
                onClick={() => setAllMeetings((v) => !v)}
                aria-expanded={allMeetings}
                className="w-full rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-semibold text-brand transition-colors hover:border-brand"
              >
                {allMeetings ? t('Show fewer') : plural(shown.length, { other: 'Show all {count} meetings' })}
              </button>
            ) : null}
          </>
        )}
      </div>

      <div className="min-w-0 space-y-4">
        <SectionCard id="pd-series" title={t('Repeating meetings')}>
          {(data?.series ?? []).length === 0 ? (
            <EmptyNote>{t('No repeating meetings.')}</EmptyNote>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {data!.series.map((s) => (
                <li key={s.id} className="min-w-0">
                  <Link to={`/meetings/${s.nextMeetingId ?? s.id}`} className="flex items-center gap-1.5 font-medium text-ink hover:text-brand">
                    <span className="text-brand"><RepeatIcon /></span>
                    <bdi className="truncate">{s.title}</bdi>
                  </Link>
                  <p className="text-xs text-ink-2">{meetingRepeatText(s.rule, s.firstStartAt ?? s.nextStartAt ?? new Date().toISOString(), timeZone)}</p>
                  <p className="text-xs text-ink-3">
                    {s.nextStartAt ? t('Next: {day}', { day: dayText(zonedDayKey(new Date(s.nextStartAt), timeZone)) }) : t('No upcoming meeting')}
                    {s.upcoming > 1 ? ` · ${t('{count} planned', { count: s.upcoming })}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          id="pd-decisions"
          title={t('Decisions')}
          action={
            <Link to={`/decisions?project=${encodeURIComponent(projectId)}`} className="inline-flex min-h-6 items-center text-xs font-semibold text-brand hover:underline touch-wide:min-h-11">
              {t('See all decisions')}
            </Link>
          }
        >
          {(data?.decisions ?? []).length === 0 ? (
            <EmptyNote>{t('No decisions recorded yet. Notes marked “Decision” in a meeting appear here.')}</EmptyNote>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {data!.decisions.slice(0, ITEMS_SHOWN).map((d) => (
                <li key={d.id} className="border-s-2 border-success/50 ps-2.5">
                  <p dir="auto" className="text-start text-sm text-ink [overflow-wrap:anywhere]">{d.text}</p>
                  <p className="text-xs text-ink-3">
                    <Link to={`/meetings/${d.meetingId}`} className="hover:text-brand"><bdi>{d.meetingTitle ?? t('Meeting')}</bdi></Link> · {dayText(zonedDayKey(new Date(d.at), timeZone))}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          id="pd-actions"
          title={t('Action items')}
          action={items.length > openItems.slice(0, ITEMS_SHOWN).length ? (
            <button type="button" onClick={() => setAllItems((v) => !v)} aria-expanded={allItems} className="text-xs font-semibold text-brand hover:underline">
              {allItems ? t('Open only') : t('Show all {count}', { count: items.length })}
            </button>
          ) : null}
        >
          {items.length === 0 ? (
            <EmptyNote>{t('No action items yet.')}</EmptyNote>
          ) : itemsShown.length === 0 ? (
            <EmptyNote>{t('Every action item is done.')}</EmptyNote>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {itemsShown.map((x) => {
                const done = x.status === 'COMPLETED' || x.status === 'CANCELLED';
                return (
                  <li key={x.id} className="py-2 first:pt-0 last:pb-0">
                    <p dir="auto" className={`text-start text-sm [overflow-wrap:anywhere] ${done ? 'text-ink-3 line-through' : 'text-ink'}`}>{x.description}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2">
                      <span>{x.assignee ? <bdi>{x.assignee.name}</bdi> : t('Unassigned')}</span>
                      {x.dueDate ? (
                        <span className={x.overdue ? `font-semibold ${OVERDUE_CLASS.text}` : ''}>{x.overdue ? t('Overdue · {day}', { day: dayText(x.dueDate.slice(0, 10)) }) : t('Due {day}', { day: dayText(x.dueDate.slice(0, 10)) })}</span>
                      ) : null}
                      {x.status !== 'OPEN' ? <span className="text-ink-3">{t(ACTION_STATUS_LABELS[x.status])}</span> : null}
                      {x.meetingId ? <Link to={`/meetings/${x.meetingId}`} className="text-ink-3 hover:text-brand">· <bdi>{x.meetingTitle ?? t('Meeting')}</bdi></Link> : null}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
