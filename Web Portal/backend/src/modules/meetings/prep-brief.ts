import { createHash } from 'node:crypto';
import { shiftDayKey, zonedDayKey, zonedStartOfDay } from '../../lib/due-date';

/**
 * AI for meetings — the meeting prep brief (owner item 10, 16 Dec 2026). Owner's decision: it is delivered on the
 * MORNING of the meeting day, in the Morning brief / daily email (lane feat/ai-daily calls prepBriefsForUserOnDate),
 * and on the meeting page ("Prep brief"). No separate notice before the meeting.
 *
 * Facts, gathered with the reader's own permissions: the previous meeting (MeetingSeries, else the repeat, else the
 * project's last meeting) — its open action items and its decisions — and the project's overdue tasks. A rule-written
 * text always (no AI needed); an AI summary when one was written for exactly these facts in the reader's language
 * (cached in the AI jobs table under `prep-brief:<meeting>:<day>:<locale>:<facts key>`; written early in the morning
 * by a sweep, or when someone presses "Summarize with AI").
 */

export const PREP_BRIEF_JOB = 'prep-brief' as const;
export const MAX_BRIEF_ACTIONS = 15;
export const MAX_BRIEF_TASKS = 10;
export const MAX_BRIEF_DECISIONS = 10;
/** The morning sweep writes the day's AI summaries from this hour (company time). */
export const MORNING_HOUR = 5;

export type BriefLocale = 'en' | 'ar';
export const localeOf = (v: string | null | undefined): BriefLocale => (v === 'ar' ? 'ar' : 'en');

export interface BriefMeeting {
  id: string;
  title: string;
  startAt: Date;
  timeZone: string | null;
  status: string;
  projectId: string | null;
  projectName: string | null;
  organizerId: string;
  /** The company it belongs to (its project's main company, else its own): the per-company switch. */
  companyId: string | null;
}

export interface PrepBriefStore {
  meeting(id: string): Promise<BriefMeeting | null>;
  /** The meeting before this one: in its MeetingSeries, else its repeat, else its project's last (not cancelled or deleted). */
  previousMeeting(meetingId: string): Promise<{ id: string; title: string; startAt: Date } | null>;
  openActionItems(meetingId: string): Promise<Array<{ id: string; text: string; assigneeId: string | null; dueDate: Date | null }>>;
  /** The decisions of a meeting: its Final MOM's, else its DECISION notes (plain words). */
  decisions(meetingId: string): Promise<string[]>;
  /** The project's open tasks due before `before` (not done, not archived, not waiting for approval). */
  overdueTasks(projectId: string, before: Date): Promise<Array<{ id: string; key: string; title: string; dueDate: Date; assigneeIds: string[] }>>;
  /** Meetings (scheduled or in progress) starting in [from, to) that this person organizes or is invited to and hasn't declined. */
  meetingsOf(userId: string, from: Date, to: Date): Promise<string[]>;
  /** Every such meeting starting in [from, to), with the people who'd get its brief (organizer + not declined). */
  meetingsBetween(from: Date, to: Date): Promise<Array<{ id: string; userIds: string[] }>>;
  names(userIds: string[]): Promise<Map<string, string>>;
}

export interface BriefReader {
  id: string;
  roles: string[];
  locale: BriefLocale;
}

export interface PrepFacts {
  meeting: { id: string; title: string; startAt: string; day: string };
  previous: { id: string; title: string; day: string } | null;
  openActions: Array<{ id: string; text: string; owner: string | null; due: string | null; overdue: boolean }>;
  moreActions: number;
  decisions: string[];
  project: { id: string; name: string } | null;
  overdueTasks: Array<{ id: string; key: string; title: string; due: string; owners: string[] }>;
  moreTasks: number;
}

export interface PrepBrief {
  meetingId: string;
  title: string;
  startAt: string;
  locale: BriefLocale;
  facts: PrepFacts;
  /** Rule-written, in the reader's language (always there). */
  text: string;
  /** The AI's summary for these facts in this language, when one was written. */
  summary: string | null;
  /** The cache key of these facts (the AI job's subject). */
  subject: string;
  empty: boolean;
}

export interface PrepBriefDeps {
  store: PrepBriefStore;
  canViewMeeting(userId: string, roles: string[], meetingId: string): Promise<boolean>;
  canSeeProject(user: { id: string; roles: string[] }, projectId: string): Promise<boolean>;
  /** A person's roles and language (null: not an active user). */
  reader(userId: string): Promise<BriefReader | null>;
  /** Is the prep brief on for this meeting (System Settings → AI for meetings, per company)? */
  enabled(meeting: BriefMeeting): Promise<boolean>;
  /** The AI summary written for this subject, if any. */
  cachedSummary(subject: string): Promise<string | null>;
  timeZone: string;
  now?: () => Date;
}

const factsKey = (f: PrepFacts) =>
  createHash('sha1')
    .update(JSON.stringify([f.previous?.id ?? null, f.openActions.map((a) => [a.id, a.owner, a.due]), f.moreActions, f.decisions, f.overdueTasks.map((t) => [t.id, t.due]), f.moreTasks]))
    .digest('hex')
    .slice(0, 12);

