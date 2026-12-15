import { Prisma, type PrismaClient } from '@prisma/client';
import { actionSchema, conditionsSchema, isTimeTrigger, RUNS_KEPT, triggerSchema, type Rule } from './rule-definition';
import type { RuleStore, RunCounts } from './rule-store';
import type { RunResult } from './rule-engine';

type Row = Prisma.AutomationRuleGetPayload<object>;

const ids = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);
// MariaDB keeps JSON as text: it may come back as a string.
const json = (v: unknown): unknown => {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

function toRule(r: Row): Rule {
  const actions = json(r.actions);
  return {
    id: r.id,
    companyId: r.companyId,
    name: r.name,
    enabled: r.enabled,
    projectIds: ids(json(r.projectIds)),
    trigger: triggerSchema.parse(json(r.trigger)),
    conditions: conditionsSchema.parse(json(r.conditions) ?? {}),
    actions: (Array.isArray(actions) ? actions : []).map((a) => actionSchema.parse(a)),
    delayMinutes: r.delayMinutes ?? null,
    position: r.position,
    createdById: r.createdById,
    updatedById: r.updatedById,
    lastRunAt: r.lastRunAt,
    runCount: r.runCount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

const asJson = (v: unknown) => v as Prisma.InputJsonValue;
const ORDER = [{ position: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }];

export function createPrismaRuleStore(prisma: PrismaClient): RuleStore {
  return {
    async list(companyId) {
      return (await prisma.automationRule.findMany({ where: companyId ? { companyId } : {}, orderBy: ORDER })).map(toRule);
    },
    async get(id) {
      const r = await prisma.automationRule.findUnique({ where: { id } });
      return r ? toRule(r) : null;
    },
    count(companyId) {
      return prisma.automationRule.count({ where: { companyId } });
    },
    async create(companyId, data, actorId) {
      // A new rule goes last in its company's list.
      const last = await prisma.automationRule.aggregate({ where: { companyId }, _max: { position: true } });
      return toRule(
        await prisma.automationRule.create({
          data: {
            companyId,
            name: data.name,
            enabled: data.enabled,
            projectIds: data.projectIds === null ? undefined : asJson(data.projectIds),
            trigger: asJson(data.trigger),
            conditions: asJson(data.conditions),
            actions: asJson(data.actions),
            delayMinutes: data.delayMinutes ?? null,
            position: last._max.position === null ? 0 : last._max.position + 1,
            createdById: actorId,
          },
        }),
      );
    },
    async update(id, data, actorId) {
      return toRule(
        await prisma.automationRule.update({
          where: { id },
          data: {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
            ...(data.projectIds !== undefined ? { projectIds: data.projectIds === null ? Prisma.DbNull : asJson(data.projectIds) } : {}),
            ...(data.trigger !== undefined ? { trigger: asJson(data.trigger) } : {}),
            ...(data.conditions !== undefined ? { conditions: asJson(data.conditions) } : {}),
            ...(data.actions !== undefined ? { actions: asJson(data.actions) } : {}),
            ...(data.delayMinutes !== undefined ? { delayMinutes: data.delayMinutes } : {}),
            updatedById: actorId,
          },
        }),
      );
    },
    async remove(id) {
      await prisma.automationRule.deleteMany({ where: { id } });
    },
    async reorder(companyId, order) {
      await prisma.$transaction(order.map((id, position) => prisma.automationRule.updateMany({ where: { id, companyId }, data: { position } })));
    },
    async runs(ruleId, filter = {}, limit = RUNS_KEPT) {
      const rows = await prisma.automationRuleRun.findMany({
        where: {
          ruleId,
          ...(filter.result ? { result: filter.result } : {}),
          ...(filter.from || filter.to ? { createdAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) } } : {}),
          ...(filter.q ? { OR: [{ taskKey: { contains: filter.q } }, { summary: { contains: filter.q } }] } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });
      return rows.map((r) => ({ id: r.id, taskId: r.taskId, taskKey: r.taskKey, result: r.result as RunResult, summary: r.summary, createdAt: r.createdAt }));
    },
    async runCounts(ruleIds, week, month) {
      const out = new Map<string, RunCounts>(ruleIds.map((id) => [id, { week: 0, month: 0 }]));
      if (ruleIds.length === 0) return out;
      const [w, m] = await Promise.all([
        prisma.automationRuleRun.groupBy({ by: ['ruleId'], where: { ruleId: { in: ruleIds }, createdAt: { gte: week } }, _count: { _all: true } }),
        prisma.automationRuleRun.groupBy({ by: ['ruleId'], where: { ruleId: { in: ruleIds }, createdAt: { gte: month } }, _count: { _all: true } }),
      ]);
      for (const g of w) out.get(g.ruleId)!.week = g._count._all;
      for (const g of m) out.get(g.ruleId)!.month = g._count._all;
      return out;
    },
    async enabledFor(companyIds) {
      if (companyIds.length === 0) return [];
      return (await prisma.automationRule.findMany({ where: { enabled: true, companyId: { in: companyIds } }, orderBy: ORDER })).map(toRule);
    },
    async enabledTimeRules() {
      return (await prisma.automationRule.findMany({ where: { enabled: true }, orderBy: ORDER })).map(toRule).filter((r) => isTimeTrigger(r.trigger));
    },
    async recordRun(ruleId, run, at) {
      await prisma.automationRuleRun.create({ data: { ruleId, taskId: run.taskId, taskKey: run.taskKey?.slice(0, 40) ?? null, result: run.result, summary: run.summary, createdAt: at } });
      await prisma.automationRule.updateMany({ where: { id: ruleId }, data: { lastRunAt: at, runCount: { increment: 1 } } });
      // Keep the newest RUNS_KEPT — checked every 25th run, so a busy rule isn't slowed (a few more may wait meanwhile).
      const count = (await prisma.automationRule.findUnique({ where: { id: ruleId }, select: { runCount: true } }))?.runCount ?? 0;
      if (count % 25 === 0) {
        const old = await prisma.automationRuleRun.findMany({ where: { ruleId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: RUNS_KEPT, select: { id: true }, take: 5000 });
        if (old.length) await prisma.automationRuleRun.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
      }
    },
    async claimFire(ruleId, taskId, fireKey) {
      try {
        await prisma.automationRuleFire.create({ data: { ruleId, taskId, fireKey } });
        return true;
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') return false;
        throw err;
      }
    },
    async releaseFire(ruleId, taskId, fireKey) {
      await prisma.automationRuleFire.deleteMany({ where: { ruleId, taskId, fireKey } });
    },
    async delay(run, at) {
      try {
        await prisma.automationRuleDelay.create({ data: { ruleId: run.ruleId, taskId: run.taskId, actorId: run.actorId, runAt: run.runAt, createdAt: at } });
        return true;
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') return false;
        throw err;
      }
    },
    async dueDelays(at, limit) {
      const rows = await prisma.automationRuleDelay.findMany({ where: { runAt: { lte: at } }, orderBy: [{ runAt: 'asc' }], take: limit });
      return rows.map((r) => ({ ruleId: r.ruleId, taskId: r.taskId, actorId: r.actorId, runAt: r.runAt, createdAt: r.createdAt }));
    },
    async takeDelay(ruleId, taskId) {
      return (await prisma.automationRuleDelay.deleteMany({ where: { ruleId, taskId } })).count > 0;
    },
  };
}
