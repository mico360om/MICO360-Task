/**
 * AI for projects · Plan from a sentence (feature 8): "Office fit-out, 6 weeks, start 1 Jan" becomes phases
 * (milestones) and tasks with dates, for a person to review and edit before anything is saved.
 *
 * The server reads the start and the length from the sentence itself and works out every date with the company's
 * working days and holidays. The AI only proposes names and the order and length of the work in working days
 * (PLAN_SCHEMA); anything outside the plan is pulled inside it, anything that doesn't fit is dropped, and a name
 * that says a number the sentence doesn't is left out. The plain plan (four phases) is there at once and whenever
 * the AI is off, slow or unusable.
 */
import { addWorkingDays, nextWorkingDay, shiftDay, weekdayOf, workingDaysBetween, type WorkCalendar } from '../../lib/working-days';
import { cutChars, wellFormed } from '../ai/ai-text';
import { numberSet, onlyKnownNumbers } from './numbers';
import { writeIn, type Lang } from './lang';

export const DEFAULT_WEEKS = 4;
export const MAX_PHASES = 8;
export const MAX_TASKS_PER_PHASE = 10;
export const MAX_ITEMS = 80;
/** At most a year of work. */
export const MAX_WORKING_DAYS = 260;
const TITLE_MAX = 200;
const TEXT_MAX = 1000;

export type PlanPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

export interface PlanFrame {
  /** A name for a new project (the sentence's first part). */
  name: string;
  start: string;
  end: string;
  /** Working days from start to end, both counted. */
  workingDays: number;
  /** What the sentence said itself (else the defaults were used). */
  said: { start: boolean; length: boolean };
}

export interface PlanItem {
  /** Its place in the draft ("p1", "p1.2"): the review screen keys rows by it. */
  ref: string;
  kind: 'milestone' | 'task';
  title: string;
  description: string | null;
  /** The phase (milestone) it belongs to. */
  phase: string;
  start: string;
  due: string;
  priority: PlanPriority;
}

export interface PlanDraft extends PlanFrame {
  items: PlanItem[];
}

// ── Reading the sentence ─────────────────────────────────────────────────────

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const WEEKDAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const western = (s: string) => s.replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - (d.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660)));
const pad = (n: number) => String(n).padStart(2, '0');
const validDay = (y: number, m: number, d: number) => {
  const key = `${y}-${pad(m)}-${pad(d)}`;
  return m >= 1 && m <= 12 && d >= 1 && d <= 31 && new Date(`${key}T12:00:00Z`).toISOString().slice(0, 10) === key ? key : null;
};
/** A day and month without a year: the next one on or after today. */
const nextOf = (m: number, d: number, today: string) => {
  const y = Number(today.slice(0, 4));
  const thisYear = validDay(y, m, d);
  return thisYear && thisYear >= today ? thisYear : validDay(y + 1, m, d);
};
const monthOf = (word: string) => MONTHS[word.toLowerCase().slice(0, 4)] ?? MONTHS[word.toLowerCase().slice(0, 3)];

/** The start the sentence names ("start 1 Jan", "from 2027-01-04", "Jan 4th", "04/01/2027", "next Monday", "tomorrow"), or null. */
export function startFrom(text: string, today: string): string | null {
  const t = western(text);
  let m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t);
  if (m) return validDay(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\b/.exec(t);
  if (m) return validDay(m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1]));
  const month = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${month}\\.?(?:,?\\s+(\\d{4}))?\\b`, 'i').exec(t);
  if (m) return m[3] ? validDay(Number(m[3]), monthOf(m[2]!)!, Number(m[1])) : nextOf(monthOf(m[2]!)!, Number(m[1]), today);
  m = new RegExp(`\\b${month}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i').exec(t);
  if (m) return m[3] ? validDay(Number(m[3]), monthOf(m[1]!)!, Number(m[2])) : nextOf(monthOf(m[1]!)!, Number(m[2]), today);
  if (/\btomorrow\b/i.test(t)) return shiftDay(today, 1);
  if (/\btoday\b|\bnow\b/i.test(t)) return today;
  m = /\b(?:next|this|on)\s+(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)[a-z]*\b/i.exec(t);
  if (m) {
    const want = WEEKDAYS[m[1]!.toLowerCase()]!;
    const ahead = (want - weekdayOf(today) + 7) % 7 || 7;
    return shiftDay(today, ahead);
  }
  if (/\bnext\s+week\b/i.test(t)) return shiftDay(today, 7 - weekdayOf(today) || 7);
  if (/\bnext\s+month\b/i.test(t)) {
    const y = Number(today.slice(0, 4));
    const mo = Number(today.slice(5, 7));
    return mo === 12 ? `${y + 1}-01-01` : `${y}-${pad(mo + 1)}-01`;
  }
  return null;
}

