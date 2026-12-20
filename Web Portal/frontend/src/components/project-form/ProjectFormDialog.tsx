import { useEffectiveAdmin } from '../../lib/manager-view';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { projectsApi, projectStatusLabel, type ApiProject, type NewProjectInput, type ProjectStatus } from '../../api/projects';
import { usersApi } from '../../api/users';
import { systemSettingsApi, type ApiSetting } from '../../api/system-settings';
import type { Priority } from '../../api/tasks';
import type { CompletionMode } from '../../api/projects';
import { WEIGHT_DEFAULTS } from '../../lib/project-health';
import { ApiError } from '../../lib/api-client';
import { useAuthStore } from '../../stores/auth-store';
import { codeProblem, suggestCode } from '../../lib/project-icons';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel, useTwoColumns } from '../ui/dialog-size';
import { TOUCH_TALL } from '../../lib/touch';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SearchableSelect } from '../ui/SearchableSelect';
import { Toggle } from '../ui/Toggle';
import { ProjectAvatar } from '../ProjectAvatar';
import { AssigneeSelect } from '../task-form/AssigneeSelect';
import { IdentityEditor, type ImageChoice } from './IdentityEditor';
import { CategoriesEditor } from './CategoriesEditor';
import { ProjectDepartmentsEditor } from '../departments/ProjectDepartmentsEditor';
import { activePeople, ownerChoices, personName } from './owner-options';
import { priorityOptions } from '../priority-option';
import { templatesApi } from '../../api/templates';
import { todayKey } from '../../lib/due-date';
import { isWholeDate } from '../../lib/date-box';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { TemplateStart, useTemplatePlan, type TemplateChoice } from '../templates/TemplateStart';
import type { DirectoryUser } from '../../api/users';
import { useMyCompanies } from '../../hooks/useMyCompanies';
import { CompanyChipsField } from '../company/CompanyChipsField';
import { projectCompaniesOf, useTeamCandidateState } from '../company/team-candidates';
import { NeedsInternetArea } from '../offline/NeedsInternet';
import { TaskFieldsEditor } from '../task-fields/TaskFieldsEditor';
import { msg, plural, t } from '../../lib/i18n';

const NAME_MAX = 191;
const DESCRIPTION_MAX = 20_000;
const DEFAULT_COLOR = '#8B1E1E';
/** The server keeps up to 40 characters of a project number. */
const PROJECT_NUMBER_MAX = 40;

const STATUS_DOT: Record<ProjectStatus, string> = { PLANNING: 'bg-info', ACTIVE: 'bg-success', ON_HOLD: 'bg-warning', COMPLETED: 'bg-brand', ARCHIVED: 'bg-ink-3' };

interface Draft {
  name: string;
  code: string;
  number: string;
  clientName: string;
  description: string;
  status: ProjectStatus;
  priority: Priority;
  ownerId: string;
  color: string;
  icon: string | null;
  carryForward: boolean;
  defaultDueToday: boolean;
  newTasksNeedApproval: boolean;
  /** 1.23.5: "Count completion by", and a task's weight by priority when it has none of its own. */
  completionMode: CompletionMode;
  weightUrgent: number;
  weightHigh: number;
  weightNormal: number;
  weightLow: number;
}

/** 1.23.5: the four defaults by priority, in the form's order. */
const WEIGHT_FIELDS = [
  { key: 'weightUrgent', label: msg('Urgent') },
  { key: 'weightHigh', label: msg('High') },
  { key: 'weightNormal', label: msg('Normal') },
  { key: 'weightLow', label: msg('Low') },
] as const;
const weightOptions = () => Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: plural(i + 1, { one: '{count} point', other: '{count} points' }) }));

/** A project's draft; a new one is owned by the person creating it unless they pick someone else. */
const draftOf = (p?: ApiProject | null, newOwner = ''): Draft => ({
  name: p?.name ?? '',
  code: p?.code ?? '',
  number: p?.number ?? '',
  clientName: p?.clientName ?? '',
  description: p?.description ?? '',
  status: p?.status ?? 'PLANNING',
  priority: p?.priority ?? 'NORMAL',
  ownerId: p ? p.ownerId ?? '' : newOwner,
  color: p?.color ?? DEFAULT_COLOR,
  icon: p?.icon ?? null,
  // What every project does unless it is told otherwise (also a project saved before these existed).
  carryForward: p?.carryForward ?? true,
  defaultDueToday: p?.defaultDueToday ?? false,
  newTasksNeedApproval: p?.newTasksNeedApproval ?? false,
  completionMode: p?.completionMode ?? 'COUNT',
  weightUrgent: p?.weightUrgent ?? WEIGHT_DEFAULTS.URGENT,
  weightHigh: p?.weightHigh ?? WEIGHT_DEFAULTS.HIGH,
  weightNormal: p?.weightNormal ?? WEIGHT_DEFAULTS.NORMAL,
  weightLow: p?.weightLow ?? WEIGHT_DEFAULTS.LOW,
});

/** Off for the whole company? Read as the server reads it (an old stored "false" is off too). */
const companyCarryForwardOff = (settings: ApiSetting[] | undefined) => {
  const value = (Array.isArray(settings) ? settings : []).find((s) => s.key === 'carryForward.enabled')?.value;
  return value === false || value === 'false' || value === 0;
};

