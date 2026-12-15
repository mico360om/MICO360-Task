import { describe, it, expect, vi } from 'vitest';
import { createAiFeatureService, matchPeople, parseStringArray, parseJsonObject } from './ai-feature-service';
import { createMemoryAiConfigRepository } from './ai-config-repository';
import { emptyConfig, type AiConfig } from './ai-config';
import { ValidationError } from '../../lib/http-errors';
import { AiCallStoppedError } from './ai-network';

const config: AiConfig = {
  providers: [{ id: 'pr1', name: 'OpenAI', kind: 'openai', apiBaseUrl: 'https://api.openai.com/v1', apiKey: 'sk-x', enabled: true, createdAt: '', updatedAt: '' }],
  models: [{ id: 'm1', providerId: 'pr1', modelKey: 'gpt-4o', displayName: 'GPT-4o', capabilities: ['chat'], parameters: {}, concurrencyLimit: 1, enabled: true, available: true, createdAt: '', updatedAt: '' }],
  defaults: { chat: 'm1' },
};

function serviceWith(content: string, cfg: AiConfig = config) {
  const repo = createMemoryAiConfigRepository(cfg);
  const fetchImpl = (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  return createAiFeatureService({ repo, fetchImpl });
}

describe('AiFeatureService', () => {
  it('breaks a task into checklist items from a JSON array', async () => {
    const svc = serviceWith('["Gather figures","Draft the report","Review and send"]');
    expect(await svc.breakdownTask({ title: 'Monthly report', description: '' })).toEqual(['Gather figures', 'Draft the report', 'Review and send']);
  });

  it('tolerates fenced / prose-wrapped JSON when breaking down a task', async () => {
    const svc = serviceWith('Sure! Here you go:\n```json\n["A step","Another step","Final step"]\n```');
    expect(await svc.breakdownTask({ title: 'X' })).toEqual(['A step', 'Another step', 'Final step']);
  });

  it('parses a natural-language note into a structured task', async () => {
    const svc = serviceWith('{"title":"Review the quarterly report","dueDate":"2026-09-18","priority":"HIGH"}');
    expect(await svc.parseTask({ text: 'review the quarterly report by Friday, high priority', today: '2026-09-14' })).toEqual({
      title: 'Review the quarterly report',
      description: null,
      dueDate: '2026-09-18',
      priority: 'HIGH',
      recurrence: null,
      project: null,
    });
  });

  it('suggests a priority with a reason', async () => {
    const svc = serviceWith('{"priority":"URGENT","reason":"Overdue and client-facing"}');
    expect(await svc.suggestPriority({ title: 'Fix outage', dueDate: '2026-09-01' })).toEqual({ priority: 'URGENT', reason: 'Overdue and client-facing' });
  });

  it('never proposes Super Urgent (a person decides it): an answer of SUPER_URGENT is Urgent, and the prompts offer four', async () => {
    expect((await serviceWith('{"priority":"SUPER_URGENT","reason":"Plant down"}').suggestPriority({ title: 'Fix outage' })).priority).toBe('URGENT');
    expect((await serviceWith('{"title":"x","dueDate":null,"priority":"SUPER_URGENT"}').parseTask({ text: 'super urgent: fix the pump', today: '2026-12-11' })).priority).toBe('URGENT');
    const bodies: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      bodies.push(String(init!.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"title":"x","dueDate":null,"priority":"HIGH","reason":"r"}' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl, timeZone: 'Asia/Muscat' });
    await svc.suggestPriority({ title: 'X' });
    await svc.parseTask({ text: 'fix it', today: '2026-12-11' });
    expect(bodies.join('')).not.toContain('SUPER_URGENT');
  });

  it('summarizes a project as text', async () => {
    const svc = serviceWith('The project is roughly 40% complete with two tasks overdue; momentum is steady.');
    const s = await svc.summarizeProject({ name: 'MICO', stats: { total: 10, completed: 4, inProgress: 2, overdue: 2 } });
    expect(s).toMatch(/40%/);
  });

  it('throws a helpful error when AI is not configured', async () => {
    const svc = serviceWith('[]', emptyConfig());
    await expect(svc.breakdownTask({ title: 'X' })).rejects.toBeInstanceOf(ValidationError);
    await expect(svc.breakdownTask({ title: 'X' })).rejects.toThrow(/not configured/i);
  });

  it('defaults "today" to the company-local date, not the UTC date', async () => {
    let prompt = '';
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      prompt = JSON.parse(String(init!.body)).messages[0].content;
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"title":"x","dueDate":null,"priority":null}' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    // 01:30 in Muscat on the 27th is still the 26th in UTC.
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl, timeZone: 'Asia/Muscat', now: () => new Date('2026-09-26T21:30:00Z') });
    await svc.parseTask({ text: 'call Ali tomorrow' });
    expect(prompt).toContain('Today is 2026-09-27');
  });

  // s137: "Describe it in plain English" detail level (Short · Default · Detailed).
  describe('describe a task: detail level', () => {
    const promptFor = async (detail?: 'short' | 'default' | 'detailed') => {
      let prompt = '';
      const fetchImpl = (async (_url: string, init?: RequestInit) => {
        prompt = JSON.parse(String(init!.body)).messages[0].content;
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"title":"x","dueDate":null,"priority":null}' } }] }), { status: 200 });
      }) as unknown as typeof fetch;
      const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl });
      await svc.parseTask({ text: 'send the site report every monday', today: '2026-11-17', ...(detail ? { detail } : {}) });
      return prompt;
    };

    it('a missing level is Default: today’s title and description guidance', async () => {
      const none = await promptFor();
      expect(none).toBe(await promptFor('default'));
      expect(none).toContain('Title: concise, without date, priority, repeat or project words. Description: only details the note gives beyond the title, in a sentence or two; else null.');
    });

    it('Short asks for a 3–6 word title and a one-sentence description', async () => {
      const p = await promptFor('short');
      expect(p).toMatch(/Title: 3 to 6 words/);
      expect(p).toMatch(/Description: one short sentence/);
      expect(p).not.toContain('in a sentence or two');
    });

    it('Detailed asks for a fuller description with a 3–6 point "What to do" list', async () => {
      const p = await promptFor('detailed');
      expect(p).toMatch(/Description: a fuller description/);
      expect(p).toMatch(/"What to do:" list of 3 to 6 short points/);
    });

    it('only the title and description guidance changes: dates, repeat, priority and project read the same', async () => {
      const rest = (p: string) => p.split('\n').filter((l) => !l.startsWith('Title:'));
      const def = rest(await promptFor('default'));
      expect(rest(await promptFor('short'))).toEqual(def);
      expect(rest(await promptFor('detailed'))).toEqual(def);
    });
  });

  it('rate-limits each user (per minute and per day)', async () => {
    const repo = createMemoryAiConfigRepository(config);
    const fetchImpl = (async () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 })) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo, fetchImpl, limits: { perMinute: 2, perDay: 100 } });
    const summary = () => svc.summarizeProject({ name: 'P', stats: { total: 1, completed: 0, inProgress: 0, overdue: 0 } }, { userId: 'u1' });
    await summary();
    await summary();
    await expect(summary()).rejects.toMatchObject({ code: 'AI_RATE_LIMITED', status: 429 });
    await expect(svc.summarizeProject({ name: 'P', stats: { total: 1, completed: 0, inProgress: 0, overdue: 0 } }, { userId: 'u2' })).resolves.toBe('ok');
  });

  it('enforces the model’s concurrency limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const fetchImpl = (async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl }); // concurrencyLimit: 1
    const calls = Array.from({ length: 4 }, (_, i) =>
      svc.summarizeProject({ name: 'P', stats: { total: 1, completed: 0, inProgress: 0, overdue: 0 } }, { userId: `u${i}` }),
    );
    await Promise.all(calls);
    expect(peak).toBe(1);
  });

  it('falls back to line parsing / defaults for messy output', () => {
    expect(parseStringArray('- one\n- two\n3. three')).toEqual(['one', 'two', 'three']);
    expect(parseJsonObject('here: {"priority":"LOW"} ok')).toEqual({ priority: 'LOW' });
    expect(parseJsonObject('no json here')).toEqual({});
  });
});

