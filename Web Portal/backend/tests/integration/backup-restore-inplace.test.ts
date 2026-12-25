import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { hashPassword } from '../../src/lib/password';
import { createBackupsFromPrisma } from '../../src/modules/backups/backup-wiring';
import { createPrismaBackupLock, createPrismaBackupRepository } from '../../src/modules/backups/prisma-backup-repository';
import { RestoreError } from '../../src/modules/backups/backup-errors';
import { BACKUP_SETTINGS_KEY, defaultBackupSettings } from '../../src/modules/backups/backup-settings';
import { runPrismaCli } from '../../src/modules/backups/restore';
import { createInPlaceRestore, type InPlaceRestoreParts } from '../../src/modules/backups/restore-inplace';
import { createRestoreJob, createRestoreStateStore, type RestoreEntry, type RestoreNotice } from '../../src/modules/backups/restore-job';
import { recoverInterruptedRestore } from '../../src/modules/backups/restore-recovery';

// Backup and recovery (23 Dec 2026): one-click Restore on a real database, in its OWN database (the restore
// replaces everything in it): back up → change the data and the files → restore in place → the data and the files
// of the copy are back; a failure half-way puts the safety backup back; so does a server that stopped half-way.
const SOURCE_URL = process.env.TEST_DATABASE_URL!;
const DB = `${new URL(SOURCE_URL).pathname.slice(1)}_inplace`;
const URL_IN = (() => {
  const u = new URL(SOURCE_URL);
  u.pathname = `/${DB}`;
  return u.toString();
})();
const BACKEND = resolve(__dirname, '..', '..');
const PRISMA_CLI = createRequire(join(BACKEND, 'package.json')).resolve('prisma/build/index.js');
const KEY = 'a test backup key, long enough';
const PASSWORD = 'Contoso-restore-1!';
const LONG = Number(process.env.RESTORE_TEST_MINUTES ?? '15') * 60 * 1000; // (more on a busy computer)

const admin = createPrismaClient(SOURCE_URL);
let db: PrismaClient;
const work = mkdtempSync(join(tmpdir(), 'mico-bk-inplace-'));
const dirs = { backups: join(work, 'backups'), uploads: join(work, 'data', 'uploads'), training: join(work, 'data', 'training-files'), reports: join(work, 'data', 'report-files') };
const env = {
  NODE_ENV: 'test' as const,
  BACKUP_DIR: dirs.backups,
  UPLOAD_DIR: dirs.uploads,
  TRAINING_FILES_DIR: dirs.training,
  MONTHLY_REPORT_FILES_DIR: dirs.reports,
  WEB_ROOT: '',
  BACKUP_ENCRYPTION_KEY: KEY,
  BACKUP_NIGHTLY: false,
  BACKUP_WARN_GB: 0,
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  GOOGLE_REDIRECT_URI: '',
  BACKUP_GOOGLE_TEST_BASE_URL: '',
  API_BASE_URL: 'http://localhost:4710',
  APP_URL: 'http://localhost:4710',
  JWT_ACCESS_SECRET: 'inplace-access-secret-inplace-access-secret',
  SECRETS_ENCRYPTION_KEY: '',
  DATABASE_URL: URL_IN,
};

const ids: Record<string, string> = {};
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function filesUnder(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p).split('\\').join('/')] = sha(readFileSync(p));
    }
  };
  walk(dir);
  return out;
}
const allFiles = () => ({ uploads: filesUnder(dirs.uploads), training: filesUnder(dirs.training), reports: filesUnder(dirs.reports) });

