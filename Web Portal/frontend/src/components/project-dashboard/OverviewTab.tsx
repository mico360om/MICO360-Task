import { lazy, Suspense, type ReactNode } from 'react';
import { useWorkingTime } from '../../lib/useWorkingTime';
import { Link } from 'react-router-dom';
import type { ApiProject } from '../../api/projects';
import { DepartmentChips } from '../departments/DepartmentChips';
import type { ApiTask } from '../../api/tasks';
import type { ProjectMeetingsOverview } from '../../api/meetings';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { AiSummaryCard } from '../AiSummaryCard';
import { ApprovalChip } from '../approvals/ApprovalChip';
import { deadlines, milestones, projectTimeline, taskStats, workload, type MilestoneState } from '../../lib/project-dashboard';
import { formatMeetingDay, formatMeetingTimes } from '../../lib/meetingFormat';
import { TOUCH_TALL } from '../../lib/touch';
import { EmptyNote, FlagIcon, LinkButton, ProgressBar, RepeatIcon, SectionCard } from './parts';
import { dayWords as dayText, priorityWords, projectStatusWords, relativeDayWords as relativeDays } from './words';
import { plural, t } from '../../lib/i18n';
import type { TaskFilter, TaskGroup } from './TasksTab';
import { TaskKey } from '../TaskKey';
import { ProjectEventsCard } from './ProjectEventsCard';
import type { ProjectCompletion } from '../../api/projects';
import { HealthCard, NextActionsCard, OwnersCard, RecentActivityCard, RisksCard } from './HealthCards';
import { ByCategoryCard } from './ByCategoryCard';
import { OVERDUE_CLASS, STATUS_CLASS, dueTone } from '../../lib/colour-classes';

// AI for projects (Dec 2026): its own chunk, loaded with the Overview.
const ProjectAiCards = lazy(() => import('../ai-projects/ProjectAiCards'));

const PROJECT_STATUS_TONE: Record<string, BadgeTone> = { PLANNING: 'info', ACTIVE: 'success', ON_HOLD: 'warning', COMPLETED: 'brand', ARCHIVED: 'neutral' };


// 1.23.8 one colour scheme: done green, overdue red; waiting for approval keeps the approvals' amber.
const MILESTONE_LOOK: Record<MilestoneState, string> = {
  done: STATUS_CLASS.DONE.text,
  waiting: 'text-warning',
  overdue: OVERDUE_CLASS.text,
  upcoming: 'text-brand',
  undated: 'text-ink-3',
};

function milestoneNote(state: MilestoneState, daysLeft: number | null, late: { days: number | null; working: boolean } = { days: daysLeft === null ? null : -daysLeft, working: false }): string {
  if (state === 'done') return t('Reached');
  // Finished, waiting for approval: never late while it waits (owner, 30 Oct).
  if (state === 'waiting') return t('Waiting for approval');
  if (state === 'undated') return t('No date set');
  if (daysLeft === null) return '';
  // Notification & Scheduling: in working days (weekends and holidays don't count), like Management.
  if (state === 'overdue') {
    const n = late.days ?? -daysLeft;
    if (n <= 0) return t('Late');
    return late.working ? plural(n, { one: 'Late by {count} working day', other: 'Late by {count} working days' }) : plural(n, { one: 'Late by {count} day', other: 'Late by {count} days' });
  }
  return daysLeft === 0 ? t('Due today') : t('Due {when}', { when: relativeDays(daysLeft) });
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 border-b border-line py-2 sm:block sm:border-0 sm:py-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-ink-3">{label}</dt>
      <dd className="min-w-0 truncate text-sm font-medium text-ink sm:mt-0.5">{children}</dd>
    </div>
  );
}

export interface OverviewProps {
  project: ApiProject;
  tasks: ApiTask[];
  /** Task archive: the tasks the figures count — the listed ones and the archived Done ones (Work done). Default: `tasks`. */
  figureTasks?: ApiTask[];
  groups: TaskGroup[];
  today: string;
  timeZone: string;
  statsReady: boolean;
  /** Avatar hotfix: each with their photo (null: initials). */
  members: Array<{ id: string; name: string; role: 'MEMBER' | 'MANAGER'; avatarUrl?: string | null }>;
  ownerName: string;
  /** The person named as its manager, if any (they run it too). */
  namedManager?: { id: string; name: string; avatarUrl?: string | null } | null;
  /** Who created the project. */
  createdByName?: string | null;
  /** The owner picker (admins), shown instead of the owner's name. */
  ownerControl: ReactNode | null;
  meetings: ProjectMeetingsOverview | null;
  meetingsLoading: boolean;
  onOpenTask: (taskId: string) => void;
  onShow: (tab: 'tasks' | 'meetings' | 'team', filter?: TaskFilter) => void;
  onNewMeeting?: () => void;
  onSummarize: () => Promise<string>;
  /** 1.23.5: the project's completion in its own mode, both ways (from its tasks, live). */
  completion?: ProjectCompletion;
}

