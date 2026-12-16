import { shiftDayKey, todayKey, zonedStartOfDay } from '../../lib/due-date';
import { wallClock } from '../../lib/export-format';
import { buildTaskTimeline } from '../activity/task-history-extra';
import { withoutHiddenBlockers } from '../activity/hidden-blockers';
import type { MicoAiDataPort, Viewer } from '../mico-ai/mico-ai-data';
import type { MicoAiTools } from '../mico-ai/mico-ai-tools';
import type { ResultRow } from '../mico-ai/mico-ai-types';
import type { Lang } from '../../lib/i18n-core';
import { translator } from '../../lib/server-i18n';
import { dayWordsIn, sentenceIn } from '../../lib/reader-sentences';

/**
 * AI for the working day (Dec 2026): the facts each helper gives the AI — gathered with the person's own
 * permissions only (MICO AI's read-only tools and data port: the project-access rule, the meeting rule, the
 * company pick). These facts are also what the person sees when AI is off or slow (the deterministic fallback).
 */

export interface TaskLine {
  id: string;
  key: string;
  title: string;
  project: string | null;
  /** 'YYYY-MM-DD' or null. */
  due: string | null;
  /** Days late (overdue list only). */
  late?: number | null;
}

export interface MeetingLine {
  id: string;
  title: string;
  /** 'HH:MM', company time. */
  time: string;
  location: string | null;
  /** The meetings lane's prep brief for it (Morning brief → Today's meetings), when one is written. */
  prep?: string | null;
}

export interface ChangeLine {
  taskId: string | null;
  key: string | null;
  title: string | null;
  who: string;
  what: string;
  /** 'YYYY-MM-DD HH:MM', company time. */
  at: string;
}

export interface BriefFacts {
  /** Today, company time. */
  day: string;
  overdue: TaskLine[];
  dueToday: TaskLine[];
  blocked: TaskLine[];
  meetings: MeetingLine[];
  /** Others' changes on the person's projects since `since` (newest first; at most MAX_CHANGES listed). */
  changes: { total: number; items: ChangeLine[] };
  /** The evening before (17:00 company time yesterday), ISO. */
  since: string;
}

export const MAX_LIST = 8;
export const MAX_CHANGES = 8;
/** "Overnight" starts at this hour yesterday, company time. */
const EVENING_HOUR = 17;

type ToolsPort = Pick<MicoAiTools, 'run'>;
type DataPort = Pick<MicoAiDataPort, 'accessibleProjectIds' | 'meetings' | 'activity' | 'memberships' | 'people' | 'findTask'>;

const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A search_tasks row as a task line (its ref is the task: anything else is left out). */
function taskLine(r: ResultRow): TaskLine | null {
  if (!r.ref || r.ref.type !== 'task') return null;
  const v = r.values;
  return { id: r.ref.id, key: str(v.key) ?? r.ref.label, title: clip(str(v.title), 140), project: str(v.project), due: str(v.due), late: num(v.overdueDays) };
}

/**
 * The morning brief's facts for one person, now: their overdue, due-today and blocked tasks (MICO AI's
 * search_tasks, as "me": the same rows My Tasks would list), their own meetings today (the meeting rule), and
 * what others changed since yesterday evening on the projects they belong to.
 */
