/**
 * A whole project as one PDF (24 Dec 2026): what it is and how it stands, its milestones and team, the list of its
 * tasks, every task in full (the task PDF's own sections, drawn by the same code), its meetings, inspections and KPIs,
 * and its activity. Everything here has already been cut down to what the reader may see (project-export-routes.ts);
 * whatever a limit leaves out is said in the file itself ("Not everything is in this file").
 */
import { PDF_STANDARD, PdfDocument, hexToRgb, type RGB, type StatTile, type TableColumn } from '../../lib/pdf-document';
import { isolate, withLayoutCache } from '../../lib/pdf-text';
import { words, type Lang } from '../../lib/export-i18n';
import { dueDayKey } from '../../lib/due-date';
import { CATEGORY_COLOR, BRAND, formatDateTime, formatDay, priorityLabel, printedLine } from '../../lib/export-format';
import { HEALTH_TONES, OVERDUE_TONES, statusTones } from '../../lib/colour-scheme';
import { projectIconPaths, projectInitials } from '../projects/project-icons';
import type { RagReason } from '../management/management-rules';
import type { ProjectHealthDetail } from '../project-health/health-service';
import type { InspectionListItem } from '../inspections/inspection-views';
import type { ProjectKpis } from '../kpis/kpi-service';
import { drawProjectKpis } from '../kpis/kpi-export';
import type { buildProjectMeetingsOverview } from '../meetings/project-meetings';
import { describeActivity, drawTaskOfProject, titleSize, type ProjectTaskExportData } from '../tasks/task-export';

/** One line of the task list: every live task of the project, archived ones too. */
export interface ProjectTaskRow {
  id: string;
  key: string;
  title: string;
  status: string;
  /** Its column (two columns of a board can have the same name). */
  statusId?: string;
  category: string;
  priority: string;
  dueDate: Date | null;
  overdue: boolean;
  progress: number;
  isMilestone: boolean;
  assignees: string[];
  archivedAt: Date | null;
}

export interface ProjectExportData {
  project: {
    name: string;
    code: string;
    number: string | null;
    color: string | null;
    icon: string | null;
    /** Its picture, ready for the PDF (null: its icon or initials). */
    image?: Buffer | null;
    clientName: string | null;
    status: string;
    priority: string;
    startDate: Date | null;
    targetDate: Date | null;
    createdAt: Date;
    description: string | null;
    notes: string | null;
    owner: string | null;
    manager: string | null;
    createdBy: string | null;
    companies: string[];
    departments: string[];
    /** The names of the project's own task fields. */
    taskFields: string[];
  };
  health: Pick<ProjectHealthDetail, 'rag' | 'completion' | 'counts'> & { reasons: Pick<RagReason, 'text'>[] } | null;
  team: Array<{ name: string; manager: boolean }>;
  /** The board's statuses, in its order. */
  statuses: Array<{ id?: string; name: string; category: string }>;
  /** Every task in the list's order; `taskTotal` says how many there are when some are left out. */
  taskRows: ProjectTaskRow[];
  taskTotal: number;
  /** The tasks printed in full, in the same order. */
  tasks: ProjectTaskExportData[];
  /** Pictures that weren't read because the file's own limit was reached (they are listed by name). */
  picturesLeftOut: number;
  meetings: { overview: ReturnType<typeof buildProjectMeetingsOverview>; totals: { meetings: number; decisions: number; actionItems: number } } | null;
  inspections: InspectionListItem[] | null;
  kpis: ProjectKpis | null;
  activity: Array<{ at: Date; who: string; task: string; action: string; meta: unknown }>;
  activityTotal: number;
  /** Parts that couldn't be read this time (their English section names): said in the file. */
  unreadable: string[];
}

export interface ProjectExportContext {
  generatedAt: Date;
  timeZone: string;
  generatedBy: string | null;
  companyName: string;
  logo?: Buffer | null;
  lang?: Lang;
}

