import type { MeetingHistoryEntry } from '../api/meetings';
import { formatClockTime, formatMeetingDay } from './meetingFormat';
import { currentLang, msg, plural, t } from './i18n';
import { fmtList } from './i18n/format';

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

/** A changed field: its word in a sentence ("changed the title") and as a detail's label ("Title: …"). */
const FIELD_LABEL: Record<string, { word: string; label: string }> = {
  title: { word: msg('title'), label: msg('Title') },
  startAt: { word: msg('start'), label: msg('Start') },
  endAt: { word: msg('end'), label: msg('End') },
  timeZone: { word: msg('time zone'), label: msg('Time zone') },
  location: { word: msg('place'), label: msg('Place') },
  room: { word: msg('room'), label: msg('Room') },
  onlineLink: { word: msg('online link'), label: msg('Online link') },
  description: { word: msg('description'), label: msg('Description') },
  category: { word: msg('category'), label: msg('Category') },
  status: { word: msg('status'), label: msg('Status') },
  organizerId: { word: msg('organizer'), label: msg('Organizer') },
  projectId: { word: msg('project'), label: msg('Project') },
  recurrenceRule: { word: msg('repeat'), label: msg('Repeat') },
};
const STATUS: Record<string, string> = {
  DRAFT: msg('Draft'), SCHEDULED: msg('Scheduled'), IN_PROGRESS: msg('In progress'), COMPLETED: msg('Completed'), CANCELLED: msg('Cancelled'),
  OPEN: 'Open', PENDING: msg('Pending'),
};
const ACTION_FIELDS: Array<[string, string]> = [['description', msg('Description')], ['assigneeId', msg('Assignee')], ['dueDate', msg('Due')], ['priority', msg('Priority')], ['status', msg('Status')]];

const list = (items: string[]) =>
  currentLang() === 'ar' ? fmtList(items) : items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
/** Several doors per room (Dec 2026): which door screen a door step was made at (older steps: none). */
const atDoor = (n: Record<string, unknown>): string[] => (str(n.screen) ? [t('At {screen}', { screen: n.screen as string })] : []);
/** "Title: old → new". */
const change = (label: string, from: string, to: string) => t('{label}: {from} → {to}', { label, from, to });

