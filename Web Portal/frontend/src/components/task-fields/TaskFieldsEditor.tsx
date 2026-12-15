import { useId, useState, type KeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { projectsApi } from '../../api/projects';
import { taskFieldsApi, type ApiTaskField, type TaskFieldInput } from '../../api/task-fields';
import { ApiError } from '../../lib/api-client';
import {
  DEFAULT_CURRENCY,
  FIELD_WORDS,
  FIELD_HELP_MAX,
  FIELD_NAME_MAX,
  MAX_CARD_FIELDS,
  MAX_DROPDOWN_OPTIONS,
  MAX_PROJECT_FIELDS,
  TASK_FIELD_TYPES,
  TASK_FIELD_TYPE_LABELS,
  type TaskFieldType,
} from '../../lib/task-fields';
import { TOUCH_SQUARE, TOUCH_TALL } from '../../lib/touch';
import { projectTaskFieldsKey, useProjectTaskFields } from '../../lib/useProjectTaskFields';
import { ConfirmDialog } from '../ui/ConfirmDialog';

/** The task views whose rows carry field values (read again after a change to the list). */
const TASK_VIEWS = new Set(['task', 'tasks', 'board', 'project-tasks', 'my-tasks', 'calendar', 'search']);
const ROW_BUTTON = `rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 ${TOUCH_TALL}`;
const BOX = `w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 ${TOUCH_TALL}`;

/** The server's words for a refused change, else a plain retry line. */
function problemOf(err: unknown): string {
  if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message && !/^Request failed/.test(err.message)) return err.message;
  if (err instanceof TypeError) return 'The server couldn’t be reached. Please try again.';
  return 'Couldn’t save that. Please try again.';
}

interface Draft {
  name: string;
  type: TaskFieldType;
  options: string;
  currency: string;
  helpText: string;
  required: boolean;
  showOnCard: boolean;
  clientVisible: boolean;
}
const blank: Draft = { name: '', type: 'TEXT', options: '', currency: DEFAULT_CURRENCY, helpText: '', required: false, showOnCard: false, clientVisible: false };
const draftOf = (f: ApiTaskField): Draft => ({
  name: f.name,
  type: f.type,
  options: (f.options ?? []).map((o) => o.label).join('\n'),
  currency: f.currency ?? DEFAULT_CURRENCY,
  helpText: f.helpText ?? '',
  required: f.required,
  showOnCard: f.showOnCard,
  clientVisible: f.clientVisible,
});

/** What is sent: the dropdown's options keep their ids where the label is unchanged in place (a rename keeps tasks' values). */
function inputOf(d: Draft, was?: ApiTaskField): TaskFieldInput {
  const lines = d.options.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const old = was?.options ?? [];
  return {
    name: d.name.trim(),
    ...(was ? {} : { type: d.type }),
    ...(d.type === 'DROPDOWN'
      ? { options: lines.map((label, i) => ({ id: old.find((o) => o.label === label)?.id ?? (lines.length === old.length ? old[i]?.id : undefined), label })) }
      : {}),
    ...(d.type === 'MONEY' ? { currency: d.currency.trim().toUpperCase() || DEFAULT_CURRENCY } : {}),
    helpText: d.helpText.trim() || null,
    required: d.required,
    showOnCard: d.showOnCard,
    clientVisible: d.clientVisible,
  };
}

