import { msg, t } from './i18n';
import { WIDGET_IDS, type DashboardLayout, type LayoutGroup, type WidgetId, type WidgetPlace, type WidgetSize } from '../api/dashboard';

/**
 * 1.23.4 Smarter Dashboard — the widgets' arrangement on the page (owner 3): each shown or hidden, in the
 * person's order, Small (one column) or Wide (both columns on a wide screen; a phone has one column, where
 * size is ignored but order and hidden widgets are kept). The server keeps it and decides who may see
 * which widget (modules/dashboard/dashboard-layout.ts); these are the page's moves and words.
 */

export const WIDGET_NAME: Record<WidgetId, string> = {
  priorities: msg('My Priorities Today'),
  stats: msg('Stat tiles'),
  'open-tasks': msg('Your open tasks'),
  approvals: msg('Approvals'),
  'due-soon': msg('Due soon'),
  activity: msg('Recent activity'),
  'status-chart': msg('Tasks by status'),
  completion: msg('Project completion'),
  'your-day': msg('Your day'),
};

/** Only administrators see these (owner call 1). */
export const ADMIN_ONLY_WIDGETS: ReadonlySet<WidgetId> = new Set<WidgetId>(['status-chart', 'completion']);

export const CUSTOMIZE_WORDS = {
  open: msg('Customize dashboard'),
  title: msg('Customize dashboard'),
  note: msg('Drag a widget by its handle, or use Move up and Move down. Hide what you don’t need, and make each one Small or Wide.'),
  phoneNote: msg('On a phone every widget takes the full width; your order and hidden widgets still apply.'),
  reset: msg('Reset to default'),
  done: msg('Done'),
  cancel: msg('Cancel'),
  saveDefault: msg('Save as the default'),
  mine: msg('My dashboard'),
  admins: msg('Default for administrators'),
  everyone: msg('Default for everyone else'),
  arranging: msg('Arranging'),
  defaultNote: msg('People who never customized their Dashboard follow this default. “Reset to default” returns to it.'),
  everyoneNote: msg('Everyone else doesn’t see the administrators’ charts, so they aren’t listed here.'),
  saved: msg('Your dashboard is saved.'),
  savedDefault: (group: LayoutGroup) => (group === 'admins' ? t('Saved the default for administrators.') : t('Saved the default for everyone else.')),
  resetDone: msg('Back to the default.'),
  saveFailed: msg('Couldn’t save the arrangement. Please try again.'),
} as const;

const place = (id: WidgetId, size: WidgetSize = 'small', hidden = false): WidgetPlace => ({ id, hidden, size });

/** The built-in defaults (the server's), for while the account's arrangement is loading or can't be read. */
export function builtInLayout(admin: boolean): DashboardLayout {
  return admin
    ? { widgets: [place('your-day', 'wide'), place('priorities', 'wide'), place('stats', 'wide'), place('status-chart'), place('completion'), place('approvals'), place('due-soon'), place('activity'), place('open-tasks', 'small', true)] }
    : { widgets: [place('your-day', 'wide'), place('priorities', 'wide'), place('stats', 'wide'), place('open-tasks'), place('approvals'), place('due-soon'), place('activity')] };
}

const isPlace = (v: unknown): v is WidgetPlace => {
  const p = v as WidgetPlace;
  return !!p && typeof p === 'object' && (WIDGET_IDS as readonly string[]).includes(p.id) && typeof p.hidden === 'boolean' && (p.size === 'small' || p.size === 'wide');
};

/** The arrangement an answer holds (its readable widgets, each once), else the built-in default. */
export function layoutOrDefault(v: unknown, admin: boolean): DashboardLayout {
  const list = v && typeof v === 'object' && Array.isArray((v as DashboardLayout).widgets) ? (v as DashboardLayout).widgets : null;
  if (!list) return builtInLayout(admin);
  const seen = new Set<WidgetId>();
  const widgets = list.filter((w) => isPlace(w) && !seen.has(w.id) && (seen.add(w.id), true)).map((w) => ({ id: w.id, hidden: w.hidden, size: w.size }));
  return { widgets };
}

