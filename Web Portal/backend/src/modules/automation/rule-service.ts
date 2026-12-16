import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import {
  MAX_RULES_PER_COMPANY,
  peopleOf,
  projectsOf,
  RULE_WORDS,
  ruleInputSchema,
  rulePatchSchema,
  ruleSummary,
  RUNS_SHOWN,
  type Rule,
  type RuleInput,
} from './rule-definition';
import type { RuleEngine, TestResult } from './rule-engine';
import type { RuleRun, RuleStore, RunCounts, RunFilter } from './rule-store';
import { cachedReachFacts, reachDraftSchema, ruleReach, type DraftReach, type ReachFacts, type RuleReach } from './rule-reach';

/**
 * Automatic rules (administrators, and company Managers for their own companies — owner, 15 Dec 2026): list, add,
 * change, switch off, delete, put in order, the run history and "Test on a task".
 * A rule names only its own company's projects and active people; a company has at most 50 rules.
 * A company Manager sees and changes only the rules of the companies they lead (their own ACTIVE companies); any
 * other company's rule is refused (403), and the people a Manager's rule names must belong to the rule's company.
 * Every project a rule names — the projects it covers and a follow-up task's project — must be in the rule's company.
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
  /** Companies' and projects' names (a rule's sentence). */
  scopeNames(companyIds: string[], projectIds: string[]): Promise<{ companies: Map<string, string>; projects: Map<string, string> }>;
  /** The companies this person may manage rules for: null = every company (administrators); a Manager's own companies. */
  companiesLedBy(viewer: RuleViewer): Promise<string[] | null>;
  /** Of these people, those who belong to the company. */
  peopleInCompany(companyId: string, userIds: string[]): Promise<string[]>;
  /** Send SMS / WhatsApp (16 Dec 2026): texts from rules can go now (left out: they can't). */
  textsOn?(): Promise<boolean>;
}

export interface RuleView extends Rule {
  /** The rule in one sentence. */
  summary: string;
  /** Its runs in the last 7 and 30 days. */
  counts: RunCounts;
}

export interface RuleAudit {
  (entry: { actorId: string; action: string; ruleId: string; oldValue?: unknown; newValue?: unknown }): Promise<void>;
}

export interface RuleServiceDeps {
  store: RuleStore;
  lookups: RuleLookups;
  engine: Pick<RuleEngine, 'test'>;
  audit?: RuleAudit;
  now?: () => Date;
  /** A rule's reach (17 Dec 2026): left out, every reach is empty. */
  reach?: ReachFacts;
}

const auditShape = (r: Rule) => ({ name: r.name, enabled: r.enabled, companyId: r.companyId, projectIds: r.projectIds, trigger: r.trigger, conditions: r.conditions, actions: r.actions, delayMinutes: r.delayMinutes });
const DAY = 24 * 60 * 60 * 1000;

