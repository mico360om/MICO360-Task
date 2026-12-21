import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaReportStore } from './prisma-report-store';

/**
 * The management version loop opts out of the server's save-retry layer (its tries are its own), so it must itself
 * try again on MariaDB / MySQL error 1020 "Record has changed since last read", like on a unique clash.
 */
const raw1020 = Object.assign(new Error("Raw query failed. Code: `1020`. Message: `Record has changed since last read in table 'management_reports'; try restarting transaction`"), {
  name: 'PrismaClientKnownRequestError',
  code: 'P2010',
  meta: { code: '1020', message: "Record has changed since last read in table 'management_reports'; try restarting transaction" },
});
const notFound = Object.assign(new Error('Record not found'), { name: 'PrismaClientKnownRequestError', code: 'P2025' });

const at = new Date('2027-04-10T06:00:00Z');
const row = { scopeKey: 'company:co-c', companyId: 'co-c', month: '2027-03', content: { cover: {} }, summary: null, summarySource: 'plain' as const, summaryLang: 'en' as const, inputsHash: 'a'.repeat(64), builtById: null, needsApproval: true, note: null, decisions: null, builtAuto: true };

function fakePrisma(failures: unknown[]) {
  let tries = 0;
  const tx = {
    managementReport: {
      findFirst: async () => null,
      create: async (q: { data: Record<string, unknown> }) => ({ id: 'm1', ...q.data, pdfKey: null, createdAt: at, updatedAt: at }),
    },
  };
  const prisma = {
    $transaction: async (work: (t: typeof tx) => Promise<unknown>) => {
      tries += 1;
      const fail = failures.shift();
      if (fail) throw fail;
      return work(tx);
    },
  };
  return { prisma: prisma as unknown as PrismaClient, tries: () => tries };
}

describe('createManagement', () => {
  it('tries again on error 1020 (record changed since last read)', async () => {
    const f = fakePrisma([raw1020, raw1020]);
    const made = await createPrismaReportStore(f.prisma).createManagement(row);
    expect(made).toMatchObject({ id: 'm1', version: 1 });
    expect(f.tries()).toBe(3);
  });

  it('anything else is thrown at once', async () => {
    const f = fakePrisma([notFound]);
    await expect(createPrismaReportStore(f.prisma).createManagement(row)).rejects.toBe(notFound);
    expect(f.tries()).toBe(1);
  });
});
