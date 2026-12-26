import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { ENV_NAMES, type Env } from '../../config/env';
import { ConflictError } from '../../lib/http-errors';
import { secretBoxFromEnv } from '../settings/secret-box';
import type { JobGate } from '../../lib/job-gate';
import type { Maintenance } from '../../lib/maintenance';
import { verifyArchive, writeBackupArchive } from './backup-archive';
import { hostingSettings } from './hosting-settings';
import { backupDirProblem, isInside, resolveBackupDir } from './backup-config';
import type { BackupRouteDeps } from './backup-routes';
import { createBackupService, noticesIn, type BackupServiceDeps } from './backup-service';
import { BACKUP_SETTINGS_KEY, createBackupSettingsStore } from './backup-settings';
import { createFileRestore } from './restore-files';
import { createInPlaceRestore } from './restore-inplace';
import { createRestoreJob, createRestoreStateStore, type RestoreJobDeps } from './restore-job';
import { diskFree, estimateBackupBytes } from './backup-space';
import { createBackupDrive, createDriveConnectionStore, prismaSettingKeyValue } from './drive-connection';
import { createGoogleDrive, googleUrls } from './google-drive';
import { createOneTimeTokens } from './one-time-tokens';
import { createPrismaBackupLock, createPrismaBackupRepository } from './prisma-backup-repository';
import { prismaSqlRunner } from './sql-runner';
import { trainingFilesDirFor } from '../training/training-files';
import { MONTHLY_REPORT_FILES_NAME, monthlyReportFilesDirFor } from '../monthly-reports/report-files';

type BackupEnv = Pick<
  Env,
  | 'NODE_ENV'
  | 'BACKUP_DIR'
  | 'UPLOAD_DIR'
  | 'TRAINING_FILES_DIR'
  | 'MONTHLY_REPORT_FILES_DIR'
  | 'WEB_ROOT'
  | 'BACKUP_ENCRYPTION_KEY'
  | 'BACKUP_NIGHTLY'
  | 'BACKUP_WARN_GB'
  | 'GOOGLE_CLIENT_ID'
  | 'GOOGLE_CLIENT_SECRET'
  | 'GOOGLE_REDIRECT_URI'
  | 'BACKUP_GOOGLE_TEST_BASE_URL'
  | 'API_BASE_URL'
  | 'APP_URL'
  | 'JWT_ACCESS_SECRET'
  | 'SECRETS_ENCRYPTION_KEY'
  | 'DATABASE_URL'
>;

export interface BackupWiringOptions {
  env: BackupEnv;
  /** The backend folder the server runs in (relative settings are read from it). */
  cwd: string;
  appVersion: string;
  timeZone: string;
  weekStart: () => Promise<0 | 1 | 6>;
  alertAdmins?: BackupServiceDeps['alertAdmins'];
  isActiveAdmin?: (userId: string) => Promise<boolean>;
  logger?: BackupServiceDeps['logger'];
  /** One-click Restore pauses the site and the background jobs through these (absent: nothing to pause — tools, tests). */
  maintenance?: Pick<Maintenance, 'pause' | 'resume' | 'drained'>;
  jobs?: Pick<JobGate, 'pause' | 'resume'>;
  /** Tells the administrators about a restore (bell + email) and writes the audit entry. */
  announceRestore?: RestoreJobDeps['announce'];
}

/** How long a pause waits for requests and background jobs under way before the data is replaced anyway. */
const PAUSE_GRACE_MS = 20 * 1000;

/** The folder a deploy replaces: the repository root when started by server.mjs, else the backend. */
function appFolder(cwd: string): string {
  const root = resolve(cwd, '..', '..');
  return existsSync(join(root, 'server.mjs')) ? root : cwd;
}

/**
 * The private folders every copy holds beside the uploads (never served): the Training Center's files and the
 * monthly reports' attached files.
 */
export function backupExtraDirs(env: Pick<Env, 'UPLOAD_DIR' | 'TRAINING_FILES_DIR' | 'MONTHLY_REPORT_FILES_DIR' | 'WEB_ROOT'>, cwd: string): { dir: string; name: string }[] {
  return [
    { dir: trainingFilesDirFor(env, cwd), name: 'training-files' },
    { dir: monthlyReportFilesDirFor(env, cwd), name: MONTHLY_REPORT_FILES_NAME },
  ];
}

