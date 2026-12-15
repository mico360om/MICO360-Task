import { describe, it, expect, beforeEach } from 'vitest';
import { createRuleEngine, resultOf, type ActionContext, type DelayedRun, type EngineStore, type RuleRunRecord, type Step } from './rule-engine';
import { conditionsSchema, type Rule, type RuleAction, type RuleTrigger } from './rule-definition';
import type { RuleEvent, TaskFacts } from './rule-match';
import { currentRule } from '../../lib/rule-marks';

const NOW = new Date('2026-12-15T06:00:00Z'); // 10:00 in Muscat
const task = (over: Partial<TaskFacts> = {}): TaskFacts => ({
  id: 't1', key: 'ACME-12', title: 'Fix the gate', projectId: 'p1', projectName: 'Contoso tower', projectClosed: false, companyIds: ['c1'],
  priority: 'NORMAL', category: 'IN_PROGRESS', done: false, dueDate: null, tags: [], categories: [], assigneeIds: ['u1'], watcherIds: [], createdById: 'u2',
  ...over,
});
const rule = (trigger: RuleTrigger, actions: RuleAction[], over: Partial<Rule> = {}): Rule => ({
  id: 'r1', companyId: 'c1', name: 'Rule one', enabled: true, projectIds: null, trigger, conditions: conditionsSchema.parse({}), actions,
  delayMinutes: null, position: 0, createdById: 'admin', updatedById: null, lastRunAt: null, runCount: 0, createdAt: NOW, updatedAt: NOW, ...over,
});
const notify: RuleAction = { type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: null };
const raise: RuleAction = { type: 'SET_PRIORITY', priority: 'URGENT' };

let rules: Rule[];
let tasks: Map<string, TaskFacts>;
let runs: { ruleId: string; run: RuleRunRecord }[];
let fires: Set<string>;
let delays: DelayedRun[];
let at: Date;
let ran: { action: RuleAction; ctx: ActionContext; rule: unknown }[];
let lines: string[][];
let errors: string[];
let outcome: (a: RuleAction) => Step;
let engine: ReturnType<typeof createRuleEngine>;

beforeEach(() => {
  rules = [];
  tasks = new Map([['t1', task()]]);
  runs = [];
  fires = new Set();
  delays = [];
  at = NOW;
  ran = [];
  lines = [];
  errors = [];
  outcome = (a) => (a.type === 'NOTIFY' ? { status: 'done', words: 'Told Sara Ali.' } : { status: 'done', words: 'Set the priority to Urgent.', ownLine: true });
  const store: EngineStore = {
    enabledFor: async (companyIds) => rules.filter((r) => r.enabled && companyIds.includes(r.companyId)),
    get: async (id) => rules.find((r) => r.id === id) ?? null,
    enabledTimeRules: async () => rules.filter((r) => r.enabled && ['OVERDUE', 'DUE_SOON', 'STALE', 'SCHEDULE', 'START_REACHED', 'APPROVAL_WAITING'].includes(r.trigger.type)),
    delay: async (d, when) => (delays.some((x) => x.ruleId === d.ruleId && x.taskId === d.taskId) ? false : (delays.push({ ...d, createdAt: when }), true)),
    dueDelays: async (when) => delays.filter((d) => d.runAt <= when),
    takeDelay: async (r, t) => {
      const i = delays.findIndex((d) => d.ruleId === r && d.taskId === t);
      if (i < 0) return false;
      delays.splice(i, 1);
      return true;
    },
    recordRun: async (ruleId, run) => void runs.push({ ruleId, run }),
    claimFire: async (r, t, k) => (fires.has(`${r}|${t}|${k}`) ? false : (fires.add(`${r}|${t}|${k}`), true)),
    releaseFire: async (r, t, k) => void fires.delete(`${r}|${t}|${k}`),
  };
  engine = createRuleEngine({
    store,
    facts: { task: async (id) => tasks.get(id) ?? null, timeCandidates: async (_c, _p, need) => [...tasks.values()].filter((t) => !t.done && (need !== 'due' || t.dueDate)) },
    actions: {
      run: async (action, ctx) => {
        ran.push({ action, ctx, rule: currentRule() });
        // An action's own change sets off the hooks again — inside the rule, so nothing runs.
        await engine.handle({ type: 'PRIORITY_CHANGED', taskId: ctx.task.id, from: 'NORMAL', to: 'URGENT' });
        if (action.type === 'ADD_COMMENT') throw new Error('boom');
        return outcome(action);
      },
      historyLine: async (_ctx, words) => void lines.push(words),
    },
    timeZone: 'Asia/Muscat',
    calendarOf: async () => ({ workingDays: [0, 1, 2, 3, 4], holidays: [] }),
    now: () => at,
    onError: (message) => void errors.push(message),
  });
});

