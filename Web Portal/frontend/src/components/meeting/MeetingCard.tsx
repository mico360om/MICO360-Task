import { Link } from 'react-router-dom';
import { MEETING_STATUS_LABELS, seriesIdOf, type Meeting } from '../../api/meetings';
import { Badge } from '../ui/Badge';
import { ProjectAvatar, type ProjectLook } from '../ProjectAvatar';
import { ActionMenu, type ActionMenuItem } from './ActionMenu';
import { DateLeaf, MINUTES, People } from './meeting-card-parts';
import { Icon } from './kit';
import { formatMeetingDay, formatMeetingTimes, meetingStatusTone } from '../../lib/meetingFormat';
import { isUnderWay } from '../../lib/meeting-list';
import { todayKey, zonedDayKey } from '../../lib/due-date';
import { seriesHref } from '../../lib/meeting-series';
import { SeriesIcon } from './series/SeriesLine';
import { plural, t } from '../../lib/i18n';

/** Where it happens: the place, else "Online". */
export function meetingPlace(m: Pick<Meeting, 'location' | 'onlineLink'>) {
  return m.location ? <bdi>{m.location}</bdi> : m.onlineLink ? t('Online', undefined, 'meeting') : null;
}

/** The meeting's project with its picture, or "Standalone". */
export function MeetingProject({ project: p }: { project: ProjectLook | null }) {
  return (
    <span className={`inline-flex min-w-0 items-center ${p ? 'gap-1.5 text-ink-2' : 'gap-1 text-ink-3'}`}>
      {p ? <ProjectAvatar project={p} size="xs" /> : <span aria-hidden="true" className="h-1.5 w-1.5 flex-none rounded-full bg-line" />}
      <span className="truncate">{p ? <bdi>{p.name}</bdi> : t('Standalone')}</span>
    </span>
  );
}

/**
 * A meeting in the list: its day, title, time and place, project and organizer; underneath, who's
 * coming and how far it got — minutes, decisions, open action items. The whole card opens the
 * meeting; "⋯" holds the rest.
 */
