import { BULLET, PdfDocument, hexToRgb, type HeaderBadge, type KeyValueRow, type PdfFooter, type PdfRichBlock, type RGB } from '../../lib/pdf-document';
import { linkNeedsAddress, listMarkers, noteText, parseRichHtml } from '../../lib/rich-text';
import type { StyledRun } from '../../lib/pdf-text';
import { PROJECT_ICON_PATHS, projectInitials, type ProjectIcon } from '../projects/project-icons';
import { isolate, textDirection } from '../../lib/pdf-text';
import { zonedDayKey } from '../../lib/due-date';
import { formatDateTime, formatDay, printedLine, wallClock } from '../../lib/export-format';
import { words, type Lang } from '../../lib/export-i18n';
import { formatDate } from '../../lib/i18n-core';
import { isValidTimeZone } from './meeting-validation';
import type { FinalMinutesContent } from './final-minutes';

export interface MinutesMeeting {
  title: string;
  statusLabel: string;
  organizerName: string | null;
  location: string | null;
  onlineLink: string | null;
  startAt: string; // ISO
  endAt: string | null; // ISO
  timeZone: string | null;
  description: string | null;
}

export interface MinutesAttendee {
  name: string;
  roleLabel: string;
  /** The answer to the invitation (Accepted / Maybe / Declined / No response). */
  responseLabel: string;
  attendanceLabel: string;
  external: boolean;
  email: string | null;
}

export interface MinutesAgendaItem {
  title: string;
  presenterName: string | null;
  expectedMinutes: number | null;
  completed: boolean;
}

export interface MinutesNote {
  type: string; // raw enum, used for grouping
  typeLabel: string;
  body: string;
  /** RICH: `body` is formatted (lib/rich-text.ts) and is printed with its formatting. */
  format?: 'PLAIN' | 'RICH';
  authorName: string;
  createdAt: string; // ISO
  highlighted: boolean;
  /** An action note already listed among the action items (so it isn't printed twice). */
  trackedAsActionItem?: boolean;
  /** The agenda item the note was taken under, if any. */
  agendaTitle?: string | null;
}

/**
 * Files on meetings (owner, 12 Dec 2026): a file on one of the meeting's notes, as the minutes list it under
 * "Attachments" — its name and its note; a picture as a small thumbnail (at most MAX_NOTE_PICTURES per note).
 */
export interface MinutesFile {
  filename: string;
  /** The note it belongs to, as the PDF names it: "Decision: Use the north gate…". */
  noteLabel: string;
  /** Groups a note's files (in the order the notes are listed). */
  noteId: string;
  /** A picture type (the PDF tries to show it). */
  isPicture: boolean;
  /** A picture the PDF can print (a small JPEG); null: it could not be read (listed by name); absent: not read. */
  picture?: Buffer | null;
  /** Where it is kept (read for its thumbnail; never printed). */
  storageKey?: string;
  mimeType?: string;
}

/** At most this many pictures of one note are shown in the minutes; the rest are named after "+N more". */
export const MAX_NOTE_PICTURES = 6;

/** A tracked action item of the meeting (the Action Items card), as opposed to a note of type "Action Item". */
export interface MinutesActionItem {
  description: string;
  ownerName: string | null;
  /** Calendar day, 'YYYY-MM-DD' (no time, so it never shifts with the zone). */
  dueDate: string | null;
  statusLabel: string;
  priorityLabel: string;
  /** Key of the board task this item is tracked as. */
  taskKey?: string | null;
  /** Still to do (not completed or cancelled); derived from the status label when absent. */
  open?: boolean;
}

/** 1.23: an open action item of an earlier meeting of the series ("Open from earlier meetings"). */
export interface MinutesCarriedItem extends MinutesActionItem {
  /** When the meeting it came from started (ISO). */
  meetingStartAt: string;
}

/** 1.23: the meeting's series — its name, and the open items of its earlier meetings as the copy's reader sees them. */
export interface MinutesSeries {
  name: string;
  openFromEarlier: MinutesCarriedItem[];
}

export interface MinutesBrand {
  productName: string;
  companyName: string;
  tagline?: string;
  websiteUrl?: string;
  supportEmail?: string;
  companyAddress?: string;
  /** Hex brand colors used to theme the document. */
  colors?: { brand?: string; brand2?: string; ink?: string; muted?: string; line?: string };
}

export interface MinutesProject {
  name: string;
  code?: string | null;
  /** The project's own number (e.g. the client's job number). */
  number?: string | null;
  /** Hex colour of its icon or initials tile, when it has no picture that can be printed. */
  color?: string | null;
  /** The project's picture (bytes as stored); printed in the header when it can be (JPEG/PNG). */
  image?: Buffer | null;
  /** The project's icon (one of PROJECT_ICONS), drawn on its colour when there is no picture. */
  icon?: string | null;
  clientName?: string | null;
  statusLabel?: string | null;
  ownerName?: string | null;
  startDate?: string | null; // ISO
  targetDate?: string | null; // ISO
}

