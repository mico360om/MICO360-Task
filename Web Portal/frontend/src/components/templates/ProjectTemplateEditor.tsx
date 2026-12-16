import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import type { Priority } from '../../api/tasks';
import {
  PROJECT_TEMPLATES_KEY,
  templatesApi,
  type ColumnCategory,
  type ProjectTemplate,
  type ProjectTemplateInput,
  type TemplateColumn,
} from '../../api/templates';
import { ApiError } from '../../lib/api-client';
import { STATUS_ORDER } from '../../lib/taskStatus';
import { statusTones } from '../../lib/colour-scheme';
import { statusClass } from '../../lib/colour-classes';
import { stayOnEnter } from '../../lib/enter-key';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { PriorityBadge } from '../ui/PriorityBadge';
import { ChecklistDraftEditor } from '../checklists/ChecklistDraftEditor';
import { draftFromTree, draftToTree, templateChecklists, treeItemCount, treeLeafCount, type ChecklistDraft } from '../../lib/checklist-tree';
import { templateTree } from '../../api/template-checklists';
import { PRIORITIES, priorityLabel } from '../priority-option';
import { checklistItemCount, columnCount, offsetShortWords, offsetWords, roleCount, stageWord, taskCount, TemplateGlyph } from './TemplateCard';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { fmtNumber } from '../../lib/i18n/format';
import { currentLang, t as tx } from '../../lib/i18n';

/** What the server keeps (see the backend's TEMPLATE_LIMITS). */
export const LIMITS = { columns: 20, roles: 30, tasks: 500, roleName: 80, title: 191, description: 20_000, minOffset: -365, maxOffset: 3650, checklistTotal: 5000 };

/** A stage's colour as stored with a template's column: the one scheme's (1.23.8; the website shows the stage's colour whatever is stored). */
const stageColour = (category: ColumnCategory): string => statusTones(category).light.fill;

/** The board a new project gets when nothing else is chosen (the backend's DEFAULT_COLUMNS). */
export const DEFAULT_BOARD: TemplateColumn[] = [
  { name: 'Backlog', category: 'BACKLOG', color: stageColour('BACKLOG') },
  { name: 'To Do', category: 'TODO', color: stageColour('TODO') },
  { name: 'In Progress', category: 'IN_PROGRESS', color: stageColour('IN_PROGRESS') },
  { name: 'Review', category: 'REVIEW', color: stageColour('REVIEW') },
  { name: 'Done', category: 'DONE', color: stageColour('DONE') },
];

interface DraftTask {
  /** This editor's own key for the row (stable while it moves). */
  id: string;
  title: string;
  description: string;
  priority: Priority;
  /** Kept as typed, even out of range (the form says so rather than changing it). */
  dueOffsetDays: number | null;
  roleKey: string | null;
  /** 1.23.3: its checklists, nested (text typed and not added yet is part of them: saved with the rest). */
  checklists: ChecklistDraft;
}

/** A board column with this editor's own (stable) key. */
type DraftColumn = TemplateColumn & { key: string };

export interface Draft {
  name: string;
  description: string;
  columns: DraftColumn[];
  /** `key`: an existing role's id (kept as it is), or a new one's own key. */
  roles: { key: string; name: string }[];
  tasks: DraftTask[];
}

let seq = 0;
const newKey = (prefix: string) => `${prefix}-${++seq}-${Date.now().toString(36)}`;
const columnsOf = (columns: TemplateColumn[]): DraftColumn[] => columns.map((c) => ({ ...c, key: newKey('col') }));

const draftOf = (t?: ProjectTemplate | null): Draft =>
  t
    ? {
        name: t.name,
        description: t.description ?? '',
        columns: columnsOf(t.columns),
        roles: t.roles.map((r) => ({ key: r.id, name: r.name })),
        tasks: t.tasks.map((x) => ({ id: x.id, title: x.title, description: x.description ?? '', priority: x.priority, dueOffsetDays: x.dueOffsetDays, roleKey: x.roleId, checklists: draftFromTree(templateTree(x)) })),
      }
    : { name: '', description: '', columns: columnsOf(DEFAULT_BOARD), roles: [], tasks: [] };

