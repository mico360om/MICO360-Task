import { ProjectChatButton } from '../components/project-chat/ProjectChat';
import { AskMicoAi } from '../components/mico-ai/AskMicoAi';
import { DownloadPdfButton } from '../components/ui/DownloadPdfButton';
import { useEffectiveAdmin } from '../lib/manager-view';
import { useOpenTask } from '../lib/useOpenTask';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { projectsApi } from '../api/projects';
import { membersApi } from '../api/members';
import { usersApi } from '../api/users';
import { tasksApi, type ApiTask } from '../api/tasks';
import { columnsApi } from '../api/columns';
import { meetingsApi } from '../api/meetings';
import { aiApi } from '../api/ai';
import { useAuthStore } from '../stores/auth-store';
import { ProjectMembers } from '../components/ProjectMembers';
import { projectCompaniesOf, useTeamCandidates } from '../components/company/team-candidates';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { TaskDrawerContainer } from '../components/TaskDrawerContainer';
import { MeetingFormModal } from '../components/MeetingFormModal';
import { todayKey } from '../lib/due-date';
import { useCompanyTimeZone } from '../lib/company-clock';
import { taskStats } from '../lib/project-dashboard';
import { useProjectRealtime, type ProjectChange } from '../lib/useProjectRealtime';
import { PageProblem, isMissing } from '../components/ui/PageProblem';
import { ProjectAvatar } from '../components/ProjectAvatar';
import { ProjectFormDialog } from '../components/project-form/ProjectFormDialog';
import { SaveProjectTemplateDialog } from '../components/templates/SaveAsTemplate';
import { TemplateGlyph } from '../components/templates/TemplateCard';
import { ownerChoices } from '../components/project-form/owner-options';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { ProjectSteps } from '../components/projects/ProjectSteps';
import { ClientsWithAccess } from '../components/projects/ClientsWithAccess';
import { ProjectReminders } from '../components/project-dashboard/ProjectReminders';
import { useCurrentProject } from '../components/CurrentProject';
import { ProjectCompanies } from '../components/company/ProjectCompanies';
import { ShortcutHint, useShortcut, useShortcutHint } from '../components/shortcuts/ShortcutProvider';
import { OverviewTab } from '../components/project-dashboard/OverviewTab';
import { projectCompletion } from '../lib/project-health';
import { TasksTab, type TaskFilter, type TaskGroup } from '../components/project-dashboard/TasksTab';
import { MeetingsTab } from '../components/project-dashboard/MeetingsTab';
import { BoardTab } from '../components/project-dashboard/BoardTab';
import { usePageName } from '../lib/page-meta';
import { ApiError } from '../lib/api-client';
import { ClientSharePanel } from '../components/client-share/ClientSharePanel';
import { configApi } from '../api/config';
import { ProjectInspectionsTab } from '../components/inspections/ProjectInspectionsTab';
import { ProjectReportsTab, useProjectReports } from '../components/monthly-reports/ProjectReportsTab';
import { reportAction } from '../lib/monthly-reports';
import { ProjectKpisTab } from '../components/kpis/ProjectKpisTab';
import { TOUCH_SQUARE, TOUCH_TALL } from '../lib/touch';
import { isProjectArchived, projectReadOnly } from '../lib/project-archive';
import { OVERDUE_CLASS, STATUS_CLASS, statusColour } from '../lib/colour-classes';
import { archivedTasksKey } from '../lib/task-archive';
import { isTaskDone } from '../lib/due-display';
import { ArchiveIcon } from '../components/task-archive/ArchivedBadge';
import { NeedsInternet, NeedsInternetArea } from '../components/offline/NeedsInternet';
import { useNeedsInternet } from '../lib/offline/online-only';
import { StarButton } from '../components/stars/StarButton';
import { useStarredFilter } from '../components/stars/StarredFilter';
import { msg, t } from '../lib/i18n';
import { loadWithRecovery } from '../lib/update-recovery';

/** The Photos tab, read when it is opened. */
const ProjectPhotosTab = lazy(loadWithRecovery(() => import('../components/project-photos/ProjectPhotosTab')));

type Tab = 'overview' | 'board' | 'tasks' | 'meetings' | 'photos' | 'inspections' | 'kpis' | 'reports' | 'team';
const TABS: Array<{ v: Tab; label: string }> = [
  { v: 'overview', label: msg('Overview') },
  // 1.22.3 (owner): the project's Kanban board, inside its page (?tab=board).
  { v: 'board', label: msg('Board') },
  { v: 'tasks', label: msg('Tasks') },
  { v: 'meetings', label: msg('Meetings') },
  // 27 Dec 2026: the pictures on its tasks and its meetings' notes, by day (?tab=photos).
  { v: 'photos', label: msg('Photos') },
  { v: 'inspections', label: msg('Inspections') },
  // Project KPIs: its KPIs with targets, lights and trends, and its own monthly KPIs (?tab=kpis).
  { v: 'kpis', label: msg('KPIs') },
  // Its monthly reports (?tab=reports), for those who may see one and administrators.
  { v: 'reports', label: msg('Reports') },
  { v: 'team', label: msg('Team') },
];