/** The backups' own bookkeeping (the list of copies, their lock, the notes of what was already told — written after each copy). */
const BOOKKEEPING = ['_prisma_migrations', 'backup_runs', 'job_locks', 'system_settings'];
/** Tables a restore changes on purpose: the bookkeeping, and everyone's sign-ins. */
const NOT_COMPARED = new Set([...BOOKKEEPING, 'users', 'refresh_tokens', 'calendar_feeds']);
/** Every other table's row count and the database's own CHECKSUM TABLE (independent of the backup code). */
async function fingerprint(skip: Set<string> = NOT_COMPARED): Promise<Record<string, string>> {
  const tables = await db.$queryRawUnsafe<{ name: string }[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");
  const out: Record<string, string> = {};
  for (const { name } of tables) {
    if (skip.has(name)) continue;
    const [count] = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT COUNT(*) AS n FROM \`${name}\``);
    const [cs] = await db.$queryRawUnsafe<{ Checksum: bigint }[]>(`CHECKSUM TABLE \`${name}\``);
    out[name] = `${Number(count!.n)} rows, checksum ${String(cs!.Checksum)}`;
  }
  return out;
}
/** Everything, sign-ins included: for "nothing at all was changed" (a refusal, a roll-back). */
const everything = () => fingerprint(new Set(BOOKKEEPING));

/** What the site and its jobs were told, in order. */
let events: string[] = [];
let notices: [RestoreNotice, string][] = [];
const maintenance = {
  pause: () => void events.push('site paused'),
  resume: () => void events.push('site open'),
  drained: async () => undefined,
};
const jobs = { pause: async () => void events.push('jobs paused'), resume: () => void events.push('jobs running') };
const announce = async (notice: RestoreNotice, entry: RestoreEntry) => void notices.push([notice, entry.state]);

function wiring(over: Partial<typeof env> = {}) {
  return createBackupsFromPrisma(db, { env: { ...env, ...over }, cwd: BACKEND, appVersion: '9.9.9-test', timeZone: 'Asia/Muscat', weekStart: async () => 0, maintenance, jobs, announceRestore: announce });
}
type Wiring = ReturnType<typeof wiring>;

/** The Restore job as the server builds it, with one of its real parts swapped (to make it fail where a test wants). */
function jobWith(backups: Wiring, swap: (real: InPlaceRestoreParts) => Partial<InPlaceRestoreParts>) {
  const real = createInPlaceRestore({ prisma: db, databaseUrl: URL_IN, encryptionKey: KEY, backupDir: dirs.backups, uploadDir: dirs.uploads, extraDirs: [{ dir: dirs.training, name: 'training-files' }, { dir: dirs.reports, name: 'monthly-report-files' }], appDir: BACKEND, repo: createPrismaBackupRepository(db) });
  return createRestoreJob({
    store: createRestoreStateStore(dirs.backups),
    lock: createPrismaBackupLock(db),
    ...real,
    ...swap(real),
    findCopy: async (id) => {
      const row = await backups.service.copyFor(id);
      return row ? { id: row.id, fileName: row.fileName!, path: row.path, createdAt: row.startedAt, checkStatus: (row.checkStatus ?? null) as 'OK' | null } : null;
    },
    safetyNeededBytes: async () => 0,
    makeSafetyCopy: async (byId) => {
      const row = await backups.service.safetyCopy(byId);
      return { id: row.id, fileName: row.fileName!, path: join(dirs.backups, row.fileName!) };
    },
    pause: async () => void events.push('site paused'),
    resume: async () => void events.push('site open'),
    announce,
    heartbeatMs: 60 * 60 * 1000, // the job of the 'stopped server' test never ends: it must not keep a lock alive
  });
}