const inRange = (n: number) => n >= LIMITS.minOffset && n <= LIMITS.maxOffset;
const rangeHint = () => tx('Use a number from −{min} to {max}.', { min: Math.abs(LIMITS.minOffset), max: LIMITS.maxOffset });
/** A count with thousands separators ("5,000"). */
const bigNumber = (n: number) => (currentLang() === 'ar' ? fmtNumber(n) : n.toLocaleString('en-US'));

/** Everything wrong with a draft, in plain words (empty when it can be saved). */
export function draftProblems(d: Draft): string[] {
  const out: string[] = [];
  if (!d.name.trim()) out.push(tx('Give the template a name.'));
  d.columns.forEach((c, i) => {
    if (!c.name.trim()) out.push(tx('Column {n} needs a name.', { n: i + 1 }));
  });
  if (!d.columns.some((c) => c.category !== 'DONE')) out.push(tx('The board needs at least one column that isn’t Done, for the tasks to start in.'));
  const seen = new Set<string>();
  d.roles.forEach((r, i) => {
    const n = r.name.trim().toLocaleLowerCase('en');
    if (!n) out.push(tx('Role {n} needs a name.', { n: i + 1 }));
    else if (seen.has(n)) out.push(tx('Two roles are called “{name}”. Give each role its own name.', { name: r.name.trim() }));
    seen.add(n);
  });
  d.tasks.forEach((t, i) => {
    if (!t.title.trim()) out.push(tx('Task {n} needs a title.', { n: i + 1 }));
    if (t.dueOffsetDays !== null && !inRange(t.dueOffsetDays)) {
      out.push(tx('Task {n}: the due day must be from {before} days before the start to {after} days after it.', { n: i + 1, before: Math.abs(LIMITS.minOffset), after: LIMITS.maxOffset }));
    }
  });
  const items = d.tasks.reduce((n, t) => n + treeItemCount(draftToTree(t.checklists)), 0);
  if (items > LIMITS.checklistTotal) {
    out.push(tx('A template holds at most {max} checklist items in all; this one has {count}.', { max: bigNumber(LIMITS.checklistTotal), count: bigNumber(items) }));
  }
  return out;
}

function toInput(d: Draft): ProjectTemplateInput {
  const roleKeys = new Set(d.roles.map((r) => r.key));
  return {
    name: d.name.trim(),
    description: d.description.trim() || null,
    columns: d.columns.map((c) => ({ name: c.name.trim(), category: c.category, color: stageColour(c.category) })),
    roles: d.roles.map((r) => ({ key: r.key, name: r.name.trim() })),
    tasks: d.tasks.map((t) => ({
      title: t.title.trim(),
      description: t.description.trim() || null,
      priority: t.priority,
      dueOffsetDays: t.dueOffsetDays,
      roleKey: t.roleKey && roleKeys.has(t.roleKey) ? t.roleKey : null,
      // With anything typed in an add box and not added yet; titles and nesting kept (1.23.3).
      ...templateChecklists(t.checklists),
    })),
  };
}

const reason = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? tx('The server couldn’t be reached.') : tx('Please try again.'));

const field = 'w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20';
// 36px: above the site's 32px touch rule (index.css, coarse pointers), as the meeting kit's buttons.
const iconButton = 'grid h-9 w-9 flex-none place-items-center rounded-lg text-ink-2 transition-colors hover:bg-ground hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent touch-wide:h-11 touch-wide:w-11';
const ARROW = {
  up: <svg data-arrow="up" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 15l-6-6-6 6" /></svg>,
  down: <svg data-arrow="down" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>,
  close: <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>,
};

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

