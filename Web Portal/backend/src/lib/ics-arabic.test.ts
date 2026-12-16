import { describe, it, expect } from 'vitest';
import { buildIcs, buildIcsFeed } from './ics';

// Arabic version (Dec 2026): a calendar file's own words follow its reader; people's words (title, place) never change.
const unfold = (s: string) => s.replace(/\r\n /g, '');
const event = {
  method: 'REQUEST' as const,
  uid: 'mtg-1@mico360',
  start: new Date('2026-10-05T14:00:00.000Z'),
  end: new Date('2026-10-05T15:00:00.000Z'),
  summary: 'Sprint 12 Review',
  description: 'Bring the drawings.',
  organizer: { name: 'Aisha Khan', email: 'aisha@mico360.test' },
  stamp: new Date('2026-10-01T00:00:00.000Z'),
};

describe('calendar files in the reader’s language', () => {
  it('an invite: "Join online" / the Teams line in Arabic for an Arabic reader', () => {
    const online = unfold(buildIcs({ ...event, onlineLink: 'https://meet.example.com/x', lang: 'ar' }));
    expect(online).toContain('DESCRIPTION:Bring the drawings.\\n\\nالانضمام عبر الإنترنت: https://meet.example.com/x');
    expect(online).toContain('SUMMARY:Sprint 12 Review');
    const teams = unfold(buildIcs({ ...event, onlineLink: 'https://teams.microsoft.com/l/x', onlineMeetingProvider: 'TEAMS', lang: 'ar' }));
    expect(teams).toContain('الانضمام إلى اجتماع Microsoft Teams: https://teams.microsoft.com/l/x');
  });

  it('English (or no language) is exactly as before', () => {
    const a = buildIcs({ ...event, onlineLink: 'https://meet.example.com/x' });
    const b = buildIcs({ ...event, onlineLink: 'https://meet.example.com/x', lang: 'en' });
    expect(a).toBe(b);
    expect(unfold(a)).toContain('Join online: https://meet.example.com/x');
  });

  it('a feed: Arabic words for an Arabic reader, English otherwise', () => {
    const e = { kind: 'timed' as const, uid: 'm@x', start: event.start, summary: 'Review', onlineLink: 'https://meet.example.com/x' };
    expect(unfold(buildIcsFeed({ name: 'MICO360 Tasks — Ada', events: [e], stamp: event.stamp, lang: 'ar' }))).toContain('الانضمام عبر الإنترنت: https://meet.example.com/x');
    expect(unfold(buildIcsFeed({ name: 'MICO360 Tasks — Ada', events: [e], stamp: event.stamp }))).toContain('Join online: https://meet.example.com/x');
  });
});