describe('AiFeatureService: which model answers', () => {
  function capturing(cfg: AiConfig) {
    const used: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      used.push(JSON.parse(String(init!.body)).model);
      return new Response(JSON.stringify({ choices: [{ message: { content: '["a","b","c"]' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    return { svc: createAiFeatureService({ repo: createMemoryAiConfigRepository(cfg), fetchImpl }), used };
  }
  const two: AiConfig = {
    ...config,
    models: [
      { ...config.models[0]!, id: 'big', modelKey: 'gpt-4o' },
      { ...config.models[0]!, id: 'mini', modelKey: 'gpt-4o-mini' },
    ],
  };

  it('uses the recommended model when no default is chosen (not just the first one listed)', async () => {
    const { svc, used } = capturing({ ...two, defaults: {} });
    await svc.breakdownTask({ title: 'X' });
    expect(used).toEqual(['gpt-4o-mini']);
  });

  it('uses the chosen default while it is usable', async () => {
    const { svc, used } = capturing({ ...two, defaults: { chat: 'big' } });
    await svc.breakdownTask({ title: 'X' });
    expect(used).toEqual(['gpt-4o']);
  });
});

describe('AiFeatureService: describing a task in plain English', () => {
  const projects = [
    { id: 'p1', code: 'RIG1', number: 'NWT-2026-014', name: 'Rig Inspection Portal', status: 'ACTIVE' as const },
    { id: 'p2', code: 'WEB', number: null, name: 'Company Website', status: 'ACTIVE' as const },
    { id: 'p3', code: 'OLD', number: '1999', name: 'Old Archive Project', status: 'ARCHIVED' as const },
    // companies: all its companies archived — it counts as archived, whatever its status.
    { id: 'p4', code: 'SHUT', number: '2001', name: 'Shut Company Project', status: 'ACTIVE' as const, archived: true },
  ];
  function describing(answer: Record<string, unknown>, opts: { withProjects?: boolean } = {}) {
    const prompts: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body));
      prompts.push(body.messages.map((m: { content: string }) => m.content).join('\n'));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({
      repo: createMemoryAiConfigRepository(config),
      fetchImpl,
      ...(opts.withProjects === false ? {} : { listProjectsFor: async () => projects }),
    });
    return { svc, prompts };
  }
  const me = { userId: 'u1', roles: ['EMPLOYEE'] };

  it('suggests a description and a repeat as well as the title, date and priority', async () => {
    const { svc } = describing({
      title: 'Send the weekly site report',
      description: 'Include the inspection photos and the open defects list.',
      dueDate: '2026-09-21',
      priority: 'HIGH',
      repeat: { freq: 'WEEKLY', interval: 1, weekdays: [1] },
      project: null,
    });
    expect(await svc.parseTask({ text: 'send the site report every monday with photos and open defects, important', today: '2026-09-14' }, me)).toEqual({
      title: 'Send the weekly site report',
      description: 'Include the inspection photos and the open defects list.',
      dueDate: '2026-09-21',
      priority: 'HIGH',
      recurrence: { freq: 'WEEKLY', interval: 1, weekdays: [1] },
      project: null,
    });
  });

  it('keeps only a repeat the app can use', async () => {
    const parse = async (repeat: unknown) => (await describing({ title: 'X', repeat }).svc.parseTask({ text: 'x', today: '2026-09-14' }, me)).recurrence;
    expect(await parse({ freq: 'HOURLY', interval: 1 })).toBeNull();
    expect(await parse({ freq: 'MONTHLY', interval: 0 })).toBeNull();
    expect(await parse('every week')).toBeNull();
    expect(await parse({ freq: 'MONTHLY', interval: 1, dayOfMonth: 31, until: '2026-12-31', paused: true, junk: 'x' })).toEqual({ freq: 'MONTHLY', interval: 1, dayOfMonth: 31, until: '2026-12-31' });
    expect(await parse({ freq: 'WEEKLY', interval: 2, weekdays: [5, 1, 1, 9], count: 6, until: 'soon' })).toEqual({ freq: 'WEEKLY', interval: 2, weekdays: [1, 5], count: 6 });
    expect(await parse({ freq: 'DAILY', interval: 500 })).toEqual({ freq: 'DAILY', interval: 99 });
  });

  // Review fix #29 (13 Nov 2026): an impossible date from the model is dropped, never a 500.
  it('drops an impossible date instead of failing: a repeat’s end, and the due date', async () => {
    const parse = async (answer: Record<string, unknown>) => describing({ title: 'X', ...answer }).svc.parseTask({ text: 'x', today: '2026-11-13' }, me);
    for (const until of ['2026-13-01', '2026-99-01', '2026-00-10', '2026-02-32']) {
      expect((await parse({ repeat: { freq: 'DAILY', interval: 1, until } })).recurrence).toEqual({ freq: 'DAILY', interval: 1 });
    }
    for (const dueDate of ['2026-13-01', '2026-02-30', '2026-00-10', '2026-04-31']) {
      expect((await parse({ dueDate })).dueDate).toBeNull();
    }
    expect((await parse({ dueDate: '2026-12-31' })).dueDate).toBe('2026-12-31');
    expect((await parse({ dueDate: '2028-02-29' })).dueDate).toBe('2028-02-29');
  });

  it('leaves the description out when it only repeats the title', async () => {
    const { svc } = describing({ title: 'Call the client', description: 'Call the client.' });
    expect((await svc.parseTask({ text: 'call the client', today: '2026-09-14' }, me)).description).toBeNull();
  });

  it('shows the AI the person’s own projects (code, number and name), not archived ones', async () => {
    const { svc, prompts } = describing({ title: 'X' });
    await svc.parseTask({ text: 'x', today: '2026-09-14' }, me);
    expect(prompts[0]).toContain('RIG1');
    expect(prompts[0]).toContain('NWT-2026-014');
    expect(prompts[0]).toContain('Company Website');
    expect(prompts[0]).not.toContain('Old Archive Project');
    expect(prompts[0]).not.toContain('Shut Company Project');
  });

  it('asks for the person’s projects in the picked company (companies)', async () => {
    const asked: unknown[] = [];
    const svc = createAiFeatureService({
      repo: createMemoryAiConfigRepository(config),
      fetchImpl: (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: 'X' }) } }] }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
      listProjectsFor: async (user, pick) => {
        asked.push([user.id, pick]);
        return projects;
      },
    });
    await svc.parseTask({ text: 'x', today: '2026-09-14' }, { ...me, pick: 'company-b' });
    await svc.parseTask({ text: 'x', today: '2026-09-14' }, me);
    expect(asked).toEqual([[me.userId, 'company-b'], [me.userId, null]]);
  });

  it('suggests the project the AI names, by code, number or name', async () => {
    for (const named of ['RIG1', 'nwt-2026-014', 'Rig Inspection Portal']) {
      const { svc } = describing({ title: 'Check the forms', project: named });
      expect((await svc.parseTask({ text: 'check the forms', today: '2026-09-14' }, me)).project, named).toEqual({ id: 'p1', code: 'RIG1', number: 'NWT-2026-014', name: 'Rig Inspection Portal' });
    }
  });

  it('suggests the project whose code or number is written in the note, even when the AI misses it', async () => {
    const byNumber = describing({ title: 'Check the forms', project: null });
    expect((await byNumber.svc.parseTask({ text: 'check the forms for NWT-2026-014 by friday', today: '2026-09-14' }, me)).project?.id).toBe('p1');
    const byCode = describing({ title: 'Fix the header', project: 'RIG1' });
    expect((await byCode.svc.parseTask({ text: 'WEB: fix the header', today: '2026-09-14' }, me)).project?.id).toBe('p2');
    // A code is matched as written (in capitals): the word "web" in a note is not the WEB project.
    const word = describing({ title: 'Update the web form', project: null });
    expect((await word.svc.parseTask({ text: 'update the web form', today: '2026-09-14' }, me)).project).toBeNull();
  });

  it('never suggests a project the person can’t add tasks to', async () => {
    for (const named of ['SECRET', 'OLD', '1999']) {
      const { svc } = describing({ title: 'X', project: named });
      expect((await svc.parseTask({ text: 'about project 1999', today: '2026-09-14' }, me)).project, named).toBeNull();
    }
  });

  it('works without a project list', async () => {
    const { svc, prompts } = describing({ title: 'X', project: 'RIG1' }, { withProjects: false });
    expect((await svc.parseTask({ text: 'x', today: '2026-09-14' }, me)).project).toBeNull();
    expect(prompts[0]).not.toContain('Projects');
  });
});