/** The changes worth sending for an existing project (the code never changes). */
function changes(before: Draft, after: Draft): Partial<NewProjectInput> {
  const patch: Partial<NewProjectInput> = {};
  if (after.name.trim() !== before.name.trim()) patch.name = after.name.trim();
  if (after.number.trim() !== before.number.trim()) patch.number = after.number.trim() || null;
  if (after.clientName.trim() !== before.clientName.trim()) patch.clientName = after.clientName.trim();
  if (after.description.trim() !== before.description.trim()) patch.description = after.description.trim();
  if (after.status !== before.status) patch.status = after.status;
  if (after.priority !== before.priority) patch.priority = after.priority;
  if (after.ownerId !== before.ownerId) patch.ownerId = after.ownerId || null;
  if (after.color.toUpperCase() !== before.color.toUpperCase()) patch.color = after.color;
  if (after.icon !== before.icon) patch.icon = after.icon;
  if (after.carryForward !== before.carryForward) patch.carryForward = after.carryForward;
  if (after.defaultDueToday !== before.defaultDueToday) patch.defaultDueToday = after.defaultDueToday;
  if (after.newTasksNeedApproval !== before.newTasksNeedApproval) patch.newTasksNeedApproval = after.newTasksNeedApproval;
  if (after.completionMode !== before.completionMode) patch.completionMode = after.completionMode;
  for (const { key } of WEIGHT_FIELDS) if (after[key] !== before[key]) patch[key] = after[key];
  return patch;
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** The server's refusals of a project's companies: its words go under the Companies field. */
const COMPANY_REFUSALS = new Set(['NO_COMPANY', 'NOT_YOUR_COMPANY', 'COMPANY_ARCHIVED', 'WOULD_LOSE_ACCESS']);
const companyRefusal = (err: unknown): string | null => (err instanceof ApiError && COMPANY_REFUSALS.has(err.code) && err.message ? err.message : null);
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
const lockedTitle = (name: string) => t('Only an administrator or a member of {name} can change this.', { name });

const reason = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));

function Label({ htmlFor, required, optional, children }: { htmlFor: string; required?: boolean; optional?: boolean; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 flex items-baseline gap-1.5 text-sm font-semibold text-ink">
      {children}
      {required ? <span aria-hidden="true" className="text-danger">*</span> : null}
      {optional ? <span className="text-xs font-normal text-ink-2">{t('(optional)')}</span> : null}
    </label>
  );
}

const input = (bad: boolean) =>
  `w-full rounded-xl border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none transition-colors placeholder:text-ink-3 focus:ring-2 ${TOUCH_TALL} ${
    bad ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-line focus:border-brand focus:ring-brand/20'
  }`;

/**
 * Create or edit a project: its look (icon and colour, or a cropped picture), name and code,
 * client, description, status, priority and owner, and how its tasks behave (carry-forward, due
 * today). A new project also gets its team here: whoever creates it owns it unless they pick
 * someone else, and an employee who creates one is on its team as a manager either way. Saving
 * shows progress and can't be sent twice; what was typed stays after an error; closing with
 * changes asks first. A new project can start from a template (`templateId` picks one to begin
 * with): its board and tasks, from a start day, with people chosen for its roles — one request.
 */
