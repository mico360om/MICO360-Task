/**
 * The Management overview as a branded PDF for meetings: the company logo, the title, the filters in
 * words and when it was made (company time), the headline numbers, the project-health table (each
 * mark as a word and a dot, with its reasons), the tasks waiting for approval (in all and per project,
 * as on the page), the inspections summary with the most-failed items,
 * the people table and the trends (a chart and the same figures as a table). Page N of M.
 *
 * Arabic version (Dec 2026): in the language of the person who downloads it (`meta.lang`); the health reasons the
 * rules write in English are said again in Arabic here. English: the same code as before, unchanged.
 */
import { PDF_STANDARD, PdfDocument, type RGB, type TableColumn } from '../../lib/pdf-document';
import { BRAND, formatDay, printedLine, slugPart } from '../../lib/export-format';
import { words, type Lang } from '../../lib/export-i18n';
import { isolate } from '../../lib/pdf-text';
import { resolveBrand } from '../email/brand';
import { zonedDayKey } from '../../lib/due-date';
import type { ProjectStatus, Rag } from './management-rules';
import { shortDay, type ManagementOverview } from './management-service';
import type { PdfBrand } from '../companies/company-branding';
import { HEALTH_TONES, OVERDUE_TONES, STATUS_TONES } from '../../lib/colour-scheme';

