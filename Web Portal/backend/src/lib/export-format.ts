/**
 * Shared wording and formatting for exported documents (reports and task details), so Excel and
 * PDF files read the same as the apps: day names, company-time clock times, status and priority
 * labels and the status colours.
 */
import { STATUS_KINDS, STATUS_TONES } from './colour-scheme';
import { exportT, type Lang } from './export-i18n';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Arabic version (Dec 2026): month and day names as written in Oman (Intl's ar-OM), Western digits. */
export const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/**
 * 'YYYY-MM-DD' → '30 Sep 2026' (a calendar day, never shifted by a time zone): the day before the
 * month and three-letter months (never "Sept", as en-GB's Intl writes September). With
 * `{ weekday: true, year: false }` → 'Wed 30 Sep'; with `{ year: false }` → '30 Sep'.
 */
export function formatDay(key: string | null | undefined, { weekday = false, year = true }: { weekday?: boolean; year?: boolean } = {}, lang: Lang = 'en'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key ?? '');
  if (!m) return '';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ar = lang === 'ar';
  // Arabic: '30 سبتمبر 2026', with the day's name 'الأربعاء 30 سبتمبر' (the month in full: Arabic has no short form).
  const day = weekday ? `${(ar ? WEEKDAYS_AR : WEEKDAYS)[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]} ` : '';
  return `${day}${d} ${(ar ? MONTHS_AR : MONTHS)[mo - 1]}${year ? ` ${m[1]}` : ''}`;
}

/** One clock per time zone: making one takes far longer than reading it. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockOf(timeZone: string): Intl.DateTimeFormat {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    clocks.set(timeZone, clock);
  }
  return clock;
}

/** The wall-clock time of an instant in a time zone, 'YYYY-MM-DD HH:mm' (for Excel). */
export function wallClock(at: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    clockOf(timeZone)
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** '1 Oct 2026, 10:00' in the given time zone ('1 أكتوبر 2026، 10:00' in Arabic). */
export function formatDateTime(at: Date, timeZone: string, lang: Lang = 'en'): string {
  const w = wallClock(at, timeZone);
  return `${formatDay(w.slice(0, 10), {}, lang)}${lang === 'ar' ? '،' : ','} ${w.slice(11)}`;
}

/**
 * 1.23.11: the PDF footer's words — "Printed 10 Nov 2026, 14:05 by Aisha Khan" (owner, 10 Nov), in
 * company time; a copy shared with a client names no one. `name` wraps the name (the PDFs isolate
 * it, so an Arabic name keeps its place).
 */
export function printedLine(at: Date, timeZone: string, by?: string | null, name: (s: string) => string = (s) => s, lang: Lang = 'en'): string {
  const tr = exportT(lang);
  const when = formatDateTime(at, timeZone, lang);
  return by ? tr.t('Printed {when} by {name}', { when, name: name(by) }) : tr.t('Printed {when}', { when });
}

export const PRIORITY_LABEL: Record<string, string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent', SUPER_URGENT: 'Super Urgent' };
/** A priority's name ('High'; 'عالية' in Arabic). */
export const priorityLabel = (p: string | null | undefined, lang: Lang = 'en'): string => {
  const en = PRIORITY_LABEL[p ?? ''];
  return en ? exportT(lang).t(en) : (p ?? '');
};

/** Column categories in board order, with the apps' labels and colours. */
export const CATEGORY_ORDER = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'DONE'] as const;
export const CATEGORY_LABEL: Record<string, string> = {
  BACKLOG: 'Backlog',
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  BLOCKED: 'Blocked',
  REVIEW: 'Review',
  DONE: 'Done',
};
/** 1.23.8: the one colour scheme's status colours (lib/colour-scheme.ts, the website's copy), on paper. */
export const CATEGORY_COLOR: Record<string, string> = Object.fromEntries(STATUS_KINDS.map((k) => [k, STATUS_TONES[k].light.fill]));
/** A status column category's name ('In progress'; 'قيد التنفيذ' in Arabic). */
export const categoryLabel = (c: string, lang: Lang = 'en'): string => {
  const en = CATEGORY_LABEL[c];
  return en ? exportT(lang).t(en) : c;
};

/** The brand colour of the web app (#8B1E1E). */
export const BRAND = '#8B1E1E';

/** A safe file-name part: letters, digits and dashes ('' when the text has none of them). */
export function slugPart(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .toLowerCase()
    .slice(0, 60);
}

/** A safe file-name part: letters, digits and dashes. */
export function fileSlug(text: string): string {
  return slugPart(text) || 'export';
}