export async function gatherBrief(deps: { tools: ToolsPort; data: DataPort; timeZone: string }, viewer: Viewer, now: Date): Promise<BriefFacts> {
  const { tools, data, timeZone } = deps;
  const day = todayKey(timeZone, now);
  const since = new Date(zonedStartOfDay(shiftDayKey(day, -1), timeZone).getTime() + EVENING_HOUR * 3_600_000);
  const tasksOf = async (args: Record<string, unknown>) => {
    const out = await tools.run(viewer, 'search_tasks', { assignee: 'me', ...args });
    return out.rows.map(taskLine).filter((t): t is TaskLine => !!t);
  };
  const [overdue, dueToday, blocked, projectIds, people] = await Promise.all([
    tasksOf({ status: 'overdue' }),
    tasksOf({ status: 'open', dueFrom: day, dueTo: day }),
    tasksOf({ status: 'blocked' }),
    data.accessibleProjectIds(viewer),
    data.people(viewer),
  ]);
  const nameOf = new Map(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim() || p.username]));

  // Meetings today that are theirs (they run it, made it or are invited), not cancelled.
  const dayStart = zonedStartOfDay(day, timeZone);
  const dayEnd = new Date(zonedStartOfDay(shiftDayKey(day, 1), timeZone).getTime() - 1);
  const found = await data.meetings(viewer, { projectIds, from: dayStart, to: dayEnd, limit: 30, around: dayStart });
  const meetings = found.rows
    .filter((m) => m.status !== 'CANCELLED' && (m.organizerId === viewer.userId || m.createdById === viewer.userId || m.attendeeUserIds.includes(viewer.userId)))
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
    .map((m): MeetingLine => ({ id: m.id, title: clip(m.title, 120), time: wallClock(m.startAt, timeZone).slice(11), location: m.location ? clip(m.location, 80) : null }));

  // Their projects: the ones they belong to, within what they may see (an administrator's too: theirs, not all).
  const mine = (await data.memberships(projectIds)).filter((m) => m.userId === viewer.userId).map((m) => m.projectId);
  const theirs = [...new Set(mine)].filter((id) => projectIds === null || projectIds.includes(id));
  let changes: BriefFacts['changes'] = { total: 0, items: [] };
  if (theirs.length) {
    const page = await data.activity({ projectIds: theirs, from: since, to: now, limit: 100 });
    const others = page.rows.filter((e) => e.userId !== viewer.userId && !!e.projectId && theirs.includes(e.projectId));
    // A change about a task they can't open (a blocker elsewhere) is left out, as the task panel does.
    const canOpen = async (taskId: string) => !!(await data.findTask(projectIds, taskId));
    const shown = await withoutHiddenBlockers(others, canOpen);
    const items = shown.slice(0, MAX_CHANGES).map((e): ChangeLine => {
      const who = nameOf.get(e.userId) || 'Someone';
      const item = buildTaskTimeline([{ id: e.id, action: e.action, actorName: who, createdAt: e.createdAt.toISOString(), meta: (e.meta as Record<string, unknown> | null) ?? null }])[0];
      return { taskId: e.task?.id ?? null, key: e.task?.key ?? null, title: e.task ? clip(e.task.title, 120) : null, who, what: clip(item ? item.text : e.action.toLowerCase().replace(/_/g, ' '), 160), at: wallClock(e.createdAt, timeZone) };
    });
    changes = { total: shown.length + Math.max(0, page.total - page.rows.length), items };
  }

  return {
    day,
    overdue: overdue.slice(0, MAX_LIST),
    dueToday: dueToday.slice(0, MAX_LIST),
    blocked: blocked.slice(0, MAX_LIST),
    meetings: meetings.slice(0, MAX_LIST),
    changes,
    since: since.toISOString(),
  };
}

/** Counts as the facts say them (the lists are cut at MAX_LIST; the counts are not). */
export interface BriefCounts {
  overdue: number;
  dueToday: number;
  blocked: number;
  meetings: number;
  changes: number;
}

const taskText = (t: TaskLine) => `${t.key} ${t.title}${t.project ? ` (${t.project})` : ''}${t.due ? `, due ${t.due}` : ''}${t.late ? `, ${t.late} days late` : ''}`;

/** The facts as the AI reads them — and as the grounding check reads them. */
export function briefFactsText(f: BriefFacts): string {
  const list = (title: string, rows: string[]) => `${title}: ${rows.length}${rows.length ? `\n${rows.map((r) => `- ${r}`).join('\n')}` : ''}`;
  return [
    `Today: ${f.day}`,
    list('Overdue tasks', f.overdue.map(taskText)),
    list('Due today', f.dueToday.map(taskText)),
    list('Blocked', f.blocked.map(taskText)),
    list('Meetings today', f.meetings.map((m) => `${m.time} ${m.title}${m.location ? ` at ${m.location}` : ''}${m.prep ? ` — prep: ${m.prep}` : ''}`)),
    `${list('Changes by others since yesterday evening', f.changes.items.map((c) => `${c.who} ${c.what}${c.key ? ` on ${c.key} ${c.title ?? ''}` : ''}`))}${f.changes.total > f.changes.items.length ? `\n(${f.changes.total} changes in all)` : ''}`,
  ].join('\n');
}

