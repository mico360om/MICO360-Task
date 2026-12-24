import { useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi, type Assignment, type ReportTemplate, READY_KEYS, type ReadyKey, type SetupOptions, type TemplateLang } from '../api/monthly-reports';
import { AssignmentDialog } from '../components/monthly-reports/AssignmentDialog';
import { ReadyTemplates } from '../components/monthly-reports/ReadyTemplates';
import { SettingsCard } from '../components/monthly-reports/SettingsCard';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { FieldLabel, fieldClass } from '../components/ui/Field';
import { LoadError } from '../components/ui/LoadError';
import { ModalPortal } from '../components/ui/ModalPortal';
import { PageHeader } from '../components/ui/PageHeader';
import { Segmented } from '../components/ui/Segmented';
import { dialogLayer, dialogPanel } from '../components/ui/dialog-size';
import { useDialog } from '../hooks/useDialog';
import { ApiError } from '../lib/api-client';
import { fmtList } from '../lib/i18n/format';
import { msg, plural, t } from '../lib/i18n';
import { OWED, monthLabel, sameWriterAndReviewer, statusTone, statusWord } from '../lib/monthly-reports';
import { dayText } from '../lib/i18n/day-words-l10n';
import { useAuthStore } from '../stores/auth-store';

type Tab = 'templates' | 'assignments' | 'settings';
const TABS: Tab[] = ['templates', 'assignments', 'settings'];
const tabLabel = (id: Tab) => (id === 'templates' ? t('Templates') : id === 'assignments' ? t('Assignments') : t('Settings & distribution'));
const TOUCH = 'touch-wide:!min-h-11';
// Design pass: the same look as the template builder's buttons (surface, 32px, ground on hover; Delete in danger).
const ACTION = `inline-flex min-h-8 items-center rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:border-brand/40 hover:bg-ground disabled:cursor-not-allowed disabled:opacity-50 ${TOUCH}`;
const DANGER_ACTION = `${ACTION} !text-danger hover:!border-danger/40 hover:!bg-danger-soft`;
const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));

const READY_WORDS: Record<ReadyKey, string> = { hr: msg('HR'), finance: msg('Finance'), it: msg('IT'), operations: msg('Operations'), projects: msg('Projects'), hse: msg('HSE'), management: msg('Management'), procurement: msg('Procurement and stores'), sales: msg('Sales'), marketing: msg('Marketing'), customers: msg('Customer service'), quality: msg('Quality (QA/QC)'), engineering: msg('Engineering'), admin: msg('Administration and facilities'), legal: msg('Legal and contracts'), site: msg('Construction site'), maintenance: msg('Maintenance'), fleet: msg('Vehicles and equipment'), warehouse: msg('Warehouse and logistics'), training: msg('Training'), government: msg('Government relations (PRO)'), tenders: msg('Tenders and estimation'), documents: msg('Document control'), branch: msg('Company or branch') };

/** New template: a name, its language and what it starts from (the standard sections, or a ready-made template). */
function NewTemplateDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ids = { title: useId(), name: useId(), lang: useId(), from: useId() };
  const [name, setName] = useState('');
  const [from, setFrom] = useState<ReadyKey | 'standard'>('standard');
  const [lang, setLang] = useState<TemplateLang>('en');
  const [problem, setProblem] = useState<string | null>(null);
  const dialogRef = useDialog(onClose);
  const make = useMutation({
    mutationFn: () => {
      const api = monthlyReportsApi(apiClient);
      return from === 'standard' ? api.createTemplate({ name: name.trim(), lang }) : api.importReady({ keys: [from], lang, name: name.trim() }).then((x) => x.made[0]!);
    },
    onSuccess: (tpl) => {
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.templates });
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.options });
      navigate(`/admin/monthly-reports/templates/${encodeURIComponent(tpl.id)}`);
    },
    onError: (err) => setProblem(problemOf(err)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setProblem(t('Give the template a name.'));
    setProblem(null);
    make.mutate();
  };
  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={ids.title} className={`card relative ${dialogPanel('small')} animate-scale-in overflow-y-auto p-5`}>
          <h2 id={ids.title} className="font-display text-lg font-semibold text-ink">{t('New template')}</h2>
          <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.name} required>{t('Template name')}</FieldLabel>
              <input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} dir="auto" autoComplete="off" className={fieldClass(false)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.from}>{t('Start from')}</FieldLabel>
              <select id={ids.from} value={from} onChange={(e) => setFrom(e.target.value as ReadyKey | 'standard')} className={fieldClass(false)}>
                <option value="standard">{t('Standard')}</option>
                {READY_KEYS.map((k) => (
                  <option key={k} value={k}>{t(READY_WORDS[k])}</option>
                ))}
              </select>
              <span className="text-xs text-ink-2">{from === 'standard' ? t('It starts with the standard sections: Achievements, Activities, Progress, Challenges, Pending matters, KPIs and Next month’s plan.') : t('It starts as a copy of the ready-made template: complete and ready to assign.')}</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.lang}>{t('Written in')}</FieldLabel>
              <select id={ids.lang} value={lang} onChange={(e) => setLang(e.target.value as TemplateLang)} className={fieldClass(false)}>
                <option value="en">{t('English')}</option>
                <option value="ar">{t('Arabic')}</option>
              </select>
            </div>
            {problem ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" type="button" onClick={onClose} disabled={make.isPending} shortcut="cancel">{t('Cancel')}</Button>
              <Button type="submit" loading={make.isPending}>{t('Create template')}</Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}

