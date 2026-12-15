import { randomUUID } from 'node:crypto';
import { isTimeTrigger, RUNS_KEPT, type Rule, type RuleInput } from './rule-definition';
import type { DelayedRun, EngineStore, RuleRunRecord, RunResult } from './rule-engine';

/** A run as the Run history shows it. */
export interface RuleRun extends RuleRunRecord {
  id: string;
  createdAt: Date;
}

/** The Run history's filters: a result, words in the task number or what it did, and a time span. */
export interface RunFilter {
  result?: RunResult | null;
  q?: string | null;
  from?: Date | null;
  to?: Date | null;
}

/** How many runs a rule made since each moment (the cards' "last 7 / 30 days"). */
export interface RunCounts {
  week: number;
  month: number;
}

export type RuleData = Omit<RuleInput, 'companyId'>;

/** Automatic rules' storage: the rules, their runs, the time rules' "already acted" marks and the delayed runs. */
export interface RuleStore extends EngineStore {
  /** A company's rules (all companies: null) in their order. */
  list(companyId: string | null): Promise<Rule[]>;
  count(companyId: string): Promise<number>;
  create(companyId: string, data: RuleData, actorId: string): Promise<Rule>;
  update(id: string, data: Partial<RuleData>, actorId: string): Promise<Rule>;
  remove(id: string): Promise<void>;
  /** Put a company's rules in this order (every one of its rules, each once). */
  reorder(companyId: string, ids: string[]): Promise<void>;
  runs(ruleId: string, filter?: RunFilter, limit?: number): Promise<RuleRun[]>;
  /** Runs since `week` and since `month`, per rule. */
  runCounts(ruleIds: string[], week: Date, month: Date): Promise<Map<string, RunCounts>>;
}

const matchesRun = (r: RuleRun, f: RunFilter = {}) => {
  if (f.result && r.result !== f.result) return false;
  if (f.from && r.createdAt < f.from) return false;
  if (f.to && r.createdAt > f.to) return false;
  if (f.q) {
    const q = f.q.toLowerCase();
    if (!(r.taskKey ?? '').toLowerCase().includes(q) && !r.summary.toLowerCase().includes(q)) return false;
  }
  return true;
};
const ordered = (a: Rule, b: Rule) => a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);

/** In memory (tests). */
export function createMemoryRuleStore(now: () => Date = () => new Date()): RuleStore & { all: Rule[]; runRows: (RuleRun & { ruleId: string })[]; fires: Set<string>; delays: DelayedRun[] } {
  const all: Rule[] = [];
  const runRows: (RuleRun & { ruleId: string })[] = [];
  const fires = new Set<string>();
  const delays: DelayedRun[] = [];
  const clone = (r: Rule): Rule => JSON.parse(JSON.stringify(r), (k, v) => (['createdAt', 'updatedAt', 'lastRunAt'].includes(k) && typeof v === 'string' ? new Date(v) : v)) as Rule;
  const find = (id: string) => all.find((r) => r.id === id);
  const newest = (ruleId: string) => runRows.filter((r) => r.ruleId === ruleId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return {
    all,
    runRows,
    fires,
    delays,
    async list(companyId) {
      return all.filter((r) => !companyId || r.companyId === companyId).sort(ordered).map(clone);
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
      const position = Math.max(0, ...all.filter((r) => r.companyId === companyId).map((r) => r.position + 1));
      const r: Rule = { id: randomUUID(), companyId, ...data, position, createdById: actorId, updatedById: null, lastRunAt: null, runCount: 0, createdAt: at, updatedAt: at };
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
    async reorder(companyId, ids) {
      ids.forEach((id, position) => {
        const r = find(id);
        if (r && r.companyId === companyId) r.position = position;
      });
    },
    async runs(ruleId, filter, limit = RUNS_KEPT) {
      return newest(ruleId)
        .filter((r) => matchesRun(r, filter))
        .slice(0, limit)
        .map(({ ruleId: _r, ...run }) => run);
    },
    async runCounts(ruleIds, week, month) {
      const out = new Map<string, RunCounts>();
      for (const id of ruleIds) {
        const mine = runRows.filter((r) => r.ruleId === id);
        out.set(id, { week: mine.filter((r) => r.createdAt >= week).length, month: mine.filter((r) => r.createdAt >= month).length });
      }
      return out;
    },
    async enabledFor(companyIds) {
      return all.filter((r) => r.enabled && companyIds.includes(r.companyId)).sort(ordered).map(clone);
    },
    async enabledTimeRules() {
      return all.filter((r) => r.enabled && isTimeTrigger(r.trigger)).sort(ordered).map(clone);
    },
    async recordRun(ruleId, run, at) {
      runRows.push({ id: randomUUID(), ruleId, ...run, createdAt: at });
      for (const old of newest(ruleId).slice(RUNS_KEPT)) runRows.splice(runRows.indexOf(old), 1);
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
    async delay(run, at) {
      if (delays.some((d) => d.ruleId === run.ruleId && d.taskId === run.taskId)) return false;
      delays.push({ ...run, createdAt: at });
      return true;
    },
    async dueDelays(at, limit) {
      return delays.filter((d) => d.runAt <= at).sort((a, b) => a.runAt.getTime() - b.runAt.getTime()).slice(0, limit);
    },
    async takeDelay(ruleId, taskId) {
      const i = delays.findIndex((d) => d.ruleId === ruleId && d.taskId === taskId);
      if (i < 0) return false;
      delays.splice(i, 1);
      return true;
    },
  };
}