/** The final minutes (Final MOM) as written, and whether they are approved. */
export interface MinutesFinal {
  content: FinalMinutesContent;
  /** FINAL: approved. DRAFT: written but not approved yet. */
  status: 'FINAL' | 'DRAFT';
  approvedByName: string | null;
  approvedAt: string | null; // ISO
}

export interface MinutesData {
  brand: MinutesBrand;
  meeting: MinutesMeeting;
  /** Present for a project-linked meeting; omitted/undefined for a standalone one. */
  project?: MinutesProject | null;
  attendees: MinutesAttendee[];
  agenda: MinutesAgendaItem[];
  notes: MinutesNote[];
  /** The meeting's tracked action items — who owns each, when it is due, where it stands. */
  actionItems?: MinutesActionItem[];
  generatedAt: string; // ISO
  generatedByName?: string | null;
  /**
   * The Final MOM, printed first when there is one: approved (the minutes are then final) or, in
   * the organizer's own copy, still a draft. Without it the minutes are a draft from the notes.
   */
  final?: MinutesFinal | null;
  /**
   * The company time zone (the server's COMPANY_TIMEZONE), used when the meeting has
   * no valid zone of its own. Falls back to the COMPANY_TIMEZONE env var, then Asia/Muscat.
   */
  companyTimeZone?: string | null;
  /** Companies: the meeting's company logo (printable), on the right of the header; null = none, as before. */
  logo?: Buffer | null;
  /** 1.23: the series the meeting is in (null: none) — "Series: …" and "Open from earlier meetings". */
  series?: MinutesSeries | null;
  /** Files on meetings: the files on the notes above, by note (absent or empty: no "Attachments"). */
  files?: MinutesFile[];
  /** AI lane D (16 Dec 2026): "Also include the translation" — the minutes' words in the other language, printed last. */
  translation?: { language: 'en' | 'ar'; text: string } | null;
  /**
   * Arabic version (Dec 2026): the language the PDF is made in — the person who downloads it. The labels above
   * (statusLabel, roleLabel…) stay English in the data and are said in this language when printed. Default English.
   */
  lang?: Lang;
}

/**
 * A formatted note as the PDF prints it: its blocks with their list markers, each run in its faces
 * and decorations, and a link followed by its address (so a printed copy keeps it).
 */
export function printableNote(body: string): PdfRichBlock[] {
  const blocks = parseRichHtml(body);
  const markers = listMarkers(blocks);
  return blocks.map((b, i) => ({
    kind: b.kind,
    ...(b.kind === 'item' ? { level: b.level, marker: markers[i] ?? BULLET } : {}),
    runs: b.runs.flatMap((r): StyledRun[] => {
      const run: StyledRun = {
        text: r.text,
        bold: r.marks.includes('bold'),
        italic: r.marks.includes('italic'),
        underline: r.marks.includes('underline'),
        highlight: r.marks.includes('highlight'),
        ...(r.href ? { href: r.href } : {}),
      };
      return linkNeedsAddress(r) ? [run, { text: ` (${r.href})` }] : [run];
    }),
  }));
}

const MUTED: RGB = [0.42, 0.4, 0.38];
const INK: RGB = [0.11, 0.1, 0.09];

/**
 * The minutes' own type sizes (points). The rest comes from the PDF standard (1.23.11): 9.5 pt
 * text and notes, 10 pt sub-headings, 11 pt section headings, 8.5 pt tables, 14 mm margins, a
 * one-row header and one slim summary strip.
 */
export const MINUTES_TYPE = {
  /** The meeting's title, under the header. */
  title: 15.5,
  /** The facts under the title: when, who, where, how it stands, and the project's details. */
  facts: 8.5,
  /** Who wrote a note and when, at the end of its last line. */
  byline: 7.5,
  /** Small muted lines: the planned time, who prepared and approved the minutes. */
  small: 8,
} as const;

/** Meeting services named in place of a long join link. */
const ONLINE_SERVICES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\.)teams\.(microsoft|live)\.com$/i, 'Microsoft Teams'],
  [/(^|\.)zoom\.(us|com)$/i, 'Zoom'],
  [/^meet\.google\.com$/i, 'Google Meet'],
  [/(^|\.)webex\.com$/i, 'Webex'],
];

/**
 * How the minutes show a meeting's online link: a short label ("Microsoft Teams — join link", or
 * the host's name for another service) that is a link to the whole address, so a long Teams address
 * doesn't run over many lines. Text that isn't a web address is shown as written, not as a link.
 */