export function ProjectFormDialog({ project, onClose, onSaved, templateId }: { project?: ApiProject | null; onClose: () => void; onSaved?: (p: ApiProject) => void; templateId?: string | null }) {
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.user?.id ?? '');
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const timeZone = useCompanyTimeZone();
  const today = todayKey(timeZone);
  // New projects only: the template it starts from, its start day and who fills each role.
  const [template, setTemplate] = useState<TemplateChoice | null>(() => (templateId && !project ? { id: templateId, startDate: today, roles: {} } : null));
  const planQ = useTemplatePlan(template);
  const openedWith = useRef(JSON.stringify(template));
  // After "create" succeeds but its picture doesn't, the dialog carries on editing the new project.
  const [saved, setSaved] = useState<ApiProject | null>(project ?? null);
  const editing = !!saved;
  const [initial, setInitial] = useState<Draft>(() => draftOf(project, me));
  const [draft, setDraft] = useState<Draft>(() => draftOf(project, me));
  // New projects only: the people put on its team at once (the Team tab runs it afterwards).
  const [teamIds, setTeamIds] = useState<string[]>([]);
  // companies: the project's companies as chosen here, main first (null: not touched — a new
  // project's default company, or the project's own). The field shows with two or more to choose
  // from, or on a project that already has two or more.
  const myCompanies = useMyCompanies();
  const [companyChoice, setCompanyChoice] = useState<string[] | null>(null);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const savedCompanies = projectCompaniesOf(saved);
  const startCompanies = editing ? savedCompanies.map((c) => c.id) : myCompanies.effective ? [myCompanies.effective.id] : [];
  const companyIds = companyChoice ?? startCompanies;
  const showCompanies = myCompanies.companies.length >= 2 || savedCompanies.length >= 2;
  const companiesChanged = companyChoice !== null && !sameIds(companyChoice, startCompanies);
  const chooseCompanies = (ids: string[]) => {
    setCompanyChoice(ids);
    setCompanyError(null);
  };
  const [image, setImage] = useState<ImageChoice>({ kind: 'keep' });
  const [codeTouched, setCodeTouched] = useState(editing);
  const [errors, setErrors] = useState<{ name?: string; code?: string }>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const busy = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const companiesRef = useRef<HTMLDivElement>(null);
  // A message above a long form (Create is at its foot): brought into view when it appears.
  useEffect(() => {
    if (banner) bannerRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [banner]);
  const ids = { title: useId(), name: useId(), code: useId(), codeNote: useId(), client: useId(), clients: useId(), number: useId(), numberNote: useId(), desc: useId(), owner: useId(), handover: useId(), team: useId(), teamNote: useId(), carryHelp: useId(), carryOff: useId(), dueHelp: useId(), approvalHelp: useId(), completionHelp: useId() };

  const dirty = image.kind !== 'keep' || teamIds.length > 0 || companiesChanged || JSON.stringify(template) !== openedWith.current || JSON.stringify(draft) !== JSON.stringify(initial);
  const requestClose = () => {
    if (busy.current) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  };
  const dialogRef = useDialog(requestClose, { initialFocus: 'field' });

  useEffect(() => () => { if (image.kind === 'new') URL.revokeObjectURL(image.previewUrl); }, [image]);

  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list() });
  const dirQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });
  // The company-wide carry-forward switch (System Settings, which only admins can read). Off there,
  // the project's own switch changes nothing for now: say so (to admins; others aren't told).
  // (System Settings are closed while Manager View is on: not asked then — the form keeps an administrator's
  // other choices, since making a project is work and a project's settings open only where they run it.)
  const settingsAdmin = useEffectiveAdmin();
  const settingsQ = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list(), enabled: isAdmin && settingsAdmin, staleTime: 60_000 });
  const carryOffForCompany = companyCarryForwardOff(settingsQ.data);
  const clients = useMemo(() => {
    const names = new Set<string>();
    for (const p of Array.isArray(projectsQ.data) ? projectsQ.data : []) if (p.clientName?.trim()) names.add(p.clientName.trim());
    return [...names].sort((a, b) => a.localeCompare(b, 'en'));
  }, [projectsQ.data]);
  const directory = useMemo(() => (Array.isArray(dirQ.data) ? dirQ.data : []), [dirQ.data]);
  // companies: on a site with two or more, the owner and the team are people of the project's
  // companies (the server refuses anyone else) — the field's choice, or the one company it goes into.
  // Editing with the companies as they are: the project's own candidates (people of ANY of its companies).
  const { people: candidates, settled: candidatesSettled } = useTeamCandidateState(showCompanies ? companyIds : startCompanies, { projectId: editing && !companiesChanged ? saved!.id : null });
  const people = useMemo<DirectoryUser[]>(() => {
    if (!candidates) return directory;
    const pool: DirectoryUser[] = candidates.map((c) => ({ ...c, active: true }));
    // The current owner and the person creating it stay choosable, as they are.
    for (const id of [initial.ownerId, me]) if (id && !pool.some((u) => u.id === id)) pool.push(...directory.filter((u) => u.id === id));
    return pool;
  }, [candidates, directory, initial.ownerId, me]);
  // A company taken off takes its people off the new team and the template's roles too — once the
  // server has answered for the companies now chosen (not while it is asked again, nor if it failed).
  useEffect(() => {
    if (!candidates || !candidatesSettled) return;
    const may = new Set(people.map((u) => u.id));
    setTeamIds((ids) => (ids.every((id) => may.has(id)) ? ids : ids.filter((id) => may.has(id))));
    setTemplate((t) => {
      if (!t || Object.values(t.roles).every((id) => !id || may.has(id))) return t;
      return { ...t, roles: Object.fromEntries(Object.entries(t.roles).filter(([, id]) => !id || may.has(id))) };
    });
  }, [candidates, candidatesSettled, people]);
  // While the answer isn't in, people already picked keep their names (from the directory).
  const shown = useMemo<DirectoryUser[]>(() => {
    if (!candidates || candidatesSettled) return people;
    const picked = new Set([...teamIds, ...Object.values(template?.roles ?? {})]);
    return [...people, ...directory.filter((u) => picked.has(u.id) && !people.some((p) => p.id === u.id))];
  }, [candidates, candidatesSettled, people, directory, teamIds, template]);
  // An employee's new project always has an owner (them, unless they pick someone else); an admin
  // may leave one without, and anyone may clear an existing project's owner.
  const ownerOptions = useMemo(() => ownerChoices(shown, initial.ownerId, { allowNone: isAdmin || editing }), [shown, initial.ownerId, isAdmin, editing]);
  // The team picker: everyone active — except an employee themselves, who joins as a manager anyway.
  const teamPeople = useMemo(
    () => activePeople(shown).filter((u) => isAdmin || u.id !== me).map((u) => ({ id: u.id, name: personName(u), username: u.username, avatarUrl: u.avatarUrl })),
    [shown, isAdmin, me],
  );
  // Whoever owned it stays on its team as a manager when the owner changes (the server does it, for
  // anyone making the change): say so before saving.
  const previousOwner = editing && initial.ownerId && draft.ownerId !== initial.ownerId ? initial.ownerId : null;
  const previousOwnerName = previousOwner ? personName(directory.find((u) => u.id === previousOwner) ?? { firstName: '', lastName: '', username: t('The previous owner') }) : '';
  const handingOver = previousOwner !== null;
  const statusOptions = (['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', ...(initial.status === 'ARCHIVED' ? ['ARCHIVED'] : [])] as ProjectStatus[]).map((s) => ({
    value: s,
    label: t(projectStatusLabel(s), undefined, 'project'),
    icon: <span className={`h-2.5 w-2.5 rounded-full ${STATUS_DOT[s]}`} />,
  }));
  const priorities = priorityOptions().map((o) => ({ ...o, label: t(o.label) }));

  // Code: suggested from the name until it is typed in; checked as it changes (new projects only).
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const onName = (name: string) => {
    const suggesting = !codeTouched && !editing;
    set({ name, ...(suggesting ? { code: suggestCode(name) } : {}) });
    // A new suggested code replaces any message about the old one.
    if (errors.name || (suggesting && errors.code)) setErrors((e) => ({ ...e, name: undefined, ...(suggesting ? { code: undefined } : {}) }));
  };
  const onCode = (code: string) => {
    setCodeTouched(true);
    set({ code: code.toUpperCase().replace(/\s+/g, '') });
    setErrors((e) => ({ ...e, code: undefined }));
  };
  const formatProblem = draft.code ? codeProblem(draft.code) : null;
  const checkedCode = useDebounced(draft.code, 350);
  const codeQ = useQuery({
    queryKey: ['project-code-check', checkedCode],
    queryFn: () => projectsApi(apiClient).checkCode(checkedCode),
    enabled: !editing && !!checkedCode && !codeProblem(checkedCode),
    staleTime: 10_000,
  });
  const check = !editing && codeQ.data && codeQ.data.code === draft.code ? codeQ.data : null;
  const codeError = errors.code ?? formatProblem ?? (check && !check.available ? t('{code} is already used by another project.', { code: draft.code }) : null);

  const look = { name: draft.name || t('New project'), color: draft.color, icon: draft.icon, imageUrl: image.kind === 'new' ? image.previewUrl : image.kind === 'remove' ? null : saved?.imageUrl ?? null };

  async function uploadPicture(id: string): Promise<ApiProject | null> {
    if (image.kind === 'new') {
      setProgress(0);
      try {
        const ext = image.blob.type === 'image/jpeg' ? 'jpg' : image.blob.type === 'image/webp' ? 'webp' : 'png';
        return await projectsApi(apiClient).uploadImage(id, image.blob, { filename: `project.${ext}`, onProgress: setProgress });
      } finally {
        setProgress(null);
      }
    }
    if (image.kind === 'remove') return projectsApi(apiClient).removeImage(id);
    return null;
  }

  function finish(result: ApiProject) {
    void qc.invalidateQueries({ queryKey: ['projects'] });
    void qc.invalidateQueries({ queryKey: ['project', result.id] });
    // Its team may have changed too (a new team; someone handing it over stays on as a manager).
    void qc.invalidateQueries({ queryKey: ['members', result.id] });
    onSaved?.(result);
    onClose();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    const problems: { name?: string; code?: string } = {};
    if (!draft.name.trim()) problems.name = t('Give the project a name.');
    if (!editing) {
      const p = codeProblem(draft.code);
      if (p) problems.code = p;
      else if (check && !check.available) problems.code = t('{code} is already used by another project.', { code: draft.code });
    }
    setErrors(problems);
    if (problems.name) return nameRef.current?.focus();
    if (problems.code) return codeRef.current?.focus();
    if (showCompanies && companyIds.length === 0) {
      setCompanyError(t('Choose at least one company for this project.'));
      companiesRef.current?.scrollIntoView?.({ block: 'nearest' });
      companiesRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
      return;
    }
    if (!saved && template && !isWholeDate(template.startDate)) {
      setBanner(t('Choose the day the project starts: the template’s due dates count from it.'));
      return;
    }

    busy.current = true;
    setSaving(true);
    setBanner(null);
    setCompanyError(null);
    // A refusal of the companies, in the server's words: under the field (in the banner when it's hidden).
    const refusedCompanies = (err: unknown, sentence: (reason: string) => string) => {
      const words = companyRefusal(err);
      if (!words) return false;
      if (showCompanies) {
        setCompanyError(words);
        companiesRef.current?.scrollIntoView?.({ block: 'nearest' });
      } else setBanner(sentence(words));
      return true;
    };
    try {
      if (!saved) {
        let created: ApiProject;
        try {
          const input = {
            code: draft.code,
            name: draft.name.trim(),
            ...(draft.number.trim() ? { number: draft.number.trim() } : {}),
            ...(draft.clientName.trim() ? { clientName: draft.clientName.trim() } : {}),
            ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
            status: draft.status,
            priority: draft.priority,
            ownerId: draft.ownerId || null,
            ...(teamIds.length ? { memberIds: teamIds } : {}),
            // Left out while the field is hidden: the server puts it in the picked, primary or only company.
            ...(showCompanies ? { companyIds } : {}),
            icon: draft.icon,
            color: draft.color,
            // Only what differs from how every project starts (the server fills in the rest).
            ...(draft.carryForward ? {} : { carryForward: false }),
            ...(draft.defaultDueToday ? { defaultDueToday: true } : {}),
            ...(draft.newTasksNeedApproval ? { newTasksNeedApproval: true } : {}),
            // 1.23.5: by weight, and any default changed from 4/3/2/1.
            ...(draft.completionMode === 'WEIGHT' ? { completionMode: 'WEIGHT' as const } : {}),
            ...Object.fromEntries(WEIGHT_FIELDS.filter(({ key }) => draft[key] !== draftOf()[key]).map(({ key }) => [key, draft[key]])),
          };
          // From a template: the project, its board, its tasks and its team in one request.
          created = template
            ? await templatesApi(apiClient).createProject(template.id, {
                ...input,
                startDate: template.startDate,
                roles: template.roles,
                // The template as the preview showed it: a change since then is refused, not made unseen.
                ...(planQ.data?.template.id === template.id && planQ.data.template.updatedAt ? { expectedUpdatedAt: planQ.data.template.updatedAt } : {}),
              })
            : await projectsApi(apiClient).create(input);
        } catch (err) {
          if (template && err instanceof ApiError && (err.status === 404 || err.code === 'TEMPLATE_CHANGED' || (err.details as { code?: string } | undefined)?.code === 'TEMPLATE_CHANGED')) {
            // The template was deleted or changed meanwhile: show it as it is now.
            // People picked for roles the template still has stay picked.
            void planQ.refetch().then((r) => {
              const still = new Set(err.status === 404 ? [] : (r.data?.template.roles ?? []).map((x) => x.id));
              setTemplate((t) => (t ? { ...t, roles: Object.fromEntries(Object.entries(t.roles).filter(([roleId]) => still.has(roleId))) } : t));
            });
            void qc.invalidateQueries({ queryKey: ['templates', 'projects'] });
            setBanner(err.status === 404 ? t('That template no longer exists. Choose another one, or start a blank project.') : err.message);
          } else if (refusedCompanies(err, (why) => t('Couldn’t create the project. {reason}', { reason: why }))) {
            // Shown at the companies.
          } else if (err instanceof ApiError && err.status === 409) {
            setErrors({ code: err.message || t('{code} is already used by another project.', { code: draft.code }) });
            codeRef.current?.focus();
          } else {
            setBanner(t('Couldn’t create the project. {reason}', { reason: reason(err) }));
          }
          return;
        }
        try {
          finish((await uploadPicture(created.id)) ?? created);
        } catch (err) {
          // The project exists (with its team): keep editing it, with the picture still here to try again.
          setSaved(created);
          setTeamIds([]);
          setCompanyChoice(null);
          setInitial(draftOf(created));
          setDraft(draftOf(created));
          void qc.invalidateQueries({ queryKey: ['projects'] });
          setBanner(t('The project was created, but its picture wasn’t saved: {reason} Try again, or remove the picture and save.', { reason: reason(err) }));
        }
        return;
      }
      const patch: Partial<NewProjectInput> = { ...changes(initial, draft), ...(companiesChanged ? { companyIds } : {}) };
      let result: ApiProject;
      try {
        result = Object.keys(patch).length ? await projectsApi(apiClient).update(saved.id, patch) : saved;
      } catch (err) {
        if (!refusedCompanies(err, (why) => t('Couldn’t save the changes. {reason}', { reason: why }))) setBanner(t('Couldn’t save the changes. {reason}', { reason: reason(err) }));
        return;
      }
      // The details are saved: a retry only sends the picture.
      const detailsSaved = Object.keys(patch).length > 0;
      setSaved(result);
      setInitial(draft);
      setCompanyChoice(null);
      try {
        finish((await uploadPicture(saved.id)) ?? result);
      } catch (err) {
        if (detailsSaved) {
          void qc.invalidateQueries({ queryKey: ['projects'] });
          void qc.invalidateQueries({ queryKey: ['project', saved.id] });
        }
        setBanner(detailsSaved ? t('The other changes were saved, but the picture wasn’t: {reason}', { reason: reason(err) }) : t('Couldn’t save the picture. {reason}', { reason: reason(err) }));
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  // Big form (1.22): 960px and two columns from 1024px — the project itself on the left (template,
  // picture, name, client, companies, description); how it runs on the right (status, owner, team,
  // task rules). One column below, in the order it always had.
  const twoColumns = useTwoColumns();
  const templateField = !editing ? (
    <TemplateStart
      choice={template}
      onChange={setTemplate}
      today={today}
      directory={shown}
      ownerId={draft.ownerId}
      plan={planQ.data}
      planError={planQ.isError}
      onRetry={() => void planQ.refetch()}
    />
  ) : null;
  // Identity: the picture beside the name and code.
  const identityField = (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div className="flex items-center gap-3 sm:flex-col sm:items-center">
        <span role="img" aria-label={t('Project picture preview')} className="inline-flex">
          <ProjectAvatar project={look} size="2xl" />
        </span>
        <button
          type="button"
          onClick={() => setAppearanceOpen((o) => !o)}
          aria-expanded={appearanceOpen}
          className={`rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-brand hover:text-brand ${TOUCH_TALL}`}
        >
          {t('Change icon or image')}
        </button>
      </div>
      {/* Two columns: the narrower column puts the code under the name, so the name reads in full. */}
      <div className={twoColumns ? 'grid min-w-0 flex-1 gap-4' : 'grid min-w-0 flex-1 gap-4 sm:grid-cols-[minmax(0,1fr)_9.5rem]'}>
        <div>
          <Label htmlFor={ids.name} required>{t('Name')}</Label>
          <input
            id={ids.name}
            ref={nameRef}
            value={draft.name}
            onChange={(e) => onName(e.target.value)}
            dir="auto"
            maxLength={NAME_MAX}
            aria-required="true"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${ids.name}-err` : undefined}
            placeholder={t('e.g. Rig Inspection Portal')}
            className={input(!!errors.name)}
          />
          {errors.name ? <p id={`${ids.name}-err`} className="mt-1 text-xs font-medium text-danger">{errors.name}</p> : null}
        </div>
        <div>
          <Label htmlFor={ids.code} required>{t('Code')}</Label>
          <input
            id={ids.code}
            ref={codeRef}
            value={draft.code}
            onChange={(e) => onCode(e.target.value)}
            readOnly={editing}
            maxLength={10}
            autoCapitalize="characters"
            spellCheck={false}
            aria-required="true"
            aria-invalid={codeError ? true : undefined}
            aria-describedby={ids.codeNote}
            placeholder="RIP"
            translate="no"
            className={`${input(!!codeError)} font-mono uppercase tracking-wide ${editing ? 'cursor-not-allowed bg-ground text-ink-2' : ''}`}
          />
          <div id={ids.codeNote} aria-live="polite" className="mt-1 min-h-[1rem] text-xs">
            {editing ? (
              <span className="text-ink-2">{t('Task keys use this code, so it can’t be changed.')}</span>
            ) : codeError ? (
              <span className="font-medium text-danger">
                {codeError}
                {check?.suggestion ? (
                  <>
                    {' '}
                    <button type="button" onClick={() => onCode(check.suggestion!)} className="font-semibold text-brand underline-offset-2 hover:underline">
                      {t('Use {code}', { code: check.suggestion })}
                    </button>
                  </>
                ) : null}
              </span>
            ) : check?.available ? (
              <span className="text-success">{t('{code} is free.', { code: draft.code })}</span>
            ) : draft.code ? (
              <span className="text-ink-2">{t('Task keys look like {key}.', { key: `${draft.code}-12` })}</span>
            ) : (
              <span className="text-ink-2">{t('Suggested from the name — you can change it.')}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
  const appearanceField = appearanceOpen ? (
    <IdentityEditor
      color={draft.color}
      icon={draft.icon}
      hasImage={look.imageUrl !== null}
      onColor={(color) => set({ color })}
      onIcon={(icon) => set({ icon })}
      onImage={(choice) => setImage(choice.kind === 'remove' && image.kind === 'new' && !saved?.imageUrl ? { kind: 'keep' } : choice)}
    />
  ) : null;
  const clientFields = (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <Label htmlFor={ids.client} optional>{t('Client')}</Label>
        <input
          id={ids.client}
          list={ids.clients}
          value={draft.clientName}
          onChange={(e) => set({ clientName: e.target.value })}
          dir="auto"
          maxLength={NAME_MAX}
          placeholder={clients.length ? t('Type or pick a client') : t('e.g. Northwind Trading')}
          className={input(false)}
        />
        <datalist id={ids.clients}>{clients.map((c) => <option key={c} value={c} />)}</datalist>
      </div>
      <div>
        <Label htmlFor={ids.number} optional>{t('Project number')}</Label>
        <input
          id={ids.number}
          value={draft.number}
          onChange={(e) => set({ number: e.target.value })}
          maxLength={PROJECT_NUMBER_MAX}
          spellCheck={false}
          aria-describedby={ids.numberNote}
          placeholder={t('e.g. {example}', { example: 'NWT-2026-014' })}
          className={`${input(false)} font-mono`}
        />
        <p id={ids.numberNote} className="mt-1 text-xs text-ink-2">{t('The client’s job or contract number, if there is one.')}</p>
      </div>
    </div>
  );
  const companiesField = showCompanies ? (
    <div ref={companiesRef}>
      <CompanyChipsField
        value={companyIds}
        onChange={chooseCompanies}
        usable={myCompanies.companies}
        all={[...myCompanies.companies, ...savedCompanies]}
        lockedTitle={lockedTitle}
        unlocked={isAdmin}
        error={companyError}
        disabled={saving}
      />
    </div>
  ) : null;
  const descriptionField = (
    <div>
      <Label htmlFor={ids.desc} optional>{t('Description')}</Label>
      <textarea
        id={ids.desc}
        value={draft.description}
        onChange={(e) => set({ description: e.target.value })}
        dir="auto"
        rows={4}
        maxLength={DESCRIPTION_MAX}
        placeholder={t('What the project is for, its scope and goals')}
        className={`${input(false)} min-h-[6.5rem] resize-y leading-relaxed`}
      />
    </div>
  );
  const statusFields = (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <span className="mb-1.5 block text-sm font-semibold text-ink">{t('Status')}</span>
        <SearchableSelect ariaLabel={t('Status')} options={statusOptions} value={draft.status} onChange={(v) => set({ status: v as ProjectStatus })} />
      </div>
      <div>
        <span className="mb-1.5 block text-sm font-semibold text-ink">{t('Priority')}</span>
        <SearchableSelect ariaLabel={t('Priority')} options={priorities} value={draft.priority} onChange={(v) => set({ priority: v as Priority })} />
      </div>
    </div>
  );
  const ownerField = (
    <div>
      <span className="mb-1.5 flex items-baseline gap-1.5 text-sm font-semibold text-ink">
        {t('Owner')} {isAdmin || editing ? <span className="text-xs font-normal text-ink-2">{t('(optional)')}</span> : null}
      </span>
      <SearchableSelect
        ariaLabel={t('Owner')}
        placeholder={isAdmin || editing ? t('No owner') : t('Choose the owner')}
        options={ownerOptions}
        value={draft.ownerId}
        onChange={(v) => set({ ownerId: v })}
        describedBy={handingOver ? `${ids.owner} ${ids.handover}` : ids.owner}
      />
      <p id={ids.owner} className="mt-1.5 text-xs text-ink-2">
        {t('New tasks in this project are assigned to the owner unless you pick someone else — and anyone can reassign a task later.')}
      </p>
      {handingOver ? (
        <p id={ids.handover} className="mt-1 text-xs font-medium text-ink">
          {previousOwner === me ? t('You’ll stay on the team as a manager, so you can still run it.') : t('{name} stays on the team as a manager.', { name: previousOwnerName })}
        </p>
      ) : null}
    </div>
  );
  const teamField = !editing ? (
    <div>
      <span id={ids.team} className="mb-1.5 flex items-baseline gap-1.5 text-sm font-semibold text-ink">
        {t('Team')} <span className="text-xs font-normal text-ink-2">{t('(optional)')}</span>
      </span>
      <div role="group" aria-labelledby={ids.team} aria-describedby={ids.teamNote}>
        <AssigneeSelect
          people={teamPeople}
          value={teamIds}
          onChange={setTeamIds}
          listLabel={t('Team')}
          addLabel={t('Add people to the team')}
          noPeopleText={t('There’s no one else to add yet')}
          allChosenText={t('Everyone is on the team.')}
          noteId={ids.teamNote}
          note={
            isAdmin
              ? t('The owner joins the team too. You can add or remove people later on the Team tab.')
              : t('You’ll be on the team as a manager, so you can keep running it. The owner joins the team too.')
          }
        />
      </div>
    </div>
  ) : null;
  // How the project's tasks behave: carry-forward and a default due date.
  const tasksField = (
    <fieldset className="rounded-2xl border border-line px-4 pb-1 pt-1">
      <legend className="px-1 text-sm font-semibold text-ink">{t('Tasks')}</legend>
      <div className="flex items-start justify-between gap-4 py-2.5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t('Carry unfinished tasks forward')}</div>
          <p id={ids.carryHelp} className="text-xs text-ink-2">{t('Each night, unfinished tasks on past days move to today’s board.')}</p>
          {carryOffForCompany ? (
            <p id={ids.carryOff} className="mt-1 text-xs font-medium text-warning">{t('Carry-forward is turned off for the whole company in System Settings.')}</p>
          ) : null}
        </div>
        <Toggle
          on={draft.carryForward}
          onChange={() => set({ carryForward: !draft.carryForward })}
          label={t('Carry unfinished tasks forward')}
          describedBy={carryOffForCompany ? `${ids.carryHelp} ${ids.carryOff}` : ids.carryHelp}
        />
      </div>
      <div className="flex items-start justify-between gap-4 border-t border-line py-2.5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t('New tasks are due today')}</div>
          <p id={ids.dueHelp} className="text-xs text-ink-2">{t('A task added without a due date gets today’s date. Dates people choose are kept.')}</p>
        </div>
        <Toggle on={draft.defaultDueToday} onChange={() => set({ defaultDueToday: !draft.defaultDueToday })} label={t('New tasks are due today')} describedBy={ids.dueHelp} />
      </div>
      <div className="flex items-start justify-between gap-4 border-t border-line py-2.5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t('New tasks in this project need approval')}</div>
          <p id={ids.approvalHelp} className="text-xs text-ink-2">{t('Ticks “Needs approval” on new tasks: a project manager must approve each one before it counts as done. It can be changed on any task.')}</p>
        </div>
        <Toggle
          on={draft.newTasksNeedApproval}
          onChange={() => set({ newTasksNeedApproval: !draft.newTasksNeedApproval })}
          label={t('New tasks in this project need approval')}
          describedBy={ids.approvalHelp}
        />
      </div>
      {/* 1.23.5: how its completion is counted — the number of tasks, or their weight (defaults by priority). */}
      <fieldset className="border-t border-line py-2.5" aria-describedby={ids.completionHelp}>
        <legend className="float-start w-full text-sm font-medium text-ink">{t('Count completion by')}</legend>
        <p id={ids.completionHelp} className="clear-start text-xs text-ink-2">
          {t('By weight, a task counts its points (1–10) instead of one each — give milestones and big jobs more. A task without its own weight counts its priority’s default.')}
        </p>
        <div className="mt-2 inline-flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label={t('Count completion by')}>
          {(['COUNT', 'WEIGHT'] as const).map((mode) => (
            <label
              key={mode}
              className={`inline-flex cursor-pointer items-center rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-brand/40 ${TOUCH_TALL} ${
                draft.completionMode === mode ? 'bg-brand text-white' : 'text-ink-2 hover:text-ink'
              }`}
            >
              <input type="radio" name={ids.completionHelp} value={mode} checked={draft.completionMode === mode} onChange={() => set({ completionMode: mode })} className="sr-only" />
              {mode === 'COUNT' ? t('Number of tasks') : t('Weight')}
            </label>
          ))}
        </div>
        {draft.completionMode === 'WEIGHT' ? (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4" role="group" aria-label={t('Default weight by priority')}>
            {WEIGHT_FIELDS.map(({ key, label }) => (
              <div key={key} className="min-w-0">
                <div className="mb-1 text-xs font-medium text-ink-2">{t(label)}</div>
                <SearchableSelect ariaLabel={t('Default weight for {priority} priority', { priority: t(label).toLowerCase() })} options={weightOptions()} value={String(draft[key])} onChange={(v) => set({ [key]: Number(v) } as Partial<Draft>)} />
              </div>
            ))}
          </div>
        ) : null}
      </fieldset>
    </fieldset>
  );

  // 1.24 The project's categories: saved one change at a time (not by this window's Save), so only once it exists.
  const categoriesField = editing ? (
    // Offline app (Task 15): managing categories needs the server (offline copies lack usage counts).
    <NeedsInternetArea>
      <CategoriesEditor projectId={saved!.id} />
    </NeedsInternetArea>
  ) : (
    <p className="rounded-2xl border border-dashed border-line px-4 py-3 text-xs text-ink-2">{t('Categories are added once the project is saved.')}</p>
  );

  // Department Management (20 Dec 2026): its departments, saved on their own like categories (so only once it exists).
  const departmentsField = editing ? <ProjectDepartmentsEditor project={saved!} /> : null;
  // Custom task fields (15 Dec 2026): the project's extra task fields, saved one change at a time like categories.
  const taskFieldsField = editing ? (
    <NeedsInternetArea>
      <TaskFieldsEditor projectId={saved!.id} />
    </NeedsInternetArea>
  ) : null;

  return (
    <ModalPortal>
      <div className={dialogLayer('wide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={requestClose} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={editing ? t('Edit project') : t('New project')}
          className={`keyboard-flow-cramped card relative flex flex-col overflow-hidden shadow-lift animate-scale-in ${dialogPanel('wide')}`}
        >
          <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-3.5 sm:px-6">
            <h2 id={ids.title} className="flex-1 font-display text-xl font-bold text-ink">{editing ? t('Edit project') : t('New project')}</h2>
            <button type="button" onClick={requestClose} aria-label={t('Close')} title={t('Close (Esc)')} className="grid h-10 w-10 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>

          <form onSubmit={(e) => void submit(e)} noValidate className="keyboard-flow-body flex min-h-0 flex-1 flex-col">
            <div className="keyboard-flow-body min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
              {banner ? <p ref={bannerRef} role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{banner}</p> : null}
              {twoColumns ? (
                <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-start gap-6">
                  <div data-form-column="project" className="min-w-0 space-y-5">
                    {templateField}
                    {identityField}
                    {appearanceField}
                    {clientFields}
                    {companiesField}
                    {descriptionField}
                  </div>
                  <div data-form-column="running" className="min-w-0 space-y-5">
                    {statusFields}
                    {ownerField}
                    {teamField}
                    {tasksField}
                    {departmentsField}
                    {categoriesField}
                    {taskFieldsField}
                  </div>
                </div>
              ) : (
                <>
                  {templateField}
                  {identityField}
                  {appearanceField}
                  {clientFields}
                  {companiesField}
                  {descriptionField}
                  {statusFields}
                  {ownerField}
                  {teamField}
                  {tasksField}
                  {departmentsField}
                  {categoriesField}
                  {taskFieldsField}
                </>
              )}
            </div>

            <div className="flex flex-none flex-col gap-2 border-t border-line bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
              {progress !== null ? (
                <div role="progressbar" aria-label={t('Uploading the picture')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} className="h-1 overflow-hidden rounded-full bg-line">
                  <div className="h-full bg-brand transition-[width]" style={{ width: `${Math.max(5, Math.round(progress * 100))}%` }} />
                </div>
              ) : null}
              <div className="flex gap-2 sm:justify-end">
                <button type="button" title={t('Cancel (Esc)')} aria-keyshortcuts="Escape" onClick={requestClose} disabled={saving} className="!min-h-[44px] flex-1 rounded-xl border border-line px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-ground disabled:opacity-50 sm:flex-none">
                  {t('Cancel')}
                </button>
                <Button type="submit" shortcut={editing ? 'save' : 'submit'} showShortcut loading={saving} className="!min-h-[44px] flex-[2] sm:flex-none sm:min-w-[10rem]">
                  {saving ? (editing ? t('Saving…') : t('Creating…')) : editing ? t('Save changes') : t('Create project')}
                </Button>
              </div>
            </div>
          </form>
        </div>
      </div>
      {confirmClose ? (
        <ConfirmDialog title={t('Discard your changes?')} confirmLabel={t('Discard')} keepLabel={t('Keep editing')} onConfirm={() => { setConfirmClose(false); onClose(); }} onClose={() => setConfirmClose(false)}>
          {t('What you entered for this project hasn’t been saved.')}
        </ConfirmDialog>
      ) : null}
    </ModalPortal>
  );
}