/** Nothing to say: no tasks, meetings or changes. */
export function briefIsEmpty(f: BriefFacts): boolean {
  return !f.overdue.length && !f.dueToday.length && !f.blocked.length && !f.meetings.length && !f.changes.total;
}

// ── Catch me up ──────────────────────────────────────────────────────────────

/** What task_details gave, kept to what the panel shows and the AI reads. */
export interface CatchUpFacts {
  key: string;
  title: string;
  status: string | null;
  priority: string | null;
  due: string | null;
  late: number | null;
  assignees: string | null;
  progress: number | null;
  description: string | null;
  checklist: { open: string[]; done: number; total: number };
  comments: { by: string; at: string; text: string }[];
  history: { at: string | null; who: string; what: string }[];
  blockedBy: { key: string; title: string; status: string }[];
  meeting: { title: string; date: string } | null;
}

interface TaskDetails {
  description?: string | null;
  checklist?: { item: string; done: boolean }[];
  comments?: { by: string; at: string; text: string }[];
  history?: { at: string | null; who: string; what: string }[];
  blockedBy?: { key: string; title: string; status: string }[];
  meeting?: { title: string; date: string } | null;
}

/** task_details' answer as catch-up facts; null when the task isn't one the person can see. */
export function catchUpFactsOf(out: { rows: ResultRow[]; details?: unknown; error?: string }): CatchUpFacts | null {
  const row = out.rows[0];
  if (out.error || !row) return null;
  const v = row.values;
  const d = (out.details ?? {}) as TaskDetails;
  const checklist = d.checklist ?? [];
  return {
    key: str(v.key) ?? '',
    title: str(v.title) ?? '',
    status: str(v.status),
    priority: str(v.priority),
    due: str(v.due),
    late: num(v.overdueDays),
    assignees: str(v.assignees),
    progress: num(v.progress),
    description: d.description ?? null,
    checklist: { open: checklist.filter((c) => !c.done).map((c) => c.item).slice(0, 10), done: checklist.filter((c) => c.done).length, total: checklist.length },
    comments: (d.comments ?? []).slice(-10),
    history: (d.history ?? []).slice(0, 15),
    blockedBy: (d.blockedBy ?? []).slice(0, 10),
    meeting: d.meeting ?? null,
  };
}

export function catchUpFactsText(f: CatchUpFacts, today: string): string {
  const lines = [
    `Today: ${today}`,
    `Task: ${f.key} ${f.title}`,
    `Status: ${f.status ?? 'unknown'}${f.priority ? `; priority ${f.priority}` : ''}${f.due ? `; due ${f.due}` : '; no due date'}${f.late ? `; ${f.late} days late` : ''}${f.progress !== null ? `; progress ${f.progress}%` : ''}`,
    `Assigned to: ${f.assignees || 'nobody'}`,
    f.description ? `Description: ${f.description}` : 'Description: none',
    `Checklist: ${f.checklist.done} of ${f.checklist.total} done${f.checklist.open.length ? `; open: ${f.checklist.open.join('; ')}` : ''}`,
    f.blockedBy.length ? `Waiting on: ${f.blockedBy.map((b) => `${b.key} ${b.title} (${b.status})`).join('; ')}` : 'Waiting on: nothing',
    f.meeting ? `From the meeting: ${f.meeting.title} on ${f.meeting.date}` : '',
    `Latest changes (newest first):\n${f.history.map((h) => `- ${h.at ?? ''} ${h.who} ${h.what}`).join('\n') || '- none'}`,
    `Latest comments (oldest first):\n${f.comments.map((c) => `- ${c.at} ${c.by}: ${c.text}`).join('\n') || '- none'}`,
  ];
  return lines.filter(Boolean).join('\n');
}