async function seed() {
  const role = await db.role.upsert({ where: { name: 'ADMIN' }, update: {}, create: { name: 'ADMIN' } });
  const user = await db.user.create({ data: { email: 'hana@contoso.test', username: 'hana.contoso', passwordHash: await hashPassword(PASSWORD), firstName: 'Hana', lastName: 'Contoso' } });
  ids.user = user.id;
  await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
  const project = await db.project.create({ data: { code: 'CONTOSO-1', name: 'Contoso tower — برج', description: '', createdById: user.id } });
  ids.project = project.id;
  const column = await db.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', position: 0 } });
  ids.column = column.id;
  const task = await db.task.create({ data: { key: 'CONTOSO-1-1', title: 'Pour the slab', projectId: project.id, columnId: column.id, createdById: user.id, description: 'Before the copy' } });
  ids.task = task.id;
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  mkdirSync(join(dirs.uploads, 'tasks', 'deep'), { recursive: true });
  writeFileSync(join(dirs.uploads, 'photo.png'), randomBytes(4321));
  writeFileSync(join(dirs.uploads, 'tasks', 'deep', 'مخطط.pdf'), Buffer.from('%PDF-1.4 the drawing as it was'));
  writeFileSync(join(dirs.training, 'lesson.pdf'), Buffer.from('%PDF-1.4 the lesson as it was'));
  writeFileSync(join(dirs.reports, 'report.xlsx'), randomBytes(999));
}

/** What people do after the copy was made: rows changed, removed and added; files changed, removed and added. */
async function changeEverything(mark: string) {
  await db.task.update({ where: { id: ids.task }, data: { title: `Changed ${mark}`, description: `After the copy ${mark}` } });
  const extra = await db.project.create({ data: { code: `FAB-${mark}`.slice(0, 12), name: `Fabrikam ${mark}`, description: '', createdById: ids.user! } });
  await db.task.create({ data: { key: `N-${mark}`, title: `Northwind ${mark}`, projectId: ids.project!, columnId: ids.column!, createdById: ids.user! } });
  await db.user.create({ data: { email: `new-${mark}@fabrikam.test`, username: `new.${mark}`, passwordHash: 'x', firstName: 'New', lastName: mark } });
  await db.refreshToken.create({ data: { userId: ids.user!, tokenHash: `hash-${mark}`, expiresAt: new Date(Date.now() + 86_400_000) } });
  await db.user.update({ where: { id: ids.user }, data: { tokenVersion: { increment: 5 } } });
  writeFileSync(join(dirs.uploads, 'photo.png'), Buffer.from(`replaced ${mark}`));
  rmSync(join(dirs.uploads, 'tasks', 'deep', 'مخطط.pdf'), { force: true });
  writeFileSync(join(dirs.uploads, `added-${mark}.txt`), `added after the copy ${mark}`);
  writeFileSync(join(dirs.training, 'lesson.pdf'), Buffer.from(`changed lesson ${mark}`));
  return extra.id;
}

async function manualCopy(backups: Wiring): Promise<string> {
  const row = await backups.service.run('MANUAL', ids.user!);
  await backups.service.checksIdle();
  expect(row.status).toBe('OK');
  return row.id;
}

/** A fresh copy of the data as it is now (only the 3 newest copies made by hand are kept), and the task's title in it. */
async function copyOfNow(backups: Wiring): Promise<{ id: string; title: string }> {
  const id = await manualCopy(backups);
  return { id, title: (await db.task.findUniqueOrThrow({ where: { id: ids.task } })).title };
}

const state = () => createRestoreStateStore(dirs.backups).read();
const asideRoot = join(work, 'data', '.restored-aside');

beforeAll(async () => {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${DB}\``);
  await admin.$executeRawUnsafe(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  const run = await runPrismaCli(PRISMA_CLI, ['migrate', 'deploy'], { cwd: BACKEND, env: { ...process.env, DATABASE_URL: URL_IN, CHECKPOINT_DISABLE: '1' } });
  if (run.status !== 0) throw new Error(`migrate deploy failed:\n${run.tail}`);
  db = createPrismaClient(URL_IN);
  await seed();
}, LONG);

afterAll(async () => {
  await db?.$disconnect();
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${DB}\``).catch(() => undefined);
  await admin.$disconnect();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});

