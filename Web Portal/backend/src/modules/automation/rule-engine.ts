import { randomUUID } from 'node:crypto';
import { asRule, currentRule } from '../../lib/rule-marks';
import { NotFoundError } from '../../lib/http-errors';
import { actingAs } from '../../lib/acted-by';
import { dueDayKey, todayKey } from '../../lib/due-date';
import { zonedClock, type WorkCalendar } from '../../lib/working-days';
import { delayWords, isTimeTrigger, RULE_WORDS, SCHEDULE_MAX_TASKS, type Rule, type RuleAction, type TimeTrigger } from './rule-definition';
import { ruleApplies, stillSo, triggerFires, type ConditionClock, type RuleEvent, type TaskFacts } from './rule-match';
import { checkTime, scheduleDue, type ZonedNow } from './rule-time';
import { daysToDue } from './rule-placeholders';

/**
 * Automatic rules: what runs them. `handle` follows what people do to tasks (started by the task services' hooks
 * after the save, never waited for: it never throws); a rule with a delay is put aside and `runDelayed` does it when
 * its time comes (if the rule still matches); `sweep` checks the time rules and schedules; `test` says what a rule
 * would do to a task, changing nothing. While a rule's actions run, nothing they do starts a rule (no loops).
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
  /** Who started it (they are not told about what they just did); null for the timed check. */
  eventActorId: string | null;
  /** Days overdue / until due / waiting for a time rule; null otherwise. */
  days: number | null;
  /** True: say what would happen, change nothing. */
  dry: boolean;
  /** Today in the company's time zone ('YYYY-MM-DD'), and that zone. */
  today: string;
  timeZone: string;
  /** The company's working days and holidays (date actions that skip days off). */
  calendar: () => Promise<WorkCalendar | null>;
  /** This run's own id (16 Dec 2026): a text an action queues is keyed by it, so one run never texts a person twice. */
  runId?: string;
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

/** A rule's run put off by its delay. */
export interface DelayedRun {
  ruleId: string;
  taskId: string;
  actorId: string | null;
  runAt: Date;
  createdAt: Date;
}

export interface EngineStore {
  get(id: string): Promise<Rule | null>;
  /** The switched-on rules of these companies, in their order. */
  enabledFor(companyIds: string[]): Promise<Rule[]>;
  /** Every switched-on time rule. */
  enabledTimeRules(): Promise<Rule[]>;
  /** Keep what a run did, and count it on the rule. */
  recordRun(ruleId: string, run: RuleRunRecord, at: Date): Promise<void>;
  /** Claim "this time rule acted on this task for this key"; false when it already had. */
  claimFire(ruleId: string, taskId: string, fireKey: string): Promise<boolean>;
  releaseFire(ruleId: string, taskId: string, fireKey: string): Promise<void>;
  /** Put a rule's run off until `runAt`; false when this rule already waits on this task (the first one stands). */
  delay(run: Omit<DelayedRun, 'createdAt'>, at: Date): Promise<boolean>;
  /** Delayed runs whose time has come (oldest first). */
  dueDelays(now: Date, limit: number): Promise<DelayedRun[]>;
  /** Take a delayed run out; false when another check already took it. */
  takeDelay(ruleId: string, taskId: string): Promise<boolean>;
}

/** What the timed check needs of a candidate task. */
export type CandidateNeed = 'due' | 'start' | 'activity' | 'approval' | 'open';

export interface EngineFacts {
  task(taskId: string): Promise<TaskFacts | null>;
  /** Open tasks in the company's open projects (the chosen ones when given) that have what the trigger reads. */
  timeCandidates(companyId: string, projectIds: string[] | null, need: CandidateNeed): Promise<TaskFacts[]>;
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
  /** A delayed rule: when it would do it ("2 hours later"). */
  later?: string | null;
}

/**
 * What {days} is for a run (17 Dec 2026): the time rule's own count when it has one (overdue by, due in, no update for,
 * waiting); otherwise the days to — or past — the task's due date in company time; null when it has no due date.
 */
export function placeholderDays(ctx: Pick<ActionContext, 'days' | 'today' | 'timeZone'> & { task: Pick<TaskFacts, 'dueDate'> }): number | null {
  if (ctx.days !== null) return ctx.days;
  return daysToDue(ctx.today, ctx.task.dueDate ? dueDayKey(ctx.task.dueDate, ctx.timeZone) : null);
}

