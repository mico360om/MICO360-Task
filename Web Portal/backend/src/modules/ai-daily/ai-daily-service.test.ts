import { describe, expect, it, vi } from 'vitest';
import { createAiDailyService, readSwitches, type AiDailyDeps, type AiDailyModel, type CommentLike, type DailyViewer } from './ai-daily-service';
import { createMemoryAiJobStore } from '../ai-jobs/ai-job-store';
import { AiTimeoutError } from '../ai/ai-network';
import { AiRateLimitedError } from '../ai/ai-limits';
import { plainSplit } from './ai-daily-facts';
import type { ResultRow } from '../mico-ai/mico-ai-types';
import { createPrepBriefs } from '../meetings/prep-brief';
import { prepBriefsForDaily } from './prep-brief-link';

const NOW = new Date('2026-12-16T05:00:00Z'); // 09:00 in Muscat
const me: DailyViewer = { userId: 'u1', roles: ['EMPLOYEE'], pick: null };

const taskRow = (id: string, key: string, title: string, extra: Record<string, unknown> = {}): ResultRow => ({
  ref: { type: 'task', id, label: key, url: `?task=${id}` },
  values: { key, title, project: 'Contoso Tower', status: 'In progress', priority: 'Normal', due: '2026-12-16', overdueDays: null, assignees: 'Omar Said', progress: 40, ...extra },
});

function makeModel(answer: (call: { feature: string; prompt: string; system: string }) => string | Promise<string>): AiDailyModel & { calls: { feature: string; prompt: string; system: string }[] } {
  const calls: { feature: string; prompt: string; system: string }[] = [];
  return {
    calls,
    ready: async () => true,
    photoReady: async () => true,
    readPhoto: async () => 'Omar to send the crane quote by Sunday',
    checkLimits: async () => {},
    ask: async (call) => {
      calls.push(call);
      return answer(call);
    },
  };
}

