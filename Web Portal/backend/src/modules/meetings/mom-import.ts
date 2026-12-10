import { ConflictError, ForbiddenError, ValidationError } from '../../lib/http-errors';
import { normalizeFinalMinutes, type FinalMinutesContent } from './final-minutes';
import type { ActionItemStatus, Priority } from './action-item-repository';

/**
 * Import from previous MOM (owner, 2–3 Dec 2026; design docs/superpowers/specs/2026-12-03-mom-import-design.md).
 * The rules, without the database: what an earlier meeting offers, what is already in this one, which
 * chosen parts are taken, and how discussion points and decisions join this meeting's Final MOM draft.
 * The earlier meeting is only ever read.
 */

export interface SourceAttendee {
  id: string;
  userId: string | null;
  externalName: string | null;
  externalEmail: string | null;
  role: 'REQUIRED' | 'OPTIONAL';
  department: string | null;
}

export interface SourceAgendaItem {
  id: string;
  title: string;
  ownerId: string | null;
  expectedMinutes: number | null;
  position: number;
}

export interface SourceActionItem {
  id: string;
  description: string;
  assigneeId: string | null;
  dueDate: Date | null;
  priority: Priority;
  status: ActionItemStatus;
  progress: number;
  completedAt: Date | null;
  taskId: string | null;
  agendaItemId: string | null;
  copiedFromId: string | null;
}

export interface SourceNote {
  type: string;
  /** The note's words (a formatted note's text, without markup). */
  text: string;
  agendaTitle: string | null;
}

/** Everything an earlier meeting offers. */
export interface MeetingContents {
  meeting: { id: string; title: string; startAt: Date; projectId: string | null };
  attendees: SourceAttendee[];
  agenda: SourceAgendaItem[];
  actionItems: SourceActionItem[];
  /** Its Final MOM (draft or approved), if it has one. */
  finalMinutes: FinalMinutesContent | null;
  /**
   * Whether that Final MOM is final (APPROVED) or still a draft (absent: a draft). 1.34.1 (review 7 Dec 2026,
   * row 17): a draft is offered only to someone who may edit the source meeting (finalMinutesShown).
   */
  finalMinutesStatus?: 'DRAFT' | 'APPROVED';
  notes: SourceNote[];
}

/** The meeting being imported into, as it is now. */
export interface TargetState {
  meeting: { id: string; title: string; status: string; projectId: string | null; organizerId: string };
  attendees: Array<{ userId: string | null; externalName: string | null; externalEmail: string | null }>;
  agenda: Array<{ id: string; title: string }>;
  actionItems: Array<{ id: string; copiedFromId: string | null }>;
  finalMinutes: { content: FinalMinutesContent; status: 'DRAFT' | 'APPROVED' } | null;
}

export interface PreviewOptions {
  /** May this person add people (manage the meeting)? Without it there is no People part. */
  canImportPeople: boolean;
  /** companies: the user ids who may be invited to this meeting (absent: anyone). */
  invitable?: ReadonlySet<string>;
}

export interface ImportPreview {
  source: { id: string; title: string; startAt: string; projectId: string | null };
  canImportPeople: boolean;
  /** The Final MOM is approved: discussion points and decisions can't be added until it is reopened. */
  finalMinutesLocked: boolean;
  attendees: Array<SourceAttendee & { already: boolean; invitable: boolean }>;
  agendaItems: Array<Omit<SourceAgendaItem, 'position'> & { already: boolean }>;
  actionItems: Array<{
    id: string;
    description: string;
    assigneeId: string | null;
    dueDate: string | null;
    priority: Priority;
    status: ActionItemStatus;
    /** Finished (completed or cancelled): listed unticked. */
    done: boolean;
    agendaTitle: string | null;
    already: boolean;
  }>;
  discussion: Array<{ index: number; topic: string; text: string; already: boolean }>;
  decisions: Array<{ index: number; text: string; already: boolean }>;
}

/** What the person chose. Discussion points and decisions are the preview's indexes. */
export interface ImportSelection {
  attendeeIds: string[];
  agendaItemIds: string[];
  actionItems: Array<{ id: string; assigneeId?: string | null; dueDate?: Date | null }>;
  discussion: number[];
  decisions: number[];
}

export interface ImportPlan {
  attendees: SourceAttendee[];
  agenda: SourceAgendaItem[];
  /** Each with the owner and due date it will have (its own, or as changed). */
  actionItems: Array<SourceActionItem & { agendaTitle: string | null }>;
  discussion: Array<{ topic: string; text: string }>;
  decisions: string[];
  /** Chosen but already in this meeting (left out). */
  skipped: number;
}

export interface ImportCounts {
  attendees: number;
  agendaItems: number;
  actionItems: number;
  discussion: number;
  decisions: number;
  skipped: number;
}