function Check({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`flex items-start gap-2 text-sm text-ink ${TOUCH_TALL}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 flex-none accent-[var(--color-brand)]" />
      <span>
        {label}
        {hint ? <span className="block text-xs text-ink-2">{hint}</span> : null}
      </span>
    </label>
  );
}

/** Add or change one field: its name, type (fixed once made), options or currency, help and switches. */
function FieldForm({ initial, editing, cardsLeft, onSave, onCancel }: { initial: Draft; editing?: ApiTaskField; cardsLeft: boolean; onSave: (d: Draft) => Promise<boolean>; onCancel?: () => void }) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ids = { name: useId(), type: useId(), options: useId(), currency: useId(), help: useId() };
  const set = (p: Partial<Draft>) => {
    setD((x) => ({ ...x, ...p }));
    setProblem(null);
  };
  const optionCount = d.options.split(/\r?\n/).filter((l) => l.trim()).length;
  async function save() {
    if (!d.name.trim()) return setProblem('Give the field a name.');
    if (d.type === 'DROPDOWN' && optionCount === 0) return setProblem('A dropdown needs at least one option.');
    if (d.type === 'DROPDOWN' && optionCount > MAX_DROPDOWN_OPTIONS) return setProblem(`A dropdown can have up to ${MAX_DROPDOWN_OPTIONS} options.`);
    setBusy(true);
    const ok = await onSave(d);
    setBusy(false);
    if (ok && !editing) setD(blank);
  }
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'text') {
      e.preventDefault();
      void save();
    }
  };
  return (
    // data-shortcut-form: Ctrl+S / Ctrl+Enter in here saves this field (its own button), not the project form around it.
    <div onKeyDown={keys} data-shortcut-form className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label htmlFor={ids.name} className="text-xs font-medium text-ink-2">Field name</label>
          <input id={ids.name} type="text" value={d.name} maxLength={FIELD_NAME_MAX} placeholder="e.g. Site, Cost or PO number" onChange={(e) => set({ name: e.target.value })} className={BOX} />
        </div>
        <div>
          <label htmlFor={ids.type} className="text-xs font-medium text-ink-2">Type</label>
          <select id={ids.type} value={d.type} disabled={!!editing} onChange={(e) => set({ type: e.target.value as TaskFieldType })} className={BOX}>
            {TASK_FIELD_TYPES.map((t) => (
              <option key={t} value={t}>{TASK_FIELD_TYPE_LABELS[t]}</option>
            ))}
          </select>
          {editing ? <p className="mt-0.5 text-xs text-ink-3">A field’s type can’t change once it’s made.</p> : null}
        </div>
      </div>
      {d.type === 'DROPDOWN' ? (
        <div>
          <label htmlFor={ids.options} className="text-xs font-medium text-ink-2">Options, one a line, in order</label>
          <textarea id={ids.options} rows={4} value={d.options} onChange={(e) => set({ options: e.target.value })} className={`${BOX} py-2`} />
          <p className="text-xs text-ink-3">{optionCount} of {MAX_DROPDOWN_OPTIONS}. Renaming an option changes it on every task that has it.</p>
        </div>
      ) : null}
      {d.type === 'MONEY' ? (
        <div className="max-w-[10rem]">
          <label htmlFor={ids.currency} className="text-xs font-medium text-ink-2">Currency</label>
          <input id={ids.currency} type="text" value={d.currency} maxLength={3} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} className={`${BOX} uppercase`} />
        </div>
      ) : null}
      <div>
        <label htmlFor={ids.help} className="text-xs font-medium text-ink-2">Help text (optional)</label>
        <input id={ids.help} type="text" value={d.helpText} maxLength={FIELD_HELP_MAX} placeholder="Shown under the field on the task form" onChange={(e) => set({ helpText: e.target.value })} className={BOX} />
      </div>
      <div className="grid gap-1 sm:grid-cols-3">
        <Check label="Required" hint="Asked for when a task is saved on the website." checked={d.required} onChange={(required) => set({ required })} />
        <Check
          label="Show on cards"
          hint={!cardsLeft && !d.showOnCard ? `Up to ${MAX_CARD_FIELDS} fields show on cards.` : 'On board cards.'}
          checked={d.showOnCard}
          onChange={(showOnCard) => set({ showOnCard })}
        />
        <Check label="Clients can see" hint="In the Client portal." checked={d.clientVisible} onChange={(clientVisible) => set({ clientVisible })} />
      </div>
      {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" data-shortcut-submit onClick={() => void save()} disabled={busy} className={`rounded-lg bg-brand-gradient px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60 ${TOUCH_TALL}`}>
          {busy ? 'Saving…' : editing ? 'Save field' : 'Add field'}
        </button>
        {onCancel ? (
          <button type="button" onClick={onCancel} className={ROW_BUTTON}>Cancel</button>
        ) : null}
      </div>
    </div>
  );
}

const TYPE_HINT = (f: ApiTaskField) =>
  [TASK_FIELD_TYPE_LABELS[f.type], f.type === 'MONEY' ? f.currency : null, f.type === 'DROPDOWN' ? `${f.options?.length ?? 0} options` : null].filter(Boolean).join(' · ');

/**
 * Custom task fields (15 Dec 2026): a project's own extra task fields (Site, Cost, PO number…), in its Edit window.
 * Admins, Managers and the project's managers add, change, reorder, archive (kept on tasks, not offered), use again,
 * delete (archived ones only, with their values — asked first) and copy fields from another project. Each change
 * saves at once, apart from the window's Save. Everyone else sees the list.
 */
export function TaskFieldsEditor({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const api = taskFieldsApi(apiClient);
  const data = useProjectTaskFields(projectId);
  const fields = data?.fields ?? [];
  const manage = data?.canManage === true;
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ApiTaskField | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copyFrom, setCopyFrom] = useState('');
  const ids = { panel: useId(), heading: useId(), copy: useId() };
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list(), enabled: open && manage, staleTime: 60_000 });
  const others = (Array.isArray(projectsQ.data) ? projectsQ.data : []).filter((p) => p.id !== projectId);
  const live = fields.filter((f) => !f.archived);
  const onCards = live.filter((f) => f.showOnCard).length;

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: projectTaskFieldsKey(projectId) }),
      qc.invalidateQueries({ predicate: (q) => TASK_VIEWS.has(String(q.queryKey[0])) }),
    ]);
  async function change(run: () => Promise<unknown>, done?: string): Promise<boolean> {
    setMessage(null);
    setNote(null);
    try {
      await run();
      if (done) setNote(done);
      return true;
    } catch (err) {
      setMessage(problemOf(err));
      return false;
    } finally {
      void refresh();
    }
  }
  const move = (id: string, by: -1 | 1) => {
    const order = fields.map((f) => f.id);
    const i = order.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    void change(() => api.reorder(projectId, order));
  };
  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const r = await api.remove(projectId, deleting.id);
      const n = r.data.removedValues;
      setNote(`${deleting.name} was deleted${n ? `, with its values on ${n} ${n === 1 ? 'task' : 'tasks'}` : ''}.`);
      setDeleting(null);
    } catch (err) {
      setDeleteError(problemOf(err));
    } finally {
      setDeleteBusy(false);
      void refresh();
    }
  }
  async function copy() {
    if (!copyFrom) return;
    const from = others.find((p) => p.id === copyFrom)?.name ?? 'that project';
    let words = '';
    const ok = await change(async () => {
      const r = await api.copyFrom(projectId, copyFrom);
      words = r.added.length
        ? `Copied ${r.added.length} ${r.added.length === 1 ? 'field' : 'fields'} from ${from}${r.skipped.length ? `; ${r.skipped.join(', ')} ${r.skipped.length === 1 ? 'was' : 'were'} here already` : ''}.`
        : `Nothing to copy: ${from}’s fields are here already.`;
    });
    if (ok) {
      setNote(words);
      setCopyFrom('');
    }
  }

  return (
    <section aria-labelledby={ids.heading} data-task-fields-editor className="rounded-2xl border border-line px-4 py-3">
      <h3 id={ids.heading} className="text-sm font-semibold text-ink">
        <button type="button" aria-expanded={open} aria-controls={ids.panel} onClick={() => setOpen((o) => !o)} className={`-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded-lg px-1 text-left ${TOUCH_TALL}`}>
          <span className="flex-1">
            Task fields
            {live.length > 0 ? <span className="ms-1.5 font-normal text-ink-2">· {live.length}</span> : null}
          </span>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-none text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`}>
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </h3>
      <div id={ids.panel} hidden={!open} className="mt-1 space-y-3">
        <p className="text-xs text-ink-2">Extra fields on this project’s tasks, such as Site, Cost or PO number. They can be searched, filtered and exported to Excel.</p>
        {data === undefined ? (
          <p className="text-sm text-ink-2">Loading…</p>
        ) : data === null ? (
          <p role="alert" className="text-sm text-danger">Couldn’t load the task fields.</p>
        ) : (
          <>
            {manage ? <p className="text-xs font-medium text-ink">Changes to task fields save straight away.</p> : <p className="text-xs text-ink-2">{FIELD_WORDS.notManager}</p>}
            {message ? (
              <p role="alert" className="flex items-start justify-between gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                <span>{message}</span>
                <button type="button" onClick={() => setMessage(null)} aria-label="Dismiss" className={`shrink-0 opacity-80 hover:opacity-100 ${TOUCH_SQUARE}`}>✕</button>
              </p>
            ) : null}
            {note ? <p role="status" className="rounded-lg bg-success-soft px-3 py-2 text-sm text-ink">{note}</p> : null}
            {fields.length === 0 ? (
              <p className="text-sm text-ink-2">No task fields yet.</p>
            ) : (
              <ol aria-label="Task fields, in order" className="flex flex-col gap-1.5">
                {fields.map((f, i) => (
                  <li key={f.id} data-field-name={f.name} data-archived={f.archived ? '' : undefined} className="rounded-xl border border-line bg-surface px-2.5 py-2">
                    {editingId === f.id ? (
                      <FieldForm
                        initial={draftOf(f)}
                        editing={f}
                        cardsLeft={onCards < MAX_CARD_FIELDS || f.showOnCard}
                        onCancel={() => setEditingId(null)}
                        onSave={async (d) => {
                          const ok = await change(() => api.update(projectId, f.id, inputOf(d, f)));
                          if (ok) setEditingId(null);
                          return ok;
                        }}
                      />
                    ) : (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                        <span className={`flex min-w-0 flex-[1_1_10rem] flex-wrap items-baseline gap-x-2 ${f.archived ? 'text-ink-2' : 'text-ink'}`}>
                          <bdi className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{f.name}</bdi>
                          <span className="text-xs text-ink-3">{TYPE_HINT(f)}</span>
                          {f.required ? <span className="rounded bg-ground px-1.5 text-[11px] font-medium text-ink-2">Required</span> : null}
                          {f.showOnCard ? <span className="rounded bg-ground px-1.5 text-[11px] font-medium text-ink-2">On cards</span> : null}
                          {f.clientVisible ? <span className="rounded bg-ground px-1.5 text-[11px] font-medium text-ink-2">Clients can see</span> : null}
                          {f.archived ? <span className="rounded bg-ground px-1.5 text-[11px] font-medium text-ink-2">Archived</span> : null}
                          {manage && f.valueCount !== undefined ? <span className="text-xs text-ink-3">{f.valueCount ? `Filled on ${f.valueCount} ${f.valueCount === 1 ? 'task' : 'tasks'}` : 'Not filled yet'}</span> : null}
                        </span>
                        {manage ? (
                          <span className="flex flex-wrap items-center gap-1">
                            <button type="button" onClick={() => move(f.id, -1)} disabled={i === 0} aria-label={`Move ${f.name} up`} className={ROW_BUTTON}>↑</button>
                            <button type="button" onClick={() => move(f.id, 1)} disabled={i === fields.length - 1} aria-label={`Move ${f.name} down`} className={ROW_BUTTON}>↓</button>
                            {!f.archived ? (
                              <button type="button" onClick={() => setEditingId(f.id)} aria-label={`Edit ${f.name}`} className={ROW_BUTTON}>Edit</button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => void change(() => api.update(projectId, f.id, { archived: !f.archived }), f.archived ? `${f.name} is in use again.` : `${f.name} is archived: kept on tasks, no longer offered.`)}
                              aria-label={f.archived ? `Use ${f.name} again` : `Archive ${f.name}`}
                              className={ROW_BUTTON}
                            >
                              {f.archived ? 'Use again' : 'Archive'}
                            </button>
                            {f.archived ? (
                              <button type="button" onClick={() => { setDeleteError(null); setDeleting(f); }} aria-label={`Delete ${f.name}`} className={`${ROW_BUTTON} hover:text-danger`}>Delete</button>
                            ) : null}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
            {manage && fields.length < MAX_PROJECT_FIELDS && !editingId ? (
              <div role="group" aria-label="Add a task field" className="space-y-2 rounded-xl bg-ground/60 p-3">
                <div className="text-sm font-semibold text-ink">Add a task field</div>
                <FieldForm
                  initial={blank}
                  cardsLeft={onCards < MAX_CARD_FIELDS}
                  onSave={(d) => change(() => api.create(projectId, inputOf(d)), `${d.name.trim()} was added.`)}
                />
              </div>
            ) : manage && fields.length >= MAX_PROJECT_FIELDS ? (
              <p className="text-xs text-ink-2">{FIELD_WORDS.full}</p>
            ) : null}
            {manage && others.length > 0 ? (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1">
                  <label htmlFor={ids.copy} className="text-xs font-medium text-ink-2">Copy fields from another project</label>
                  <select id={ids.copy} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} className={BOX}>
                    <option value="">Choose a project…</option>
                    {others.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <button type="button" onClick={() => void copy()} disabled={!copyFrom} className={ROW_BUTTON}>Copy fields</button>
              </div>
            ) : null}
          </>
        )}
      </div>
      {deleting ? (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          confirmLabel="Delete field and values"
          busy={deleteBusy}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleting(null)}
        >
          {deleting.valueCount
            ? `Its values on ${deleting.valueCount} ${deleting.valueCount === 1 ? 'task' : 'tasks'} are deleted too. This can’t be undone.`
            : 'No task has a value in it. This can’t be undone.'}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
