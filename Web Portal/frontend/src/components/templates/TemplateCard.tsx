import type { ReactNode } from 'react';
import { ActionMenu, type ActionMenuItem } from '../meeting/ActionMenu';
import { Button } from '../ui/Button';
import { plural, t } from '../../lib/i18n';
import { fillIn, slot } from '../inspections/inspection-ui';

const ICON = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

/** Drawn icons for templates (in the style of the meeting kit's). */
export const TemplateGlyph = {
  /** A board with a stack behind it: a project template. */
  project: (
    <svg {...ICON} width={20} height={20}>
      <rect x="6" y="3" width="15" height="14" rx="2" />
      <path d="M3 7v11a3 3 0 0 0 3 3h11" />
      <path d="M11 3v14M16 3v14" />
    </svg>
  ),
  /** A card with ticks behind it: a task template. */
  task: (
    <svg {...ICON} width={20} height={20}>
      <rect x="6" y="3" width="15" height="14" rx="2" />
      <path d="M3 7v11a3 3 0 0 0 3 3h11" />
      <path d="m9.5 10 2 2 4-4.5" />
    </svg>
  ),
  plus: (
    <svg {...ICON} width={16} height={16} strokeWidth={2.2}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  ),
  edit: (
    <svg {...ICON} width={15} height={15}>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="m13 7 4 4" />
    </svg>
  ),
  trash: (
    <svg {...ICON} width={15} height={15}>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </svg>
  ),
  save: (
    <svg {...ICON} width={16} height={16}>
      <rect x="6" y="3" width="15" height="14" rx="2" />
      <path d="M3 7v11a3 3 0 0 0 3 3h11" />
      <path d="M13.5 7v6M10.5 10h6" />
    </svg>
  ),
};

/** A small rounded figure on a template card ("12 tasks"). */
export function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-full bg-ground px-2 py-0.5 text-xs font-medium text-ink-2">{children}</span>;
}

/**
 * A template on the Templates page: its kind's icon and name, a description, a few figures, who made
 * it, "Use template" and — for its maker and administrators — Edit and Delete in "⋯".
 */
export function TemplateCard({
  kind,
  name,
  description,
  chips,
  meta,
  onUse,
  useText,
  actions = [],
}: {
  kind: 'project' | 'task';
  name: string;
  description?: ReactNode;
  chips: ReactNode[];
  meta: ReactNode;
  onUse: () => void;
  useText?: string;
  actions?: ActionMenuItem[];
}) {
  const use = useText ?? t('Use template');
  return (
    <article className="card flex min-w-0 flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-brand/10 text-brand">{TemplateGlyph[kind]}</span>
        <div className="min-w-0 flex-1">
          <h3 dir="auto" className="break-words font-display text-base font-semibold leading-snug text-ink">{name}</h3>
          {description ? <p dir="auto" className="mt-0.5 line-clamp-2 text-sm text-ink-2">{description}</p> : null}
        </div>
        {actions.length ? <ActionMenu label={t('More actions for {name}', { name })} items={actions} className="-me-1 -mt-1 flex-none" /> : null}
      </div>
      <div className="flex flex-wrap gap-1.5">{chips}</div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <p className="min-w-0 text-xs text-ink-3">{meta}</p>
        {/* Its name starts with the words it shows (WCAG 2.5.3), then says which template. */}
        <Button size="sm" variant="secondary" onClick={onUse} aria-label={t('{action}: {name}', { action: use, name })} className="!min-h-[40px]">
          {use}
        </Button>
      </div>
    </article>
  );
}

/** "12 tasks", "1 task" — and the other counts templates show. */
export const taskCount = (n: number) => plural(n, { one: '{count} task', other: '{count} tasks' });
export const columnCount = (n: number) => plural(n, { one: '{count} column', other: '{count} columns' });
export const roleCount = (n: number) => plural(n, { one: '{count} role', other: '{count} roles' });
export const checklistItemCount = (n: number) => plural(n, { one: '{count} checklist item', other: '{count} checklist items' });
export const itemCount = (n: number) => plural(n, { one: '{count} item', other: '{count} items' });

/** A template card's foot: "By Sara · Updated 3 Nov" (just "Updated 3 Nov" when its maker is gone). */
export function MadeBy({ by, updated }: { by: string | null | undefined; updated: string }) {
  if (!by) return <>{t('Updated {date}', { date: updated })}</>;
  return <>{fillIn(t('By {name} · Updated {date}', { name: slot(0), date: updated }), [<bdi key="by">{by}</bdi>])}</>;
}

/** "Due 5 days after the start", as the template task's due day reads (api/templates offsetLabel, in the language in force). */
export function offsetWords(offset: number | null): string {
  if (offset === null) return t('No due date');
  if (offset === 0) return t('Due on the start day');
  const n = Math.abs(offset);
  return offset > 0
    ? plural(n, { one: 'Due {count} day after the start', other: 'Due {count} days after the start' })
    : plural(n, { one: 'Due {count} day before the start', other: 'Due {count} days before the start' });
}

/** "Start + 5", the short form a task row shows (api/templates offsetShort, in the language in force). */
export function offsetShortWords(offset: number | null): string {
  if (offset === null) return t('No date');
  if (offset === 0) return t('Start');
  return offset > 0 ? t('Start + {days}', { days: Math.abs(offset) }) : t('Start − {days}', { days: Math.abs(offset) });
}

/** A board stage's name (lib/taskStatus STATUS_META), in the language in force. */
export function stageWord(category: string): string {
  switch (category) {
    case 'BACKLOG':
      return t('Backlog', undefined, 'stage');
    case 'TODO':
      return t('To Do', undefined, 'stage');
    case 'IN_PROGRESS':
      return t('In Progress', undefined, 'stage');
    case 'BLOCKED':
      return t('Blocked', undefined, 'stage');
    case 'REVIEW':
      return t('Review', undefined, 'stage');
    case 'DONE':
      return t('Done', undefined, 'stage');
    default:
      return category;
  }
}
