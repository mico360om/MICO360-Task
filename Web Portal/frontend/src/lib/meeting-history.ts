import type { MeetingHistoryEntry } from '../api/meetings';
import { formatClockTime, formatMeetingDay } from './meetingFormat';

/**
 * 1.26.0 (owner, 2 Dec 2026): a History line in plain words — who, what they did, and (for edits) what
 * changed, old → new. Actions come from the server's meeting-history.ts.
 */
export interface HistoryWords {
  who: string;
  what: string;
  details: string[];
}

export interface HistoryContext {
  names: Record<string, string>;
  projects: Record<string, string>;
  timeZone?: string;
}

const FIELD_LABEL: Record<string, string> = {
  title: 'title',
  startAt: 'start',
  endAt: 'end',
  timeZone: 'time zone',
  location: 'place',
  room: 'room',
  onlineLink: 'online link',
  description: 'description',
  category: 'category',
  status: 'status',
  organizerId: 'organizer',
  projectId: 'project',
  recurrenceRule: 'repeat',
};
const STATUS: Record<string, string> = {
  DRAFT: 'Draft', SCHEDULED: 'Scheduled', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', CANCELLED: 'Cancelled',
  OPEN: 'Open', PENDING: 'Pending',
};
const ACTION_FIELDS: Array<[string, string]> = [['description', 'Description'], ['assigneeId', 'Assignee'], ['dueDate', 'Due'], ['priority', 'Priority'], ['status', 'Status']];

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
/** Several doors per room (Dec 2026): which door screen a door step was made at (older steps: none). */
const atDoor = (n: Record<string, unknown>): string[] => (str(n.screen) ? [`At ${n.screen as string}`] : []);