const PROJECT_STATUS_TONE: Record<string, BadgeTone> = {
  PLANNING: 'info',
  ACTIVE: 'success',
  ON_HOLD: 'warning',
  COMPLETED: 'brand',
  ARCHIVED: 'neutral',
};
const STATUS_WORD: Record<string, string> = { PLANNING: msg('Planning'), ACTIVE: msg('Active'), ON_HOLD: msg('On hold'), COMPLETED: msg('Completed'), ARCHIVED: msg('Archived') };
const statusLabel = (s: string) => (STATUS_WORD[s] ? t(STATUS_WORD[s]!) : s.charAt(0) + s.slice(1).toLowerCase().replace('_', ' '));

/**
 * A project's dashboard: its details, progress, milestones and deadlines (Overview); its tasks by
 * where they stand (Tasks); its meetings with minutes, decisions and action items (Meetings); and
 * its people (Team). Everything is this project's own, and it updates live as tasks and meetings
 * change anywhere.
 */
/** On a small screen the row of tabs scrolls sideways: the chosen tab is brought into sight (the page itself never moves). */
function tabInSight(el: HTMLButtonElement | null) {
  const row = el?.parentElement;
  if (!el || !row) return;
  const a = el.getBoundingClientRect();
  const b = row.getBoundingClientRect();
  if (a.left < b.left || a.right > b.right) row.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
}

