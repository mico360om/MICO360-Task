import { resolve } from 'node:path';
import Fastify from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env';
import type { JobGate } from '../../lib/job-gate';
import { createMaintenance, registerMaintenance, type Maintenance } from '../../lib/maintenance';
import { registerWebApp } from '../../lib/web-app';
import { resolveBackupDir } from './backup-config';
import { backupExtraDirs } from './backup-wiring';
import { createPrismaBackupLock, createPrismaBackupRepository } from './prisma-backup-repository';
import { createFileRestore } from './restore-files';
import { createInPlaceRestore } from './restore-inplace';
import { createRestoreJob, createRestoreStateStore, type RestoreJobDeps } from './restore-job';

type RecoveryEnv = Pick<Env, 'BACKUP_DIR' | 'UPLOAD_DIR' | 'TRAINING_FILES_DIR' | 'MONTHLY_REPORT_FILES_DIR' | 'WEB_ROOT' | 'BACKUP_ENCRYPTION_KEY' | 'DATABASE_URL'>;

export interface RecoveryOptions {
  env: RecoveryEnv;
  /** The backend folder. */
  cwd: string;
  maintenance?: Pick<Maintenance, 'pause' | 'resume'>;
  jobs?: Pick<JobGate, 'pause' | 'resume'>;
  logger?: RestoreJobDeps['logger'];
}

/** Is there a restore the last run of the server left unfinished? (Reads one small file; no database.) */
export function restoreLeftUnfinished(env: Pick<Env, 'BACKUP_DIR' | 'UPLOAD_DIR'>, cwd: string): boolean {
  return Boolean(createRestoreStateStore(resolveBackupDir(env, cwd)).read().current);
}

/**
 * Backup and recovery (23 Dec 2026): at start, before anything else uses the database — a restore that was under
 * way when the server stopped is undone from its safety backup (restore-job.ts `recover`). With nothing left
 * unfinished this reads one small file and returns. The administrators are told later, once the server is up.
 */
export async function recoverInterruptedRestore(prisma: PrismaClient, opts: RecoveryOptions): Promise<'nothing' | 'closed' | 'rolled-back' | 'stuck' | 'resolved'> {
  const { env, cwd } = opts;
  const backupDir = resolveBackupDir(env, cwd);
  const store = createRestoreStateStore(backupDir);
  if (!store.read().current) return 'nothing';
  const notHere = async (): Promise<never> => {
    throw new Error('Only an unfinished restore is undone here.');
  };
  const job = createRestoreJob({
    store,
    lock: createPrismaBackupLock(prisma),
    ...createInPlaceRestore({
      prisma,
      databaseUrl: env.DATABASE_URL,
      encryptionKey: env.BACKUP_ENCRYPTION_KEY,
      backupDir,
      uploadDir: resolve(cwd, env.UPLOAD_DIR),
      extraDirs: backupExtraDirs(env, cwd),
      appDir: cwd,
      repo: createPrismaBackupRepository(prisma),
    }),
    files: createFileRestore({ uploadDir: resolve(cwd, env.UPLOAD_DIR), extraDirs: backupExtraDirs(env, cwd), encryptionKey: env.BACKUP_ENCRYPTION_KEY }),
    findCopy: notHere,
    safetyNeededBytes: notHere,
    makeSafetyCopy: notHere,
    pause: async () => {
      opts.maintenance?.pause();
      await opts.jobs?.pause(0);
    },
    resume: async () => {
      opts.jobs?.resume();
      opts.maintenance?.resume();
    },
    logger: opts.logger,
  });
  const result = await job.recover();
  opts.logger?.[result === 'stuck' ? 'error' : 'warn']('a restore the server left unfinished was handled at start', { result });
  return result;
}

/**
 * The site when a restore is stuck at start: only the website's own files, the liveness check and the restore
 * status answer; everything else of the API says "the site is being restored". Nothing here reads the database
 * (it holds half-loaded data), so the rest of the server is not started at all.
 */
export async function startPausedSite(opts: { port: number; host: string; webRoot: string | null; downloadsDir?: string }) {
  const app = Fastify({ logger: false });
  const maintenance = createMaintenance();
  maintenance.pause();
  registerMaintenance(app, maintenance, () => ({ restoring: true, stuck: true }));
  // The liveness check still answers (the host must not restart a paused site over and over).
  app.route({ method: 'GET', url: '/api/v1/health', handler: async () => ({ data: { status: 'ok', database: 'restoring', timestamp: new Date().toISOString() } }) });
  if (opts.webRoot) await registerWebApp(app, { root: opts.webRoot, downloadsDir: opts.downloadsDir });
  await app.listen({ port: opts.port, host: opts.host });
  return app;
}
