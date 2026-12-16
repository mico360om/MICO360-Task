import { useState, type ReactNode } from 'react';
import { ModalPortal } from '../ui/ModalPortal';
import { useDialog } from '../../hooks/useDialog';
import type { CalItem } from '../../lib/calendar-model';
import type { CalMeeting } from '../../lib/calendar-meetings';
import type { MoveScope } from '../../lib/calendar-reschedule';
import { recurrenceSummary } from '../../lib/recurrence-summary';
import { ChecklistChip, MeetingChip, PRIORITY_LABEL, STATUS_META, TaskChip, dayLabel, fullDayLabel } from './calendar-ui';
import type { CalendarChecklistItem } from '../../lib/calendar-checklist';
import { ProjectAvatar, type ProjectLook } from '../ProjectAvatar';
import { ApprovalChip } from '../approvals/ApprovalChip';
import { isWaitingForApproval } from '../../lib/approvals';
import { TaskKey } from '../TaskKey';
import { OVERDUE_CLASS } from '../../lib/colour-classes';
import { currentLang, plural, t, t as tx } from '../../lib/i18n';
import { fmtRelative } from '../../lib/i18n/format';

/** The line under a task in a day's list: who has it (its number is the chip before the title, 1.22.3); a repeat not created yet says so. */
const dayMeta = (item: CalItem): string | undefined =>
  [item.kind === 'task' ? null : t('Not created yet'), item.task.assignees?.map((a) => a.name).join(', ')].filter(Boolean).join(' · ') || undefined;

export function Shell({ label, onClose, children, wide = false }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useDialog(onClose, { initialFocus: 'container' });
  return (
    <ModalPortal>
      <div className="above-keyboard fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          tabIndex={-1}
          className={`card relative flex max-h-[min(calc(var(--visible-height)*0.9),44rem)] w-full flex-col overflow-hidden rounded-b-none outline-none animate-scale-in sm:rounded-2xl ${wide ? 'sm:max-w-lg' : 'sm:max-w-md'}`}
        >
          {children}
        </div>
      </div>
    </ModalPortal>
  );
}

export function Header({ title, onClose, sub }: { title: ReactNode; onClose: () => void; sub?: ReactNode }) {
  return (
    <div className="flex flex-none items-start gap-3 border-b border-line px-5 py-4">
      <div className="min-w-0 flex-1">
        <h2 className="font-display text-lg font-bold leading-snug text-ink [overflow-wrap:anywhere]">{title}</h2>
        {sub ? <div className="mt-0.5 text-xs text-ink-2">{sub}</div> : null}
      </div>
      <button type="button" onClick={onClose} aria-label={t('Close')} className="grid h-9 w-9 flex-none place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </button>
    </div>
  );
}