const RAG_WORD: Record<Rag, string> = { RED: 'Red', AMBER: 'Amber', GREEN: 'Green' };
/** 1.23.8: the health and overdue words in the one colour scheme's text tones (lib/colour-scheme.ts), on paper. */
const rgbOf = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as unknown as RGB;
const RAG_COLOR: Record<Rag, RGB> = { RED: rgbOf(HEALTH_TONES.LATE.light.text), AMBER: rgbOf(HEALTH_TONES.AT_RISK.light.text), GREEN: rgbOf(HEALTH_TONES.ON_TRACK.light.text) };
const DANGER: RGB = rgbOf(OVERDUE_TONES.light.text);
const MUTED: RGB = [0.42, 0.4, 0.38];
const STATUS_WORD: Record<ProjectStatus, string> = { PLANNING: 'Planning', ACTIVE: 'Active', ON_HOLD: 'On hold', COMPLETED: 'Completed', ARCHIVED: 'Archived' };
const MONTH = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "4 Oct – 27 Oct 2026" (the first day's year only when it differs). */
export function rangeText(from: string, to: string, lang: Lang = 'en'): string {
  const a = formatDay(from, {}, lang);
  const b = formatDay(to, {}, lang);
  return MONTH.exec(from)?.[1] === MONTH.exec(to)?.[1] ? `${a.replace(/ \d{4}$/, '')} – ${b}` : `${a} – ${b}`;
}

/** The filters in words: "Projects: All · Owner: Anyone · Status: Planning, Active, On hold · Period: last 12 weeks (…)". */
export function filtersInWords(o: ManagementOverview, lang: Lang = 'en'): string {
  const { t } = words(lang);
  const ar = lang === 'ar';
  const list = ar ? '، ' : ', ';
  const names = o.filters.projectIds.map((id) => o.options.projects.find((p) => p.id === id)?.name).filter((n): n is string => !!n);
  const owner = o.filters.ownerId ? (o.options.owners.find((x) => x.id === o.filters.ownerId)?.name ?? t('The chosen owner')) : t('Anyone');
  if (!ar)
    return [
      `Projects: ${names.length ? names.join(', ') : 'All'}`,
      `Owner: ${owner}`,
      `Status: ${o.filters.statuses.map((s) => STATUS_WORD[s]).join(', ')}`,
      `Period: last ${o.period.weeks} weeks (${rangeText(o.period.from, o.period.to)})`,
    ].join(' · ');
  return [
    t('Projects: {list}', { list: names.length ? names.join(list) : t('All') }),
    t('Owner: {name}', { name: owner }),
    t('Status: {list}', { list: o.filters.statuses.map((s) => t(STATUS_WORD[s])).join(list) }),
    t('Period: last {weeks} weeks ({range})', { weeks: o.period.weeks, range: rangeText(o.period.from, o.period.to, lang) }),
  ].join(' · ');
}

/** management-overview[-the one chosen project]-<company day>.pdf */
export function managementPdfFileName(o: ManagementOverview): string {
  const one = o.filters.projectIds.length === 1 ? o.options.projects.find((p) => p.id === o.filters.projectIds[0])?.name ?? '' : '';
  return `${['management-overview', slugPart(one), o.today].filter(Boolean).join('-')}.pdf`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** 1.23.5: the Done column — "62%", or "62% by weight" for a project that counts by weight. */
export function doneCell(p: { completionPct: number; completionBy?: 'COUNT' | 'WEIGHT' }, lang: Lang = 'en'): string {
  if (lang === 'ar' && p.completionBy === 'WEIGHT') return words(lang).t('{pct}% by weight', { pct: p.completionPct });
  return `${p.completionPct}%${p.completionBy === 'WEIGHT' ? ' by weight' : ''}`;
}

/** A project's next milestone in the health table: "RIG-1 · Handover · 24 Oct 2026 (3 days late)" — its number first (1.22.3). */
export function milestoneCell(m: ManagementOverview['projects'][number]['nextMilestone'], lang: Lang = 'en'): string {
  if (!m) return '—';
  if (lang === 'ar') {
    const { t, plural: count } = words(lang);
    const when = m.due ? formatDay(m.due, {}, lang) : t('no date');
    const late =
      m.workingDaysLate !== undefined
        ? m.workingDaysLate > 0
          ? count(m.workingDaysLate, { one: '{count} working day late', other: '{count} working days late' })
          : t('late')
        : count(-(m.daysLeft ?? 0), { one: '{count} day late', other: '{count} days late' });
    const state = m.waiting ? ` (${t('waiting for approval')})` : m.daysLeft !== null && m.daysLeft < 0 ? ` (${late})` : '';
    return `${isolate(m.key)} · ${m.title} · ${when}${state}`;
  }
  const when = m.due ? formatDay(m.due) : 'no date';
  const late = m.workingDaysLate !== undefined ? (m.workingDaysLate > 0 ? `${plural(m.workingDaysLate, 'working day')} late` : 'late') : `${plural(-(m.daysLeft ?? 0), 'day')} late`;
  const state = m.waiting ? ' (waiting for approval)' : m.daysLeft !== null && m.daysLeft < 0 ? ` (${late})` : '';
  return `${m.key} · ${m.title} · ${when}${state}`;
}

/** A health reason (management-rules writes them in English) in Arabic: each of the rule's sentences, said again. */
export function reasonWords(text: string, lang: Lang = 'en'): string {
  if (lang !== 'ar') return text;
  const { t, plural: count } = words(lang);
  const n = Number;
  const rules: Array<[RegExp, (m: RegExpExecArray) => string]> = [
    [/^Milestone “(.+)” is (\d+) working days? late$/, (m) => count(n(m[2]), { one: 'Milestone “{title}” is {count} working day late', other: 'Milestone “{title}” is {count} working days late' }, { title: m[1]! })],
    [/^Milestone “(.+)” is (\d+) days? late$/, (m) => count(n(m[2]), { one: 'Milestone “{title}” is {count} day late', other: 'Milestone “{title}” is {count} days late' }, { title: m[1]! })],
    [/^Milestone “(.+)” is late$/, (m) => t('Milestone “{title}” is late', { title: m[1]! })],
    [/^(\d+) milestones are late$/, (m) => count(n(m[1]), { one: '{count} milestone is late', other: '{count} milestones are late' })],
    [/^(\d+)% done, (\d+)% of the time used$/, (m) => t('{done}% done, {used}% of the time used', { done: n(m[1]), used: n(m[2]) })],
    [/^(\d+) of (\d+) open tasks are late$/, (m) => count(n(m[2]), { one: '{late} of {count} open task are late', other: '{late} of {count} open tasks are late' }, { late: n(m[1]) })],
    [/^(\d+) late tasks?$/, (m) => count(n(m[1]), { one: '{count} late task', other: '{count} late tasks' })],
    [/^(\d+) tasks? blocked for over 7 days$/, (m) => count(n(m[1]), { one: '{count} task blocked for over 7 days', other: '{count} tasks blocked for over 7 days' })],
    [
      /^Milestone “(.+)” is at risk: (\d+) of (\d+) linked tasks? open, (?:due (today|tomorrow)|due in (\d+) days)$/,
      (m) => {
        const due = m[4] === 'today' ? t('due today') : m[4] === 'tomorrow' ? t('due tomorrow') : t('due in {days} days', { days: n(m[5]) });
        return count(n(m[3]), { one: 'Milestone “{title}” is at risk: {open} of {count} linked task open, {due}', other: 'Milestone “{title}” is at risk: {open} of {count} linked tasks open, {due}' }, { title: m[1]!, open: n(m[2]), due });
      },
    ],
    [/^(\d+) milestones are at risk$/, (m) => count(n(m[1]), { one: '{count} milestone is at risk', other: '{count} milestones are at risk' })],
    [/^(.+) holds (\d+) of (\d+) open tasks \((\d+)%\)$/, (m) => t('{name} holds {count} of {total} open tasks ({pct}%)', { name: isolate(m[1]!), count: n(m[2]), total: n(m[3]), pct: n(m[4]) })],
    [/^(\d+) missing checks?$/, (m) => count(n(m[1]), { one: '{count} missing check', other: '{count} missing checks' })],
    [/^No activity for (\d+) days$/, (m) => count(n(m[1]), { one: 'No activity for {count} day', other: 'No activity for {count} days' })],
  ];
  for (const [re, say] of rules) {
    const m = re.exec(text);
    if (m) return say(m);
  }
  return t(text);
}

export function buildManagementPdf(o: ManagementOverview, meta: { generatedBy: string | null; company?: PdfBrand | null; lang?: Lang }): Buffer {
  const lang: Lang = meta.lang ?? 'en';
  const ar = lang === 'ar';
  const { t, plural: count } = words(lang);
  const day = (key: string, opts: { weekday?: boolean; year?: boolean } = {}) => formatDay(key, opts, lang);
  const list = ar ? '، ' : ', ';
  // ── Project health, its main table (laid out first: it decides the page shape) ──
  const healthCols: TableColumn[] = [
    { header: t('Mark'), nowrap: true },
    { header: t('Project') },
    { header: t('Owner') },
    { header: t('Done'), align: 'right', nowrap: true },
    { header: t('Late'), align: 'right', nowrap: true },
    { header: t('Next milestone') },
    { header: t('Last activity'), nowrap: true },
    { header: t('Why') },
  ];
  const healthRows = o.projects.map((p) => [
    `•\u00a0${t(RAG_WORD[p.rag])}`, // a no-break space: the dot never parts from its word
    `${p.name} (${p.code})`,
    p.owner?.name ?? '—',
    doneCell(p, lang),
    String(p.late),
    milestoneCell(p.nextMilestone, lang),
    day(zonedDayKey(new Date(p.lastActivityAt), o.timeZone)),
    p.reasons.map((r) => reasonWords(r.text, lang)).join(ar ? '؛ ' : '; '),
  ]);
  // 1.23.11: portrait (owner: documents stay portrait); when the health table can't fit across a
  // portrait page, the whole overview is landscape (as before), so page 1 keeps its tiles and table
  // together; another table too wide turns its own section landscape. The footer: the company (its
  // own on a site with 2+ companies, else the site's), "Printed … by …" and the page; the company's
  // logo in the headers.
  const shape = PdfDocument.needsLandscape(healthCols, healthRows) ? 'landscape' : 'portrait';
  const doc = new PdfDocument({
    orientation: shape,
    title: t('Management overview'),
    runningTitle: t('Management overview'),
    footer: { company: meta.company?.companyName ?? resolveBrand().companyName, printed: ar ? printedLine(new Date(o.generatedAt), o.timeZone, meta.generatedBy, isolate, lang) : printedLine(new Date(o.generatedAt), o.timeZone, meta.generatedBy) },
    palette: { brand: BRAND },
    ...(meta.company?.logo ? { logo: meta.company.logo } : {}),
    ...(ar ? { lang } : {}),
  });
  doc.reportHeader({ title: t('Management overview'), subtitle: o.scope === 'ALL' ? t('All projects') : t('Projects you run'), details: [filtersInWords(o, lang)] });
  const tl = o.tiles;
  const note = (text: string) => doc.text(text, { size: PDF_STANDARD.type.small, color: MUTED, gap: 3 });
  /** A table too wide for a portrait page turns its section landscape, then back to the overview's shape. */
  const landscapeFor = (columns: TableColumn[], rows: string[][], draw: () => void) => {
    const wide = PdfDocument.needsLandscape(columns, rows);
    if (wide) doc.orient('landscape');
    draw();
    if (wide) doc.orient(shape);
  };

  doc.heading(t('At a glance'), { topGap: 0, keepWith: 60 });
  doc.statTiles([
    { label: t('Projects'), value: String(tl.projects), note: t('{red} red · {amber} amber · {green} green', { red: tl.red, amber: tl.amber, green: tl.green }), tone: tl.red ? 'danger' : tl.amber ? 'warning' : 'success' },
    { label: t('Late tasks'), value: String(tl.lateTasks), tone: tl.lateTasks ? 'danger' : 'muted' },
    { label: t('Missing checks'), value: String(tl.missingChecks), tone: tl.missingChecks ? 'danger' : 'muted' },
    { label: t('Checks done'), value: t('{done} of {due}', { done: tl.checksDone, due: tl.checksDue }), ...(tl.checksDoneLate ? { note: t('{count} late', { count: tl.checksDoneLate }) } : {}), tone: 'brand' },
    { label: t('Pass rate'), value: tl.passRate === null ? t('None yet') : `${tl.passRate}%`, tone: 'success' },
    { label: t('Overloaded this week'), value: String(tl.overloadedPeople), tone: tl.overloadedPeople ? 'warning' : 'muted' },
  ]);

  // ── Project health ──
  landscapeFor(healthCols, healthRows, () => {
    doc.heading(t('Project health'), { topGap: PDF_STANDARD.space.xl, keepWith: healthRows.length ? doc.tableHeight(healthCols, healthRows, { firstRows: 2 }) : 40 });
    if (healthRows.length === 0) note(t('No projects match these filters.'));
    else
      doc.table(healthCols, healthRows, {
        // Not bold: a balanced table measures body cells at the normal weight, and the mark must stay on one line.
        cellColor: (r, c) => (c === 0 ? RAG_COLOR[o.projects[r]!.rag] : c === 4 && o.projects[r]!.late > 0 ? DANGER : null),
      });
  });

  // ── Waiting for approval (as the page's section: in all, then each project, most first) ──
  const ap = o.approvals;
  const apCols: TableColumn[] = [{ header: t('Project') }, { header: t('Waiting'), align: 'right', nowrap: true }];
  const apRows = ap.projects.map((p) => [`${p.name} (${p.code})`, String(p.count)]);
  doc.section(() => {
    doc.heading(t('Waiting for approval'), { topGap: PDF_STANDARD.space.xl, keepWith: apRows.length ? doc.tableHeight(apCols, apRows, { firstRows: 2 }) + 24 : 40 });
    note(t('Tasks finished but not approved yet by whoever runs the project. They don’t count as done until then.'));
    if (apRows.length === 0) note(t('Nothing is waiting for approval.'));
    else {
      note(ar ? count(ap.total, { one: 'In all: {count} task', other: 'In all: {count} tasks' }) : `In all: ${plural(ap.total, 'task')}`);
      doc.table(apCols, apRows);
    }
  });

  // ── Inspections ──
  const ins = o.inspections;
  doc.section(() => {
    doc.heading(t('Inspections'), { topGap: PDF_STANDARD.space.xl, keepWith: 80 });
    doc.keyValueColumns(
      [
        [t('Checks due'), String(ins.due)],
        [t('Done'), String(ins.done)],
        [t('Done late'), String(ins.doneLate)],
        [t('Missing now'), String(ins.missing)],
      ],
      [
        [t('Closed without a report'), String(ins.noReport)],
        [t('Inspections finished'), String(ins.finished)],
        [t('Pass rate'), ins.passRate === null ? t('None yet') : t('{rate}% ({passed} passed, {failed} failed)', { rate: ins.passRate, passed: ins.passed, failed: ins.failed })],
        [t('Open follow-ups'), String(ins.openFollowUps)],
      ],
    );
    if (ins.topItems.length) {
      const cols: TableColumn[] = [{ header: t('Most-failed item') }, { header: t('Form') }, { header: t('Times failed'), align: 'right', nowrap: true }];
      const rows = ins.topItems.map((i) => [i.label === 'An item no longer on the form' ? t(i.label) : i.label, i.formTitle === 'Inspection' && ar ? t('Inspection') : i.formTitle, String(i.failures)]);
      doc.subheading(t('Most-failed items'), { keepWith: doc.tableHeight(cols, rows, { firstRows: 2 }) });
      doc.table(cols, rows);
    }
    if (ins.topForms.length) {
      const cols: TableColumn[] = [{ header: t('Form') }, { header: t('Finished'), align: 'right' }, { header: t('With a failure'), align: 'right' }, { header: t('Failed items'), align: 'right' }];
      const rows = ins.topForms.map((f) => [f.title, String(f.finished), String(f.withFailures), String(f.failedItems)]);
      doc.subheading(t('Forms with the most failed items'), { keepWith: doc.tableHeight(cols, rows, { firstRows: 2 }) });
      doc.table(cols, rows);
    }
    if (ins.finished === 0 && ins.due === 0 && ins.missing === 0) note(t('No inspections yet in this period.'));
  });

  // ── People ──
  const peopleCols: TableColumn[] = [
    { header: t('Person') },
    { header: t('Late tasks'), align: 'right', nowrap: true },
    { header: t('Overloaded days this week') },
    { header: t('Open action items'), align: 'right', nowrap: true },
    { header: t('Overdue action items'), align: 'right', nowrap: true },
  ];
  const peopleRows = o.people.map((p) => [
    p.name,
    String(p.lateTasks),
    p.overloadedDays.length
      ? p.overloadedDays.map((d) => (ar ? t('{day} ({count} due, limit {limit})', { day: day(d.date, { weekday: true, year: false }), count: d.count, limit: d.limit }) : `${shortDay(d.date)} (${d.count} due, limit ${d.limit})`)).join(list)
      : '—',
    String(p.openActions),
    String(p.overdueActions),
  ]);
  landscapeFor(peopleCols, peopleRows, () =>
    doc.section(() => {
      doc.heading(t('People and workload'), { topGap: PDF_STANDARD.space.xl, keepWith: peopleRows.length ? doc.tableHeight(peopleCols, peopleRows, { firstRows: 2 }) + 12 : 40 });
      note(t('This week from {day}; daily limit {limit} open tasks on a working day.', { day: day(o.workload.week), limit: o.workload.limit }));
      if (peopleRows.length === 0) note(t('Nobody has late work, an overloaded day or open action items.'));
      else doc.table(peopleCols, peopleRows, { cellColor: (r, c) => ((c === 1 && o.people[r]!.lateTasks > 0) || (c === 2 && o.people[r]!.overloadedDays.length > 0) ? DANGER : null) });
    }),
  );

  // ── Trends ──
  doc.heading(t('Trends'), { topGap: PDF_STANDARD.space.xl, keepWith: 160 });
  doc.lineChart({
    labels: o.trends.map((w) => (ar ? day(w.start, { year: false }) : w.label)),
    series: [
      { name: t('Created'), values: o.trends.map((w) => w.created), color: '#57514C' },
      { name: t('Completed'), values: o.trends.map((w) => w.completed), color: STATUS_TONES.DONE.light.fill },
      { name: t('Late at the week’s end'), values: o.trends.map((w) => w.late), color: OVERDUE_TONES.light.fill },
    ],
    height: 115,
  });
  doc.table(
    [{ header: t('Week starting'), nowrap: true }, { header: t('Created'), align: 'right' }, { header: t('Completed'), align: 'right' }, { header: t('Late'), align: 'right' }, { header: t('Pass rate'), align: 'right' }],
    o.trends.map((w) => [ar && w.current ? t('{day} (this week)', { day: day(w.start) }) : `${day(w.start)}${w.current ? ' (this week)' : ''}`, String(w.created), String(w.completed), String(w.late), w.passRate === null ? '—' : `${w.passRate}%`]),
  );
  return doc.build();
}