const done: RuleEvent = { type: 'MOVED', taskId: 't1', actorId: 'u9', fromCategory: 'REVIEW', toCategory: 'DONE' };

describe('event rules', () => {
  it('a matching rule runs its actions in order, as the rule, and keeps what it did', async () => {
    rules = [rule({ type: 'TASK_DONE' }, [notify, raise])];
    tasks.set('t1', task({ done: true, category: 'DONE' }));
    await engine.handle(done);
    expect(ran.map((r) => r.action.type)).toEqual(['NOTIFY', 'SET_PRIORITY']);
    expect(ran[0]!.rule).toEqual({ id: 'r1', name: 'Rule one' });
    expect(ran[0]!.ctx).toMatchObject({ eventActorId: 'u9', dry: false, days: null });
    // Only the notice needs a history line: the priority change writes its own.
    expect(lines).toEqual([['Told Sara Ali.']]);
    expect(runs).toEqual([{ ruleId: 'r1', run: { taskId: 't1', taskKey: 'ACME-12', result: 'DONE', summary: 'Told Sara Ali. Set the priority to Urgent.' } }]);
  });

  it('a rule’s own changes never start rules (no loops)', async () => {
    rules = [rule({ type: 'PRIORITY_CHANGED', to: null }, [raise])];
    await engine.handle({ type: 'PRIORITY_CHANGED', taskId: 't1', from: 'LOW', to: 'NORMAL' });
    // It ran once; the change it made (inside the rule) started nothing.
    expect(ran).toHaveLength(1);
    expect(runs).toHaveLength(1);
  });

  it('skips switched-off rules, other triggers, other companies and failed conditions', async () => {
    rules = [
      rule({ type: 'TASK_DONE' }, [notify], { id: 'off', enabled: false }),
      rule({ type: 'TASK_CREATED' }, [notify], { id: 'other' }),
      rule({ type: 'TASK_DONE' }, [notify], { id: 'elsewhere', companyId: 'c2' }),
      rule({ type: 'TASK_DONE' }, [notify], { id: 'high', conditions: conditionsSchema.parse({ priorities: ['HIGH'] }) }),
    ];
    await engine.handle(done);
    expect(ran).toEqual([]);
  });

  it('a failing action is reported, the others still run, and the run says Partly', async () => {
    rules = [rule({ type: 'TASK_CREATED' }, [{ type: 'ADD_COMMENT', text: 'x' }, notify])];
    await engine.handle({ type: 'TASK_CREATED', taskId: 't1' });
    expect(ran).toHaveLength(2);
    expect(errors).toEqual(['automatic rule “Rule one”: an action failed on ACME-12']);
    expect(runs[0]!.run.result).toBe('PARTLY');
  });

  it('never throws, whatever goes wrong', async () => {
    rules = [rule({ type: 'TASK_CREATED' }, [notify])];
    const broken = createRuleEngine({
      store: { enabledFor: async () => { throw new Error('db down'); } } as unknown as EngineStore,
      facts: { task: async () => task(), timeCandidates: async () => [] },
      actions: { run: async () => ({ status: 'done', words: '' }), historyLine: async () => {} },
      timeZone: 'Asia/Muscat',
      calendarOf: async () => null,
      onError: (m) => void errors.push(m),
    });
    await expect(broken.handle({ type: 'TASK_CREATED', taskId: 't1' })).resolves.toBeUndefined();
    expect(errors).toEqual(['automatic rules: reading the rules for a task change failed']);
  });
});

