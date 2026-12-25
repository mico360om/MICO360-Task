import { useEffectiveAdmin } from '../lib/manager-view';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { PROJECTS_OVERVIEW_KEY, projectsApi, type ApiProject, type ProjectOverview, type ProjectStatus } from '../api/projects';
import { apiClient } from '../api/client';
import { ProjectCard } from '../components/projects/ProjectCard';
import { DepartmentFilter, useDepartmentFilter } from '../components/departments/DepartmentFilter';
import { EMPTY_DEPARTMENT_FILTER, isFiltering, projectMatches } from '../lib/department-filter';
import { ProjectFormDialog } from '../components/project-form/ProjectFormDialog';
import { PageTitle } from '../components/ui/PageHeader';
import { DownloadPdfButton } from '../components/ui/DownloadPdfButton';
import { pagePdfApi } from '../api/page-pdfs';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { LoadError } from '../components/ui/LoadError';
import { NeedsInternetCard } from '../components/offline/NeedsInternet';
import { NO_COPY_MESSAGE } from '../lib/offline/lock';
import { useNeedsInternet } from '../lib/offline/online-only';
import { useOfflineSyncState } from '../lib/offline/sync-state';
import { useShortcut } from '../components/shortcuts/ShortcutProvider';
import { useAuthStore } from '../stores/auth-store';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { useNow } from '../lib/useNow';
import { todayKey } from '../lib/due-date';
import {
  DEFAULT_LIST_STATE,
  PROJECT_SORTS,
  STATUS_TABS,
  countLine,
  filterProjects,
  headerSummary,
  inTab,
  ownerOptions,
  sortProjects,
  tabCounts,
  type ProjectSort,
  type StatusTab,
} from '../lib/project-list';
import { useProjectListState } from '../lib/useProjectListState';
import { useNewFromAddress } from '../lib/useNewFromAddress';
import { revealInRow, useScrollRow } from '../lib/scroll-row';
import { mayShowOwnProjectsOnly } from '../lib/roles';
import { useMyProjectsOnly, useMyProjectsOnlyLoading, useSetMyProjectsOnly } from '../lib/useMyProjectsOnly';
import { MY_PROJECTS_WORDS } from '../components/settings/MyProjectsSettings';
import { MyProjectsLine } from '../components/projects/MyProjectsLine';
import { StarredEmpty, StarredFilterButton, useStarredState } from '../components/stars/StarredFilter';
import { msg, t } from '../lib/i18n';

// AI for projects (Dec 2026): "Plan with AI" — a new project from a sentence, in its own chunk.
import { PlanButtonPlace } from '../components/ai-projects/plan-button-place';
const PlanProjectButton = lazy(() => import('../components/ai-projects/PlanProjectButton'));

/** The list as the server scopes it — and, for an administrator's untick for this visit, every project. */
const OVERVIEW_KEY = PROJECTS_OVERVIEW_KEY;

const FOLDER_ICON = (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path d="M12 11v5M9.5 13.5h5" />
  </svg>
);
const PANEL_ID = 'projects-panel';
const tabId = (t: StatusTab) => `projects-tab-${t}`;

/** What an empty tab says when nothing is filtered. */
const EMPTY_TAB: Record<StatusTab, string> = {
  all: msg('No open projects'),
  active: msg('No active projects'),
  planning: msg('No projects in planning'),
  'on-hold': msg('No projects on hold'),
  completed: msg('No completed projects'),
  archived: msg('No archived projects'),
};

/** Owner and Sort: side by side at half width on a phone, their own width on a larger screen. */
const SELECT_BOX =
  'flex h-10 min-w-0 flex-[1_1_9rem] touch-wide:h-11 items-center gap-1.5 rounded-xl border border-line bg-surface ps-3 text-sm transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 sm:flex-none';
const SELECT = 'h-full min-w-0 cursor-pointer rounded-xl bg-transparent pe-2 text-sm font-medium text-ink outline-none';