export const isEmptyBrief = (f: PrepFacts) => !f.openActions.length && !f.decisions.length && !f.overdueTasks.length;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The rule-written brief (no AI), in English or Modern Standard Arabic; Western digits. */
export function briefText(f: PrepFacts, locale: BriefLocale): string {
  const overdue = f.openActions.filter((a) => a.overdue).length;
  const actions = f.openActions.length + f.moreActions;
  const tasks = f.overdueTasks.length + f.moreTasks;
  if (locale === 'ar') {
    const parts: string[] = [];
    if (f.previous && (actions || f.decisions.length)) {
      const bits = [actions ? `${actions} من بنود العمل المفتوحة${overdue ? ` (${overdue} منها متأخرة)` : ''}` : '', f.decisions.length ? `${f.decisions.length} من القرارات` : ''].filter(Boolean);
      parts.push(`من الاجتماع السابق «${f.previous.title}» (${f.previous.day}): ${bits.join(' و')}.`);
    }
    if (f.project && tasks) parts.push(`في المشروع «${f.project.name}»: ${tasks} من المهام المتأخرة.`);
    return parts.join(' ') || 'لا توجد بنود مفتوحة من الاجتماع السابق ولا مهام متأخرة في المشروع.';
  }
  const parts: string[] = [];
  if (f.previous && (actions || f.decisions.length)) {
    const bits = [actions ? `${plural(actions, 'open action item')}${overdue ? ` (${overdue} overdue)` : ''}` : '', f.decisions.length ? plural(f.decisions.length, 'decision') : ''].filter(Boolean);
    parts.push(`From the last meeting, “${f.previous.title}” (${f.previous.day}): ${bits.join(' and ')}.`);
  }
  if (f.project && tasks) parts.push(`${f.project.name}: ${plural(tasks, 'overdue task')}.`);
  return parts.join(' ') || 'Nothing open from the last meeting and no overdue project tasks.';
}

