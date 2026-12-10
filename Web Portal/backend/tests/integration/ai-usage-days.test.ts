import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createAiUsageLimiter } from '../../src/modules/ai/ai-limits';
import { AI_USAGE_KEEP_DAYS, createPrismaAiUsageStore, pruneAiUsageDays } from '../../src/modules/ai/prisma-ai-usage-store';

// 1.34.1 (review 7 Dec 2026, row 60): the daily AI limit counted in the database (ai_usage_days) on a real
// database (TEST_DATABASE_URL, migrations applied). Only this file's people (emails ending in @aud-dev.test) are
// made and removed.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const DOMAIN = '@aud-dev.test';
const TZ = 'Asia/Muscat';
const NOON = new Date('2027-03-01T08:00:00Z'); // 12:00 in Muscat, 1 March

async function person(name: string) {
  return prisma.user.create({ data: { email: `${name}${DOMAIN}`, username: `aud-dev-${name}`, passwordHash: 'x', firstName: name, lastName: 'T' } });
}
async function clean() {
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
}
const countOf = async (userId: string, day: string): Promise<number | null> => {
  const rows = await prisma.$queryRaw<Array<{ count: number | bigint }>>`SELECT \`count\` FROM ai_usage_days WHERE userId = ${userId} AND \`day\` = ${day}`;
  return rows[0] ? Number(rows[0].count) : null;
};
const limiter = (perDay: number, at: () => Date = () => NOON) => createAiUsageLimiter({ perMinute: 1000, perDay }, TZ, at, createPrismaAiUsageStore(prisma));

beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('daily AI limit counted in the database', () => {
  it('the count survives a restart (a new limiter on the same database)', async () => {
    const ada = await person('ada');
    const first = limiter(3);
    await first.take(ada.id);
    await first.takeDaily(ada.id);
    expect(await countOf(ada.id, '2027-03-01')).toBe(2);

    const afterRestart = limiter(3);
    await afterRestart.check(ada.id);
    await afterRestart.take(ada.id);
    await expect(afterRestart.take(ada.id)).rejects.toThrow('You’ve reached today’s AI request limit. It resets tomorrow.');
    await expect(afterRestart.check(ada.id)).rejects.toThrow(/today/);
    await expect(afterRestart.startQuestion(ada.id)).rejects.toThrow(/today/);
    expect(await countOf(ada.id, '2027-03-01')).toBe(3);
  });

  it('two requests at once with one left (two server processes): exactly one passes', async () => {
    const ada = await person('ada');
    await limiter(5).take(ada.id);
    for (let i = 0; i < 3; i++) await limiter(5).takeDaily(ada.id); // 4 of 5 used
    const results = await Promise.allSettled([limiter(5).take(ada.id), limiter(5).takeDaily(ada.id), limiter(5).take(ada.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await countOf(ada.id, '2027-03-01')).toBe(5);
  });

  it('the first requests of a day race safely too (no row yet)', async () => {
    const ada = await person('ada');
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => limiter(2).take(ada.id)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(await countOf(ada.id, '2027-03-01')).toBe(2);
  });

  it('other people and other days are counted apart', async () => {
    const ada = await person('ada');
    const bo = await person('bo');
    let at = NOON;
    const l = limiter(1, () => at);
    await l.take(ada.id);
    await expect(l.take(ada.id)).rejects.toThrow(/today/);
    await l.take(bo.id); // someone else: their own count
    at = new Date('2027-03-01T20:01:00Z'); // already 2 March in Muscat
    await l.take(ada.id);
    expect(await countOf(ada.id, '2027-03-01')).toBe(1);
    expect(await countOf(ada.id, '2027-03-02')).toBe(1);
    expect(await countOf(bo.id, '2027-03-01')).toBe(1);
  });

  it('a person removed for good takes their counts along', async () => {
    const ada = await person('ada');
    await limiter(3).take(ada.id);
    await prisma.user.delete({ where: { id: ada.id } });
    expect(await countOf(ada.id, '2027-03-01')).toBeNull();
  });

  it('the daily clean-up removes days older than 35 days and keeps the rest', async () => {
    expect(AI_USAGE_KEEP_DAYS).toBe(35);
    const ada = await person('ada');
    const bo = await person('bo');
    const store = createPrismaAiUsageStore(prisma);
    for (const day of ['2027-01-01', '2027-01-24', '2027-01-25', '2027-02-28', '2027-03-01']) await store.take(ada.id, day, 10);
    await store.take(bo.id, '2027-01-20', 10);

    // 1 March in Muscat: 35 days before is 25 January — kept; the 24th and older go.
    const gone = await pruneAiUsageDays(prisma, TZ, NOON);

    expect(gone).toBeGreaterThanOrEqual(3); // other files' old rows (if any) may go too
    expect(await countOf(ada.id, '2027-01-01')).toBeNull();
    expect(await countOf(ada.id, '2027-01-24')).toBeNull();
    expect(await countOf(bo.id, '2027-01-20')).toBeNull();
    expect(await countOf(ada.id, '2027-01-25')).toBe(1);
    expect(await countOf(ada.id, '2027-02-28')).toBe(1);
    expect(await countOf(ada.id, '2027-03-01')).toBe(1);
  });
});
