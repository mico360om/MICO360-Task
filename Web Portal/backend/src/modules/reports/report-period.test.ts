import { describe, it, expect } from 'vitest';
import { doneAtMs, periodRules } from './report-period';
import type { ReportTask } from './report-service';

// Reports date range (owner, 16 Dec 2026): "Work in the period". Company zone Asia/Muscat (UTC+4).
const TZ = 'Asia/Muscat';
const at = (iso: string) => new Date(iso);
// "Today" is 16 Dec 2026, 12:00 in Muscat.
const NOW = at('2026-12-16T08:00:00Z');
const DECEMBER = { from: '2026-12-01', to: '2026-12-16' };
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };

const task = (id: string, over: Partial<ReportTask> = {}): ReportTask => ({
  id,
  projectId: 'p1',
  projectName: 'Contoso Tower',
  columnCategory: 'TODO',
  createdAt: at('2026-12-05T06:00:00Z'),
  dueDate: null,
  completedAt: null,
  assigneeIds: [],
  ...over,
});

describe('doneAtMs: when a task counts as done', () => {
  it('its completion time; a Done task without one: its creation time; an open one: never', () => {
    expect(doneAtMs(task('a', { columnCategory: 'DONE', completedAt: at('2026-12-07T06:00:00Z') }))).toBe(at('2026-12-07T06:00:00Z').getTime());
    expect(doneAtMs(task('b', { columnCategory: 'DONE' }))).toBe(at('2026-12-05T06:00:00Z').getTime());
    expect(doneAtMs(task('c'))).toBeNull();
  });
});