const OTHER = 'Other points';
const CLOSED: ActionItemStatus[] = ['COMPLETED', 'CANCELLED'];
const NOT_THERE = 'That item isn’t in the meeting you picked. Open the preview again.';
export const LOCKED_MESSAGE = 'The Final MOM is final. Reopen the Final MOM to add discussion points or decisions to it.';
export const PEOPLE_MESSAGE = 'Only the meeting’s organizers can add people to it.';

/** One way of writing a text: lower case, single spaces, no spaces at the ends. */
export const normalize = (s: string | null | undefined): string => (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
/** The same words, ignoring case and spaces. */
export const sameText = (a: string | null | undefined, b: string | null | undefined): boolean => normalize(a) === normalize(b);

type Person = { userId: string | null; externalName: string | null; externalEmail: string | null };

/** Is this person already in the meeting (the same user; a guest by email, or by name when no email)? The organizer counts. */
function personAlready(p: Person, target: Pick<TargetState, 'attendees' | 'meeting'>): boolean {
  if (p.userId) return p.userId === target.meeting.organizerId || target.attendees.some((a) => a.userId === p.userId);
  return target.attendees.some((a) => !a.userId && (p.externalEmail ? sameText(a.externalEmail, p.externalEmail) : !a.externalEmail && sameText(a.externalName, p.externalName)));
}

const agendaAlready = (title: string, target: Pick<TargetState, 'agenda'>): boolean => target.agenda.some((a) => sameText(a.title, title));

/** In the same chain as one of the meeting's items: copied into it already, a copy of one of its items, or both copies of one. */
function actionAlready(item: Pick<SourceActionItem, 'id' | 'copiedFromId'>, target: Pick<TargetState, 'actionItems'>): boolean {
  return target.actionItems.some((t) => t.copiedFromId === item.id || t.id === item.copiedFromId || (!!item.copiedFromId && t.copiedFromId === item.copiedFromId));
}

function discussionAlready(point: { topic: string; text: string }, fm: FinalMinutesContent | null): boolean {
  const text = normalize(point.text);
  return !!fm?.discussion.some((e) => sameText(e.topic, point.topic) && normalize(e.text).includes(text));
}

const decisionAlready = (text: string, fm: FinalMinutesContent | null): boolean => !!fm?.decisions.some((d) => sameText(d, text));

/** The discussion points and decisions a meeting offers: its Final MOM's when it has any, else its notes'. */
export function pointsOf(src: Pick<MeetingContents, 'finalMinutes' | 'notes'>): { discussion: Array<{ topic: string; text: string }>; decisions: string[] } {
  const fm = src.finalMinutes;
  if (fm && (fm.discussion.length || fm.decisions.length)) {
    return { discussion: fm.discussion.map((e) => ({ topic: e.topic, text: e.text })), decisions: [...fm.decisions] };
  }
  const words = (n: SourceNote) => n.text.trim();
  return {
    discussion: src.notes
      .filter((n) => (n.type === 'DISCUSSION' || n.type === 'INFORMATION') && words(n))
      .map((n) => ({ topic: n.agendaTitle?.trim() || OTHER, text: words(n) })),
    decisions: src.notes.filter((n) => n.type === 'DECISION' && words(n)).map(words),
  };
}

const iso = (v: Date | null) => (v ? v.toISOString() : null);

export function buildPreview(src: MeetingContents, target: TargetState, opts: PreviewOptions): ImportPreview {
  const fm = target.finalMinutes?.content ?? null;
  const topicTitle = new Map(src.agenda.map((a) => [a.id, a.title]));
  const points = pointsOf(src);
  return {
    source: { id: src.meeting.id, title: src.meeting.title, startAt: src.meeting.startAt.toISOString(), projectId: src.meeting.projectId },
    canImportPeople: opts.canImportPeople,
    finalMinutesLocked: target.finalMinutes?.status === 'APPROVED',
    attendees: opts.canImportPeople
      ? src.attendees.map((a) => ({ ...a, already: personAlready(a, target), invitable: !a.userId || !opts.invitable || opts.invitable.has(a.userId) }))
      : [],
    agendaItems: [...src.agenda]
      .sort((a, b) => a.position - b.position)
      .map(({ position: _position, ...a }) => ({ ...a, already: agendaAlready(a.title, target) })),
    actionItems: src.actionItems.map((i) => ({
      id: i.id,
      description: i.description,
      assigneeId: i.assigneeId,
      dueDate: iso(i.dueDate),
      priority: i.priority,
      status: i.status,
      done: CLOSED.includes(i.status),
      agendaTitle: i.agendaItemId ? (topicTitle.get(i.agendaItemId) ?? null) : null,
      already: actionAlready(i, target),
    })),
    discussion: points.discussion.map((p, index) => ({ index, ...p, already: discussionAlready(p, fm) })),
    decisions: points.decisions.map((text, index) => ({ index, text, already: decisionAlready(text, fm) })),
  };
}

const unique = <T>(xs: readonly T[]): T[] => [...new Set(xs)];

/** The chosen parts, checked against the earlier meeting and this one (duplicates left out and counted). */
export function planImport(src: MeetingContents, target: TargetState, pick: ImportSelection, opts: PreviewOptions): ImportPlan {
  const byId = <T extends { id: string }>(list: readonly T[], id: string): T => {
    const hit = list.find((x) => x.id === id);
    if (!hit) throw new ValidationError(NOT_THERE);
    return hit;
  };
  const points = pointsOf(src);
  const at = <T>(list: readonly T[], i: number): T => {
    if (!Number.isInteger(i) || i < 0 || i >= list.length) throw new ValidationError(NOT_THERE);
    return list[i]!;
  };

  const attendees = unique(pick.attendeeIds).map((id) => byId(src.attendees, id));
  if (attendees.length && !opts.canImportPeople) throw new ForbiddenError(PEOPLE_MESSAGE);
  const refused = attendees.find((a) => a.userId && opts.invitable && !opts.invitable.has(a.userId));
  if (refused) throw new ValidationError('Someone you picked can’t be invited to this meeting: they aren’t in its companies.', { field: 'attendeeIds', userId: refused.userId });

  const agenda = unique(pick.agendaItemIds).map((id) => byId(src.agenda, id));
  const topicTitle = new Map(src.agenda.map((a) => [a.id, a.title]));
  const seen = new Set<string>();
  const actionItems = pick.actionItems
    .filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
    .map((c) => {
      const i = byId(src.actionItems, c.id);
      return {
        ...i,
        assigneeId: c.assigneeId !== undefined ? (c.assigneeId?.trim() || null) : i.assigneeId,
        dueDate: c.dueDate !== undefined ? c.dueDate : i.dueDate,
        agendaTitle: i.agendaItemId ? (topicTitle.get(i.agendaItemId) ?? null) : null,
      };
    });
  const discussion = unique(pick.discussion).map((i) => at(points.discussion, i));
  const decisions = unique(pick.decisions).map((i) => at(points.decisions, i));
  if ((discussion.length || decisions.length) && target.finalMinutes?.status === 'APPROVED') throw new ConflictError(LOCKED_MESSAGE, 'FINAL_MINUTES_APPROVED');

  return filterPlan({ attendees, agenda, actionItems, discussion, decisions, skipped: 0 }, target);
}

/**
 * Leave out what is already in the meeting as it is now — asked again inside the save, so two imports at
 * once (a double click) add each thing once. Discussion points and decisions are checked by the merge.
 */
export function filterPlan(plan: ImportPlan, target: TargetState): ImportPlan {
  let skipped = plan.skipped;
  const keep = <T>(list: readonly T[], already: (x: T, kept: T[]) => boolean): T[] => {
    const kept: T[] = [];
    for (const x of list) {
      if (already(x, kept)) skipped += 1;
      else kept.push(x);
    }
    return kept;
  };
  const attendees = keep(plan.attendees, (a, kept) => personAlready(a, target) || personAlready(a, { meeting: target.meeting, attendees: kept }));
  const agenda = keep(plan.agenda, (a, kept) => agendaAlready(a.title, target) || kept.some((k) => sameText(k.title, a.title)));
  const actionItems = keep(plan.actionItems, (i) => actionAlready(i, target));
  return { ...plan, attendees, agenda, actionItems, skipped };
}

/**
 * Discussion points and decisions into a Final MOM draft (a new one when there is none): a point under a
 * topic already there joins that topic's text; text already under its topic, and a decision already listed,
 * are left out. Everything else in the draft stays as it was; the Final MOM's own limits apply.
 */
export function mergeFinalMinutes(
  existing: FinalMinutesContent | null,
  discussion: ReadonlyArray<{ topic: string; text: string }>,
  decisions: readonly string[],
): { content: FinalMinutesContent; added: { discussion: number; decisions: number } } {
  const content: FinalMinutesContent = existing
    ? { ...existing, discussion: existing.discussion.map((e) => ({ ...e })), decisions: [...existing.decisions] }
    : { summary: '', discussion: [], decisions: [], risks: [], nextSteps: [] };
  let addedDiscussion = 0;
  let addedDecisions = 0;
  for (const p of discussion) {
    if (discussionAlready(p, content)) continue;
    const entry = content.discussion.find((e) => sameText(e.topic, p.topic));
    if (entry) entry.text = entry.text ? `${entry.text}\n${p.text}` : p.text;
    else content.discussion.push({ topic: p.topic, text: p.text });
    addedDiscussion += 1;
  }
  for (const d of decisions) {
    if (decisionAlready(d, content)) continue;
    content.decisions.push(d);
    addedDecisions += 1;
  }
  return { content: normalizeFinalMinutes(content), added: { discussion: addedDiscussion, decisions: addedDecisions } };
}