/** The length the sentence names: working days ("15 working days"), calendar days, weeks or months — or null. */
export function lengthFrom(text: string): { n: number; unit: 'working-days' | 'days' | 'weeks' | 'months' } | null {
  const t = western(text);
  let m = /\b(\d{1,3})\s*(?:-\s*)?(?:working|work|business)\s+days?\b/i.exec(t);
  if (m) return { n: Number(m[1]), unit: 'working-days' };
  m = /\b(\d{1,3})\s*(?:-\s*)?(days?|weeks?|wks?|months?|mos?)\b/i.exec(t) ?? /(\d{1,3})\s*(يوم|أيام|ايام|أسبوع|اسبوع|أسابيع|اسابيع|شهر|أشهر|اشهر|شهور)/.exec(t);
  if (!m) return null;
  const u = m[2]!.toLowerCase();
  const unit = /^d|يوم|يام/.test(u) ? 'days' : /^w|سبوع|سابيع/.test(u) ? 'weeks' : 'months';
  return { n: Number(m[1]), unit };
}

/** A name for the project: the sentence up to its first comma, full stop or dash (at most 80 characters). */
export function nameFrom(text: string): string {
  const first = text.split(/[,.;\n–—]| - /)[0]!.trim();
  return cutChars(wellFormed(first || text.trim()), 80) || 'New project';
}

/** The plan's frame from a sentence: its start (snapped to a working day), end and length in working days. */
export function planFrame(text: string, today: string, cal: WorkCalendar): PlanFrame {
  const said = startFrom(text, today);
  const start = nextWorkingDay(said ?? shiftDay(today, 1), cal);
  const len = lengthFrom(text);
  let end: string;
  if (!len || len.n <= 0) end = shiftDay(start, DEFAULT_WEEKS * 7 - 1);
  else if (len.unit === 'working-days') end = addWorkingDays(start, Math.min(len.n, MAX_WORKING_DAYS) - 1, cal);
  else if (len.unit === 'days') end = shiftDay(start, len.n - 1);
  else if (len.unit === 'weeks') end = shiftDay(start, len.n * 7 - 1);
  else {
    const y = Number(start.slice(0, 4));
    const mo = Number(start.slice(5, 7)) - 1 + len.n;
    const d = Number(start.slice(8, 10));
    const yy = y + Math.floor(mo / 12);
    const mm = (mo % 12) + 1;
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    end = shiftDay(`${yy}-${pad(mm)}-${pad(Math.min(d, last))}`, -1);
  }
  // The last working day on or before the end; never before the start, never past a year of work.
  let workingDays = Math.max(1, workingDaysBetween(shiftDay(start, -1), end, cal));
  if (workingDays > MAX_WORKING_DAYS) workingDays = MAX_WORKING_DAYS;
  const last = addWorkingDays(start, workingDays - 1, cal);
  return { name: nameFrom(text), start, end: last, workingDays, said: { start: said !== null, length: len !== null } };
}

// ── The plain plan ───────────────────────────────────────────────────────────

const PLAIN_PHASES: Record<Lang, { title: string; share: number; tasks: string[] }[]> = {
  en: [
    { title: 'Plan and design', share: 0.15, tasks: ['Agree the scope and requirements', 'Make the plan and schedule'] },
    { title: 'Prepare', share: 0.2, tasks: ['Order materials and services', 'Book people and equipment'] },
    { title: 'Do the work', share: 0.5, tasks: ['Carry out the main work', 'Check progress every week'] },
    { title: 'Check and hand over', share: 0.15, tasks: ['Inspect and fix what is left', 'Hand over and close'] },
  ],
  ar: [
    { title: 'التخطيط والتصميم', share: 0.15, tasks: ['الاتفاق على النطاق والمتطلبات', 'إعداد الخطة والجدول الزمني'] },
    { title: 'التحضير', share: 0.2, tasks: ['طلب المواد والخدمات', 'حجز الأفراد والمعدات'] },
    { title: 'التنفيذ', share: 0.5, tasks: ['تنفيذ الأعمال الرئيسية', 'متابعة التقدم أسبوعيًا'] },
    { title: 'الفحص والتسليم', share: 0.15, tasks: ['الفحص وإصلاح الملاحظات المتبقية', 'التسليم والإغلاق'] },
  ],
};
const DONE: Record<Lang, (phase: string) => string> = { en: (p) => `${p} done`, ar: (p) => `اكتمال ${p}` };

interface Span {
  title: string;
  description?: string | null;
  startDay: number;
  days: number;
  priority?: PlanPriority;
}

