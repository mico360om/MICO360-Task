import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { verifyPassword } from '../../lib/password';
import type { ArchiveCheck } from './backup-archive';
import { isBackupFileName } from './backup-config';
import { RestoreError } from './backup-errors';
import type { BackupRepository, BackupRunRecord } from './backup-repository';
import { BACKUP_SETTINGS_KEY } from './backup-settings';
import { diskFree } from './backup-space';
import { prismaSettingKeyValue } from './drive-connection';
import { checkRestorable, restoreBackup, runPrismaCli } from './restore';
import type { MovedFolder, RestoreJobDeps } from './restore-job';

/**
 * Backup and recovery (23 Dec 2026): the real parts of the Restore button — the ones that touch this server's
 * database and file folders. (restore-job.ts decides the order and what happens when one of them fails.)
 */
export interface InPlaceRestoreOptions {
  prisma: PrismaClient;
  /** The live database's address (the restore loads into it). */
  databaseUrl: string;
  /** BACKUP_ENCRYPTION_KEY ('' = copies are not locked). */
  encryptionKey?: string;
  backupDir: string;
  uploadDir: string;
  /** The private folders every copy holds beside the uploads (Training Center files, monthly reports' files). */
  extraDirs: { dir: string; name: string }[];
  /** The backend folder: its prisma/ folder holds the database changes and the Prisma CLI is one of its packages. */
  appDir: string;
  repo: Pick<BackupRepository, 'ok' | 'relist'>;
  now?: () => Date;
}

/** Extra room asked for on top of what the copy holds. */
const SPARE = 50 * 1024 * 1024;
const ASIDE_FOLDER = '.restored-aside';

interface Carry {
  copies: (Omit<BackupRunRecord, 'startedAt' | 'finishedAt' | 'checkedAt'> & { startedAt: string; finishedAt: string | null; checkedAt?: string | null })[];
  maxTokenVersion: number;
  /** Admin → Backups as it is today (absent: never saved here, the copy's own is then used). */
  settings?: unknown;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A folder renamed, tried a few times: on Windows a file being read for a moment makes the first try fail. */
async function moveFolder(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  for (let i = 0; ; i += 1) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (code === 'EXDEV') throw new RestoreError(`The folder ${from} can’t be moved aside: ${dirname(to)} is on another disk.`);
      if (i >= 9 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(code)) throw err;
      await sleep(300);
    }
  }
}

export type InPlaceRestoreParts = Pick<
  RestoreJobDeps,
  'verifyPassword' | 'checkCopy' | 'freeSpace' | 'snapshot' | 'planAside' | 'moveAside' | 'putBack' | 'removeAside' | 'load' | 'loadSafety' | 'safetyPath' | 'afterLoad'
>;