/** Everything the backups need on this server: the service, Google Drive and the routes' parts. */
export function createBackupsFromPrisma(prisma: PrismaClient, opts: BackupWiringOptions) {
  const { env, cwd } = opts;
  const backupDir = resolveBackupDir(env, cwd);
  const uploadDir = resolve(cwd, env.UPLOAD_DIR);
  // The Training Center's files and the monthly reports' files (beside the uploads, never served) are in every copy too.
  const extraDirs = backupExtraDirs(env, cwd);
  const webRoot = env.WEB_ROOT ? resolve(cwd, env.WEB_ROOT) : null;
  const appDir = appFolder(cwd);
  const sql = prismaSqlRunner(prisma);

  const google =
    env.GOOGLE_CLIENT_ID.trim() && env.GOOGLE_CLIENT_SECRET.trim()
      ? createGoogleDrive({
          clientId: env.GOOGLE_CLIENT_ID.trim(),
          clientSecret: env.GOOGLE_CLIENT_SECRET.trim(),
          redirectUri: env.GOOGLE_REDIRECT_URI.trim() || `${env.API_BASE_URL.replace(/\/+$/, '')}/api/v1/backups/google/callback`,
          urls: googleUrls(env.BACKUP_GOOGLE_TEST_BASE_URL || undefined),
        })
      : null;
  const drive = createBackupDrive({
    google,
    store: createDriveConnectionStore(prismaSettingKeyValue(prisma), secretBoxFromEnv(env)),
    tokens: createOneTimeTokens({ secret: env.JWT_ACCESS_SECRET, purpose: 'drive-connect' }),
    logger: opts.logger,
  });

  // Admin → Backups: how often, the hour and how many copies (BACKUP_NIGHTLY stays the starting value of on/off).
  const settings = createBackupSettingsStore(prismaSettingKeyValue(prisma, BACKUP_SETTINGS_KEY), env.BACKUP_NIGHTLY);
  const repo = createPrismaBackupRepository(prisma);
  // One lock for backups and restores: only one of either runs at a time.
  const lock = createPrismaBackupLock(prisma);
  const neededSpace = () => estimateBackupBytes(sql, uploadDir, extraDirs.map((x) => x.dir));

  const service = createBackupService({
    repo,
    lock,
    settings: () => settings.read(),
    // Check this copy (and every new copy): every table and file read back against its checksum.
    verifyCopy: (path) => verifyArchive(path, env.BACKUP_ENCRYPTION_KEY || undefined),
    writeArchive: (o) =>
      writeBackupArchive({ ...o, sql, uploadDir, appVersion: opts.appVersion, encryptionKey: env.BACKUP_ENCRYPTION_KEY || undefined, settings: () => hostingSettings(ENV_NAMES, process.env), pauseMs: 5, excludeDirs: [backupDir], extraDirs }),
    backupDir,
    // In production a folder inside the app is refused (a deployment replaces it); elsewhere it is warned about.
    dirProblem: backupDirProblem(backupDir, { uploadDir, webRoot, assetsDir: resolve(cwd, 'assets'), appDir, production: env.NODE_ENV === 'production' }),
    dirInsideApp: isInside(backupDir, appDir),
    encryptionKey: env.BACKUP_ENCRYPTION_KEY,
    nightlyEnabled: env.BACKUP_NIGHTLY,
    timeZone: opts.timeZone,
    weekStart: opts.weekStart,
    freeSpace: diskFree,
    neededSpace,
    alertAdmins: opts.alertAdmins,
    notices: noticesIn(prismaSettingKeyValue(prisma, 'backups.notices')),
    production: env.NODE_ENV === 'production',
    warnBytes: env.BACKUP_WARN_GB * 1024 * 1024 * 1024,
    drive,
    logger: opts.logger,
  });

  // Only chosen files of a copy: the list of what is inside, and putting them back while the site stays open.
  const files = createFileRestore({ uploadDir, extraDirs, encryptionKey: env.BACKUP_ENCRYPTION_KEY });

  // One-click Restore (restore-job.ts has the steps; restore-inplace.ts the parts that touch this server's data).
  const restore = createRestoreJob({
    store: createRestoreStateStore(backupDir),
    lock,
    ...createInPlaceRestore({ prisma, databaseUrl: env.DATABASE_URL, encryptionKey: env.BACKUP_ENCRYPTION_KEY, backupDir, uploadDir, extraDirs, appDir: cwd, repo }),
    files,
    findCopy: async (id) => {
      const row = await service.copyFor(id);
      return row ? { id: row.id, fileName: row.fileName!, path: row.path, createdAt: row.startedAt, checkStatus: row.checkStatus ?? null } : null;
    },
    safetyNeededBytes: neededSpace,
    makeSafetyCopy: async (byId) => {
      const row = await service.safetyCopy(byId);
      return { id: row.id, fileName: row.fileName!, path: join(backupDir, row.fileName!) };
    },
    pause: async () => {
      opts.maintenance?.pause();
      await Promise.all([opts.jobs?.pause(PAUSE_GRACE_MS), opts.maintenance?.drained(PAUSE_GRACE_MS)]);
    },
    resume: async () => {
      opts.jobs?.resume();
      opts.maintenance?.resume();
    },
    announce: opts.announceRestore,
    logger: opts.logger,
  });

  const routes: Omit<BackupRouteDeps, 'guard' | 'audit'> = {
    service,
    settings,
    restore,
    copyFiles: async (id, query) => {
      const copy = await service.copyFor(id);
      if (!copy) return null;
      if (copy.checkStatus === 'DAMAGED') throw new ConflictError('This copy is damaged, so it can’t be restored. Choose another copy.', 'BACKUP_DAMAGED');
      if (copy.checkStatus === 'KEY') throw new ConflictError('This copy is locked with a different backup key, so it can’t be restored on this server.', 'BACKUP_KEY');
      return files.list(copy, query);
    },
    userName: async (userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, username: true } });
      return u ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username || '' : '';
    },
    drive,
    downloads: createOneTimeTokens({ secret: env.JWT_ACCESS_SECRET, purpose: 'backup-download' }),
    isActiveAdmin: opts.isActiveAdmin ?? (async () => false),
    appUrl: env.APP_URL,
  };
  return { service, drive, routes, backupDir, restore, settings };
}
