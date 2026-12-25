import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ApiTask, Priority, RecurrenceRule } from '../../api/tasks';
import { statusMeta } from '../../lib/taskStatus';
import { dueInputValue, isTaskLate } from '../../lib/due-display';
import { formatDueDay } from '../../lib/i18n/day-words-l10n';
import { RecurrenceEditor } from '../RecurrenceEditor';
import { Avatar } from '../ui/Avatar';
import { PriorityBadge } from '../ui/PriorityBadge';
import { ComboPicker } from './combo-picker';
import { SaveIndicator, failureMessage, useSaveState } from './save-state';
import { weightChoices } from '../../lib/project-health';
import { OVERDUE_CLASS } from '../../lib/colour-classes';
import { markFound } from '../../lib/useFoundAnchor';
import { GUEST_WORDS } from '../../lib/guest-contacts';
import { AssignModeSwitch, GuestBadge, GuestPicker, guestChipText, type AssignMode } from '../task-form/guest-picker';
import { GuestDetailsDialog, guestChipName, type DrawerGuest } from './guests';
import { NeedsInternetArea } from '../offline/NeedsInternet';
import { SUPER_URGENT_WORDS, useMaySetSuperUrgent } from '../../lib/super-urgent';
import { msg, t } from '../../lib/i18n';
import { tParts } from '../i18n/fill';
import { columnName } from '../../lib/column-words';

export interface DrawerAssignee {
  id: string;
  name: string;
  avatarUrl?: string | null;
}
export interface DrawerStatusColumn {
  id: string;
  name: string;
  category: string;
}
export type FieldPatch = { title?: string; description?: string; priority?: Priority; dueDate?: string | null; weight?: number | null };

const PRIORITIES: Priority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT', 'SUPER_URGENT'];
const PRIORITY_NAME: Record<Priority, string> = { LOW: msg('Low'), NORMAL: msg('Normal'), HIGH: msg('High'), URGENT: msg('Urgent'), SUPER_URGENT: msg('Super Urgent') };
const PRIORITY_DOT: Record<Priority, string> = {
  LOW: 'rgb(var(--c-ink-3))',
  NORMAL: 'rgb(var(--c-info))',
  HIGH: 'rgb(var(--c-warning))',
  URGENT: 'rgb(var(--c-danger))',
  SUPER_URGENT: 'rgb(var(--c-danger))',
};

export const Sparkle = () => (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
    <path d="M12 2l1.6 4.9L18.5 8.5 13.6 10 12 15l-1.6-5L5.5 8.5 10.4 6.9 12 2zM18.5 14l.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8.8-2.4z" />
  </svg>
);

const selectClass =
  'h-10 w-full appearance-none rounded-lg border border-line bg-surface ps-8 pe-8 text-sm text-ink outline-none transition-colors hover:border-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:opacity-60 sm:h-9 touch-wide:h-11';
const Chevron = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-ink-3">
    <path d="m6 9 6 6 6-6" />
  </svg>
);
const Dot = ({ color }: { color: string }) => (
  <span aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full" style={{ background: color }} />
);

/** One labelled property: label on the left (above it on a narrow card), control and its save state. */
function Row({ label, labelFor, children, below }: { label: string; labelFor?: string; children: ReactNode; /** Shown under the label and value at the row's full width (a picker that needs the room). */ below?: ReactNode }) {
  const name = labelFor ? (
    <label htmlFor={labelFor} className="text-xs font-medium text-ink-2">
      {label}
    </label>
  ) : (
    <span className="text-xs font-medium text-ink-2">{label}</span>
  );
  // Label beside the value; when there is too little room for the value (a narrow panel, large text)
  // it moves under its label instead of being squeezed.
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1 py-1.5">
      <div className="w-24 flex-none pt-2.5 sm:pt-2">{name}</div>
      <div className="min-w-[10rem] flex-1">{children}</div>
      {below ? <div className="min-w-0 basis-full">{below}</div> : null}
    </div>
  );
}

