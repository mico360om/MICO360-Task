import { describe, it, expect } from 'vitest';
import { PRIORITY_LEVELS, PRIORITY_TOKEN } from '../../lib/colour-scheme';
import { PRIORITY_LABEL } from '../../lib/export-format';
import { parsePriority } from '../imports/import-values';
import { DEFAULT_WEIGHTS, effectiveWeight } from '../project-health/completion';
import { readQuery, type ReaderContext } from '../search/search-reader';
import { filterAndSortTasks } from './task-filter';
import type { TaskRecord } from './task-repository';

// SMS alerts (owner, 11 Dec 2026): Super Urgent, a priority above Urgent, everywhere a priority is listed, read or sorted.
describe('Super Urgent across the server', () => {
  it('is the first priority, with its own colour, and its words in exports', () => {
    expect(PRIORITY_LEVELS[0]).toBe('SUPER_URGENT');
    expect(PRIORITY_TOKEN.SUPER_URGENT).toBe('prio-super');
    expect(PRIORITY_LABEL.SUPER_URGENT).toBe('Super Urgent');
  });

  it('an import reads "Super Urgent"; "urgent" stays Urgent', () => {
    expect(parsePriority('Super Urgent')).toBe('SUPER_URGENT');
    expect(parsePriority('super-urgent')).toBe('SUPER_URGENT');
    expect(parsePriority('urgent')).toBe('URGENT');
  });

  it('weighs as Urgent (no fifth project default)', () => {
    expect(effectiveWeight({ weight: null, priority: 'SUPER_URGENT' }, DEFAULT_WEIGHTS)).toBe(DEFAULT_WEIGHTS.URGENT);
    expect(effectiveWeight({ weight: 9, priority: 'SUPER_URGENT' }, DEFAULT_WEIGHTS)).toBe(9);
  });

  it('search reads "super urgent" as Super Urgent', () => {
    const ctx: ReaderContext = { today: '2026-12-11', weekStart: 0, projects: [], people: [] } as unknown as ReaderContext;
    const r = readQuery('super urgent pump', ctx);
    expect(r.filters.priorities).toEqual(['SUPER_URGENT']);
    expect(r.words).toBe('pump');
    expect(readQuery('urgent pump', ctx).filters.priorities).toEqual(['URGENT']);
  });

  it('sorts first by priority', () => {
    const t = (id: string, priority: TaskRecord['priority']) => ({ id, priority, title: id, key: id, position: 0, createdAt: new Date(0) }) as unknown as TaskRecord;
    const sorted = filterAndSortTasks([t('a', 'URGENT'), t('b', 'SUPER_URGENT'), t('c', 'LOW')], { sort: 'priority', order: 'desc' });
    expect(sorted.map((x) => x.id)).toEqual(['b', 'a', 'c']);
  });
});