describe('AiFeatureService: drafting final minutes', () => {
  it('asks the model for the sections from the meeting’s facts only, and returns its JSON', async () => {
    const sent: Array<{ system: string; user: string; max: number }> = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body));
      sent.push({ system: body.messages[0].content, user: body.messages[1].content, max: body.max_completion_tokens ?? body.max_tokens });
      const answer = { summary: 'Progress was reviewed.', discussion: [{ topic: 'Go-live plan', text: 'Moved to November.' }], decisions: ['Go-live on 1 November.'], risks: [], nextSteps: [] };
      return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify(answer) + '\n```' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl });
    const draft = await svc.draftMinutes('Meeting: Weekly review\nNotes:\n[Decision] Go-live moves to 1 November.', { userId: 'u1' });
    expect(draft).toEqual({ summary: 'Progress was reviewed.', discussion: [{ topic: 'Go-live plan', text: 'Moved to November.' }], decisions: ['Go-live on 1 November.'], risks: [], nextSteps: [] });
    expect(sent[0]!.user).toContain('Go-live moves to 1 November.');
    expect(sent[0]!.system).toMatch(/only the facts/i);
    expect(sent[0]!.system).toContain('"nextSteps"');
    expect(sent[0]!.max).toBeGreaterThanOrEqual(2000);
  });

  it('a stop signal ends the drafting call (MICO AI’s Stop and time limit reach it)', async () => {
    let seen: AbortSignal | null | undefined;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seen = init?.signal;
      return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl });
    const stop = new AbortController();
    const out = svc.draftMinutes('Meeting: X', { userId: 'u1' }, { signal: stop.signal });
    setTimeout(() => stop.abort(), 5);
    await expect(out).rejects.toBeTruthy();
    expect(seen?.aborted).toBe(true);
  });

  it('says so when the model’s answer can’t be read as minutes', async () => {
    const svc = serviceWith('Sorry, I cannot help with that.');
    await expect(svc.draftMinutes('Meeting: X', { userId: 'u1' })).rejects.toThrow(/couldn’t be read/i);
  });
});

