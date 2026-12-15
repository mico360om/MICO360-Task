import { describe, it, expect } from 'vitest';
import { describeHistoryEntry } from './meeting-history';
import type { MeetingHistoryEntry } from '../api/meetings';

// 1.26.0 (owner, 2 Dec 2026): the meeting's History says, in plain words, who changed what.
const ctx = { names: { u1: 'Mariam Ali', u2: 'Omar Said', u3: 'Layla Noor' }, projects: { p1: 'Contoso Tower' }, timeZone: 'Asia/Muscat' };
const entry = (action: string, oldValue: Record<string, unknown> | null = null, newValue: Record<string, unknown> | null = null): MeetingHistoryEntry => ({
  id: 'e1', at: '2026-12-02T10:05:00Z', actorId: 'u1', action, oldValue, newValue,
});
const say = (e: MeetingHistoryEntry) => describeHistoryEntry(e, ctx);

describe('describeHistoryEntry', () => {
  it('names who did it', () => {
    expect(say(entry('meeting.created')).who).toBe('Mariam Ali');
    expect(say({ ...entry('meeting.created'), actorId: 'gone' }).who).toBe('Someone');
  });

  it('meeting details: one line per change, old → new, times in the company zone', () => {
    const d = say(entry('meeting.updated', { title: 'Weekly', startAt: '2026-12-10T06:00:00.000Z', location: null }, { title: 'Weekly sync', startAt: '2026-12-10T07:00:00.000Z', location: 'Site office' }));
    expect(d.what).toBe('changed the title, start and place');
    expect(d.details).toEqual([
      'Title: “Weekly” → “Weekly sync”',
      'Start: Thu 10 Dec 10:00 → Thu 10 Dec 11:00',
      'Place: (none) → “Site office”',
    ]);
  });

  it('organizer and project by name; a series change says so', () => {
    const d = say(entry('meeting.updated', { organizerId: 'u2', projectId: null }, { organizerId: 'u3', projectId: 'p1', scope: 'series' }));
    expect(d.what).toBe('changed the organizer and project for the whole series');
    expect(d.details).toEqual(['Organizer: Omar Said → Layla Noor', 'Project: (none) → Contoso Tower']);
  });

  it.each([
    [entry('meeting.cancelled'), 'cancelled the meeting'],
    [entry('meeting.cancelled', null, { scope: 'series' }), 'cancelled the whole series'],
    [entry('meeting.invites_sent', null, { resend: false }), 'sent the invitations'],
    [entry('meeting.invites_sent', null, { resend: true }), 'sent everyone an updated invitation'],
    [entry('meeting.invites_sent', null, { onlyNew: true }), 'sent invitations to the people added'],
    [entry('meeting.duplicated', null, { fromTitle: 'Kick-off' }), 'made this meeting as a copy of “Kick-off”'],
    [entry('attendee.added', null, { userId: 'u2', isOrganizer: true }), 'added Omar Said as a co-organizer'],
    [entry('attendee.added', null, { userId: null, name: 'Fabrikam engineer' }), 'added Fabrikam engineer'],
    [entry('attendee.removed', { userId: 'u3' }), 'removed Layla Noor'],
    [entry('attendee.changed', { userId: 'u2', isOrganizer: false, role: 'REQUIRED' }, { userId: 'u2', isOrganizer: true, role: 'REQUIRED' }), 'made Omar Said a co-organizer'],
    [entry('attendee.changed', { userId: 'u2', isOrganizer: true, role: 'REQUIRED' }, { userId: 'u2', isOrganizer: false, role: 'REQUIRED' }), 'made Omar Said no longer a co-organizer'],
    [entry('attendee.changed', { userId: 'u2', isOrganizer: false, role: 'REQUIRED' }, { userId: 'u2', isOrganizer: false, role: 'OPTIONAL' }), 'made Omar Said optional'],
    [entry('agenda.added', null, { title: 'Safety' }), 'added the agenda topic “Safety”'],
    [entry('agenda.changed', { title: 'Safety' }, { title: 'Site safety' }), 'changed the agenda topic “Site safety”'],
    [entry('agenda.moved'), 'reordered the agenda'],
    [entry('agenda.removed', { title: 'Safety' }), 'removed the agenda topic “Safety”'],
    [entry('action.added', null, { description: 'Order rebar' }), 'added the action “Order rebar”'],
    [entry('action.changed', { description: 'Order rebar', status: 'OPEN' }, { description: 'Order rebar', status: 'COMPLETED' }), 'changed the action “Order rebar”'],
    [entry('action.removed', { description: 'Order rebar' }), 'removed the action “Order rebar”'],
    [entry('note.changed', { authorId: 'u2' }), 'edited a note by Omar Said'],
    [entry('note.removed', { authorId: 'u2' }), 'removed a note by Omar Said'],
    // Files on meetings (12 Dec 2026).
    [entry('file.added', null, { filename: 'gate-plan.pdf', noteType: 'DECISION' }), 'added the file “gate-plan.pdf” to a decision'],
    [entry('file.added', null, { filename: 'site.jpg', noteType: 'DISCUSSION' }), 'added the file “site.jpg” to a note'],
    [entry('file.removed', { filename: 'site.jpg', noteType: 'ISSUE' }), 'removed the file “site.jpg” from a note'],
    [entry('file.removed', { filename: 'gate-plan.pdf', noteType: 'DECISION' }), 'removed the file “gate-plan.pdf” from a decision'],
    [entry('minutes.sent', null, { final: true }), 'emailed the final minutes'],
    [entry('minutes.sent', null, { final: false }), 'emailed the minutes'],
    [entry('minutes.saved'), 'worked on the Final MOM'],
    [entry('minutes.approved'), 'marked the Final MOM final'],
    [entry('minutes.cleared'), 'cleared the Final MOM'],
    [entry('minutes.reopened'), 'reopened the Final MOM'],
    [entry('meeting.created'), 'created the meeting'],
    [entry('something.new'), 'made a change'],
  ])('%#: %s', (e, what) => {
    expect(say(e).what).toBe(what);
  });

  // Several doors per room (Dec 2026): a step at a door says which door.
  it('door steps name the door screen (older ones without it say nothing more)', () => {
    expect(say(entry('room.checked_in', null, { room: 'Big Hall · HQ', atDoor: true, screen: 'North door' })).details).toEqual(['At North door']);
    expect(say(entry('room.ended_early', null, { room: 'Big Hall · HQ', at: '2026-12-02T10:05:00Z', screen: 'South door' })).details).toEqual(['At South door']);
    expect(say(entry('room.extended', null, { from: '2026-12-02T11:00:00.000Z', to: '2026-12-02T11:15:00.000Z', screen: 'South door' })).details.at(-1)).toBe('At South door');
    expect(say(entry('room.checked_in', null, { room: 'Big Hall · HQ', atDoor: true })).details).toEqual([]);
  });

  it('an action’s changes are listed', () => {
    const d = say(entry('action.changed', { description: 'Order rebar', status: 'OPEN', assigneeId: null }, { description: 'Order rebar', status: 'COMPLETED', assigneeId: 'u3' }));
    expect(d.details).toEqual(['Assignee: (none) → Layla Noor', 'Status: Open → Completed']);
  });

  it('an import from an earlier meeting: from which meeting, of which day, and what came in', () => {
    const d = say(entry('meeting.imported', null, { fromId: 'm1', fromTitle: 'Weekly site review', fromStartAt: '2026-12-01T06:00:00.000Z', actionItems: 3, agendaItems: 2, attendees: 1, discussion: 0, decisions: 1, skipped: 4 }));
    expect(d.what).toBe('imported from “Weekly site review” on Tue 1 Dec: 3 action items, 2 agenda items, 1 person and 1 decision');
    const one = say(entry('meeting.imported', null, { fromTitle: 'Kick-off', fromStartAt: '2026-11-03T06:00:00.000Z', actionItems: 0, agendaItems: 1, attendees: 2, discussion: 2, decisions: 0 }));
    expect(one.what).toBe('imported from “Kick-off” on Tue 3 Nov: 1 agenda item, 2 people and 2 discussion points');
  });
});