describe('time rules', () => {
  it('acts once per task per due date, catching up, and again for a new due date', async () => {
    rules = [rule({ type: 'OVERDUE', days: 3, workingDays: false }, [raise])];
    tasks.set('t1', task({ dueDate: new Date('2026-12-11T00:00:00Z') })); // 4 days overdue
    expect(await engine.sweep()).toEqual({ rules: 1, fired: 1 });
    expect(ran[0]!.ctx.days).toBe(4);
    expect(await engine.sweep()).toEqual({ rules: 1, fired: 0 });
    tasks.set('t1', task({ dueDate: new Date('2026-12-12T00:00:00Z') }));
    expect(await engine.sweep()).toEqual({ rules: 1, fired: 1 });
  });

  it('a run that did nothing at all for failing is tried again next time', async () => {
    rules = [rule({ type: 'DUE_SOON', days: 1 }, [{ type: 'ADD_COMMENT', text: 'x' }])];
    tasks.set('t1', task({ dueDate: new Date('2026-12-16T00:00:00Z') }));
    expect((await engine.sweep()).fired).toBe(0);
    expect(fires.size).toBe(0);
    expect(runs[0]!.run.result).toBe('FAILED');
  });

  it('leaves done tasks and archived projects alone', async () => {
    rules = [rule({ type: 'OVERDUE', days: 1, workingDays: false }, [raise])];
    tasks.set('t1', task({ dueDate: new Date('2026-12-01T00:00:00Z'), projectClosed: true }));
    expect((await engine.sweep()).fired).toBe(0);
  });
});