describe('one-click Restore, on a real database', () => {
  let copyId: string;
  let atCopy: { data: Record<string, string>; files: ReturnType<typeof allFiles> };

  it(
    'restores the copy in place: the data and the files of the copy are back, today’s files are kept aside, everyone signs in again',
    async () => {
      const backups = wiring();
      copyId = await manualCopy(backups);
      expect((await backups.service.copyFor(copyId))?.checkStatus).toBe('OK'); // every new copy is checked
      atCopy = { data: await fingerprint(), files: allFiles() };

      const extraProject = await changeEverything('one');
      // Chosen after the copy was made: it must outlive the restore, or the next backup would remove copies.
      const chosen = { ...defaultBackupSettings(), frequency: 'weekly' as const, keepMonthly: 12, keepDaily: 20 };
      await backups.settings.write(chosen);
      const changedFiles = allFiles();
      expect(await fingerprint()).not.toEqual(atCopy.data);
      const versionBefore = (await db.user.findUniqueOrThrow({ where: { id: ids.user } })).tokenVersion;
      events = [];
      notices = [];

      const started = await backups.restore.start({ copyId, word: 'RESTORE', password: PASSWORD, by: { id: ids.user!, name: 'Hana Contoso' } });
      expect(started.state).toBe('checking');
      await backups.restore.idle();

      const status = backups.restore.status();
      expect(status.current).toBeNull();
      expect(status.history[0]).toMatchObject({ id: started.id, state: 'done', error: null });
      // The data: every table as it was when the copy was made (CHECKSUM TABLE), the rows made after it gone.
      expect(await backups.settings.read()).toEqual(chosen);
      await db.systemSetting.delete({ where: { key: BACKUP_SETTINGS_KEY } }); // the only thing beside the copy's own data
      expect(await fingerprint()).toEqual(atCopy.data);
      expect(await db.project.findUnique({ where: { id: extraProject } })).toBeNull();
      expect((await db.task.findUniqueOrThrow({ where: { id: ids.task } })).title).toBe('Pour the slab');
      expect(await db.user.count({ where: { email: 'new-one@fabrikam.test' } })).toBe(0);
      // The files: byte for byte the copy's; today's were moved aside, not deleted.
      expect(allFiles()).toEqual(atCopy.files);
      const aside = join(asideRoot, started.id);
      expect({ uploads: filesUnder(join(aside, 'uploads')), training: filesUnder(join(aside, 'training-files')), reports: filesUnder(join(aside, 'report-files')) }).toEqual(changedFiles);
      // The site paused before the data changed and opened after.
      expect(events).toEqual(['site paused', 'jobs paused', 'jobs running', 'site open']);
      expect(notices).toEqual([['started', 'checking'], ['done', 'done']]);
      // Everyone signs in again: the session version is above any handed out before; no refresh token is live.
      expect((await db.user.findUniqueOrThrow({ where: { id: ids.user } })).tokenVersion).toBeGreaterThan(versionBefore);
      expect(await db.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
      // The list of copies: the copy restored from, and the safety backup of the data from just before.
      const runs = await db.backupRun.findMany({ where: { status: 'OK' }, orderBy: { startedAt: 'asc' } });
      expect(runs.map((r) => [r.trigger, r.checkStatus])).toEqual([['MANUAL', 'OK'], ['SAFETY', 'OK']]);
      for (const r of runs) expect(existsSync(join(dirs.backups, r.fileName!)), r.fileName!).toBe(true);
      // Nothing is left locked: a backup can be made straight away.
      expect((await backups.service.run('MANUAL', ids.user!)).status).toBe('OK');
      await backups.service.checksIdle();
    },
    LONG,
  );

  it(
    'refuses before anything changes: a wrong word, a wrong password, a damaged copy, a copy locked with another key',
    async () => {
      const backups = wiring();
      const before = { data: await everything(), files: allFiles() };
      events = [];
      const by = { id: ids.user!, name: 'Hana Contoso' };
      await expect(backups.restore.start({ copyId, word: 'restore', password: PASSWORD, by })).rejects.toThrow('Type RESTORE in capital letters to confirm.');
      await expect(backups.restore.start({ copyId, word: 'RESTORE', password: 'not the password', by })).rejects.toThrow('That is not your password. Nothing was changed.');
      await expect(backups.restore.start({ copyId: 'no-such-copy', word: 'RESTORE', password: PASSWORD, by })).rejects.toThrow('That copy is no longer kept.');

      // Another key on this server: the copy can't be opened, so the restore stops in its first step.
      const otherKey = wiring({ BACKUP_ENCRYPTION_KEY: 'another backup key, long enough' });
      await otherKey.restore.start({ copyId, word: 'RESTORE', password: PASSWORD, by });
      await otherKey.restore.idle();
      expect(otherKey.restore.status().history[0]).toMatchObject({ state: 'refused' });
      expect(otherKey.restore.status().history[0]!.error).toMatch(/key/i);

      // A copy damaged on the disk since its check: found when the restore reads it, before anything changes.
      const damagedId = await manualCopy(backups);
      const file = (await backups.service.copyFor(damagedId))!.path;
      const bytes = readFileSync(file);
      bytes[Math.floor(bytes.length / 2)] = bytes[Math.floor(bytes.length / 2)]! ^ 0xff;
      writeFileSync(file, bytes);
      await backups.restore.start({ copyId: damagedId, word: 'RESTORE', password: PASSWORD, by });
      await backups.restore.idle();
      expect(backups.restore.status().history[0]).toMatchObject({ state: 'refused' });
      // Check this copy marks it; after that the button's own check refuses it at once.
      expect((await backups.service.check(damagedId))?.checkStatus).toBe('DAMAGED');
      await expect(backups.restore.start({ copyId: damagedId, word: 'RESTORE', password: PASSWORD, by })).rejects.toThrow('This copy is damaged, so it can’t be restored. Choose another copy.');

      expect(events).toEqual([]); // the site never paused
      expect({ data: await everything(), files: allFiles() }).toEqual(before);
      expect(existsSync(asideRoot) ? readdirSync(asideRoot).length : 0).toBe(1); // only the first restore's
    },
    LONG,
  );

  it(
    'a restore that fails half-way is undone: the safety backup and today’s files are put back, nobody is signed out',
    async () => {
      const backups = wiring();
      const copy = await copyOfNow(backups);
      await changeEverything('two');
      const before = { data: await everything(), files: allFiles() };
      events = [];
      notices = [];
      let loaded = false;
      // The copy really replaces the database and the files — then the step fails.
      const job = jobWith(backups, (real) => ({
        load: async (path, onVerifying) => {
          await real.load(path, onVerifying);
          loaded = (await db.task.findUniqueOrThrow({ where: { id: ids.task } })).title === copy.title;
          throw new RestoreError('The disk failed while the copy was read back.');
        },
      }));
      const started = await job.start({ copyId: copy.id, word: 'RESTORE', password: PASSWORD, by: { id: ids.user!, name: 'Hana Contoso' } });
      await job.idle();

      expect(loaded).toBe(true); // the live data really was replaced before the failure
      expect(job.status().current).toBeNull();
      expect(job.status().history[0]).toMatchObject({ id: started.id, state: 'rolled-back', error: 'The disk failed while the copy was read back.' });
      expect({ data: await everything(), files: allFiles() }).toEqual(before);
      expect((await db.task.findUniqueOrThrow({ where: { id: ids.task } })).title).toBe('Changed two');
      expect(existsSync(join(asideRoot, started.id))).toBe(false); // put back, nothing left aside
      expect(events).toEqual(['site paused', 'site open']);
      expect(notices.map((n) => n[0])).toEqual(['started', 'rolled-back']);
      expect(await db.refreshToken.count({ where: { revokedAt: null } })).toBeGreaterThan(0); // still signed in
      expect((await backups.service.run('MANUAL', ids.user!)).status).toBe('OK'); // nothing left locked
      await backups.service.checksIdle();
    },
    LONG,
  );

  it(
    'a server that stopped half-way through a restore puts the safety backup back when it starts',
    async () => {
      const backups = wiring();
      const copy = await copyOfNow(backups);
      await changeEverything('three');
      const before = { data: await everything(), files: allFiles() };
      let reached!: () => void;
      const replaced = new Promise<void>((r) => (reached = r));
      // The copy is loaded — and the "process" never comes back from it (as a server killed there).
      const job = jobWith(backups, (real) => ({
        load: async (path, onVerifying) => {
          await real.load(path, onVerifying);
          reached();
          await new Promise(() => undefined);
        },
      }));
      const started = await job.start({ copyId: copy.id, word: 'RESTORE', password: PASSWORD, by: { id: ids.user!, name: 'Hana Contoso' } });
      await replaced;
      expect(state().current).toMatchObject({ id: started.id, state: 'verifying', dbTouched: true });
      expect((await db.task.findUniqueOrThrow({ where: { id: ids.task } })).title).toBe(copy.title); // the copy's data is in place

      // The next start of the server, before it serves anything.
      events = [];
      const paused = { pause: () => void events.push('site paused'), resume: () => void events.push('site open') };
      expect(await recoverInterruptedRestore(db, { env, cwd: BACKEND, maintenance: paused })).toBe('rolled-back');

      expect(state().current).toBeNull();
      expect(state().history[0]).toMatchObject({ id: started.id, state: 'rolled-back', error: 'The server stopped during the restore.', pendingNotice: 'rolled-back' });
      expect({ data: await everything(), files: allFiles() }).toEqual(before);
      expect(events).toEqual(['site paused', 'site open']);
      expect(await recoverInterruptedRestore(db, { env, cwd: BACKEND })).toBe('nothing');
      expect((await wiring().service.run('MANUAL', ids.user!)).status).toBe('OK');
    },
    LONG,
  );

  it(
    'when the safety backup can’t be put back either, the restore is stuck and the site stays paused — until it is fixed by hand',
    async () => {
      const backups = wiring();
      const copy = await copyOfNow(backups);
      await changeEverything('four');
      events = [];
      notices = [];
      const job = jobWith(backups, (real) => ({
        load: async (path, onVerifying) => {
          await real.load(path, onVerifying);
          throw new RestoreError('The copy did not read back the same.');
        },
        loadSafety: async () => {
          throw new RestoreError('The safety backup could not be read.');
        },
      }));
      const started = await job.start({ copyId: copy.id, word: 'RESTORE', password: PASSWORD, by: { id: ids.user!, name: 'Hana Contoso' } });
      await job.idle();
      expect(job.status().current).toMatchObject({ id: started.id, state: 'stuck' });
      expect(job.status().current!.error).toBe('The copy did not read back the same. Putting the safety backup back failed as well: The safety backup could not be read.');
      expect(job.publicStatus()).toEqual({ restoring: true, stuck: true });
      expect(events).toEqual(['site paused']); // never opened
      // 'rolled-back' is the restore above, undone when the server started: its notice waited for the next chance to send.
      expect(notices.map((n) => n[0])).toEqual(['started', 'rolled-back', 'stuck']);
      await expect(job.start({ copyId: copy.id, word: 'RESTORE', password: PASSWORD, by: { id: ids.user!, name: 'Hana Contoso' } })).rejects.toThrow(/paused/);

      // The next start tries the roll-back again with the real parts — and here it works (the safety backup is whole).
      events = [];
      const paused = { pause: () => void events.push('site paused'), resume: () => void events.push('site open') };
      expect(await recoverInterruptedRestore(db, { env, cwd: BACKEND, maintenance: paused })).toBe('rolled-back');
      expect(state().current).toBeNull();
      expect((await db.task.findUniqueOrThrow({ where: { id: ids.task } })).title).toBe('Changed four');
      expect(events).toEqual(['site paused', 'site open']);
    },
    LONG,
  );
});