function StatusField({ task, columns, onChange }: { task: ApiTask; columns: DrawerStatusColumn[]; onChange?: (columnId: string) => Promise<void | 'cancelled'> | void }) {
  const save = useSaveState();
  const id = useId();
  const [value, setValue] = useState(task.columnId);
  useEffect(() => setValue(task.columnId), [task.columnId]);
  const current = columns.find((c) => c.id === value);
  const meta = statusMeta(current?.category ?? task.columnCategory);
  if (!onChange || columns.length === 0) {
    return (
      <Row label={t('Status')}>
        <span className="inline-flex h-9 items-center gap-2 text-sm text-ink">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: meta.color }} aria-hidden />
          {t(meta.label)}
        </span>
      </Row>
    );
  }
  return (
    <Row label={t('Status')} labelFor={id}>
      <div className="relative">
        <Dot color={meta.color} />
        <select
          id={id}
          aria-label={t('Status')}
          value={value}
          disabled={save.busy}
          onChange={async (e) => {
            const next = e.target.value;
            setValue(next);
            // Cancel in the "Earlier tasks aren’t finished yet" warning: back to the status it has, and no "Saved".
            let cancelled = false;
            const ok = await save.run(async () => {
              cancelled = (await onChange(next)) === 'cancelled';
            });
            if (!ok || cancelled) setValue(task.columnId);
            if (cancelled) save.reset();
          }}
          className={selectClass}
        >
          {columns.map((c) => (
            <option key={c.id} value={c.id}>
              {columnName(c.name)}
            </option>
          ))}
        </select>
        <Chevron />
      </div>
      <SaveIndicator state={save.state} />
    </Row>
  );
}

