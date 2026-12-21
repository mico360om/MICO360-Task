import { describe, it, expect } from 'vitest';
import type { ManagementSummary } from '../api/monthly-reports';
import { preparedWithAi, sameSummary, scopeWord, sourceWord, summaryBody, tileWord } from './management-reports';

const s = (text: string): ManagementSummary => ({
  highlights: [{ text, source: { kind: 'project', id: 'p1', name: 'Contoso HQ' } }],
  challenges: [],
  risks: [],
  delays: [],
  recurring: [],
  kpiChanges: [],
  attention: [],
  recommendations: [],
  priorities: [],
});

describe('management report words', () => {
  it('tiles by key; an unknown key keeps the stored label', () => {
    expect(tileWord('tasksOverdue', 'whatever')).toBe('Tasks overdue');
    expect(tileWord('somethingNew', 'Something new')).toBe('Something new');
  });

  it('"All companies" by key; a company keeps its name; a scope source reads as the whole report', () => {
    expect(scopeWord('all', 'All companies')).toBe('All companies');
    expect(scopeWord('company:co-c', 'Contoso')).toBe('Contoso');
    expect(sourceWord({ kind: 'scope', id: 'company:co-c', name: 'Contoso' })).toBe('The whole report');
    expect(sourceWord({ kind: 'scope', id: 'all', name: 'All companies' })).toBe('All companies');
    expect(sourceWord({ kind: 'department', id: 'eng', name: 'Engineering' })).toBe('Engineering');
  });

  it('the edit body: every part, words trimmed, sources as kind + id', () => {
    expect(summaryBody(s('  A good month. '))).toEqual({ highlights: [{ text: 'A good month.', source: { kind: 'project', id: 'p1' } }], challenges: [], risks: [], delays: [], recurring: [], kpiChanges: [], attention: [], recommendations: [], priorities: [] });
  });

  it('same summary, and "Prepared with AI"', () => {
    expect(sameSummary(s('A'), s('A'))).toBe(true);
    expect(sameSummary(s('A'), s('B'))).toBe(false);
    expect(sameSummary(null, s('A'))).toBe(false);
    expect(preparedWithAi({ summarySource: 'ai' })).toBe(true);
    expect(preparedWithAi({ summarySource: 'edited', summary: { ...s('A'), aiOrigin: true } })).toBe(true);
    expect(preparedWithAi({ summarySource: 'edited', summary: s('A') })).toBe(false);
    expect(preparedWithAi({ summarySource: 'plain', aiMarked: false })).toBe(false);
  });
});
