import type { Priority } from '../api/tasks';
import type { SelectOption } from './ui/SearchableSelect';
import { ZapIcon } from './ui/PriorityBadge';
import { PRIORITY_CLASS } from '../lib/colour-classes';
import { SUPER_URGENT_WORDS } from '../lib/super-urgent';
import { msg, t } from '../lib/i18n';

/** The four priorities projects, templates and action items take. */
export const PRIORITIES: Priority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
/** A task's priorities: the four and Super Urgent above Urgent (SMS alerts, owner 11 Dec 2026). */
export const TASK_PRIORITIES: Priority[] = [...PRIORITIES, 'SUPER_URGENT'];

// 1.23.8: the bars wear the priority's colour from the one scheme (lib/colour-classes).
const META: Record<Priority, { label: string; bars: number; tone: string }> = {
  LOW: { label: msg('Low'), bars: 1, tone: PRIORITY_CLASS.LOW.text },
  NORMAL: { label: msg('Normal'), bars: 2, tone: PRIORITY_CLASS.NORMAL.text },
  HIGH: { label: msg('High'), bars: 3, tone: PRIORITY_CLASS.HIGH.text },
  URGENT: { label: msg('Urgent'), bars: 4, tone: PRIORITY_CLASS.URGENT.text },
  SUPER_URGENT: { label: msg('Super Urgent'), bars: 4, tone: PRIORITY_CLASS.SUPER_URGENT.text },
};

export const priorityLabel = (p: Priority) => (META[p] ? t(META[p].label) : p);

/** Signal-style bars: one for Low up to four for Urgent, in the priority's colour (Super Urgent: a bolt). */
export function PriorityBars({ priority }: { priority: Priority }) {
  const m = META[priority] ?? META.NORMAL;
  if (priority === 'SUPER_URGENT') return <ZapIcon size={14} className={m.tone} />;
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" className={m.tone} aria-hidden="true">
      {[0, 1, 2, 3].map((i) => <rect key={i} x={1 + i * 4} y={12 - i * 3} width="3" height={3 + i * 3} rx="0.8" fill="currentColor" opacity={i < m.bars ? 1 : 0.25} />)}
    </svg>
  );
}

/** The priorities as picker choices, each with its bars. */
export function priorityOptions(): SelectOption[] {
  return PRIORITIES.map((p) => ({ value: p, label: t(META[p].label), icon: <PriorityBars priority={p} /> }));
}

/**
 * A task's priorities as picker choices. Someone who may not set Super Urgent sees it greyed ("Only managers can set
 * Super Urgent"); on a task that is Super Urgent, they can't pick another priority either (only managers remove it).
 */
export function taskPriorityOptions(opts: { maySetSuperUrgent?: boolean; current?: Priority } = {}): SelectOption[] {
  const locked = opts.maySetSuperUrgent === false;
  const isSuper = opts.current === 'SUPER_URGENT';
  return TASK_PRIORITIES.map((p) => {
    const o: SelectOption = { value: p, label: t(META[p].label), icon: <PriorityBars priority={p} /> };
    if (locked && p === 'SUPER_URGENT' && !isSuper) return { ...o, disabled: true, hint: t(SUPER_URGENT_WORDS.set) };
    if (locked && isSuper && p !== 'SUPER_URGENT') return { ...o, disabled: true, hint: t(SUPER_URGENT_WORDS.remove) };
    return o;
  });
}