function PriorityField({
  priority,
  onSave,
  onSuggest,
  maySetSuperUrgent = true,
}: {
  priority: Priority;
  /** SMS alerts: false greys out setting (or, on a Super Urgent task, removing) Super Urgent. */
  maySetSuperUrgent?: boolean;
  onSave?: (p: Priority) => Promise<void> | void;
  onSuggest?: () => Promise<{ priority: Priority; reason: string }>;
}) {
  const save = useSaveState();
  const id = useId();
  const [value, setValue] = useState<Priority>(priority);
  useEffect(() => setValue(priority), [priority]);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState<{ priority: Priority; reason: string } | null>(null);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  async function apply(next: Priority) {
    setValue(next);
    if (!(await save.run(() => onSave?.(next)))) setValue(priority);
  }
  async function suggest() {
    if (!onSuggest || suggesting) return;
    setSuggesting(true);
    setSuggestError(null);
    setSuggestion(null);
    try {
      setSuggestion(await onSuggest());
    } catch (err) {
      setSuggestError(failureMessage(err, t('The AI suggestion failed.')));
    } finally {
      setSuggesting(false);
    }
  }

  if (!onSave) {
    return (
      <Row label={t('Priority')}>
        <div className="flex h-9 items-center">
          <PriorityBadge priority={priority} />
        </div>
      </Row>
    );
  }
  return (
    <Row label={t('Priority')} labelFor={id}>
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Dot color={PRIORITY_DOT[value]} />
          <select id={id} aria-label={t('Priority')} value={value} disabled={save.busy} onChange={(e) => void apply(e.target.value as Priority)} className={selectClass}>
            {PRIORITIES.map((p) => {
              const locked = !maySetSuperUrgent && (priority === 'SUPER_URGENT' ? p !== 'SUPER_URGENT' : p === 'SUPER_URGENT');
              return (
                <option key={p} value={p} disabled={locked} title={locked ? (priority === 'SUPER_URGENT' ? SUPER_URGENT_WORDS.remove : SUPER_URGENT_WORDS.set) : undefined}>
                  {t(PRIORITY_NAME[p])}
                  {locked && p === 'SUPER_URGENT' ? ` (${SUPER_URGENT_WORDS.set.toLowerCase()})` : ''}
                </option>
              );
            })}
          </select>
          <Chevron />
        </div>
        {onSuggest ? (
          <button
            type="button"
            onClick={() => void suggest()}
            disabled={suggesting}
            aria-label={t('Suggest priority with AI')}
            title={t('Suggest a priority with AI')}
            className="inline-flex h-10 flex-none items-center gap-1 rounded-lg border border-line px-2 text-[11px] font-semibold text-brand transition-colors hover:border-brand disabled:opacity-60 sm:h-9 touch-wide:h-11"
          >
            {suggesting ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand/30 border-t-brand" aria-hidden /> : <Sparkle />}
            <span translate="no">AI</span></button>
        ) : null}
      </div>
      {suggestion ? (
        <div className="mt-2 rounded-lg border border-brand/30 bg-brand/5 p-2.5 text-xs">
          <p className="flex items-start gap-1.5 text-ink">
            <span className="mt-px text-brand">
              <Sparkle />
            </span>
            <span>
              {suggestion.priority === value ? (
                <>
                  {tParts(t('AI agrees: {priority} is right.'), { priority: <strong>{t(PRIORITY_NAME[suggestion.priority])}</strong> })}{' '}
                </>
              ) : (
                <>
                  {tParts(t('AI suggests {priority}.'), { priority: <strong>{t(PRIORITY_NAME[suggestion.priority])}</strong> })}{' '}
                </>
              )}
              <span dir="auto" className="text-ink-2">{suggestion.reason}</span>
            </span>
          </p>
          {suggestion.priority === value ? (
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => setSuggestion(null)} className="h-8 rounded-md px-2.5 font-medium text-ink-2 hover:bg-ground touch-wide:h-11">
                {t('OK')}</button>
            </div>
          ) : (
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                aria-label={t('Apply {priority}', { priority: t(PRIORITY_NAME[suggestion.priority]) })}
                onClick={() => {
                  const next = suggestion.priority;
                  setSuggestion(null);
                  void apply(next);
                }}
                className="h-8 rounded-md bg-brand px-2.5 font-semibold text-white hover:bg-brand-2 touch-wide:h-11"
              >
                {t('Apply')}</button>
              <button type="button" onClick={() => setSuggestion(null)} className="h-8 rounded-md px-2.5 text-ink-2 hover:bg-ground touch-wide:h-11">
                {t('Dismiss')}</button>
            </div>
          )}
        </div>
      ) : null}
      {suggestError ? (
        <p role="alert" className="mt-1 rounded-md bg-danger-soft px-2 py-1 text-xs text-danger">
          {suggestError}
        </p>
      ) : null}
      <SaveIndicator state={save.state} />
    </Row>
  );
}

/**
 * 1.23.5: how much the task counts in its project's completion (projects counting by weight): its own
 * 1–10 points, or the project's default for its priority ("Default (3)").
 */
function WeightField({ weight, defaultWeight, onSave }: { weight: number | null; defaultWeight: number; onSave?: (weight: number | null) => Promise<void> | void }) {
  const save = useSaveState();
  const id = useId();
  const stored = weight === null ? '' : String(weight);
  const [value, setValue] = useState(stored);
  useEffect(() => setValue(stored), [stored]);
  const choices = weightChoices(defaultWeight);
  if (!onSave) {
    return (
      <Row label={t('Weight')}>
        <div className="flex h-9 items-center text-sm text-ink">{choices.find((c) => c.value === stored)?.label ?? stored}</div>
      </Row>
    );
  }
  async function apply(next: string) {
    setValue(next);
    if (!(await save.run(() => onSave?.(next ? Number(next) : null)))) setValue(stored);
  }
  return (
    <Row label={t('Weight')} labelFor={id}>
      <div className="relative min-w-0">
        <select id={id} aria-label={t('Weight')} value={value} disabled={save.busy} onChange={(e) => void apply(e.target.value)} className={`${selectClass} !ps-3`}>
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <Chevron />
      </div>
      <SaveIndicator state={save.state} />
    </Row>
  );
}