export function ProjectDetailPage() {
  const { id = '' } = useParams();
  // New task (the header button too) starts in this project.
  useCurrentProject(id);
  const qc = useQueryClient();
  const settingsAdmin = useEffectiveAdmin();
  const myId = useAuthStore((s) => s.user?.id);
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = TABS.some((t) => t.v === tabParam) ? tabParam! : 'overview';
  // Starred items: the Tasks tab's filter (its Board tab reads the same one from the address).
  const starred = useStarredFilter('task');
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const openTask = useOpenTask();
  const [newMeeting, setNewMeeting] = useState(false);
  const timeZone = useCompanyTimeZone();
  const today = todayKey(timeZone);

  const show = (next: Tab, filter?: TaskFilter) => {
    if (filter) setTaskFilter(filter);
    const p = new URLSearchParams(params);
    if (next === 'overview') p.delete('tab');
    else p.set('tab', next);
    // Board search (10 Nov): the board's search words (?q=) are the board's: they go when you leave it.
    if (next !== 'board') p.delete('q');
    setParams(p, { replace: true });
  };

  const projectQ = useQuery({ queryKey: ['project', id], queryFn: () => projectsApi(apiClient).get(id), enabled: !!id });
  const columnsQ = useQuery({ queryKey: ['columns', id], queryFn: () => columnsApi(apiClient).list(id), enabled: !!id });
  // Speed (Dec 2026): the Overview's figures and lists read slim rows (no description, counts or fields — a third of
  // the bytes); the full rows load only when the Tasks tab is opened (the Board tab reads its own).
  const tasksQ = useQuery({ queryKey: ['project-tasks', id, 'summary'], queryFn: () => tasksApi(apiClient).listSummary(id), enabled: !!id });
  const fullTasksQ = useQuery({ queryKey: ['project-tasks', id], queryFn: () => tasksApi(apiClient).list(id), enabled: !!id && tab === 'tasks' });
  // Task archive: the project's archived tasks — its archived Done ones still count in its figures (owner, 10 Nov).
  const archivedQ = useQuery({ queryKey: [...archivedTasksKey(id), 'summary'], queryFn: () => tasksApi(apiClient).listSummary(id, { archived: true }), enabled: !!id });
  const membersQ = useQuery({ queryKey: ['members', id], queryFn: () => membersApi(apiClient).list(id), enabled: !!id });
  // Under ['meetings'], so any meeting saved anywhere in the app refreshes it too.
  // Speed (Dec 2026): the Overview (and the tab's count) reads the meetings at a glance; the Meetings tab reads them in full.
  const meetingsQ = useQuery({ queryKey: ['meetings', 'project', id, 'glance'], queryFn: () => meetingsApi(apiClient).projectOverview(id, { glance: true }), enabled: !!id });
  const allMeetingsQ = useQuery({ queryKey: ['meetings', 'project', id], queryFn: () => meetingsApi(apiClient).projectOverview(id), enabled: !!id && tab === 'meetings' });
  // The people directory (any signed-in user may read it) — powers owner names and, for admins and this
  // project's managers, the "Add a member" picker (the admin-only /users list would fail for managers).
  const directoryQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });

  // Live: another person's change to this project's tasks or meetings shows up here at once. A
  // burst of events (a whole series changed: one per meeting) makes one refresh, a moment later.
  // The Reports tab is there for whoever may see one of the project's monthly reports, and administrators.
  const reportsQ = useProjectReports(id);
  const showsReports = settingsAdmin || (reportsQ.data?.length ?? 0) > 0 || tab === 'reports';
  const pendingChanges = useRef(new Set<ProjectChange>());
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshChanged = () => {
    const changes = pendingChanges.current;
    pendingChanges.current = new Set();
    refreshTimer.current = null;
    const any = (...kinds: ProjectChange[]) => kinds.some((k) => changes.has(k));
    if (any('tasks', 'all')) {
      void qc.invalidateQueries({ queryKey: ['project-tasks', id] });
      void qc.invalidateQueries({ queryKey: ['columns', id] });
      // Due checks and schedules are tasks too.
      void qc.invalidateQueries({ queryKey: ['project-inspections', id] });
    }
    // 1.23.5: the Overview's health, Next actions and Recent activity follow any change in the project.
    if (any('tasks', 'meetings', 'inspections', 'all')) {
      for (const root of ['project-health', 'project-next-actions', 'project-activity']) void qc.invalidateQueries({ queryKey: [root, id] });
      // Project KPIs: this month's figures are live.
      void qc.invalidateQueries({ queryKey: ['kpis', 'project', id] });
    }
    if (any('meetings', 'all')) void qc.invalidateQueries({ queryKey: ['meetings', 'project', id] });
    if (any('tasks', 'meetings', 'all')) void qc.invalidateQueries({ queryKey: ['project-photos', id] });
    if (any('inspections', 'all')) void qc.invalidateQueries({ queryKey: ['project-inspections', id] });
    if (any('all', 'removed')) {
      void qc.invalidateQueries({ queryKey: ['project', id] });
      void qc.invalidateQueries({ queryKey: ['members', id] });
    }
  };
  const { live } = useProjectRealtime(id || undefined, (change) => {
    pendingChanges.current.add(change);
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(refreshChanged, 250);
  });
  useEffect(() => () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
  }, []);

  const invalidateMembers = () => qc.invalidateQueries({ queryKey: ['members', id] });
  // A team change can change who may run the project (someone stepping down loses its controls at
  // once), so the project and the lists that say so are read again too.
  const afterTeamChange = () => {
    void invalidateMembers();
    void qc.invalidateQueries({ queryKey: ['project', id] });
    void qc.invalidateQueries({ queryKey: ['projects'] });
  };
  // A refused team change says why, in the server's words (the last manager, an inactive person…).
  const [teamProblem, setTeamProblem] = useState<string | null>(null);
  const teamRefused = (e: unknown) =>
    setTeamProblem(
      e instanceof ApiError && e.status === 403
        ? t('Only this project’s owner, its managers or an administrator can change its team.')
        : e instanceof ApiError && e.message && !/^Request failed/.test(e.message)
          ? e.message
          : t('Couldn’t change the team. Please try again.'),
    );
  const teamChange = { onMutate: () => setTeamProblem(null), onError: teamRefused, onSuccess: afterTeamChange };
  const addM = useMutation({ mutationFn: (userId: string) => membersApi(apiClient).add(id, userId), ...teamChange });
  const removeM = useMutation({ mutationFn: (userId: string) => membersApi(apiClient).remove(id, userId), ...teamChange });
  const roleM = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: 'MEMBER' | 'MANAGER' }) => membersApi(apiClient).setRole(id, userId, role),
    ...teamChange,
  });

  const name = (u: { firstName: string; lastName: string; username: string }) =>
    [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

  const project = projectQ.data;
  usePageName(project?.name);
  const members = Array.isArray(membersQ.data) ? membersQ.data : [];
  // Who runs the project — an admin, or its owner, named manager or a manager on its team — changes
  // its details, picture, status and owner, and runs its team. The server says (canManage); an
  // older one that doesn't let MANAGER members run the team only.
  // Manager View (owner, 10 Nov): an administrator with it on changes only the projects they run — the
  // server's canManage says which.
  const canManage = settingsAdmin || (project?.canManage ?? members.some((m) => m.id === myId && m.role === 'MANAGER'));
  const canEditProject = settingsAdmin || project?.canManage === true;
  const [detailsProblem, setDetailsProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // Share with client: whoever runs the project (the server checks too). Archived: read-only, Remove still there.
  const [sharing, setSharing] = useState(false);
  // Save as template: whoever runs the project (the server checks too).
  const [savingTemplate, setSavingTemplate] = useState(false);
  const canShare = canEditProject && !!project;
  const configQ = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false, enabled: canShare });

  const directory = Array.isArray(directoryQ.data) ? directoryQ.data : [];
  // companies: with two or more on the site, new members come from the project's companies (mine only,
  // unless I'm an administrator); null = the directory, as before.
  // companies: …from ANY of the project's companies (owner, 31 Oct) — asked by the project.
  const candidates = useTeamCandidates(canManage ? projectCompaniesOf(project).map((c) => c.id) : null, { projectId: canManage ? id : null });
  const addable = candidates
    ? candidates.map((u) => ({ id: u.id, name: name(u), username: u.username, avatarUrl: directory.find((d) => d.id === u.id)?.avatarUrl ?? null, role: 'MEMBER' as const }))
    : directory.filter((u) => u.active !== false).map((u) => ({ id: u.id, name: name(u), username: u.username, avatarUrl: u.avatarUrl, role: 'MEMBER' as const }));
  const personById = (userId: string) => {
    const u = directory.find((d) => d.id === userId);
    return u ? `${u.firstName} ${u.lastName}`.trim() || u.username : t('Unknown');
  };
  const ownerName = (ownerId: string | null) => (ownerId ? personById(ownerId) : t('No owner'));
  // The named manager runs the project too: shown wherever the owner is.
  const managerName = project?.managerId ? personById(project.managerId) : null;
  // Avatar hotfix: a person's photo, from the team list or the people list (null: initials).
  const photoOfPerson = (userId: string) => members.find((m) => m.id === userId)?.avatarUrl ?? directory.find((d) => d.id === userId)?.avatarUrl ?? null;
  // Everyone active (and the current owner, even after they've left).
  const ownerOptions = ownerChoices(directory, project?.ownerId, { allowNone: true });
  const ownerMut = useMutation({
    mutationFn: (ownerId: string | null) => projectsApi(apiClient).update(id, { ownerId }),
    onMutate: () => setDetailsProblem(null),
    onError: (e) =>
      setDetailsProblem(
        e instanceof ApiError && e.status === 403
          ? t('Only this project’s owner, its managers or an administrator can change its owner.')
          : e instanceof ApiError && e.status === 400 && e.message
            ? e.message
            : t('Couldn’t change the owner. Please try again.'),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', id] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      // Someone who hands over a project they own stays on its team as a manager.
      void invalidateMembers();
    },
  });

  // ---- Tasks ---------------------------------------------------------------
  const columns = useMemo(
    () => (Array.isArray(columnsQ.data) ? [...columnsQ.data].sort((a, b) => a.position - b.position) : []),
    [columnsQ.data],
  );
  const columnById = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  // Each task with its column's stage (the board's columns decide what "done" or "in progress" is).
  const tasks = useMemo<ApiTask[]>(
    () => (Array.isArray(tasksQ.data) ? tasksQ.data : []).map((t) => ({ ...t, columnCategory: columnById.get(t.columnId)?.category ?? t.columnCategory ?? 'TODO' })),
    [tasksQ.data, columnById],
  );
  // The Tasks tab's rows in full (cards, the table and its fields).
  const fullTasks = useMemo<ApiTask[]>(
    () => (Array.isArray(fullTasksQ.data) ? fullTasksQ.data : []).map((t) => ({ ...t, columnCategory: columnById.get(t.columnId)?.category ?? t.columnCategory ?? 'TODO' })),
    [fullTasksQ.data, columnById],
  );
  // Task archive (owner, 10 Nov): an archived Done task still counts as done in the project's figures — the
  // tiles, Work done and completion (by weight too) — so archiving finished work never lowers a %. An archived
  // open task leaves them all. The lists (board, tasks, milestones, deadlines) show neither.
  const figureTasks = useMemo<ApiTask[]>(() => {
    const listed = new Set(tasks.map((t) => t.id));
    const doneArchived = (Array.isArray(archivedQ.data) ? archivedQ.data : [])
      .filter((t) => t.archivedAt && !listed.has(t.id))
      .map((t) => ({ ...t, columnCategory: columnById.get(t.columnId)?.category ?? t.columnCategory ?? 'TODO' }))
      .filter((t) => isTaskDone(t));
    return doneArchived.length ? [...tasks, ...doneArchived] : tasks;
  }, [tasks, archivedQ.data, columnById]);
  const stats = useMemo(() => taskStats(figureTasks, today, timeZone), [figureTasks, today, timeZone]);
  // 1.23.5: completion in the project's own mode (by weight when it counts by weight), both ways.
  const completion = projectCompletion(figureTasks, project);

  // Tasks grouped by their status column (in board order), plus any orphaned tasks.
  // Each list grouped the same way (it reads the columns only).
  const groupsOf = (list: ApiTask[]): TaskGroup[] => {
    const known = new Set(columns.map((c) => c.id));
    // 1.23.8 one colour scheme: a column's colour is its status kind's.
    const base: TaskGroup[] = columns.map((c) => ({ id: c.id, name: c.name, color: statusColour(c.category), tasks: list.filter((t) => t.columnId === c.id) }));
    const orphans = list.filter((t) => !known.has(t.columnId));
    if (orphans.length) base.push({ id: '__orphan', name: t('Uncategorized'), color: 'rgb(var(--c-ink-3))', tasks: orphans });
    return base;
  };
  const groups = useMemo<TaskGroup[]>(() => groupsOf(tasks), [columns, tasks]);
  const fullGroups = useMemo<TaskGroup[]>(() => groupsOf(fullTasks), [columns, fullTasks]);

  const overview = meetingsQ.data && Array.isArray(meetingsQ.data.meetings) ? meetingsQ.data : null;
  const allMeetings = allMeetingsQ.data && Array.isArray(allMeetingsQ.data.meetings) ? allMeetingsQ.data : null;
  // Companies: a project whose companies are all archived counts as archived (read-only) too.
  const archived = !!project && isProjectArchived(project);
  // Archived or completed: no new tasks or meetings, and (1.22.3 review) its Board tab takes no changes.
  const readOnly = project ? projectReadOnly(project) : null;
  const canSchedule = !!project && readOnly === null;
  // N on the Meetings tab adds a meeting; elsewhere (s137) it is the top bar's New task, which starts in
  // this project (useCurrentProject above). E edits the project.
  useShortcut('new', () => setNewMeeting(true), { enabled: canSchedule && tab === 'meetings' });
  const needsInternet = useNeedsInternet();
  useShortcut('edit', () => setEditing(true), { enabled: canEditProject && !!project && !needsInternet });
  const editHint = useShortcutHint('edit');

  // AI: a plain-language status summary from the live task stats + a few open task titles.
  const summarizeProject = () => {
    const openTitles = tasks
      .filter((t) => t.columnCategory !== 'DONE')
      .slice(0, 8)
      .map((t) => t.title);
    return aiApi(apiClient).summary(
      project?.name ?? 'Project',
      { total: stats.total, completed: stats.completed, inProgress: stats.ongoing, overdue: stats.overdue },
      openTitles,
    );
  };

  // No project to show: say which problem it is instead of rendering an empty shell of the page.
  if (projectQ.isError && !project) {
    const missing = isMissing(projectQ.error);
    return (
      <PageProblem
        title={missing ? t('Project not found') : t('Couldn’t load this project')}
        message={missing ? t('It may have been deleted, or the link is wrong.') : t('Check your connection and try again.')}
        backTo="/projects"
        backLabel={t('Back to projects')}
        onRetry={missing ? undefined : () => void projectQ.refetch()}
        retrying={projectQ.isFetching}
      />
    );
  }

  // Task archive: the figures wait for the archived list too (its Done tasks count), so they don't jump.
  const statsReady = !tasksQ.isLoading && !columnsQ.isLoading && !archivedQ.isLoading;
  // Until its first data is in, the page is one placeholder of about its size; then the header, tiles,
  // tabs and overview appear together, filled. Drawn part by part, each arrival (the owner's and
  // manager's names, a long name wrapping, the overview's lists) pushed everything under it down.
  const firstLoad = !project || directoryQ.isLoading || membersQ.isLoading || !statsReady || meetingsQ.isLoading;
  // The Tasks tab counts the tasks it lists (never an archived one; the figures count archived Done ones).
  const tabCount = (t: Tab) => (t === 'tasks' ? tasks.length : t === 'meetings' ? overview?.stats.upcoming ?? 0 : t === 'team' ? members.length : t === 'reports' ? (reportsQ.data ?? []).filter((r) => reportAction(r) !== 'open').length : 0);

  return (
    <div>
      <Breadcrumbs items={[{ label: t('Projects'), to: '/projects' }, { label: project && !firstLoad ? <bdi>{project.name}</bdi> : '…' }]}>
        {/* 1.22: Previous / Next project, in the Projects page's order (else active projects A–Z). */}
        <ProjectSteps projectId={id} />
      </Breadcrumbs>

      {firstLoad || !project ? (
        <ProjectPageSkeleton key="loading" />
      ) : (
      <div key="page">
      {/* Header */}
      {/* The title (with its picture) keeps at least 20rem: when the buttons would squeeze it more (a
          tablet, three labelled buttons), they move to their own row under it — a long name never
          breaks mid-word. */}
      <div className="mt-2 flex flex-wrap items-start gap-3 sm:gap-4">
        <div className="flex min-w-0 flex-1 basis-80 items-start gap-3 sm:gap-4">
        <ProjectAvatar project={project} size="lg" label className="shadow-soft" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 dir="auto" className="min-w-0 break-words font-display text-2xl font-bold text-ink">
              {project.name}
            </h1>
            <Badge tone={PROJECT_STATUS_TONE[archived ? 'ARCHIVED' : project.status] ?? 'neutral'} dot>{statusLabel(archived ? 'ARCHIVED' : project.status)}</Badge>
            {/* Starred items: this person's own star on the project. */}
            <StarButton kind="project" id={project.id} name={project.name} words locked={archived} />
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-ink-2">
              <span className="font-mono">{project.code}</span>
              {project.number ? <><span aria-hidden>·</span><span>{t('Project no.')} <span dir="ltr" className="font-mono">{project.number}</span></span></> : null}
              {project.clientName ? <><span aria-hidden>·</span><span dir="auto">{project.clientName}</span></> : null}
              <span aria-hidden>·</span>
              <span>{t('Owner: {name}', { name: ownerName(project.ownerId) })}</span>
              {managerName ? <><span aria-hidden>·</span><span>{t('Project manager: {name}', { name: managerName })}</span></> : null}
            </p>
          {/* Companies: only on a site with two or more (or a project in two or more). */}
          <ProjectCompanies project={project} />
          {detailsProblem ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{detailsProblem}</p> : null}
        </div>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
        <AskMicoAi about={{ type: 'project', id: project.id, label: project.name }} words="max-sm:sr-only" className="inline-flex flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-wide:!min-h-11" />
        <ProjectChatButton project={project} />
        {/* The whole project as one PDF: details, every task in full, meetings, activity (24 Dec 2026). */}
        <DownloadPdfButton make={() => projectsApi(apiClient).exportPdf(project.id)} fallbackName={`${project.code}-project.pdf`} icon="file" />
        {canShare ? (
          <button
            type="button"
            onClick={() => setSharing(true)}
            title={t('Share this project with a client (read-only)')}
            className={`inline-flex flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand ${TOUCH_SQUARE}`}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
            </svg>
            <span className="max-sm:sr-only">{t('Share with client')}</span>
          </button>
        ) : null}
        {canEditProject && project ? (
          <button
            type="button"
            onClick={() => setSavingTemplate(true)}
            title={t('Save this project’s board and tasks as a template for new projects')}
            className={`inline-flex flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand ${TOUCH_SQUARE}`}
          >
            {TemplateGlyph.save}
            <span className="max-sm:sr-only">{t('Save as template')}</span>
          </button>
        ) : null}
        {canEditProject && project && readOnly === null ? (
          // Excel/CSV import (3 Dec 2026): tasks from a spreadsheet, into this project (whoever runs it).
          <Link
            to={`/import?kind=tasks&project=${encodeURIComponent(project.id)}`}
            title={t('Add tasks to this project from an Excel or CSV file')}
            className={`inline-flex flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand ${TOUCH_SQUARE}`}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
            </svg>
            <span className="max-sm:sr-only">{t('Import tasks')}</span>
          </Link>
        ) : null}
        {canEditProject && project ? (
          // Recycle Bin: this project's deleted tasks (the bin, filtered to it) — for the people who run it.
          <Link
            to={`/recycle-bin?project=${encodeURIComponent(project.id)}`}
            title={t('This project’s deleted tasks (kept 60 days)')}
            className={`inline-flex flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand ${TOUCH_SQUARE}`}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M6 6v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V6M10 11v6M14 11v6" />
            </svg>
            <span className="max-sm:sr-only">{t('Deleted tasks')}</span>
          </Link>
        ) : null}
        {project ? (
          // Task archive: this project's archived tasks — anyone on it may look (read-only); Unarchive for the people who run it.
          <Link
            to={`/projects/${encodeURIComponent(project.id)}/archived`}
            title={t('This project’s archived tasks (hidden from the board and lists, kept read-only)')}
            className={`inline-flex flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand ${TOUCH_SQUARE}`}
          >
            <ArchiveIcon size={16} />
            <span className="max-sm:sr-only">{t('Archived tasks')}</span>
          </Link>
        ) : null}
        {canEditProject && project ? (
          <NeedsInternet>
          <button
            type="button"
            onClick={() => setEditing(true)}
            title={editHint?.title(t('Edit project'))}
            aria-keyshortcuts={editHint?.aria}
            className={`inline-flex flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand ${TOUCH_SQUARE}`}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
            </svg>
            <span className="max-sm:sr-only">{t('Edit project')}</span>
            <ShortcutHint action="edit" />
          </button>
          </NeedsInternet>
        ) : null}
        </div>
      </div>
      {editing && project ? <ProjectFormDialog project={project} onClose={() => setEditing(false)} /> : null}
      {sharing && project ? (
        <ClientSharePanel projectId={id} projectName={project.name} emailEnabled={configQ.data?.emailEnabled ?? true} archived={archived} onClose={() => setSharing(false)} />
      ) : null}
      {savingTemplate && project ? <SaveProjectTemplateDialog projectId={id} projectName={project.name} onClose={() => setSavingTemplate(false)} /> : null}

      {/* Stat tiles — a snapshot of every task by where it stands */}
      <div className={TILE_GRID}>
        {/* "—" until the tasks arrive: a zero would read as "this project has no tasks". */}
        <StatTile label={t('Total tasks')} value={statsReady ? stats.total : '—'} hint={statsReady && stats.pending ? t('{count} not started', { count: stats.pending }) : ''} className={TILE_SPAN[0]} />
        <StatTile label={t('Completed')} value={statsReady ? stats.completed : '—'} tone="done" className={TILE_SPAN[1]} />
        <StatTile label={t('Ongoing')} value={statsReady ? stats.ongoing : '—'} tone="info" className={TILE_SPAN[2]} />
        <StatTile label={t('Overdue')} value={statsReady ? stats.overdue : '—'} tone="overdue" className={TILE_SPAN[3]} />
        <StatTile label={t('Completion')} value={statsReady ? `${completion.pct}%` : '—'} hint={statsReady && completion.mode === 'WEIGHT' ? t('by weight · {pct}% by count', { pct: completion.countPct }) : ''} tone="brand" className={TILE_SPAN[4]} />
      </div>
      {/* The completion tile as a bar (its track drawn in the line colour: on the page ground it was invisible). */}
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div className="h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${completion.pct}%` }} />
      </div>

      {/* Tabs */}
      <div className="mt-5 flex items-end justify-between gap-3 border-b border-line">
        <div role="tablist" aria-label={t('Project dashboard')} className="-mb-px flex min-w-0 gap-1 overflow-x-auto">
          {TABS.filter((one) => one.v !== 'reports' || showsReports).map((one) => (
            <button
              key={one.v}
              ref={tab === one.v ? tabInSight : undefined}
              type="button"
              role="tab"
              aria-selected={tab === one.v}
              onClick={() => show(one.v)}
              className={`flex flex-none items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium ${TOUCH_TALL} ${tab === one.v ? 'border-brand text-brand' : 'border-transparent text-ink-2 hover:text-ink'}`}
            >
              {t(one.label)}
              {tabCount(one.v) ? <span className="rounded-full bg-ground px-1.5 text-xs text-ink-2">{tabCount(one.v)}</span> : null}
            </button>
          ))}
        </div>
        {live ? (
          <span className="mb-2 hidden flex-none items-center gap-1.5 text-xs text-ink-2 sm:inline-flex" title={t('Changes by others appear here as they happen')}>
            <span className="h-2 w-2 animate-pulse rounded-full bg-success" aria-hidden="true" />
            {t('Live')}
          </span>
        ) : null}
      </div>

      <div className="mt-4" role="tabpanel" aria-label={t(TABS.find((one) => one.v === tab)!.label)}>
        {tab === 'overview' ? (
          projectQ.isError ? (
            <p role="alert" className="text-danger">
              {t('Couldn’t load this project.')} <button className="font-semibold underline" onClick={() => projectQ.refetch()}>{t('Retry')}</button>
            </p>
          ) : (
            <OverviewTab
              project={project}
              tasks={tasks}
              figureTasks={figureTasks}
              groups={groups}
              today={today}
              timeZone={timeZone}
              statsReady={statsReady}
              members={members.map((m) => ({ id: m.id, name: name(m), role: m.role, avatarUrl: m.avatarUrl ?? null }))}
              ownerName={ownerName(project.ownerId)}
              namedManager={project.managerId && managerName ? { id: project.managerId, name: managerName, avatarUrl: photoOfPerson(project.managerId) } : null}
              createdByName={project.createdById ? personById(project.createdById) : null}
              ownerControl={
                canEditProject ? (
                  // Offline app (fix round 1): the owner, the team and the project's own details need the server.
                  <NeedsInternetArea>
                  <div className="w-60 max-w-full">
                    <SearchableSelect ariaLabel={t('Project owner')} placeholder={t('No owner')} value={project.ownerId ?? ''} options={ownerOptions} onChange={(v) => ownerMut.mutate(v || null)} />
                  </div>
                  </NeedsInternetArea>
                ) : null
              }
              meetings={overview}
              meetingsLoading={meetingsQ.isLoading}
              onOpenTask={setOpenTaskId}
              onShow={show}
              onNewMeeting={canSchedule ? () => setNewMeeting(true) : undefined}
              onSummarize={summarizeProject}
              completion={completion}
            />
          )
        ) : null}

        {/* The board's own header is the project's (above); the board keeps its day, people and buttons. */}
        {tab === 'board' ? <BoardTab key={id} project={project} readOnly={readOnly} /> : null}

        {tab === 'tasks' ? (
          <TasksTab
            starred={starred}
            groups={fullGroups}
            today={today}
            timeZone={timeZone}
            loading={fullTasksQ.isLoading || columnsQ.isLoading}
            filter={taskFilter}
            onFilter={setTaskFilter}
            // Keyboard shortcuts (Dec 2026): opened as every list's task is (?task=, the app's panel), with the tab's
            // tasks in their order, so J and K step through them as on My Tasks and the board.
            onOpen={(taskId, ids) => openTask(taskId, ids)}
            canAdd={canSchedule}
            // 1.23.0: List | Table — the table changed in place, read-only on an archived or completed project.
            project={project}
            columns={columns}
            readOnly={readOnly}
          />
        ) : null}

        {tab === 'meetings' ? (
          <MeetingsTab
            projectId={id}
            data={allMeetings}
            loading={allMeetingsQ.isLoading}
            failed={allMeetingsQ.isError}
            onRetry={() => void allMeetingsQ.refetch()}
            timeZone={timeZone}
            onNew={canSchedule ? () => setNewMeeting(true) : undefined}
          />
        ) : null}

        {tab === 'photos' ? (
          <Suspense fallback={<div role="status" aria-label={t('Loading the photos')} className="skeleton h-64 rounded-2xl" />}>
            <ProjectPhotosTab key={id} projectId={id} onOpenTask={setOpenTaskId} />
          </Suspense>
        ) : null}

        {tab === 'kpis' ? <ProjectKpisTab projectId={id} onOpenTask={setOpenTaskId} settingsAllowed={canManage} /> : null}

        {tab === 'reports' ? <ProjectReportsTab projectId={id} /> : null}

        {tab === 'inspections' ? <ProjectInspectionsTab projectId={id} tasks={tasks.map((t) => ({ id: t.id, key: t.key, title: t.title }))} onOpenTask={setOpenTaskId} /> : null}

        {tab === 'team' ? (
          <>
          <section className="card card-pad">
            <h2 className="eyebrow mb-3">{t('Team members')}</h2>
            {project ? (
              <p className="mb-3 flex flex-wrap gap-x-2 text-sm text-ink-2">
                <span>{t('Owner: {name}', { name: ownerName(project.ownerId) })}</span>
                {managerName ? <><span aria-hidden>·</span><span>{t('Project manager: {name}', { name: managerName })}</span></> : null}
              </p>
            ) : null}
            {teamProblem ? (
              <p role="alert" className="mb-3 flex items-start justify-between gap-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                <span>{teamProblem}</span>
                <button type="button" onClick={() => setTeamProblem(null)} aria-label={t('Dismiss')} className="shrink-0 rounded px-1 opacity-80 hover:opacity-100">✕</button>
              </p>
            ) : null}
            <NeedsInternetArea when={canManage}>
            <ProjectMembers
              members={members.map((m) => ({ id: m.id, name: name(m), role: m.role, hasAccess: m.hasAccess, avatarUrl: m.avatarUrl ?? null }))}
              addableUsers={canManage ? addable : []}
              canManage={canManage}
              onAdd={(userId) => addM.mutate(userId)}
              onRemove={(userId) => removeM.mutate(userId)}
              onSetRole={(userId, role) => roleM.mutate({ userId, role })}
              // Project KPIs: whoever runs the project opens a member's performance (counting this project's work and their other ones).
              performanceHref={canManage ? (userId) => (userId === myId ? '/performance' : `/performance/${encodeURIComponent(userId)}`) : undefined}
            />
            </NeedsInternetArea>
          </section>
          {/* 1.23: who may open the project in the Client portal (administrators change it on the Clients page). */}
          <ClientsWithAccess projectId={id} />
          {/* Notification & Scheduling: its reminder schedule and escalation steps (whoever runs it, admins). */}
          <ProjectReminders projectId={id} readOnly={readOnly !== null} settingsAllowed={canManage} />
          </>
        ) : null}
      </div>

      {openTaskId ? <TaskDrawerContainer taskId={openTaskId} onClose={() => setOpenTaskId(null)} /> : null}
      {newMeeting ? <MeetingFormModal defaultProjectId={id} onClose={() => setNewMeeting(false)} /> : null}
      </div>
      )}
    </div>
  );
}

