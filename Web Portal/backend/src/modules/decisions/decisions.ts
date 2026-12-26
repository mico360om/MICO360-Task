import { z } from 'zod';
import type { MeetingNoteType, NoteBodyFormat, NoteDecider } from '../meetings/note-repository';
import type { MeetingListScope } from '../meetings/meeting-repository';

/**
 * Decisions list (27 Dec 2026): every decision — a meeting note of type Decision — of the meetings a person can open
 * in full, newest meeting first. Which meetings is the Meetings list's own scope (meetingListScope: the picked company,
 * "Show my projects only", archived companies), less those seen only as an invitee from another company.
 */
export const DECISIONS_PAGE = 30;
export const DECISION_TYPE: MeetingNoteType = 'DECISION';
/** Words looked for in one search; the rest are ignored. */
export const MAX_WORDS = 10;

export interface DecisionRow {
  id: string;
  body: string;
  bodyFormat: NoteBodyFormat;
  /** Empty until someone fills it in: the page then says who wrote it. */
  decidedBy: NoteDecider[];
  writtenBy: { id: string; name: string };
  meeting: { id: string; title: string; startAt: Date; status: string };
  project: { id: string; name: string; code: string; color: string | null; icon: string | null; imageUrl: string | null } | null;
}

/** Someone the list can be narrowed to: named on a decision of it (`u:<user id>`, or `g:<name>` for a guest). */
export interface DecisionPerson {
  key: string;
  name: string;
  guest: boolean;
}

export interface DecisionPage {
  items: DecisionRow[];
  nextCursor: string | null;
  /** How many match in all — said with the first page only. */
  total: number | null;
}

/** Whose list: the scope of the Meetings list, and whether every meeting in it is seen in full (an administrator). */
export interface DecisionScope {
  meetings: MeetingListScope;
  admin: boolean;
}

export type PersonFilter = { userId: string } | { guestName: string };

export interface DecisionFilter {
  q?: string;
  /** A project's id, or 'none': meetings without a project. */
  projectId?: string;
  person?: PersonFilter;
  /** The meeting's start: from this instant, before that one. */
  from?: Date;
  before?: Date;
  cursor?: DecisionCursor;
}

export interface DecisionStore {
  list(scope: DecisionScope, filter: DecisionFilter, limit?: number): Promise<DecisionPage>;
  /** The people named on the decisions of the list (of one project, when named). */
  people(scope: DecisionScope, filter: Pick<DecisionFilter, 'projectId'>): Promise<DecisionPerson[]>;
}

/** The last decision shown (what the next page follows): the list's order. */
export interface DecisionCursor {
  startAt: Date;
  meetingId: string;
  createdAt: Date;
  noteId: string;
}

const cursorShape = z.tuple([z.number().int(), z.string().min(1).max(64), z.number().int(), z.string().min(1).max(64)]);

export const encodeCursor = (c: DecisionCursor): string => Buffer.from(JSON.stringify([c.startAt.getTime(), c.meetingId, c.createdAt.getTime(), c.noteId])).toString('base64url');

/** Null: not one of ours. */
export function decodeCursor(text: string): DecisionCursor | null {
  try {
    const [startAt, meetingId, createdAt, noteId] = cursorShape.parse(JSON.parse(Buffer.from(text, 'base64url').toString('utf8')));
    const c = { startAt: new Date(startAt), meetingId, createdAt: new Date(createdAt), noteId };
    return Number.isNaN(c.startAt.getTime()) || Number.isNaN(c.createdAt.getTime()) ? null : c;
  } catch {
    return null;
  }
}

/** `u:<id>` or `g:<name>`; null when it is neither. */
export function parsePerson(key: string): PersonFilter | null {
  const value = key.slice(2).trim();
  if (!value) return null;
  return key.startsWith('u:') ? { userId: value } : key.startsWith('g:') ? { guestName: value } : null;
}

export const searchWords = (q: string | undefined): string[] => [...new Set((q ?? '').trim().split(/\s+/).filter(Boolean))].slice(0, MAX_WORDS);