/*
 * The limits, measured on 24 Dec 2026 (docs/PROJECT-PDF.md has the table). They exist so that one very large project
 * can't take the server's memory; an ordinary project meets none of them.
 */
/** Tasks printed in full; the others are still in the task list. */
export const MAX_TASKS_IN_FULL = 500;
/** Lines in the task list. */
export const MAX_TASKS_LISTED = 3000;
/** Pictures in the whole file (each task shows at most its own PDF's 12). */
export const MAX_FILE_PICTURES = 200;
/** Changes under each task, newest first (the task's own PDF shows 50). */
export const MAX_TASK_ACTIVITY = 20;
/** Lines of the project's activity, newest first. */
export const MAX_PROJECT_ACTIVITY = 300;
/** Meetings: held (the latest) and coming (the soonest); decisions; action items. */
export const MEETING_LIMITS = { past: 300, coming: 100, decisions: 500, actionItems: 1000 } as const;
/** Inspections listed, the latest first. */
export const MAX_INSPECTIONS = 500;

const MUTED: RGB = [0.42, 0.4, 0.38];
const LINE = '#D1CCC7';
const S = PDF_STANDARD.type;
const PROJECT_STATUS: Record<string, string> = { PLANNING: 'Planning', ACTIVE: 'Active', ON_HOLD: 'On hold', COMPLETED: 'Completed', ARCHIVED: 'Archived' };
const PROJECT_TONE: Record<string, StatTile['tone']> = { ACTIVE: 'success', ON_HOLD: 'warning', COMPLETED: 'success' };
const HEALTH: Record<string, { word: string; colors: StatTile['colors'] }> = {
  GREEN: { word: 'Green', colors: HEALTH_TONES.ON_TRACK.light },
  AMBER: { word: 'Amber', colors: HEALTH_TONES.AT_RISK.light },
  RED: { word: 'Red', colors: HEALTH_TONES.LATE.light },
};
const MEETING_PHASE: Record<string, string> = { upcoming: 'Upcoming', ongoing: 'In progress', completed: 'Completed', cancelled: 'Cancelled' };
const MINUTES: Record<string, string> = { NONE: '—', NOTES: 'Notes', DRAFT: 'Draft', FINAL: 'Final' };
const ITEM_STATUS: Record<string, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', PENDING: 'Pending', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };

/**
 * The project's PDF: laid out once without drawing to find the page everything is on, then drawn with those page
 * numbers. Should the numbers themselves move something (a digit less), it is drawn again with the new ones.
 */
export function projectPdf(d: ProjectExportData, ctx: ProjectExportContext): Buffer {
  return withLayoutCache(() => {
    let pages = layOut(d, ctx, new Map(), true).found;
    for (let go = 1; ; go++) {
      const { doc, found } = layOut(d, ctx, pages);
      if (go === 3 || [...found].every(([k, p]) => pages.get(k) === p)) return doc.build();
      pages = found;
    }
  });
}

/** The page each section ("s:tasks") and each task (its id) starts on. */
type Pages = Map<string, number>;

