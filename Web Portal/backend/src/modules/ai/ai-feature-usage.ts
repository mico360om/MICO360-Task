import type { PrismaClient } from '@prisma/client';
import { shiftDayKey, todayKey } from '../../lib/due-date';

/**
 * Usage by feature (owner, 24 Dec 2026): how often each AI feature called which model, how often the call failed and
 * how long it took — per company-local day. No names and no text: only counts. Raw, parameterised SQL, one row's
 * counts raised in one statement, so two servers share them.
 */
/** An answer that took longer than this is counted as slow. */
export const AI_SLOW_MS = 30_000;
/** Days of counts kept (and the longest period the page shows). */
export const AI_FEATURE_KEEP_DAYS = 90;

export interface AiCallFact {
  feature: string;
  model: string;
  ms: number;
  ok: boolean;
}
export interface AiFeatureUsageRow {
  feature: string;
  model: string;
  calls: number;
  failures: number;
  slow: number;
  averageMs: number;
}
export interface AiFeatureUsage {
  record(fact: AiCallFact): Promise<void>;
  /** The last `days` days (today included), a row per feature and model. */
  read(days: number): Promise<{ from: string; to: string; rows: AiFeatureUsageRow[] }>;
  prune(): Promise<number>;
}

export function createPrismaAiFeatureUsage(prisma: PrismaClient, timeZone: string, now: () => Date = () => new Date()): AiFeatureUsage {
  return {
    async record({ feature, model, ms, ok }) {
      const day = todayKey(timeZone, now());
      const took = Math.max(0, Math.round(ms));
      const failed = ok ? 0 : 1;
      const slow = ok && took > AI_SLOW_MS ? 1 : 0;
      await prisma.$executeRaw`
        INSERT INTO ai_feature_days (\`day\`, feature, \`model\`, calls, failures, slow, totalMs, updatedAt)
        VALUES (${day}, ${feature.slice(0, 40)}, ${model.slice(0, 191)}, 1, ${failed}, ${slow}, ${took}, UTC_TIMESTAMP(3))
        ON DUPLICATE KEY UPDATE calls = calls + 1, failures = failures + ${failed}, slow = slow + ${slow}, totalMs = totalMs + ${took}, updatedAt = UTC_TIMESTAMP(3)`;
    },
    async read(days) {
      const to = todayKey(timeZone, now());
      const from = shiftDayKey(to, -(Math.min(AI_FEATURE_KEEP_DAYS, Math.max(1, Math.round(days))) - 1));
      const rows = await prisma.$queryRaw<Array<{ feature: string; model: string; calls: unknown; failures: unknown; slow: unknown; ms: unknown }>>`
        SELECT feature, \`model\`, SUM(calls) AS calls, SUM(failures) AS failures, SUM(slow) AS slow, SUM(totalMs) AS ms
        FROM ai_feature_days WHERE \`day\` BETWEEN ${from} AND ${to} GROUP BY feature, \`model\``;
      return {
        from,
        to,
        rows: rows
          .map((r) => ({ feature: r.feature, model: r.model, calls: Number(r.calls), failures: Number(r.failures), slow: Number(r.slow), averageMs: Math.round(Number(r.ms) / Math.max(1, Number(r.calls))) }))
          .sort((a, b) => b.calls - a.calls || a.feature.localeCompare(b.feature)),
      };
    },
    async prune() {
      const before = shiftDayKey(todayKey(timeZone, now()), -AI_FEATURE_KEEP_DAYS);
      return prisma.$executeRaw`DELETE FROM ai_feature_days WHERE \`day\` < ${before}`;
    },
  };
}
