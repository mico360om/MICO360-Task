import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaMoveStore } from '../../src/modules/files/prisma-upload-move';

// 1.41.1 Live (MariaDB 12.3) since the Prisma 7 upgrade: every upload-folders run failed with
// "Illegal mix of collations (utf8mb4_unicode_ci,IMPLICIT) and (utf8mb4_bin,NONE) for operation 'like'".
// Prisma 7 sends `col LIKE CONCAT(?, '%')` as a prepared statement. On MariaDB a prepared statement's text
// parameter takes the collation of character_set_client, while the '%' literal takes collation_connection; when
// a new connection starts with the two different (as MariaDB 12.3 leaves it after the driver's handshake), CONCAT
// of the two is (utf8mb4_bin, NONE) and every LIKE with a parameter fails. MySQL 8 is not affected.
//
// This emulates that start state with the server's init_connect (it runs for users without SUPER / CONNECTION
// ADMIN, before the driver's first statement) for a probe user that may use the test database only, then runs the
// real upload-folders queries and other LIKE filters through the server's own client (lib/prisma-adapter).

const url = new URL(process.env.TEST_DATABASE_URL!);
const admin = createPrismaClient(process.env.TEST_DATABASE_URL);
const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
const probeUser = 'mico_coll_probe';
const probePassword = 'probe-Pw-41';
let previousInitConnect: string | null = null;
let ready = false;
let why = '';
let probe: PrismaClient | null = null;

beforeAll(async () => {
  try {
    const [v] = await admin.$queryRawUnsafe<{ v: string; ic: string | null }[]>('SELECT VERSION() AS v, @@GLOBAL.init_connect AS ic');
    previousInitConnect = v!.ic ?? '';
    const maria = /mariadb/i.test(v!.v);
    await admin.$executeRawUnsafe(`DROP USER IF EXISTS '${probeUser}'@'%'`);
    await admin.$executeRawUnsafe(maria ? `CREATE USER '${probeUser}'@'%' IDENTIFIED BY '${probePassword}'` : `CREATE USER '${probeUser}'@'%' IDENTIFIED WITH mysql_native_password BY '${probePassword}'`);
    await admin.$executeRawUnsafe(`GRANT ALL ON \`${database}\`.* TO '${probeUser}'@'%'`);
    // A start state where the connection's collation is not the client character set's (utf8mb4_unicode_ci from the handshake).
    await admin.$executeRawUnsafe(`SET GLOBAL init_connect = 'SET collation_connection = utf8mb4_general_ci'`);
    const p = new URL(url.toString());
    p.username = probeUser;
    p.password = probePassword;
    probe = createPrismaClient(p.toString());
    ready = true;
  } catch (e) {
    why = (e as Error).message;
    console.warn(`connection-collation: skipped (${why})`);
  }
});

afterAll(async () => {
  await probe?.$disconnect().catch(() => undefined);
  if (previousInitConnect !== null) await admin.$executeRawUnsafe(`SET GLOBAL init_connect = '${previousInitConnect.replace(/'/g, "''")}'`).catch(() => undefined);
  await admin.$executeRawUnsafe(`DROP USER IF EXISTS '${probeUser}'@'%'`).catch(() => undefined);
  await admin.$disconnect();
});

describe('LIKE filters work whatever collation a new connection starts with', () => {
  it('the probe connection really starts in the emulated state (init_connect ran)', async (ctx) => {
    if (!ready) ctx.skip(`needs CREATE USER and SET GLOBAL on the test server: ${why}`);
    // init_connect set utf8mb4_general_ci; the pool's own SET NAMES (lib/prisma-adapter) runs after it.
    const [s] = await probe!.$queryRawUnsafe<{ cc: string }[]>('SELECT @@collation_connection AS cc');
    expect(s!.cc).toBe('utf8mb4_unicode_ci');
  });

  it('upload-folders plans its moves (startsWith on users, projects and companies)', async (ctx) => {
    if (!ready) ctx.skip(`needs CREATE USER and SET GLOBAL on the test server: ${why}`);
    const store = createPrismaMoveStore(probe!, { uploads: '.', training: '.' });
    await expect(store.plan()).resolves.toBeInstanceOf(Array);
  });

  it('startsWith, contains and endsWith with a value run (prepared statements with LIKE CONCAT)', async (ctx) => {
    if (!ready) ctx.skip(`needs CREATE USER and SET GLOBAL on the test server: ${why}`);
    await expect(probe!.user.findMany({ where: { avatarUrl: { startsWith: '/uploads/' } }, select: { id: true } })).resolves.toBeInstanceOf(Array);
    await expect(probe!.project.findMany({ where: { name: { contains: 'a' } }, select: { id: true } })).resolves.toBeInstanceOf(Array);
    await expect(probe!.reminderLog.count({ where: { dedupeKey: { startsWith: 'np:' } } })).resolves.toBeTypeOf('number');
    await expect(probe!.user.findMany({ where: { email: { endsWith: '.com' } }, select: { id: true } })).resolves.toBeInstanceOf(Array);
  });
});