function Section({ title, aside, help, children, label }: { title: string; aside?: ReactNode; help?: ReactNode; children: ReactNode; label: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-line p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={id} className="font-display text-base font-semibold text-ink">{title}</h3>
        {aside}
      </div>
      {help ? <p className="mb-3 text-xs text-ink-2">{help}</p> : null}
      <div role="group" aria-label={label}>{children}</div>
    </section>
  );
}

type Dir = 'up' | 'down';

/**
 * Create or edit a project template: its name and description, its board, the roles its tasks can
 * name instead of a person, and its standard tasks — each with a title, priority, a due date in days
 * from the project's start (or none), who does it (a role, or the project's owner), a description and
 * a checklist. Tasks show as one line each and open to be edited, so a long template stays easy to
 * read. Columns and tasks move with ↑/↓: focus stays on the moved row's button and the move is
 * announced. Enter in a one-line box doesn't save (Ctrl+Enter does). Saving replaces the template
 * whole; a role kept here keeps its place in projects being made.
 */
export function ProjectTemplateEditor({ templateId, onClose, onSaved }: { templateId: string | null; onClose: () => void; onSaved?: (t: ProjectTemplate) => void }) {
  const qc = useQueryClient();
  const editing = templateId !== null;
  const loadQ = useQuery({ queryKey: ['templates', 'projects', templateId], queryFn: () => templatesApi(apiClient).getProject(templateId!), enabled: editing });
  const [initial, setInitial] = useState<Draft>(() => draftOf(null));
  const [draft, setDraft] = useState<Draft>(() => initial);
  const [loaded, setLoaded] = useState(!editing);
  const [open, setOpen] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [banner, setBanner] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [moved, setMoved] = useState('');
  const busy = useRef(false);
  const titleRefs = useRef(new Map<string, HTMLInputElement>());
  const focusTask = useRef<string | null>(null);
  const moveButtons = useRef(new Map<string, HTMLButtonElement>());
  const refocus = useRef<{ key: string; dir: Dir } | null>(null);
  const ids = { title: useId(), name: useId(), desc: useId() };

  useEffect(() => {
    if (!editing || loaded || !loadQ.data) return;
    const d = draftOf(loadQ.data);
    setInitial(d);
    setDraft(d);
    setLoaded(true);
  }, [editing, loaded, loadQ.data]);

  useEffect(() => {
    if (focusTask.current) {
      titleRefs.current.get(focusTask.current)?.focus();
      focusTask.current = null;
    }
    // After a move: the moved row's same button — or, now that it can't move further that way, the other one.
    if (refocus.current) {
      const { key, dir } = refocus.current;
      refocus.current = null;
      const same = moveButtons.current.get(`${key}:${dir}`);
      (same && !same.disabled ? same : moveButtons.current.get(`${key}:${dir === 'up' ? 'down' : 'up'}`))?.focus();
    }
  });

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const requestClose = () => {
    if (busy.current) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  };
  const dialogRef = useDialog(requestClose);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setTask = (id: string, patch: Partial<DraftTask>) => setDraft((d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
  const setColumn = (key: string, patch: Partial<TemplateColumn>) => setDraft((d) => ({ ...d, columns: d.columns.map((c) => (c.key === key ? { ...c, ...patch } : c)) }));
  const roleName = (key: string | null) => (key ? draft.roles.find((r) => r.key === key)?.name.trim() || null : null);
  const moveRef = (key: string, dir: Dir) => (el: HTMLButtonElement | null) => {
    if (el) moveButtons.current.set(`${key}:${dir}`, el);
    else moveButtons.current.delete(`${key}:${dir}`);
  };
  /** Say where it went (a polite live region; the same words twice still get said). */
  const announce = (text: string) => setMoved((was) => (was === text ? `${text}\u00a0` : text));

  function moveTask(i: number, dir: Dir) {
    const to = dir === 'up' ? i - 1 : i + 1;
    const t = draft.tasks[i]!;
    if (to < 0 || to >= draft.tasks.length) return;
    set({ tasks: move(draft.tasks, i, to) });
    refocus.current = { key: t.id, dir };
    announce(tx('Moved “{name}” to position {at} of {total}.', { name: t.title.trim() || tx('Untitled'), at: to + 1, total: draft.tasks.length }));
  }
  function moveColumn(i: number, dir: Dir) {
    const to = dir === 'up' ? i - 1 : i + 1;
    const c = draft.columns[i]!;
    if (to < 0 || to >= draft.columns.length) return;
    set({ columns: move(draft.columns, i, to) });
    refocus.current = { key: c.key, dir };
    announce(tx('Moved column “{name}” to position {at} of {total}.', { name: c.name.trim() || tx('Untitled'), at: to + 1, total: draft.columns.length }));
  }

  function addTask() {
    const id = newKey('task');
    setDraft((d) => ({ ...d, tasks: [...d.tasks, { id, title: '', description: '', priority: 'NORMAL', dueOffsetDays: null, roleKey: null, checklists: draftFromTree([]) }] }));
    setOpen(id);
    focusTask.current = id;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    const found = draftProblems(draft);
    setProblems(found);
    if (found.length) return;
    busy.current = true;
    setSaving(true);
    setBanner(null);
    try {
      const input = toInput(draft);
      const saved = editing ? await templatesApi(apiClient).updateProjectTemplate(templateId!, input) : await templatesApi(apiClient).createProjectTemplate(input);
      void qc.invalidateQueries({ queryKey: PROJECT_TEMPLATES_KEY });
      void qc.invalidateQueries({ queryKey: ['templates', 'projects', saved.id] });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setBanner(tx('Couldn’t save the template. {reason}', { reason: reason(err) }));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const heading = editing ? tx('Edit project template') : tx('New project template');

  return (
    <ModalPortal>
      <div className={dialogLayer('wide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={requestClose} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={ids.title}
          className={`keyboard-flow-cramped card relative flex flex-col overflow-hidden shadow-lift animate-scale-in ${dialogPanel('wide')}`}
        >
          <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-3.5 sm:px-6">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand/10 text-brand">{TemplateGlyph.project}</span>
            <h2 id={ids.title} className="flex-1 font-display text-xl font-bold text-ink">{heading}</h2>
            <button type="button" onClick={requestClose} aria-label={tx('Close')} title={tx('Close (Esc)')} className="grid h-10 w-10 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11">{ARROW.close}</button>
          </div>
          <p data-testid="move-status" aria-live="polite" className="sr-only">{moved}</p>

          <form onSubmit={(e) => void submit(e)} noValidate className="keyboard-flow-body flex min-h-0 flex-1 flex-col">
            <div className="keyboard-flow-body min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
              {banner ? <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{banner}</p> : null}
              {problems.length ? (
                <div role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">
                  <p className="font-semibold">{tx('Before saving:')}</p>
                  <ul className="mt-1 list-disc ps-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
                </div>
              ) : null}
              {editing && !loaded ? (
                loadQ.isError ? (
                  <p role="alert" className="text-sm text-danger">{tx('Couldn’t load the template.')}{' '}<button type="button" className="font-semibold underline" onClick={() => void loadQ.refetch()}>{tx('Retry')}</button></p>
                ) : (
                  <div className="space-y-3" role="status" aria-label={tx('Loading the template')}><div className="skeleton h-10 rounded-xl" /><div className="skeleton h-40 rounded-xl" /></div>
                )
              ) : (
                <>
                  <div className="grid gap-4">
                    <div>
                      <label htmlFor={ids.name} className="mb-1.5 flex items-baseline gap-1.5 text-sm font-semibold text-ink">{tx('Name')}<span aria-hidden="true" className="text-danger">*</span></label>
                      <input id={ids.name} value={draft.name} onChange={(e) => set({ name: e.target.value })} onKeyDown={stayOnEnter} dir="auto" maxLength={LIMITS.title} aria-required="true" placeholder={tx('e.g. Rig inspection')} className={`${field} h-11`} />
                    </div>
                    <div>
                      <label htmlFor={ids.desc} className="mb-1.5 flex items-baseline gap-1.5 text-sm font-semibold text-ink">{tx('Description')} <span className="text-xs font-normal text-ink-2">{tx('(optional)')}</span></label>
                      <textarea id={ids.desc} value={draft.description} onChange={(e) => set({ description: e.target.value })} dir="auto" rows={2} maxLength={LIMITS.description} placeholder={tx('What kind of project it is for')} className={`${field} resize-y`} />
                    </div>
                  </div>

                  <Section
                    title={tx('Board')}
                    label={tx('Board columns')}
                    help={tx('The columns a project made from this template starts with, first to last. Its tasks start in the first To Do column.')}
                    aside={<span className="text-xs text-ink-3">{columnCount(draft.columns.length)}</span>}
                  >
                    <ol className="flex flex-col gap-2">
                      {draft.columns.map((c, i) => (
                        <li key={c.key} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2 sm:flex-nowrap">
                          {/* 1.23.8 one colour scheme: its stage's colour (no picker). */}
                          <span role="img" aria-label={tx('Column {n}: {stage} colour', { n: i + 1, stage: stageWord(c.category) })} title={tx('{stage} colour', { stage: stageWord(c.category) })} className={`h-8 w-8 flex-none rounded-lg border border-line ${statusClass(c.category).dot}`} />
                          <input aria-label={tx('Column {n} name', { n: i + 1 })} value={c.name} onChange={(e) => setColumn(c.key, { name: e.target.value })} onKeyDown={stayOnEnter} dir="auto" maxLength={LIMITS.title} className={`${field} min-w-0 flex-1 basis-40`} />
                          <select aria-label={tx('Column {n} stage', { n: i + 1 })} value={c.category} onChange={(e) => setColumn(c.key, { category: e.target.value as ColumnCategory })} className={`${field} w-auto flex-none basis-36`}>
                            {STATUS_ORDER.map((cat) => <option key={cat} value={cat}>{stageWord(cat)}</option>)}
                          </select>
                          <div className="ms-auto flex flex-none items-center">
                            <button type="button" ref={moveRef(c.key, 'up')} className={iconButton} disabled={i === 0} onClick={() => moveColumn(i, 'up')} aria-label={tx('Move column {n} up', { n: i + 1 })}>{ARROW.up}</button>
                            <button type="button" ref={moveRef(c.key, 'down')} className={iconButton} disabled={i === draft.columns.length - 1} onClick={() => moveColumn(i, 'down')} aria-label={tx('Move column {n} down', { n: i + 1 })}>{ARROW.down}</button>
                            <button type="button" className={`${iconButton} hover:!bg-danger-soft hover:!text-danger`} disabled={draft.columns.length <= 1} onClick={() => set({ columns: draft.columns.filter((x) => x.key !== c.key) })} aria-label={tx('Remove column {n}: {name}', { n: i + 1, name: c.name })}>{ARROW.close}</button>
                          </div>
                        </li>
                      ))}
                    </ol>
                    {draft.columns.length < LIMITS.columns ? (
                      <button type="button" onClick={() => set({ columns: [...draft.columns, { key: newKey('col'), name: '', category: 'TODO', color: stageColour('TODO') }] })} className="mt-2 inline-flex !min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-brand hover:bg-brand/10">
                        {TemplateGlyph.plus}{tx('Add a column')}
                      </button>
                    ) : null}
                  </Section>

                  {/* Custom task fields: kept from the project it was saved from (read-only here; change them in a project). */}
                  {loadQ.data?.taskFields?.length ? (
                    <Section title={tx('Task fields')} label={tx('Task fields')} help={tx('A project made from this template starts with these task fields. Change them in the project afterwards (Edit project).')}>
                      <p dir="auto" className="text-sm text-ink">{loadQ.data.taskFields.map((f) => f.name).join(currentLang() === 'ar' ? '، ' : ', ')}</p>
                    </Section>
                  ) : null}

                  <Section
                    title={tx('Roles')}
                    label={tx('Roles')}
                    help={tx('Tasks can name a role instead of a person. Whoever makes a project from the template picks who fills each role.')}
                    aside={<span className="text-xs text-ink-3">{roleCount(draft.roles.length)}</span>}
                  >
                    {draft.roles.length ? (
                      <ol className="grid gap-2 sm:grid-cols-2">
                        {draft.roles.map((r, i) => (
                          <li key={r.key} className="flex items-center gap-2">
                            <input aria-label={tx('Role {n} name', { n: i + 1 })} value={r.name} onChange={(e) => set({ roles: draft.roles.map((x) => (x.key === r.key ? { ...x, name: e.target.value } : x)) })} onKeyDown={stayOnEnter} dir="auto" maxLength={LIMITS.roleName} placeholder={tx('e.g. Inspector')} className={`${field} min-w-0 flex-1`} />
                            <button
                              type="button"
                              className={`${iconButton} hover:!bg-danger-soft hover:!text-danger`}
                              onClick={() => setDraft((d) => ({ ...d, roles: d.roles.filter((x) => x.key !== r.key), tasks: d.tasks.map((t) => (t.roleKey === r.key ? { ...t, roleKey: null } : t)) }))}
                              aria-label={tx('Remove role {n}: {name}', { n: i + 1, name: r.name })}
                            >
                              {ARROW.close}
                            </button>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-sm text-ink-3">{tx('No roles: every task goes to the project’s owner unless it is changed afterwards.')}</p>
                    )}
                    {draft.roles.length < LIMITS.roles ? (
                      <button type="button" onClick={() => set({ roles: [...draft.roles, { key: newKey('role'), name: '' }] })} className="mt-2 inline-flex !min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-brand hover:bg-brand/10">
                        {TemplateGlyph.plus}{tx('Add a role')}
                      </button>
                    ) : null}
                  </Section>

                  <Section
                    title={tx('Tasks')}
                    label={tx('Template tasks')}
                    help={tx('Each is due a number of days after the project’s start (0 is the start day). A due day on a day off moves to the next working day.')}
                    aside={<span className="text-xs text-ink-3">{taskCount(draft.tasks.length)}</span>}
                  >
                    {draft.tasks.length ? (
                      <ol aria-label={tx('Tasks')} className="flex flex-col divide-y divide-line rounded-xl border border-line">
                        {draft.tasks.map((t, i) => {
                          const n = i + 1;
                          const label = t.title.trim() || tx('Untitled');
                          const expanded = open === t.id;
                          const items = treeLeafCount(draftToTree(t.checklists));
                          const summary = [offsetShortWords(t.dueOffsetDays), roleName(t.roleKey), items ? checklistItemCount(items) : null].filter(Boolean).join(' · ');
                          return (
                            <li key={t.id} className="p-2">
                              <div className="flex items-center gap-2">
                                <span className="w-7 flex-none text-end text-xs tabular-nums text-ink-3">{n}</span>
                                <div className="min-w-0 flex-1">
                                  <p data-testid="task-title" dir="auto" className={`truncate text-sm font-medium ${t.title.trim() ? 'text-ink' : 'italic text-ink-3'}`}>{label}</p>
                                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-2">
                                    <span dir="auto">{summary}</span>
                                    {t.priority !== 'NORMAL' ? <PriorityBadge priority={t.priority} /> : null}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setOpen(expanded ? null : t.id)}
                                  aria-expanded={expanded}
                                  aria-label={expanded ? tx('Close task {n}: {name}', { n, name: label }) : tx('Edit task {n}: {name}', { n, name: label })}
                                  className="h-9 flex-none rounded-lg border border-line px-2.5 text-xs font-semibold text-ink transition-colors hover:border-brand hover:text-brand"
                                >
                                  {expanded ? tx('Done', undefined, 'finish editing') : tx('Edit')}
                                </button>
                                <button type="button" ref={moveRef(t.id, 'up')} className={iconButton} disabled={i === 0} onClick={() => moveTask(i, 'up')} aria-label={tx('Move task {n} up', { n })}>{ARROW.up}</button>
                                <button type="button" ref={moveRef(t.id, 'down')} className={iconButton} disabled={i === draft.tasks.length - 1} onClick={() => moveTask(i, 'down')} aria-label={tx('Move task {n} down', { n })}>{ARROW.down}</button>
                                <button type="button" className={`${iconButton} hover:!bg-danger-soft hover:!text-danger`} onClick={() => set({ tasks: draft.tasks.filter((x) => x.id !== t.id) })} aria-label={tx('Remove task {n}: {name}', { n, name: label })}>{ARROW.close}</button>
                              </div>
                              {expanded ? (
                                <TaskFields
                                  n={n}
                                  task={t}
                                  roles={draft.roles}
                                  onChange={(patch) => setTask(t.id, patch)}
                                  titleRef={(el) => {
                                    if (el) titleRefs.current.set(t.id, el);
                                    else titleRefs.current.delete(t.id);
                                  }}
                                />
                              ) : null}
                            </li>
                          );
                        })}
                      </ol>
                    ) : (
                      <p className="text-sm text-ink-3">{tx('No tasks yet.')}</p>
                    )}
                    {draft.tasks.length < LIMITS.tasks ? (
                      <button type="button" onClick={addTask} className="mt-2 inline-flex !min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-brand hover:bg-brand/10">
                        {TemplateGlyph.plus}{tx('Add a task')}
                      </button>
                    ) : (
                      <p className="mt-2 text-xs text-ink-2">{tx('A template holds up to {max} tasks.', { max: LIMITS.tasks })}</p>
                    )}
                  </Section>
                </>
              )}
            </div>

            <div className="flex flex-none items-center gap-2 border-t border-line bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:justify-end sm:px-6">
              <button type="button" onClick={requestClose} disabled={saving} className="!min-h-[44px] flex-1 rounded-xl border border-line px-4 text-sm font-semibold text-ink transition-colors hover:bg-ground disabled:opacity-50 sm:flex-none">
                {tx('Cancel')}</button>
              <Button type="submit" shortcut={editing ? 'save' : 'submit'} showShortcut loading={saving} disabled={editing && !loaded} className="!min-h-[44px] flex-[2] sm:flex-none sm:min-w-[10rem]">
                {saving ? tx('Saving…') : editing ? tx('Save template') : tx('Create template')}
              </Button>
            </div>
          </form>
        </div>
      </div>
      {confirmClose ? (
        <ConfirmDialog title={tx('Discard your changes?')} confirmLabel={tx('Discard')} keepLabel={tx('Keep editing')} onConfirm={() => { setConfirmClose(false); onClose(); }} onClose={() => setConfirmClose(false)}>
          {tx('What you changed in this template hasn’t been saved.')}</ConfirmDialog>
      ) : null}
    </ModalPortal>
  );
}

/** "−2" as typed (the minus sign too), else null. */
const parseOffset = (raw: string): number | null => {
  const t = raw.trim().replace(/^[−–]/, '-');
  return /^-?\d{1,6}$/.test(t) ? Number(t) : null;
};

/** One template task opened for editing. */
function TaskFields({ n, task, roles, onChange, titleRef }: { n: number; task: DraftTask; roles: { key: string; name: string }[]; onChange: (patch: Partial<DraftTask>) => void; titleRef: (el: HTMLInputElement | null) => void }) {
  const ids = { title: useId(), priority: useId(), offset: useId(), offsetNote: useId(), offsetErr: useId(), role: useId(), desc: useId() };
  const noDate = task.dueOffsetDays === null;
  // The box keeps what is typed: "-" on its way to "-2" changes nothing yet (and never ticks "No due date").
  const [raw, setRaw] = useState(noDate ? '' : String(task.dueOffsetDays));
  // A change from outside the box (the "No due date" tick) shows the offset it now has.
  useEffect(() => {
    setRaw((r) => (parseOffset(r) === task.dueOffsetDays ? r : task.dueOffsetDays === null ? '' : String(task.dueOffsetDays)));
  }, [task.dueOffsetDays]);
  const outOfRange = task.dueOffsetDays !== null && !inRange(task.dueOffsetDays);

  function typed(value: string) {
    setRaw(value);
    if (!value.trim()) return onChange({ dueOffsetDays: null });
    const parsed = parseOffset(value);
    if (parsed !== null) onChange({ dueOffsetDays: parsed });
  }

  return (
    <fieldset role="group" aria-label={tx('Task {n}', { n })} className="mt-2 grid gap-3 rounded-xl bg-ground/60 p-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <label htmlFor={ids.title} className="mb-1 block text-xs font-semibold text-ink">{tx('Title')}</label>
        <input id={ids.title} ref={titleRef} value={task.title} onChange={(e) => onChange({ title: e.target.value })} onKeyDown={stayOnEnter} dir="auto" maxLength={LIMITS.title} placeholder={tx('What needs to be done?')} className={field} />
      </div>
      <div>
        <span className="mb-1 block text-xs font-semibold text-ink">{tx('Due')}</span>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id={ids.offset}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label={tx('Days after the start')}
            aria-invalid={outOfRange ? true : undefined}
            aria-describedby={outOfRange ? `${ids.offsetErr} ${ids.offsetNote}` : ids.offsetNote}
            placeholder="—"
            value={raw}
            onChange={(e) => typed(e.target.value)}
            onKeyDown={stayOnEnter}
            className={`${field} !w-24 flex-none tabular-nums ${outOfRange ? '!border-danger focus:!ring-danger/20' : ''}`}
          />
          <span className="text-xs text-ink-2">{tx('days after the start')}</span>
          <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs text-ink">
            <input type="checkbox" checked={noDate} onChange={(e) => onChange({ dueOffsetDays: e.target.checked ? null : 0 })} className="h-4 w-4 accent-brand" />
            {tx('No due date')}</label>
        </div>
        {outOfRange ? <p id={ids.offsetErr} className="mt-1 text-xs font-medium text-danger">{rangeHint()}</p> : null}
        <p id={ids.offsetNote} className="mt-1 text-xs text-ink-3">{noDate ? offsetWords(task.dueOffsetDays) : tx('{due}. A negative number is before the start.', { due: offsetWords(task.dueOffsetDays) })}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-2">
        <div>
          <label htmlFor={ids.priority} className="mb-1 block text-xs font-semibold text-ink">{tx('Priority')}</label>
          <select id={ids.priority} value={task.priority} onChange={(e) => onChange({ priority: e.target.value as Priority })} className={field}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{priorityLabel(p)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={ids.role} className="mb-1 block text-xs font-semibold text-ink">{tx('Who does it')}</label>
          <select id={ids.role} value={task.roleKey ?? ''} onChange={(e) => onChange({ roleKey: e.target.value || null })} className={field}>
            <option value="">{tx('The project’s owner')}</option>
            {roles.filter((r) => r.name.trim()).map((r) => <option key={r.key} value={r.key}>{r.name.trim()}</option>)}
          </select>
        </div>
      </div>
      <div className="sm:col-span-2">
        <label htmlFor={ids.desc} className="mb-1 block text-xs font-semibold text-ink">{tx('Description')} <span className="font-normal text-ink-2">{tx('(optional)')}</span></label>
        <textarea id={ids.desc} value={task.description} onChange={(e) => onChange({ description: e.target.value })} dir="auto" rows={3} maxLength={LIMITS.description} className={`${field} resize-y`} />
      </div>
      <div className="sm:col-span-2">
        <span className="mb-1 block text-xs font-semibold text-ink">{tx('Checklists')} <span className="font-normal text-ink-2">{tx('(optional)')}</span></span>
        <ChecklistDraftEditor draft={task.checklists} onChange={(checklists) => onChange({ checklists })} />
      </div>
    </fieldset>
  );
}