/**
 * The project at a glance: its details and timeline, milestones, deadlines coming up, who runs it
 * and who has what, the next meeting, and the tasks by status (1.24: and by category).
 */
export function OverviewTab(p: OverviewProps) {
  const { project, tasks, today, timeZone } = p;
  // Task archive: Work done counts an archived Done task too (the Completion tile's figure); the lists below
  // (by status, by priority) are the tasks the page lists.
  const stats = taskStats(p.figureTasks ?? tasks, today, timeZone);
  const listed = p.figureTasks ? taskStats(tasks, today, timeZone) : stats;
  const timeline = projectTimeline(project.startDate, project.targetDate, today, timeZone);
  // Notification & Scheduling: the project's company's working days and holidays (for "Late by N working days").
  const workingTime = useWorkingTime({ projectId: project.id });
  const marks = milestones(tasks, today, timeZone, workingTime.calendar);
  const soon = deadlines(tasks, today, 14, timeZone);
  const people = workload(tasks, today, timeZone);
  // Who runs it besides the owner: the named manager first, then the managers on its team.
  const managers = [...(p.namedManager ? [p.namedManager] : []), ...p.members.filter((m) => m.role === 'MANAGER' && m.id !== p.namedManager?.id)];
  const next = p.meetings?.stats.nextMeetingId ? p.meetings.meetings.find((m) => m.id === p.meetings!.stats.nextMeetingId) ?? null : null;
  const live = p.meetings?.meetings.find((m) => m.phase === 'ongoing') ?? null;
  const focus = live ?? next;
  // Nothing planned: the latest meeting held, so "No meeting planned" isn't all it says.
  const lastHeld = focus ? null : [...(p.meetings?.meetings ?? [])].filter((m) => m.phase === 'completed').sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt))[0] ?? null;

  return (
    <div data-overview-grid className="grid gap-4 lg:grid-cols-3 2xl:grid-cols-4">
      <div className="min-w-0 space-y-4 lg:col-span-2 2xl:col-span-3">
        <SectionCard id="pd-about" title={t('Project details')}>
          <p dir="auto" className="text-start text-sm text-ink-2">{project.description || t('No description yet.')}</p>
          <dl className="mt-4 grid gap-x-6 sm:grid-cols-3 sm:gap-y-4">
            <Detail label={t('Status')}><Badge tone={PROJECT_STATUS_TONE[project.status] ?? 'neutral'} dot>{projectStatusWords(project.status)}</Badge></Detail>
            <Detail label={t('Priority')}>{priorityWords(project.priority)}</Detail>
            <Detail label={t('Client')}>{project.clientName ? <bdi>{project.clientName}</bdi> : '—'}</Detail>
            <Detail label={t('Start date')}>{dayText(project.startDate)}</Detail>
            <Detail label={t('Target date')}>{dayText(project.targetDate)}</Detail>
            <Detail label={t('Project number')}>{project.number ? <span dir="ltr" className="font-mono">{project.number}</span> : '—'}</Detail>
            {/* Department Management: the project's departments (each opens its page). */}
            <Detail label={t('Departments')}>{project.departments?.length ? <DepartmentChips departments={project.departments} companyIds={project.companies?.map((c) => c.id)} /> : '—'}</Detail>
            {p.createdByName ? <Detail label={t('Created by')}><bdi>{p.createdByName}</bdi></Detail> : null}
          </dl>
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <span className="text-xs font-semibold uppercase tracking-wide text-ink-2">{t('Owner')}</span>
            {p.ownerControl ?? <bdi className="text-sm font-medium text-ink">{p.ownerName}</bdi>}
            <span className="text-xs text-ink-3">{t('New tasks default-assign to the owner.')}</span>
          </div>

          <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4 border-t border-line pt-4">
            <div>
              <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                <span className="whitespace-nowrap font-semibold text-ink">{t('Work done')}</span>
                {/* The project's one completion figure (the Completion tile, the client page, Management): in its own
                    mode — by weight (1.23.5) with the count beside it, else tasks finished. */}
                <span className="tabular-nums text-ink-2">
                  {p.statsReady
                    ? p.completion?.mode === 'WEIGHT'
                      ? plural(stats.total, { one: '{completed} of {count} task · {weight}% by weight · {pct}% by count', other: '{completed} of {count} tasks · {weight}% by weight · {pct}% by count' }, { completed: stats.completed, weight: p.completion.weightPct, pct: p.completion.countPct })
                      : plural(stats.total, { one: '{completed} of {count} task · {pct}% done', other: '{completed} of {count} tasks · {pct}% done' }, { completed: stats.completed, pct: stats.pct })
                    : '…'}
                </span>
              </div>
              <ProgressBar value={p.statsReady ? (p.completion?.pct ?? stats.pct) : 0} label={t('Work done')} tone="done" />
            </div>
            <div>
              <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                <span className="whitespace-nowrap font-semibold text-ink">{t('Time')}</span>
                <span className={`tabular-nums ${dueTone({ late: timeline?.state === 'late' })}`}>
                  {!timeline
                    ? t('Set a start and target date')
                    : timeline.state === 'not-started'
                      ? t('Starts {day}', { day: dayText(timeline.start) })
                      : timeline.state === 'late'
                        ? plural(-timeline.daysLeft, { one: '{count} days past the target date', other: '{count} days past the target date' })
                        : plural(timeline.daysLeft, { one: '{count} day left · ends {day}', other: '{count} days left · ends {day}' }, { day: dayText(timeline.end) })}
                </span>
              </div>
              <ProgressBar value={timeline?.elapsedPct ?? 0} label={t('Time gone')} tone={timeline?.state === 'late' ? 'overdue' : 'brand'} />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Link to={`/board?project=${encodeURIComponent(project.id)}`} className={`inline-flex items-center rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-brand hover:border-brand ${TOUCH_TALL}`}>{t('Open board')}</Link>
            <button type="button" onClick={() => p.onShow('tasks')} className={`rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-ground ${TOUCH_TALL}`}>{t('View all tasks')}</button>
            <button type="button" onClick={() => p.onShow('meetings')} className={`rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-ground ${TOUCH_TALL}`}>{t('Meetings')}</button>
          </div>
        </SectionCard>

        {/* 1.23.5: health with every reason, and the automatic risks with who is accountable. */}
        <div data-health-row className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
          <HealthCard projectId={project.id} completion={p.statsReady ? (p.completion ?? null) : null} />
          <RisksCard projectId={project.id} onOpenTask={p.onOpenTask} />
        </div>
        <NextActionsCard projectId={project.id} onOpenTask={p.onOpenTask} />

        {/* Each card is as tall as its own list: an empty one doesn't stretch beside a long one. */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] items-start gap-4">
          <SectionCard id="pd-milestones" title={t('Milestones')} action={marks.length ? <LinkButton onClick={() => p.onShow('tasks', 'milestones')}>{t('All {count}', { count: marks.length })}</LinkButton> : null}>
            {!p.statsReady ? (
              <div className="skeleton h-16 rounded-lg" />
            ) : marks.length === 0 ? (
              <EmptyNote>{t('No milestones yet. Tick “Milestone” on a task to list it here.')}</EmptyNote>
            ) : (
              <ol className="flex flex-col gap-2.5">
                {marks.slice(0, 6).map((m) => (
                  <li key={m.task.id} className="flex items-start gap-2.5">
                    <span className={`mt-0.5 ${MILESTONE_LOOK[m.state]}`}><FlagIcon /></span>
                    <span className="min-w-0 flex-1">
                      {/* The number before the title; the title truncates, the number never does. */}
                      <span className="flex min-w-0 items-center gap-1.5">
                        <TaskKey value={m.task.key} />
                        <button type="button" onClick={() => p.onOpenTask(m.task.id)} className={`block min-w-0 truncate text-start text-sm font-medium hover:text-brand ${m.state === 'done' ? 'text-ink-2 line-through' : 'text-ink'}`}>
                          <bdi>{m.task.title}</bdi>
                        </button>
                      </span>
                      <span className={`text-xs ${dueTone({ late: m.state === 'overdue' })}`}>
                        {m.due ? `${dayText(m.due)} · ` : ''}{milestoneNote(m.state, m.daysLeft, { days: m.lateDays, working: m.workingDays })}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>

          <SectionCard id="pd-deadlines" title={t('Upcoming deadlines')} action={soon.length ? <LinkButton onClick={() => p.onShow('tasks', 'overdue')}>{t('Overdue tasks')}</LinkButton> : null}>
            {!p.statsReady ? (
              <div className="skeleton h-16 rounded-lg" />
            ) : soon.length === 0 ? (
              <EmptyNote>{t('Nothing due in the next two weeks.')}</EmptyNote>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {soon.slice(0, 6).map((d) => (
                  <li key={d.task.id}>
                    <button type="button" onClick={() => p.onOpenTask(d.task.id)} title={d.task.title} className={`group block w-full min-w-0 text-start ${TOUCH_TALL}`}>
                      <span dir="auto" className="block truncate text-sm font-medium text-ink group-hover:text-brand">{d.task.title}</span>
                      <span className="flex flex-wrap items-baseline gap-x-2 text-xs">
                        <TaskKey value={d.task.key} />
                        {d.waiting && d.daysLeft < 0 ? (
                          // Past its day but waiting for approval: its badge, never "Late" (owner, 30 Oct).
                          <ApprovalChip />
                        ) : (
                          <span className={`tabular-nums ${d.daysLeft < 0 ? 'font-semibold text-danger' : d.daysLeft <= 2 ? 'font-semibold text-warning' : 'text-ink-2'}`}>
                            {d.daysLeft < 0 ? t('Late · {day}', { day: dayText(d.due) }) : relativeDays(d.daysLeft)}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>

        {/* AI for projects: the Team update (and, for whoever runs the project, early warnings, workload suggestions and
            Plan with AI) — the older summary card until the server says what this person may use. */}
        <Suspense fallback={<AiSummaryCard onSummarize={p.onSummarize} title={t('AI status summary')} />}>
          <ProjectAiCards projectId={project.id} projectName={project.name} onOpenTask={p.onOpenTask} fallback={<AiSummaryCard onSummarize={p.onSummarize} title={t('AI status summary')} />} />
        </Suspense>
      </div>

      <div className="min-w-0 space-y-4">
        <OwnersCard projectId={project.id} onOpenTask={p.onOpenTask} />
        {/* Calendar integration (18 Dec 2026): the project's important events coming up. */}
        <ProjectEventsCard projectId={project.id} timeZone={timeZone} />
        <SectionCard id="pd-team" title={t('Team')} action={<LinkButton onClick={() => p.onShow('team')}>{t('Manage team')}</LinkButton>}>
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">{t('Project manager')}</p>
          {managers.length ? (
            <ul className="mt-1.5 flex flex-col gap-1.5">
              {managers.map((m) => (
                <li key={m.id} className="flex items-center gap-2 text-sm font-medium text-ink"><Avatar name={m.name} src={m.avatarUrl} size="sm" decorative /><bdi>{m.name}</bdi></li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-ink-2">{t('No manager named — owner ·')} <bdi>{p.ownerName}</bdi></p>
          )}
          <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink-3">{t('Members · {count}', { count: p.members.length })}</p>
          {p.members.length ? (
            <div className="mt-1.5 flex flex-wrap gap-1" title={p.members.map((m) => m.name).join(t(', ', undefined, 'list'))}>
              {p.members.slice(0, 10).map((m) => <Avatar key={m.id} name={m.name} src={m.avatarUrl} size="sm" />)}
              {p.members.length > 10 ? <span className="grid h-6 w-6 place-items-center rounded-full border border-line bg-ground text-[10px] font-semibold text-ink-2">+{p.members.length - 10}</span> : null}
            </div>
          ) : (
            <p className="mt-1 text-sm text-ink-2">{t('Nobody yet.')}</p>
          )}
          {people.length ? (
            <>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink-3">{t('Who has what')}</p>
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {people.slice(0, 5).map((w) => (
                  <li key={w.id} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate text-ink"><bdi>{w.name}</bdi></span>
                    <span className="tabular-nums text-ink-2">{t('{count} open', { count: w.open }, 'tasks')}</span>
                    {w.overdue ? <span className={`tabular-nums font-semibold ${OVERDUE_CLASS.text}`}>{t('{count} late', { count: w.overdue })}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </SectionCard>

        <SectionCard id="pd-next" title={live ? t('Meeting under way') : t('Next meeting')} action={<LinkButton onClick={() => p.onShow('meetings')}>{t('All meetings')}</LinkButton>}>
          {p.meetingsLoading && !p.meetings ? (
            <div className="skeleton h-20 rounded-lg" />
          ) : focus ? (
            <div>
              <Link to={`/meetings/${focus.id}`} className="block font-semibold text-ink hover:text-brand [@media(pointer:coarse)]:flex touch-wide:min-h-11 [@media(pointer:coarse)]:items-center"><bdi>{focus.title}</bdi></Link>
              <p className="mt-0.5 text-sm text-ink-2">
                {formatMeetingDay(focus.startAt, focus.timeZone || timeZone)} · {formatMeetingTimes(focus.startAt, focus.endAt, focus.timeZone || timeZone)}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-ink-2">
                <span>{plural(focus.attendeeCount, { one: '{count} person', other: '{count} people' })}</span>
                {focus.seriesId ? <span className="inline-flex items-center gap-1 text-ink-3"><RepeatIcon /> {t('Repeats')}</span> : null}
                {focus.location ? <span>· <bdi>{focus.location}</bdi></span> : null}
              </p>
            </div>
          ) : (
            <EmptyNote>
              {t('No meeting planned.')}
              {lastHeld ? (
                <>
                  {' '}{t('The last one was')}{' '}
                  <Link to={`/meetings/${lastHeld.id}`} className="font-medium text-ink underline decoration-ink-3 underline-offset-2 hover:text-brand"><bdi>{lastHeld.title}</bdi></Link>
                  {t(', {day}.', { day: formatMeetingDay(lastHeld.startAt, lastHeld.timeZone || timeZone) })}
                </>
              ) : null}
            </EmptyNote>
          )}
          {p.meetings ? (
            <p className="mt-3 border-t border-line pt-3 text-xs text-ink-2">
              {plural(p.meetings.stats.openActionItems, { one: '{upcoming} upcoming · {held} held · {count} open action item', other: '{upcoming} upcoming · {held} held · {count} open action items' }, { upcoming: p.meetings.stats.upcoming, held: p.meetings.stats.completed })}
              {p.meetings.stats.overdueActionItems ? <span className="font-semibold text-danger"> {t('({count} late)', { count: p.meetings.stats.overdueActionItems })}</span> : null}
            </p>
          ) : null}
          {p.onNewMeeting ? <Button size="sm" variant="secondary" className={`mt-3 w-full ${TOUCH_TALL}`} onClick={p.onNewMeeting}>{t('+ New meeting')}</Button> : null}
        </SectionCard>

        <RecentActivityCard projectId={project.id} onOpenTask={p.onOpenTask} />

        <SectionCard id="pd-status" title={t('Tasks by status')}>
          {!p.statsReady ? (
            <div className="skeleton h-24 rounded-lg" />
          ) : listed.total === 0 ? (
            <EmptyNote>{t('No tasks in this project yet.')}</EmptyNote>
          ) : (
            <>
              <div className="flex flex-col gap-2.5">
                {p.groups.map((g) => {
                  const pct = listed.total ? Math.round((g.tasks.length / listed.total) * 100) : 0;
                  return (
                    <div key={g.id} className="flex items-center gap-3">
                      <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: g.color }} aria-hidden />
                      <span dir="auto" className="w-24 flex-none truncate text-start text-sm text-ink" title={g.name}>{g.name}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-ground">
                        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: g.color }} />
                      </div>
                      <span className="w-6 flex-none text-end text-sm font-semibold tabular-nums text-ink-2">{g.tasks.length}</span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 border-t border-line pt-3 text-xs text-ink-2">
                {t('Open by priority: {list}', {
                  list: [
                    ...(listed.byPriority.SUPER_URGENT ? [t('{count} super urgent', { count: listed.byPriority.SUPER_URGENT })] : []),
                    t('{count} urgent', { count: listed.byPriority.URGENT }),
                    t('{count} high', { count: listed.byPriority.HIGH }),
                    t('{count} normal', { count: listed.byPriority.NORMAL }),
                    t('{count} low', { count: listed.byPriority.LOW }),
                  ].join(' · '),
                })}
              </p>
            </>
          )}
        </SectionCard>

        {/* 1.24: open tasks per category (hidden when the project has none). */}
        <ByCategoryCard projectId={project.id} tasks={tasks} ready={p.statsReady} />
      </div>
    </div>
  );
}