function makeDeps(model: AiDailyModel, over: Partial<AiDailyDeps> = {}): AiDailyDeps & { created: unknown[]; audits: unknown[] } {
  const created: unknown[] = [];
  const audits: unknown[] = [];
  const comments: CommentLike[] = [
    { id: 'c1', userId: 'u2', body: 'هل تم إرسال عرض السعر؟', parentId: null, createdAt: new Date('2026-12-15T08:00:00Z') },
    { id: 'c2', userId: 'u3', body: 'Is the quote ready?', parentId: null, createdAt: new Date('2026-12-15T09:00:00Z') },
  ];
  return {
    model,
    created,
    audits,
    tools: {
      run: async (_v, name, args) => {
        if (name === 'task_details') {
          return { tool: name, args, title: '', columns: [], rows: [taskRow('t1', 'ACME-41', 'Send the crane quote')], total: 1, details: { description: 'Quote for 2 cranes', checklist: [{ item: 'Ask supplier', done: true }, { item: 'Check price', done: false }], comments: [{ by: 'Sara Ali', at: '2026-12-15 12:00', text: 'Is the quote ready?' }], history: [{ at: '2026-12-15 11:00', who: 'Sara Ali', what: 'moved it to In progress' }], blockedBy: [], meeting: null } };
        }
        const status = (args as { status?: string }).status;
        const rows = status === 'overdue' ? [taskRow('t9', 'ACME-9', 'Book the crane', { due: '2026-12-14', overdueDays: 2 })] : status === 'open' ? [taskRow('t1', 'ACME-41', 'Send the crane quote')] : [];
        return { tool: name, args, title: '', columns: [], rows, total: rows.length };
      },
    },
    data: {
      accessibleProjectIds: async () => ['p1'],
      meetings: async () => ({ rows: [{ id: 'm1', title: 'Site walk', projectId: 'p1', organizerId: 'u2', createdById: 'u2', attendeeUserIds: ['u1'], startAt: new Date('2026-12-16T06:30:00Z'), endAt: null, status: 'SCHEDULED', location: 'Gate 2', decisions: 0, openActionItems: 0 }], total: 1 }),
      activity: async () => ({ rows: [{ id: 'a1', taskId: 't1', projectId: 'p1', userId: 'u2', action: 'COMMENTED', meta: null, createdAt: new Date('2026-12-15T16:00:00Z'), task: { id: 't1', key: 'ACME-41', title: 'Send the crane quote' } }], total: 1 }),
      memberships: async () => [
        { projectId: 'p1', userId: 'u1', role: 'MEMBER' },
        { projectId: 'p1', userId: 'u2', role: 'MANAGER' },
        { projectId: 'p2', userId: 'u4', role: 'MEMBER' },
      ],
      people: async () => [
        { id: 'u1', firstName: 'Mariam', lastName: 'Khan', username: 'mariam', active: true },
        { id: 'u2', firstName: 'Omar', lastName: 'Said', username: 'omar', active: true },
        { id: 'u4', firstName: 'Layla', lastName: 'Noor', username: 'layla', active: true },
      ],
      findTask: async () => null,
    },
    switches: async () => ({ morningBrief: true, inboxToTasks: true, smartReply: true, catchUp: true }),
    jobs: (() => {
      const store = createMemoryAiJobStore();
      return { enqueue: (job) => store.create(job, NOW), latest: (kind, subject) => store.latest(kind, subject), store };
    })(),
    projectsFor: async () => [{ id: 'p1', code: 'ACME', number: '101', name: 'Contoso Tower' }],
    projectFields: async () => [{ id: 'f1', name: 'Cost', type: 'MONEY', currency: 'OMR' }],
    firstColumn: async () => 'col1',
    createTask: async (_a, body) => {
      created.push(body);
      return { id: `n${created.length}`, key: `ACME-${50 + created.length}`, title: body.title, projectId: body.projectId };
    },
    setFields: async () => ({}),
    canViewTask: async (_v, id) => id === 't1',
    comments: async () => comments,
    userNames: async (ids) => new Map(ids.map((id) => [id, { u1: 'Mariam Khan', u2: 'Omar Said', u3: 'Sara Ali' }[id] ?? id])),
    audit: { record: async (e) => void audits.push(e) },
    timeZone: 'Asia/Muscat',
    now: () => NOW,
    ...over,
  };
}

