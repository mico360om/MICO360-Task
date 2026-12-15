import { describe, it, expect } from 'vitest';
import { FIELD_MATCH_PREFIX, fieldImportOptions, withFieldMatches } from './import-field-matches';

const f = (id: string, name: string, type = 'TEXT', extra: Record<string, unknown> = {}) => ({ id, name, type, archived: false, currency: null, ...extra });

describe('import: a project’s task fields as columns to match (custom task fields, 15 Dec 2026)', () => {
  const fields = [f('a', 'Site'), f('b', 'Cost', 'MONEY', { currency: 'USD' }), f('c', 'Old', 'TEXT', { archived: true })];

  it('offers the live fields as “field:<id>” options', () => {
    expect(fieldImportOptions(fields)).toEqual([
      { key: `${FIELD_MATCH_PREFIX}a`, label: 'Site (task field)', required: false, hint: '' },
      { key: `${FIELD_MATCH_PREFIX}b`, label: 'Cost (task field)', required: false, hint: '' },
    ]);
  });

  it('matches an unmatched column named like a field (money also as “Cost (USD)”), each field once, never over a match', () => {
    expect(withFieldMatches(fields, ['Title', 'site', 'Cost (USD)', 'SITE', 'Old'], ['title', null, null, null, null])).toEqual(['title', 'field:a', 'field:b', null, null]);
    expect(withFieldMatches(fields, ['Site'], ['description'])).toEqual(['description']);
    expect(withFieldMatches(fields, ['Site', 'Site 2'], [null, 'field:a'])).toEqual([null, 'field:a']);
  });
});
