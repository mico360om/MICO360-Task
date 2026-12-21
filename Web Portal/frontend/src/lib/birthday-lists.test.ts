import { describe, expect, it } from 'vitest';
import { canAsk, daysUntil, filterRows, pageOf, progressOf, sortRows, within, type ListRow } from './birthday-lists';

const row = (id: string, over: Partial<ListRow> = {}): ListRow => ({ id, name: id, companyIds: ['contoso'], departmentId: null, ...over });
const none = { search: '', company: '', department: '', month: '' };

describe('the birthday lists', () => {
  it('“Next 7 days” is today and the six after it, also over New Year', () => {
    const rows = ['2026-12-28', '2027-01-03', '2027-01-04'].map((on) => ({ on }));
    expect(within(rows, '2026-12-28', 1)).toHaveLength(1);
    expect(within(rows, '2026-12-28', 7)).toHaveLength(2);
    expect(within(rows, '2026-12-28', 90)).toHaveLength(3);
    expect(daysUntil('2026-12-28', '2027-01-04')).toBe(7);
  });

  it('searches names, emails and job titles without capitals, accents or Arabic marks', () => {
    const rows = [row('Zoë Acme', { email: 'z@contoso.test' }), row('محمّد', { jobTitle: 'Engineer' })];
    expect(filterRows(rows, { ...none, search: 'zoe' })).toHaveLength(1);
    expect(filterRows(rows, { ...none, search: ' ACME  z@ ' })).toHaveLength(1);
    expect(filterRows(rows, { ...none, search: 'محمد' })).toHaveLength(1);
    expect(filterRows(rows, { ...none, search: 'nobody' })).toEqual([]);
  });

  it('filters by company, department and month together', () => {
    const rows = [row('a', { month: 3 }), row('b', { month: 3, departmentId: 'eng' }), row('c', { companyIds: ['fabrikam'], month: 3, departmentId: 'eng' })];
    expect(filterRows(rows, { ...none, company: 'contoso', department: 'eng', month: '3' }).map((r) => r.id)).toEqual(['b']);
    expect(filterRows(rows, { ...none, month: '4' })).toEqual([]);
  });

  it('sorts by date, name, newest and people never asked first', () => {
    const rows = [row('b', { on: '2027-01-02', askedAt: '2026-12-01T00:00:00Z' }), row('a', { on: '2027-01-02', askedAt: null }), row('c', { on: '2026-12-30', askedAt: '2026-11-01T00:00:00Z' })];
    const ids = (s: Parameters<typeof sortRows>[1]) => sortRows(rows, s).map((r) => r.id).join('');
    expect([ids('date'), ids('name'), ids('nameDown'), ids('asked')]).toEqual(['cab', 'abc', 'cba', 'acb']);
  });

  it('25 to a page; a page past the end shows the last one', () => {
    const rows = Array.from({ length: 63 }, (_, i) => i);
    expect(pageOf(rows, 1)).toMatchObject({ from: 1, to: 25, pages: 3, total: 63 });
    expect(pageOf(rows, 9)).toMatchObject({ page: 3, from: 51, to: 63 });
    expect(pageOf([], 1)).toMatchObject({ from: 0, to: 0, pages: 1 });
  });

  it('asks again only after 7 days, and counts progress without people who prefer not to say', () => {
    const now = Date.parse('2026-12-21T08:00:00Z');
    expect(canAsk(null, now)).toBe(true);
    expect(canAsk('2026-12-14T08:00:01Z', now)).toBe(false);
    expect(canAsk('2026-12-14T08:00:00Z', now)).toBe(true);
    expect(progressOf({ people: 9, withBirthday: 0, declined: 0 })).toEqual({ have: 0, of: 9, percent: 0 });
    expect(progressOf({ people: 3, withBirthday: 2, declined: 1 })).toEqual({ have: 2, of: 2, percent: 100 });
    expect(progressOf({ people: 1000, withBirthday: 999 }).percent).toBe(99);
  });
});
