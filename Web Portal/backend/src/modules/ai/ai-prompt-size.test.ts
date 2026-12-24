import { describe, it, expect } from 'vitest';
import { createAiFeatureService } from './ai-feature-service';
import { createMemoryAiConfigRepository } from './ai-config-repository';
import { CONVERSATION_LIMIT } from './ai-completion';
import type { AiConfig } from './ai-config';
import { minutesFacts } from '../meetings/final-minutes';
import { createAiSearch } from '../search/search-ai';
import type { SearchHit } from '../search/search-types';
import { createMicoAiTools } from '../mico-ai/mico-ai-tools';
import { PROMPT_BUDGET, systemPrompt } from '../mico-ai/mico-ai-loop';

/**
 * MICO360 AI's guide (§5, §8, §11): a conversation — system messages included — is limited to 32,000
 * characters; over it, 413. Every AI feature, fed the largest inputs its routes and records allow, must
 * fit, with room left for the platform's own framing ("User: …").
 */
const FITS = CONVERSATION_LIMIT - 500;

const mico: AiConfig = {
  providers: [{ id: 'pr1', name: 'MICO360 AI', kind: 'custom', preset: 'mico360', apiBaseUrl: 'https://ai.mico360.com:5310/v1', apiKey: 'mico_x', enabled: true, createdAt: '', updatedAt: '' }],
  models: [{ id: 'm1', providerId: 'pr1', modelKey: 'llama3.1:latest', displayName: 'Llama 3.1', capabilities: ['chat'], parameters: {}, concurrencyLimit: 64, enabled: true, available: true, createdAt: '', updatedAt: '' }],
  defaults: { chat: 'm1' },
};

const s = (n: number, ch = 'x') => ch.repeat(n);
const id = (i: number) => `c${String(i).padStart(24, '0')}`; // a cuid's length
/** The biggest records the site allows: names 191 (NAME_MAX), project codes 10, numbers 40, names 191. */
const projects = Array.from({ length: 150 }, (_, i) => ({ id: id(i), code: `P${String(i).padStart(9, '0')}`, number: s(40, 'N'), name: s(191, 'P'), status: 'ACTIVE' }));
const people = Array.from({ length: 400 }, (_, i) => ({ id: id(i), firstName: s(191, 'F'), lastName: s(191, 'L'), username: s(191, 'u') }));

/** Each conversation sent (system + user message), in characters. */
function measured() {
  const sizes: number[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body)) as { messages: Array<{ content: string }> };
    sizes.push(body.messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0));
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"steps":["a"],"title":"t","items":[{"title":"a","minutes":5}],"description":"d","summary":"s","priority":"LOW","reason":"r"}' } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const svc = createAiFeatureService({
    repo: createMemoryAiConfigRepository(mico),
    fetchImpl,
    listProjectsFor: async () => projects,
    listPeople: async () => people,
    limits: { perMinute: 1000, perDay: 1000 },
  });
  return { sizes, svc };
}
const me = { userId: 'u1', roles: ['ADMIN'] };