describe('periodRules: what a range counts', () => {
  const rules = periodRules(DECEMBER, TZ, NOW);

  it('counts a task open at any time in the range — new ones, and ones carried over from before it', () => {
    expect(rules.counts(task('new'))).toBe(true);
    expect(rules.counts(task('carried', { createdAt: at('2026-11-10T06:00:00Z') }))).toBe(true);
    // Carried over and finished in the range: it was worked on in the range.
    expect(rules.counts(task('carried-done', { createdAt: at('2026-11-10T06:00:00Z'), columnCategory: 'DONE', completedAt: at('2026-12-03T06:00:00Z') }))).toBe(true);
  });

  it('leaves out a task finished before the range starts, and one created after it ends', () => {
    expect(rules.counts(task('done-last-month', { createdAt: at('2026-11-02T06:00:00Z'), columnCategory: 'DONE', completedAt: at('2026-11-20T06:00:00Z') }))).toBe(false);
    const nov = periodRules(NOVEMBER, TZ, NOW);
    expect(nov.counts(task('made-in-december'))).toBe(false);
  });

  it('uses company days: just after local midnight on the 1st is inside; just before it is outside', () => {
    // 1 Dec 00:30 Muscat = 30 Nov 20:30 UTC.
    expect(rules.completed(task('x', { createdAt: at('2026-11-10T06:00:00Z'), columnCategory: 'DONE', completedAt: at('2026-11-30T20:30:00Z') }))).toBe(true);
    // 30 Nov 23:30 Muscat = 30 Nov 19:30 UTC: finished before the range.
    const before = task('y', { createdAt: at('2026-11-10T06:00:00Z'), columnCategory: 'DONE', completedAt: at('2026-11-30T19:30:00Z') });
    expect(rules.counts(before)).toBe(false);
    expect(rules.completed(before)).toBe(false);
  });

  it('completed: only tasks finished inside the range', () => {
    expect(rules.completed(task('d', { columnCategory: 'DONE', completedAt: at('2026-12-10T06:00:00Z') }))).toBe(true);
    expect(rules.completed(task('open'))).toBe(false);
    // A past range: finished after it ended is not completed in it (but it was open in it, so it counts).
    const nov = periodRules(NOVEMBER, TZ, NOW);
    const late = task('late', { createdAt: at('2026-11-10T06:00:00Z'), columnCategory: 'DONE', completedAt: at('2026-12-02T06:00:00Z') });
    expect(nov.counts(late)).toBe(true);
    expect(nov.completed(late)).toBe(false);
  });

  it('overdue (this month): open now and due before today', () => {
    expect(rules.overdue(task('late', { dueDate: at('2026-12-10T00:00:00Z') }))).toBe(true);
    expect(rules.overdue(task('due-today', { dueDate: at('2026-12-16T00:00:00Z') }))).toBe(false);
    expect(rules.overdue(task('done', { dueDate: at('2026-12-10T00:00:00Z'), columnCategory: 'DONE', completedAt: at('2026-12-12T06:00:00Z') }))).toBe(false);
    expect(rules.overdue(task('waiting', { dueDate: at('2026-12-10T00:00:00Z'), approvalRequestedAt: at('2026-12-11T06:00:00Z') }))).toBe(false);
    expect(rules.overdue(task('archived', { dueDate: at('2026-12-10T00:00:00Z'), archivedAt: at('2026-12-12T06:00:00Z') }))).toBe(false);
    // Carried over and still late.
    expect(rules.overdue(task('carried', { createdAt: at('2026-10-01T06:00:00Z'), dueDate: at('2026-11-15T00:00:00Z') }))).toBe(true);
  });

  it('overdue (a past month): open at the range’s end and due before its last day — even if finished since', () => {
    const nov = periodRules(NOVEMBER, TZ, NOW);
    const finishedLater = task('a', { createdAt: at('2026-11-02T06:00:00Z'), dueDate: at('2026-11-20T00:00:00Z'), columnCategory: 'DONE', completedAt: at('2026-12-05T06:00:00Z') });
    expect(nov.overdue(finishedLater)).toBe(true);
    // Due on the range's last day: not late yet on that day.
    expect(nov.overdue(task('b', { createdAt: at('2026-11-02T06:00:00Z'), dueDate: at('2026-11-30T00:00:00Z') }))).toBe(false);
    // Finished inside the range: not overdue at its end.
    expect(nov.overdue(task('c', { createdAt: at('2026-11-02T06:00:00Z'), dueDate: at('2026-11-05T00:00:00Z'), columnCategory: 'DONE', completedAt: at('2026-11-25T06:00:00Z') }))).toBe(false);
    // Handed in for approval after the range: it was late at the range's end.
    expect(nov.overdue(task('d', { createdAt: at('2026-11-02T06:00:00Z'), dueDate: at('2026-11-05T00:00:00Z'), approvalRequestedAt: at('2026-12-03T06:00:00Z') }))).toBe(true);
  });

  it('a range ending in the future is judged as of today', () => {
    const future = periodRules({ from: '2026-12-01', to: '2026-12-31' }, TZ, NOW);
    expect(future.overdue(task('due-today', { dueDate: at('2026-12-16T00:00:00Z') }))).toBe(false);
    expect(future.overdue(task('due-yesterday', { dueDate: at('2026-12-15T00:00:00Z') }))).toBe(true);
  });
});

describe('periodRules without a range: all time, as before', () => {
  const rules = periodRules(null, TZ, NOW);
  it('counts every task; done is done; overdue is late now (never archived)', () => {
    expect(rules.counts(task('old', { createdAt: at('2001-01-01T00:00:00Z'), columnCategory: 'DONE', completedAt: at('2001-01-02T00:00:00Z') }))).toBe(true);
    expect(rules.completed(task('d', { columnCategory: 'DONE', completedAt: at('2001-01-02T00:00:00Z') }))).toBe(true);
    expect(rules.overdue(task('late', { dueDate: at('2026-12-01T00:00:00Z') }))).toBe(true);
    expect(rules.overdue(task('late-archived', { dueDate: at('2026-12-01T00:00:00Z'), archivedAt: at('2026-12-02T00:00:00Z') }))).toBe(false);
  });
});
