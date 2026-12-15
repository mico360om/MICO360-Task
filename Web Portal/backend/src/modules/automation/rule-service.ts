import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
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
 * Automatic rules (administrators, and company Managers for their own companies — owner, 15 Dec 2026): list, add,
 * change, switch off, delete, the run history and "Test on a task".
 * A rule names only its own company's projects and active people; a company has at most 50 rules.
 * A company Manager sees and changes only the rules of the companies they lead (their own ACTIVE companies); any
 * other company's rule is refused (403), and the people a Manager's rule names must belong to the rule's company.
 */
/** Who is asking: the signed-in person and their roles. */
export interface RuleViewer {
  id: string;
  roles: readonly string[];
}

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
  /** The companies this person may manage rules for: null = every company (administrators); a Manager's own companies. */
  companiesLedBy(viewer: RuleViewer): Promise<string[] | null>;
  /** Of these people, those who belong to the company. */
  peopleInCompany(companyId: string, userIds: string[]): Promise<string[]>;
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

  /** The companies the person may manage rules for (null = all). */
  async function scope(viewer: RuleViewer): Promise<string[] | null> {
    return lookups.companiesLedBy(viewer);
  }
  /** Refused (403) unless the person may manage this company's rules; answers their scope. */
  async function mayManage(viewer: RuleViewer, companyId: string): Promise<string[] | null> {
    const led = await scope(viewer);
    if (led && !led.includes(companyId)) throw new ForbiddenError(RULE_WORDS.notYourCompany);
    return led;
  }

  async function check(companyId: string, r: Pick<RuleInput, 'projectIds' | 'conditions' | 'actions'>, led: string[] | null = null): Promise<void> {
    if (r.projectIds && r.projectIds.length) {
      const inIt = new Set(await lookups.projectsInCompany(companyId, r.projectIds));
      if (r.projectIds.some((p) => !inIt.has(p))) throw new ValidationError(RULE_WORDS.projectNotInCompany);
    }
    const people = peopleOf(r);
    if (people.length) {
      const active = new Set(await lookups.activePeople(people));
      if (people.some((p) => !active.has(p))) throw new ValidationError(RULE_WORDS.personGone);
      // A company Manager's rule names only people of that company.
      if (led) {
        const inIt = new Set(await lookups.peopleInCompany(companyId, people));
        if (people.some((p) => !inIt.has(p))) throw new ValidationError(RULE_WORDS.personNotInCompany);
      }
    }
  }

  async function mustGet(id: string): Promise<Rule> {
    const r = await store.get(id);
    if (!r) throw new NotFoundError(RULE_WORDS.notFound);
    return r;
  }

  async function list(companyId: string | null, viewer: RuleViewer): Promise<RuleView[]> {
    const led = companyId ? await mayManage(viewer, companyId) : await scope(viewer);
    const rules = await store.list(companyId);
    return views(led ? rules.filter((r) => led.includes(r.companyId)) : rules);
  }

  async function create(body: unknown, viewer: RuleViewer): Promise<RuleView> {
    const actorId = viewer.id;
    const input = ruleInputSchema.parse(body);
    const led = await mayManage(viewer, input.companyId);
    if (!(await lookups.companyActive(input.companyId))) throw new ValidationError(RULE_WORDS.noCompany);
    if ((await store.count(input.companyId)) >= MAX_RULES_PER_COMPANY) throw new ConflictError(RULE_WORDS.tooMany, 'TOO_MANY_RULES');
    await check(input.companyId, input, led);
    const { companyId, ...data } = input;
    const made = await store.create(companyId, { ...data, projectIds: data.projectIds?.length ? data.projectIds : null }, actorId);
    await audit?.({ actorId, action: 'automation.rule.create', ruleId: made.id, newValue: auditShape(made) });
    return (await views([made]))[0]!;
  }

  async function update(id: string, body: unknown, viewer: RuleViewer): Promise<RuleView> {
    const actorId = viewer.id;
    const patch = rulePatchSchema.parse(body);
    const before = await mustGet(id);
    const led = await mayManage(viewer, before.companyId);
    const next = { ...before, ...patch };
    await check(before.companyId, next, led);
    const saved = await store.update(id, { ...patch, ...(patch.projectIds !== undefined ? { projectIds: patch.projectIds?.length ? patch.projectIds : null } : {}) }, actorId);
    const action = Object.keys(patch).length === 1 && patch.enabled !== undefined ? (patch.enabled ? 'automation.rule.on' : 'automation.rule.off') : 'automation.rule.update';
    await audit?.({ actorId, action, ruleId: id, oldValue: auditShape(before), newValue: auditShape(saved) });
    return (await views([saved]))[0]!;
  }

  async function remove(id: string, viewer: RuleViewer): Promise<void> {
    const actorId = viewer.id;
    const before = await mustGet(id);
    await mayManage(viewer, before.companyId);
    await store.remove(id);
    await audit?.({ actorId, action: 'automation.rule.delete', ruleId: id, oldValue: auditShape(before) });
  }

  async function runs(id: string, viewer: RuleViewer): Promise<RuleRun[]> {
    await mayManage(viewer, (await mustGet(id)).companyId);
    return store.runs(id);
  }

  /** "Test on a task": the rule as it is in the form (saved or not), on the task with this number. */
  async function test(body: unknown, taskKey: string, viewer: RuleViewer): Promise<TestResult> {
    const input = ruleInputSchema.parse(body);
    const led = await mayManage(viewer, input.companyId);
    await check(input.companyId, input, led);
    const taskId = await lookups.taskIdByKey(taskKey.trim().toUpperCase());
    if (!taskId) throw new NotFoundError(RULE_WORDS.taskNotFound);
    const now = new Date();
    const rule: Rule = { id: 'test', ...input, enabled: true, createdById: '', updatedById: null, lastRunAt: null, runCount: 0, createdAt: now, updatedAt: now };
    return engine.test(rule, taskId);
  }

  return { scope, list, create, update, remove, runs, test };
}

export type RuleService = ReturnType<typeof createRuleService>;