export function createRuleService({ store, lookups, engine, audit, now = () => new Date(), reach: reachFacts }: RuleServiceDeps) {
  async function views(rules: Rule[]): Promise<RuleView[]> {
    const names = await lookups.names([...new Set(rules.flatMap((r) => peopleOf(r)))]);
    const scope = await lookups.scopeNames([...new Set(rules.map((r) => r.companyId))], [...new Set(rules.flatMap((r) => [...(r.projectIds ?? []), ...projectsOf(r)]))]);
    const at = now();
    const counts = await store.runCounts(
      rules.map((r) => r.id),
      new Date(at.getTime() - 7 * DAY),
      new Date(at.getTime() - 30 * DAY),
    );
    const projectName = (id: string) => scope.projects.get(id) ?? 'a project no longer there';
    return rules.map((r) => ({
      ...r,
      summary: ruleSummary(r, (id) => names.get(id) ?? 'someone no longer here', { company: scope.companies.get(r.companyId) ?? null, projects: r.projectIds?.map(projectName) ?? null }, projectName),
      counts: counts.get(r.id) ?? { week: 0, month: 0 },
    }));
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
    const projects = [...new Set([...(r.projectIds ?? []), ...projectsOf(r)])];
    if (projects.length) {
      const inIt = new Set(await lookups.projectsInCompany(companyId, projects));
      if (projects.some((p) => !inIt.has(p))) throw new ValidationError(RULE_WORDS.projectNotInCompany);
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

  /** A rule with "Send SMS / WhatsApp" is saved only while texts can go (a plain refusal otherwise). */
  async function textsAllowed(actions: RuleInput['actions'] | undefined): Promise<void> {
    if (!actions?.some((a) => a.type === 'SEND_TEXT')) return;
    if (!(lookups.textsOn && (await lookups.textsOn()))) throw new ValidationError(RULE_WORDS.textsOff);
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
    await textsAllowed(input.actions);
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
    // The whole rule as it will be passes the same checks as a new one (a delay with a time "When", for one).
    ruleInputSchema.parse({ companyId: next.companyId, name: next.name, enabled: next.enabled, projectIds: next.projectIds, trigger: next.trigger, conditions: next.conditions, actions: next.actions, delayMinutes: next.delayMinutes });
    await check(before.companyId, next, led);
    // Only when the actions are saved: switching a rule on or off, or renaming it, still works while texts are off.
    await textsAllowed(patch.actions);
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

  /** Put a company's rules in this order: every one of its rules, each once (else someone changed them meanwhile). */
  async function reorder(companyId: string, ids: string[], viewer: RuleViewer): Promise<RuleView[]> {
    await mayManage(viewer, companyId);
    const rules = await store.list(companyId);
    const have = new Set(rules.map((r) => r.id));
    if (ids.length !== rules.length || new Set(ids).size !== ids.length || ids.some((x) => !have.has(x))) throw new ConflictError(RULE_WORDS.orderMismatch, 'RULES_CHANGED');
    await store.reorder(companyId, ids);
    await audit?.({ actorId: viewer.id, action: 'automation.rule.reorder', ruleId: companyId, oldValue: rules.map((r) => r.name), newValue: ids.map((x) => rules.find((r) => r.id === x)!.name) });
    return views(await store.list(companyId));
  }

  async function runs(id: string, viewer: RuleViewer, filter: RunFilter = {}, limit = RUNS_SHOWN): Promise<RuleRun[]> {
    await mayManage(viewer, (await mustGet(id)).companyId);
    return store.runs(id, filter, limit);
  }

  /** A rule (checked like `runs`) — the export names it. */
  async function one(id: string, viewer: RuleViewer): Promise<Rule> {
    const r = await mustGet(id);
    await mayManage(viewer, r.companyId);
    return r;
  }

  /** "Test on a task": the rule as it is in the form (saved or not), on the task with this number. */
  async function test(body: unknown, taskKey: string, viewer: RuleViewer): Promise<TestResult> {
    const input = ruleInputSchema.parse(body);
    const led = await mayManage(viewer, input.companyId);
    await check(input.companyId, input, led);
    const taskId = await lookups.taskIdByKey(taskKey.trim().toUpperCase());
    if (!taskId) throw new NotFoundError(RULE_WORDS.taskNotFound);
    const at = new Date();
    const rule: Rule = { id: 'test', ...input, enabled: true, position: 0, createdById: '', updatedById: null, lastRunAt: null, runCount: 0, createdAt: at, updatedAt: at };
    return engine.test(rule, taskId);
  }

  /** A rule's reach as the form has it (owner, 17 Dec 2026): checked like a new rule of that company. */
  async function reach(body: unknown, viewer: RuleViewer): Promise<DraftReach> {
    const draft = reachDraftSchema.parse(body);
    await mayManage(viewer, draft.companyId);
    if (!reachFacts) return { projects: 0, companyWide: draft.projectIds === null, people: 0, contacts: 0, tells: false, emails: false, sample: null };
    return ruleReach(draft, reachFacts);
  }

  /** Every rule's reach in a company (the rules list), by rule id; shared facts are read once. */
  async function reachAll(companyId: string, viewer: RuleViewer): Promise<Record<string, RuleReach>> {
    await mayManage(viewer, companyId);
    const out: Record<string, RuleReach> = {};
    if (!reachFacts) return out;
    const facts = cachedReachFacts(reachFacts);
    for (const r of await store.list(companyId)) out[r.id] = await ruleReach({ companyId: r.companyId, projectIds: r.projectIds, actions: r.actions }, facts, false);
    return out;
  }

  return { scope, list, create, update, remove, reorder, runs, one, test, reach, reachAll };
}

export type RuleService = ReturnType<typeof createRuleService>;