/** Phases with their tasks, in working-day numbers (0 = the first day), into dated items. */
function itemsOf(phases: (Span & { tasks: Span[] })[], frame: PlanFrame, cal: WorkCalendar, lang: Lang): PlanItem[] {
  const total = frame.workingDays;
  const dayAt = (i: number) => addWorkingDays(frame.start, Math.max(0, Math.min(total - 1, i)), cal);
  const clamp = (s: Span) => {
    const from = Math.max(0, Math.min(total - 1, Math.round(s.startDay)));
    const days = Math.max(1, Math.min(total - from, Math.round(s.days)));
    return { from, to: from + days - 1 };
  };
  const items: PlanItem[] = [];
  phases.slice(0, MAX_PHASES).forEach((p, i) => {
    const ps = clamp(p);
    const phase = p.title;
    p.tasks.slice(0, MAX_TASKS_PER_PHASE).forEach((t, j) => {
      const ts = clamp(t);
      items.push({ ref: `p${i + 1}.${j + 1}`, kind: 'task', title: t.title, description: t.description ?? null, phase, start: dayAt(ts.from), due: dayAt(ts.to), priority: t.priority ?? 'NORMAL' });
    });
    items.push({ ref: `p${i + 1}`, kind: 'milestone', title: DONE[lang](phase), description: p.description ?? null, phase, start: dayAt(ps.from), due: dayAt(ps.to), priority: 'HIGH' });
  });
  return items.slice(0, MAX_ITEMS);
}

export function plainPlan(frame: PlanFrame, cal: WorkCalendar, lang: Lang = 'en'): PlanDraft {
  const total = frame.workingDays;
  let at = 0;
  const plain = PLAIN_PHASES[lang];
  const phases = plain.map((p, i) => {
    const last = i === plain.length - 1;
    const days = last ? Math.max(1, total - at) : Math.max(1, Math.round(total * p.share));
    const startDay = Math.min(at, total - 1);
    at += days;
    const half = Math.max(1, Math.floor(days / 2));
    return {
      title: p.title,
      startDay,
      days,
      tasks: [
        { title: p.tasks[0]!, startDay, days: half },
        { title: p.tasks[1]!, startDay: startDay + (days > 1 ? half : 0), days: Math.max(1, days - half) },
      ],
    };
  });
  return { ...frame, items: itemsOf(phases, frame, cal, lang) };
}

// ── The AI's plan ────────────────────────────────────────────────────────────

/** The AI's instructions, ending with the viewer's language (owner, 16 Dec 2026). */
export const planSystem = (lang: Lang): string => [
  'You plan projects for a construction and facilities company. Turn the request into phases and tasks.',
  'Days are WORKING days numbered from 0 (the first day of the plan). Every phase and task must fit inside the plan.',
  'Reply with ONLY JSON: {"phases": [{"title": string (a short phase name, no number), "startDay": integer, "days": integer,',
  ' "tasks": [{"title": string (a short task, starting with a verb), "description": string (one sentence, or ""), "startDay": integer, "days": integer, "priority": "LOW"|"NORMAL"|"HIGH"|"URGENT"}]}]}.',
  `At most ${MAX_PHASES} phases and ${MAX_TASKS_PER_PHASE} tasks per phase. Don't write numbers the request doesn't say.`,
  writeIn(lang),
].join('\n');

export function planPrompt(text: string, frame: PlanFrame): string {
  return [`Request: ${cutChars(wellFormed(text), 1000)}`, `The plan has ${frame.workingDays} working days (day 0 to day ${frame.workingDays - 1}).`].join('\n');
}

const PRIORITIES: PlanPriority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

/**
 * The AI's answer as a draft — or null when it gives nothing usable (the plain plan is kept). Names that say a
 * number the request doesn't are left out (a task) or emptied (a description); phases and tasks are pulled inside the plan.
 */
export function acceptPlan(answer: Record<string, unknown>, text: string, frame: PlanFrame, cal: WorkCalendar, lang: Lang = 'en'): PlanDraft | null {
  const known = numberSet(text, String(frame.workingDays), String(frame.workingDays - 1), '0');
  const clean = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? cutChars(wellFormed(v.trim()), max) : null);
  const named = (v: unknown) => {
    const s = clean(v, TITLE_MAX);
    return s && onlyKnownNumbers(s, known) ? s : null;
  };
  if (!Array.isArray(answer.phases)) return null;
  const phases: (Span & { tasks: Span[] })[] = [];
  for (const raw of answer.phases.slice(0, MAX_PHASES)) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    const title = named(p.title);
    const startDay = int(p.startDay);
    const days = int(p.days);
    if (!title || startDay === null || days === null || startDay >= frame.workingDays) continue;
    const tasks: Span[] = [];
    for (const rawT of Array.isArray(p.tasks) ? p.tasks.slice(0, MAX_TASKS_PER_PHASE) : []) {
      if (!rawT || typeof rawT !== 'object') continue;
      const t = rawT as Record<string, unknown>;
      const tTitle = named(t.title);
      const tStart = int(t.startDay);
      const tDays = int(t.days);
      if (!tTitle || tStart === null || tDays === null || tStart >= frame.workingDays) continue;
      const desc = clean(t.description, TEXT_MAX);
      tasks.push({
        title: tTitle,
        description: desc && onlyKnownNumbers(desc, known) ? desc : null,
        startDay: tStart,
        days: tDays,
        priority: PRIORITIES.includes(t.priority as PlanPriority) ? (t.priority as PlanPriority) : 'NORMAL',
      });
    }
    phases.push({ title, startDay, days, tasks });
  }
  if (!phases.length) return null;
  return { ...frame, items: itemsOf(phases, frame, cal, lang) };
}