describe('AiFeatureService on MICO360 AI (its API guide)', () => {
  // The answers fit the features' schemas, as MICO360 AI's do under json_schema (else the safety net asks again).
  const MINUTES_FIT = '"summary":"s","discussion":[],"decisions":[],"risks":[],"nextSteps":[]';
  const micoConfig: AiConfig = {
    providers: [{ id: 'pr1', name: 'MICO360 AI', kind: 'custom', preset: 'mico360', apiBaseUrl: 'https://ai.mico360.com:5310/v1', apiKey: 'mico_x', enabled: true, createdAt: '', updatedAt: '' }],
    models: [{ id: 'm1', providerId: 'pr1', modelKey: 'llama3.1:latest', displayName: 'Llama 3.1', capabilities: ['chat'], parameters: {}, concurrencyLimit: 4, enabled: true, available: true, createdAt: '', updatedAt: '' }],
    defaults: { chat: 'm1' },
  };
  const recorder = (content: string) => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init!.body)));
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    return { bodies, svc: createAiFeatureService({ repo: createMemoryAiConfigRepository(micoConfig), fetchImpl }) };
  };

  it('the features that read JSON ask for a JSON answer; the summary (plain text) does not', async () => {
    const { bodies, svc } = recorder(`{"steps":["A","B","C"],"title":"T","description":null,"dueDate":null,"priority":"HIGH","repeat":null,"project":null,"reason":"r",${MINUTES_FIT}}`);
    await svc.breakdownTask({ title: 'X' });
    await svc.parseTask({ text: 'call the bank', today: '2026-10-20' });
    await svc.suggestPriority({ title: 'X' });
    await svc.draftMinutes('Meeting: X', { userId: 'u1' });
    // (b) bundles, b1: the features with a schema of their own are held to it; the checklist to any JSON object.
    expect(bodies.map((b) => (b.response_format as { type: string }).type)).toEqual(['json_object', 'json_schema', 'json_schema', 'json_schema']);
    const plain = recorder('All good.');
    await plain.svc.summarizeProject({ name: 'P', stats: { total: 1, completed: 0, inProgress: 0, overdue: 0 } });
    expect(plain.bodies[0]).not.toHaveProperty('response_format');
  });

  it('a checklist is asked for as {"steps": [...]} (a JSON answer is an object) and read from it', async () => {
    const { bodies, svc } = recorder('{"steps":["Gather figures","Draft the report","Send it"]}');
    expect(await svc.breakdownTask({ title: 'Monthly report' })).toEqual(['Gather figures', 'Draft the report', 'Send it']);
    expect((bodies[0]!.messages as Array<{ content: string }>)[0]!.content).toContain('{"steps"');
  });

  it('waits up to 2 minutes for an answer (a model may be loading), and 3 for the minutes draft (a long answer)', async () => {
    const waits: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      waits.push(ms);
      return real(ms);
    });
    try {
      const { svc } = recorder(`{"steps":["A"],${MINUTES_FIT}}`);
      await svc.breakdownTask({ title: 'X' });
      await svc.draftMinutes('Meeting: X', { userId: 'u1' });
      expect(waits).toEqual([120_000, 180_000]);
    } finally {
      spy.mockRestore();
    }
  });

  // Its guide (§5, §7): the OpenAI surface waits 300 s and a vision job may run 300 s on a node; a caller
  // that gives up sooner leaves a running job behind and its retry runs it again. Background work waits
  // just past the platform's own 300 s, so the platform's 504 comes first; the meaning-search sweep 120 s.
  describe('background work waits as long as the platform does', () => {
    const withModels = (preset: 'mico360' | 'custom'): AiConfig => ({
      providers: [{ ...micoConfig.providers[0]!, preset, apiBaseUrl: preset === 'mico360' ? 'https://ai.mico360.com:5310/v1' : 'https://ai.example.com/v1' }],
      models: [
        micoConfig.models[0]!,
        { ...micoConfig.models[0]!, id: 'ocr', modelKey: 'glm-ocr:latest', capabilities: ['vision', 'ocr', 'document'] },
        { ...micoConfig.models[0]!, id: 'emb', modelKey: 'nomic-embed-text:latest', capabilities: ['embedding'] },
      ],
      defaults: { chat: 'm1' },
    });
    const run = async (preset: 'mico360' | 'custom', work: (svc: ReturnType<typeof createAiFeatureService>) => Promise<unknown>) => {
      const waits: number[] = [];
      const real = AbortSignal.timeout.bind(AbortSignal);
      const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
        waits.push(ms);
        return real(ms);
      });
      const fetchImpl = (async (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init!.body));
        const answer = String(url).endsWith('/embeddings')
          ? { model: body.model, data: (body.input as string[]).map((_, index) => ({ index, embedding: [1, 0] })) }
          : { choices: [{ message: { content: `{${MINUTES_FIT}}` } }] };
        return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as unknown as typeof fetch;
      try {
        await work(createAiFeatureService({ repo: createMemoryAiConfigRepository(withModels(preset)), fetchImpl }));
      } finally {
        spy.mockRestore();
      }
      return waits;
    };
    const picture = [{ data: Buffer.from('jpeg'), mimeType: 'image/jpeg' }];

    it('MICO360 AI: reading pictures and the Final MOM in the background wait 310 s; the search sweep 120 s', async () => {
      expect(await run('mico360', (svc) => svc.readPictures(picture))).toEqual([310_000]);
      expect(await run('mico360', (svc) => svc.draftMinutes('Meeting: X', { userId: 'u1' }, { background: true }))).toEqual([310_000]);
      expect(await run('mico360', (svc) => svc.embed(['a', 'b'], { background: true }))).toEqual([120_000]);
    });

    it('MICO360 AI: what is not a background job keeps its own wait (the minutes MICO AI drafts 180 s, a question 30 s)', async () => {
      expect(await run('mico360', (svc) => svc.draftMinutes('Meeting: X', { userId: 'u1' }))).toEqual([180_000]);
      expect(await run('mico360', (svc) => svc.embed(['a question']))).toEqual([30_000]);
    });

    it('other providers are unchanged', async () => {
      expect(await run('custom', (svc) => svc.readPictures(picture))).toEqual([120_000]);
      expect(await run('custom', (svc) => svc.draftMinutes('Meeting: X', { userId: 'u1' }, { background: true }))).toEqual([180_000]);
      expect(await run('custom', (svc) => svc.embed(['a'], { background: true }))).toEqual([30_000]);
    });
  });
});

