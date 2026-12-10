import type { PrismaClient } from '@prisma/client';
import { todayKey } from '../../lib/due-date';
import type { AiDailyUsageStore } from './ai-limits';

/**
 * 1.34.1 (review 7 Dec 2026, row 60; owner 10 Dec 2026: "Exact count"): each person's AI requests per company-local
 * day, in the database (ai_usage_days) instead of the server's memory — a restart no longer resets anyone's daily
 * limit, and two server processes share one count. Raw, parameterised SQL (the table is in schema.prisma, but the
 * shared Prisma client is not regenerated for it); every statement works on MySQL 8 and MariaDB 11.8.
 *
 * Counting is race-safe: the day's row is made first (an existing one is left as it is), then ONE conditional
 * UPDATE raises it only while it is under the limit. InnoDB re-reads the row under its lock, so of two requests at
 * once with one left, exactly one changes the row (affected rows 1) and the other sees the limit (0).
 * A database that cannot be reached throws, as every other database error does: the request fails, it is never let
 * through uncounted.
 */
export function createPrismaAiUsageStore(prisma: PrismaClient): AiDailyUsageStore {
  return {
    async used(userId, day) {
      const rows = await prisma.$queryRaw<Array<{ count: number | bigint }>>`
        SELECT \`count\` FROM ai_usage_days WHERE userId = ${userId} AND \`day\` = ${day}`;
      return rows[0] ? Number(rows[0].count) : 0;
    },
    async take(userId, day, limit) {
      // Not INSERT IGNORE: that would hide a missing person (foreign key) as "limit reached".
      await prisma.$executeRaw`
        INSERT INTO ai_usage_days (userId, \`day\`, \`count\`, updatedAt) VALUES (${userId}, ${day}, 0, UTC_TIMESTAMP(3))
        ON DUPLICATE KEY UPDATE userId = userId`;
      const changed = await prisma.$executeRaw`
        UPDATE ai_usage_days SET \`count\` = \`count\` + 1, updatedAt = UTC_TIMESTAMP(3)
        WHERE userId = ${userId} AND \`day\` = ${day} AND \`count\` < ${limit}`;
      return changed === 1;
    },
  };
}

/** How many days of counts are kept (the limit needs today's only; a month and a bit is there to look at). */
export const AI_USAGE_KEEP_DAYS = 35;

/** The daily clean-up (server.ts, on one instance): counts of days more than 35 days before today go. */
export async function pruneAiUsageDays(prisma: PrismaClient, timeZone: string, now: Date = new Date()): Promise<number> {
  const today = todayKey(timeZone, now);
  const cutoff = new Date(Date.parse(`${today}T12:00:00Z`) - AI_USAGE_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return prisma.$executeRaw`DELETE FROM ai_usage_days WHERE \`day\` < ${cutoff}`;
}
