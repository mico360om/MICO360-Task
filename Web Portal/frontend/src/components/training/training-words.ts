import type { CertificateRef, CertificateStatus, CourseCard, Difficulty, EnrolmentStatus, GroupKey, LessonKind, ModuleOutline, MyCourseState, MyTraining, TrainingModule } from '../../api/training';
import { dayKeyIn, dayText, instantDayText } from '../../lib/i18n/day-words-l10n';
import { currentLang, msg, plural, t } from '../../lib/i18n';
import { fmtDate } from '../../lib/i18n/format';

/**
 * Training's words, in one place (pure, tested). Dates the site's way: "14 Nov", "14 Nov 2027" (another year).
 * Arabic version (Dec 2026): the maps hold English marked with msg() — the place that shows one calls t(); the
 * sentences are t()/plural(), and days in Arabic come from lib/i18n/format.
 */

export const DIFFICULTY_WORDS: Record<Difficulty, string> = { BEGINNER: msg('Beginner'), INTERMEDIATE: msg('Intermediate'), ADVANCED: msg('Advanced') };

export const LESSON_KIND_WORDS: Record<LessonKind, string> = { VIDEO: msg('Video'), GUIDE: msg('Step-by-step guide'), DOCUMENT: msg('Document'), QUIZ: msg('Quiz') };

export const STATUS_WORDS: Record<EnrolmentStatus, string> = {
  NOT_STARTED: msg('Not started'),
  IN_PROGRESS: msg('In progress'),
  COMPLETED: msg('Completed'),
  REVIEW: msg('Review the changes'),
  RETAKE: msg('Retake due'),
};

export const CERTIFICATE_WORDS: Record<CertificateStatus, string> = { VALID: msg('Valid'), EXPIRED: msg('Expired'), REVOKED: msg('Revoked') };

/** "5 min", "1 h", "1 h 25 min"; '' for none. */
export function minutesText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m === 0) return '';
  if (m < 60) return t('{m} min', { m });
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? t('{h} h {rest} min', { h, rest }) : t('{h} h', { h });
}

/** "1 lesson", "6 lessons". */
export const lessonsText = (n: number) => plural(n, { one: '{count} lesson', other: '{count} lessons' });

/** "1 module", "8 modules". */
export const modulesText = (n: number) => plural(n, { one: '{count} module', other: '{count} modules' });

/**
 * How far along (1.23.30 review: in lessons, not a percentage): "0 of 3 lessons"; the one course with modules:
 * "4 of 8 modules" (only the modules the person sees).
 */
export function progressWords(c: Pick<CourseCard, 'lessonCount'> & { mine: Pick<MyCourseState, 'lessonsDone' | 'modules'> }): string {
  const m = c.mine.modules;
  if (m) return plural(m.total, { one: '{done} of {count} module', other: '{done} of {count} modules' }, { done: m.done });
  return plural(c.lessonCount, { one: '{done} of {count} lesson', other: '{done} of {count} lessons' }, { done: c.mine.lessonsDone });
}

/** D3: "New for your role: 2" (modules added for a grown role after the course was finished). */
export const newForRoleText = (n: number) => t('New for your role: {n}', { n });

/** A module's state for the person: "Not started", "In progress · 2 of 5 lessons", "Done · 3 Nov 2026". */
export function moduleStatusWords(m: Pick<ModuleOutline, 'status' | 'lessonsDone' | 'lessonCount' | 'doneAt'>): string {
  if (m.status === 'DONE') return m.doneAt ? t('Done · {day}', { day: instantDay(m.doneAt) }) : t('Done');
  if (m.status === 'IN_PROGRESS') return plural(m.lessonCount, { one: 'In progress · {done} of {count} lesson', other: 'In progress · {done} of {count} lessons' }, { done: m.lessonsDone });
  return t('Not started');
}