/**
 * The five numbers. On a phone: one compact strip, the five side by side in a single card (three rows
 * of tiles took a screenful before the tabs). From a small tablet: tiles, three then two wider ones
 * (no empty slot); all five in a row from a laptop.
 */
const TILE_SPAN = ['sm:col-span-2 lg:col-span-1', 'sm:col-span-2 lg:col-span-1', 'sm:col-span-2 lg:col-span-1', 'sm:col-span-3 lg:col-span-1', 'sm:col-span-3 lg:col-span-1'];
const TILE_GRID = 'mt-4 grid grid-cols-5 sm:grid-cols-6 sm:gap-3 lg:grid-cols-5 max-sm:card max-sm:divide-x max-sm:divide-line max-sm:overflow-hidden rtl:max-sm:divide-x-reverse';

/** The page's shape while its first data loads: header, tiles (no zero counters), tabs and a panel. */
function ProjectPageSkeleton() {
  return (
    <div aria-busy="true">
      <div className="mt-2 flex items-start gap-3 sm:gap-4" aria-hidden="true">
        <span className="skeleton h-11 w-11 flex-none rounded-xl" />
        <div className="min-w-0 flex-1">
          <span className="skeleton block h-7 w-56 max-w-full" />
          <span className="skeleton mt-2 block h-3.5 w-72 max-w-full" />
        </div>
      </div>
      <div className={TILE_GRID}>
        {[msg('Total tasks'), msg('Completed'), msg('Ongoing'), msg('Overdue'), msg('Completion')].map((label, i) => (
          <StatTile key={label} label={t(label)} value="—" hint={i === 0 ? '' : undefined} className={TILE_SPAN[i]} />
        ))}
      </div>
      <div className="mt-3 h-2 rounded-full bg-line" />
      <div className="mt-5 flex gap-1 border-b border-line pb-2" aria-hidden="true">
        {[16, 12, 16, 18, 12].map((w, i) => (
          <span key={i} className="skeleton h-6 rounded-md" style={{ width: `${w * 0.25}rem` }} />
        ))}
      </div>
      {/* About a screen tall, so the page footer stays out of view until the page is drawn. */}
      <div className="skeleton mt-4 h-[60vh] min-h-[16rem] rounded-2xl" role="status" aria-label={t('Loading project')} />
    </div>
  );
}

