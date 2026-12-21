import { describe, it, expect } from 'vitest';
import { activityInsights } from './activity-insights';
import { NO_ACTIVITY } from './activity-repository';

const figures = { ...NO_ACTIVITY, changes: 9, tasks: 5, created: 2, completed: 4, overdue: 1 };
const days = [{ day: '2026-12-20', count: 6 }, { day: '2026-12-21', count: 3 }];

describe('activityInsights', () => {
  it('at most four facts, in a fixed order, from the page’s own figures', () => {
    expect(activityInsights({ figures, days, quiet: { count: 1, of: 3, names: ['Contoso'] } })).toEqual([
      { code: 'OVERDUE', count: 1, of: 5 },
      { code: 'MORE_FINISHED', completed: 4, created: 2 },
      { code: 'QUIET_PROJECTS', count: 1, of: 3, names: ['Contoso'] },
      { code: 'BUSIEST_DAY', day: '2026-12-20', count: 6 },
    ]);
  });
  it('says nothing where there is nothing to say: no activity, as many finished as created, one day, two equally busy', () => {
    expect(activityInsights({ figures: NO_ACTIVITY, days: [], quiet: { count: 0, of: 2, names: [] } })).toEqual([]);
    expect(activityInsights({ figures: { ...NO_ACTIVITY, created: 2, completed: 2 }, days: [days[0]!], quiet: null })).toEqual([]);
    expect(activityInsights({ figures: NO_ACTIVITY, days: [{ day: 'a', count: 2 }, { day: 'b', count: 2 }], quiet: null })).toEqual([]);
    expect(activityInsights({ figures: { ...NO_ACTIVITY, created: 3, completed: 1 }, days: [], quiet: null })).toEqual([{ code: 'MORE_CREATED', completed: 1, created: 3 }]);
  });
});