function layOut(d: ProjectExportData, ctx: ProjectExportContext, pages: Pages, measureOnly = false): { doc: PdfDocument; found: Pages } {
  const W = words(ctx.lang ?? 'en');
  const L = (s: string, vars?: Record<string, string | number>) => W.t(s, vars);
  const { plural } = W;
  const tz = ctx.timeZone;
  const p = d.project;
  const found: Pages = new Map();
  const brand = hexToRgb(BRAND);
  const day = (at: Date | string | null) => (at ? formatDay(dueDayKey(new Date(at), tz), {}, W.lang) : '');
  const when = (at: Date | string) => formatDateTime(new Date(at), tz, W.lang);
  const list = (names: string[]) => names.map(isolate).join(W.lang === 'ar' ? '، ' : ', ');
  /** A task's title inside a sentence keeps its place in an Arabic line («Pressure test» 12 …). */
  const quoted = (s: string) => (W.lang === 'ar' ? s.replace(/«([^»]*)»/g, (_, inner: string) => isolate(`«${inner}»`)) : s);
  /** Names in a table's cell: the first two and how many more (each task's own page has them all). */
  const few = (names: string[]) => (names.length > 2 ? L('{names} +{count}', { names: list(names.slice(0, 2)), count: names.length - 2 }) : list(names));
  const pageOf = (key: string) => String(pages.get(key) ?? 999);
  const small = (text: string) => doc.text(text, { size: S.small, color: MUTED, gap: 4, ...(W.lang === 'ar' ? { direction: 'rtl' as const } : {}) });

  const doc = new PdfDocument({
    title: p.name,
    runningTitle: p.name,
    ...(measureOnly ? { measureOnly } : {}),
    footer: { company: ctx.companyName, printed: printedLine(ctx.generatedAt, tz, ctx.generatedBy, isolate, W.lang) },
    palette: { brand: BRAND },
    ...(ctx.logo ? { logo: ctx.logo } : {}),
    ...(W.lang === 'ar' ? { lang: W.lang } : {}),
  });

  /** A main section: its heading, its page kept for the contents list and a bookmark to it. */
  const section = (key: string, title: string, options: { keepWith?: number; aside?: string } = {}) => {
    doc.heading(title, { topGap: 14, ...options });
    found.set(`s:${key}`, doc.pageCount);
    doc.bookmark(title);
  };
  const table = (cols: TableColumn[], rows: string[][], options: Parameters<PdfDocument['table']>[2] = {}) => doc.table(cols, rows, options);

  // ── What it is ─────────────────────────────────────────────────────────────────────────────
  doc.identityHeader({
    image: p.image ?? null,
    icon: projectIconPaths(p.icon),
    initials: projectInitials(p.name),
    color: p.color ? hexToRgb(p.color, brand) : undefined,
    eyebrow: L('Project'),
    title: p.name,
    subtitle: [p.code, p.number ? L('Project no. {number}', { number: p.number }) : null, p.clientName].filter((s): s is string => Boolean(s)).map(isolate).join('  ·  '),
  });
  doc.documentTitle(L('Project details and tasks'), { size: titleSize(p.name, doc.pageWidth - doc.margin * 2), ...(W.lang === 'ar' ? { direction: 'rtl' as const } : {}) });

  const live = d.taskRows.filter((t) => !t.archivedAt);
  const archived = d.taskRows.length - live.length;
  const isDone = (t: ProjectTaskRow) => t.category === 'DONE';
  const total = d.health?.completion.total ?? live.length;
  const done = d.health?.completion.done ?? live.filter(isDone).length;
  const open = d.health?.counts.open ?? live.length - done;
  const overdue = d.health?.counts.overdue ?? live.filter((t) => t.overdue).length;
  const pct = d.health?.completion.pct ?? (total ? (done >= total ? 100 : Math.min(99, Math.round((done / total) * 100))) : 0);
  const health = d.health ? HEALTH[d.health.rag] : null;
  doc.statTiles([
    { label: L('Status'), value: L(PROJECT_STATUS[p.status] ?? p.status), tone: PROJECT_TONE[p.status] ?? 'muted' },
    health ? { label: L('Health'), value: L(health.word), colors: health.colors } : { label: L('Priority'), value: priorityLabel(p.priority, W.lang), tone: 'muted' },
    { label: L('Progress'), value: `${pct}%`, tone: pct >= 100 ? 'success' : 'brand' },
    { label: L('Target date'), value: day(p.targetDate) || '—', tone: 'muted' },
  ]);
  doc.statTiles([
    { label: L('Tasks'), value: String(total), tone: 'muted' },
    { label: L('Done'), value: String(done), colors: statusTones('DONE').light },
    { label: L('Open'), value: String(open), colors: statusTones('IN_PROGRESS').light },
    { label: L('Overdue'), value: String(overdue), ...(overdue ? { colors: OVERDUE_TONES.light } : { tone: 'muted' as const }) },
  ]);

  const limits = limitSentences(d, W);
  if (limits.length) {
    doc.section(() => {
      doc.heading(L('Not everything is in this file'), { keepWith: 30 });
      for (const s of limits) doc.text(`•  ${s}`, { size: S.data, gap: 2, ...(W.lang === 'ar' ? { direction: 'rtl' as const } : {}) });
    });
  }

  // ── Contents ───────────────────────────────────────────────────────────────────────────────
  const milestones = d.taskRows.filter((t) => t.isMilestone);
  const m = d.meetings?.overview ?? null;
  const inspections = (d.inspections ?? []).slice(0, MAX_INSPECTIONS);
  const count = (n: number, one: string) => plural(n, { one: `{count} ${one}`, other: `{count} ${one}s` });
  const contents: Array<[key: string, title: string, what: string]> = [
    ['about', L('Project details'), ''],
    ...(milestones.length ? [['milestones', L('Milestones'), count(milestones.length, 'milestone')] as [string, string, string]] : []),
    ...(d.team.length ? [['team', L('Team'), plural(d.team.length, { one: '{count} person', other: '{count} people' })] as [string, string, string]] : []),
    ['tasks', L('Task list'), count(d.taskTotal, 'task')],
    ...(d.tasks.length ? [['full', L('Tasks in full'), count(d.tasks.length, 'task')] as [string, string, string]] : []),
    ...(m?.meetings.length ? [['meetings', L('Meetings'), count(m.meetings.length, 'meeting')] as [string, string, string]] : []),
    ...(m?.decisions.length ? [['decisions', L('Decisions'), count(m.decisions.length, 'decision')] as [string, string, string]] : []),
    ...(m?.actionItems.length ? [['items', L('Action items'), count(m.actionItems.length, 'action item')] as [string, string, string]] : []),
    ...(inspections.length ? [['inspections', L('Inspections'), count(inspections.length, 'inspection')] as [string, string, string]] : []),
    ...(d.kpis ? [['kpis', L('Project KPIs'), ''] as [string, string, string]] : []),
    ...(d.activity.length ? [['activity', L('Project activity'), count(d.activity.length, 'change')] as [string, string, string]] : []),
  ];
  // A project of a page or two needs none.
  if (d.taskRows.length > 3) {
    doc.section(() => {
      doc.heading(L('Contents'), { keepWith: 60 });
      table(
        [{ header: L('Section') }, { header: L('What is in it') }, { header: L('Page'), align: 'right', nowrap: true }],
        contents.map(([key, title, what]) => [title, what, pageOf(`s:${key}`)]),
        { wide: 1 },
      );
    });
  }

  // ── Project details ────────────────────────────────────────────────────────────────────────
  const facts = (pairs: Array<[string, string]>) => pairs.filter(([, v]) => v !== '');
  section('about', L('Project details'), { keepWith: 90 });
  doc.keyValueColumns(
    facts([
      [L('Owner'), p.owner ? isolate(p.owner) : '—'],
      [L('Manager'), p.manager ? isolate(p.manager) : ''],
      [L('Client'), p.clientName ? isolate(p.clientName) : ''],
      [L('Companies'), list(p.companies)],
      [L('Departments'), list(p.departments)],
      [L('Task fields'), list(p.taskFields)],
    ]),
    facts([
      [L('Priority'), priorityLabel(p.priority, W.lang)],
      [L('Start date'), day(p.startDate)],
      [L('Target date'), day(p.targetDate)],
      [L('Created'), p.createdBy ? L('{when} by {name}', { when: day(p.createdAt), name: isolate(p.createdBy) }) : day(p.createdAt)],
      [L('Archived tasks'), archived ? String(archived) : ''],
    ]),
  );
  if (d.health?.reasons.length) {
    const reasons = d.health.reasons;
    doc.section(() => {
      doc.subheading(L('Why the health is {colour}', { colour: L(HEALTH[d.health!.rag]?.word ?? d.health!.rag) }));
      for (const r of reasons) doc.text(`•  ${quoted(r.text)}`, { size: S.data, gap: 1, ...(W.lang === 'ar' ? { direction: 'rtl' as const } : {}) });
    });
  }
  for (const [title, body] of [[L('Description'), p.description], [L('Notes'), p.notes]] as const) {
    const paragraphs = body?.trim() ? body.replace(/\r\n?/g, '\n').trimEnd().split('\n') : [];
    if (!paragraphs.length) continue;
    doc.section(() => {
      doc.subheading(title);
      for (const para of paragraphs) doc.text(para);
    });
  }
  if (live.length) {
    // Only the statuses with tasks on them: an empty bar says nothing.
    const bars = d.statuses
      .map((s) => ({ label: s.name, value: live.filter((t) => (s.id && t.statusId ? t.statusId === s.id : t.status === s.name)).length, color: CATEGORY_COLOR[s.category] ?? BRAND }))
      .filter((b) => b.value > 0);
    doc.section(() => {
      doc.subheading(L('Tasks by status'));
      doc.barList(bars);
    });
  }

  // ── Milestones and team ────────────────────────────────────────────────────────────────────
  const statusOf = (t: ProjectTaskRow) => (t.archivedAt ? L('{status} · Archived', { status: t.status }) : t.status);
  const dueOf = (t: ProjectTaskRow) => (t.overdue ? L('{due} · Overdue', { due: day(t.dueDate) }) : day(t.dueDate) || '—');
  const red = hexToRgb(OVERDUE_TONES.light.text);
  if (milestones.length) {
    const cols: TableColumn[] = [{ header: L('Task'), nowrap: true }, { header: L('Milestone') }, { header: L('Assignees') }, { header: L('Due') }, { header: L('Status') }];
    const rows = [...milestones]
      .sort((a, b) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity))
      .map((t) => ({ t, cells: [t.key, t.title, few(t.assignees) || '—', dueOf(t), statusOf(t)] }));
    const cells = rows.map((r) => r.cells);
    section('milestones', L('Milestones'), { keepWith: doc.tableHeight(cols, cells, { wide: 1, firstRows: 2 }) });
    table(cols, cells, { wide: 1, cellColor: (r, c) => (c === 3 && rows[r]!.t.overdue ? red : null) });
  }
  if (d.team.length) {
    const role = (x: { manager: boolean }) => (x.manager ? L('Manager') : L('Member'));
    const half = Math.ceil(d.team.length / 2);
    const col = (from: typeof d.team) => from.map((x): [string, string] => [role(x), isolate(x.name)]);
    const lines = d.team.length > 60 ? null : [col(d.team.slice(0, half)), col(d.team.slice(half))];
    section('team', L('Team'), { keepWith: 30 });
    if (lines) doc.keyValueColumns(lines[0]!, lines[1]!);
    else table([{ header: L('Name') }, { header: L('Role') }], d.team.map((x) => [x.name, role(x)]), { wide: 0 });
  }

  // ── The task list ──────────────────────────────────────────────────────────────────────────
  if (d.taskRows.length === 0) {
    section('tasks', L('Task list'));
    small(L('No tasks yet.'));
  } else {
    const inFull = new Set(d.tasks.map((t) => t.id));
    const cols: TableColumn[] = [
      { header: L('Task'), nowrap: true },
      { header: L('Title') },
      { header: L('Status') },
      { header: L('Priority'), nowrap: true },
      { header: L('Assignees') },
      { header: L('Due') },
      { header: L('Done %'), align: 'right', nowrap: true },
      { header: L('Page'), align: 'right', nowrap: true },
    ];
    const rows = d.taskRows.map((t) => [t.key, t.title, statusOf(t), priorityLabel(t.priority, W.lang), few(t.assignees) || '—', dueOf(t), `${t.progress}%`, inFull.has(t.id) ? pageOf(t.id) : '—']);
    section('tasks', L('Task list'), { keepWith: 60, aside: count(d.taskTotal, 'task') });
    table(cols, rows, {
      wide: 1,
      cellColor: (r, c) => {
        const t = d.taskRows[r]!;
        if (c === 2) return hexToRgb(statusTones(t.category).light.text);
        return c === 5 && t.overdue ? red : null;
      },
    });
  }

  // ── Every task in full ─────────────────────────────────────────────────────────────────────
  // A long list starts its tasks on a new page, and what follows them too; a short project flows on.
  const apart = d.tasks.length > 3;
  if (d.tasks.length) {
    if (apart) doc.pageBreak();
    section('full', L('Tasks in full'), { keepWith: 150 });
    d.tasks.forEach((t, i) => {
      drawTaskOfProject(doc, t, {
        timeZone: tz,
        lang: ctx.lang,
        maxActivity: MAX_TASK_ACTIVITY,
        first: i === 0,
        onTitle: () => {
          found.set(t.id, doc.pageCount);
          doc.bookmark(`${t.key} · ${t.title}`, { inside: true });
        },
      });
    });
    if (apart) doc.pageBreak();
  }

  // ── Meetings ───────────────────────────────────────────────────────────────────────────────
  if (m?.meetings.length) {
    const cols: TableColumn[] = [
      { header: L('When') },
      { header: L('Meeting') },
      { header: L('Status') },
      { header: L('People') },
      { header: L('Minutes') },
      { header: L('Decisions'), align: 'right' },
      { header: L('Open items'), align: 'right' },
    ];
    const people = (x: (typeof m.meetings)[number]) => (x.attendeeCount > 3 ? L('{names} +{count}', { names: list(x.attendees.slice(0, 2)), count: x.attendeeCount - 2 }) : list(x.attendees)) || '—';
    // Newest first, as the project's Meetings tab starts with what is near.
    const rows = [...m.meetings].reverse().map((x) => [when(x.startAt), x.title, L(MEETING_PHASE[x.phase] ?? x.phase), people(x), L(MINUTES[x.minutes] ?? x.minutes), String(x.decisionCount), String(x.openActionItemCount)]);
    section('meetings', L('Meetings'), { keepWith: doc.tableHeight(cols, rows, { wide: 1, firstRows: 2 }), aside: L('Newest first') });
    table(cols, rows, { wide: 1 });
  }
  if (m?.decisions.length) {
    const cols: TableColumn[] = [{ header: L('Date') }, { header: L('Decision') }, { header: L('Meeting') }];
    const rows = m.decisions.map((x) => [day(x.at), x.text, x.meetingTitle ?? '—']);
    section('decisions', L('Decisions'), { keepWith: Math.min(200, doc.tableHeight(cols, rows, { wide: 1, firstRows: 2 })) });
    table(cols, rows, { wide: 1 });
  }
  if (m?.actionItems.length) {
    const cols: TableColumn[] = [{ header: L('Action item') }, { header: L('Assignee') }, { header: L('Due') }, { header: L('Status') }, { header: L('Meeting') }];
    const rows = m.actionItems.map((x) => [x.description, x.assignee?.name ?? '—', x.overdue ? L('{due} · Overdue', { due: day(x.dueDate) }) : day(x.dueDate) || '—', L(ITEM_STATUS[x.status] ?? x.status), x.meetingTitle ?? '—']);
    section('items', L('Action items'), { keepWith: Math.min(200, doc.tableHeight(cols, rows, { wide: 0, firstRows: 2 })) });
    table(cols, rows, { wide: 0, cellColor: (r, c) => (c === 2 && m.actionItems[r]!.overdue ? red : null) });
  }

  // ── Inspections ────────────────────────────────────────────────────────────────────────────
  if (inspections.length) {
    const result = (x: InspectionListItem) => {
      const c = x.counts;
      if (x.status !== 'FINISHED') return L('{answered} of {total} answered', { answered: c.answered, total: c.total });
      if (c.failed) return plural(c.failed, { one: '{count} failed', other: '{count} failed' });
      return c.passed ? L('Passed') : L('All N/A');
    };
    const cols: TableColumn[] = [{ header: L('Started') }, { header: L('Inspection') }, { header: L('Place') }, { header: L('Inspector') }, { header: L('Result') }, { header: L('Task'), nowrap: true }];
    const rows = inspections.map((x) => [when(x.startedAt), x.title, x.place ?? '—', x.inspector.name, result(x), x.task?.key ?? '—']);
    section('inspections', L('Inspections'), { keepWith: doc.tableHeight(cols, rows, { wide: 1, firstRows: 2 }) });
    table(cols, rows, { wide: 1, cellColor: (r, c) => (c === 4 && inspections[r]!.counts.failed ? red : null) });
  }

  // ── KPIs ───────────────────────────────────────────────────────────────────────────────────
  if (d.kpis) {
    section('kpis', L('Project KPIs'), { keepWith: 160 });
    drawProjectKpis(doc, d.kpis, ctx.lang ?? 'en');
  }

  // ── Activity ───────────────────────────────────────────────────────────────────────────────
  if (d.activity.length) {
    const cols: TableColumn[] = [{ header: L('When') }, { header: L('Who') }, { header: L('Task'), nowrap: true }, { header: L('What') }];
    const rows = d.activity.map((a) => [when(a.at), a.who, a.task || '—', describeActivity(a.action, a.meta)]);
    section('activity', L('Project activity'), { keepWith: doc.tableHeight(cols, rows, { wide: 3, firstRows: 2 }), aside: L('Newest first') });
    table(cols, rows, { wide: 3 });
    const earlier = d.activityTotal - d.activity.length;
    if (earlier > 0) {
      doc.spacer(3);
      small(plural(earlier, { one: '{count} earlier change not shown', other: '{count} earlier changes not shown' }));
    }
  }
  return { doc, found };
}