describe('Morning brief', () => {
  it('shows the facts at once and asks for the AI sentence in the background, once per day', async () => {
    const model = makeModel(() => '{"sentence":"ACME-9 is 2 days late; a site walk at 10:30."}');
    const deps = makeDeps(model);
    const svc = createAiDailyService(deps);
    const first = await svc.brief(me);
    expect(first.facts.overdue.map((t) => t.key)).toEqual(['ACME-9']);
    expect(first.facts.dueToday.map((t) => t.key)).toEqual(['ACME-41']);
    expect(first.facts.meetings).toEqual([{ id: 'm1', title: 'Site walk', time: '10:30', location: 'Gate 2' }]);
    expect(first.facts.changes.items[0]).toMatchObject({ who: 'Omar Said', key: 'ACME-41' });
    expect(first.state).toBe('working');
    const again = await svc.brief(me);
    expect(again.state).toBe('working');
    const store = (deps.jobs as unknown as { store: ReturnType<typeof createMemoryAiJobStore> }).store;
    expect(store.rows.size).toBe(1);
    // The runner's try: the sentence is checked against the facts.
    const job = [...store.rows.values()][0]!;
    const result = await svc.briefJobHandler.run(job, new AbortController().signal);
    expect(result).toEqual({ sentence: 'ACME-9 is 2 days late; a site walk at 10:30.', ungrounded: [] });
    Object.assign(job, { status: 'DONE', result, finishedAt: NOW, activeKey: null });
    const ready = await svc.brief(me);
    expect(ready).toMatchObject({ state: 'ready', sentence: 'ACME-9 is 2 days late; a site walk at 10:30.' });
    expect(await svc.sentenceFor('u1', '2026-12-16')).toBe('ACME-9 is 2 days late; a site walk at 10:30.');
  });

  it('drops a sentence with numbers the facts never had', async () => {
    const svc = createAiDailyService(makeDeps(makeModel(() => '{"sentence":"You have 7 overdue tasks."}')));
    await svc.brief(me);
    const job = { id: 'j', input: { facts: 'Overdue tasks: 1', day: '2026-12-16' }, requestedById: 'u1' } as never;
    expect(await svc.briefJobHandler.run(job, new AbortController().signal)).toEqual({ sentence: null, ungrounded: ['7'] });
  });

  it('writes in the person’s language (Arabic: Modern Standard Arabic with Western digits)', async () => {
    const model = makeModel(() => '{"sentence":"لديك مهمة متأخرة"}');
    const deps = makeDeps(model, { localeOf: async () => 'ar' });
    const svc = createAiDailyService(deps);
    await svc.brief(me);
    const store = (deps.jobs as unknown as { store: ReturnType<typeof createMemoryAiJobStore> }).store;
    await svc.briefJobHandler.run([...store.rows.values()][0]!, new AbortController().signal);
    expect(model.calls[0]!.system).toMatch(/Modern Standard Arabic.*Western digits/);
  });

  it('16 Dec: a person who tries Arabic and switches back gets an English summary, on the page and in the email', async () => {
    let locale = 'ar';
    const model = makeModel((call) => (/Arabic/.test(call.system) ? '{"sentence":"لديك مهمة متأخرة"}' : '{"sentence":"ACME-9 is 2 days late."}'));
    const deps = makeDeps(model, { localeOf: async () => locale });
    const svc = createAiDailyService(deps);
    const store = (deps.jobs as unknown as { store: ReturnType<typeof createMemoryAiJobStore> }).store;
    const finish = async () => {
      for (const job of store.rows.values()) {
        if (job.status === 'DONE') continue;
        const result = await svc.briefJobHandler.run(job, new AbortController().signal);
        Object.assign(job, { status: 'DONE', result, finishedAt: NOW, activeKey: null });
      }
    };
    await svc.brief(me);
    await finish();
    expect((await svc.brief(me)).sentence).toBe('لديك مهمة متأخرة');
    locale = 'en';
    expect((await svc.brief(me)).state).toBe('working'); // a new English one is asked for, the Arabic one isn't shown
    await finish();
    expect((await svc.brief(me)).sentence).toBe('ACME-9 is 2 days late.');
    expect(await svc.sentenceFor('u1', '2026-12-16')).toBe('ACME-9 is 2 days late.');
  });

  it('stays facts-only when switched off, or with nothing to say', async () => {
    const off = createAiDailyService(makeDeps(makeModel(() => '{}'), { switches: async () => ({ morningBrief: false, inboxToTasks: true, smartReply: true, catchUp: true }) }));
    expect((await off.brief(me)).state).toBe('off');
    const empty = makeDeps(makeModel(() => '{}'), { tools: { run: async (_v, name, args) => ({ tool: name, args, title: '', columns: [], rows: [], total: 0 }) } });
    empty.data = { ...empty.data, meetings: async () => ({ rows: [], total: 0 }), activity: async () => ({ rows: [], total: 0 }) };
    expect((await createAiDailyService(empty).brief(me)).state).toBe('empty');
  });

  it('puts the meetings lane’s prep briefs beside today’s meetings (facts-only list without them)', async () => {
    const svc = createAiDailyService(makeDeps(makeModel(() => '{}'), { prepBriefsForUserOnDate: async () => [{ meetingId: 'm1', title: 'Site walk', time: '10:30', brief: 'Bring the crane quote.' }] }));
    expect((await svc.brief(me)).facts.meetings[0]!.prep).toBe('Bring the crane quote.');
    expect(await svc.todaysMeetingsFor('u1', [])).toEqual([{ meetingId: 'm1', title: 'Site walk', time: '10:30', brief: 'Bring the crane quote.' }]);
    const plain = createAiDailyService(makeDeps(makeModel(() => '{}')));
    expect(await plain.todaysMeetingsFor('u1', [])).toEqual([{ meetingId: 'm1', title: 'Site walk', time: '10:30', brief: null }]);
  });

  it('1.41.0: today’s meetings carry the meetings lane’s real prep brief line — in the card and the daily email', async () => {
    // The real prep briefs (modules/meetings/prep-brief.ts) over a small store, wired exactly as server.ts wires them.
    const TZ = 'Asia/Muscat';
    const meeting = { id: 'm1', title: 'Site walk', startAt: new Date('2026-12-16T06:30:00Z'), timeZone: TZ, status: 'SCHEDULED', projectId: 'p1', projectName: 'Contoso Tower', organizerId: 'u2', companyId: 'c1' };
    let summary: string | null = null;
    const prepBriefs = createPrepBriefs({
      store: {
        meeting: async (id) => (id === 'm1' ? meeting : null),
        previousMeeting: async () => ({ id: 'm0', title: 'Site walk', startAt: new Date('2026-12-09T06:30:00Z') }),
        openActionItems: async () => [{ id: 'a1', text: 'Send the crane quote', assigneeId: 'u1', dueDate: null }],
        decisions: async () => [],
        overdueTasks: async () => [],
        meetingsOf: async (userId) => (userId === 'u1' ? ['m1'] : []),
        meetingsBetween: async () => [{ id: 'm1', userIds: ['u1', 'u2'] }],
        names: async () => new Map([['u1', 'Omar Said']]),
      },
      canViewMeeting: async () => true,
      canSeeProject: async () => true,
      reader: async (id) => ({ id, roles: ['EMPLOYEE'], locale: 'en' }),
      enabled: async () => true,
      cachedSummary: async () => summary,
      timeZone: TZ,
      now: () => NOW,
    });
    const svc = createAiDailyService(makeDeps(makeModel(() => '{}'), { prepBriefsForUserOnDate: async (userId, day) => prepBriefsForDaily(await prepBriefs.prepBriefsForUserOnDate(userId, day), TZ) }));
    const rule = 'From the last meeting, “Site walk” (2026-12-09): 1 open action item.';
    expect((await svc.brief(me)).facts.meetings[0]!.prep).toBe(rule);
    expect(await svc.prepByMeeting('u1', '2026-12-16')).toEqual({ m1: rule });
    expect(await svc.todaysMeetingsFor('u1', [])).toEqual([{ meetingId: 'm1', title: 'Site walk', time: '10:30', brief: rule }]);
    // An AI summary written for these facts takes the place of the rule-written line.
    summary = 'Omar still owes the crane quote.';
    expect(await svc.prepByMeeting('u1', '2026-12-16')).toEqual({ m1: 'Omar still owes the crane quote.' });
    // Someone with no meeting that day: the plain list, no prep.
    expect(await svc.prepByMeeting('u9', '2026-12-16')).toEqual({});
  });

  it('prepares every person’s brief early, in small batches, once each', async () => {
    const deps = makeDeps(makeModel(() => '{}'));
    const svc = createAiDailyService(deps);
    const people = [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, roles: ['EMPLOYEE'] }));
    expect(await svc.prepareBriefs(people, { batch: 3 })).toBe(3);
    expect(await svc.prepareBriefs(people, { batch: 3 })).toBe(2);
    expect(await svc.prepareBriefs(people, { batch: 3 })).toBe(0);
  });
});

