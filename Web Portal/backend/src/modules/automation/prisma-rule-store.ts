import { Prisma, type PrismaClient } from '@prisma/client';
import { actionSchema, conditionsSchema, RUNS_KEPT, triggerSchema, type Rule } from './rule-definition';
import type { RuleStore } from './rule-store';
import type { RunResult } from './rule-engine';

type Row = Prisma.AutomationRuleGetPayload<object>;

const ids = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);

function toRule(r: Row): Rule {
  return {
    id: r.id,
    companyId: r.companyId,
    name: r.name,
    enabled: r.enabled,
    projectIds: ids(r.projectIds),
    trigger: triggerSchema.parse(r.trigger),
    conditions: conditionsSchema.parse(r.conditions ?? {}),
    actions: (Array.isArray(r.actions) ? r.actions : []).map((a) => actionSchema.parse(a)),
    createdById: r.createdById,
    updatedById: r.updatedById,
    lastRunAt: r.lastRunAt,
    runCount: r.runCount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

const TIME = new Set(['OVERDUE', 'DUE_SOON']);
const json = (v: unknown) => v as Prisma.InputJsonValue;

export function createPrismaRuleStore(prisma: PrismaClient): RuleStore {
  return {
    async list(companyId) {
      return (await prisma.automationRule.findMany({ where: companyId ? { companyId } : {}, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(toRule);
    },
    async get(id) {
      const r = await prisma.automationRule.findUnique({ where: { id } });
      return r ? toRule(r) : null;
    },
    count(companyId) {
      return prisma.automationRule.count({ where: { companyId } });
    },
    async create(companyId, data, actorId) {
      return toRule(
        await prisma.automationRule.create({
          data: {
            companyId,
            name: data.name,
            enabled: data.enabled,
            projectIds: data.projectIds === null ? undefined : json(data.projectIds),
            trigger: json(data.trigger),
            conditions: json(data.conditions),
            actions: json(data.actions),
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
            ...(data.projectIds !== undefined ? { projectIds: data.projectIds === null ? Prisma.DbNull : json(data.projectIds) } : {}),
            ...(data.trigger !== undefined ? { trigger: json(data.trigger) } : {}),
            ...(data.conditions !== undefined ? { conditions: json(data.conditions) } : {}),
            ...(data.actions !== undefined ? { actions: json(data.actions) } : {}),
            updatedById: actorId,
          },
        }),
      );
    },
    async remove(id) {
      await prisma.automationRule.deleteMany({ where: { id } });
    },
    async runs(ruleId) {
      const rows = await prisma.automationRuleRun.findMany({ where: { ruleId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: RUNS_KEPT });
      return rows.map((r) => ({ id: r.id, taskId: r.taskId, taskKey: r.taskKey, result: r.result as RunResult, summary: r.summary, createdAt: r.createdAt }));
    },
    async enabledFor(companyIds) {
      if (companyIds.length === 0) return [];
      return (await prisma.automationRule.findMany({ where: { enabled: true, companyId: { in: companyIds } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(toRule);
    },
    async enabledTimeRules() {
      return (await prisma.automationRule.findMany({ where: { enabled: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(toRule).filter((r) => TIME.has(r.trigger.type));
    },
    async recordRun(ruleId, run, at) {
      await prisma.automationRuleRun.create({ data: { ruleId, taskId: run.taskId, taskKey: run.taskKey?.slice(0, 40) ?? null, result: run.result, summary: run.summary, createdAt: at } });
      await prisma.automationRule.updateMany({ where: { id: ruleId }, data: { lastRunAt: at, runCount: { increment: 1 } } });
      // Keep the newest RUNS_KEPT.
      const old = await prisma.automationRuleRun.findMany({ where: { ruleId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: RUNS_KEPT, select: { id: true } });
      if (old.length) await prisma.automationRuleRun.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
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
  };
}