/** The limits this file met, each in a sentence (nothing is ever left out without saying so). */
export function limitSentences(d: ProjectExportData, { t, plural }: Pick<ReturnType<typeof words>, 't' | 'plural'>): string[] {
  const out: string[] = [];
  if (d.taskTotal > d.taskRows.length) out.push(t('The task list has the first {shown} of {total} tasks.', { shown: d.taskRows.length, total: d.taskTotal }));
  if (d.taskTotal > d.tasks.length) out.push(t('The first {shown} of {total} tasks are printed in full. Each of the others has its own PDF, on the task.', { shown: d.tasks.length, total: d.taskTotal }));
  const cut = d.tasks.filter((x) => Math.max(x.activityTotal ?? 0, x.activity.length) > MAX_TASK_ACTIVITY).length;
  if (cut) out.push(plural(cut, { one: '{count} task has more than {max} changes: its latest {max} are shown.', other: '{count} tasks have more than {max} changes: the latest {max} of each are shown.' }, { max: MAX_TASK_ACTIVITY }));
  if (d.picturesLeftOut) out.push(plural(d.picturesLeftOut, { one: '{count} attached picture is listed by name instead of shown.', other: '{count} attached pictures are listed by name instead of shown.' }));
  const m = d.meetings;
  if (m && m.totals.meetings > m.overview.meetings.length) out.push(t('The meetings shown are the nearest {shown} of {total}.', { shown: m.overview.meetings.length, total: m.totals.meetings }));
  if (m && m.totals.decisions > m.overview.decisions.length) out.push(t('The decisions shown are the latest {shown} of {total}.', { shown: m.overview.decisions.length, total: m.totals.decisions }));
  if (m && m.totals.actionItems > m.overview.actionItems.length) out.push(t('The action items shown are {shown} of {total}.', { shown: m.overview.actionItems.length, total: m.totals.actionItems }));
  if (d.inspections && d.inspections.length > MAX_INSPECTIONS) out.push(t('The inspections shown are the first {shown} of {total}.', { shown: MAX_INSPECTIONS, total: d.inspections.length }));
  if (d.activityTotal > d.activity.length) out.push(t('The project activity has the latest {shown} of {total} changes.', { shown: d.activity.length, total: d.activityTotal }));
  for (const part of d.unreadable) out.push(t('“{section}” couldn’t be read this time. Download the file again to include it.', { section: t(part) }));
  return out;
}