export function resultOf(steps: Step[]): RunResult {
  if (steps.every((s) => s.status === 'nothing')) return 'NOTHING';
  if (steps.every((s) => s.status === 'done' || s.status === 'nothing')) return 'DONE';
  if (steps.every((s) => s.status === 'failed')) return 'FAILED';
  return 'PARTLY';
}

const NEEDS: Record<TimeTrigger['type'], CandidateNeed> = { OVERDUE: 'due', DUE_SOON: 'due', START_REACHED: 'start', STALE: 'activity', APPROVAL_WAITING: 'approval', SCHEDULE: 'open' };
/** Delayed runs done in one check, at most. */
const DELAYS_PER_CHECK = 200;

export function createRuleEngine(deps: RuleEngineDeps) {
  const now = deps.now ?? (() => new Date());
  const zonedNow = (): ZonedNow => {
    const at = now();
    return { today: todayKey(deps.timeZone, at), minutes: zonedClock(at, deps.timeZone).minutes };
  };
  const clock = (): ConditionClock => ({ today: todayKey(deps.timeZone, now()), timeZone: deps.timeZone });

  function context(rule: Rule, task: TaskFacts, eventActorId: string | null, days: number | null, dry: boolean): ActionContext {
    let cal: Promise<WorkCalendar | null> | null = null;
    return { rule, task, eventActorId, days, dry, today: clock().today, timeZone: deps.timeZone, calendar: () => (cal ??= deps.calendarOf(rule.companyId).catch(() => null)), runId: randomUUID() };
  }

  async function runActions(ctx: ActionContext): Promise<Step[]> {
    const { rule, task, dry } = ctx;
    const steps: Step[] = [];
    for (const action of rule.actions) {
      try {
        steps.push(await deps.actions.run(action, ctx));
      } catch (err) {
        if (!dry) deps.onError(`automatic rule “${rule.name}”: an action failed on ${task.key}`, err, { ruleId: rule.id, taskId: task.id, action: action.type });
        steps.push({ status: 'failed', words: failedWords(err) });
      }
    }
    return steps;
  }

  /** Run a rule's actions on a task as the rule, and keep what it did. */
  async function fire(rule: Rule, task: TaskFacts, eventActorId: string | null, days: number | null): Promise<RunResult> {
    // Never as an administrator signed in as someone (the request that started it): the rule's own work.
    return actingAs(null, () =>
      asRule({ id: rule.id, name: rule.name }, async () => {
        const ctx = context(rule, task, eventActorId, days, false);
        const steps = await runActions(ctx);
        const quiet = steps.filter((s) => s.status === 'done' && !s.ownLine).map((s) => s.words);
        if (quiet.length) {
          await deps.actions.historyLine(ctx, quiet).catch((err) => deps.onError(`automatic rule “${rule.name}”: its history line failed`, err, { ruleId: rule.id, taskId: task.id }));
        }
        const result = resultOf(steps);
        const summary = steps.map((s) => s.words).join(' ');
        await deps.store.recordRun(rule.id, { taskId: task.id, taskKey: task.key, result, summary }, now());
        return result;
      }),
    );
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
        if (!ruleApplies(rule, fresh, clock()).match) continue;
        if (rule.delayMinutes) {
          const at = now();
          await deps.store
            .delay({ ruleId: rule.id, taskId: task.id, actorId: event.actorId ?? null, runAt: new Date(at.getTime() + rule.delayMinutes * 60_000) }, at)
            .catch((err) => deps.onError(`automatic rule “${rule.name}”: putting its run off failed on ${task.key}`, err, { ruleId: rule.id, taskId: task.id }));
          continue;
        }
        await fire(rule, fresh, event.actorId ?? null, null).catch((err) => deps.onError(`automatic rule “${rule.name}” failed on ${task.key}`, err, { ruleId: rule.id, taskId: task.id }));
      }
    } catch (err) {
      deps.onError('automatic rules: reading the rules for a task change failed', err, { taskId: event.taskId, event: event.type });
    }
  }

  /** Delayed runs whose time has come: each runs if the rule (still on) still matches, else it is noted as cancelled. */
  async function runDelayed(): Promise<{ ran: number; cancelled: number }> {
    let ran = 0;
    let cancelled = 0;
    for (const d of await deps.store.dueDelays(now(), DELAYS_PER_CHECK)) {
      try {
        if (!(await deps.store.takeDelay(d.ruleId, d.taskId))) continue;
        const rule = await deps.store.get(d.ruleId);
        if (!rule || !rule.enabled) continue;
        const task = await deps.facts.task(d.taskId);
        if (!task) continue;
        const verdict = ruleApplies(rule, task, clock());
        const still = verdict.match ? stillSo(rule.trigger, task) : verdict;
        if (!still.match) {
          cancelled++;
          await deps.store.recordRun(rule.id, { taskId: task.id, taskKey: task.key, result: 'NOTHING', summary: `Cancelled after waiting ${delayWords(rule.delayMinutes ?? 0) || 'a while'}: ${still.reason}` }, now());
          continue;
        }
        await fire(rule, task, d.actorId, null);
        ran++;
      } catch (err) {
        deps.onError('automatic rules: a delayed run failed', err, { ruleId: d.ruleId, taskId: d.taskId });
      }
    }
    return { ran, cancelled };
  }

  /** The time rules (overdue, due soon, start date, no update, waiting for approval, schedules). */
  async function sweep(): Promise<{ rules: number; fired: number }> {
    const rules = await deps.store.enabledTimeRules();
    const zoned = zonedNow();
    const conditionClock = clock();
    let fired = 0;
    for (const rule of rules) {
      if (!isTimeTrigger(rule.trigger)) continue;
      const trigger = rule.trigger;
      try {
        // A schedule whose day or time hasn't come does nothing at all.
        if (trigger.type === 'SCHEDULE' && !scheduleDue(trigger, zoned).fires) continue;
        const calendar = trigger.type === 'OVERDUE' && trigger.workingDays ? await deps.calendarOf(rule.companyId) : null;
        let candidates = await deps.facts.timeCandidates(rule.companyId, rule.projectIds, NEEDS[trigger.type]);
        if (trigger.type === 'SCHEDULE') candidates = [...candidates].sort((a, b) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity));
        let acted = 0;
        for (const task of candidates) {
          if (trigger.type === 'SCHEDULE' && acted >= SCHEDULE_MAX_TASKS) break;
          if (!ruleApplies(rule, task, conditionClock).match) continue;
          const t = checkTime(trigger, task, zoned, deps.timeZone, calendar);
          if (!t.fires || !t.fireKey) continue;
          if (!(await deps.store.claimFire(rule.id, task.id, t.fireKey))) continue;
          acted++;
          const result = await fire(rule, task, null, t.days).catch((err) => {
            deps.onError(`automatic rule “${rule.name}” failed on ${task.key}`, err, { ruleId: rule.id, taskId: task.id });
            return 'FAILED' as const;
          });
          // Nothing done at all: tried again at the next check.
          if (result === 'FAILED') await deps.store.releaseFire(rule.id, task.id, t.fireKey).catch(() => undefined);
          else fired++;
        }
      } catch (err) {
        deps.onError(`automatic rule “${rule.name}”: the timed check failed`, err, { ruleId: rule.id });
      }
    }
    return { rules: rules.length, fired };
  }

  /** What `rule` would do to the task now (changing nothing). A schedule is tried as if its time had come. */
  async function test(rule: Rule, taskId: string): Promise<TestResult> {
    const task = await deps.facts.task(taskId);
    if (!task) throw new NotFoundError(RULE_WORDS.taskNotFound);
    const head = { id: task.id, key: task.key, title: task.title };
    const verdict = ruleApplies(rule, task, clock());
    if (!verdict.match) return { matches: false, reason: verdict.reason, task: head, steps: [] };
    let days: number | null = null;
    if (isTimeTrigger(rule.trigger) && rule.trigger.type !== 'SCHEDULE') {
      const calendar = rule.trigger.type === 'OVERDUE' && rule.trigger.workingDays ? await deps.calendarOf(rule.companyId) : null;
      const t = checkTime(rule.trigger, task, zonedNow(), deps.timeZone, calendar);
      if (!t.fires) return { matches: false, reason: t.reason, task: head, steps: [] };
      days = t.days;
    }
    const steps = await runActions(context(rule, task, null, days, true));
    return { matches: true, reason: null, task: head, steps: steps.map((s) => ({ words: s.words, status: s.status })), later: rule.delayMinutes ? `${delayWords(rule.delayMinutes)} later` : null };
  }

  return { handle, sweep, runDelayed, test };
}

/** A failed action in words: the app's own plain message (a 4xx problem), else a general line. */
function failedWords(err: unknown): string {
  const e = err as { status?: number; message?: string };
  if (e && typeof e.message === 'string' && e.message && typeof e.status === 'number' && e.status < 500) return `Couldn’t do one of the actions: ${e.message}`;
  return 'Couldn’t do one of the actions.';
}

export type RuleEngine = ReturnType<typeof createRuleEngine>;