export function describeHistoryEntry(e: MeetingHistoryEntry, ctx: HistoryContext): HistoryWords {
  const name = (id: unknown) => (typeof id === 'string' && ctx.names[id]) || t('someone');
  const person = (v: Record<string, unknown> | null) => (v ? (str(v.userId) ? name(v.userId) : str(v.name) ?? t('a guest')) : t('someone'));
  const when = (iso: string) => `${formatMeetingDay(iso, ctx.timeZone)} ${formatClockTime(iso, ctx.timeZone)}`;
  const show = (field: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return t('(none)');
    if (field === 'organizerId' || field === 'assigneeId') return name(v);
    if (field === 'projectId') return (typeof v === 'string' && ctx.projects[v]) || t('another project');
    if ((field === 'startAt' || field === 'endAt') && typeof v === 'string') return when(v);
    if (field === 'dueDate' && typeof v === 'string') return formatMeetingDay(v, ctx.timeZone);
    if (field === 'status' && typeof v === 'string') return v === 'OPEN' ? t('Open', undefined, 'status') : STATUS[v] ? t(STATUS[v]) : v;
    if (field === 'recurrenceRule') return t('a repeat');
    if (field === 'description') return t('(changed text)');
    return `“${String(v)}”`;
  };
  const changes = (fields: Array<[string, string]>, o: Record<string, unknown>, n: Record<string, unknown>) =>
    fields.filter(([f]) => f in n && JSON.stringify(o[f] ?? null) !== JSON.stringify(n[f] ?? null)).map(([f, label]) => change(t(label), show(f, o[f]), show(f, n[f])));

  const actorName = (e.actorId && ctx.names[e.actorId]) || t('Someone');
  // Sign in as (12 Dec 2026): "(by Admin X)" — the server sends who really did it to administrators only.
  const who = e.actedById ? t('{name} (by {admin})', { name: actorName, admin: ctx.names[e.actedById] || t('an administrator') }) : actorName;
  const o = e.oldValue ?? {};
  const n = e.newValue ?? {};
  const words = (what: string, details: string[] = []): HistoryWords => ({ who, what, details });
  const series = n.scope === 'series';

  const roomName = (v: unknown) => (str(v) ? (v as string) : null);
  switch (e.action) {
    case 'meeting.created':
      return words(t('created the meeting'));
    case 'meeting.updated': {
      const fields = Object.keys(FIELD_LABEL).filter((f) => f in n);
      const details = fields.map((f) => change(t(FIELD_LABEL[f]!.label), show(f, o[f]), show(f, n[f])));
      const what = list(fields.map((f) => t(FIELD_LABEL[f]!.word)));
      return words(series ? t('changed the {fields} for the whole series', { fields: what }) : t('changed the {fields}', { fields: what }), details);
    }
    // 1.28 Meeting rooms (stage 1b): the room's approval and the door screen.
    case 'room.approved':
      return words(roomName(n.room) ? t('approved the room ({room})', { room: roomName(n.room) }) : t('approved the room'));
    case 'room.declined':
      if (!e.actorId)
        return {
          who: t('No decision before the start:'),
          what: roomName(n.room) ? t('the room ({room}) was declined', { room: roomName(n.room) }) : t('the room was declined'),
          details: [],
        };
      return words(
        roomName(n.room) ? t('declined the room ({room})', { room: roomName(n.room) }) : t('declined the room'),
        str(n.reason) ? [t('Reason: {reason}', { reason: n.reason as string })] : [],
      );
    // Several doors per room (Dec 2026): a step at a door says which door (atDoor below).
    case 'room.checked_in': {
      const room = roomName(n.room);
      const what = e.actorId
        ? room ? t('checked in at the door ({room})', { room }) : t('checked in at the door')
        : room ? t('someone checked in ({room})', { room }) : t('someone checked in');
      return { who: e.actorId ? who : t('At the door,'), what, details: atDoor(n) };
    }
    case 'room.ended_early': {
      const at = typeof n.at === 'string' ? formatClockTime(n.at, ctx.timeZone) : null;
      const what = e.actorId
        ? at ? t('ended the room booking early — room freed at {time}', { time: at }) : t('ended the room booking early')
        : at ? t('the room booking was ended early — room freed at {time}', { time: at }) : t('the room booking was ended early');
      return { who: e.actorId ? who : t('At the door,'), what, details: atDoor(n) };
    }
    case 'room.extended':
      return {
        who: e.actorId ? who : t('At the door,'),
        what: e.actorId ? t('extended the meeting at the door') : t('the meeting was extended'),
        details: [...(typeof n.from === 'string' && typeof n.to === 'string' ? [change(t('End'), show('endAt', n.from), show('endAt', n.to))] : []), ...atDoor(n)],
      };
    case 'room.released':
      return {
        who: t('Nobody checked in:'),
        what: roomName(n.room) ? t('the room ({room}) was released', { room: roomName(n.room) }) : t('the room was released'),
        details: [],
      };
    case 'meeting.cancelled':
      return words(series ? t('cancelled the whole series') : t('cancelled the meeting'));
    case 'meeting.deleted':
      return words(series ? t('deleted the whole series') : t('deleted the meeting'));
    case 'meeting.duplicated':
      return words(str(n.fromTitle) ? t('made this meeting as a copy of “{title}”', { title: n.fromTitle as string }) : t('made this meeting as a copy'));
    case 'meeting.imported': {
      // Import from previous MOM: "imported from “Weekly site review” on Tue 1 Dec: 3 action items, 2 agenda items…"
      const count = (k: string) => (typeof n[k] === 'number' ? (n[k] as number) : 0);
      const parts = [
        count('actionItems') && plural(count('actionItems'), { one: '{count} action item', other: '{count} action items' }),
        count('agendaItems') && plural(count('agendaItems'), { one: '{count} agenda item', other: '{count} agenda items' }),
        count('attendees') && plural(count('attendees'), { one: '{count} person', other: '{count} people' }),
        count('discussion') && plural(count('discussion'), { one: '{count} discussion point', other: '{count} discussion points' }),
        count('decisions') && plural(count('decisions'), { one: '{count} decision', other: '{count} decisions' }),
      ].filter((p): p is string => !!p);
      const from = str(n.fromTitle) ? t('“{title}”', { title: n.fromTitle as string }) : t('an earlier meeting');
      const day = str(n.fromStartAt) ? formatMeetingDay(n.fromStartAt as string, ctx.timeZone) : null;
      const what = day ? t('imported from {from} on {day}', { from, day }) : t('imported from {from}', { from });
      return words(parts.length ? t('{what}: {parts}', { what, parts: list(parts) }) : what);
    }
    case 'meeting.invites_sent':
      return words(n.onlyNew ? t('sent invitations to the people added') : n.resend ? t('sent everyone an updated invitation') : t('sent the invitations'));
    case 'attendee.added':
      return words(n.isOrganizer ? t('added {person} as a co-organizer', { person: person(n) }) : t('added {person}', { person: person(n) }));
    case 'attendee.removed':
      return words(t('removed {person}', { person: person(o) }));
    case 'attendee.changed': {
      if (!!o.isOrganizer !== !!n.isOrganizer)
        return words(n.isOrganizer ? t('made {person} a co-organizer', { person: person(n) }) : t('made {person} no longer a co-organizer', { person: person(n) }));
      if (o.role !== n.role) return words(n.role === 'OPTIONAL' ? t('made {person} optional', { person: person(n) }) : t('made {person} required', { person: person(n) }));
      return words(t('changed {person}’s department', { person: person(n) }));
    }
    case 'agenda.added':
      return words(t('added the agenda topic “{title}”', { title: String(n.title ?? '') }));
    case 'agenda.changed': {
      const d: string[] = [];
      if (o.title !== n.title) d.push(change(t('Topic'), show('title', o.title), show('title', n.title)));
      if ((o.ownerId ?? null) !== (n.ownerId ?? null)) d.push(change(t('Lead'), show('organizerId', o.ownerId), show('organizerId', n.ownerId)));
      if ((o.expectedMinutes ?? null) !== (n.expectedMinutes ?? null))
        d.push(change(t('Minutes'), o.expectedMinutes == null ? t('(none)') : String(o.expectedMinutes), n.expectedMinutes == null ? t('(none)') : String(n.expectedMinutes)));
      return words(t('changed the agenda topic “{title}”', { title: String(n.title ?? o.title ?? '') }), d);
    }
    case 'agenda.moved':
      return words(t('reordered the agenda'));
    case 'agenda.removed':
      return words(t('removed the agenda topic “{title}”', { title: String(o.title ?? '') }));
    case 'action.added':
      return words(t('added the action “{title}”', { title: String(n.description ?? '') }));
    case 'action.changed':
      return words(
        t('changed the action “{title}”', { title: String(n.description ?? o.description ?? '') }),
        changes(ACTION_FIELDS.filter(([f]) => f !== 'description'), o, n),
      );
    case 'action.removed':
      return words(t('removed the action “{title}”', { title: String(o.description ?? '') }));
    case 'note.changed':
      return words(t('edited a note by {name}', { name: name(o.authorId) }));
    case 'note.removed':
      return words(t('removed a note by {name}', { name: name(o.authorId) }));
    // Files on meetings (12 Dec 2026): a file added to (or removed from) a note or a decision.
    case 'file.added':
      return words(
        n.noteType === 'DECISION'
          ? t('added the file “{file}” to a decision', { file: String(n.filename ?? '') })
          : t('added the file “{file}” to a note', { file: String(n.filename ?? '') }),
      );
    case 'file.removed':
      return words(
        o.noteType === 'DECISION'
          ? t('removed the file “{file}” from a decision', { file: String(o.filename ?? '') })
          : t('removed the file “{file}” from a note', { file: String(o.filename ?? '') }),
      );
    case 'minutes.sent':
      return words(n.final ? t('emailed the final minutes') : t('emailed the minutes'));
    case 'minutes.saved':
      return words(t('worked on the Final MOM'));
    case 'minutes.cleared':
      return words(t('cleared the Final MOM'));
    case 'minutes.approved':
      return words(t('marked the Final MOM final'));
    case 'minutes.reopened':
      return words(t('reopened the Final MOM'));
    default:
      return words(t('made a change'));
  }
}
