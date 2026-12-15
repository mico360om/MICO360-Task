import { describe, it, expect, beforeEach } from 'vitest';
import { createRuleEngine, resultOf, type ActionContext, type EngineStore, type RuleRunRecord, type Step } from './rule-engine';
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
  createdById: 'admin', updatedById: null, lastRunAt: null, runCount: 0, createdAt: NOW, updatedAt: NOW, ...over,
});
const notify: RuleAction = { type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: null };
const raise: RuleAction = { type: 'SET_PRIORITY', priority: 'URGENT' };

let rules: Rule[];
let tasks: Map<string, TaskFacts>;
let runs: { ruleId: string; run: RuleRunRecord }[];
let fires: Set<string>;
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
  ran = [];
  lines = [];
  errors = [];
  outcome = (a) => (a.type === 'NOTIFY' ? { status: 'done', words: 'Told Sara Ali.' } : { status: 'done', words: 'Set the priority to Urgent.', ownLine: true });
  const store: EngineStore = {
    enabledFor: async (companyIds) => rules.filter((r) => r.enabled && companyIds.includes(r.companyId)),
    enabledTimeRules: async () => rules.filter((r) => r.enabled && (r.trigger.type === 'OVERDUE' || r.trigger.type === 'DUE_SOON')),
    recordRun: async (ruleId, run) => void runs.push({ ruleId, run }),
    claimFire: async (r, t, k) => (fires.has(`${r}|${t}|${k}`) ? false : (fires.add(`${r}|${t}|${k}`), true)),
    releaseFire: async (r, t, k) => void fires.delete(`${r}|${t}|${k}`),
  };
  engine = createRuleEngine({
    store,
    facts: { task: async (id) => tasks.get(id) ?? null, timeCandidates: async () => [...tasks.values()].filter((t) => t.dueDate && !t.done) },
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
    now: () => NOW,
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
    expect(out).toEqual({ matches: true, reason: null, task: { id: 't1', key: 'ACME-12', title: 'Fix the gate' }, steps: [{ words: 'Told Sara Ali.', status: 'done' }, { words: 'Set the priority to Urgent.', status: 'done' }] });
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