/** A day key in the page's language when it isn't English ("14 نوفمبر 2026"), never moved by a time zone. */
function localDay(key: string, year: boolean): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(key ?? '')) return '';
  return fmtDate(`${key.slice(0, 10)}T12:00:00Z`, { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

/** A day ('YYYY-MM-DD') without the year when it is this year's: "14 Nov"; "14 Nov 2027". */
export function shortDay(key: string, now: Date = new Date()): string {
  const year = key.slice(0, 4) !== String(now.getFullYear());
  return currentLang() === 'en' ? dayText(key, { year }) : localDay(key, year);
}

/** An instant's day in the device's zone: "3 Nov 2026". */
/** qa124: a certificate's days are given in the company's time zone (as its PDF), when one is passed. */
export const instantDay = (iso: string, timeZone?: string) => {
  if (currentLang() === 'en') return instantDayText(iso, timeZone);
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : localDay(dayKeyIn(d, timeZone), true);
};

/** "Due 14 Nov" (null without a due day). */
export function dueText(mine: Pick<MyCourseState, 'dueDay'>, now: Date = new Date()): string | null {
  return mine.dueDay ? t('Due {day}', { day: shortDay(mine.dueDay, now) }) : null;
}

/** "4.5 · 12 ratings", "No ratings yet". */
export function ratingText(rating: { average: number | null; count: number }): string {
  if (!rating.count || rating.average === null) return t('No ratings yet');
  return plural(rating.count, { one: '{average} · {count} rating', other: '{average} · {count} ratings' }, { average: rating.average.toFixed(1).replace(/\.0$/, '') });
}

export type CourseAction = 'start' | 'resume' | 'review' | 'changes' | 'retake';

/**
 * What the course page's (and a card's) main button does, by where the person is. D3: a finished course with modules
 * new for the person's grown role stays Completed, and its button is Continue (to the first of them).
 */
export function courseAction(mine: Pick<MyCourseState, 'enrolled' | 'status' | 'progressPct'> & Partial<Pick<MyCourseState, 'newForRole'>>): CourseAction {
  if (mine.status === 'RETAKE') return 'retake';
  if (mine.status === 'REVIEW') return 'changes';
  if (mine.status === 'COMPLETED') return (mine.newForRole ?? 0) > 0 ? 'resume' : 'review';
  if (!mine.enrolled || (mine.status === 'NOT_STARTED' && mine.progressPct === 0)) return 'start';
  return 'resume';
}

export type ChipTone = 'overdue' | 'due' | 'done';

/**
 * A course card's one chip (12 Nov §3): "Overdue · was due 9 Nov", "Done", "Due 17 Nov", "Review the changes" or
 * "Retake due"; none otherwise — how far along is said in lessons beside it (progressWords, 1.23.30 review).
 */
export function cardChip(m: Pick<MyCourseState, 'status' | 'overdue' | 'dueDay'>, now: Date = new Date()): { text: string; tone: ChipTone } | null {
  if (m.status !== 'COMPLETED' && m.overdue && m.dueDay) return { text: t('Overdue · was due {day}', { day: shortDay(m.dueDay, now) }), tone: 'overdue' };
  if (m.status === 'COMPLETED') return { text: t('Done'), tone: 'done' };
  if (m.dueDay) return { text: t('Due {day}', { day: shortDay(m.dueDay, now) }), tone: 'due' };
  if (m.status === 'REVIEW') return { text: t('Review the changes'), tone: 'due' };
  if (m.status === 'RETAKE') return { text: t('Retake due'), tone: 'due' };
  return null;
}

/** How urgent a course is (12 Nov §2): overdue, then the nearest due day, then started, then not started. */
function urgency(c: CourseCard): number {
  const m = c.mine;
  if (m.overdue) return 0;
  if (m.dueDay) return 1;
  if (m.status !== 'NOT_STARTED') return 2;
  return 3;
}

export function byUrgency(a: CourseCard, b: CourseCard): number {
  return (
    urgency(a) - urgency(b) ||
    (a.mine.dueDay ?? '9999-99-99').localeCompare(b.mine.dueDay ?? '9999-99-99', 'en') ||
    Number(b.mine.mandatory) - Number(a.mine.mandatory) ||
    a.title.localeCompare(b.title, 'en')
  );
}

/**
 * My learning (12 Nov §2, R6, R9): "Up next" — the most urgent course; "To do" — the rest, in the same order (a
 * review or retake too); "Done"; and the certificates no Done card carries ("Older certificates"). Each course once.
 * 1.23.34: with nothing open, the built-in course the server offers (`suggested`: optional, not finished) is Up next —
 * after a finished course with modules new for the person's role (dashboardFocus puts that one first); while anything
 * else is open it isn't listed here (it stays in All courses).
 */
export function learningGroups(d: Pick<MyTraining, 'assigned' | 'inProgress' | 'completed' | 'certificates'> & Partial<Pick<MyTraining, 'suggested'>>): { upNext: CourseCard | null; todo: CourseCard[]; done: CourseCard[]; olderCertificates: CertificateRef[] } {
  const seen = new Set<string>();
  const open = [...d.assigned, ...d.inProgress].filter((c) => c.mine.status !== 'COMPLETED' && !seen.has(c.id) && (seen.add(c.id), true)).sort(byUrgency);
  const done = d.completed.filter((c) => !seen.has(c.id) && (seen.add(c.id), true));
  const onCards = new Set(done.map((c) => (c.mine.certificate && c.mine.certificate.status !== 'REVOKED' ? c.mine.certificate.id : null)).filter((id): id is string => !!id));
  const s = d.suggested;
  const offered = s && !open.length && !seen.has(s.id) && (s.mine.status === 'NOT_STARTED' || s.mine.status === 'IN_PROGRESS') && !done.some((c) => c.mine.newForRole > 0) ? s : null;
  return { upNext: open[0] ?? offered, todo: open.slice(1), done, olderCertificates: d.certificates.filter((c) => !onCards.has(c.id)) };
}

/**
 * A quiz's start page (1.23.36): what to expect, one fact each — "4 questions", "Pass mark 70%", "Try as often as you
 * like" (or "2 tries left"), and "About 3 min" (or, with a time limit, "10 min to answer").
 */
export function quizFacts(q: { questionCount: number; passMark: number; maxAttempts: number | null; attemptsUsed: number; timeLimitMinutes: number | null }, minutes: number): string[] {
  const left = q.maxAttempts === null ? null : Math.max(0, q.maxAttempts - q.attemptsUsed);
  const tries = left === null ? t('Try as often as you like') : left === 0 ? t('No tries left') : plural(left, { one: '{count} try left', other: '{count} tries left' });
  return [
    questionsText(q.questionCount),
    t('Pass mark {mark}%', { mark: q.passMark }),
    tries,
    ...(q.timeLimitMinutes ? [t('{time} to answer', { time: minutesText(q.timeLimitMinutes) })] : minutesText(minutes) ? [t('About {time}', { time: minutesText(minutes) })] : []),
  ];
}

/** "2:05" for a countdown (minutes:seconds; hours when needed: "1:02:05"). */
export function clockLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** "1 attempt left", "Unlimited attempts" (null = unlimited). */
export function attemptsLeftText(max: number | null, used: number): string {
  if (max === null) return t('Unlimited attempts');
  const left = Math.max(0, max - used);
  return left === 0 ? t('No attempts left') : plural(left, { one: '{count} attempt left', other: '{count} attempts left' });
}

/** "1 question", "8 questions". */
export const questionsText = (n: number) => plural(n, { one: '{count} question', other: '{count} questions' });

/** "14 November 2026": an instant's day with the month in full (in a time zone when given). */
export const longInstantDay = (iso: string, timeZone?: string) => (currentLang() === 'en' ? instantDayText(iso, timeZone, { month: 'long' }) : instantDay(iso, timeZone));

/**
 * The features' and groups' names in the page's language. api/training.ts keeps the server's English (an exact copy of
 * its types), so the words are marked here for translation and every training screen shows them through these.
 */
const MODULE_WORDS: Record<TrainingModule, string> = {
  tasks: msg('Tasks'),
  board: msg('Kanban board'),
  meetings: msg('Meetings & minutes'),
  calendar: msg('Calendar'),
  projects: msg('Projects'),
  rooms: msg('Meeting rooms'),
  reports: msg('Reports'),
  management: msg('Management'),
  chat: msg('Chat'),
  'mico-ai': 'MICO AI',
  admin: msg('Admin settings'),
  portal: msg('Client portal'),
  training: msg('Learning Hub'),
  general: msg('General'),
};
export const moduleLabel = (m: TrainingModule): string => t(MODULE_WORDS[m] ?? m);

const GROUP_WORDS: Record<GroupKey, string> = {
  everyone: msg('Everyone (all staff)'),
  admins: msg('Administrators'),
  employees: msg('Employees'),
  clients: msg('Clients'),
  'project-runners': msg('People who run a project'),
  'training-managers': msg('Training managers'),
};
export const groupLabel = (g: GroupKey): string => t(GROUP_WORDS[g] ?? g);