export function onlineLinkLabel(link: string, lang: Lang = 'en'): { text: string; href: string | null } {
  const raw = link.trim();
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(raw);
  let url: URL | null = null;
  try {
    url = /\s/.test(raw) ? null : new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    url = null;
  }
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return { text: raw, href: null };
  const host = url.hostname.replace(/^www\./i, '');
  const service = ONLINE_SERVICES.find(([re]) => re.test(host))?.[1];
  return { text: words(lang).t('{service} — join link', { service: service ?? host }), href: hasScheme ? raw : url.href };
}

/**
 * The minutes' header for a project meeting (the staff copy and the client's): the project's picture
 * (or its icon, or its initials, on its colour), the eyebrow and its name, and the badge. Its code,
 * number and client are among the facts under the title.
 */
export function minutesProjectHeader(doc: PdfDocument, project: Pick<MinutesProject, 'name' | 'image' | 'icon' | 'color'>, brandHex: string | undefined, badge: HeaderBadge, lang: Lang = 'en'): void {
  doc.identityHeader({
    image: project.image ?? null, // shown when the PDF can print it, else the icon or the initials
    icon: project.icon && project.icon in PROJECT_ICON_PATHS ? PROJECT_ICON_PATHS[project.icon as ProjectIcon] : null,
    initials: projectInitials(project.name),
    color: project.color ? hexToRgb(project.color, hexToRgb(brandHex ?? '#8B1E1E')) : undefined,
    eyebrow: words(lang).t('Minutes of Meeting'),
    title: project.name,
    badge,
  });
}

/** The meeting's title under the header (an Arabic title is set right-to-left, flush right). */
export function minutesTitle(doc: PdfDocument, title: string): void {
  doc.documentTitle(title, { size: MINUTES_TYPE.title });
}

/**
 * 1.23.11: the minutes' footer (the staff copy and the client's): the company, when it was printed
 * (and, on the staff copy, by whom) and the page number; the website and support address, and the
 * postal address, under them; a client's copy also says it was shared through the product.
 */
export function minutesFooter(brand: Pick<MinutesBrand, 'companyName' | 'websiteUrl' | 'supportEmail' | 'companyAddress' | 'productName'>, printed: string, shared = false, lang: Lang = 'en'): PdfFooter {
  const reach = [brand.websiteUrl, brand.supportEmail].filter((b): b is string => Boolean(b)).map(isolate).join('  ·  ');
  return {
    company: brand.companyName,
    printed,
    extra: [reach, brand.companyAddress ?? '', shared ? words(lang).t('Shared with you through {product}', { product: isolate(brand.productName) }) : ''].filter(Boolean),
  };
}

/** "Printed 10 Nov 2026, 14:05 by Name" in the minutes' zone (an unreadable time: "Printed"). */
export function printedAt(iso: string, tz: string, by?: string | null, lang: Lang = 'en'): string {
  const at = new Date(iso);
  const { t } = words(lang);
  if (Number.isNaN(at.getTime())) return by ? t('Printed by {name}', { name: isolate(by) }) : t('Printed');
  return printedLine(at, tz, by, isolate, lang);
}

/** The project's details among the facts: its name, code, number and client (and, for staff, more). */
export function projectFacts(project: Pick<MinutesProject, 'name' | 'code' | 'number' | 'clientName'>, lang: Lang = 'en'): KeyValueRow[] {
  const { t } = words(lang);
  return [
    [t('Project'), project.name],
    ...(project.code ? [[t('Code'), project.code] as const] : []),
    ...(project.number ? [[t('Project no.'), project.number] as const] : []),
    ...(project.clientName ? [[t('Client'), project.clientName] as const] : []),
  ];
}

/**
 * The Final MOM's content, as approved (or, in the organizer's copy, as drafted): the summary, the
 * discussion by topic, the decisions, the risks and open issues, and the next steps.
 */
export function printFinalMinutes(doc: PdfDocument, c: FinalMinutesContent, lang: Lang = 'en'): void {
  const { t } = words(lang);
  if (c.summary) {
    doc.subheading(t('Summary'));
    doc.text(c.summary, { direction: textDirection(c.summary) });
  }
  if (c.discussion.length > 0) {
    doc.subheading(t('Discussion'), { keepWith: 30 });
    c.discussion.forEach((d, i) => {
      if (i > 0) doc.spacer(3);
      doc.text(d.topic, { bold: true, color: INK, gap: 0.5, direction: textDirection(d.topic) });
      for (const line of d.text.split('\n').filter((l) => l.trim())) doc.text(line.trim(), { gap: 0.5, direction: textDirection(line) });
    });
  }
  if (c.decisions.length > 0) {
    doc.subheading(t('Decisions'), { keepWith: 30 });
    c.decisions.forEach((d, i) => doc.numbered(`${i + 1}.`, d, { direction: textDirection(d) }));
  }
  if (c.risks.length > 0) {
    doc.subheading(t('Risks & Open Issues'), { keepWith: 30 });
    for (const r of c.risks) doc.bullet(r, { direction: textDirection(r) });
  }
  if (c.nextSteps.length > 0) {
    doc.subheading(t('Next Steps'), { keepWith: 30 });
    for (const n of c.nextSteps) doc.bullet(n, { direction: textDirection(n) });
  }
}