/** The AI's instructions and the facts (only these) for a 2–4 sentence summary in the reader's language. */
export function prepBriefPrompt(f: PrepFacts, locale: BriefLocale): { system: string; prompt: string } {
  const system = [
    'You write a short prep brief for someone about to attend a business meeting: 2 to 4 plain sentences on what is still open and what needs attention.',
    'Use only the facts given: never invent names, dates, numbers, tasks or decisions. Mention the most urgent items (overdue first).',
    locale === 'ar' ? 'Write in Modern Standard Arabic, with Western digits (0-9).' : 'Write in English.',
    'Reply with ONLY JSON: {"summary": string}.',
  ].join('\n');
  const prompt = [
    `Meeting: ${f.meeting.title} on ${f.meeting.day}`,
    f.previous ? `Previous meeting: ${f.previous.title} on ${f.previous.day}` : 'Previous meeting: none',
    f.openActions.length
      ? `Open action items from it:\n${f.openActions.map((a) => `- ${a.text}${a.owner ? ` (owner: ${a.owner})` : ''}${a.due ? ` (due ${a.due}${a.overdue ? ', overdue' : ''})` : ''}`).join('\n')}${f.moreActions ? `\n- and ${f.moreActions} more` : ''}`
      : '',
    f.decisions.length ? `Decisions it made:\n${f.decisions.map((d) => `- ${d}`).join('\n')}` : '',
    f.project && f.overdueTasks.length
      ? `Overdue tasks of the project ${f.project.name}:\n${f.overdueTasks.map((t) => `- ${t.key} ${t.title} (due ${t.due}${t.owners.length ? `, ${t.owners.join(', ')}` : ''})`).join('\n')}${f.moreTasks ? `\n- and ${f.moreTasks} more` : ''}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system, prompt };
}

/** A summary the AI wrote, checked (PREP_BRIEF_SCHEMA). */
export function readBriefSummary(answer: unknown): string | null {
  const s = answer && typeof answer === 'object' ? (answer as { summary?: unknown }).summary : null;
  const out = typeof s === 'string' ? s.trim().slice(0, 1200) : '';
  return out || null;
}

export function createPrepBriefs(deps: PrepBriefDeps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const tz = deps.timeZone;

  /** The facts this reader may see for a meeting they can open; null when they can't (or it is off). */
  async function factsFor(reader: BriefReader, meetingId: string): Promise<{ meeting: BriefMeeting; facts: PrepFacts } | null> {
    const meeting = await store.meeting(meetingId);
    if (!meeting || !(await deps.canViewMeeting(reader.id, reader.roles, meetingId))) return null;
    if (!(await deps.enabled(meeting))) return null;
    const at = now();
    const today = zonedDayKey(at, tz);
    const prev = await store.previousMeeting(meetingId);
    const previous = prev && (await deps.canViewMeeting(reader.id, reader.roles, prev.id)) ? prev : null;
    const project = meeting.projectId && (await deps.canSeeProject({ id: reader.id, roles: reader.roles }, meeting.projectId)) ? { id: meeting.projectId, name: meeting.projectName ?? '' } : null;
    const [actions, decisions, tasks] = await Promise.all([
      previous ? store.openActionItems(previous.id) : Promise.resolve([]),
      previous ? store.decisions(previous.id) : Promise.resolve([]),
      project ? store.overdueTasks(project.id, zonedStartOfDay(today, tz)) : Promise.resolve([]),
    ]);
    const names = await store.names([...new Set([...actions.flatMap((a) => (a.assigneeId ? [a.assigneeId] : [])), ...tasks.flatMap((t) => t.assigneeIds)])]);
    const day = (d: Date) => zonedDayKey(d, tz);
    const shownActions = actions.slice(0, MAX_BRIEF_ACTIONS).map((a) => {
      const due = a.dueDate ? day(a.dueDate) : null;
      return { id: a.id, text: a.text.slice(0, 300), owner: a.assigneeId ? (names.get(a.assigneeId) ?? null) : null, due, overdue: !!due && due < today };
    });
    const facts: PrepFacts = {
      meeting: { id: meeting.id, title: meeting.title, startAt: meeting.startAt.toISOString(), day: day(meeting.startAt) },
      previous: previous ? { id: previous.id, title: previous.title, day: day(previous.startAt) } : null,
      openActions: shownActions,
      moreActions: Math.max(0, actions.length - MAX_BRIEF_ACTIONS),
      decisions: decisions.slice(0, MAX_BRIEF_DECISIONS).map((d) => d.slice(0, 300)),
      project,
      overdueTasks: tasks.slice(0, MAX_BRIEF_TASKS).map((t) => ({ id: t.id, key: t.key, title: t.title.slice(0, 300), due: day(t.dueDate), owners: t.assigneeIds.map((id) => names.get(id) ?? '').filter(Boolean) })),
      moreTasks: Math.max(0, tasks.length - MAX_BRIEF_TASKS),
    };
    return { meeting, facts };
  }

  /** The cache key of these facts in this language on the meeting's day. */
  const subjectOf = (facts: PrepFacts, locale: BriefLocale) => `${facts.meeting.id}:${facts.meeting.day}:${locale}:${factsKey(facts)}`;

  async function briefFor(reader: BriefReader, meetingId: string): Promise<PrepBrief | null> {
    const found = await factsFor(reader, meetingId);
    if (!found) return null;
    const { meeting, facts } = found;
    const subject = subjectOf(facts, reader.locale);
    const empty = isEmptyBrief(facts);
    return {
      meetingId: meeting.id,
      title: meeting.title,
      startAt: meeting.startAt.toISOString(),
      locale: reader.locale,
      facts,
      text: briefText(facts, reader.locale),
      summary: empty ? null : await deps.cachedSummary(subject).catch(() => null),
      subject,
      empty,
    };
  }

  /**
   * For the Morning brief / daily email (lane feat/ai-daily): the prep briefs of a person's meetings on a day
   * (YYYY-MM-DD, company calendar) — only meetings with something in their brief, earliest first, in their language.
   */
  async function prepBriefsForUserOnDate(userId: string, date: string): Promise<PrepBrief[]> {
    const reader = await deps.reader(userId);
    if (!reader) return [];
    const ids = await store.meetingsOf(userId, zonedStartOfDay(date, tz), zonedStartOfDay(shiftDayKey(date, 1), tz));
    const out: PrepBrief[] = [];
    for (const id of ids) {
      const b = await briefFor(reader, id).catch(() => null);
      if (b && !b.empty) out.push(b);
    }
    return out.sort((a, b) => a.startAt.localeCompare(b.startAt));
  }

  /**
   * The morning sweep's work: for today's meetings (from MORNING_HOUR, company time), each (facts, language) whose
   * AI summary isn't written yet — one per subject. The caller starts a job for each (never more than `limit`).
   */
  async function morningWork(limit: number, written: (subject: string) => Promise<boolean>): Promise<Array<{ subject: string; userId: string; facts: PrepFacts; locale: BriefLocale }>> {
    const at = now();
    const today = zonedDayKey(at, tz);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(at));
    if (hour < MORNING_HOUR) return [];
    const meetings = await store.meetingsBetween(zonedStartOfDay(today, tz), zonedStartOfDay(shiftDayKey(today, 1), tz));
    const work = new Map<string, { subject: string; userId: string; facts: PrepFacts; locale: BriefLocale }>();
    for (const m of meetings) {
      for (const userId of m.userIds) {
        if (work.size >= limit) return [...work.values()];
        const reader = await deps.reader(userId);
        if (!reader) continue;
        const found = await factsFor(reader, m.id).catch(() => null);
        if (!found || isEmptyBrief(found.facts)) continue;
        const subject = subjectOf(found.facts, reader.locale);
        if (work.has(subject) || (await written(subject))) continue;
        work.set(subject, { subject, userId, facts: found.facts, locale: reader.locale });
      }
    }
    return [...work.values()];
  }

  return { factsFor, briefFor, prepBriefsForUserOnDate, morningWork, subjectOf };
}

export type PrepBriefs = ReturnType<typeof createPrepBriefs>;
