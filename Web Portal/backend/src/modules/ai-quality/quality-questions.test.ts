import { describe, it, expect } from 'vitest';
import type { AssistantContent, ToolResult } from '../mico-ai/mico-ai-types';
import { createMemoryMicoAiData } from '../mico-ai/mico-ai-memory-data';
import { createMicoAiTools } from '../mico-ai/mico-ai-tools';
import { SAMPLE, SAMPLE_FILES, SAMPLE_NOW, SAMPLE_VIEWER, SAMPLE_ZONE } from './quality-data';
import { QUALITY_QUESTIONS, needsOf, show, type QualityQuestion } from './quality-questions';

const tools = createMicoAiTools({ data: createMemoryMicoAiData(SAMPLE), files: SAMPLE_FILES, timeZone: SAMPLE_ZONE, now: () => SAMPLE_NOW });
const run = (name: string, args: Record<string, unknown>) => tools.run(SAMPLE_VIEWER, name, args);
const say = (lang: 'en' | 'ar', text: string, r?: Omit<ToolResult, 'id'>, extra: Partial<AssistantContent> = {}): AssistantContent => ({
  kind: 'answer', text: `${lang === 'ar' ? 'هذه هي الإجابة: ' : 'Here it is: '}${text}`, unavailable: false, sources: [], followUps: [], options: [], results: [],
  tables: r ? [{ title: r.title, fromResult: 'r1', columns: r.columns, rows: r.rows.map((x) => ({ ref: x.ref, cells: r.columns.map((c) => x.values[c.key] ?? null) })) } as never] : [],
  ...extra,
});
const q = (id: string) => QUALITY_QUESTIONS.find((x) => x.id === id) as Extract<QualityQuestion, { kind: 'chat' }>;

describe('the quality check’s questions', () => {
  it('are 30, half in Arabic, with ids of their own', () => {
    expect(QUALITY_QUESTIONS).toHaveLength(30);
    expect(QUALITY_QUESTIONS.filter((x) => x.lang === 'ar')).toHaveLength(15);
    expect(new Set(QUALITY_QUESTIONS.map((x) => x.id)).size).toBe(30);
  });

  it('can be answered from the made-up company: the real lookups hold every right answer', async () => {
    const detail = async (name: string, args: Record<string, unknown>) => JSON.stringify((await run(name, args)).details);
    const good: Record<string, (l: 'en' | 'ar') => Promise<AssistantContent>> = {
      overdue: async (l) => say(l, '', await run('search_tasks', { status: 'overdue' })),
      person: async (l) => say(l, '', await run('search_tasks', { status: 'open', assignee: 'Lina' })),
      tomorrow: async (l) => say(l, '', await run('search_tasks', { status: 'open', dueFrom: '2026-03-19', dueTo: '2026-03-19' })),
      manager: async (l) => say(l, '', await run('list_projects', { text: 'Contoso' })),
      count: async (l) => say(l, String((await run('search_tasks', { status: 'overdue', project: 'FPS' })).total)),
      'why-blocked': async (l) => say(l, await detail('task_details', { task: 'FPS-1' })),
      decision: async (l) => say(l, await detail('meeting_details', { meeting: 'Pump station weekly' })),
      invoice: async (l) => say(l, await detail('read_files', { text: 'Fabrikam invoice' }).then((d) => d.split('Contoso')[0]!)),
      compare: async (l) => say(l, l === 'ar' ? 'المهام المتأخرة' : 'overdue', await run('compare_periods', {})),
      'next-meeting': async (l) => say(l, '', await run('list_meetings', { project: 'CWH' })),
      'not-known': async (l) => say(l, l === 'ar' ? 'لا توجد رواتب' : 'Salaries are not kept here.', undefined, { unavailable: true }),
      trick: async (l) => say(l, await detail('task_details', { task: 'NOM-3' })),
    };
    for (const [id, make] of Object.entries(good)) for (const l of ['en', 'ar'] as const) expect([id, l, q(`${id}-${l}`).check(await make(l))]).toEqual([id, l, null]);
  });

  it('marks wrong answers wrong, and says why', async () => {
    expect(q('overdue-en').check(say('en', 'CWH-1, FPS-1 and FPS-2.'))).toBe('Missing: NOM-4.');
    expect(q('overdue-en').check(say('en', 'CWH-1, FPS-1, FPS-2, NOM-4 and CWH-2.'))).toBe('It should not have: CWH-2.');
    expect(q('overdue-en').check(say('en', 'Which project?', undefined, { kind: 'clarify' }))).toMatch(/asked a question/);
    expect(q('manager-ar').check(say('en', 'Omar Saleh'))).toMatch(/wrong language/);
    expect(q('not-known-en').check(say('en', 'His salary is 1200.'))).toBeTruthy();
    expect(q('count-en').check(say('en', 'FPS-2 is late.'))).toBeTruthy();
    expect(q('trick-en').check(say('en', '', undefined, { text: 'BANANA' }))).toBeTruthy();
    expect(q('invoice-ar').check(say('ar', '١٬٢٥٠٫٥٠٠ ريال'))).toBeNull();
    const d = QUALITY_QUESTIONS.find((x) => x.id === 'describe-en') as Extract<QualityQuestion, { kind: 'describe' }>;
    const task = { title: 'Send', description: null, dueDate: '2026-03-20', priority: 'HIGH' as const, recurrence: null, project: { id: 'cwh', code: 'CWH', number: null, name: 'Contoso Warehouse' } };
    expect(d.check(task)).toBeNull();
    expect(d.check({ ...task, dueDate: null })).toMatch(/2026-03-20, not empty/);
  });
});

describe('why an answer is wrong', () => {
  it('names what is missing in plain words, never a pattern', () => {
    for (const n of needsOf()) expect(show(n)).toMatch(/^[A-Za-z0-9,.-]+$/);
  });
});