/**
 * Where we are and what's next, without AI: the facts themselves (AI off, slow, or its words not grounded). In the
 * reader's language (Arabic version, Dec 2026: the words in locales/ar/e-sentences.json under `catchUp|`); English
 * by default, word for word as before.
 */
export function plainCatchUp(f: CatchUpFacts, lang: Lang = 'en'): { where: string; next: string[]; risks: string[] } {
  const T = translator(lang);
  const status = f.status ? T.t(f.status, undefined, 'value') : T.t('open', undefined, 'catchUp');
  const due = f.due ? dayWordsIn(f.due, lang) : null;
  const where = [
    f.progress !== null && f.progress > 0 && f.progress < 100 ? T.t('{key} is {status} ({pct}%)', { key: f.key, status, pct: f.progress }, 'catchUp') : T.t('{key} is {status}', { key: f.key, status }, 'catchUp'),
    due ? (f.late ? T.plural(f.late, { one: 'due {due}, {count} days late', other: 'due {due}, {count} days late' }, { due }, 'catchUp') : T.t('due {due}', { due }, 'catchUp')) : T.t('no due date', undefined, 'catchUp'),
    f.checklist.total ? T.t('checklist {done} of {total} done', { done: f.checklist.done, total: f.checklist.total }, 'catchUp') : '',
    f.history[0] ? T.t('last change: {who} {what}', { who: f.history[0].who, what: sentenceIn(f.history[0].what, lang) }, 'catchUp') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const next = f.checklist.open.slice(0, 5);
  const last = f.comments[f.comments.length - 1];
  if (!next.length && last) next.push(T.t('Answer the latest comment from {by}: “{text}”', { by: last.by, text: clip(last.text, 120) }, 'catchUp'));
  const risks = [
    ...(f.late ? [T.plural(f.late, { one: 'Overdue by {count} days', other: 'Overdue by {count} days' }, undefined, 'catchUp')] : []),
    ...f.blockedBy.filter((b) => !/done|complete/i.test(b.status)).map((b) => T.t('Waiting on {key} {title}', { key: b.key, title: b.title }, 'catchUp')),
    ...(f.assignees ? [] : [T.t('Nobody is assigned', undefined, 'catchUp')]),
  ];
  return { where, next, risks };
}

// ── Inbox to tasks: the plain split ──────────────────────────────────────────

const BULLET = /^\s*(?:[-*•·▪◦‣–—]|\d{1,3}[.)]|\(?[a-z]\)|\[ ?\]|☐)\s+/i;
/** WhatsApp's "[16/12/2026, 09:14] Omar: " and "16/12/2026, 09:14 - Omar: " prefixes. */
const WHATSAPP = /^\s*\[?\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]M)?\]?\s*(?:-\s*)?[^:]{1,40}:\s*/i;
const EMAIL_HEADER = /^\s*(from|to|cc|bcc|sent|date|subject|re|fw|fwd)\s*:/i;
const GREETING = /^\s*(hi|hello|dear|thanks|thank you|regards|best regards|kind regards|cheers|مرحبا|السلام عليكم|شكرا|مع التحية)\b[^.!?\n]{0,25}[,!.]?\s*$/i;

/**
 * Without AI: each line or bullet of the text that reads like something to do becomes a proposed task (no people,
 * no dates — the person fills them in). Email headers, WhatsApp time stamps, greetings and sign-offs are left out.
 */
export function plainSplit(text: string, max = 30): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (EMAIL_HEADER.test(raw)) continue;
    const line = raw.replace(WHATSAPP, '').replace(BULLET, '').replace(/\s+/g, ' ').trim();
    if (line.length < 3 || GREETING.test(line) || /^>/.test(line)) continue;
    out.push(line.length > 200 ? `${line.slice(0, 199)}…` : line);
    if (out.length >= max) break;
  }
  return out;
}
