import { describe, it, expect } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { invalidateTaskQueries } from './task-cache';
import { PROJECTS_OVERVIEW_KEY } from '../api/projects';
import { timelineKey, workloadKey } from '../api/planning';

describe('invalidateTaskQueries', () => {
  it('refreshes the Projects page’s figures after any task change, but not the plain project lists', async () => {
    const qc = new QueryClient();
    qc.setQueryData([...PROJECTS_OVERVIEW_KEY], []);
    qc.setQueryData(['projects'], []);
    qc.setQueryData(['board', 'p1'], []);
    await invalidateTaskQueries(qc);
    expect(qc.getQueryState([...PROJECTS_OVERVIEW_KEY])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['board', 'p1'])?.isInvalidated).toBe(true);
    // The Timeline and Workload pages count tasks too.
    qc.setQueryData([...timelineKey('2026-10-05', '2027-01-03', 1, '2026-10-24')], {});
    qc.setQueryData([...workloadKey('2026-10-25', '', '2026-10-24')], {});
    await invalidateTaskQueries(qc);
    expect(qc.getQueryState([...timelineKey('2026-10-05', '2027-01-03', 1, '2026-10-24')])?.isInvalidated).toBe(true);
    expect(qc.getQueryState([...workloadKey('2026-10-25', '', '2026-10-24')])?.isInvalidated).toBe(true);
    // A task change doesn't change the projects themselves.
    expect(qc.getQueryState(['projects'])?.isInvalidated).toBe(false);
  });
});

describe('1.23.4: the Dashboard’s My Priorities Today', () => {
  it('is read again after any task change (an edit in the task panel opened from it)', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['dashboard-priorities'], {});
    await invalidateTaskQueries(qc);
    expect(qc.getQueryState(['dashboard-priorities'])?.isInvalidated).toBe(true);
  });
});

describe('the planning pages’ data', () => {
  it('the Timeline is read again when any project is saved (it sits under projects), and when the company day changes (a new key)', async () => {
    const qc = new QueryClient();
    qc.setQueryData([...timelineKey('2026-10-05', '2027-01-03', 1, '2026-10-24')], {});
    await qc.invalidateQueries({ queryKey: ['projects'] });
    expect(qc.getQueryState([...timelineKey('2026-10-05', '2027-01-03', 1, '2026-10-24')])?.isInvalidated).toBe(true);
    expect(timelineKey('2026-10-05', '2027-01-03', 1, '2026-10-25')).not.toEqual(timelineKey('2026-10-05', '2027-01-03', 1, '2026-10-24'));
    expect(workloadKey('2026-10-25', '', '2026-10-25')).not.toEqual(workloadKey('2026-10-25', '', '2026-10-24'));
  });
});

describe('1.34.1 (review 7 Dec 2026, rows 10 + 28): pages that list tasks under their own roots', () => {
  it('refreshes Management, the KPI pages, full search results and the Bookmarks lists, but not a task’s bookmark ids', async () => {
    const qc = new QueryClient();
    const lists = [
      ['management', 'overview', ''],
      ['management', 'items', '', '{}'],
      ['kpis', 'management', '', 'p'],
      ['kpis', 'person', 'u1', 'p'],
      ['kpis', 'project', 'p1', 'p'],
      ['search-all', 'roof'],
      ['bookmarks', 'list', {}],
    ];
    for (const k of lists) qc.setQueryData(k, {});
    qc.setQueryData(['bookmarks', 'ids', 't1'], {});
    await invalidateTaskQueries(qc);
    for (const k of lists) expect(qc.getQueryState(k)?.isInvalidated, JSON.stringify(k)).toBe(true);
    expect(qc.getQueryState(['bookmarks', 'ids', 't1'])?.isInvalidated).toBe(false);
  });
});