export function MeetingCard({
  meeting: m,
  timeZone,
  now,
  project,
  organizer,
  actions,
  statusShown = true,
}: {
  meeting: Meeting;
  timeZone: string;
  now: Date;
  project: ProjectLook | null;
  organizer: string | null;
  actions: ActionMenuItem[];
  /** False where the group already says it (a draft among Drafts). */
  statusShown?: boolean;
}) {
  const cancelled = m.status === 'CANCELLED';
  const day = zonedDayKey(new Date(m.startAt), timeZone);
  const today = todayKey(timeZone, now);
  const live = isUnderWay(m, now);
  const tone = cancelled || m.status === 'COMPLETED' || day < today ? 'muted' : day === today ? 'today' : 'upcoming';
  const place = meetingPlace(m);
  const minutes = m.minutes ? MINUTES[m.minutes] : null;
  const open = m.openActionItemCount ?? 0;
  const decisions = m.decisionCount ?? 0;
  return (
    // Two rows of the list's grid, shared with the cards beside it (subgrid): every card in a row has
    // the same details height and the same footer height, so the people and the status chips sit at
    // the same height on each card however much a title wraps or the chips do.
    <article
      data-meeting-card
      className={`relative row-span-2 grid grid-rows-subgrid gap-y-0 rounded-xl border bg-surface shadow-soft transition-[border-color,box-shadow] hover:border-brand/35 hover:shadow-lift focus-within:z-20 ${live ? 'border-brand/50' : 'border-line'} ${cancelled ? 'bg-ground/40' : ''}`}
    >
      <div className="flex min-w-0 gap-3 p-3 pb-2.5 lg:gap-3.5 lg:p-4 lg:pb-3">
        <DateLeaf iso={m.startAt} timeZone={timeZone} tone={tone} className="self-start" />
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-snug lg:text-base">
            {/* The title is inline (bdi), so an Arabic title stays beside its details instead of
                jumping to the far side. Its link covers the card. */}
            <Link
              to={`/meetings/${m.id}`}
              title={m.title}
              className={`line-clamp-2 outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-xl after:content-[''] hover:text-brand focus-visible:after:ring-2 focus-visible:after:ring-brand/50 ${cancelled ? 'text-ink-3 line-through' : 'text-ink'}`}
            >
              <bdi>{m.title}</bdi>
            </Link>
          </h3>
          {/* The place moves under the time when both don't fit, instead of being cut to "BE …". */}
          <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-ink-2">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="sr-only">{formatMeetingDay(m.startAt, timeZone)}, </span>
              <span className="flex-none text-ink-3">{Icon.clock}</span>
              <span className="tabular-nums">{formatMeetingTimes(m.startAt, m.endAt, timeZone)}</span>
            </span>
            {place ? (
              <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                <span className="flex-none text-ink-3">{m.location ? Icon.pin : Icon.video}</span>
                <span className="truncate">{place}</span>
              </span>
            ) : null}
          </p>
          {/* The organizer moves under the project when both don't fit, instead of shrinking to a letter. */}
          <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <MeetingProject project={project} />
            {organizer ? (
              <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-ink-2" title={t('Organizer')}>
                <span className="flex-none text-ink-3">{Icon.user}</span>
                <span className="sr-only">{t('Organizer:')} </span>
                <span className="truncate"><bdi>{organizer}</bdi></span>
              </span>
            ) : null}
          </p>
        </div>
        <ActionMenu label={t('More actions for {title}', { title: m.title })} items={actions} className="relative z-10 -me-1.5 -mt-1 flex-none self-start" />
      </div>
      {/* The footer: who's coming, then how far it got. On a narrow card the chips take the line under
          the people; on a wide one (a container query on the card's width, the same for every card
          of a row) they sit on the right, wrapping downwards — never under the people. */}
      <div data-card-footer className="min-w-0 border-t border-line px-3 py-2.5 [container-type:inline-size] lg:px-4">
        <div className="flex flex-col items-start gap-y-1.5 [@container(min-width:27rem)]:flex-row [@container(min-width:27rem)]:gap-x-3">
          <People names={m.attendees} faces={m.attendeeFaces} count={m.attendeeCount} className="flex-none" />
          {/* py-0.5: a line of chips is as tall as the faces, so beside them it sits level. */}
          <div data-card-chips className="flex min-w-0 flex-wrap items-center gap-1.5 py-0.5 text-xs empty:hidden [@container(min-width:27rem)]:ms-auto [@container(min-width:27rem)]:justify-end">
            {live ? <Badge tone="brand" dot>{t('Under way')}</Badge> : m.status !== 'SCHEDULED' && statusShown ? <Badge tone={meetingStatusTone(m.status)}>{t(MEETING_STATUS_LABELS[m.status])}</Badge> : null}
            {minutes ? <Badge tone={minutes.tone}>{t(minutes.label)}</Badge> : null}
            {decisions ? <span className="whitespace-nowrap text-ink-2">{plural(decisions, { one: '{count} decision', other: '{count} decisions' })}</span> : null}
            {open ? <Badge tone="warning">{plural(open, { one: '{count} open', other: '{count} open' })}</Badge> : null}
            {/* 1.23: its series — the name opens the Series page (above the card's own link). */}
            {m.seriesId && m.seriesName ? (
              <Link
                to={seriesHref(m.seriesId)}
                title={t('Series: {name}', { name: m.seriesName })}
                className="relative z-10 inline-flex min-h-6 max-w-[14rem] items-center gap-1 rounded-md bg-ground px-1.5 text-ink-2 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-wide:!min-h-11"
              >
                <span className="flex-none text-ink-3"><SeriesIcon /></span>
                <span className="sr-only">{t('Series:')} </span>
                <bdi className="truncate">{m.seriesName}</bdi>
              </Link>
            ) : null}
            {seriesIdOf(m) ? (
              <span className="text-ink-3" title={t('A repeating meeting')}>
                {Icon.repeat}
                <span className="sr-only">{t('Repeats')}</span>
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
