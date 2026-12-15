import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import {
  MAX_RULES_PER_COMPANY,
  peopleOf,
  RULE_WORDS,
  ruleInputSchema,
  rulePatchSchema,
  ruleSummary,
  type Rule,
  type RuleInput,
} from './rule-definition';
import type { RuleEngine, TestResult } from './rule-engine';
import type { RuleRun, RuleStore } from './rule-store';

/**
 * Automatic rules (administrators): list, add, change, switch off, delete, the run history and "Test on a task".
 * A rule names only its own company's projects and active people; a company has at most 50 rules.
 */
export interface RuleLookups {
  /** The company is there and active. */
  companyActive(companyId: string): Promise<boolean>;
  /** Of these projects, those in the company. */
  projectsInCompany(companyId: string, projectIds: string[]): Promise<string[]>;
  /** Of these people, the active staff (never client accounts). */
  activePeople(userIds: string[]): Promise<string[]>;
  /** A task by its number (ACME-12), or null. */
  taskIdByKey(key: string): Promise<string | null>;
  names(userIds: string[]): Promise<Map<string, string>>;
}

export interface RuleView extends Rule {
  /** The rule in one sentence. */
  summary: string;
}

export interface RuleAudit {
  (entry: { actorId: string; action: string; ruleId: string; oldValue?: unknown; newValue?: unknown }): Promise<void>;
}

export interface RuleServiceDeps {
  store: RuleStore;
  lookups: RuleLookups;
  engine: Pick<RuleEngine, 'test'>;
  audit?: RuleAudit;
}

const auditShape = (r: Rule) => ({ name: r.name, enabled: r.enabled, companyId: r.companyId, projectIds: r.projectIds, trigger: r.trigger, conditions: r.conditions, actions: r.actions });

export function createRuleService({ store, lookups, engine, audit }: RuleServiceDeps) {
  async function views(rules: Rule[]): Promise<RuleView[]> {
    const names = await lookups.names([...new Set(rules.flatMap((r) => peopleOf(r)))]);
    return rules.map((r) => ({ ...r, summary: ruleSummary(r, (id) => names.get(id) ?? 'someone no longer here') }));
  }

  async function check(companyId: string, r: Pick<RuleInput, 'projectIds' | 'conditions' | 'actions'>): Promise<void> {
    if (r.projectIds && r.projectIds.length) {
      const inIt = new Set(await lookups.projectsInCompany(companyId, r.projectIds));
      if (r.projectIds.some((p) => !inIt.has(p))) throw new ValidationError(RULE_WORDS.projectNotInCompany);
    }
    const people = peopleOf(r);
    if (people.length) {
      const active = new Set(await lookups.activePeople(people));
      if (people.some((p) => !active.has(p))) throw new ValidationError(RULE_WORDS.personGone);
    }
  }

  async function mustGet(id: string): Promise<Rule> {
    const r = await store.get(id);
    if (!r) throw new NotFoundError(RULE_WORDS.notFound);
    return r;
  }

  async function list(companyId: string | null): Promise<RuleView[]> {
    return views(await store.list(companyId));
  }

  async function create(body: unknown, actorId: string): Promise<RuleView> {
    const input = ruleInputSchema.parse(body);
    if (!(await lookups.companyActive(input.companyId))) throw new ValidationError(RULE_WORDS.noCompany);
    if ((await store.count(input.companyId)) >= MAX_RULES_PER_COMPANY) throw new ConflictError(RULE_WORDS.tooMany, 'TOO_MANY_RULES');
    await check(input.companyId, input);
    const { companyId, ...data } = input;
    const made = await store.create(companyId, { ...data, projectIds: data.projectIds?.length ? data.projectIds : null }, actorId);
    await audit?.({ actorId, action: 'automation.rule.create', ruleId: made.id, newValue: auditShape(made) });
    return (await views([made]))[0]!;
  }

  async function update(id: string, body: unknown, actorId: string): Promise<RuleView> {
    const patch = rulePatchSchema.parse(body);
    const before = await mustGet(id);
    const next = { ...before, ...patch };
    await check(before.companyId, next);
    const saved = await store.update(id, { ...patch, ...(patch.projectIds !== undefined ? { projectIds: patch.projectIds?.length ? patch.projectIds : null } : {}) }, actorId);
    const action = Object.keys(patch).length === 1 && patch.enabled !== undefined ? (patch.enabled ? 'automation.rule.on' : 'automation.rule.off') : 'automation.rule.update';
    await audit?.({ actorId, action, ruleId: id, oldValue: auditShape(before), newValue: auditShape(saved) });
    return (await views([saved]))[0]!;
  }

  async function remove(id: string, actorId: string): Promise<void> {
    const before = await mustGet(id);
    await store.remove(id);
    await audit?.({ actorId, action: 'automation.rule.delete', ruleId: id, oldValue: auditShape(before) });
  }

  async function runs(id: string): Promise<RuleRun[]> {
    await mustGet(id);
    return store.runs(id);
  }

  /** "Test on a task": the rule as it is in the form (saved or not), on the task with this number. */
  async function test(body: unknown, taskKey: string): Promise<TestResult> {
    const input = ruleInputSchema.parse(body);
    await check(input.companyId, input);
    const taskId = await lookups.taskIdByKey(taskKey.trim().toUpperCase());
    if (!taskId) throw new NotFoundError(RULE_WORDS.taskNotFound);
    const now = new Date();
    const rule: Rule = { id: 'test', ...input, enabled: true, createdById: '', updatedById: null, lastRunAt: null, runCount: 0, createdAt: now, updatedAt: now };
    return engine.test(rule, taskId);
  }

  return { list, create, update, remove, runs, test };
}

export type RuleService = ReturnType<typeof createRuleService>;
