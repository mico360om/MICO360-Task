import type { PrismaClient } from '@prisma/client';
import type { FileSum, OwnedModule, UsagePerson } from './usage-rules';
import type { UsageDay, UsageServiceDeps } from './usage-service';

type Range = { from?: Date; to?: Date };
const n = (v: unknown) => Number(v ?? 0);

/**
 * System Usage & Storage: the recorded file sizes by module and uploader (reading only — one grouped count per
 * table), the people with their main company, the database's size and the daily rows.
 */
export function createPrismaUsageData(prisma: PrismaClient): UsageServiceDeps['data'] {
  /** One grouped count: a table's files by uploader. The names are this file's own constants, never input. */
  const grouped = async (module: OwnedModule, table: string, sizeColumn: string, range: Range): Promise<FileSum[]> => {
    const cond: string[] = [];
    const args: Date[] = [];
    if (range.from) {
      cond.push('`createdAt` >= ?');
      args.push(range.from);
    }
    if (range.to) {
      cond.push('`createdAt` < ?');
      args.push(range.to);
    }
    const rows = await prisma.$queryRawUnsafe<{ u: string | null; b: unknown; c: unknown }[]>(
      `SELECT \`uploadedById\` AS u, SUM(\`${sizeColumn}\`) AS b, COUNT(*) AS c FROM \`${table}\`${cond.length ? ` WHERE ${cond.join(' AND ')}` : ''} GROUP BY \`uploadedById\``,
      ...args,
    );
    return rows.map((r) => ({ module, userId: r.u, bytes: n(r.b), files: n(r.c) }));
  };

  return {
    async fileSums(range) {
      const chatWhen: string[] = [];
      const chatArgs: Date[] = [];
      if (range.from) {
        chatWhen.push('a.`createdAt` >= ?');
        chatArgs.push(range.from);
      }
      if (range.to) {
        chatWhen.push('a.`createdAt` < ?');
        chatArgs.push(range.to);
      }
      const parts = await Promise.all([
        grouped('tasks', 'task_attachments', 'sizeBytes', range),
        grouped('meetings', 'meeting_note_attachments', 'sizeBytes', range),
        grouped('decisions', 'decision_attachments', 'sizeBytes', range),
        grouped('training', 'training_files', 'sizeBytes', range),
        grouped('monthly-reports', 'monthly_report_files', 'size', range),
        // A chat file's uploader is the person who wrote its message.
        prisma
          .$queryRawUnsafe<{ u: string | null; b: unknown; c: unknown }[]>(
            `SELECT m.\`userId\` AS u, SUM(a.\`sizeBytes\`) AS b, COUNT(*) AS c FROM \`chat_attachments\` a JOIN \`chat_messages\` m ON m.\`id\` = a.\`messageId\`${chatWhen.length ? ` WHERE ${chatWhen.join(' AND ')}` : ''} GROUP BY m.\`userId\``,
            ...chatArgs,
          )
          .then((rows) => rows.map((r): FileSum => ({ module: 'chat', userId: r.u, bytes: n(r.b), files: n(r.c) }))),
      ]);
      return parts.flat();
    },

    async people(): Promise<UsagePerson[]> {
      const users = await prisma.user.findMany({ select: { id: true, firstName: true, lastName: true, username: true, primaryCompany: { select: { id: true, name: true } } } });
      return users.map((u) => ({
        id: u.id,
        name: [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username,
        companyId: u.primaryCompany?.id ?? null,
        companyName: u.primaryCompany?.name ?? null,
      }));
    },

    async databaseBytes() {
      const rows = await prisma.$queryRawUnsafe<{ b: unknown }[]>('SELECT COALESCE(SUM(DATA_LENGTH + INDEX_LENGTH), 0) AS b FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
      return n(rows[0]?.b);
    },

    async days(sinceDay): Promise<UsageDay[]> {
      const rows = await prisma.storageUsageDay.findMany({ where: { day: { gte: sinceDay } }, orderBy: { day: 'asc' } });
      return rows.map((r) => ({ day: r.day, filesBytes: n(r.filesBytes), databaseBytes: n(r.databaseBytes), backupsBytes: n(r.backupsBytes), applicationBytes: n(r.applicationBytes), totalBytes: n(r.totalBytes) }));
    },

    async saveDay(d) {
      const v = { filesBytes: BigInt(Math.round(d.filesBytes)), databaseBytes: BigInt(Math.round(d.databaseBytes)), backupsBytes: BigInt(Math.round(d.backupsBytes)), applicationBytes: BigInt(Math.round(d.applicationBytes)), totalBytes: BigInt(Math.round(d.totalBytes)) };
      await prisma.storageUsageDay.upsert({ where: { day: d.day }, update: v, create: { day: d.day, ...v } });
    },
  };
}
