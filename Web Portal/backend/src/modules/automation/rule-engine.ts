import { asRule, currentRule } from '../../lib/rule-marks';
import { NotFoundError } from '../../lib/http-errors';
import { actingAs } from '../../lib/acted-by';
import { todayKey } from '../../lib/due-date';
import type { WorkCalendar } from '../../lib/working-days';
import { isTimeTrigger, RULE_WORDS, type Rule, type RuleAction } from './rule-definition';
import { ruleApplies, triggerFires, type RuleEvent, type TaskFacts } from './rule-match';
import { checkTime } from './rule-time';

/**
 * Automatic rules: what runs them. `handle` follows what people do to tasks (started by the task services' hooks
 * after the save, never waited for: it never throws); `sweep` checks the time rules every hour; `test` says what a
 * rule would do to a task, changing nothing. While a rule's actions run, nothing they do starts a rule (no loops).
 */

/** One action's outcome: done, nothing to do (already so), or failed — in words. */
export interface Step {
  status: 'done' | 'nothing' | 'failed';
  words: string;
  /** The change writes its own history line (a priority change, a move, an assignment, a comment). */
  ownLine?: boolean;
}

export interface ActionContext {
  rule: Rule;
  task: TaskFacts;
  /** Who started it (they are not told about what they just did); null for the sweep. */
  eventActorId: string | null;
  /** Days overdue / until due for a time rule; null otherwise. */
  days: number | null;
  /** True: say what would happen, change nothing. */
  dry: boolean;
}

export interface RuleActions {
  run(action: RuleAction, ctx: ActionContext): Promise<Step>;
  /** One history line on the task for what has no line of its own (notices, tags, watchers). */
  historyLine(ctx: ActionContext, words: string[]): Promise<void>;
}

export interface RuleRunRecord {
  taskId: string | null;
  taskKey: string | null;
  result: RunResult;
  summary: string;
}

export type RunResult = 'DONE' | 'PARTLY' | 'NOTHING' | 'FAILED';

export interface EngineStore {
  /** The switched-on rules of these companies. */
  enabledFor(companyIds: string[]): Promise<Rule[]>;
  /** Every switched-on time rule. */
  enabledTimeRules(): Promise<Rule[]>;
  /** Keep what a run did (the last RUNS_KEPT), and count it on the rule. */
  recordRun(ruleId: string, run: RuleRunRecord, at: Date): Promise<void>;
  /** Claim "this time rule acted on this task for this due date"; false when it already had. */
  claimFire(ruleId: string, taskId: string, fireKey: string): Promise<boolean>;
  releaseFire(ruleId: string, taskId: string, fireKey: string): Promise<void>;
}

export interface EngineFacts {
  task(taskId: string): Promise<TaskFacts | null>;
  /** Open tasks with a due date in the company's open projects (the chosen ones when given). */
  timeCandidates(companyId: string, projectIds: string[] | null): Promise<TaskFacts[]>;
}

export interface RuleEngineDeps {
  store: EngineStore;
  facts: EngineFacts;
  actions: RuleActions;
  timeZone: string;
  /** The company's working days and holidays (working-day rules). */
  calendarOf: (companyId: string) => Promise<WorkCalendar | null>;
  now?: () => Date;
  /** A failure (the Error log, as a server error). */
  onError: (message: string, err: unknown, meta?: Record<string, unknown>) => void;
}

export interface TestResult {
  matches: boolean;
  /** Why it wouldn't run (null when it would). */
  reason: string | null;
  task: { id: string; key: string; title: string };
  /** What each action would do. */
  steps: { words: string; status: Step['status'] }[];
}

export function resultOf(steps: Step[]): RunResult {
  if (steps.every((s) => s.status === 'nothing')) return 'NOTHING';
  if (steps.every((s) => s.status === 'done' || s.status === 'nothing')) return 'DONE';
  if (steps.every((s) => s.status === 'failed')) return 'FAILED';
  return 'PARTLY';
}