describe('AiFeatureService: filling the meeting form from a sentence', () => {
  const projects = [
    { id: 'p4', code: 'PUMP', number: 'NWT-2026-020', name: 'Pump Station Upgrade', status: 'ACTIVE' as const },
    { id: 'p2', code: 'WEB', number: null, name: 'Company Website', status: 'ACTIVE' as const },
  ];
  const people = [
    { id: 'u2', firstName: 'Sara', lastName: 'Al Balushi', username: 'sara' },
    { id: 'u3', firstName: 'Ali', lastName: 'Hassan', username: 'ali.h' },
    { id: 'u4', firstName: 'Omar', lastName: 'Al Rawahi', username: 'omar.r' },
    { id: 'u5', firstName: 'Omar', lastName: 'Said', username: 'osaid' },
  ];
  function meetingAi(answer: Record<string, unknown>) {
    const prompts: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body));
      prompts.push(body.messages.map((m: { content: string }) => m.content).join('\n'));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl, listProjectsFor: async () => projects, listPeople: async () => people });
    return { svc, prompts };
  }
  const me = { userId: 'u1', roles: ['EMPLOYEE'] };
  const nobody = { found: [], choices: [], notFound: [] };

  it('reads title, day, time, length, repeat, project, place and link', async () => {
    const text = 'Weekly site review every Monday 10am for 90 minutes at the Rig 1 site office for PUMP, https://meet.example/x';
    const { svc } = meetingAi({
      title: 'Weekly site review', description: null, date: '2026-10-26', startTime: '10:00', minutes: 90,
      repeat: { freq: 'WEEKLY', interval: 1, weekdays: [1] }, project: 'PUMP', location: 'Rig 1 site office',
      onlineLink: 'https://meet.example/x', people: [], guests: [], agenda: [],
    });
    expect(await svc.parseMeeting({ text, today: '2026-10-21' }, me)).toEqual({
      title: 'Weekly site review',
      description: null,
      date: '2026-10-26',
      startTime: '10:00',
      minutes: 90,
      recurrence: { freq: 'WEEKLY', interval: 1, weekdays: [1] },
      project: { id: 'p4', code: 'PUMP', number: 'NWT-2026-020', name: 'Pump Station Upgrade' },
      location: 'Rig 1 site office',
      onlineLink: 'https://meet.example/x',
      people: nobody,
      guests: [],
      agenda: [],
    });
  });

  it('keeps only times, lengths and dates the form can use', async () => {
    const read = async (a: Record<string, unknown>) => meetingAi({ title: 'Sync', ...a }).svc.parseMeeting({ text: 'sync', today: '2026-10-21' }, me);
    const bad = await read({ startTime: '25:00', minutes: 2, date: '2026-02-30' });
    expect([bad.startTime, bad.minutes, bad.date]).toEqual([null, null, null]);
    expect((await read({ minutes: 5000 })).minutes).toBeNull();
    expect((await read({ startTime: '09:30', minutes: 45 })).startTime).toBe('09:30');
    // Review fix #29: impossible dates are dropped, never thrown (a 500 on "Describe").
    expect((await read({ date: '2026-13-01' })).date).toBeNull();
    expect((await read({ repeat: { freq: 'WEEKLY', interval: 1, until: '2026-99-01' } })).recurrence).toEqual({ freq: 'WEEKLY', interval: 1 });
  });

  it('matches names to people, by the ids the model gives, checked against active users', async () => {
    const { svc, prompts } = meetingAi({ title: 'Budget', people: [{ said: 'Sara', ids: ['u2'] }, { said: 'Ali', ids: ['u3'] }] });
    const out = await svc.parseMeeting({ text: 'budget with Sara and Ali tomorrow', today: '2026-10-21' }, me);
    expect(out.people).toEqual({ found: [{ id: 'u2', name: 'Sara Al Balushi', username: 'sara' }, { id: 'u3', name: 'Ali Hassan', username: 'ali.h' }], choices: [], notFound: [] });
    // People are listed for the model as id | name | username, nothing else.
    expect(prompts[0]).toContain('u2 | Sara Al Balushi | sara');
    expect(prompts[0]).toContain('PUMP');
  });

  it('offers a choice when a name fits two people', async () => {
    for (const ids of [['u4', 'u5'], ['u4']]) {
      const { svc } = meetingAi({ title: 'Pump test', people: [{ said: 'Omar', ids }] });
      const out = await svc.parseMeeting({ text: 'pump test with Omar', today: '2026-10-21' }, me);
      expect(out.people, ids.join()).toEqual({ found: [], choices: [{ said: 'Omar', options: [{ id: 'u4', name: 'Omar Al Rawahi', username: 'omar.r' }, { id: 'u5', name: 'Omar Said', username: 'osaid' }] }], notFound: [] });
    }
  });

  it('a misspelled or Arabic name the model pins on one person is still a choice when others share that first name', async () => {
    for (const said of ['Omer', 'عمر']) {
      const { svc } = meetingAi({ title: 'Pump test', people: [{ said, ids: ['u4'] }] });
      const out = await svc.parseMeeting({ text: `pump test with ${said}`, today: '2026-10-21' }, me);
      expect(out.people, said).toEqual({
        found: [],
        choices: [{ said, options: [{ id: 'u4', name: 'Omar Al Rawahi', username: 'omar.r' }, { id: 'u5', name: 'Omar Said', username: 'osaid' }] }],
        notFound: [],
      });
    }
    // A name nobody else shares stays found.
    const { svc } = meetingAi({ title: 'Budget', people: [{ said: 'Saara', ids: ['u2'] }] });
    expect((await svc.parseMeeting({ text: 'budget with Saara', today: '2026-10-21' }, me)).people.found).toEqual([{ id: 'u2', name: 'Sara Al Balushi', username: 'sara' }]);
  });

  it('checks shared names against everyone, not only the people listed for the model', async () => {
    const many = Array.from({ length: 320 }, (_, i) => ({ id: `x${i}`, firstName: 'Aaron', lastName: `Person ${String(i).padStart(3, '0')}`, username: `aaron${i}` }));
    const zaid = [{ id: 'z1', firstName: 'Zaid', lastName: 'Al Hinai', username: 'zaid.h' }, { id: 'z2', firstName: 'Zaid', lastName: 'Khan', username: 'zkhan' }];
    const prompts: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      prompts.push(JSON.parse(String(init!.body)).messages.map((m: { content: string }) => m.content).join('\n'));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: 'Sync', people: [{ said: 'Zaid', ids: ['z1'] }] }) } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl, listPeople: async () => [...many, ...zaid] });
    const out = await svc.parseMeeting({ text: 'sync with Zaid', today: '2026-10-21' }, me);
    expect(prompts[0]).not.toContain('Zaid Al Hinai'); // past the first 300 listed
    expect(out.people.choices.map((c) => c.options.map((o) => o.id))).toEqual([['z1', 'z2']]);
  });

  it('suggests no title when the model gives none (never the sentence itself)', async () => {
    const { svc } = meetingAi({ title: '', startTime: '11:00' });
    expect((await svc.parseMeeting({ text: 'move it to Tuesday 11am', today: '2026-10-21' }, me)).title).toBeNull();
  });

  it('lists a name nobody has as not found, and never an id outside the list', async () => {
    const { svc } = meetingAi({ title: 'Review', people: [{ said: 'Zainab', ids: [] }, { said: 'Khalid', ids: ['u99'] }, { said: 'Sara', ids: ['u2', 'u99'] }] });
    const out = await svc.parseMeeting({ text: 'review with Zainab, Khalid and Sara', today: '2026-10-21' }, me);
    expect(out.people).toEqual({ found: [{ id: 'u2', name: 'Sara Al Balushi', username: 'sara' }], choices: [], notFound: ['Zainab', 'Khalid'] });
  });

  it('turns emails into guests named from before the @', async () => {
    const { svc } = meetingAi({
      title: 'Handover',
      guests: [{ email: 'sami.k@contractor.om', name: 'Sami Al Kindi' }, { email: 'HUDA@northwind.example', name: '' }, { email: 'made.up@nowhere.com', name: 'Ghost' }],
    });
    const out = await svc.parseMeeting({ text: 'handover with sami.k@contractor.om and huda@northwind.example', today: '2026-10-21' }, me);
    expect(out.guests).toEqual([{ email: 'sami.k@contractor.om', name: 'Sami Al Kindi' }, { email: 'huda@northwind.example', name: 'huda' }]);
  });

  it('keeps an online link only if the sentence has it', async () => {
    const answer = { title: 'Call', onlineLink: 'https://meet.example/x' };
    expect((await meetingAi(answer).svc.parseMeeting({ text: 'call at 3pm', today: '2026-10-21' }, me)).onlineLink).toBeNull();
    expect((await meetingAi(answer).svc.parseMeeting({ text: 'call at 3pm on https://meet.example/x', today: '2026-10-21' }, me)).onlineLink).toBe('https://meet.example/x');
    expect((await meetingAi({ title: 'Call', onlineLink: 'javascript:alert(1)' }).svc.parseMeeting({ text: 'call javascript:alert(1)', today: '2026-10-21' }, me)).onlineLink).toBeNull();
  });

  it('keeps a short agenda of plain points', async () => {
    const { svc } = meetingAi({ title: 'Kick-off', agenda: ['Scope', '  ', 42, 'Timeline', 'x'.repeat(400)] });
    const out = await svc.parseMeeting({ text: 'kick-off: scope and timeline', today: '2026-10-21' }, me);
    expect(out.agenda).toEqual(['Scope', 'Timeline', 'x'.repeat(300)]);
  });
});

