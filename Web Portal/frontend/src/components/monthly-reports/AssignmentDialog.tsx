import { useId, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi, type Assignment, type AssignmentInput, type ReportTemplate, type SetupOptions, type TargetKind } from '../../api/monthly-reports';
import { useDialog } from '../../hooks/useDialog';
import { ApiError } from '../../lib/api-client';
import { todayKey } from '../../lib/due-date';
import { plural, t } from '../../lib/i18n';
import { monthLabel, sameWriterAndReviewer } from '../../lib/monthly-reports';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { Toggle } from '../ui/Toggle';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { PeopleMultiPicker } from './PeopleMultiPicker';

const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Couldn’t save. Try again.'));
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const dayOk = (d: number) => Number.isInteger(d) && d >= 1 && d <= 31;
const uniq = (ids: string[]) => [...new Set(ids)];

/**
 * New / Edit assignment (administrators): a template, the projects and departments it is for, who writes the report
 * (each new target's project managers or department heads are added for you) and who reviews it (named people, and/or
 * the Managers of the target's company — never for a department shared by every company), the opening and due days,
 * the first month (never before this month) and active or paused. The server's rules have the last word; its message
 * is shown as it is.
 */
export function AssignmentDialog({ assignment, options, templates, onClose, onSaved }: { assignment: Assignment | null; options: SetupOptions; templates: ReportTemplate[]; onClose: () => void; onSaved?: (a: Assignment) => void }) {
  const qc = useQueryClient();
  const api = monthlyReportsApi(apiClient);
  const ids = { title: useId(), template: useId(), open: useId(), due: useId(), start: useId(), active: useId() };
  const thisMonth = todayKey(useCompanyTimeZone()).slice(0, 7);
  const editing = !!assignment;
  const [templateId, setTemplateId] = useState(assignment?.templateId ?? options.templates[0]?.id ?? '');
  const [projectIds, setProjectIds] = useState<string[]>(assignment?.targets.filter((x) => x.kind === 'PROJECT').map((x) => x.id) ?? []);
  const [departmentIds, setDepartmentIds] = useState<string[]>(assignment?.targets.filter((x) => x.kind === 'DEPARTMENT').map((x) => x.id) ?? []);
  const [submitterIds, setSubmitterIds] = useState<string[]>(assignment?.submitterIds ?? []);
  const [reviewerIds, setReviewerIds] = useState<string[]>(assignment?.reviewerIds ?? []);
  const [reviewManagers, setReviewManagers] = useState(assignment?.reviewManagers ?? false);
  const [openDay, setOpenDay] = useState(String(assignment?.openDay ?? 20));
  const [dueDay, setDueDay] = useState(String(assignment?.dueDay ?? 5));
  const [startMonth, setStartMonth] = useState(assignment?.startMonth ?? thisMonth);
  const [active, setActive] = useState(assignment?.active ?? true);
  const [problem, setProblem] = useState<string | null>(null);
  const dialogRef = useDialog(onClose);

  // The template list: active ones, plus the one an assignment being edited already uses (it may be archived since).
  const templateChoices = useMemo(() => {
    const list = options.templates.map((x) => ({ id: x.id, name: x.name }));
    if (assignment && !list.some((x) => x.id === assignment.templateId)) list.unshift({ id: assignment.templateId, name: templates.find((x) => x.id === assignment.templateId)?.name ?? t('Archived template') });
    return list;
  }, [options.templates, assignment, templates]);
  const companyName = useMemo(() => new Map(options.companies.map((c) => [c.id, c.name])), [options.companies]);
  const projectItems = useMemo(() => {
    const items = options.projects.map((p) => ({ id: p.id, name: p.name, hint: p.code }));
    // A target of this assignment that is no longer live keeps its name from the list.
    for (const x of assignment?.targets ?? []) if (x.kind === 'PROJECT' && !items.some((i) => i.id === x.id)) items.push({ id: x.id, name: x.name, hint: t('Archived or deleted') });
    return items;
  }, [options.projects, assignment]);
  const departmentItems = useMemo(() => {
    const items = options.departments.map((d) => ({ id: d.id, name: d.name, hint: d.shared ? t('Shared by every company') : (companyName.get(d.companyId ?? '') ?? '') }));
    for (const x of assignment?.targets ?? []) if (x.kind === 'DEPARTMENT' && !items.some((i) => i.id === x.id)) items.push({ id: x.id, name: x.name, hint: t('Inactive') });
    return items;
  }, [options.departments, assignment, companyName]);
  const people = useMemo(() => options.people.map((p) => ({ id: p.id, name: p.name })), [options.people]);
  const sharedChosen = options.departments.filter((d) => d.shared && departmentIds.includes(d.id));

  /** A newly ticked project or department brings its project managers or heads in as writers. */
  const addDefaults = async (kind: TargetKind, before: string[], after: string[]) => {
    const added = after.filter((x) => !before.includes(x));
    for (const id of added) {
      try {
        const d = await api.assignmentDefaults(kind, id);
        if (d.submitterIds.length) setSubmitterIds((cur) => uniq([...cur, ...d.submitterIds]));
      } catch {
        // No defaults: the administrator chooses the writers.
      }
    }
  };

  const save = useMutation({
    mutationFn: (input: AssignmentInput) => (assignment ? api.updateAssignment(assignment.id, input) : api.createAssignment(input)),
    onSuccess: (a) => {
      // Everything of monthly reports: the report may be open now (lists, the project's tab), the menu too.
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.all });
      onSaved?.(a);
      onClose();
    },
    onError: (err) => setProblem(problemOf(err)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const open = Number(openDay);
    const due = Number(dueDay);
    const check = (): string | null => {
      if (!templateId) return t('Choose a template from the list.');
      if (projectIds.length + departmentIds.length === 0) return t('Choose at least one project or department.');
      if (submitterIds.length === 0) return t('Choose at least one person to write the report.');
      if (sharedChosen.length && reviewerIds.length === 0) return t('“{name}” is shared by every company: choose who reviews its report.', { name: sharedChosen[0]!.name });
      if (!dayOk(open)) return t('The opening day must be a day from 1 to 31.');
      if (!dayOk(due)) return t('The due day must be a day from 1 to 31.');
      if (!MONTH.test(startMonth)) return t('Choose the first month.');
      if ((!assignment || assignment.startMonth !== startMonth) && startMonth < thisMonth) return t('The first month can’t be before {month}.', { month: monthLabel(thisMonth) });
      return null;
    };
    const found = check();
    setProblem(found);
    if (found) return;
    save.mutate({
      templateId,
      targets: [...projectIds.map((id) => ({ kind: 'PROJECT' as const, id })), ...departmentIds.map((id) => ({ kind: 'DEPARTMENT' as const, id }))],
      submitterIds,
      reviewerIds,
      reviewManagers: sharedChosen.length ? false : reviewManagers,
      openDay: open,
      dueDay: due,
      startMonth,
      active,
    });
  };

  return (
    <ModalPortal>
      <div className={dialogLayer('wide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={ids.title} className={`card relative ${dialogPanel('wide')} flex animate-scale-in flex-col overflow-y-auto p-5`} data-assignment-dialog>
          <h2 id={ids.title} className="font-display text-lg font-semibold text-ink">{editing ? t('Edit assignment') : t('New assignment')}</h2>
          <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.template} required>{t('Template')}</FieldLabel>
              <select id={ids.template} value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={fieldClass(false)}>
                {templateChoices.length === 0 ? <option value="">{t('No templates yet')}</option> : null}
                {templateChoices.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}</option>
                ))}
              </select>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <PeopleMultiPicker
                legend={t('Projects')}
                items={projectItems}
                value={projectIds}
                max={200}
                findLabel={t('Find a project')}
                emptyText={t('No live projects.')}
                countText={(n) => plural(n, { one: '{count} project chosen', other: '{count} projects chosen' })}
                onChange={(next) => {
                  void addDefaults('PROJECT', projectIds, next);
                  setProjectIds(next);
                }}
              />
              <PeopleMultiPicker
                legend={t('Departments')}
                items={departmentItems}
                value={departmentIds}
                max={200}
                findLabel={t('Find a department')}
                emptyText={t('No active departments.')}
                countText={(n) => plural(n, { one: '{count} department chosen', other: '{count} departments chosen' })}
                onChange={(next) => {
                  void addDefaults('DEPARTMENT', departmentIds, next);
                  setDepartmentIds(next);
                }}
              />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <PeopleMultiPicker legend={t('Who writes the report')} items={people} value={submitterIds} onChange={setSubmitterIds} note={t('Each project’s managers or each department’s heads are added when you choose it. Change them as you like.')} />
              <div className="flex flex-col gap-3">
                <PeopleMultiPicker legend={t('Who reviews it')} items={people} value={reviewerIds} onChange={setReviewerIds} />
                {sameWriterAndReviewer({ submitterIds, reviewerIds, reviewManagers: reviewManagers && !sharedChosen.length }) ? (
                  <p role="note" className="rounded-lg border border-line bg-ground px-3 py-2 text-xs text-ink">{t('The same person writes and reviews this report. Nobody can approve a report they submitted, so add another reviewer (or another administrator approves it).')}</p>
                ) : null}
                <label className={`inline-flex min-h-10 items-start gap-2 text-sm ${sharedChosen.length ? 'text-ink-3' : 'text-ink'}`}>
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand" checked={reviewManagers && !sharedChosen.length} disabled={sharedChosen.length > 0} onChange={(e) => setReviewManagers(e.target.checked)} />
                  <span>
                    {t('Also the Managers of the project’s or department’s company')}
                    {sharedChosen.length ? <span className="block text-xs text-ink-2">{t('Not for a department shared by every company: name its reviewers instead.')}</span> : null}
                  </span>
                </label>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <FieldLabel htmlFor={ids.open}>{t('Opens on day')}</FieldLabel>
                <input id={ids.open} type="number" min={1} max={31} dir="ltr" value={openDay} onChange={(e) => setOpenDay(e.target.value)} className={fieldClass(false)} />
                <span className="text-xs text-ink-2">{t('of the report’s month')}</span>
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel htmlFor={ids.due}>{t('Due on day')}</FieldLabel>
                <input id={ids.due} type="number" min={1} max={31} dir="ltr" value={dueDay} onChange={(e) => setDueDay(e.target.value)} className={fieldClass(false)} />
                <span className="text-xs text-ink-2">{t('of the next month (the next working day if it isn’t one)')}</span>
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel htmlFor={ids.start} required>{t('First month')}</FieldLabel>
                <input id={ids.start} type="month" dir="ltr" min={assignment && assignment.startMonth < thisMonth ? assignment.startMonth : thisMonth} value={startMonth} onChange={(e) => setStartMonth(e.target.value)} className={fieldClass(false)} />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
              <span id={ids.active} className="text-sm text-ink">{active ? t('Active: reports open every month') : t('Paused: no new reports open')}</span>
              <Toggle on={active} onChange={() => setActive(!active)} label={t('Active')} describedBy={ids.active} />
            </div>
            {problem ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" type="button" onClick={onClose} disabled={save.isPending} shortcut="cancel">{t('Cancel')}</Button>
              <Button type="submit" loading={save.isPending}>{editing ? t('Save changes') : t('Create assignment')}</Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}