function TemplatesTab({ templates, onNotice }: { templates: ReportTemplate[]; onNotice: (text: string) => void }) {
  const qc = useQueryClient();
  const api = monthlyReportsApi(apiClient);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ReportTemplate | null>(null);
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.templates });
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.options });
  };
  const duplicate = useMutation({
    mutationFn: (x: ReportTemplate) => api.duplicateTemplate(x.id),
    onSuccess: (x) => {
      onNotice(t('{name} made.', { name: x.name }));
      refresh();
    },
    onError: (err) => onNotice(problemOf(err)),
  });
  const archive = useMutation({
    mutationFn: (x: ReportTemplate) => api.archiveTemplate(x.id, x.status === 'ACTIVE'),
    onSuccess: (x) => {
      onNotice(x.status === 'ARCHIVED' ? t('{name} is not active now: it can’t be chosen for new assignments. Assignments that have it keep it.', { name: x.name }) : t('{name} is active again.', { name: x.name }));
      refresh();
    },
    onError: (err) => onNotice(problemOf(err)),
  });
  const remove = useMutation({
    mutationFn: (x: ReportTemplate) => api.removeTemplate(x.id),
    onSuccess: () => {
      onNotice(t('{name} deleted.', { name: deleting?.name ?? '' }));
      setDeleting(null);
      refresh();
    },
    onError: (err) => setDeleteProblem(problemOf(err)),
  });
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<'all' | 'ACTIVE' | 'ARCHIVED'>('all');
  const wanted = search.trim().toLocaleLowerCase('en');
  const shown = templates.filter((x) => (show === 'all' || x.status === show) && (!wanted || x.name.toLocaleLowerCase('en').includes(wanted)));
  return (
    <>
      <ReadyTemplates startOpen={!templates.some((x) => x.readyKey)} onNotice={onNotice} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-72 text-sm text-ink-2">{t('A template is the form each monthly report is written in. A change makes a new version; reports already written keep theirs.')}</p>
        <Button onClick={() => setCreating(true)} shortcut="new">{t('New template')}</Button>
      </div>
      {templates.length === 0 ? (
        <EmptyState title={t('No templates yet.')} description={t('Import a ready-made one above, or make your own with New template. Then assign it to projects and departments.')} />
      ) : (
        <>
        {templates.length > 4 ? (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search templates')} aria-label={t('Search templates')} className={fieldClass(false, 'min-w-0 flex-1 basis-48 sm:max-w-xs')} />
            <Segmented label={t('Show')} value={show} options={[{ value: 'all', label: t('All') }, { value: 'ACTIVE', label: t('Active') }, { value: 'ARCHIVED', label: t('Not active') }]} onPick={setShow} />
          </div>
        ) : null}
        {shown.length === 0 ? <p role="status" className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-sm text-ink-2">{t('No template matches.')}</p> : null}
        <ul data-templates-list className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map((x) => {
            const used = !!x.usedAt;
            const inUse = (x.assignments ?? 0) > 0;
            return (
              <li key={x.id} data-template={x.name} className={`card card-pad flex flex-col gap-2 ${x.status === 'ARCHIVED' ? '!bg-ground' : ''}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/admin/monthly-reports/templates/${encodeURIComponent(x.id)}`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:text-brand hover:underline">
                    <bdi>{x.name}</bdi>
                  </Link>
                  {x.status === 'ARCHIVED' ? <Badge tone="warning">{t('Not active')}</Badge> : null}
                  {x.draft ? <Badge tone="info">{t('Draft changes')}</Badge> : null}
                </div>
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-2">
                  <Badge tone="neutral">{x.lang === 'ar' ? t('Arabic') : t('English')}</Badge>
                  {t('Version {n}', { n: x.version })} · {plural(x.sections.length, { one: '{count} section', other: '{count} sections' })} · {plural(x.assignments ?? 0, { one: '{count} assignment', other: '{count} assignments' })}
                </p>
                <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                  <Link to={`/admin/monthly-reports/templates/${encodeURIComponent(x.id)}`} className={ACTION}>{t('Edit')}</Link>
                  <button type="button" className={ACTION} disabled={duplicate.isPending} onClick={() => duplicate.mutate(x)} aria-label={t('Duplicate {name}', { name: x.name })}>{t('Duplicate')}</button>
                  <button type="button" className={ACTION} disabled={archive.isPending} onClick={() => archive.mutate(x)}>{x.status === 'ACTIVE' ? t('Deactivate') : t('Activate')}</button>
                  {!used && !inUse ? (
                    <button type="button" className={DANGER_ACTION} onClick={() => { setDeleteProblem(null); setDeleting(x); }} aria-label={t('Delete {name}', { name: x.name })}>{t('Delete')}</button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        </>
      )}
      {creating ? <NewTemplateDialog onClose={() => setCreating(false)} /> : null}
      {deleting ? (
        <ConfirmDialog title={t('Delete {name}?', { name: deleting.name })} confirmLabel={t('Delete')} busy={remove.isPending} error={deleteProblem} onConfirm={() => remove.mutate(deleting)} onClose={() => setDeleting(null)}>
          {t('Only a template that has never been used and has no assignment can be deleted. Otherwise deactivate it.')}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/**
 * Where an assignment's reports are: each target's newest one with its status and the button that opens it ("Fill in"
 * for its writer), and the day the next opens. (Owner, 21 Dec 2026: "Not able to fill the report there is no option".)
 */
function AssignmentReports({ assignment: a, writer }: { assignment: Assignment; writer: boolean }) {
  const open = a.targets.filter((x) => x.report);
  if (!open.length && !a.opensOn) return null;
  return (
    <div data-assignment-reports className="flex flex-col gap-2 rounded-lg border border-line bg-ground px-3 py-2.5 text-xs">
      {open.map((x) => {
        const r = x.report!;
        const fill = writer && OWED.includes(r.status);
        return (
          <div key={x.targetKey} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 basis-48 text-ink">
              {a.targets.length > 1 ? <span className="block truncate font-medium"><bdi>{x.name || t('Removed')}</bdi></span> : null}
              <span className={a.targets.length > 1 ? 'text-ink-2' : 'font-medium'}>{monthLabel(r.month)}</span>
              <span className="text-ink-2"> · {t('Due {date}', { date: dayText(r.dueOn) })}</span>
            </p>
            <Badge tone={statusTone(r.status)} dot>{statusWord(r.status)}</Badge>
            <Link
              to={`/monthly-reports/${encodeURIComponent(r.id)}`}
              aria-label={fill ? t('Fill in {name}, {month}', { name: x.name, month: monthLabel(r.month) }) : t('Open {name}, {month}', { name: x.name, month: monthLabel(r.month) })}
              className={fill ? `${ACTION} !border-brand !bg-brand !text-white hover:!opacity-90` : ACTION}
            >
              {fill ? t('Fill in') : t('Open')}
            </Link>
          </div>
        );
      })}
      {a.opensOn ? <p className="text-ink-2">{open.length ? t('The next report opens on {date}.', { date: dayText(a.opensOn) }) : t('Its report opens on {date}; whoever writes it then finds it under Monthly reports.', { date: dayText(a.opensOn) })}</p> : null}
    </div>
  );
}

function AssignmentsTab({ assignments, templates, options, onNotice }: { assignments: Assignment[]; templates: ReportTemplate[]; options: SetupOptions; onNotice: (text: string) => void }) {
  const qc = useQueryClient();
  const api = monthlyReportsApi(apiClient);
  const [editing, setEditing] = useState<Assignment | 'new' | null>(null);
  const names = useMemo(() => new Map(options.people.map((p) => [p.id, p.name])), [options.people]);
  const templateName = useMemo(() => new Map(templates.map((x) => [x.id, x.name])), [templates]);
  const who = (list: string[]) => fmtList(list.map((id) => names.get(id) ?? t('Removed person')));
  const me = useAuthStore((s) => s.user?.id);
  const pause = useMutation({
    mutationFn: (a: Assignment) =>
      api.updateAssignment(a.id, { templateId: a.templateId, targets: a.targets.map((x) => ({ kind: x.kind, id: x.id })), submitterIds: a.submitterIds, reviewerIds: a.reviewerIds, reviewManagers: a.reviewManagers, openDay: a.openDay, dueDay: a.dueDay, startMonth: a.startMonth, active: !a.active }),
    onSuccess: (a) => {
      onNotice(a.active ? t('The assignment is active again.') : t('The assignment is paused: no new reports open for it.'));
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.all });
    },
    onError: (err) => onNotice(problemOf(err)),
  });
  const noTemplates = options.templates.length === 0;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-2">{t('Who writes which report, from which month. One assignment per project or department at a time: a new one takes over from its first month.')}</p>
        <Button onClick={() => setEditing('new')} disabled={noTemplates} shortcut="new">{t('New assignment')}</Button>
      </div>
      {noTemplates ? <p role="note" className="mb-3 rounded-lg border border-info/30 bg-info-soft px-3 py-2 text-sm text-ink">{t('Make a template first: an assignment needs one.')}</p> : null}
      {assignments.length === 0 ? (
        <EmptyState title={t('No assignments yet.')} description={t('Nothing opens until there is one: no report, reminder or email.')} />
      ) : (
        <ul data-assignments-list className="grid items-start gap-3 xl:grid-cols-2">
          {assignments.map((a) => (
            <li key={a.id} data-assignment={a.id} className={`card card-pad flex flex-col gap-2 ${a.active ? '' : '!bg-ground'}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-semibold text-ink"><bdi>{templateName.get(a.templateId) ?? t('Template')}</bdi></span>
                <Badge tone={a.active ? 'success' : 'neutral'}>{a.active ? t('Active') : t('Paused')}</Badge>
              </div>
              <ul className="flex flex-wrap gap-1.5" aria-label={t('Projects and departments')}>
                {a.targets.map((x) => (
                  <li key={x.targetKey} className="rounded-full border border-line bg-ground px-2.5 py-0.5 text-xs text-ink">
                    <span className="text-ink-2">{x.kind === 'PROJECT' ? t('Project') : t('Department')}: </span>
                    <bdi>{x.name || t('Removed')}</bdi>
                    {x.replacedFrom ? <span className="text-ink-2"> · {t('replaced from {month}', { month: monthLabel(x.replacedFrom) })}</span> : null}
                  </li>
                ))}
              </ul>
              <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                <div><dt className="inline text-ink-2">{t('Writes it')}: </dt><dd className="inline text-ink">{a.submitterIds.length ? who(a.submitterIds) : t('No one yet')}</dd></div>
                <div>
                  <dt className="inline text-ink-2">{t('Reviews it')}: </dt>
                  <dd className="inline text-ink">{fmtList([...(a.reviewerIds.length ? [who(a.reviewerIds)] : []), ...(a.reviewManagers ? [t('the company’s Managers')] : [])]) || t('No one yet')}</dd>
                </div>
                <div><dt className="inline text-ink-2">{t('From')}: </dt><dd className="inline text-ink">{monthLabel(a.startMonth)}</dd></div>
                <div><dt className="inline text-ink-2">{t('Opens · due')}: </dt><dd className="inline text-ink">{t('day {open} · day {due} of the next month', { open: a.openDay, due: a.dueDay })}</dd></div>
              </dl>
              {a.active && sameWriterAndReviewer(a) ? <p role="note" className="text-xs text-ink-2">{t('Add another reviewer: the person who submits a report can’t approve it.')}</p> : null}
              <AssignmentReports assignment={a} writer={!!me && a.submitterIds.includes(me)} />
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button type="button" className={ACTION} onClick={() => setEditing(a)}>{t('Edit')}</button>
                <button type="button" className={ACTION} disabled={pause.isPending} onClick={() => pause.mutate(a)}>{a.active ? t('Pause') : t('Resume')}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing ? <AssignmentDialog assignment={editing === 'new' ? null : editing} options={options} templates={templates} onClose={() => setEditing(null)} onSaved={() => onNotice(t('Assignment saved.'))} /> : null}
    </>
  );
}

function SettingsTab({ options }: { options: SetupOptions }) {
  const id = useId();
  const scopes = [{ key: 'all', name: t('All companies') }, ...options.companies.map((c) => ({ key: `company:${c.id}`, name: c.name }))];
  const [scope, setScope] = useState(scopes[1]?.key ?? 'all');
  const current = scopes.find((s) => s.key === scope) ?? scopes[0]!;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-2">{t('Each company’s consolidated report, and the All companies one, has its own day, automatic building and sending, and list of people who get it.')}</p>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={id}>{t('Consolidated report')}</FieldLabel>
        <select id={id} value={current.key} onChange={(e) => setScope(e.target.value)} className={fieldClass(false, 'max-w-sm')}>
          {scopes.map((s) => (
            <option key={s.key} value={s.key}>{s.name}</option>
          ))}
        </select>
      </div>
      <SettingsCard key={current.key} scopeKey={current.key} scopeName={current.name} people={options.people} />
    </div>
  );
}

/**
 * Monthly reports — the administrators' setup (Admin → Monthly reports): Templates (the forms), Assignments (who
 * writes which report from which month) and Settings & distribution (each consolidated report's day, automatic
 * building and sending, and who gets it). Nothing opens, is built or is sent until an administrator sets it up here.
 */
export function MonthlyReportsSetupPage() {
  const api = monthlyReportsApi(apiClient);
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : 'templates';
  const [notice, setNotice] = useState<string | null>(null);
  const templates = useQuery({ queryKey: MONTHLY_REPORT_KEYS.templates, queryFn: () => api.templates() });
  const assignments = useQuery({ queryKey: MONTHLY_REPORT_KEYS.assignments, queryFn: () => api.assignments(), enabled: tab === 'assignments' });
  const options = useQuery({ queryKey: MONTHLY_REPORT_KEYS.options, queryFn: () => api.options(), enabled: tab !== 'templates', staleTime: 60_000 });
  const pick = (next: Tab) => {
    setNotice(null);
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (next === 'templates') n.delete('tab');
      else n.set('tab', next);
      return n;
    }, { replace: true });
  };
  // Arrow keys, Home and End move along the tabs (the open one is the only Tab stop); right to left, the arrows follow the row as drawn.
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.indexOf(tab);
    const step = document.documentElement.dir === 'rtl' ? -1 : 1;
    const to = ({ ArrowRight: at + step, ArrowLeft: at - step, Home: 0, End: TABS.length - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = TABS[(to + TABS.length) % TABS.length]!;
    pick(next);
    document.getElementById(`mr-tab-${next}`)?.focus();
  };
  const loading = templates.isLoading || (tab !== 'templates' && options.isLoading) || (tab === 'assignments' && assignments.isLoading);
  const failed = templates.isError ? templates : tab !== 'templates' && options.isError ? options : tab === 'assignments' && assignments.isError ? assignments : null;
  return (
    <div className="w-full" data-monthly-setup-page>
      <PageHeader title={t('Monthly reports setup')} eyebrow={t('Reporting')} subtitle={t('Templates, who writes each report, and who gets the consolidated report.')} />
      <div role="tablist" aria-label={t('Monthly reports setup')} onKeyDown={onTabKey} className="mb-3 flex flex-wrap gap-1.5">
        {TABS.map((x) => (
          <button
            key={x}
            id={`mr-tab-${x}`}
            role="tab"
            type="button"
            aria-selected={tab === x}
            aria-controls="mr-panel"
            tabIndex={tab === x ? 0 : -1}
            onClick={() => pick(x)}
            className={`min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH} ${tab === x ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink hover:border-brand/40'}`}
          >
            {tabLabel(x)}
          </button>
        ))}
      </div>
      {notice ? <p role="status" className="mb-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink shadow-soft">{notice}</p> : null}
      <section id="mr-panel" role="tabpanel" aria-labelledby={`mr-tab-${tab}`}>
        {failed ? <LoadError what={t('the monthly reports setup')} onRetry={() => void failed.refetch()} /> : null}
        {loading ? <div className="skeleton h-48 rounded-xl" aria-hidden="true" /> : null}
        {!loading && !failed && templates.data ? (
          tab === 'templates' ? (
            <TemplatesTab templates={templates.data} onNotice={setNotice} />
          ) : options.data && tab === 'settings' ? (
            <SettingsTab options={options.data} />
          ) : options.data && assignments.data ? (
            <AssignmentsTab assignments={assignments.data} templates={templates.data} options={options.data} onNotice={setNotice} />
          ) : null
        ) : null}
      </section>
    </div>
  );
}