describe('every AI conversation fits MICO360 AI’s 32,000 characters, at the largest inputs', () => {
  it('describe a task (1,000 characters, 100+ projects with the longest names)', async () => {
    const { sizes, svc } = measured();
    await svc.parseTask({ text: s(1000), today: '2026-11-11' }, me);
    expect(sizes[0]).toBeLessThanOrEqual(FITS);
  });

  it('describe a meeting (1,000 characters, 300+ people and 100+ projects with the longest names)', async () => {
    const { sizes, svc } = measured();
    await svc.parseMeeting({ text: s(1000), today: '2026-11-11' }, me);
    expect(sizes[0]).toBeLessThanOrEqual(FITS);
  });

  // Review I1: realistic lengths — project names of ~70 characters, ordinary Omani names.
  describe('a real company’s lists (100 projects, 300 people)', () => {
    const FIRST = ['Mohammed', 'Ahmed', 'Said', 'Khalid', 'Fatma', 'Aisha', 'Salim', 'Hamed', 'Maryam', 'Yousuf', 'Badriya', 'Nasser'];
    const LAST = ['Al Balushi', 'Al Hinai', 'Al Rawahi', 'Al Kindi', 'Al Busaidi', 'Al Harthy', 'Al Lawati', 'Al Mahrouqi', 'Al Siyabi', 'Al Wahaibi'];
    const realProjects = Array.from({ length: 100 }, (_, i) => ({ id: id(i), code: `SUB${String(i).padStart(3, '0')}`, number: `NWT-2026-${String(i).padStart(4, '0')}`, name: `Construction of 33/11kV Primary Substation at Al Khuwair Block ${i}`, status: 'ACTIVE' }));
    const realPeople = [
      ...Array.from({ length: 299 }, (_, i) => ({ id: id(i), firstName: FIRST[i % FIRST.length]!, lastName: `${LAST[i % LAST.length]!}${i}`, username: `${FIRST[i % FIRST.length]!.toLowerCase()}.${i}` })),
      { id: id(999), firstName: 'Zuhair', lastName: 'Al Zadjali', username: 'zuhair.z' }, // last by name
    ];
    const prompted = (config: AiConfig, answer = '{"title":"t"}') => {
      const prompts: string[] = [];
      const fetchImpl = (async (_url: string, init?: RequestInit) => {
        const messages = (JSON.parse(String(init!.body)) as { messages: Array<{ content: string }> }).messages;
        prompts.push(messages.map((m) => m.content).join('\n'));
        return new Response(JSON.stringify({ choices: [{ message: { content: answer } }] }), { status: 200 });
      }) as unknown as typeof fetch;
      const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl, listProjectsFor: async () => realProjects, listPeople: async () => realPeople });
      return { prompts, svc };
    };
    const listedPeople = (prompt: string) => prompt.split('\n').filter((l) => /^c\d{24} \| /.test(l));
    const listedProjects = (prompt: string) => prompt.split('\n').filter((l) => /^SUB\d{3} \| /.test(l));

    it('MICO360 AI, describe a task: every project is listed', async () => {
      const { prompts, svc } = prompted(mico);
      await svc.parseTask({ text: 'send the monthly report by Friday', today: '2026-11-11' }, me);
      expect(listedProjects(prompts[0]!)).toHaveLength(100);
      expect(prompts[0]!.length).toBeLessThanOrEqual(FITS);
    });

    it('MICO360 AI, describe a meeting: every project, as many people as fit — the ones the sentence names first', async () => {
      const { prompts, svc } = prompted(mico);
      await svc.parseMeeting({ text: 'site meeting with Zuhair Al Zadjali tomorrow at 10', today: '2026-11-11' }, me);
      expect(listedProjects(prompts[0]!)).toHaveLength(100);
      expect(listedPeople(prompts[0]!).length).toBeGreaterThan(200);
      expect(listedPeople(prompts[0]!).some((l) => l.startsWith(`${id(999)} | Zuhair Al Zadjali`))).toBe(true);
      expect(prompts[0]!.length).toBeLessThanOrEqual(FITS);
    });

    it('other providers: every person and project, as before (no budget, no cut names)', async () => {
      const openai: AiConfig = { ...mico, providers: [{ ...mico.providers[0]!, preset: 'openai', kind: 'openai', apiBaseUrl: 'https://api.openai.com/v1' }], models: [{ ...mico.models[0]!, modelKey: 'gpt-4o-mini' }] };
      const { prompts, svc } = prompted(openai);
      const long = createAiFeatureService({
        repo: createMemoryAiConfigRepository(openai),
        fetchImpl: (async (_u: string, init?: RequestInit) => {
          prompts.push((JSON.parse(String(init!.body)) as { messages: Array<{ content: string }> }).messages.map((m) => m.content).join('\n'));
          return new Response(JSON.stringify({ choices: [{ message: { content: '{"title":"t"}' } }] }), { status: 200 });
        }) as unknown as typeof fetch,
        listProjectsFor: async () => realProjects.map((p) => ({ ...p, name: s(150, 'P') })),
        listPeople: async () => realPeople.map((p) => ({ ...p, lastName: s(150, 'L') })),
      });
      await svc.parseMeeting({ text: 'meet tomorrow', today: '2026-11-11' }, me);
      expect(listedPeople(prompts[0]!)).toHaveLength(300);
      expect(listedProjects(prompts[0]!)).toHaveLength(100);
      await long.parseMeeting({ text: 'meet tomorrow', today: '2026-11-11' }, me);
      expect(listedPeople(prompts[1]!)).toHaveLength(300);
      expect(prompts[1]!).toContain(s(150, 'L')); // names are not cut
      expect(prompts[1]!).toContain(s(150, 'P'));
    });
  });

  it('draft an agenda (100 people, 30 open tasks, 30 leftovers, the longest texts)', async () => {
    const { sizes, svc } = measured();
    await svc.draftAgenda(
      {
        title: s(300),
        description: s(4000),
        text: s(1000),
        minutes: 720,
        people: people.slice(0, 100).map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}` })),
        tasks: Array.from({ length: 30 }, (_, i) => ({ key: `P${String(i).padStart(9, '0')}-99999`, title: s(300), reason: 'overdue' as const })),
        leftovers: Array.from({ length: 30 }, () => ({ title: s(300), kind: 'action' as const })),
      },
      me,
    );
    expect(sizes[0]).toBeLessThanOrEqual(FITS);
  });

  it('the checklist, priority, project summary and meeting description', async () => {
    const { sizes, svc } = measured();
    await svc.breakdownTask({ title: s(300), description: s(4000) }, me);
    await svc.suggestPriority({ title: s(300), description: s(4000), dueDate: s(40) }, me);
    await svc.summarizeProject({ name: s(200), stats: { total: 1_000_000, completed: 1_000_000, inProgress: 1_000_000, overdue: 1_000_000 }, sampleTitles: Array.from({ length: 20 }, () => s(300)) }, me);
    await svc.writeMeetingDescription({ title: s(300), agenda: Array.from({ length: 30 }, () => s(300)), text: s(1000) }, me);
    expect(sizes).toHaveLength(4);
    for (const n of sizes) expect(n).toBeLessThanOrEqual(FITS);
  });

  it('the Final MOM (a meeting far bigger than the facts’ cap)', async () => {
    const { sizes, svc } = measured();
    const facts = minutesFacts({
      meeting: { title: s(300), startAt: new Date('2026-11-11T08:00:00Z'), endAt: new Date('2026-11-11T09:00:00Z'), timeZone: 'Asia/Muscat', description: s(60_000), organizerName: s(383) },
      attendees: [],
      agenda: [],
      notes: [],
      companyTimeZone: 'Asia/Muscat',
    } as never);
    await svc.draftMinutes(facts, me);
    expect(sizes[0]).toBeLessThanOrEqual(FITS);
  });

  it('AI search: understanding the question and answering from 30 items', async () => {
    const prompts: number[] = [];
    const hit = (i: number): SearchHit =>
      ({
        kind: 'task', id: id(i), key: `P000000001-${i}`, title: s(500), titleRanges: [], context: s(500),
        project: { id: 'p1', code: 'P000000001', name: s(191), archived: false, color: '#000', icon: null, imageUrl: null },
        status: { label: s(60), category: 'TODO', done: false }, date: null, people: null,
        matches: Array.from({ length: 5 }, () => ({ field: 'description', label: 'Description', snippet: s(400), ranges: [] })),
        target: { type: 'task', taskId: id(i) },
      }) as unknown as SearchHit;
    const search = createAiSearch({
      ai: {
        chatReady: async () => true,
        startSearchQuestion: () => undefined,
        chat: async (input) => {
          prompts.push(input.system.length + input.prompt.length);
          return prompts.length === 1 ? '{"keywords":["pump"]}' : '{"answer":"a","best":["R1"]}';
        },
      },
      candidates: async () => Array.from({ length: 40 }, (_, i) => hit(i)),
      projects: async () => projects.map((p) => ({ id: p.id, code: p.code, name: p.name })),
      timeZone: 'Asia/Muscat',
    });
    const out = await search.ask({ q: s(2000), viewer: { id: 'u1', roles: [] }, scope: { projectIds: null, meetings: { full: [], invitee: [], editable: [] } } as never, filters: {} });
    expect(out.state).toBe('ok');
    expect(prompts).toHaveLength(2);
    for (const n of prompts) expect(n).toBeLessThanOrEqual(FITS);
  });

  it('MICO AI: its rules and tools, plus the most its prompt may hold (PROMPT_BUDGET)', () => {
    // 17 Dec 2026: with the rule lookups, and the Arabic line (the largest the rules get).
    const { catalogue } = createMicoAiTools({ data: {} as never, timeZone: 'Asia/Muscat', rules: {} as never, records: {} as never, files: {} as never });
    expect(catalogue.map((c) => c.name)).toContain('why_task');
    expect(catalogue.map((c) => c.name)).toContain('read_files');
    const ctx = { today: '2026-11-11', todayLabel: 'Wednesday 11 November 2026', timeZone: 'America/Argentina/ComodRivadavia', userName: s(383), lang: 'ar' as const };
    const system = systemPrompt(catalogue, ctx, 6, true);
    expect(system).toContain('Never guess a rule.');
    expect(system.length + PROMPT_BUDGET).toBeLessThanOrEqual(FITS);
  });

  it('reading pictures (the pictures travel as images, not text)', async () => {
    const { sizes } = measured();
    const ocrConfig: AiConfig = { ...mico, models: [{ ...mico.models[0]!, id: 'o1', modelKey: 'glm-ocr:latest', capabilities: ['vision', 'ocr', 'document'] }] };
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body)) as { messages: Array<{ content: unknown }> };
      sizes.push(body.messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : (m.content as Array<{ type: string; text?: string }>).filter((p) => p.type === 'text').reduce((k, p) => k + (p.text ?? '').length, 0)), 0));
      return new Response(JSON.stringify({ choices: [{ message: { content: 'text' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(ocrConfig), fetchImpl });
    await svc.readPictures([{ data: Buffer.from('x'), mimeType: 'image/jpeg' }]);
    expect(sizes[0]).toBeLessThanOrEqual(FITS);
  });
});

