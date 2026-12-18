import { describe, it, expect } from 'vitest';
import { buildIcsFeed } from './ics';

// 1.28 Calendar feed: one subscribed calendar (PUBLISH) with all-day tasks and timed meetings.
const STAMP = new Date('2026-12-03T10:00:00Z');
const unfold = (ics: string) => ics.replace(/\r\n /g, '');

describe('buildIcsFeed', () => {
  it('an empty feed is still a valid calendar a calendar app can subscribe to', () => {
    const ics = buildIcsFeed({ name: 'MICO360 Tasks — Ada', events: [], stamp: STAMP });
    const lines = ics.split('\r\n');
    expect(lines.slice(0, 4)).toEqual(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MICO360//Tasks calendar feed//EN', 'CALSCALE:GREGORIAN']);
    expect(lines).toContain('METHOD:PUBLISH');
    expect(lines).toContain('X-WR-CALNAME:MICO360 Tasks — Ada');
    expect(lines).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H');
    expect(lines).toContain('X-PUBLISHED-TTL:PT1H');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).not.toContain('BEGIN:VEVENT');
  });

  it('a task is an all-day event on its due day', () => {
    const ics = buildIcsFeed({
      name: 'x',
      stamp: STAMP,
      events: [{ kind: 'all-day', uid: 'task-t1@mico360', day: '2026-12-05', summary: 'NW-12 Pour slab, level 2', description: 'Northwind tower', url: 'https://task.example/my-tasks?task=t1' }],
    });
    const lines = unfold(ics).split('\r\n');
    expect(lines).toEqual(
      expect.arrayContaining([
        'BEGIN:VEVENT',
        'UID:task-t1@mico360',
        'DTSTAMP:20261203T100000Z',
        'DTSTART;VALUE=DATE:20261205',
        'DTEND;VALUE=DATE:20261206',
        String.raw`SUMMARY:NW-12 Pour slab\, level 2`,
        'DESCRIPTION:Northwind tower',
        'URL:https://task.example/my-tasks?task=t1',
        'TRANSP:TRANSPARENT',
        'END:VEVENT',
      ]),
    );
  });

  it('the last day of a month and of a year roll over correctly', () => {
    const ics = buildIcsFeed({ name: 'x', stamp: STAMP, events: [{ kind: 'all-day', uid: 'u', day: '2026-12-31', summary: 's' }] });
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
  });

  it('a meeting is a timed event with its place and online link, without attendees (no RSVP buttons)', () => {
    const ics = buildIcsFeed({
      name: 'x',
      stamp: STAMP,
      events: [
        {
          kind: 'timed',
          uid: 'meeting-m1@mico360',
          start: new Date('2026-12-07T05:00:00Z'),
          end: new Date('2026-12-07T06:00:00Z'),
          summary: 'Contoso site review',
          location: 'Fabrikam office; room 2',
          onlineLink: 'https://teams.microsoft.com/l/meetup-join/abc',
          onlineMeetingProvider: 'TEAMS',
          url: 'https://task.example/meetings/m1',
        },
      ],
    });
    const lines = unfold(ics).split('\r\n');
    expect(lines).toEqual(
      expect.arrayContaining([
        'DTSTART:20261207T050000Z',
        'DTEND:20261207T060000Z',
        'SUMMARY:Contoso site review',
        String.raw`LOCATION:Fabrikam office\; room 2`,
        'DESCRIPTION:Join the Microsoft Teams meeting: https://teams.microsoft.com/l/meetup-join/abc',
        'X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/meetup-join/abc',
        'URL:https://task.example/meetings/m1',
        'STATUS:CONFIRMED',
      ]),
    );
    expect(ics).not.toMatch(/ATTENDEE|ORGANIZER|METHOD:REQUEST/);
  });

  it('a meeting without an end lasts an hour; a link that is not a web address is left out', () => {
    const ics = unfold(
      buildIcsFeed({ name: 'x', stamp: STAMP, events: [{ kind: 'timed', uid: 'u', start: new Date('2026-12-07T05:00:00Z'), summary: 's', onlineLink: 'javascript:alert(1)' }] }),
    );
    expect(ics).toContain('DTEND:20261207T060000Z');
    expect(ics).not.toContain('javascript');
  });

  it('long lines are folded at 75 octets', () => {
    const ics = buildIcsFeed({ name: 'x', stamp: STAMP, events: [{ kind: 'all-day', uid: 'u', day: '2026-12-05', summary: 'ش'.repeat(80) }] });
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
  });

  it('a lone carriage return in a title or place cannot start a line of its own (final test, 19 Dec 2026)', () => {
    const ics = buildIcsFeed({
      name: 'x',
      stamp: STAMP,
      events: [{ kind: 'all-day', uid: 'event-e1@mico360', day: '2026-12-05', summary: 'Audit\rATTENDEE:mailto:x@acme.test', description: 'One\rTwo', location: 'Yard\rURL:https://acme.test' }],
    });
    const lines = ics.split('\r\n');
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(lines.some((l) => l.startsWith('ATTENDEE') || l.startsWith('URL:https://acme'))).toBe(false);
    expect(unfold(ics)).toContain('SUMMARY:Audit\\nATTENDEE:mailto:x@acme.test');
  });
});