/** The company's home zone (Oman) when nothing more specific is configured. */
export const DEFAULT_COMPANY_TIMEZONE = 'Asia/Muscat';

/**
 * The zone every time in the minutes is shown in: the meeting's own zone, else the
 * company zone passed by the caller, else COMPANY_TIMEZONE from the environment, else
 * Asia/Muscat. Invalid names are skipped. Never silently UTC.
 */
export function resolveMinutesTimeZone(meetingTimeZone?: string | null, companyTimeZone?: string | null): string {
  for (const tz of [meetingTimeZone, companyTimeZone, process.env.COMPANY_TIMEZONE, DEFAULT_COMPANY_TIMEZONE]) {
    const name = tz?.trim();
    if (name && isValidTimeZone(name)) return name;
  }
  return DEFAULT_COMPANY_TIMEZONE;
}

// Dates day-month-year and times on the 24-hour clock, as the task and Management PDFs and the daily
// emails write them (lib/export-format): "5 Oct 2026", "1 Oct 2026, 13:15".

/** "5 Oct 2026": the day of an instant in the given zone (a calendar day is read in 'UTC'). */
export function fmtDay(iso: string | null | undefined, timeZone: string, lang: Lang = 'en'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return formatDay(zonedDayKey(d, timeZone), {}, lang);
}

/** "Thursday 1 October 2026" in the given zone. */
export function fmtDate(iso: string, timeZone: string, lang: Lang = 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  // Arabic: "الخميس، 1 أكتوبر 2026" (Oman's month names, Western digits).
  if (lang === 'ar') return formatDate(d, 'ar', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone });
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone,
  }).format(d).replace(',', '');
}

/** "10:00 – 11:30 (GMT+4)" in the given zone (kept left to right inside Arabic text, so the start stays first). */
export function fmtTimeRange(startIso: string, endIso: string | null, tz: string, lang: Lang = 'en'): string {
  const out = fmtTimeRangeEn(startIso, endIso, tz);
  return lang === 'ar' && out !== '—' ? isolate(out) : out;
}

function fmtTimeRangeEn(startIso: string, endIso: string | null, tz: string): string {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return '—';
  const time = (d: Date) => wallClock(d, tz).slice(11);
  const zone = new Intl.DateTimeFormat('en-US', { hour: 'numeric', timeZone: tz, timeZoneName: 'short' }).formatToParts(start).find((p) => p.type === 'timeZoneName')?.value ?? tz;
  if (!endIso) return `${time(start)} (${zone})`;
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) return `${time(start)} (${zone})`;
  return `${time(start)} – ${time(end)} (${zone})`;
}

/** "1 Oct 2026, 13:15" in the given zone. */
export function fmtTimestamp(iso: string, timeZone: string, lang: Lang = 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return formatDateTime(d, timeZone, lang);
}

/**
 * Compose the Minutes of Meeting PDF — one document: when there is a Final MOM it comes first
 * (marked FINAL with who approved it, or DRAFT while it is not approved), followed by the
 * record of the meeting (attendance, agenda, action items, the notes taken); without one, the
 * minutes from the notes, marked as a draft. Arabic titles, names and notes render with real
 * joined glyphs in right-to-left order; all times are shown in the meeting's zone (see
 * `resolveMinutesTimeZone`).
 */
