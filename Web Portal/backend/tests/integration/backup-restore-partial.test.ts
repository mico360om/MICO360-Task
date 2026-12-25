import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { link, rename } from 'node:fs/promises';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { hashPassword } from '../../src/lib/password';
import { createBackupsFromPrisma } from '../../src/modules/backups/backup-wiring';
import { createPrismaBackupLock, createPrismaBackupRepository } from '../../src/modules/backups/prisma-backup-repository';
import { RestoreError } from '../../src/modules/backups/backup-errors';
import { createFileRestore, type FileRestoreOptions } from '../../src/modules/backups/restore-files';
import { runPrismaCli } from '../../src/modules/backups/restore';
import { createInPlaceRestore, type InPlaceRestoreParts } from '../../src/modules/backups/restore-inplace';
import { createRestoreJob, createRestoreStateStore, type RestoreEntry, type RestoreNotice } from '../../src/modules/backups/restore-job';
import { recoverInterruptedRestore } from '../../src/modules/backups/restore-recovery';

// Backups, part 2 (25 Dec 2026): restore only part of a copy, on a real database in its OWN database: only the
// database (no uploaded file is touched), only chosen files (the database is not touched, the site never pauses), a
// failure or a server that stopped half-way undone — and Everything still works after them.
const SOURCE_URL = process.env.TEST_DATABASE_URL!;
const DB = `${new URL(SOURCE_URL).pathname.slice(1)}_partial`;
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
const work = mkdtempSync(join(tmpdir(), 'mico-bk-partial-'));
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
function jobWith(backups: Wiring, swap: (real: InPlaceRestoreParts) => Partial<InPlaceRestoreParts>, fileSteps?: FileRestoreOptions['fs']) {
  const extraDirs = [{ dir: dirs.training, name: 'training-files' }, { dir: dirs.reports, name: 'monthly-report-files' }];
  const real = createInPlaceRestore({ prisma: db, databaseUrl: URL_IN, encryptionKey: KEY, backupDir: dirs.backups, uploadDir: dirs.uploads, extraDirs, appDir: BACKEND, repo: createPrismaBackupRepository(db) });
  return createRestoreJob({
    store: createRestoreStateStore(dirs.backups),
    lock: createPrismaBackupLock(db),
    ...real,
    ...swap(real),
    files: createFileRestore({ uploadDir: dirs.uploads, extraDirs, encryptionKey: KEY, fs: fileSteps }),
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
  await db.attachment.create({ data: { taskId: task.id, uploadedById: user.id, filename: 'Contoso photo — صورة.png', storageKey: 'photo.png', url: '/uploads/photo.png', mimeType: 'image/png', sizeBytes: 4321 } });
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

const by = () => ({ id: ids.user!, name: 'Hana Contoso' });
const confirm = (copyId: string) => ({ copyId, word: 'RESTORE', password: PASSWORD, by: by() });
const PHOTO = 'files/photo.png';
const DRAWING = 'files/tasks/deep/مخطط.pdf';
const LESSON = 'training-files/lesson.pdf';
const REPORT = 'monthly-report-files/report.xlsx';
const title = async () => (await db.task.findUniqueOrThrow({ where: { id: ids.task } })).title;

/** The data and the files as at a fresh copy. */
async function copyWithState(backups: Wiring) {
  const id = await manualCopy(backups);
  return { id, title: await title(), data: await fingerprint(), files: allFiles() };
}

describe('only the database', () => {
  it(
    'the data of the copy is back and everyone signs in again; not one uploaded file is changed, moved or put back',
    async () => {
      const backups = wiring();
      const copy = await copyWithState(backups);
      await changeEverything('one');
      const filesNow = allFiles();
      events = [];
      notices = [];
      const started = await backups.restore.start({ ...confirm(copy.id), scope: 'database' });
      expect(started).toMatchObject({ state: 'checking', scope: 'database' });
      await backups.restore.idle();

      expect(backups.restore.status()).toMatchObject({ current: null, history: [{ id: started.id, state: 'done', scope: 'database', error: null, filesKeptAside: false }] });
      expect(await fingerprint()).toEqual(copy.data);
      expect(await title()).toBe('Pour the slab');
      expect(allFiles()).toEqual(filesNow);
      expect(filesNow).not.toEqual(copy.files);
      expect(existsSync(asideRoot)).toBe(false);
      expect(events).toEqual(['site paused', 'jobs paused', 'jobs running', 'site open']);
      expect(notices).toEqual([['started', 'checking'], ['done', 'done']]);
      expect(await db.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
      const safety = await db.backupRun.findMany({ where: { trigger: 'SAFETY', status: 'OK' } });
      expect(safety).toHaveLength(1);
      expect(existsSync(join(dirs.backups, safety[0]!.fileName!))).toBe(true);
    },
    LONG,
  );

  it(
    'a failure half-way: today’s data is back, and still no file was touched',
    async () => {
      const backups = wiring();
      const copy = await copyWithState(backups);
      await changeEverything('two');
      const before = { data: await everything(), files: allFiles() };
      let loaded = false;
      const job = jobWith(backups, (real) => ({
        load: async (path, onVerifying, opts) => {
          await real.load(path, onVerifying, opts);
          loaded = (await title()) === copy.title;
          expect(allFiles()).toEqual(before.files);
          throw new RestoreError('The disk failed while the copy was read back.');
        },
      }));
      await job.start({ ...confirm(copy.id), scope: 'database' });
      await job.idle();
      expect(loaded).toBe(true);
      expect(job.status().history[0]).toMatchObject({ state: 'rolled-back', scope: 'database' });
      expect({ data: await everything(), files: allFiles() }).toEqual(before);
      expect(existsSync(asideRoot)).toBe(false);
    },
    LONG,
  );

  it(
    'a server that stopped half-way: at the next start only the database is put back',
    async () => {
      const backups = wiring();
      const copy = await copyWithState(backups);
      await changeEverything('three');
      const before = { data: await everything(), files: allFiles() };
      let reached!: () => void;
      const replaced = new Promise<void>((r) => (reached = r));
      const job = jobWith(backups, (real) => ({
        load: async (path, onVerifying, opts) => {
          await real.load(path, onVerifying, opts);
          reached();
          await new Promise(() => undefined);
        },
      }));
      await job.start({ ...confirm(copy.id), scope: 'database' });
      await replaced;
      expect(state().current).toMatchObject({ scope: 'database', state: 'verifying', dbTouched: true, aside: [] });
      // A file uploaded between the stop and the next start stays too.
      writeFileSync(join(dirs.uploads, 'late.txt'), 'uploaded late');
      expect(await recoverInterruptedRestore(db, { env, cwd: BACKEND })).toBe('rolled-back');
      expect(await everything()).toEqual(before.data);
      expect(allFiles()).toEqual({ ...before.files, uploads: { ...before.files.uploads, 'late.txt': sha(Buffer.from('uploaded late')) } });
    },
    LONG,
  );
});

describe('only chosen files', () => {
  it(
    'lists what is in the locked copy, then puts back a missing and a different file and skips one that is the same',
    async () => {
      const backups = wiring();
      const copy = await copyWithState(backups);
      await changeEverything('four');
      // (changeEverything replaced the photo and the lesson and removed the drawing, which the copy may not hold any more.)
      writeFileSync(join(dirs.uploads, 'photo.png'), 'today’s photo');
      rmSync(join(dirs.training, 'lesson.pdf'));
      const before = { data: await everything(), files: allFiles() };

      const file = (await backups.service.copyFor(copy.id))!;
      const lister = createFileRestore({ uploadDir: dirs.uploads, extraDirs: [{ dir: dirs.training, name: 'training-files' }, { dir: dirs.reports, name: 'monthly-report-files' }], encryptionKey: KEY });
      expect((await lister.list(file)).page).toEqual({ state: 'reading' });
      await lister.listIdle();
      const { page } = await lister.list(file);
      if (page.state !== 'ready') throw new Error('not ready');
      const now = Object.fromEntries(page.items.map((i) => [i.entry, [i.name, i.now]]));
      expect(now).toMatchObject({ [PHOTO]: ['Contoso photo — صورة.png', 'different'], [LESSON]: [null, 'missing'], [REPORT]: [null, 'same'] });

      events = [];
      notices = [];
      const started = await backups.restore.start({ ...confirm(copy.id), scope: 'files', files: [PHOTO, LESSON, REPORT] });
      await backups.restore.idle();
      expect(backups.restore.status().history[0]).toMatchObject({ id: started.id, state: 'done', scope: 'files', files: { chosen: 3, added: 1, replaced: 1, same: 1, names: ['Contoso photo — صورة.png', 'lesson.pdf', 'report.xlsx'] }, filesKeptAside: true, safetyFileName: null });
      expect(allFiles()).toEqual({ ...before.files, uploads: { ...before.files.uploads, 'photo.png': copy.files.uploads['photo.png'] }, training: copy.files.training });
      expect(await everything()).toEqual(before.data); // nobody signed out either
      expect(events).toEqual([]);
      // (A 'rolled-back' before it is the restore above, undone at a start: its notice waited for the next chance to send.)
      expect(notices.filter(([n]) => n !== 'rolled-back')).toEqual([['done', 'done']]);
      // Today's photo is kept aside for 7 days, then removed; the live file stays.
      expect(filesUnder(asideRoot)).toEqual({ [`${started.id}/uploads/photo.png`]: sha(Buffer.from('today’s photo')) });
      const store = createRestoreStateStore(dirs.backups);
      const s = store.read();
      store.write({ ...s, history: s.history.map((h) => ({ ...h, finishedAt: new Date(Date.now() - 8 * 86_400_000).toISOString() })) });
      expect(await wiring().restore.sweepAside()).toBe(1);
      expect(filesUnder(asideRoot)).toEqual({});
      expect(allFiles().uploads['photo.png']).toBe(copy.files.uploads['photo.png']);
      expect((await backups.service.run('MANUAL', ids.user!)).status).toBe('OK'); // nothing left locked
      await backups.service.checksIdle();
    },
    LONG,
  );

  it(
    'a disk that fails at the second file: the first one is taken back too; and so when the server stops there',
    async () => {
      const backups = wiring();
      const copy = await copyWithState(backups);
      writeFileSync(join(dirs.uploads, 'photo.png'), 'today’s photo again');
      rmSync(join(dirs.training, 'lesson.pdf'));
      writeFileSync(join(dirs.reports, 'report.xlsx'), 'today’s report');
      const before = { data: await everything(), files: allFiles() };
      const chosen = [LESSON, PHOTO, REPORT];

      const failing = jobWith(backups, () => ({}), {
        link: async (a, b) => {
          if (String(b).endsWith('report.xlsx')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
          await link(a, b);
        },
      });
      await failing.start({ ...confirm(copy.id), scope: 'files', files: chosen });
      await failing.idle();
      expect(failing.status().history[0]).toMatchObject({ state: 'rolled-back', scope: 'files', error: 'The server’s disk is full.', filesKeptAside: false });
      expect({ data: await everything(), files: allFiles() }).toEqual(before);
      expect(filesUnder(asideRoot)).toEqual({});

      let reached!: () => void;
      const there = new Promise<void>((r) => (reached = r));
      const stopping = jobWith(backups, () => ({}), {
        rename: async (a, b) => {
          await rename(a, b);
          if (String(b).endsWith('photo.png')) {
            reached();
            await new Promise(() => undefined);
          }
        },
      });
      await stopping.start({ ...confirm(copy.id), scope: 'files', files: chosen });
      await there;
      expect(allFiles().uploads['photo.png']).toBe(copy.files.uploads['photo.png']); // two files are already in place
      expect(allFiles().training['lesson.pdf']).toBe(copy.files.training['lesson.pdf']);
      expect(state().current).toMatchObject({ scope: 'files', state: 'restoring', dbTouched: false, aside: [] });
      events = [];
      expect(await recoverInterruptedRestore(db, { env, cwd: BACKEND, maintenance: { pause: () => void events.push('site paused'), resume: () => void events.push('site open') } })).toBe('rolled-back');
      expect(events).toEqual([]);
      expect({ data: await everything(), files: allFiles() }).toEqual(before);
      expect(filesUnder(asideRoot)).toEqual({});
      // The stopped server's lock lapses by itself after 5 minutes (as after an interrupted backup): make them pass.
      await db.jobLock.updateMany({ where: { name: 'backup-run', lockedUntil: { lte: new Date(Date.now() + 5 * 60_000) } }, data: { lockedUntil: new Date(0) } });
      expect((await wiring().service.run('MANUAL', ids.user!)).status).toBe('OK');
    },
    LONG,
  );
});

it(
  'Everything still works after them: the data and every file of the copy',
  async () => {
    const backups = wiring();
    writeFileSync(join(dirs.uploads, 'tasks', 'deep', 'مخطط.pdf'), 'a new drawing');
    const copy = await copyWithState(backups);
    expect(Object.keys(copy.files.uploads)).toContain(DRAWING.slice('files/'.length));
    await changeEverything('five');
    const changed = allFiles();
    const started = await backups.restore.start(confirm(copy.id));
    await backups.restore.idle();
    expect(backups.restore.status().history[0]).toMatchObject({ state: 'done', scope: 'everything', filesKeptAside: true });
    expect(await fingerprint()).toEqual(copy.data);
    expect(allFiles()).toEqual(copy.files);
    expect(filesUnder(join(asideRoot, started.id, 'uploads'))).toEqual(changed.uploads);
  },
  LONG,
);
