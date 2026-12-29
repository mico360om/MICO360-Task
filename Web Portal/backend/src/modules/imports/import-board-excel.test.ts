import { describe, expect, it } from 'vitest';
import { translateText } from '../../lib/server-i18n';
import { parseFieldValue, type TaskFieldDef } from '../tasks/task-fields';
import { CATEGORY_WORDS } from '../tasks/task-categories';
import { listOnlyColumns } from './import-fields';
import { fieldCell, importFieldColumns } from './import-task-fields';
import { splitKnown } from './import-values';

const field = (over: Partial<TaskFieldDef>): TaskFieldDef => ({ id: 'f', name: 'Handover', type: 'TEXT', currency: null, options: null, archived: false, ...over }) as TaskFieldDef;

describe('board Excel: the review’s cases (30 Dec 2026)', () => {
  it('a Date field reads the number Excel keeps', () => {
    const f = field({ type: 'DATE' });
    expect(parseFieldValue(f, fieldCell(f, '46387'))).toEqual({ ok: true, value: '2026-12-31' });
    expect(fieldCell(field({ type: 'NUMBER' }), '46387')).toBe('46387');
  });

  it('list-only columns: only in an exported list, and never a field’s own column', () => {
    expect(listOnlyColumns(['Title', 'Progress'])).toEqual([false, false]);
    const headers = ['Task number', 'Title', 'Task number', 'Progress', 'Progress', 'Last changed'];
    expect(listOnlyColumns(headers)).toEqual([true, false, false, false, true, true]);
    const fields = [field({ id: 'n', name: 'Task number' }), field({ id: 'p', name: 'Progress' })];
    expect(importFieldColumns(fields, headers, headers.map(() => null)).map((c) => [c.index, c.field.id])).toEqual([[2, 'n'], [3, 'p']]);
  });

  it('a category’s name may hold a comma', () => {
    const known = (s: string) => ['Concrete, steel', 'Civil'].includes(s);
    expect(splitKnown('Civil, Concrete, steel; Other', known)).toEqual(['Civil', 'Concrete, steel', 'Other']);
    expect(splitKnown(' , ', known)).toEqual([]);
  });

  it('every problem a task row can have is said in Arabic', () => {
    const bad = [
      parseFieldValue(field({ type: 'TEXT' }), 'x'.repeat(40_000)), parseFieldValue(field({ type: 'LONG_TEXT' }), 'x'.repeat(40_000)), parseFieldValue(field({ type: 'NUMBER' }), 'x'), parseFieldValue(field({ type: 'MONEY' }), 'x'),
      parseFieldValue(field({ type: 'DATE' }), 'x'), parseFieldValue(field({ type: 'DROPDOWN', options: [{ id: '1', label: 'A' }, { id: '2', label: 'B' }] } as never), 'x'), parseFieldValue(field({ type: 'YES_NO' }), 'x'), parseFieldValue(field({ type: 'LINK' }), 'not a link'),
    ].map((r) => (r.ok ? 'was fine' : r.problem));
    const said = [...bad, 'omar isn’t on this project’s team.', 'Unknown assignee: omar', 'omar isn’t an active user.', 'More than one person is called Omar Said. Use their email instead.', 'A task can have at most 20 tags.', 'Tag names cannot be blank.', 'The start date must be on or before the due date.', CATEGORY_WORDS.full, 'No title.'];
    for (const s of said) expect(translateText(s, 'ar'), s).toMatch(/[\u0600-\u06ff]/);
  });
});