describe('Inbox to tasks', () => {
  const answer = JSON.stringify({
    tasks: [
      { title: 'Send the crane quote', description: null, assigneeIds: ['u2', 'u4', 'ghost'], dueDate: '2026-12-20', priority: 'URGENT', project: 'ACME', fields: [{ field: 'Cost', value: '1,250' }] },
      { title: 'Order 40 helmets', description: null, assigneeIds: [], dueDate: '2026-02-31', priority: 'SUPER_URGENT', project: 'NOPE', fields: [] },
    ],
  });

  it('proposes tasks with people and projects only from what the person may assign, and checks numbers', async () => {
    const model = makeModel(() => answer);
    const svc = createAiDailyService(makeDeps(model));
    const out = await svc.proposeInbox(me, { text: 'Omar: please send the crane quote (1,250 OMR) by Sunday, urgent. Also order helmets.', projectId: 'p1' });
    expect(out.source).toBe('ai');
    // Layla is only on another project the person can't add tasks to; "ghost" is nobody.
    expect(out.tasks[0]).toMatchObject({ projectId: 'p1', assigneeIds: ['u2'], dueDate: '2026-12-20', priority: 'URGENT', fields: { f1: '1250.000' }, warnings: [] });
    // An impossible day and Super Urgent are dropped; a project nobody named falls back to the default; 40 isn't in the text.
    expect(out.tasks[1]).toMatchObject({ projectId: 'p1', dueDate: null, priority: null });
    expect(out.tasks[1]!.warnings[0]).toMatch(/40/);
    expect(out.people.map((p) => p.id)).toEqual(['u1', 'u2']);
    // Only the person's projects and their people reach the AI.
    expect(model.calls[0]!.system).toContain('ACME | Contoso Tower');
    expect(model.calls[0]!.system).not.toContain('layla');
    expect(model.calls[0]!.system).toContain('Today is 2026-12-16');
  });

  it('falls back to one task per line when AI is off or slow', async () => {
    const offModel = { ...makeModel(() => answer), ready: async () => false };
    const off = await createAiDailyService(makeDeps(offModel)).proposeInbox(me, { text: 'Hi team,\n- Book the crane\n- Send the quote\nThanks' });
    expect(off).toMatchObject({ source: 'plain', tasks: [{ title: 'Book the crane' }, { title: 'Send the quote' }] });
    const slow = await createAiDailyService(makeDeps(makeModel(() => Promise.reject(new AiTimeoutError())))).proposeInbox(me, { text: '1. Book the crane' });
    expect(slow.source).toBe('plain');
    expect(slow.note).toMatch(/took too long/);
    await expect(createAiDailyService(makeDeps(makeModel(() => Promise.reject(new AiRateLimitedError('You have used your AI requests for today.'))))).proposeInbox(me, { text: 'x y z' })).rejects.toThrow(/used your AI/);
  });

  it('reads a photo with the picture reader', async () => {
    const model = makeModel(() => answer);
    const out = await createAiDailyService(makeDeps(model)).proposeInbox(me, { photo: { data: Buffer.from('x'), mimeType: 'image/jpeg', filename: 'notes.jpg' } });
    expect(out.text).toContain('crane quote');
    expect(model.calls[0]!.prompt).toContain('crane quote');
  });

  it('is refused when switched off', async () => {
    const svc = createAiDailyService(makeDeps(makeModel(() => answer), { switches: async () => ({ morningBrief: true, inboxToTasks: false, smartReply: true, catchUp: true }) }));
    await expect(svc.proposeInbox(me, { text: 'x' })).rejects.toMatchObject({ code: 'AI_FEATURE_OFF', status: 403 });
  });

  it('creates only the rows sent, audits each, and keeps going past a failing one', async () => {
    const deps = makeDeps(makeModel(() => answer));
    deps.createTask = vi.fn(async (_a, body) => {
      if (body.title === 'bad') throw Object.assign(new (await import('../../lib/http-errors')).ForbiddenError('You do not have access to this project.'));
      return { id: 'n1', key: 'ACME-51', title: body.title, projectId: body.projectId };
    });
    const out = await createAiDailyService(deps).createFromInbox(me, { source: 'text', tasks: [{ title: 'Send the quote', projectId: 'p1', assigneeIds: ['u2'], dueDate: '2026-12-20' }, { title: 'bad', projectId: 'p1', assigneeIds: [] }, { title: 'Archived or not mine', projectId: 'p9', assigneeIds: [] }] });
    expect(out.created).toHaveLength(1);
    expect(out.failed).toEqual([{ index: 1, title: 'bad', message: 'You do not have access to this project.' }, { index: 2, title: 'Archived or not mine', message: 'Choose one of your open projects.' }]);
    expect(deps.createTask).toHaveBeenCalledTimes(2);
    expect(deps.audits[0]).toMatchObject({ module: 'ai', action: 'ai.inbox.create', entityId: 'n1', newValue: { note: 'Created from pasted text with AI' } });
  });
});

