import { describe, it, expect } from 'vitest';
import { POLICY_KINDS } from '../../api/notification-settings';
import { NOTICE_GROUPS, groupRows } from './notice-groups';

describe('Settings → Notifications headings', () => {
  it('monthly report notices sit under Approvals & escalations (20 Dec 2026)', () => {
    const [only] = groupRows([{ key: 'monthlyReports' }]);
    expect(only?.group.id).toBe('approvals');
    expect(only?.group.label).toBe('Approvals & escalations');
  });

  it('every kind of notice has a heading (none falls into Other)', () => {
    const placed = new Set(NOTICE_GROUPS.flatMap((g) => g.keys));
    expect(POLICY_KINDS.filter((k) => !placed.has(k))).toEqual([]);
  });
});
