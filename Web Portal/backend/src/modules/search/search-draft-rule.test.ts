import { describe, it, expect } from 'vitest';
import { canSeeDraft, type SearchScopeAll } from './search-scope';

// 1.26.0 (owner, 2 Dec 2026): invited employees may write a meeting's Final MOM draft, so search finds it
// for them too — a co-organizer, or someone invited who hasn't declined (never from another company).
describe('search: who sees draft minutes (1.26.0)', () => {
  const scope: SearchScopeAll['meetings'] = { full: [], invitee: ['inv-elsewhere'], editable: [], editableProjects: ['p-run'], editor: 'me' };
  const m = (extra: Partial<Parameters<typeof canSeeDraft>[1]> = {}) => ({ id: 'm1', projectId: 'p1', organizerId: 'boss', createdById: 'boss', ...extra });

  it.each([
    ['organizer', m({ organizerId: 'me' }), true],
    ['project run by them', m({ projectId: 'p-run' }), true],
    ['co-organizer', m({ mine: [{ isOrganizer: true, response: 'DECLINED' }] }), true],
    ['invited, answered or not', m({ mine: [{ isOrganizer: false, response: 'PENDING' }] }), true],
    ['declined', m({ mine: [{ isOrganizer: false, response: 'DECLINED' }] }), false],
    ['not on it', m(), false],
    ['invited from another company', m({ id: 'inv-elsewhere', mine: [{ isOrganizer: false, response: 'ACCEPTED' }] }), false],
  ] as const)('%s → %s', (_who, meeting, expected) => {
    expect(canSeeDraft(scope, meeting)).toBe(expected);
  });
});