describe('Test on a task', () => {
  it('says what would happen and changes nothing', async () => {
    const r = rule({ type: 'TASK_DONE' }, [notify, raise]);
    const out = await engine.test(r, 't1');
    expect(out).toEqual({ matches: true, reason: null, task: { id: 't1', key: 'ACME-12', title: 'Fix the gate' }, steps: [{ words: 'Told Sara Ali.', status: 'done' }, { words: 'Set the priority to Urgent.', status: 'done' }], later: null });
    expect(ran.every((x) => x.ctx.dry)).toBe(true);
    expect(runs).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('says why it wouldn’t run', async () => {
    expect(await engine.test(rule({ type: 'TASK_CREATED' }, [notify], { projectIds: ['p2'] }), 't1')).toMatchObject({ matches: false, reason: 'It isn’t in a project this rule covers.' });
    expect(await engine.test(rule({ type: 'OVERDUE', days: 3, workingDays: false }, [notify]), 't1')).toMatchObject({ matches: false, reason: 'It has no due date.' });
    await expect(engine.test(rule({ type: 'TASK_CREATED' }, [notify]), 'nope')).rejects.toThrow(/No task with that number/);
  });
});

describe('a run’s result', () => {
  it('Done, Nothing to do, Failed or Partly', () => {
    expect(resultOf([{ status: 'done', words: '' }, { status: 'nothing', words: '' }])).toBe('DONE');
    expect(resultOf([{ status: 'nothing', words: '' }])).toBe('NOTHING');
    expect(resultOf([{ status: 'failed', words: '' }])).toBe('FAILED');
    expect(resultOf([{ status: 'failed', words: '' }, { status: 'done', words: '' }])).toBe('PARTLY');
  });
});

describe('a delay (16 Dec 2026)', () => {
  it('puts the run off, runs it when its time comes, and only once per rule and task', async () => {
    rules = [rule({ type: 'STATUS_CHANGED', status: 'BLOCKED' }, [notify], { delayMinutes: 120 })];
    tasks.set('t1', task({ category: 'BLOCKED' }));
    const ev: RuleEvent = { type: 'MOVED', taskId: 't1', actorId: 'u9', fromCategory: 'TODO', toCategory: 'BLOCKED' };
    await engine.handle(ev);
    await engine.handle(ev);
    expect(ran).toEqual([]);
    expect(delays).toHaveLength(1);
    expect(delays[0]!.runAt).toEqual(new Date(NOW.getTime() + 120 * 60_000));
    expect(await engine.runDelayed()).toEqual({ ran: 0, cancelled: 0 });
    at = new Date(NOW.getTime() + 121 * 60_000);
    expect(await engine.runDelayed()).toEqual({ ran: 1, cancelled: 0 });
    expect(ran[0]!.ctx.eventActorId).toBe('u9');
    expect(delays).toEqual([]);
  });

  it('is cancelled when the rule no longer matches then, and the run history says why', async () => {
    rules = [rule({ type: 'STATUS_CHANGED', status: 'BLOCKED' }, [notify], { delayMinutes: 60 })];
    tasks.set('t1', task({ category: 'BLOCKED' }));
    await engine.handle({ type: 'MOVED', taskId: 't1', fromCategory: 'TODO', toCategory: 'BLOCKED' });
    tasks.set('t1', task({ category: 'IN_PROGRESS' }));
    at = new Date(NOW.getTime() + 61 * 60_000);
    expect(await engine.runDelayed()).toEqual({ ran: 0, cancelled: 1 });
    expect(ran).toEqual([]);
    expect(runs[0]!.run).toMatchObject({ result: 'NOTHING', summary: 'Cancelled after waiting 1 hour: It isn’t in Blocked any more.' });
  });

  it('a rule switched off meanwhile does nothing', async () => {
    rules = [rule({ type: 'TASK_CREATED' }, [notify], { delayMinutes: 5 })];
    await engine.handle({ type: 'TASK_CREATED', taskId: 't1' });
    rules[0]!.enabled = false;
    at = new Date(NOW.getTime() + 10 * 60_000);
    expect(await engine.runDelayed()).toEqual({ ran: 0, cancelled: 0 });
    expect(ran).toEqual([]);
  });

  it('Test on a task says when it would happen', async () => {
    const out = await engine.test(rule({ type: 'TASK_CREATED' }, [notify], { delayMinutes: 90 }), 't1');
    expect(out.later).toBe('1 hour and 30 minutes later');
  });
});

describe('new time rules (16 Dec 2026)', () => {
  it('a weekly schedule acts on each open task that matches, once that day, after its time', async () => {
    // NOW is Tue 15 Dec 2026, 10:00 in Muscat.
    rules = [rule({ type: 'SCHEDULE', every: 'WEEK', weekday: 2, monthDay: 1, time: '09:00' }, [notify])];
    tasks.set('t2', task({ id: 't2', key: 'ACME-13', done: true }));
    tasks.set('t3', task({ id: 't3', key: 'ACME-14', priority: 'HIGH' }));
    expect(await engine.sweep()).toEqual({ rules: 1, fired: 2 });
    expect(await engine.sweep()).toEqual({ rules: 1, fired: 0 });
    rules = [rule({ type: 'SCHEDULE', every: 'WEEK', weekday: 2, monthDay: 1, time: '11:00' }, [notify], { id: 'r2' })];
    expect(await engine.sweep()).toEqual({ rules: 1, fired: 0 });
  });

  it('Test on a task tries a schedule as if its time had come', async () => {
    const out = await engine.test(rule({ type: 'SCHEDULE', every: 'MONTH', weekday: 1, monthDay: 1, time: '23:00' }, [notify]), 't1');
    expect(out.matches).toBe(true);
  });

  it('no update for 7 days, keyed by the last change', async () => {
    rules = [rule({ type: 'STALE', days: 7 }, [notify])];
    tasks.set('t1', task({ lastActivityAt: new Date('2026-12-07T08:00:00Z') }));
    expect((await engine.sweep()).fired).toBe(1);
    expect(ran[0]!.ctx.days).toBe(8);
    expect((await engine.sweep()).fired).toBe(0);
  });

  it('the due-date condition reads today in company time', async () => {
    rules = [rule({ type: 'TASK_CREATED' }, [notify], { conditions: conditionsSchema.parse({ due: { is: 'PAST' } }) })];
    tasks.set('t1', task({ dueDate: new Date('2026-12-14T00:00:00Z') }));
    await engine.handle({ type: 'TASK_CREATED', taskId: 't1' });
    expect(ran).toHaveLength(1);
    expect(ran[0]!.ctx.today).toBe('2026-12-15');
  });
});