export function createInPlaceRestore(opts: InPlaceRestoreOptions): InPlaceRestoreParts {
  const { prisma } = opts;
  const now = opts.now ?? (() => new Date());
  const backupSettings = prismaSettingKeyValue(prisma, BACKUP_SETTINGS_KEY);
  const key = opts.encryptionKey || undefined;
  const migrationsDir = join(opts.appDir, 'prisma', 'migrations');
  const schemaFile = join(opts.appDir, 'prisma', 'schema.prisma');
  const prismaCli = () => createRequire(join(opts.appDir, 'package.json')).resolve('prisma/build/index.js');
  const folders = [opts.uploadDir, ...opts.extraDirs.map((x) => x.dir)];
  /** The copy checked in the "checking" step, so loading does not read it all a second time first. */
  const checked = new Map<string, ArchiveCheck>();

  /** After the copy's own tables are in: the database changes this version has on top of the copy's. */
  async function bringUpToDate(): Promise<void> {
    const run = await runPrismaCli(prismaCli(), ['migrate', 'deploy'], {
      cwd: opts.appDir,
      env: { ...process.env, DATABASE_URL: opts.databaseUrl, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    });
    if (run.status !== 0) throw new RestoreError(`The restored database could not be brought up to this version:\n${run.tail || 'no output'}`);
  }

  return {
    async verifyPassword(userId, password) {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
      return Boolean(user?.passwordHash) && verifyPassword(password, user!.passwordHash);
    },

    async checkCopy(path) {
      const check = await checkRestorable(path, key, migrationsDir);
      checked.clear();
      checked.set(path, check);
      const tables = check.manifest.database.tables.reduce((n, t) => n + t.bytes, 0);
      // The copy's files, its tables twice (rows and their indexes), and some to spare.
      return { neededBytes: check.manifest.files.bytes + 2 * tables + SPARE, databaseBytes: 2 * tables + SPARE };
    },

    async freeSpace() {
      const sizes = (await Promise.all([diskFree(opts.backupDir), diskFree(opts.uploadDir)])).filter((n): n is number => n !== null);
      return sizes.length ? Math.min(...sizes) : null;
    },

    async snapshot(): Promise<Carry> {
      const [copies, top, settings] = await Promise.all([opts.repo.ok(), prisma.user.aggregate({ _max: { tokenVersion: true } }), backupSettings.read()]);
      return {
        copies: copies.map((c) => ({ ...c, startedAt: c.startedAt.toISOString(), finishedAt: c.finishedAt?.toISOString() ?? null, checkedAt: c.checkedAt?.toISOString() ?? null })),
        maxTokenVersion: top._max.tokenVersion ?? 0,
        ...(settings === undefined ? {} : { settings }),
      };
    },

    planAside(restoreId) {
      // Beside each folder (the same disk, so moving is a rename), never inside it: the uploads folder is served.
      return folders.map((dir) => ({ dir, aside: join(dirname(dir), ASIDE_FOLDER, restoreId.replace(/[^A-Za-z0-9-]/g, ''), basename(dir)) }));
    },

    async moveAside(moved) {
      for (const m of moved) {
        if (!existsSync(m.dir) || existsSync(m.aside)) continue; // nothing to move, or moved already
        await moveFolder(m.dir, m.aside);
      }
    },

    async putBack(moved) {
      for (const m of moved) {
        if (!existsSync(m.aside)) continue; // never moved, or put back already
        // What the restore wrote in its place is the copy's (still in the copy): only that is removed.
        await rm(m.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
        await moveFolder(m.aside, m.dir);
      }
      await tidy(moved);
    },

    async removeAside(moved) {
      for (const m of moved) await rm(m.aside, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      await tidy(moved);
    },

    async load(path, onVerifying, { databaseOnly = false } = {}) {
      await restoreBackup({
        file: path,
        key,
        targetUrl: opts.databaseUrl,
        filesInto: databaseOnly ? null : opts.uploadDir,
        extraInto: Object.fromEntries(opts.extraDirs.map((x) => [x.name, databaseOnly ? null : x.dir])),
        force: true,
        migrationsDir,
        schemaFile,
        prismaCli: prismaCli(),
        check: checked.get(path),
        onVerifying,
      });
      await bringUpToDate();
      if (databaseOnly) return; // no file folder is touched
      // A copy without files leaves no folder: the app expects them to be there.
      for (const dir of folders) await mkdir(dir, { recursive: true });
    },

    async loadSafety(path) {
      // Today's files were only moved aside and are put back as they were: the database alone is loaded.
      await restoreBackup({ file: path, key, targetUrl: opts.databaseUrl, filesInto: null, extraInto: Object.fromEntries(opts.extraDirs.map((x) => [x.name, null])), force: true, migrationsDir, schemaFile, prismaCli: prismaCli() });
      await bringUpToDate();
    },

    safetyPath(fileName) {
      if (!isBackupFileName(fileName)) throw new RestoreError('The safety backup’s name in the restore record is not a backup file name.');
      return join(opts.backupDir, fileName);
    },

    async afterLoad(kind, carried) {
      const carry = (carried ?? { copies: [], maxTokenVersion: 0 }) as Carry;
      // The loaded database lists the copies as they were when it was copied: the safety backup and anything newer
      // are in the folder but not in its list. They are listed again, as they were.
      const rows: BackupRunRecord[] = (carry.copies ?? [])
        .filter((c) => c.fileName && isBackupFileName(c.fileName) && existsSync(join(opts.backupDir, c.fileName)))
        .map((c) => ({ ...c, startedAt: new Date(c.startedAt), finishedAt: c.finishedAt ? new Date(c.finishedAt) : null, checkedAt: c.checkedAt ? new Date(c.checkedAt) : null }));
      await opts.repo.relist?.(rows);
      // How often and how many copies are kept stays as it is today: the older numbers of the copy would make the next
      // backup remove copies that are meant to be kept.
      if (carry.settings !== undefined) await backupSettings.write(carry.settings);
      // Locks copied with the data (the backup's own was held while the copy was made) belong to nobody now.
      await prisma.jobLock.updateMany({ data: { lockedUntil: new Date(0) } });
      if (kind !== 'restored') return;
      // Everyone signs in again: every session version is raised above any that was handed out before the restore
      // (the copy's own numbers are older, so "one more" alone could match a token still in someone's browser).
      const at = now();
      const floor = Number(carry.maxTokenVersion) || 0;
      await prisma.user.updateMany({ where: { tokenVersion: { lt: floor } }, data: { tokenVersion: floor } });
      await prisma.user.updateMany({ data: { tokenVersion: { increment: 1 } } });
      await prisma.refreshToken.updateMany({ where: { revokedAt: null }, data: { revokedAt: at } });
      // A session version raised ends calendar feed links too (as every "sign out everywhere" does).
      await prisma.calendarFeed.deleteMany({});
    },
  };

  /** Removes the (now empty) folders the moved ones were kept in; anything else in them stays. */
  async function tidy(moved: MovedFolder[]): Promise<void> {
    const { rmdir } = await import('node:fs/promises');
    for (const m of moved) {
      await rmdir(dirname(m.aside)).catch(() => undefined);
      await rmdir(dirname(dirname(m.aside))).catch(() => undefined);
    }
  }
}
