import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env';
import { todayKey } from '../../lib/due-date';
import { backupExtraDirs } from '../backups/backup-wiring';
import { resolveBackupDir } from '../backups/backup-config';
import { diskFree } from '../backups/backup-space';
import { prismaSettingKeyValue } from '../backups/drive-connection';
import { cached, folderBytes, foldersBytes } from './folder-size';
import { createPrismaUsageData } from './prisma-usage-data';
import { createUsageService, type UsageServiceDeps } from './usage-service';

export const USAGE_SETTING_KEY = 'system-usage';
const ONE_MINUTE = 60 * 1000;
const SIX_HOURS = 6 * 60 * 60 * 1000;

/** The words of the warning (the bell notice and the email); `{…}` holes so the Arabic catalog matches them. */
export const USAGE_WORDS = {
  title: (percent: 80 | 90) => `Hosting space is ${percent}% full`,
  body: (used: string, plan: string) => `${used} GB of ${plan} GB is used. Open System Usage to see what uses the space.`,
};
export const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1);

type UsageEnv = Pick<Env, 'BACKUP_DIR' | 'UPLOAD_DIR' | 'TRAINING_FILES_DIR' | 'MONTHLY_REPORT_FILES_DIR' | 'WEB_ROOT'>;

/** The folder a deploy replaces: the repository root when started by server.mjs, else the backend. */
function appFolder(cwd: string): string {
  const root = resolve(cwd, '..', '..');
  return existsSync(join(root, 'server.mjs')) ? root : cwd;
}

/** System Usage & Storage on this server: the folders counted (kept a while — a count walks every file), the service. */
export function createUsageFromPrisma(prisma: PrismaClient, opts: { env: UsageEnv; cwd: string; timeZone: string; alertAdmins: UsageServiceDeps['alertAdmins'] }) {
  const { env, cwd } = opts;
  const uploadDir = resolve(cwd, env.UPLOAD_DIR);
  const backupDir = resolveBackupDir(env, cwd);
  const fileDirs = [uploadDir, ...backupExtraDirs(env, cwd).map((d) => d.dir)];
  const appDir = appFolder(cwd);
  const data = createPrismaUsageData(prisma);
  const service = createUsageService({
    data,
    folders: {
      files: cached(() => foldersBytes(fileDirs, [backupDir]), ONE_MINUTE),
      backups: cached(() => folderBytes(backupDir), ONE_MINUTE),
      // The site's own code and packages: everything in the app folder that isn't counted above. It only changes
      // with a release, and it is the slowest count, so it is kept longest.
      // In the background: the page never waits for it once a day's row exists (that row's value is shown meanwhile).
      application: cached(() => folderBytes(appDir, [...fileDirs, backupDir]), SIX_HOURS, Date.now, {
        background: true,
        whileCold: async () => (await data.days(new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10))).at(-1)?.applicationBytes ?? null,
      }),
      free: () => diskFree(uploadDir),
    },
    kv: prismaSettingKeyValue(prisma, USAGE_SETTING_KEY),
    alertAdmins: opts.alertAdmins,
    today: () => todayKey(opts.timeZone),
  });
  return { service, routes: { service } };
}