// 1.23.29: the numbers in the site's colour scheme (lib/colour-classes) — Completed in the Done green, Overdue in
// the overdue red, as everywhere else. Typed by its own keys: a tone it doesn't know is a type error (the tiles
// asked for "done" and "overdue" before, which weren't here, and showed no colour).
const TILE_TONE = {
  default: 'text-ink',
  done: STATUS_CLASS.DONE.text,
  info: 'text-info',
  overdue: OVERDUE_CLASS.text,
  brand: 'text-brand',
} as const;
function StatTile({ label, value, tone = 'default', hint, className = '' }: { label: string; value: string | number; tone?: keyof typeof TILE_TONE; hint?: string; className?: string }) {
  return (
    // A tile; on a phone, a cell of the strip (no card of its own, the number over its label).
    <div title={hint || undefined} className={`card card-pad max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:px-1 max-sm:py-2.5 max-sm:text-center max-sm:shadow-none ${className}`}>
      <p className={`font-display text-2xl font-bold tabular-nums max-sm:text-lg max-sm:leading-tight ${TILE_TONE[tone]}`}>{value}</p>
      <p className="mt-0.5 text-xs font-medium text-ink-2 max-sm:text-[11px] max-sm:leading-tight">{label}</p>
      {/* An empty hint still keeps its line, so the tiles don't grow when the numbers arrive. */}
      {hint !== undefined ? <p className="min-h-[1rem] text-[11px] leading-4 text-ink-2 max-sm:hidden">{hint}</p> : null}
    </div>
  );
}