export function buildMinutesPdf(data: MinutesData): Buffer {
  const { meeting, brand, project } = data;
  const tz = resolveMinutesTimeZone(meeting.timeZone, data.companyTimeZone);
  const final = data.final ?? null;
  const approved = final?.status === 'FINAL';
  const lang = data.lang ?? 'en';
  const { t, plural } = words(lang);
  /** A label from the data (English) in the PDF's language. */
  const label = (english: string) => t(english);

  // 1.23.11 footer (owner): the company, "Printed … by …" and the page number; the website, support
  // address and postal address under them. Each user-supplied fragment is bidi-isolated so an Arabic
  // name can't reorder its neighbours.
  const doc = new PdfDocument({
    title: t('Minutes of Meeting: {title}', { title: meeting.title }),
    runningTitle: project ? t('Minutes of Meeting · {title} · {project}', { title: meeting.title, project: project.name }) : t('Minutes of Meeting · {title}', { title: meeting.title }),
    palette: {
      brand: brand.colors?.brand,
      ink: brand.colors?.ink,
      muted: brand.colors?.muted,
      line: brand.colors?.line,
    },
    footer: minutesFooter(brand, printedAt(data.generatedAt, tz, data.generatedByName, lang), false, lang),
    ...(data.logo ? { logo: data.logo } : {}),
    lang,
  });

  // Header, one row: the project's picture (or its icon, or its initials, on its colour) and name for
  // a project meeting; the product masthead for a standalone one. The badge says Final once the Final
  // MOM is approved, Draft until then.
  const badge = approved ? { text: t('Final'), tone: 'success' as const } : { text: t('Draft'), tone: 'warning' as const };
  if (project) minutesProjectHeader(doc, project, brand.colors?.brand, badge, lang);
  else doc.brandHeader({ eyebrow: t('Minutes of Meeting'), title: brand.productName, subtitle: brand.tagline, badge });

  minutesTitle(doc, meeting.title);

  // The facts in two columns. A project meeting: the meeting on the left (when, who, where, how it
  // stands), the project on the right (its code, number, client, owner, status and timeline). A
  // standalone meeting: when on the left; who, where and how it stands on the right.
  const online = meeting.onlineLink?.trim() ? onlineLinkLabel(meeting.onlineLink, lang) : null;
  const when: KeyValueRow[] = [
    [t('Date'), fmtDate(meeting.startAt, tz, lang)],
    [t('Time'), fmtTimeRange(meeting.startAt, meeting.endAt, tz, lang)],
    [t('Time zone'), tz],
  ];
  const how: KeyValueRow[] = [
    // 1.23: the series by name only — no meeting number (that would count earlier meetings).
    ...(data.series ? [[t('Series'), data.series.name] as const] : []),
    [t('Organizer'), meeting.organizerName ?? '—'],
    ...(meeting.location ? [[t('Location'), meeting.location] as const] : []),
    ...(online ? [online.href ? ([t('Online'), online.text, online.href] as const) : ([t('Online'), online.text] as const)] : []),
    [t('Status'), label(meeting.statusLabel)],
  ];
  if (project) {
    doc.keyValueColumns(
      [...when, ...how],
      [
        ...projectFacts(project, lang),
        ...(project.ownerName ? [[t('Owner'), project.ownerName] as const] : []),
        ...(project.statusLabel ? [[t('Project status'), label(project.statusLabel)] as const] : []),
        ...(project.startDate || project.targetDate ? [[t('Timeline'), `${fmtDay(project.startDate, tz, lang)}  –  ${fmtDay(project.targetDate, tz, lang)}`] as const] : []),
      ],
      { size: MINUTES_TYPE.facts },
    );
  } else {
    doc.keyValueColumns([...when, [t('Project'), t('Standalone meeting')]], how, { size: MINUTES_TYPE.facts });
  }

  const decisions = data.notes.filter((n) => n.type === 'DECISION');
  // Action notes already tracked as action items appear once, in the table.
  const actionNotes = data.notes.filter((n) => n.type === 'ACTION' && !n.trackedAsActionItem);
  const discussion = data.notes.filter((n) => n.type !== 'DECISION' && n.type !== 'ACTION');
  const issues = discussion.filter((n) => n.type === 'ISSUE');
  const questions = discussion.filter((n) => n.type === 'QUESTION');
  const talk = discussion.filter((n) => n.type !== 'ISSUE' && n.type !== 'QUESTION');
  const items = data.actionItems ?? [];
  const present = data.attendees.filter((a) => /^(present|late)$/i.test(a.attendanceLabel)).length;
  const covered = data.agenda.filter((a) => a.completed).length;
  const isOpen = (i: MinutesActionItem) => i.open ?? !/^(completed|cancelled)$/i.test(i.statusLabel);
  const openItems = items.filter(isOpen).length;
  // Late: still open and its due day is before the day the PDF is made (in the minutes' zone) — said
  // in words beside the date, so it never rests on colour alone. An item due today is not late yet.
  const madeOn = new Date(data.generatedAt);
  const today = Number.isNaN(madeOn.getTime()) ? null : zonedDayKey(madeOn, tz);
  const isLate = (i: MinutesActionItem) => isOpen(i) && !!i.dueDate && !!today && i.dueDate < today;
  const lateItems = items.filter(isLate).length;
  const dueText = (i: MinutesActionItem) => `${fmtDay(i.dueDate, 'UTC', lang)}${isLate(i) ? ` · ${t('Overdue')}` : ''}`;
  // 1.23: still-open action items of the series' earlier meetings, as of when this PDF is made.
  const carried = data.series?.openFromEarlier ?? [];
  const carryOver = () => {
    if (carried.length === 0) return;
    doc.heading(t('Open from earlier meetings'), { keepWith: 40, aside: plural(carried.length, { one: '{count} open', other: '{count} open' }) });
    carriedTable(doc, carried, dueText, tz, lang);
  };

  // At a glance: four slim tiles.
  doc.spacer(6);
  doc.statTiles([
    { label: t('Attendees present'), value: `${present}/${data.attendees.length}`, tone: 'brand' },
    { label: t('Agenda items covered'), value: `${covered}/${data.agenda.length}`, tone: 'success' },
    { label: t('Decisions made'), value: String(final ? final.content.decisions.length || decisions.length : decisions.length), tone: 'muted' },
    {
      label: t('Open action items'),
      value: String(openItems),
      ...(lateItems ? { note: plural(lateItems, { one: '{count} overdue', other: '{count} overdue' }) } : {}),
      tone: lateItems ? 'danger' : openItems > 0 ? 'warning' : 'success',
    },
  ]);

  /**
   * A note as an item of a list, after a bullet or its number (a formatted note keeps its
   * formatting). Owner (4 Nov, 1.22.2): no author or time under it; a key point says so, small and
   * muted at the end of its last line (on the left for an Arabic note).
   */
  const noteItem = (n: MinutesNote, lead: string = BULLET): void => {
    let direction: 'ltr' | 'rtl';
    if (n.format === 'RICH') {
      doc.richBlocks(printableNote(n.body), { lead });
      direction = textDirection(noteText({ body: n.body, bodyFormat: n.format }));
    } else {
      direction = textDirection(n.body);
      if (lead === BULLET) doc.bullet(n.body, { direction });
      else doc.numbered(lead, n.body, { direction });
    }
    if (n.highlighted) doc.aside(t('Key point'), { size: MINUTES_TYPE.byline, direction });
    doc.spacer(2.5);
  };

  // Notes grouped by kind, with a sub-heading per kind when a section has more than one.
  const noteGroups = (groups: Array<[string, MinutesNote[]]>) => {
    const shown = groups.filter(([, notes]) => notes.length > 0);
    shown.forEach(([label, notes], gi) => {
      if (shown.length > 1) {
        if (gi > 0) doc.spacer(2);
        doc.text(label, { bold: true, color: INK, gap: 1.5, ...(lang === 'ar' ? { direction: 'rtl' as const } : {}) });
      }
      for (const n of notes) noteItem(n);
    });
  };

  // Attendees — role (required/optional), the answer to the invitation and attendance on the day
  // are three different things, so each has its own column. The count sits on the heading's line.
  const attendees = () => {
    if (data.attendees.length === 0) {
      doc.heading(t('Attendees'), { keepWith: 40 });
      doc.text(t('No attendees recorded.'), { color: MUTED });
      return;
    }
    doc.heading(t('Attendees'), {
      keepWith: 40,
      aside: `${plural(data.attendees.length, { one: '{count} invited', other: '{count} invited' })} · ${plural(present, { one: '{count} present', other: '{count} present' })}`,
    });
    const withEmail = data.attendees.some((a) => a.email);
    doc.table(
      [{ header: t('Name') }, ...(withEmail ? [{ header: t('Email') }] : []), { header: t('Role') }, { header: t('Response') }, { header: t('Attendance') }],
      data.attendees.map((a) => [
        a.name,
        ...(withEmail ? [a.email ?? '—'] : []),
        a.external ? `${label(a.roleLabel)} · ${t('Guest')}` : label(a.roleLabel),
        label(a.responseLabel),
        label(a.attendanceLabel),
      ]),
    );
  };

  const agenda = () => {
    doc.heading(t('Agenda'), { keepWith: 40 });
    if (data.agenda.length === 0) {
      doc.text(t('No agenda items were recorded.'), { color: MUTED });
      return;
    }
    doc.table(
      [{ header: '#' }, { header: t('Item') }, { header: t('Presenter') }, { header: t('Planned') }, { header: t('Covered') }],
      data.agenda.map((item, i) => [
        String(i + 1),
        item.title,
        item.presenterName ?? '—',
        item.expectedMinutes != null ? t('{count} min', { count: item.expectedMinutes }) : '—',
        item.completed ? t('Yes') : t('No'),
      ]),
    );
    const planned = data.agenda.reduce((sum, a) => sum + (a.expectedMinutes ?? 0), 0);
    const length = meeting.endAt ? Math.round((new Date(meeting.endAt).getTime() - new Date(meeting.startAt).getTime()) / 60000) : 0;
    if (planned > 0) {
      doc.spacer(2);
      doc.text(length > 0 ? t('Planned time: {planned} min of a {length} min meeting', { planned, length }) : t('Planned time: {planned} min', { planned }), { color: MUTED, size: MINUTES_TYPE.small, gap: 2 });
    }
  };

  /** AI lane D: the translation asked for, last — each paragraph in its own direction (Arabic right to left). */
  const translationPart = () => {
    const tx = data.translation;
    if (!tx?.text.trim()) return;
    doc.partBand(tx.language === 'ar' ? t('Arabic translation') : t('English translation'), { keepWith: 70 });
    doc.statusStrip(t('Translated by AI · the minutes above are the original'), 'muted');
    for (const para of tx.text.replace(/\r\n?/g, '\n').split('\n')) {
      if (!para.trim()) doc.spacer(2);
      else doc.text(para.trim(), { gap: 1, direction: textDirection(para) });
    }
  };

  /**
   * Files on meetings: "Attachments" — each note's files under its name; its pictures six to a row as small
   * thumbnails (at most MAX_NOTE_PICTURES), the rest of them after "+N more"; every other file by name.
   */
  const attachments = () => {
    const files = data.files ?? [];
    if (files.length === 0) return;
    const byNote = new Map<string, MinutesFile[]>();
    for (const f of files) byNote.set(f.noteId, [...(byNote.get(f.noteId) ?? []), f]);
    doc.heading(t('Attachments'), { keepWith: 40, aside: plural(files.length, { one: '{count} file', other: '{count} files' }) });
    let first = true;
    for (const group of byNote.values()) {
      if (!first) doc.spacer(3);
      first = false;
      // The note's label starts with its kind in English ("Decision: …"): said in the PDF's language.
      const kind = lang === 'ar' ? /^([A-Za-z ]+): /.exec(group[0]!.noteLabel) : null;
      const noteLabel = kind && t(kind[1]!) !== kind[1] ? `${t(kind[1]!)}: ${isolate(group[0]!.noteLabel.slice(kind[0].length))}` : group[0]!.noteLabel;
      doc.text(noteLabel, { bold: true, color: INK, size: MINUTES_TYPE.small, gap: 1.5, direction: kind ? 'rtl' : textDirection(group[0]!.noteLabel) });
      const shown: Array<{ f: MinutesFile; image: Buffer }> = [];
      const more: MinutesFile[] = [];
      const listed: MinutesFile[] = [];
      for (const f of group) {
        const image = f.isPicture && f.picture && shown.length < MAX_NOTE_PICTURES ? doc.prepareImage(f.picture) : null;
        if (image) shown.push({ f, image });
        else if (f.isPicture && f.picture !== null && (f.picture === undefined || shown.length >= MAX_NOTE_PICTURES)) more.push(f);
        else listed.push(f);
      }
      if (shown.length) doc.imageGrid(shown.map(({ f, image }) => ({ image, caption: shortName(f.filename) })), { columns: 6, height: 44 });
      if (more.length) doc.text(t('+{count} more: {names}', { count: more.length, names: lang === 'ar' ? more.map((f) => isolate(f.filename)).join('، ') : more.map((f) => f.filename).join(', ') }), { color: MUTED, size: MINUTES_TYPE.small, gap: 1.5 });
      for (const f of listed) doc.bullet(f.filename, { size: MINUTES_TYPE.small, direction: textDirection(f.filename) });
    }
  };

  if (final) {
    // ── The Final MOM first: what was agreed, as approved (or, in the organizer's copy, as drafted) ──
    doc.partBand(t('Final Minutes of Meeting'), { keepWith: 70 });
    const approver = isolate(final.approvedByName ?? '—');
    const at = final.approvedAt ? isolate(fmtTimestamp(final.approvedAt, tz, lang)) : null;
    const approvedBy = at ? t('Approved by {name} on {when}', { name: approver, when: at }) : t('Approved by {name}', { name: approver });
    doc.statusStrip(approved ? t('FINAL · {approved}', { approved: approvedBy }) : t('DRAFT · Not yet approved — these minutes may still change'), approved ? 'success' : 'warning');
    printFinalMinutes(doc, final.content, lang);
    if (approved) {
      // Who wrote and who approved these minutes closes them.
      doc.spacer(6);
      doc.text(t('Prepared by {name}  ·  {approved}', { name: isolate(meeting.organizerName ?? '—'), approved: approvedBy }), {
        color: MUTED,
        size: MINUTES_TYPE.small,
        gap: 2,
        ...(lang === 'ar' ? { direction: 'rtl' as const } : {}),
      });
    }

    // ── Then the record of the meeting: who came, the agenda, the action items and every note ──
    // The part's heading goes with the attendees (kept whole when they are a small section).
    doc.section(() => {
      doc.partBand(t('Meeting record'), { keepWith: 70 });
      attendees();
    });
    doc.section(agenda);
    if (items.length > 0) {
      doc.section(() => {
        doc.heading(t('Action Items'), { keepWith: 40 });
        actionItemsTable(doc, items, dueText, lang);
      });
    }
    doc.section(carryOver);
    doc.heading(t('Notes taken during the meeting'), { keepWith: 30 });
    if (data.notes.length === 0) {
      doc.text(t('No notes were taken.'), { color: MUTED });
    } else {
      noteGroups([
        [t('Decisions'), decisions],
        [t('Action items noted'), actionNotes],
        [t('Issues'), issues],
        [t('Questions'), questions],
        [t('Discussion'), talk.filter((n) => n.type !== 'INFORMATION')],
        [t('Information'), talk.filter((n) => n.type === 'INFORMATION')],
      ]);
    }
    attachments();
    translationPart();
    return doc.build();
  }

  // ── No Final MOM yet: the minutes from the notes, marked as a draft ──
  const summaryText = meeting.description?.trim() ?? '';
  if (summaryText) {
    doc.heading(t('Summary'));
    doc.text(summaryText);
  }
  doc.section(attendees);
  doc.section(agenda);

  if (decisions.length > 0) {
    doc.heading(t('Decisions'), { keepWith: 30 });
    decisions.forEach((n, i) => noteItem(n, `${i + 1}.`));
  }

  if (items.length > 0 || actionNotes.length > 0) {
    doc.heading(t('Action Items'), { keepWith: 40 });
    if (items.length > 0) actionItemsTable(doc, items, dueText, lang);
    if (actionNotes.length > 0) {
      if (items.length > 0) {
        doc.spacer(4);
        doc.text(t('Also noted during the meeting'), { bold: true, color: INK, gap: 1.5 });
      }
      for (const n of actionNotes) noteItem(n);
    }
  }
  doc.section(carryOver);

  // Risks & open issues: what could go wrong, and what is still unanswered.
  if (issues.length + questions.length > 0) {
    doc.heading(t('Risks & Open Issues'), { keepWith: 30 });
    noteGroups([
      [t('Issues'), issues],
      [t('Questions'), questions],
    ]);
  }

  // The rest of the discussion.
  doc.heading(t('Discussion & Notes'), { keepWith: 30 });
  if (talk.length === 0) {
    doc.text(t('No discussion notes were recorded.'), { color: MUTED });
  } else {
    noteGroups([
      [t('Discussion'), talk.filter((n) => n.type !== 'INFORMATION')],
      [t('Information'), talk.filter((n) => n.type === 'INFORMATION')],
    ]);
  }

  // Next steps: the open action items, soonest first, each with its owner and due day.
  const next = items.filter(isOpen).sort((a, b) => (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31'));
  if (next.length > 0) {
    doc.heading(t('Next Steps'), { keepWith: 30 });
    for (const i of next) {
      const who = i.ownerName ? isolate(i.ownerName) : t('unassigned');
      const what = lang === 'ar' ? isolate(i.description) : i.description;
      doc.bullet(i.dueDate ? t('{what} — {who}, by {due}', { what, who, due: dueText(i) }) : t('{what} — {who}', { what, who }), { direction: lang === 'ar' ? 'rtl' : textDirection(i.description) });
    }
  }

  attachments();
  translationPart();
  return doc.build();
}

/** A file's name as a thumbnail's caption: short enough for a sixth of the page (its full name is in the app). */
function shortName(name: string): string {
  return name.length > 22 ? `${name.slice(0, 20)}…` : name;
}

/** 1.23: the series' earlier open items — what, from which meeting, who, when it is due, where it stands, its task. */
function carriedTable(doc: PdfDocument, items: MinutesCarriedItem[], dueText: (i: MinutesActionItem) => string, tz: string, lang: Lang = 'en'): void {
  const { t } = words(lang);
  const withTask = items.some((i) => i.taskKey);
  doc.table(
    [{ header: t('Action') }, { header: t('From') }, { header: t('Owner') }, { header: t('Due') }, { header: t('Status') }, ...(withTask ? [{ header: t('Task') }] : [])],
    items.map((i) => [
      i.description,
      fmtDay(i.meetingStartAt, tz, lang),
      i.ownerName || t('Unassigned'),
      i.dueDate ? dueText(i) : '—',
      t(i.statusLabel),
      ...(withTask ? [i.taskKey ?? '—'] : []),
    ]),
  );
}

/** The meeting's tracked action items: what, who, when it is due (and whether that has passed), how urgent, where it stands, its task. */
function actionItemsTable(doc: PdfDocument, items: MinutesActionItem[], dueText: (i: MinutesActionItem) => string, lang: Lang = 'en'): void {
  const { t } = words(lang);
  const withTask = items.some((i) => i.taskKey);
  doc.table(
    [{ header: t('Action') }, { header: t('Owner') }, { header: t('Due') }, { header: t('Priority') }, { header: t('Status') }, ...(withTask ? [{ header: t('Task') }] : [])],
    items.map((i) => [
      i.description,
      i.ownerName || t('Unassigned'),
      i.dueDate ? dueText(i) : '—',
      t(i.priorityLabel),
      t(i.statusLabel),
      ...(withTask ? [i.taskKey ?? '—'] : []),
    ]),
  );
}
