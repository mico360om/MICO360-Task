import { randomUUID } from 'node:crypto';
import { RUNS_KEPT, type Rule, type RuleInput } from './rule-definition';
import type { EngineStore, RuleRunRecord } from './rule-engine';

/** A run as the Run history shows it. */
export interface RuleRun extends RuleRunRecord {
  id: string;
  createdAt: Date;
}

export type RuleData = Omit<RuleInput, 'companyId'>;

/** Automatic rules' storage: the rules, their runs and the time rules' "already acted" marks. */
export interface RuleStore extends EngineStore {
  list(companyId: string | null): Promise<Rule[]>;
  get(id: string): Promise<Rule | null>;
  count(companyId: string): Promise<number>;
  create(companyId: string, data: RuleData, actorId: string): Promise<Rule>;
  update(id: string, data: Partial<RuleData>, actorId: string): Promise<Rule>;
  remove(id: string): Promise<void>;
  runs(ruleId: string): Promise<RuleRun[]>;
}

const TIME = new Set(['OVERDUE', 'DUE_SOON']);

/** In memory (tests). */
export function createMemoryRuleStore(now: () => Date = () => new Date()): RuleStore & { all: Rule[]; runRows: (RuleRun & { ruleId: string })[]; fires: Set<string> } {
  const all: Rule[] = [];
  const runRows: (RuleRun & { ruleId: string })[] = [];
  const fires = new Set<string>();
  const clone = (r: Rule): Rule => JSON.parse(JSON.stringify(r), (k, v) => (['createdAt', 'updatedAt', 'lastRunAt'].includes(k) && typeof v === 'string' ? new Date(v) : v)) as Rule;
  const find = (id: string) => all.find((r) => r.id === id);
  return {
    all,
    runRows,
    fires,
    async list(companyId) {
      return all.filter((r) => !companyId || r.companyId === companyId).map(clone);
    },
    async get(id) {
      const r = find(id);
      return r ? clone(r) : null;
    },
    async count(companyId) {
      return all.filter((r) => r.companyId === companyId).length;
    },
    async create(companyId, data, actorId) {
      const at = now();
      const r: Rule = { id: randomUUID(), companyId, ...data, createdById: actorId, updatedById: null, lastRunAt: null, runCount: 0, createdAt: at, updatedAt: at };
      all.push(r);
      return clone(r);
    },
    async update(id, data, actorId) {
      const r = find(id)!;
      Object.assign(r, data, { updatedById: actorId, updatedAt: now() });
      return clone(r);
    },
    async remove(id) {
      const i = all.findIndex((r) => r.id === id);
      if (i >= 0) all.splice(i, 1);
    },
    async runs(ruleId) {
      return runRows.filter((r) => r.ruleId === ruleId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map(({ ruleId: _r, ...run }) => run);
    },
    async enabledFor(companyIds) {
      return all.filter((r) => r.enabled && companyIds.includes(r.companyId)).map(clone);
    },
    async enabledTimeRules() {
      return all.filter((r) => r.enabled && TIME.has(r.trigger.type)).map(clone);
    },
    async recordRun(ruleId, run, at) {
      runRows.push({ id: randomUUID(), ruleId, ...run, createdAt: at });
      const mine = runRows.filter((r) => r.ruleId === ruleId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      for (const old of mine.slice(RUNS_KEPT)) runRows.splice(runRows.indexOf(old), 1);
      const r = find(ruleId);
      if (r) Object.assign(r, { lastRunAt: at, runCount: r.runCount + 1 });
    },
    async claimFire(ruleId, taskId, fireKey) {
      const k = `${ruleId}|${taskId}|${fireKey}`;
      if (fires.has(k)) return false;
      fires.add(k);
      return true;
    },
    async releaseFire(ruleId, taskId, fireKey) {
      fires.delete(`${ruleId}|${taskId}|${fireKey}`);
    },
  };
}