/**
 * Projects: find a project fast, see how each is doing, and manage them. Status tabs with counts,
 * one search box, owner and sort (all kept in the address, so Back and shared links work), and a
 * compact card per project with its figures — the whole list from one request. Anyone may create a
 * project; a card offers its status menu, Edit and Archive to those who may change it (an admin,
 * or its owner, named manager or a manager on its team — the server says which).
 */
export function ProjectsPage() {
  const qc = useQueryClient();
  const admin = useAuthStore((s) => s.isAdmin());
  const ownOnlyChoice = useAuthStore((s) => mayShowOwnProjectsOnly(s.user?.roles));
  const settingsAdmin = useEffectiveAdmin();
  const timeZone = useCompanyTimeZone();
  const now = useNow();
  const today = todayKey(timeZone, now);
  const [state, update] = useProjectListState();
  // The project form: null = closed, 'new' = create, a project = edit it (loaded in full first).
  const [form, setForm] = useState<'new' | ApiProject | null>(null);
  const [archiving, setArchiving] = useState<ProjectOverview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Set when a card is about to leave the current tab, so focus can land on the list instead of nowhere.
  const refocusList = useRef(false);
  useShortcut('new', () => setForm('new'));
  // /projects?new=1 (e.g. "New project" where there is no project yet) opens the form on arrival.
  useNewFromAddress(() => setForm('new'));

  // 1.22.1 (owner, 4 Nov): an administrator's (24 Dec 2026: or a Manager's) "Only my projects" IS their "Show my projects only"
  // (Settings): ticking or unticking it saves it on the server — every device, session and page — and
  // the server then lists only their own projects. Everyone else only sees theirs anyway.
  const myOnly = useMyProjectsOnly();
  const myOnlyLoading = useMyProjectsOnlyLoading();
  const saveMyOnly = useSetMyProjectsOnly();
  const mineTicked = saveMyOnly.isPending ? saveMyOnly.variables === true : myOnly;
  // Companies: a project whose companies are all archived comes as ARCHIVED (the server says so).
  const query = useQuery({ queryKey: OVERVIEW_KEY, queryFn: () => projectsApi(apiClient).overview() });
  // Offline with no list on this device (the request waits for the connection): never "No projects".
  const offlineApp = useNeedsInternet();
  const synced = useOfflineSyncState((s) => s.lastSyncAt !== null);
  const notOnDevice = query.data === undefined && (offlineApp || query.isPaused);
  const all = useMemo(() => (Array.isArray(query.data) ? query.data : []), [query.data]);
  const owners = useMemo(() => ownerOptions(all), [all]);
  // An owner (from a shared link) who owns none of the projects this person can see is ignored.
  const unknownOwner = query.isSuccess && state.owner !== '' && !owners.some((o) => o.id === state.owner);
  const owner = unknownOwner ? '' : state.owner;
  const { q, client } = state;
  // Department Management: the Department filter (remembered on this device), on top of the others.
  const dept = useDepartmentFilter('projects');
  // Starred items: only the projects this person starred, on top of every other filter (the tabs' counts too).
  const starred = useStarredState('project', state.starred, (on) => update({ starred: on }));
  const matching = useMemo(
    () => filterProjects(all, { ...DEFAULT_LIST_STATE, q, owner, client }).filter((p) => projectMatches(dept.value, (p.departments ?? []).map((d) => d.id))),
    [all, q, owner, client, dept.value],
  );
  const filtered = starred.on ? matching.filter((p) => starred.passes(p.id)) : matching;
  const counts = tabCounts(filtered);
  const visible = sortProjects(filtered.filter((p) => inTab(p, state.status)), state.sort, today, timeZone);
  // The order as shown, handed on to the project opened (its Previous / Next project, 1.22).
  const order = visible.map((p) => p.id);
  const filtersOn = Boolean(q.trim() || owner || client || isFiltering(dept.value) || starred.on);

  // …and taken out of the address, in place.
  useEffect(() => {
    if (unknownOwner) update({ owner: '' }, { replace: true });
  }, [unknownOwner]);

  useEffect(() => {
    if (!refocusList.current) return;
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) {
      refocusList.current = false;
      panelRef.current?.focus();
    }
  });

  const invalidate = (id: string) => {
    void qc.invalidateQueries({ queryKey: ['projects'] });
    void qc.invalidateQueries({ queryKey: ['project', id] });
  };
  /** Show a new status at once; the card may leave this tab. */
  const setStatusLocally = (id: string, status: ProjectStatus) => {
    if (!inTab({ status }, state.status)) refocusList.current = true;
    qc.setQueryData<ProjectOverview[]>(OVERVIEW_KEY, (list) => list?.map((p) => (p.id === id ? { ...p, status } : p)));
  };

  const statusMut = useMutation({
    mutationFn: ({ project, status }: { project: ProjectOverview; status: ProjectStatus }) => projectsApi(apiClient).update(project.id, { status }),
    onMutate: async ({ project, status }) => {
      setProblem(null);
      await qc.cancelQueries({ queryKey: OVERVIEW_KEY });
      const before = qc.getQueryData<ProjectOverview[]>(OVERVIEW_KEY);
      setStatusLocally(project.id, status);
      return { before };
    },
    onError: (_err, { project }, ctx) => {
      if (ctx?.before) qc.setQueryData(OVERVIEW_KEY, ctx.before);
      setProblem(t('Couldn’t change the status of {name}. Try again.', { name: project.name }));
    },
    onSettled: (_d, _e, { project }) => invalidate(project.id),
  });

  // Archiving is the first-class archive action (audited), always asked first.
  const archiveMut = useMutation({
    mutationFn: (project: ProjectOverview) => projectsApi(apiClient).archive(project.id),
    onSuccess: (_d, project) => {
      setStatusLocally(project.id, 'ARCHIVED');
      setArchiving(null);
      invalidate(project.id);
    },
  });

  /** The list carries only what the cards show, so Edit loads the whole project first. */
  async function openEdit(project: ProjectOverview) {
    setProblem(null);
    try {
      setForm(await qc.fetchQuery({ queryKey: ['project', project.id], queryFn: () => projectsApi(apiClient).get(project.id), staleTime: 0 }));
    } catch {
      setProblem(t('Couldn’t open {name} for editing. Try again.', { name: project.name }));
    }
  }

  const changeStatus = (project: ProjectOverview, status: ProjectStatus) => {
    if (status === 'ARCHIVED') {
      archiveMut.reset();
      setArchiving(project);
    } else statusMut.mutate({ project, status });
  };

  // On a phone the tabs are one row that scrolls sideways: the chosen one is kept in view — again
  // once the list has loaded, as the counts it brings widen the tabs.
  const tabRow = useScrollRow<HTMLDivElement>();
  const countsShown = query.isSuccess;
  useEffect(() => {
    const chosen = document.getElementById(tabId(state.status));
    if (tabRow.el && chosen) revealInRow(tabRow.el, chosen);
  }, [state.status, tabRow.el, countsShown]);

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const at = STATUS_TABS.findIndex((t) => t.value === state.status);
    // Right to left (Arabic): the arrow keys follow the row as it is drawn.
    const step = document.documentElement.dir === 'rtl' ? -1 : 1;
    const to = { ArrowRight: at + step, ArrowLeft: at - step, Home: 0, End: STATUS_TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = STATUS_TABS[(to + STATUS_TABS.length) % STATUS_TABS.length]!.value;
    update({ status: next });
    document.getElementById(tabId(next))?.focus();
  }

  function clearFilters() {
    update({ q: '', owner: '', mine: false, client: '', starred: false });
    dept.change(EMPTY_DEPARTMENT_FILTER);
    searchRef.current?.focus();
  }

  const loading = query.isLoading && !notOnDevice;
  const summary = loading || query.isError || all.length === 0 ? null : headerSummary(all, today, timeZone);
  // No project at all yet: the tabs, search and filters have nothing to work on, so only the invitation
  // shows. (An administrator who sees only their own may have none of their own: not a first run.)
  const firstRun = query.isSuccess && all.length === 0 && !myOnly;
  // One or two projects in a wide grid: a tile to start another sits beside them, so they don't look lost.
  const offerAnother = !filtersOn && visible.length > 0 && visible.length <= 2 && (state.status === 'all' || state.status === 'active' || state.status === 'planning');

  return (
    <div>
      <div className="relative z-20 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 animate-fade-in-up">
        <div className="flex min-w-0 flex-[1_1_16rem] flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <PageTitle title={t('Projects')} learn="projects" />
          {summary ? <p className="text-sm text-ink-2">{summary}</p> : loading ? <span className="skeleton inline-block h-4 w-40 self-center" aria-hidden="true" /> : null}
        </div>
        <Button onClick={() => setForm('new')} title={t('New project')} shortcut="new" className="touch-wide:!min-h-11">
          {t('+ New project')}
        </Button>
        <Suspense fallback={<PlanButtonPlace />}>
          <PlanProjectButton />
        </Suspense>
        {settingsAdmin ? (
          // Excel/CSV import (3 Dec 2026): projects from a spreadsheet (administrators).
          <Link to="/import?kind=projects" className="inline-flex min-h-9 items-center justify-center rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand touch-wide:min-h-11">
            {t('Import projects')}
          </Link>
        ) : null}
        {/* 1.24.3: the cards shown, in their order, with the tab and filters in words. */}
        <DownloadPdfButton
          make={() =>
            pagePdfApi(apiClient).projects({
              tab: state.status,
              ids: visible.map((p) => p.id),
              filters: [
                q.trim() ? t('Search: “{words}”', { words: q.trim() }) : '',
                owner ? t('Owner: {name}', { name: owners.find((o) => o.id === owner)?.name ?? t('the chosen owner') }) : '',
                client ? t('Client: {name}', { name: client }) : '',
                isFiltering(dept.value) ? t('Departments: {names}', { names: [...dept.value.ids.map((id) => dept.departments.find((d) => d.id === id)?.name ?? ''), ...(dept.value.none ? [t('No department')] : [])].filter(Boolean).join(', ') }) : '',
                mineTicked ? t('Only my projects') : '',
                t('Sort: {order}', { order: t(PROJECT_SORTS.find((x) => x.value === state.sort)?.label ?? 'Needs attention') }),
              ].filter(Boolean),
            })
          }
          fallbackName="Projects.pdf"
          disabled={!query.isSuccess}
        />
      </div>

      {notOnDevice ? (
        offlineApp && !synced ? (
          <EmptyState icon={FOLDER_ICON} title={t('No offline copy yet')} description={t(NO_COPY_MESSAGE)} />
        ) : (
          <NeedsInternetCard />
        )
      ) : firstRun ? (
        <EmptyState
          icon={FOLDER_ICON}
          title={t('No projects yet')}
          description={
            admin
              ? t('A project holds one piece of work — a contract, a client job or an in-house task list — with its board, people, meetings and inspections. Create the first one to get started.')
              : t('Projects you’re part of will appear here — or create one with “New project”.')
          }
          action={<Button onClick={() => setForm('new')} className="touch-wide:!min-h-11">{t('+ New project')}</Button>}
        />
      ) : (
      <>
      {/* Status at a glance — also the main filter. Below 768px one row that scrolls sideways (three
          rows of tabs came before the first card), with a fade where more tabs are hidden. */}
      <div
        ref={tabRow.ref}
        data-more={tabRow.more}
        role="tablist"
        aria-label={t('Project status')}
        onKeyDown={onTabKey}
        className="scroll-row relative mb-3 flex gap-2 overflow-x-auto max-md:-mx-1 max-md:-mt-1 max-md:mb-2 max-md:p-1 md:flex-wrap md:overflow-visible"
      >
        {STATUS_TABS.map((tab) => {
          const selected = tab.value === state.status;
          return (
            <button
              key={tab.value}
              id={tabId(tab.value)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={PANEL_ID}
              tabIndex={selected ? 0 : -1}
              onClick={() => update({ status: tab.value })}
              className={`inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold transition-colors touch-wide:h-11 ${
                selected ? 'border-transparent bg-brand-gradient text-white shadow-sm' : 'border-line bg-surface text-ink-2 hover:border-brand/30 hover:text-ink'
              }`}
            >
              {t(tab.label)}{' '}
              <span className={`min-w-[1.5rem] rounded-full px-1.5 text-center text-xs tabular-nums ${selected ? 'bg-black/20 text-white' : 'bg-ground text-ink-2'}`}>
                {loading || query.isError ? '–' : counts[tab.value]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-[1_1_18rem]">
          <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-ink-2">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          </span>
          <input
            ref={searchRef}
            type="search"
            data-page-search
            aria-label={t('Search projects')}
            dir="auto"
            value={state.q}
            onChange={(e) => update({ q: e.target.value })}
            placeholder={t('Search name, code, client or project number…')}
            className="h-10 w-full rounded-xl border border-line bg-surface pe-3 ps-9 text-sm touch-wide:h-11 text-ink outline-none placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </div>
        <div className={SELECT_BOX}>
          <label htmlFor="pl-owner" className="flex-none text-ink-2">{t('Owner')}</label>
          <select id="pl-owner" value={owner} onChange={(e) => update({ owner: e.target.value })} className={`${SELECT} flex-1 sm:max-w-[12rem]`}>
            <option value="">{t('Anyone')}</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </div>
        <div className={SELECT_BOX}>
          <label htmlFor="pl-sort" className="flex-none text-ink-2">{t('Sort')}</label>
          <select id="pl-sort" value={state.sort} onChange={(e) => update({ sort: e.target.value as ProjectSort })} className={`${SELECT} flex-1`}>
            {PROJECT_SORTS.map((s) => (
              <option key={s.value} value={s.value}>{t(s.label)}</option>
            ))}
          </select>
        </div>
        <DepartmentFilter value={dept.value} onChange={dept.change} departments={dept.departments} />
        <StarredFilterButton filter={starred} className="h-10" />
        {ownOnlyChoice ? (
          <label className="flex h-10 cursor-pointer items-center gap-2 whitespace-nowrap px-1 text-sm text-ink-2 hover:text-ink touch-wide:h-11">
            <input
              type="checkbox"
              checked={mineTicked}
              disabled={saveMyOnly.isPending || myOnlyLoading}
              onChange={(e) => saveMyOnly.mutate(e.target.checked)}
              className="h-4 w-4 accent-[rgb(var(--c-brand))]"
            />
            {t('Only my projects')}
          </label>
        ) : null}
      </div>
      {/* 1.23.6: a client found by search — its projects only, until taken off. */}
      {client ? (
        <p className="-mt-1 mb-3 flex flex-wrap items-center gap-2 text-sm text-ink-2" data-client-filter>
          <span className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 py-0.5 pe-1 ps-3 text-brand">
            <span>
              {t('Client:')} <bdi className="font-semibold">{client}</bdi>
            </span>
            <button type="button" onClick={() => update({ client: '' })} aria-label={t('Show every client’s projects (not only {name})', { name: client })} className="grid h-6 w-6 place-items-center rounded-full hover:bg-brand/15 touch-wide:h-11 touch-wide:w-11">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </span>
        </p>
      ) : null}
      {saveMyOnly.isError ? <p role="alert" className="-mt-1 mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{t(MY_PROJECTS_WORDS.failed)}</p> : null}
      {myOnly ? <MyProjectsLine className="-mt-1 mb-3" /> : null}

      {problem ? (
        <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          <span>{problem}</span>
          <button type="button" onClick={() => setProblem(null)} aria-label={t('Dismiss')} className="shrink-0 rounded px-1 opacity-80 hover:opacity-100">✕</button>
        </div>
      ) : null}

      <div ref={panelRef} role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(state.status)} tabIndex={-1} className="outline-none">
        {/* Announced as the tab, search or filters change. */}
        <p role="status" data-testid="projects-count" className="mb-3 min-h-[1.25rem] text-sm text-ink-2">
          {loading || query.isError ? '' : countLine(visible.length, state.sort)}
        </p>

        {loading ? (
          <div className="grid project-grid gap-4" aria-busy="true" role="status" aria-label={t('Loading projects')}>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="card card-pad">
                <div className="flex gap-3">
                  <div className="skeleton h-11 w-11 flex-none rounded-xl" />
                  <div className="flex-1">
                    <div className="skeleton h-4 w-40 max-w-full" />
                    <div className="skeleton mt-2 h-3 w-28" />
                  </div>
                </div>
                <div className="skeleton mt-4 h-2 w-full rounded-full" />
                <div className="skeleton mt-4 h-12 w-full" />
              </div>
            ))}
          </div>
        ) : query.isError ? (
          <LoadError what={t('projects')} onRetry={() => void query.refetch()} />
        ) : visible.length > 0 ? (
          <div className="grid project-grid gap-4 animate-fade-in">
            {visible.map((p) => {
              // Manager View (owner, 10 Nov): only the projects they run (the server's canManage).
              const can = settingsAdmin || p.canManage === true;
              return (
                <ProjectCard
                  key={p.id}
                  project={p}
                  today={today}
                  now={now}
                  timeZone={timeZone}
                  onChangeStatus={can ? changeStatus : undefined}
                  onEdit={can ? (project) => void openEdit(project) : undefined}
                  onArchive={can ? (project) => changeStatus(project, 'ARCHIVED') : undefined}
                  order={order}
                />
              );
            })}
            {offerAnother ? (
              <button
                type="button"
                onClick={() => setForm('new')}
                // Beside two cards it only fills a third column (a laptop and up); alone on a row of its own it would just be a hole.
                className={`group flex min-h-[8rem] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line p-6 text-center sm:min-h-[12rem] ${visible.length === 2 ? 'max-xl:hidden' : ''} transition-colors hover:border-brand/50 hover:bg-brand/5 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30`}
              >
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-brand/10 text-brand transition-transform group-hover:scale-105" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                </span>
                <span className="font-semibold text-ink">{t('Start another project')}</span>
                <span className="max-w-[16rem] text-sm text-ink-2">{t('Keep each job, client or site in a project of its own.')}</span>
              </button>
            ) : null}
          </div>
        ) : starred.on && (starred.waiting || starred.failed || matching.some((p) => inTab(p, state.status))) ? (
          <StarredEmpty kind="project" filter={starred} />
        ) : filtersOn ? (
          <EmptyState
            title={t('No projects match')}
            description={t('Try other words or another owner, or clear the filters to see every project.')}
            action={<Button variant="secondary" onClick={clearFilters}>{t('Clear filters')}</Button>}
          />
        ) : (
          <EmptyState
            title={t(EMPTY_TAB[state.status])}
            description={state.status === 'archived' ? t('Archived projects are kept here, out of the other lists.') : undefined}
          />
        )}
      </div>
      </>
      )}

      {form ? <ProjectFormDialog project={form === 'new' ? null : form} onClose={() => setForm(null)} /> : null}
      {archiving ? (
        <ConfirmDialog
          title={t('Archive {name}?', { name: archiving.name })}
          confirmLabel={t('Archive')}
          tone="primary"
          busy={archiveMut.isPending}
          error={archiveMut.isError ? t('Couldn’t archive the project. Try again.') : null}
          onConfirm={() => archiveMut.mutate(archiving)}
          onClose={() => setArchiving(null)}
        >
          {t('It moves to the Archived tab, out of the other lists. Its tasks stay as they are, and you can change its status back at any time.')}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