describe('AiFeatureService: the people a sentence may invite (companies)', () => {
  it('asks for the people the requester knows: listPeople gets who is asking', async () => {
    const asked: unknown[] = [];
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: 'Sync', people: [{ said: 'Sara', ids: ['u2'] }] }) } }] }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    const svc = createAiFeatureService({
      repo: createMemoryAiConfigRepository(config),
      fetchImpl,
      listPeople: async (requester) => {
        asked.push(requester);
        return [{ id: 'u1', firstName: 'Ana', lastName: 'A', username: 'ana' }];
      },
    });
    const me = { userId: 'u1', roles: ['EMPLOYEE'] };
    const out = await svc.parseMeeting({ text: 'Sync with Sara', today: '2026-10-21' }, me);
    expect(asked).toEqual([me]);
    expect(out.people.found).toEqual([]); // u2 isn't someone Ana knows: never matched
  });
});

describe('AiFeatureService: drafting a meeting’s agenda and description', () => {
  function answering(answer: unknown) {
    const prompts: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body));
      prompts.push(body.messages.map((m: { content: string }) => m.content).join('\n'));
      const content = typeof answer === 'string' ? answer : JSON.stringify(answer);
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    return { svc: createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl }), prompts };
  }
  const me = { userId: 'u1', roles: ['EMPLOYEE'] };
  const people = [{ id: 'u1', name: 'Khalid Al Amri' }, { id: 'u2', name: 'Sara Al Balushi' }, { id: 'u3', name: 'Ali Hassan' }];
  const base = { title: 'Pump station review', minutes: 60, people, tasks: [], leftovers: [] };

  it('fits the minutes to the meeting and keeps only invited leads', async () => {
    const { svc } = answering({
      items: [
        { title: 'Pump test results', ownerId: 'u2', minutes: 40 },
        { title: 'Budget', ownerId: 'u9', minutes: 40 },
        { title: '  ', ownerId: 'u3', minutes: 10 },
        { title: 'Next steps', ownerId: 'u3', minutes: 40 },
      ],
    });
    const items = await svc.draftAgenda(base, me);
    expect(items).toEqual([
      { title: 'Pump test results', ownerId: 'u2', minutes: 20 },
      { title: 'Budget', ownerId: null, minutes: 20 },
      { title: 'Next steps', ownerId: 'u3', minutes: 20 },
    ]);
    // Short enough already: kept as given; a missing length gets a fair share.
    const fits = await answering({ items: [{ title: 'Intro', ownerId: 'u1', minutes: 10 }, { title: 'Open floor', ownerId: null }] }).svc.draftAgenda(base, me);
    expect(fits.map((i) => i.minutes)).toEqual([10, 30]);
    // At most 12 items, each at least a minute, never more than the meeting.
    const many = await answering({ items: Array.from({ length: 20 }, (_, i) => ({ title: `Point ${i + 1}`, minutes: 30 })) }).svc.draftAgenda({ ...base, minutes: 10 }, me);
    expect(many.length).toBeLessThanOrEqual(10);
    expect(many.every((i) => i.minutes >= 1)).toBe(true);
    expect(many.reduce((s, i) => s + i.minutes, 0)).toBeLessThanOrEqual(10);
  });

  it('draws on open tasks and the previous meeting’s leftovers', async () => {
    const { svc, prompts } = answering({ items: [{ title: 'Valve fix', ownerId: 'u2', minutes: 15 }] });
    await svc.draftAgenda(
      {
        ...base,
        description: 'Monthly check of the pump station',
        text: 'review with Sara about the valve',
        tasks: [{ key: 'PUMP-1', title: 'Fix the valve', reason: 'blocked' }],
        leftovers: [{ title: 'Order spare seals', kind: 'action' }],
      },
      me,
    );
    for (const s of ['Pump station review', 'Monthly check of the pump station', 'review with Sara about the valve', 'PUMP-1', 'Fix the valve', 'blocked', 'Order spare seals', 'u2 | Sara Al Balushi', '60 minutes']) {
      expect(prompts[0], s).toContain(s);
    }
  });

  it('says so when the model gives no agenda', async () => {
    await expect(answering({ items: [] }).svc.draftAgenda(base, me)).rejects.toBeInstanceOf(ValidationError);
    await expect(answering('no idea').svc.draftAgenda(base, me)).rejects.toThrow(/agenda/i);
  });

  it('writes a description and refuses an empty answer', async () => {
    const { svc, prompts } = answering({ description: '  Monthly review of the pump station: test results, budget and next steps.  ' });
    expect(await svc.writeMeetingDescription({ title: 'Pump station review', agenda: ['Pump test results', 'Budget'], text: 'monthly pump review' }, me)).toBe(
      'Monthly review of the pump station: test results, budget and next steps.',
    );
    expect(prompts[0]).toContain('Pump test results');
    expect(prompts[0]).toMatch(/language/i);
    await expect(answering({ description: '' }).svc.writeMeetingDescription({ title: 'X' }, me)).rejects.toBeInstanceOf(ValidationError);
    expect((await answering({ description: 'y'.repeat(3000) }).svc.writeMeetingDescription({ title: 'X' }, me)).length).toBe(2000);
  });
});

