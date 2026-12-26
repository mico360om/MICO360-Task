import type { Attendee, Meeting, NoteDecider } from '../api/meetings';

/** 27 Dec 2026: the people a decision was decided by. One person, whatever they are called: a user id, or a guest's row. */
export const deciderKey = (d: Pick<NoteDecider, 'userId' | 'attendeeId'>): string => (d.userId ? `u:${d.userId}` : `g:${d.attendeeId ?? ''}`);

/** The same people, in any order (names don't count). */
export function sameDeciders(a: NoteDecider[] | undefined, b: NoteDecider[] | undefined): boolean {
  const keys = (list: NoteDecider[] | undefined) => (list ?? []).map(deciderKey).sort().join(' ');
  return keys(a) === keys(b);
}

/** Who a meeting's decision can name: its organizer and creator, then its attendees and guests, each once. */
export function meetingDeciders(meeting: Pick<Meeting, 'organizerId' | 'createdById'>, attendees: Attendee[], nameOf: (userId: string) => string | null): NoteDecider[] {
  const out = new Map<string, NoteDecider>();
  const add = (d: NoteDecider) => {
    if (d.name && !out.has(deciderKey(d))) out.set(deciderKey(d), d);
  };
  const user = (userId: string) => add({ userId, attendeeId: null, name: nameOf(userId) ?? '' });
  user(meeting.organizerId);
  if (meeting.createdById) user(meeting.createdById);
  for (const a of attendees) {
    if (a.userId) user(a.userId);
    else add({ userId: null, attendeeId: a.id, name: a.externalName?.trim() || a.externalEmail?.trim() || '' });
  }
  return [...out.values()];
}
