import { AskMicoAi } from '../mico-ai/AskMicoAi';
import type { ReactNode } from 'react';
import { MEETING_STATUS_LABELS, type Meeting } from '../../api/meetings';
import { Badge } from '../ui/Badge';
import { Breadcrumbs } from '../ui/Breadcrumbs';
import { Button } from '../ui/Button';
import { ActionMenu, type ActionMenuItem } from './ActionMenu';
import { Icon } from './kit';
import { ProjectAvatar, type ProjectLook } from '../ProjectAvatar';
import { formatMeetingDay, formatMeetingTimes, meetingStatusTone, safeMeetingHref } from '../../lib/meetingFormat';
import type { PrimaryAction } from '../../lib/meeting-flow';
import { meetingRepeatText } from '../../lib/meeting-repeat';
import { RoomCover, RoomDetailsButton } from '../rooms/RoomDetailsDialog';
import { NeedsInternet } from '../offline/NeedsInternet';
import { msg, t } from '../../lib/i18n';
import { zoneName } from '../../lib/time-zone-name';

const PRIMARY_LABEL: Record<PrimaryAction, string> = {
  schedule: msg('Schedule & invite'),
  invite: msg('Send invitations'),
  start: msg('Start meeting'),
  end: msg('End meeting'),
  'email-minutes': msg('Email minutes…'),
  'export-minutes': msg('Export minutes (PDF)'),
  duplicate: msg('Duplicate'),
};

function Fact({ icon, children, title }: { icon: ReactNode; children: ReactNode; title?: string }) {
  return (
    <li className="flex min-w-0 items-center gap-1.5" title={title}>
      <span className="shrink-0 text-ink-3">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </li>
  );
}

/**
 * The meeting at a glance: title and status, then when, where and who — and one main button for
 * the next step, with everything else in a menu.
 */
