// Prisma 7 reads no .env by itself: the server's settings are loaded before its client is made.
import 'dotenv/config';
import type { PrismaClient } from '@prisma/client';
import { withPoolDefaults } from './db-pool';
import { createLogger } from './logger';
import { trackDatabaseTime } from './request-timing';
import { withSaveRetries } from './save-retry';
import { createPrismaClient } from './prisma-adapter';
import { withActedBy } from './acted-by';
import { withRuleMarks } from './rule-marks';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * The server's one Prisma client. 1.23.2: with a steady pool — connection_limit=10&pool_timeout=20 when
 * DATABASE_URL sets no connection_limit (lib/db-pool; a value in the URL is never changed). 1.23.3: each
 * request's time in the database is measured (lib/request-timing — the answer's Server-Timing).
 * 1.23.29: a save conflict (MariaDB's 1020, a deadlock) is tried again (lib/save-retry) — added LAST, inside
 * the timing, so the timing counts every try; its one line per conflicted save goes to the server's log.
 * Prisma 6+: both are client extensions, each returning a new client — the layered client is the one kept.
 * Prisma 7: the connection is a driver adapter (lib/prisma-adapter — @prisma/adapter-mariadb, MariaDB and MySQL 8).
 */
const url = withPoolDefaults(process.env.DATABASE_URL);
const log = createLogger({ service: 'mico360-api', level: 'info' });
// Sign in as (12 Dec 2026): new audit, task-history, comment and chat rows keep the administrator signed in as
// the person (lib/acted-by) — the first layer, so a retried save keeps it too. Automatic rules (15 Dec 2026): rows a
// rule writes are marked as the rule's (lib/rule-marks).
export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  withSaveRetries(trackDatabaseTime(withRuleMarks(withActedBy(createPrismaClient(url)))), {
    logger: log,
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