export function describeHistoryEntry(e: MeetingHistoryEntry, ctx: HistoryContext): HistoryWords {
  const name = (id: unknown) => (typeof id === 'string' && ctx.names[id]) || 'someone';
  const person = (v: Record<string, unknown> | null) => (v ? (str(v.userId) ? name(v.userId) : str(v.name) ?? 'a guest') : 'someone');
  const when = (iso: string) => `${formatMeetingDay(iso, ctx.timeZone)} ${formatClockTime(iso, ctx.timeZone)}`;
  const show = (field: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return '(none)';
    if (field === 'organizerId' || field === 'assigneeId') return name(v);
    if (field === 'projectId') return (typeof v === 'string' && ctx.projects[v]) || 'another project';
    if ((field === 'startAt' || field === 'endAt') && typeof v === 'string') return when(v);
    if (field === 'dueDate' && typeof v === 'string') return formatMeetingDay(v, ctx.timeZone);
    if (field === 'status' && typeof v === 'string') return STATUS[v] ?? v;
    if (field === 'recurrenceRule') return 'a repeat';
    if (field === 'description') return '(changed text)';
    return `“${String(v)}”`;
  };
  const changes = (fields: Array<[string, string]>, o: Record<string, unknown>, n: Record<string, unknown>) =>
    fields.filter(([f]) => f in n && JSON.stringify(o[f] ?? null) !== JSON.stringify(n[f] ?? null)).map(([f, label]) => `${label}: ${show(f, o[f])} → ${show(f, n[f])}`);

  const actorName = (e.actorId && ctx.names[e.actorId]) || 'Someone';
  // Sign in as (12 Dec 2026): "(by Admin X)" — the server sends who really did it to administrators only.
  const who = e.actedById ? `${actorName} (by ${ctx.names[e.actedById] || 'an administrator'})` : actorName;
  const o = e.oldValue ?? {};
  const n = e.newValue ?? {};
  const words = (what: string, details: string[] = []): HistoryWords => ({ who, what, details });
  const series = n.scope === 'series';

  switch (e.action) {
    case 'meeting.created':
      return words('created the meeting');
    case 'meeting.updated': {
      const fields = Object.keys(FIELD_LABEL).filter((f) => f in n);
      const details = fields.map((f) => `${capital(FIELD_LABEL[f]!)}: ${show(f, o[f])} → ${show(f, n[f])}`);
      return words(`changed the ${list(fields.map((f) => FIELD_LABEL[f]!))}${series ? ' for the whole series' : ''}`, details);
    }
    // 1.28 Meeting rooms (stage 1b): the room's approval and the door screen.
    case 'room.approved':
      return words(`approved the room${str(n.room) ? ` (${n.room})` : ''}`);
    case 'room.declined':
      if (!e.actorId) return { who: 'No decision before the start:', what: `the room${str(n.room) ? ` (${n.room})` : ''} was declined`, details: [] };
      return words(`declined the room${str(n.room) ? ` (${n.room})` : ''}`, str(n.reason) ? [`Reason: ${n.reason}`] : []);
    // Several doors per room (Dec 2026): a step at a door says which door (atDoor below).
    case 'room.checked_in':
      return { who: e.actorId ? who : 'At the door,', what: `${e.actorId ? 'checked in at the door' : 'someone checked in'}${str(n.room) ? ` (${n.room})` : ''}`, details: atDoor(n) };
    case 'room.ended_early':
      return { who: e.actorId ? who : 'At the door,', what: `${e.actorId ? 'ended the room booking early' : 'the room booking was ended early'}${typeof n.at === 'string' ? ` — room freed at ${formatClockTime(n.at, ctx.timeZone)}` : ''}`, details: atDoor(n) };
    case 'room.extended':
      return { who: e.actorId ? who : 'At the door,', what: `${e.actorId ? 'extended the meeting at the door' : 'the meeting was extended'}`, details: [...(typeof n.from === 'string' && typeof n.to === 'string' ? [`End: ${show('endAt', n.from)} → ${show('endAt', n.to)}`] : []), ...atDoor(n)] };
    case 'room.released':
      return { who: 'Nobody checked in:', what: `the room${str(n.room) ? ` (${n.room})` : ''} was released`, details: [] };
    case 'meeting.cancelled':
      return words(series ? 'cancelled the whole series' : 'cancelled the meeting');
    case 'meeting.deleted':
      return words(series ? 'deleted the whole series' : 'deleted the meeting');
    case 'meeting.duplicated':
      return words(str(n.fromTitle) ? `made this meeting as a copy of “${n.fromTitle as string}”` : 'made this meeting as a copy');
    case 'meeting.imported': {
      // Import from previous MOM: "imported from “Weekly site review” on Tue 1 Dec: 3 action items, 2 agenda items…"
      const count = (k: string) => (typeof n[k] === 'number' ? (n[k] as number) : 0);
      const parts = [
        count('actionItems') && plural(count('actionItems'), 'action item'),
        count('agendaItems') && plural(count('agendaItems'), 'agenda item'),
        count('attendees') && `${count('attendees')} ${count('attendees') === 1 ? 'person' : 'people'}`,
        count('discussion') && plural(count('discussion'), 'discussion point'),
        count('decisions') && plural(count('decisions'), 'decision'),
      ].filter((p): p is string => !!p);
      const from = str(n.fromTitle) ? `“${n.fromTitle as string}”` : 'an earlier meeting';
      const day = str(n.fromStartAt) ? ` on ${formatMeetingDay(n.fromStartAt as string, ctx.timeZone)}` : '';
      return words(`imported from ${from}${day}${parts.length ? `: ${list(parts)}` : ''}`);
    }
    case 'meeting.invites_sent':
      return words(n.onlyNew ? 'sent invitations to the people added' : n.resend ? 'sent everyone an updated invitation' : 'sent the invitations');
    case 'attendee.added':
      return words(`added ${person(n)}${n.isOrganizer ? ' as a co-organizer' : ''}`);
    case 'attendee.removed':
      return words(`removed ${person(o)}`);
    case 'attendee.changed': {
      if (!!o.isOrganizer !== !!n.isOrganizer) return words(n.isOrganizer ? `made ${person(n)} a co-organizer` : `made ${person(n)} no longer a co-organizer`);
      if (o.role !== n.role) return words(`made ${person(n)} ${n.role === 'OPTIONAL' ? 'optional' : 'required'}`);
      return words(`changed ${person(n)}’s department`);
    }
    case 'agenda.added':
      return words(`added the agenda topic “${String(n.title ?? '')}”`);
    case 'agenda.changed': {
      const d: string[] = [];
      if (o.title !== n.title) d.push(`Topic: ${show('title', o.title)} → ${show('title', n.title)}`);
      if ((o.ownerId ?? null) !== (n.ownerId ?? null)) d.push(`Lead: ${show('organizerId', o.ownerId)} → ${show('organizerId', n.ownerId)}`);
      if ((o.expectedMinutes ?? null) !== (n.expectedMinutes ?? null)) d.push(`Minutes: ${String(o.expectedMinutes ?? '(none)')} → ${String(n.expectedMinutes ?? '(none)')}`);
      return words(`changed the agenda topic “${String(n.title ?? o.title ?? '')}”`, d);
    }
    case 'agenda.moved':
      return words('reordered the agenda');
    case 'agenda.removed':
      return words(`removed the agenda topic “${String(o.title ?? '')}”`);
    case 'action.added':
      return words(`added the action “${String(n.description ?? '')}”`);
    case 'action.changed':
      return words(`changed the action “${String(n.description ?? o.description ?? '')}”`, changes(ACTION_FIELDS, o, n).filter((d) => !d.startsWith('Description:')));
    case 'action.removed':
      return words(`removed the action “${String(o.description ?? '')}”`);
    case 'note.changed':
      return words(`edited a note by ${name(o.authorId)}`);
    case 'note.removed':
      return words(`removed a note by ${name(o.authorId)}`);
    // Files on meetings (12 Dec 2026): a file added to (or removed from) a note or a decision.
    case 'file.added':
      return words(`added the file “${String(n.filename ?? '')}” to ${n.noteType === 'DECISION' ? 'a decision' : 'a note'}`);
    case 'file.removed':
      return words(`removed the file “${String(o.filename ?? '')}” from ${o.noteType === 'DECISION' ? 'a decision' : 'a note'}`);
    case 'minutes.sent':
      return words(n.final ? 'emailed the final minutes' : 'emailed the minutes');
    case 'minutes.saved':
      return words('worked on the Final MOM');
    case 'minutes.cleared':
      return words('cleared the Final MOM');
    case 'minutes.approved':
      return words('marked the Final MOM final');
    case 'minutes.reopened':
      return words('reopened the Final MOM');
    default:
      return words('made a change');
  }
}