/** Every task due on one day (the filters still apply), and a way to add one there. */
export function DayDialog({ day, items, meetings = [], steps = [], today = '', onOpenStep, colorOf, canDrag, canCreate, onOpen, onAdd, onClose }: {
  day: string;
  items: CalItem[];
  /** The day's meetings (listed first). */
  meetings?: CalMeeting[];
  /** 1.23.3: checklist items due that day (listed last), each opening its task at it. */
  steps?: CalendarChecklistItem[];
  today?: string;
  onOpenStep?: (item: CalendarChecklistItem) => void;
  colorOf: (projectId: string) => string | undefined;
  canDrag: (item: CalItem) => boolean;
  canCreate: boolean;
  onOpen: (item: CalItem) => void;
  onAdd: (day: string) => void;
  onClose: () => void;
}) {
  const label = fullDayLabel(day);
  return (
    <Shell label={label} onClose={onClose}>
      <Header
        title={label}
        sub={
          items.length === 0 && meetings.length === 0 && steps.length === 0
            ? t('Nothing due')
            : [
                meetings.length ? plural(meetings.length, { one: '{count} meeting', other: '{count} meetings' }) : '',
                items.length ? plural(items.length, { one: '{count} task', other: '{count} tasks' }) : '',
                steps.length ? plural(steps.length, { one: '{count} checklist item', other: '{count} checklist items' }) : '',
              ]
                .filter(Boolean)
                .join(' · ')
        }
        onClose={onClose}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
        {items.length === 0 && meetings.length === 0 && steps.length === 0 ? (
          <p className="py-4 text-center text-sm text-ink-2">{canCreate ? t('Nothing is due on this day.') : t('Nothing is due on this day with these filters.')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {meetings.map((m) => (
              <li key={m.key}>
                <MeetingChip meeting={m} color={m.projectId ? colorOf(m.projectId) : undefined} meta={[m.time, m.location].filter(Boolean).join(' · ')} lines={2} />
              </li>
            ))}
            {items.map((item) => (
              <li key={item.key}>
                <TaskChip item={item} color={colorOf(item.task.projectId)} draggable={canDrag(item)} onOpen={onOpen} meta={dayMeta(item)} />
              </li>
            ))}
            {steps.map((s) => (
              <li key={`cl:${s.id}`}>
                <ChecklistChip item={s} late={!s.done && s.dueDate.slice(0, 10) < today} onOpen={(i) => onOpenStep?.(i)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {canCreate ? (
        <div className="flex-none border-t border-line px-5 py-3">
          <button type="button" onClick={() => onAdd(day)} aria-label={t('Add a task on {day}', { day: dayLabel(day) })} className="w-full rounded-xl bg-brand-gradient px-4 py-2.5 text-sm font-semibold text-white shadow-brand">
            {t('+ Add a task on this day')}
          </button>
        </div>
      ) : null}
    </Shell>
  );
}

function ScopeChoice({ value, onChange }: { value: MoveScope; onChange: (v: MoveScope) => void }) {
  const options: { v: MoveScope; label: string; hint: string }[] = [
    { v: 'occurrence', label: t('This occurrence'), hint: t('Only this copy moves; the next ones stay on their days.') },
    { v: 'series', label: t('This and future occurrences'), hint: t('The schedule moves to the new day from here on.') },
  ];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-semibold text-ink">{t('Which occurrences?')}</legend>
      {options.map((o) => (
        <label key={o.v} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${value === o.v ? 'border-brand bg-brand/5' : 'border-line hover:border-brand/50'}`}>
          <input type="radio" name="move-scope" value={o.v} checked={value === o.v} onChange={() => onChange(o.v)} className="mt-1 accent-[rgb(var(--c-brand))]" />
          <span>
            <span className="block text-sm font-medium text-ink">{o.label}</span>
            <span className="block text-xs text-ink-2">{o.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Asked when the newest copy of a repeating task is dropped on another day. */
export function MoveChoiceDialog({ item, to, onMove, onClose }: { item: CalItem; to: string; onMove: (scope: MoveScope) => void; onClose: () => void }) {
  const [scope, setScope] = useState<MoveScope>('occurrence');
  return (
    <Shell label={t('Move a repeating task')} onClose={onClose}>
      <Header title={t('Move a repeating task')} sub={`${item.task.key} · ${t('from {start} to {due}', { start: dayLabel(item.date), due: dayLabel(to) })}`} onClose={onClose} />
      <div className="flex flex-col gap-4 px-5 py-4">
        <p dir="auto" className="text-sm text-ink">{item.task.title}</p>
        <ScopeChoice value={scope} onChange={setScope} />
      </div>
      <div className="flex flex-none flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-ground">{t('Cancel')}</button>
        <button type="button" onClick={() => onMove(scope)} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white">{t('Move')}</button>
      </div>
    </Shell>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3 py-1.5">
      <dt className="text-xs font-semibold uppercase tracking-wide text-ink-2">{label}</dt>
      <dd className="min-w-0 text-sm text-ink">{children}</dd>
    </div>
  );
}

/** How far a day is from today, in words. */
function relative(day: string, today: string): string {
  const d = Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  if (currentLang() !== 'en') return fmtRelative(d, 'day');
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d === -1) return 'yesterday';
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
}

/**
 * A task's details from the calendar: the full title, project, people, due day (and time, if it has
 * one), priority, status and repeat — with its date to change, or the whole task to open.
 */
export function TaskPreview({
  item,
  today,
  timeZone,
  project,
  movable,
  onMove,
  onMoveDates,
  waitNote,
  onPlanTime,
  onRemind,
  onOpenTask,
  onClose,
}: {
  item: CalItem;
  today: string;
  timeZone: string;
  /** The task's project (null while the projects are loading or when it can't be seen). */
  project: ProjectLook | null;
  movable: boolean;
  onMove: (to: string, scope: MoveScope) => void;
  /** Calendar scheduling: change the start and the due date together (the keyboard alternative to dragging a bar or its ends). */
  onMoveDates?: (start: string | null, due: string | null, scope: MoveScope) => void;
  /** "It will wait until 20 Nov." for a new start (tasks nobody has started — call 6). */
  waitNote?: (start: string | null) => string | null;
  onPlanTime?: () => void;
  onRemind?: () => void;
  onOpenTask: (taskId: string) => void;
  onClose: () => void;
}) {
  const t = item.task;
  const s = STATUS_META[item.status];
  const [editing, setEditing] = useState(false);
  const startOf = (item as { start?: string | null }).start ?? null;
  const dueOf = (item as { due?: string | null }).due ?? (t.dueDate ? item.date : null);
  const both = !!onMoveDates;
  // 1.34.1 (review 7 Dec 2026, row 11): a task with a start and no due date starts with an empty due date
  // (its calendar day is its start), so Save without touching anything can't give it a due date nobody chose.
  const [to, setTo] = useState(both ? (dueOf ?? '') : item.date);
  const [startTo, setStartTo] = useState(startOf ?? '');
  // 1.34.1 (review 7 Dec 2026, row 25): a one-day task (start = due) keeps its start with an earlier due date,
  // until the person sets the start themselves.
  const [startFollows, setStartFollows] = useState(!!startOf && startOf === dueOf);
  const [scope, setScope] = useState<MoveScope>('occurrence');
  const changed = both ? (startTo || null) !== startOf || (to || null) !== dueOf : !!to && to !== item.date;
  const badOrder = both && !!startTo && !!to && startTo > to;
  const wait = both && waitNote ? waitNote(startTo || null) : null;
  const due = t.dueDate ? new Date(t.dueDate) : null;
  const timed = due && !(due.getUTCHours() === 0 && due.getUTCMinutes() === 0) && item.kind === 'task';
  const time = timed ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(due!) : null;
  const rule = t.recurrenceRule;
  return (
    <Shell label={t.title} onClose={onClose} wide>
      <Header
        title={<span dir="auto">{t.title}</span>}
        sub={item.kind === 'task' ? <TaskKey value={t.key} /> : null}
        onClose={onClose}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
        {item.kind === 'projected' ? (
          <p className="mb-3 flex items-start gap-2 rounded-xl border border-dashed border-ink-3/60 bg-ground px-3 py-2 text-sm text-ink">
            <span className="mt-0.5 text-ink-2">{STATUS_META.projected.icon}</span>
            <span>
              {rule?.createNext === 'ON_SCHEDULE'
                ? tx('This copy will be created on {day} — it isn’t a task yet.', { day: dayLabel(item.date) })
                : tx('This copy will be created when the current one is completed — it isn’t a task yet.')}{' '}
              {t.dueDate ? tx('The current copy is due {day}.', { day: dayLabel(t.dueDate.slice(0, 10)) }) : tx('The current copy is due without a date.')}
            </span>
          </p>
        ) : null}
        <dl className="divide-y divide-line">
          <Row label={tx('Status')}>
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-semibold ${s.chip}`}>
                {s.icon}
                <span>{tx(s.label)}</span>
              </span>
              {/* Finished, waiting for approval: never overdue while it waits (owner, 30 Oct). */}
              {item.kind === 'task' && item.status !== 'done' && isWaitingForApproval(t) ? <ApprovalChip /> : null}
            </span>
          </Row>
          {startOf ? (
            <Row label={tx('Starts')}>
              <span>{fullDayLabel(startOf)}</span>
            </Row>
          ) : null}
          <Row label={tx('Due')}>
            {/* 1.34.1 (review 7 Dec 2026, row 11): its calendar day is its start, not a due day. */}
            {dueOf ? (
              <>
                <span>{fullDayLabel(dueOf)}</span>
                {time ? <span> {tx('at {time}', { time })}</span> : null}
                <span className={`ms-2 text-xs ${item.status === 'overdue' ? `font-semibold ${OVERDUE_CLASS.text}` : 'text-ink-2'}`}>({relative(item.date, today)})</span>
              </>
            ) : (
              <span className="text-ink-2">{tx('No due date')}</span>
            )}
          </Row>
          <Row label={tx('Project')}>
            <span className="inline-flex items-center gap-2">
              {project ? <ProjectAvatar project={project} size="sm" /> : <span className="h-2.5 w-2.5 flex-none rounded-full bg-ink-3" aria-hidden="true" />}
              <span dir="auto">{project?.name ?? tx('Project')}</span>
            </span>
          </Row>
          <Row label={tx('Assignees')}>
            {t.assignees?.length ? (
              <ul className="flex flex-wrap gap-1.5">
                {t.assignees.map((a) => (
                  <li key={a.id} dir="auto" className="rounded-full bg-ground px-2 py-0.5 text-xs font-medium">{a.name}</li>
                ))}
              </ul>
            ) : (
              <span className="text-ink-2">{tx('Unassigned')}</span>
            )}
          </Row>
          <Row label={tx('Priority')}>{tx(PRIORITY_LABEL[t.priority])}</Row>
          {rule || t.recurrenceParentId ? (
            <Row label={tx('Repeat')}>
              {rule ? recurrenceSummary(rule) : tx('An earlier copy of a repeating task')}
              {rule?.resumeFrom ? <span className="block text-xs text-ink-2">{tx('This copy was moved from {day}; the series stays on schedule.', { day: dayLabel(rule.resumeFrom) })}</span> : null}
            </Row>
          ) : null}
        </dl>

        {editing ? (
          <form
            className="mt-3 flex flex-col gap-3 rounded-xl border border-line bg-ground/60 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!changed || badOrder) return;
              if (both) onMoveDates!(startTo || null, to || null, scope);
              else if (to && to !== item.date) onMove(to, scope);
            }}
          >
            <div className={both ? 'grid gap-3 sm:grid-cols-2' : ''}>
              {both ? (
                <label className="flex flex-col gap-1 text-sm font-medium text-ink">
                  {tx('Start date')}
                  <input type="date" value={startTo} max={to || undefined} onChange={(e) => {
                      setStartTo(e.target.value);
                      setStartFollows(false);
                    }} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 touch-wide:min-h-11" />
                </label>
              ) : null}
              <label className="flex flex-col gap-1 text-sm font-medium text-ink">
                {tx('New due date')}
                <input
                  type="date"
                  value={to}
                  min={both && startTo && !startFollows ? startTo : undefined}
                  onChange={(e) => {
                    const v = e.target.value;
                    setTo(v);
                    // 1.34.1 (row 25): an earlier due day takes the one-day task's start with it.
                    if (startFollows && startOf) setStartTo(v && v < startOf ? v : startOf);
                  }}
                  // 1.34.1 (review 7 Dec 2026, row 21): a repeating task keeps a due date (its repeat runs from it).
                  required={!both || !startTo || !!rule}
                  className="rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 touch-wide:min-h-11"
                />
              </label>
            </div>
            {wait ? <p className="text-xs text-ink-2">{wait}</p> : null}
            {badOrder ? <p role="alert" className="text-xs text-danger">{tx('The start can’t be after the due date.')}</p> : null}
            {rule && to !== dueOf ? <ScopeChoice value={scope} onChange={setScope} /> : null}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(false)} className="rounded-lg px-3 py-2 text-sm font-medium text-ink-2 hover:bg-surface">{tx('Cancel')}</button>
              <button type="submit" disabled={!changed || badOrder} className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{both ? tx('Save dates') : tx('Save date')}</button>
            </div>
          </form>
        ) : null}
      </div>
      <div className="flex flex-none flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
        {onRemind ? (
          <button type="button" onClick={onRemind} className="rounded-xl border border-line px-4 py-2 text-sm font-medium text-ink hover:border-brand hover:text-brand touch-wide:min-h-11">
            {tx('Remind me')}
          </button>
        ) : null}
        {onPlanTime ? (
          <button type="button" onClick={onPlanTime} className="rounded-xl border border-line px-4 py-2 text-sm font-medium text-ink hover:border-brand hover:text-brand touch-wide:min-h-11">
            {tx('Plan time')}
          </button>
        ) : null}
        {movable && !editing ? (
          <button type="button" onClick={() => setEditing(true)} className="rounded-xl border border-line px-4 py-2 text-sm font-medium text-ink hover:border-brand hover:text-brand touch-wide:min-h-11">
            {onMoveDates ? tx('Change dates') : tx('Change date')}
          </button>
        ) : null}
        <button type="button" onClick={() => onOpenTask(t.id)} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white">
          {item.kind === 'projected' ? tx('Open the current copy') : tx('Open task')}
        </button>
      </div>
    </Shell>
  );
}