/** One place up (-1) or down (+1); the same layout when it can't go further. */
export function moveBy(layout: DashboardLayout, id: WidgetId, by: -1 | 1): DashboardLayout {
  const from = layout.widgets.findIndex((w) => w.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= layout.widgets.length) return layout;
  const widgets = [...layout.widgets];
  const [moved] = widgets.splice(from, 1);
  widgets.splice(to, 0, moved!);
  return { widgets };
}

/** A drag: `id` takes `overId`'s place. */
export function moveTo(layout: DashboardLayout, id: WidgetId, overId: WidgetId): DashboardLayout {
  const from = layout.widgets.findIndex((w) => w.id === id);
  const to = layout.widgets.findIndex((w) => w.id === overId);
  if (from < 0 || to < 0 || from === to) return layout;
  const widgets = [...layout.widgets];
  const [moved] = widgets.splice(from, 1);
  widgets.splice(to, 0, moved!);
  return { widgets };
}

/** What a screen reader hears: "Due soon moved to position 4 of 6." */
export function movedAnnouncement(layout: DashboardLayout, id: WidgetId): string {
  const at = layout.widgets.findIndex((w) => w.id === id);
  return t('{name} moved to position {at} of {count}.', { name: t(WIDGET_NAME[id]), at: at + 1, count: layout.widgets.length });
}

export function toggleHidden(layout: DashboardLayout, id: WidgetId): DashboardLayout {
  return { widgets: layout.widgets.map((w) => (w.id === id ? { ...w, hidden: !w.hidden } : w)) };
}

export function setSize(layout: DashboardLayout, id: WidgetId, size: WidgetSize): DashboardLayout {
  return { widgets: layout.widgets.map((w) => (w.id === id ? { ...w, size } : w)) };
}

/** The same widgets, in the same order, each shown/hidden and sized the same. */
export function sameLayout(a: DashboardLayout, b: DashboardLayout): boolean {
  return a.widgets.length === b.widgets.length && a.widgets.every((w, i) => w.id === b.widgets[i]!.id && w.hidden === b.widgets[i]!.hidden && w.size === b.widgets[i]!.size);
}

/** An administrator arranging "everyone else's" default sees it without the admin-only charts. */
export function previewFor(layout: DashboardLayout, group: LayoutGroup): DashboardLayout {
  if (group === 'admins') return layout;
  return { widgets: layout.widgets.filter((w) => !ADMIN_ONLY_WIDGETS.has(w.id)) };
}

/**
 * 1.23.8 The responsive grid: how many columns the widgets get from the room they have (the grid's own width,
 * so a folded menu gives more): one on a phone, two from 640px, three from 1400px (a big monitor).
 */
export function dashboardColumns(width: number): 1 | 2 | 3 {
  return width >= 1400 ? 3 : width >= 640 ? 2 : 1;
}

/**
 * Each widget's span: Wide takes the whole row, Small one column; the last widget of a row that isn't full —
 * the end of the page, or before a Wide one that starts a new row — stretches to fill it, so the page has no
 * holes and no widget stops short beside an empty space.
 */
export function dashboardSpans(sizes: readonly WidgetSize[], columns: number): number[] {
  if (columns <= 1) return sizes.map(() => 1);
  const spans = sizes.map((s) => (s === 'wide' ? columns : 1));
  let used = 0;
  let last = -1;
  const closeRow = () => {
    if (last >= 0 && used > 0 && used < columns) spans[last]! += columns - used;
    used = 0;
    last = -1;
  };
  spans.forEach((span, i) => {
    if (span === columns) {
      closeRow();
      return;
    }
    if (used + span > columns) closeRow();
    used += span;
    last = i;
    if (used === columns) closeRow();
  });
  closeRow();
  return spans;
}

/**
 * Lists on the Dashboard show more rows on a tall screen instead of stopping early: the usual number up to a
 * 900px window, one more for each 56px above it (a row's height), at most twice the usual.
 */
export function rowsForHeight(base: number, windowHeight: number): number {
  const extra = Math.max(0, Math.floor((windowHeight - 900) / 56));
  return Math.min(base * 2, base + extra);
}