describe('Smart reply and Catch me up', () => {
  it('suggests a reply in the comment’s language, never for a task the person can’t open', async () => {
    const model = makeModel(() => '{"reply":"نعم، سيتم إرساله اليوم."}');
    const svc = createAiDailyService(makeDeps(model));
    expect(await svc.smartReply(me, 't1', 'c1')).toEqual({ text: 'نعم، سيتم إرساله اليوم.', source: 'ai', note: null });
    expect(model.calls[0]!.prompt).toContain('>>> Omar Said: هل تم إرسال عرض السعر؟');
    expect(model.calls[0]!.system).toMatch(/SAME language/);
    await expect(svc.smartReply(me, 't2', 'c1')).rejects.toMatchObject({ status: 404 });
    await expect(svc.smartReply(me, 't1', 'nope')).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a suggested reply that invents numbers', async () => {
    const svc = createAiDailyService(makeDeps(makeModel(() => '{"reply":"It will cost 900 OMR."}')));
    expect(await svc.smartReply(me, 't1', 'c2')).toMatchObject({ text: null, source: 'none' });
  });

  it('catches up with AI, and with the facts when AI is slow or invents numbers', async () => {
    const ai = createAiDailyService(makeDeps(makeModel(() => '{"where":"ACME-41 is in progress, 1 of 2 checklist items done.","next":["Check price"],"risks":[]}')));
    expect(await ai.catchUp(me, 't1')).toMatchObject({ source: 'ai', next: ['Check price'] });
    const slow = await createAiDailyService(makeDeps(makeModel(() => Promise.reject(new AiTimeoutError())))).catchUp(me, 't1');
    expect(slow).toMatchObject({ source: 'facts', next: ['Check price'], note: 'AI took too long — here are the facts.' });
    expect(slow.where).toContain('checklist 1 of 2 done');
    const made = await createAiDailyService(makeDeps(makeModel(() => '{"where":"Done in 5 days.","next":[],"risks":[]}'))).catchUp(me, 't1');
    expect(made.source).toBe('facts');
    await expect(ai.catchUp(me, 'other')).rejects.toMatchObject({ status: 404 });
  });
});

describe('helpers', () => {
  it('reads the switches: on unless set to false', async () => {
    const stored: Record<string, unknown> = { 'aiFeatures.smartReply': false, 'aiFeatures.catchUp': 'false' };
    expect(await readSwitches(async (k) => stored[k])).toEqual({ morningBrief: true, inboxToTasks: true, smartReply: false, catchUp: true });
  });

  it('splits a WhatsApp chat and an email into lines to do', () => {
    expect(plainSplit('[16/12/2026, 09:14] Omar: Book the crane\n16/12/2026, 09:15 - Sara: send quote\nFrom: a@b.c\nSubject: x\n> quoted\nRegards')).toEqual(['Book the crane', 'send quote']);
  });
});