function DueDateField({ task, timeZone, onSave }: { task: ApiTask; timeZone: string; onSave?: (dueDate: string | null) => Promise<void> | void }) {
  const save = useSaveState();
  const id = useId();
  const stored = dueInputValue(task.dueDate, timeZone);
  const [value, setValue] = useState(stored);
  useEffect(() => setValue(stored), [stored]);
  const overdue = isTaskLate(task, timeZone);

  async function apply(next: string) {
    setValue(next);
    if (!(await save.run(() => onSave?.(next || null)))) setValue(stored);
  }

  if (!onSave) {
    return (
      <Row label={t('Due date')}>
        <span className={`inline-flex h-9 items-center gap-2 text-sm ${overdue ? `font-semibold ${OVERDUE_CLASS.text}` : 'text-ink'}`}>
          {formatDueDay(task.dueDate, timeZone) || t('No due date')}
          {overdue ? <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${OVERDUE_CLASS.chip}`}>{t('Overdue')}</span> : null}
        </span>
      </Row>
    );
  }
  return (
    <Row label={t('Due date')} labelFor={id}>
      <div className="flex items-center gap-1.5">
        <input
          id={id}
          type="date"
          aria-label={t('Due date')}
          aria-invalid={overdue || undefined}
          aria-describedby={overdue ? `${id}-overdue` : undefined}
          value={value}
          disabled={save.busy}
          onChange={(e) => void apply(e.target.value)}
          className={`h-10 min-w-0 flex-1 rounded-lg border bg-surface px-3 text-sm outline-none transition-colors focus:ring-2 sm:h-9 touch-wide:h-11 ${overdue ? `${OVERDUE_CLASS.edge} font-semibold ${OVERDUE_CLASS.text} focus:ring-overdue/20` : 'border-line text-ink hover:border-ink-3 focus:border-brand focus:ring-brand/20'}`}
        />
        {value ? (
          <button
            type="button"
            onClick={() => void apply('')}
            disabled={save.busy}
            aria-label={t('Clear due date')}
            title={t('Clear due date')}
            className="grid h-10 w-10 flex-none place-items-center rounded-lg text-ink-3 transition-colors hover:bg-ground hover:text-danger sm:h-9 sm:w-9 touch-wide:h-11 touch-wide:w-11"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        ) : null}
      </div>
      {overdue ? (
        <p id={`${id}-overdue`} className={`mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${OVERDUE_CLASS.chip}`}>
          {t('Overdue')}</p>
      ) : null}
      <SaveIndicator state={save.state} />
    </Row>
  );
}

function RepeatField({ task, timeZone, onSet }: { task: ApiTask; timeZone: string; onSet: (rule: RecurrenceRule | null) => Promise<void> | void }) {
  const save = useSaveState();
  return (
    <Row label={t('Repeat')}>
      {!task.recurrenceNextId ? (
        // Offline app (fix round 1): the repeat is saved on the server only.
        <NeedsInternetArea>
        <RecurrenceEditor
          compact
          // A check (a task with an inspection form) is made on each date, done or not.
          kind={task.inspectionFormId ? 'check' : 'task'}
          value={task.recurrenceRule ?? null}
          onChange={(rule) => void save.run(() => onSet(rule))}
          dueDate={dueInputValue(task.dueDate, timeZone)}
        />
        </NeedsInternetArea>
      ) : (
        // Repeating an earlier copy would start a second, parallel series.
        <p className="pt-2 text-xs text-ink-2">{t('An earlier copy of a repeating series — change the repeat on its newest copy.')}</p>
      )}
      <SaveIndicator state={save.state} />
    </Row>
  );
}

const NO_GUESTS: DrawerGuest[] = [];

/**
 * Who is on the task (1.24 "Assigned"): its team members, then its guests ("Ahmed Al Harthy · Acme ·
 * Guest" — open for their details). Add assignee picks an "Internal user" from the project's team or,
 * with the switch, a "Guest" from the company's guest list (or a new one). Taking off the last team
 * member of a task with guests is refused by the server, whose reason is shown.
 */
function AssigneesField({
  assignees,
  assignable,
  onAssign,
  onUnassign,
  guests = NO_GUESTS,
  projectId,
  onAddGuest,
  onRemoveGuest,
  onSetGuestNote,
  onRemind,
  remindUnavailable,
}: {
  assignees: DrawerAssignee[];
  assignable: DrawerAssignee[];
  /** Send reminder (20 Dec 2026): opens the reminder dialog (absent: not on the task, or no one else assigned). */
  onRemind?: () => void;
  remindUnavailable?: string | null;
  onAssign?: (userId: string) => Promise<void> | void;
  onUnassign?: (userId: string) => Promise<void> | void;
  guests?: DrawerGuest[];
  /** The task's project: its company's guest list is searched. */
  projectId?: string;
  onAddGuest?: (guestId: string) => Promise<void> | void;
  onRemoveGuest?: (guestId: string) => Promise<void> | void;
  onSetGuestNote?: (guestId: string, note: string | null) => Promise<void> | void;
}) {
  const save = useSaveState();
  const [picking, setPicking] = useState(false);
  const [mode, setMode] = useState<AssignMode>('internal');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const assigned = new Set(assignees.map((a) => a.id));
  const q = query.trim().toLowerCase();
  const matches = assignable.filter((u) => !assigned.has(u.id) && (!q || u.name.toLowerCase().includes(q)));
  const canGuest = Boolean(onAddGuest && projectId);
  const canAdd = Boolean(onAssign || canGuest);
  const open = shown ? (guests.find((g) => g.guestId === shown) ?? null) : null;
  // 1.23.6: a search result opened this task at one of its contacts — now a guest (…&contact=<id>):
  // it comes into view, marked (once).
  const marked = useRef<string | null>(null);
  useEffect(() => {
    const named = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('contact');
    if (!named || marked.current === named) return;
    const chip = listRef.current?.querySelector(`[data-contact-id="${CSS.escape(named)}"]`);
    if (chip) {
      marked.current = named;
      markFound(chip);
    }
  }, [guests]);
  const closePicker = () => {
    setPicking(false);
    setQuery('');
    setMode('internal');
  };
  const pickingBox =
    picking && canAdd ? (
      <div className="mt-1 flex flex-col gap-2 rounded-lg border border-line bg-ground/50 p-2">
        {canGuest ? <AssignModeSwitch mode={mode} onChange={setMode} /> : null}
        {mode === 'guest' && canGuest ? (
          // Offline app (fix round 1): adding a guest needs the server.
          <NeedsInternetArea>
            <GuestPicker projectId={projectId!} exclude={guests.map((g) => g.guestId)} alwaysOpen onClose={closePicker} onPick={(g) => void save.run(() => onAddGuest!(g.id))} />
          </NeedsInternetArea>
        ) : onAssign ? (
          <ComboPicker
            label={t('Find a teammate')}
            placeholder={t('Search by name…')}
            query={query}
            onQuery={setQuery}
            alwaysOpen
            autoFocus
            options={matches.map((u) => ({ id: u.id, label: u.name, lead: <span aria-hidden="true" className="flex"><Avatar name={u.name} size="sm" src={u.avatarUrl} /></span> }))}
            emptyText={assignable.length === assigned.size ? t('Everyone on the project is assigned.') : t('No teammate matches.')}
            onPick={(userId) => {
              setQuery('');
              void save.run(() => onAssign(userId));
            }}
            onClose={() => setPicking(false)}
          />
        ) : null}
        <button type="button" onClick={closePicker} className="h-8 self-start rounded-md px-2 text-xs font-medium text-ink-2 hover:bg-ground touch-wide:h-11">
          {t('Done')}</button>
      </div>
    ) : null;
  return (
    <Row label={t('Assigned', undefined, 'people')} below={pickingBox}>
      {assignees.length === 0 ? <p className="pt-2 text-sm text-ink-3 sm:pt-1.5">{t('Unassigned')}</p> : null}
      {assignees.length > 0 || guests.length > 0 ? (
        <ul ref={listRef} aria-label={t('Assigned', undefined, 'people')} className="flex flex-wrap items-center gap-1.5 pt-1">
          {assignees.map((a) => (
            <li key={a.id} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-surface py-0.5 ps-0.5 pe-1 text-xs text-ink">
              <Avatar name={a.name} size="sm" src={a.avatarUrl} />
              <span dir="auto" className="truncate">
                {a.name}
              </span>
              {onUnassign ? (
                <button
                  type="button"
                  onClick={() => void save.run(() => onUnassign(a.id))}
                  aria-label={t('Remove {name}', { name: a.name })}
                  title={t('Remove {name}', { name: a.name })}
                  className="grid h-7 w-7 flex-none place-items-center rounded-full text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger sm:h-5 sm:w-5 touch-wide:h-11 touch-wide:w-11 touch-wide:-my-2 touch-wide:-me-2.5"
                >
                  ×
                </button>
              ) : null}
            </li>
          ))}
          {guests.map((g) => (
            <li key={g.guestId} className="inline-flex max-w-full">
              <button
                type="button"
                data-contact-id={g.linkId}
                onClick={() => setShown(g.guestId)}
                aria-label={guestChipName(g)}
                aria-haspopup="dialog"
                title={g.retired ? `${guestChipText(g)} (${GUEST_WORDS.retired})` : guestChipText(g)}
                className="inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full border border-dashed border-line bg-surface py-0.5 pe-1.5 ps-2.5 text-xs text-ink transition-colors hover:border-brand touch-wide:!min-h-11"
              >
                <span dir="auto" className="min-w-0 truncate">
                  {guestChipText(g)}
                </span>
                <GuestBadge />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {canAdd && !picking ? (
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="mt-1.5 inline-flex h-8 items-center gap-1 rounded-full border border-dashed border-line px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-brand hover:text-brand sm:h-7 touch-wide:h-11"
        >
          <span aria-hidden="true">+</span> {t('Add assignee')}
        </button>
      ) : null}
      {onRemind ? (
        <button
          type="button"
          data-send-reminder-button
          onClick={remindUnavailable ? undefined : onRemind}
          aria-disabled={remindUnavailable ? 'true' : undefined}
          title={remindUnavailable ?? t('Remind the people assigned now, by email or SMS')}
          data-needs-internet={remindUnavailable ? '' : undefined}
          className={`mt-1.5 ms-1.5 inline-flex h-8 items-center gap-1 rounded-full border border-line px-2.5 text-xs font-medium transition-colors sm:h-7 touch-wide:h-11 ${remindUnavailable ? 'cursor-default text-ink-3' : 'text-ink-2 hover:border-brand hover:text-brand'}`}
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
          </svg>
          {t('Send reminder')}
        </button>
      ) : null}
      <SaveIndicator state={save.state} />
      {open ? (
        <GuestDetailsDialog
          key={open.guestId}
          guest={open}
          onClose={() => setShown(null)}
          onSetNote={onSetGuestNote ? (note) => onSetGuestNote(open.guestId, note) : undefined}
          onRemove={onRemoveGuest ? () => onRemoveGuest(open.guestId) : undefined}
        />
      ) : null}
    </Row>
  );
}

/** The task's properties card: status, priority, due date, repeat and who is on it (team and guests), each saved as it changes. */
export function PropertiesPanel({
  task,
  timeZone,
  statusColumns,
  onChangeStatus,
  onSaveField,
  onSuggestPriority,
  onSetRecurrence,
  assignees,
  assignableUsers,
  onAssignUser,
  onUnassignUser,
  inSeries,
  scope,
  onScope,
  weightDefaults,
  guests,
  onAddGuest,
  onRemoveGuest,
  onSetGuestNote,
  onRemind,
  remindUnavailable,
}: {
  task: ApiTask;
  timeZone: string;
  statusColumns: DrawerStatusColumn[];
  onChangeStatus?: (columnId: string) => Promise<void | 'cancelled'> | void;
  onSaveField?: (patch: FieldPatch) => Promise<void> | void;
  onSuggestPriority?: () => Promise<{ priority: Priority; reason: string }>;
  onSetRecurrence?: (rule: RecurrenceRule | null) => Promise<void> | void;
  assignees?: DrawerAssignee[];
  assignableUsers: DrawerAssignee[];
  onAssignUser?: (userId: string) => Promise<void> | void;
  onUnassignUser?: (userId: string) => Promise<void> | void;
  inSeries: boolean;
  scope: 'one' | 'series';
  onScope: (scope: 'one' | 'series') => void;
  /** 1.23.5: its project counts completion by weight — its defaults by priority (absent: no Weight field). */
  weightDefaults?: Record<Priority, number> | null;
  /** 1.24: its guests (shown under Assigned, after the team) and how they are changed. */
  guests?: DrawerGuest[];
  onAddGuest?: (guestId: string) => Promise<void> | void;
  onRemoveGuest?: (guestId: string) => Promise<void> | void;
  onSetGuestNote?: (guestId: string, note: string | null) => Promise<void> | void;
  /** Send reminder (20 Dec 2026): the button beside Assigned. */
  onRemind?: () => void;
  remindUnavailable?: string | null;
}) {
  const maySetSuperUrgent = useMaySetSuperUrgent();
  return (
    <section aria-labelledby="task-props-heading" className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
      <h3 id="task-props-heading" className="eyebrow mb-1">
        {t('Details')}</h3>
      {inSeries && onSaveField ? (
        <fieldset className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-ground/60 px-2.5 py-2 text-xs">
          <legend className="sr-only">{t('Apply edits to')}</legend>
          <span aria-hidden="true" className="font-medium text-ink-2">
            {t('Edits apply to')}</span>
          {(['one', 'series'] as const).map((s) => (
            <label key={s} className="inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 text-ink touch-wide:min-h-11">
              <input type="radio" name="task-edit-scope" checked={scope === s} onChange={() => onScope(s)} className="accent-brand" />
              {s === 'one' ? t('This task') : t('Entire series')}
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="divide-y divide-line/60">
        <StatusField task={task} columns={statusColumns} onChange={onChangeStatus} />
        <PriorityField priority={task.priority} maySetSuperUrgent={maySetSuperUrgent(task.projectId)} onSave={onSaveField ? (priority) => onSaveField({ priority }) : undefined} onSuggest={onSaveField ? onSuggestPriority : undefined} />
        {weightDefaults ? <WeightField weight={task.weight ?? null} defaultWeight={weightDefaults[task.priority]} onSave={onSaveField ? (weight) => onSaveField({ weight }) : undefined} /> : null}
        <DueDateField task={task} timeZone={timeZone} onSave={onSaveField ? (dueDate) => onSaveField({ dueDate }) : undefined} />
        {onSetRecurrence ? <RepeatField task={task} timeZone={timeZone} onSet={onSetRecurrence} /> : null}
        {assignees || guests?.length ? (
          <AssigneesField
            assignees={assignees ?? []}
            assignable={assignableUsers}
            onAssign={onAssignUser}
            onUnassign={onUnassignUser}
            guests={guests}
            projectId={task.projectId}
            onAddGuest={onAddGuest}
            onRemoveGuest={onRemoveGuest}
            onSetGuestNote={onSetGuestNote}
            onRemind={onRemind}
            remindUnavailable={remindUnavailable}
          />
        ) : null}
      </div>
    </section>
  );
}