export function createRuleEngine(deps: RuleEngineDeps) {
  const now = deps.now ?? (() => new Date());

  async function runActions(rule: Rule, task: TaskFacts, eventActorId: string | null, days: number | null, dry: boolean): Promise<Step[]> {
    const ctx: ActionContext = { rule, task, eventActorId, days, dry };
    const steps: Step[] = [];
    for (const action of rule.actions) {
      try {
        steps.push(await deps.actions.run(action, ctx));
      } catch (err) {
        if (!dry) deps.onError(`automatic rule “${rule.name}”: an action failed on ${task.key}`, err, { ruleId: rule.id, taskId: task.id, action: action.type });
        steps.push({ status: 'failed', words: 'Couldn’t do one of the actions.' });
      }
    }
    return steps;
  }

  /** Run a rule's actions on a task as the rule, and keep what it did. */
  async function fire(rule: Rule, task: TaskFacts, eventActorId: string | null, days: number | null): Promise<RunResult> {
    // Never as an administrator signed in as someone (the request that started it): the rule's own work.
    return actingAs(null, () => asRule({ id: rule.id, name: rule.name }, async () => {
      const steps = await runActions(rule, task, eventActorId, days, false);
      const quiet = steps.filter((s) => s.status === 'done' && !s.ownLine).map((s) => s.words);
      if (quiet.length) {
        await deps.actions.historyLine({ rule, task, eventActorId, days, dry: false }, quiet).catch((err) => deps.onError(`automatic rule “${rule.name}”: its history line failed`, err, { ruleId: rule.id, taskId: task.id }));
      }
      const result = resultOf(steps);
      const summary = steps.map((s) => s.words).join(' ');
      await deps.store.recordRun(rule.id, { taskId: task.id, taskKey: task.key, result, summary }, now());
      return result;
    }));
  }

  /** Something happened to a task. Never throws; ignored while a rule's own actions run (no loops). */
  async function handle(event: RuleEvent): Promise<void> {
    if (currentRule()) return;
    try {
      const task = await deps.facts.task(event.taskId);
      if (!task || task.companyIds.length === 0) return;
      const rules = (await deps.store.enabledFor(task.companyIds)).filter((r) => !isTimeTrigger(r.trigger) && triggerFires(r.trigger, event));
      for (const rule of rules) {
        // Each rule sees the task as the rules before it left it.
        const fresh = rules.length > 1 ? ((await deps.facts.task(task.id)) ?? task) : task;
        if (!ruleApplies(rule, fresh).match) continue;
        await fire(rule, fresh, event.actorId ?? null, null).catch((err) => deps.onError(`automatic rule “${rule.name}” failed on ${task.key}`, err, { ruleId: rule.id, taskId: task.id }));
      }
    } catch (err) {
      deps.onError('automatic rules: reading the rules for a task change failed', err, { taskId: event.taskId, event: event.type });
    }
  }

  /** The time rules (overdue, due soon): each acts once per task per due date. */
  async function sweep(): Promise<{ rules: number; fired: number }> {
    const rules = await deps.store.enabledTimeRules();
    const today = todayKey(deps.timeZone, now());
    let fired = 0;
    for (const rule of rules) {
      if (!isTimeTrigger(rule.trigger)) continue;
      try {
        const calendar = rule.trigger.type === 'OVERDUE' && rule.trigger.workingDays ? await deps.calendarOf(rule.companyId) : null;
        for (const task of await deps.facts.timeCandidates(rule.companyId, rule.projectIds)) {
          if (!ruleApplies(rule, task).match) continue;
          const t = checkTime(rule.trigger, task.dueDate, today, deps.timeZone, calendar);
          if (!t.fires || !t.fireKey) continue;
          if (!(await deps.store.claimFire(rule.id, task.id, t.fireKey))) continue;
          const result = await fire(rule, task, null, t.days).catch((err) => {
            deps.onError(`automatic rule “${rule.name}” failed on ${task.key}`, err, { ruleId: rule.id, taskId: task.id });
            return 'FAILED' as const;
          });
          // Nothing done at all: tried again next hour.
          if (result === 'FAILED') await deps.store.releaseFire(rule.id, task.id, t.fireKey).catch(() => undefined);
          else fired++;
        }
      } catch (err) {
        deps.onError(`automatic rule “${rule.name}”: the hourly check failed`, err, { ruleId: rule.id });
      }
    }
    return { rules: rules.length, fired };
  }

  /** What `rule` would do to the task now (changing nothing). */
  async function test(rule: Rule, taskId: string): Promise<TestResult> {
    const task = await deps.facts.task(taskId);
    if (!task) throw new NotFoundError(RULE_WORDS.taskNotFound);
    const head = { id: task.id, key: task.key, title: task.title };
    const verdict = ruleApplies(rule, task);
    if (!verdict.match) return { matches: false, reason: verdict.reason, task: head, steps: [] };
    let days: number | null = null;
    if (isTimeTrigger(rule.trigger)) {
      const calendar = rule.trigger.type === 'OVERDUE' && rule.trigger.workingDays ? await deps.calendarOf(rule.companyId) : null;
      const t = checkTime(rule.trigger, task.dueDate, todayKey(deps.timeZone, now()), deps.timeZone, calendar);
      if (!t.fires) return { matches: false, reason: t.reason, task: head, steps: [] };
      days = t.days;
    }
    const steps = await runActions(rule, task, null, days, true);
    return { matches: true, reason: null, task: head, steps: steps.map((s) => ({ words: s.words, status: s.status })) };
  }

  return { handle, sweep, test };
}

export type RuleEngine = ReturnType<typeof createRuleEngine>;