export function MeetingHeader({
  meeting,
  project,
  organizerName,
  coOrganizerNames = [],
  timeZone,
  live,
  primary,
  primaryBusy,
  onPrimary,
  menu,
  note,
  series,
}: {
  meeting: Meeting;
  project: ProjectLook | null;
  organizerName: string | null;
  /** 1.26: the co-organizers, named after the organizer. */
  coOrganizerNames?: string[];
  timeZone: string;
  live: boolean;
  primary: PrimaryAction | null;
  primaryBusy?: boolean;
  onPrimary: () => void;
  menu: ActionMenuItem[];
  /** A line under the title (why this person sees the meeting as they do). */
  note?: ReactNode;
  /** 1.23: the meeting's series line ("Series: … · 3 of 5 · ‹ Previous · Next ›"), under the title. */
  series?: ReactNode;
}) {
  const zone = meeting.timeZone || timeZone;
  const joinHref = safeMeetingHref(meeting.onlineLink);
  const cancelled = meeting.status === 'CANCELLED';
  return (
    <header className="mb-4">
      {/* Where the meeting sits, with its status on the same line. */}
      <Breadcrumbs items={[{ label: t('Meetings'), to: '/meetings' }, { label: <bdi>{meeting.title}</bdi> }]}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={meetingStatusTone(meeting.status)}>{t(MEETING_STATUS_LABELS[meeting.status])}</Badge>
          {live ? <Badge tone="brand" dot>{t('Live — updates automatically')}</Badge> : null}
          {meeting.invitesSentAt ? (
            <span className="inline-flex items-center gap-1 text-xs text-ink-3">{Icon.mail} {t('Invitations sent {day}', { day: formatMeetingDay(meeting.invitesSentAt, timeZone) })}</span>
          ) : meeting.status !== 'CANCELLED' && meeting.status !== 'COMPLETED' ? (
            <span className="text-xs text-ink-3">{t('Invitations not sent yet')}</span>
          ) : null}
        </div>
      </Breadcrumbs>
      {/* Beside the title from lg up; on a phone or tablet under it, so a long title keeps the full width. */}
      <div className="mt-1.5 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          {/* Inline title (bdi): an Arabic title stays on the same side as everything else. */}
          <h1 className={`break-words font-display text-xl font-bold leading-tight text-ink sm:text-2xl ${cancelled ? 'line-through decoration-2' : ''}`}>
            <bdi>{meeting.title}</bdi>
          </h1>
          {note ? <p className="mt-1 text-sm text-ink-2">{note}</p> : null}
          {series}
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-ink-2">
            <Fact icon={project ? <ProjectAvatar project={project} size="xs" /> : Icon.folder}>{project ? <bdi>{project.name}</bdi> : meeting.projectId ? t('Project') : t('Standalone meeting')}</Fact>
            <Fact icon={Icon.calendar}>{formatMeetingDay(meeting.startAt, zone)}</Fact>
            <Fact icon={Icon.clock} title={t('Company time ({zone})', { zone: zoneName(zone) })}>{formatMeetingTimes(meeting.startAt, meeting.endAt, zone)}</Fact>
            <Fact icon={Icon.globe}><bdi>{zoneName(zone)}</bdi></Fact>
            {meeting.series ? (
              <Fact icon={Icon.repeat} title={t('A repeating meeting')}>
                {meetingRepeatText(meeting.series.rule, meeting.recurrenceStart ?? meeting.startAt, meeting.series.timeZone)}
              </Fact>
            ) : null}
            {meeting.room ? (
              // 1.29 room details: the room's cover, and its photos, plan and layout one click away.
              <li className="flex min-w-0 items-center gap-1.5">
                <RoomCover url={meeting.room.coverUrl} className="h-6 w-8" />
                <span className="min-w-0 truncate">
                  <bdi>{meeting.location || meeting.room.label}</bdi>
                </span>
                {meeting.room.canViewDetails === false ? null : (
                  <RoomDetailsButton room={meeting.room} className="tap flex-none font-medium text-brand hover:underline">
                    {t('Room details')}
                  </RoomDetailsButton>
                )}
              </li>
            ) : meeting.location ? (
              <Fact icon={Icon.pin}><bdi>{meeting.location}</bdi></Fact>
            ) : null}
            {joinHref ? (
              <li className="flex items-center gap-1.5">
                <span className="text-ink-3">{Icon.video}</span>
                <a href={joinHref} target="_blank" rel="noopener noreferrer" className="tap font-medium text-brand hover:underline">{meeting.onlineMeetingProvider === 'TEAMS' ? t('Join on Teams') : t('Join online')}</a>
              </li>
            ) : null}
            <Fact icon={Icon.user}>
              {coOrganizerNames.length ? t('Organizers:') : t('Organizer:')} {organizerName ? <bdi>{organizerName}</bdi> : '—'}
              {coOrganizerNames.map((n) => (
                <span key={n}>{t(', ')}<bdi>{n}</bdi></span>
              ))}
            </Fact>
          </ul>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {primary ? (
            // Offline app (Task 15): every meeting action here needs the server.
            <NeedsInternet>
            <Button size="md" variant={primary === 'duplicate' || primary === 'export-minutes' ? 'secondary' : 'primary'} loading={primaryBusy} onClick={onPrimary}>
              {t(PRIMARY_LABEL[primary])}
            </Button>
            </NeedsInternet>
          ) : null}
          <AskMicoAi about={{ type: 'meeting', id: meeting.id, label: meeting.title }} words="max-sm:sr-only" className="inline-flex min-h-10 flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-wide:!min-h-11 max-sm:min-w-10" />
          {/* Below lg the buttons sit at the left under the title: the menu opens rightwards, on screen. */}
          <ActionMenu
            label={t('More meeting actions')}
            items={menu}
            align="start-below-lg"
            buttonClassName="grid h-10 w-10 place-items-center rounded-xl border border-line bg-surface text-ink-2 transition-colors hover:border-brand/30 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          />
        </div>
      </div>
    </header>
  );
}