describe('AiFeatureService: MICO AI’s model calls', () => {
  const ok = (content: string, bodies: Array<Record<string, unknown>> = []) =>
    (async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init!.body)));
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }) as unknown as typeof fetch;

  it('says whether a chat model is set up (MICO AI tells people before they type)', async () => {
    expect(await createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl: ok('x') }).chatReady()).toBe(true);
    expect(await createAiFeatureService({ repo: createMemoryAiConfigRepository(emptyConfig()), fetchImpl: ok('x') }).chatReady()).toBe(false);
  });

  it('asks the default chat model, as JSON when asked', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl: ok('{"action":"answer"}', bodies) });
    expect(await svc.chat({ system: 'S', prompt: 'P', maxTokens: 900, json: true })).toBe('{"action":"answer"}');
    expect(bodies[0]!.model).toBe('gpt-4o');
    expect(bodies[0]!.messages).toEqual([{ role: 'system', content: 'S' }, { role: 'user', content: 'P' }]);
  });

  it('MICO AI: a question counts once against the minute; every call counts against the person’s shared daily limit', async () => {
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl: ok('ok'), limits: { perMinute: 2, perDay: 4 } });
    await svc.startMicoAiQuestion('u1');
    for (let i = 0; i < 3; i++) await svc.chat({ system: 'S', prompt: 'P' }, { userId: 'u1' }); // 3 calls, one question in the minute
    await svc.summarizeProject({ name: 'P', stats: { total: 1, completed: 0, inProgress: 0, overdue: 0 } }, { userId: 'u1' }); // the other features: minute and day
    await expect(svc.startMicoAiQuestion('u1')).rejects.toThrow(/too quickly/);
    await expect(svc.chat({ system: 'S', prompt: 'P' }, { userId: 'u1' })).rejects.toThrow(/today’s AI request limit/);
  });

  // 1.22 (§10): "Draft with AI" runs in the background, so a limit is said up front — counting nothing
  // (the try in the background counts, as before).
  it('checkLimits says the person’s limit at once and counts nothing', async () => {
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl: ok('{"summary":"x"}'), limits: { perMinute: 1, perDay: 1 } });
    for (let i = 0; i < 3; i++) await expect(svc.checkLimits('u1')).resolves.toBeUndefined();
    await svc.draftMinutes('Meeting: x', { userId: 'u1' });
    await expect(svc.checkLimits('u1')).rejects.toThrow(/too quickly|today’s AI request limit/);
    await expect(svc.checkLimits('u2')).resolves.toBeUndefined();
  });

  it('shares the model’s concurrency slots with the other AI features', async () => {
    let inFlight = 0;
    let peak = 0;
    const fetchImpl = (async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl }); // concurrencyLimit: 1
    await Promise.all([svc.chat({ system: 'S', prompt: 'P' }), svc.summarizeProject({ name: 'P', stats: { total: 1, completed: 0, inProgress: 0, overdue: 0 } }), svc.chat({ system: 'S', prompt: 'Q' })]);
    expect(peak).toBe(1);
  });

  it('passes the caller’s stop to the provider call', async () => {
    const fetchImpl = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl });
    const stop = new AbortController();
    const call = svc.chat({ system: 'S', prompt: 'P', signal: stop.signal });
    setTimeout(() => stop.abort(), 5);
    await expect(call).rejects.toBeInstanceOf(AiCallStoppedError);
  });

  it('a missing chat model reads as “not set up”', async () => {
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(emptyConfig()), fetchImpl: ok('x') });
    await expect(svc.chat({ system: 'S', prompt: 'P' })).rejects.toThrow(/not configured/i);
  });
});

