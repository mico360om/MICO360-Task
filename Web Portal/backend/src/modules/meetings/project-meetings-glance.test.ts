import { describe, it, expect } from 'vitest';
import { meetingsGlance } from './project-meetings-glance';

const m = (id: string, phase: string, startAt: string) => ({ id, phase, startAt, title: id });

describe('the project Overview’s meetings at a glance (speed, Dec 2026)', () => {
  it('keeps the meeting under way, the next one and the latest held — and every figure', () => {
    const full = {
      meetings: [m('old', 'completed', '2026-09-01T06:00:00Z'), m('last', 'completed', '2026-09-20T06:00:00Z'), m('now', 'ongoing', '2026-09-30T06:00:00Z'), m('next', 'upcoming', '2026-10-06T06:00:00Z'), m('later', 'upcoming', '2026-10-13T06:00:00Z')],
      decisions: [{ id: 'd1' }],
      actionItems: [{ id: 'a1' }, { id: 'a2' }],
      series: [{ id: 's1' }],
      stats: { upcoming: 2, ongoing: 1, completed: 2, cancelled: 0, nextMeetingId: 'next', openActionItems: 2, overdueActionItems: 1, decisions: 1 },
    };
    const g = meetingsGlance(full);
    expect(g.meetings.map((x) => x.id).sort()).toEqual(['last', 'next', 'now']);
    expect(g.stats).toEqual(full.stats);
    expect(g.decisions).toEqual([]);
    expect(g.actionItems).toEqual([]);
    expect(g.series).toEqual([]);
  });

  it('nothing planned: the latest held only', () => {
    const g = meetingsGlance({ meetings: [m('a', 'completed', '2026-09-01T06:00:00Z'), m('b', 'cancelled', '2026-09-10T06:00:00Z')], decisions: [], actionItems: [], series: [], stats: { nextMeetingId: null } });
    expect(g.meetings.map((x) => x.id)).toEqual(['a']);
  });
});