describe('AiFeatureService: 1.23 search — OCR, embeddings and AI search questions', () => {
  const withModels = (models: AiConfig['models'], defaults: AiConfig['defaults'] = {}): AiConfig => ({ ...config, models: [...config.models, ...models], defaults: { ...config.defaults, ...defaults } });
  const ocrModel = { id: 'm2', providerId: 'pr1', modelKey: 'gpt-4o-mini', displayName: 'GPT-4o mini', capabilities: ['chat', 'ocr', 'vision'] as AiConfig['models'][number]['capabilities'], parameters: {}, concurrencyLimit: 2, enabled: true, available: true, createdAt: '', updatedAt: '' };
  const embedModel = { id: 'm3', providerId: 'pr1', modelKey: 'text-embedding-3-small', displayName: 'Embeddings', capabilities: ['embedding'] as AiConfig['models'][number]['capabilities'], parameters: {}, concurrencyLimit: 2, enabled: true, available: true, createdAt: '', updatedAt: '' };

  it('OCR is ready only with a usable OCR model; it reads pictures with that model', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_u: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init!.body)));
      return new Response(JSON.stringify({ choices: [{ message: { content: 'HOT WORK PERMIT No. 42' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl }).ocrReady()).toBe(false);
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(withModels([ocrModel], { ocr: 'm2' })), fetchImpl });
    expect(await svc.ocrReady()).toBe(true);
    expect(await svc.readPictures([{ data: Buffer.from([1, 2]), mimeType: 'image/png' }])).toBe('HOT WORK PERMIT No. 42');
    expect(bodies[0]!.model).toBe('gpt-4o-mini');
    expect(JSON.stringify(bodies[0]!.messages)).toContain('data:image/png;base64,');
  });

  it('embeddings: none without an embedding model; with one, vectors and its id', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2] }] }), { status: 200 })) as unknown as typeof fetch;
    expect(await createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl }).embeddingModel()).toBeNull();
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(withModels([embedModel], { embedding: 'm3' })), fetchImpl });
    expect(await svc.embeddingModel()).toEqual({ id: 'm3', modelKey: 'text-embedding-3-small' });
    expect(await svc.embed(['pump'])).toEqual({ model: 'm3', vectors: [[0.1, 0.2]] });
  });

  it('an AI search question counts once against the person’s limits, its calls then none', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), { status: 200 })) as unknown as typeof fetch;
    const svc = createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl, limits: { perMinute: 1, perDay: 100 } });
    await svc.startSearchQuestion('u1');
    await svc.chat({ system: 's', prompt: 'p', json: true });
    await svc.chat({ system: 's', prompt: 'p', json: true });
    await expect(svc.startSearchQuestion('u1')).rejects.toThrow(/too quickly/);
  });
});

// Review I1: on MICO360 AI a long people list may not all fit in the prompt; a person left out can't be
// named by id, so a name said exactly as one unlisted person's is found by the name.
describe('matchPeople: someone left out of the prompt', () => {
  const everyone = [
    { id: 'u1', firstName: 'Sara', lastName: 'Al Balushi', username: 'sara', name: 'Sara Al Balushi' },
    { id: 'u9', firstName: 'Zuhair', lastName: 'Al Zadjali', username: 'zuhair.z', name: 'Zuhair Al Zadjali' },
  ];
  it('a unique exact name of someone not listed is found', () => {
    expect(matchPeople([{ said: 'Zuhair Al Zadjali', ids: [] }], everyone, new Set(['u9'])).found.map((f) => f.id)).toEqual(['u9']);
  });
  it('someone who was listed, and the model said fits nobody: not found, as before', () => {
    expect(matchPeople([{ said: 'Zuhair Al Zadjali', ids: [] }], everyone).notFound).toEqual(['Zuhair Al Zadjali']);
    expect(matchPeople([{ said: 'Zuhair Al Zadjali', ids: [] }], everyone, new Set()).notFound).toEqual(['Zuhair Al Zadjali']);
  });
});

describe('Room AI (16 Dec 2026)', () => {
  function capture(content: string) {
    const bodies: Array<{ messages: Array<{ content: string }> }> = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init!.body)));
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    return { svc: createAiFeatureService({ repo: createMemoryAiConfigRepository(config), fetchImpl, timeZone: 'Asia/Muscat' }), bodies };
  }

  it('reads a typed room request into its fields, with today’s weekday and the building names in the prompt', async () => {
    const { svc, bodies } = capture('{"date":"2026-12-17","start":null,"end":null,"minutes":null,"window":"afternoon","people":8,"equipment":["screen"],"building":null,"seatingStyle":null}');
    const out = await svc.readRoomRequest({ text: 'Room for 8 people tomorrow afternoon with a screen', today: '2026-12-16', buildings: ['Head Office', 'Annex'] }, { userId: 'u1' });
    expect(out).toMatchObject({ date: '2026-12-17', window: 'afternoon', people: 8, equipment: ['screen'] });
    expect(bodies[0]!.messages[0]!.content).toContain('Wednesday 2026-12-16');
    expect(bodies[0]!.messages[0]!.content).toContain('Head Office | Annex');
  });

  it('writes insights sentences (strings only, at most 8)', async () => {
    const { svc } = capture('{"sentences":["Big Hall is 85% booked on Sunday mornings.", 5, " ", "Room 2 is under-used."]}');
    expect(await svc.writeRoomInsights('facts')).toEqual(['Big Hall is 85% booked on Sunday mornings.', 'Room 2 is under-used.']);
  });
});
