import { createReadStream } from 'node:fs';
import { z } from 'zod';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import { ConflictError, NotFoundError } from '../../lib/http-errors';
import type { BackupService } from './backup-service';
import { backupSettingsInput, type BackupSettingsStore } from './backup-settings';
import { MAX_CHOSEN_FILES, type CopyFilesPage, type CopyFilesQuery } from './restore-files';
import type { RestoreJob } from './restore-job';
import { restoreAction } from './restore-words';
import type { createBackupDrive } from './drive-connection';
import type { OneTimeTokens } from './one-time-tokens';

export interface BackupRouteDeps {
  guard: AuthGuard;
  service: Pick<BackupService, 'overview' | 'start' | 'fileFor'> & Partial<Pick<BackupService, 'startCheck' | 'deleteCopy'>>;
  /** Admin → Backups: how often, the hour, how many copies (the settings store). */
  settings?: BackupSettingsStore;
  /** One-click Restore, and the restore history. */
  restore?: Pick<RestoreJob, 'start' | 'status'>;
  /** The files inside a copy, for a restore of only chosen ones (null: no such copy). `started`: the copy is being opened for it now. */
  copyFiles?: (id: string, query: CopyFilesQuery) => Promise<{ page: CopyFilesPage; started: boolean } | null>;
  /** The person's name, for the restore history (kept outside the database). */
  userName?: (userId: string) => Promise<string>;
  drive: Pick<ReturnType<typeof createBackupDrive>, 'connectUrl' | 'complete' | 'disconnect'>;
  /** Signs the short-lived download links (purpose: backup downloads). */
  downloads: OneTimeTokens;
  /** Is this person (still) an active administrator? Checked when a download link is used. */
  isActiveAdmin: (userId: string) => Promise<boolean>;
  audit?: AuditService;
  /** Where the web app is: Google sends the administrator back to its System Settings. */
  appUrl: string;
}

/** Download links work once, for two minutes. */
const LINK_TTL_MS = 2 * 60 * 1000;
const idParam = z.object({ id: z.string().min(1).max(64) });
const tokenQuery = z.object({ token: z.string().max(2000).default('') });
const restoreBody = z.object({ copyId: z.string().min(1).max(64), word: z.string().max(50), password: z.string().max(200),
  // Part 2: only the database, or only chosen files. Without it: everything, as before.
  scope: z.enum(['everything', 'database', 'files']).optional(),
  files: z.array(z.string().min(1).max(4200)).max(MAX_CHOSEN_FILES).optional(),
});
const filesQuery = z.object({
  q: z.string().max(200).optional(),
  show: z.enum(['all', 'missing']).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
const callbackQuery = z.object({ code: z.string().max(2000).optional(), state: z.string().max(2000).optional(), error: z.string().max(200).optional() });

/** A plain-text answer for a link opened in the browser (not by the app's own code). */
function plain(reply: FastifyReply, status: number, text: string) {
  return reply.status(status).header('content-type', 'text/plain; charset=utf-8').header('cache-control', 'no-store').send(text);
}

/**
 * System Settings → Backups (administrators only): the overview, "Back up now", downloading a copy
 * (a 2-minute single-use link, so a big file streams straight to disk), and Google Drive.
 */
export async function registerBackupRoutes(app: FastifyInstance, deps: BackupRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN') };
  const record = (entry: { userId: string | null; ip: string | null; action: string; entityId?: string | null; oldValue?: unknown; newValue?: unknown }) =>
    deps.audit?.record({ module: 'backups', entityId: null, oldValue: null, newValue: null, ...entry });

  // The restore under way and the restore history come from a file in the backup folder (not the database).
  app.get('/backups', admin, async () => ({ data: { ...(await deps.service.overview()), restore: deps.restore ? deps.restore.status() : { current: null, history: [] } } }));

  // How often, the hour, and how many copies to keep. A wrong value is refused whole. A field a page from the version
  // before doesn't know (hourly and monthly copies) keeps what is saved.
  app.put('/backups/settings', admin, async (req) => {
    if (!deps.settings) throw new NotFoundError();
    const next = backupSettingsInput.parse(req.body);
    const before = await deps.settings.read();
    const saved = await deps.settings.write({ ...before, ...next });
    await record({ userId: req.user!.id, ip: req.ip ?? null, action: 'backup.settings', oldValue: before, newValue: saved });
    return { data: saved };
  });

  // Check this copy: read back in the background; the list says how it went.
  app.post('/backups/:id/check', admin, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const started = deps.service.startCheck ? await deps.service.startCheck(id) : null;
    if (!started) throw new NotFoundError('That copy is no longer kept.');
    if (started.started) await record({ userId: req.user!.id, ip: req.ip ?? null, action: 'backup.check', entityId: id });
    return reply.status(202).send({ data: started });
  });

  // Delete one copy from the server (confirmed in the page; the only good copy left is refused).
  app.delete('/backups/:id', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    if (deps.restore?.status().current) throw new ConflictError('A backup or a restore is running. Wait for it to finish, then delete the copy.', 'BACKUP_RUNNING');
    const gone = deps.service.deleteCopy ? await deps.service.deleteCopy(id) : null;
    if (!gone) throw new NotFoundError('That copy is no longer kept.');
    await record({ userId: req.user!.id, ip: req.ip ?? null, action: 'backup.delete', entityId: id, oldValue: { fileName: gone.fileName, copyMadeAt: gone.createdAt.toISOString(), sizeBytes: gone.sizeBytes, madeBy: gone.trigger } });
    return { data: { deleted: true } };
  });

  // The files inside a copy: name, size, and missing / different / the same now. The first call opens the copy in the
  // background and answers { state: 'reading' }; the page asks again until the list is there.
  app.get('/backups/:id/files', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    const query = filesQuery.parse(req.query);
    const listed = deps.copyFiles ? await deps.copyFiles(id, query) : null;
    if (!listed) throw new NotFoundError('That copy is no longer kept.');
    if (listed.started) await record({ userId: req.user!.id, ip: req.ip ?? null, action: 'backup.files-list', entityId: id });
    return { data: listed.page };
  });

  // One-click Restore: the typed word and the person's own password are checked here, on the server, every time.
  app.post('/backups/restore-now', admin, async (req, reply) => {
    if (!deps.restore) throw new NotFoundError();
    const body = restoreBody.parse(req.body);
    const by = { id: req.user!.id, name: (await deps.userName?.(req.user!.id).catch(() => '')) || 'An administrator' };
    let started;
    try {
      started = await deps.restore.start({ ...body, by });
    } catch (err) {
      // A refusal is kept too (who tried, which copy, why) — never the password or the typed word.
      await record({ userId: req.user!.id, ip: req.ip ?? null, action: restoreAction(body.scope, 'refused'), entityId: body.copyId, newValue: { reason: err instanceof Error ? err.message : 'refused' } });
      throw err;
    }
    await record({ userId: req.user!.id, ip: req.ip ?? null, action: restoreAction(body.scope, 'start'), entityId: body.copyId, newValue: { restoreId: started.id, copy: started.copyFileName, copyMadeAt: started.copyCreatedAt, ...(body.files ? { fileCount: body.files.length, files: body.files.slice(0, 50) } : {}) } });
    return reply.status(202).send({ data: started });
  });

  app.post('/backups', admin, async (req, reply) => {
    const run = await deps.service.start(req.user!.id);
    await record({ userId: req.user!.id, ip: req.ip ?? null, action: 'backup.create', entityId: run.id });
    return reply.status(202).send({ data: { id: run.id, status: run.status, trigger: run.trigger, startedAt: run.startedAt } });
  });

  app.post('/backups/:id/download-link', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    const file = await deps.service.fileFor(id);
    if (!file) throw new NotFoundError('That copy is no longer kept.');
    const token = deps.downloads.issue({ id, userId: req.user!.id }, LINK_TTL_MS);
    await record({ userId: req.user!.id, ip: req.ip ?? null, action: 'backup.download-link', entityId: id, newValue: { fileName: file.fileName } });
    return { data: { url: `/api/v1/backups/download?${new URLSearchParams({ token })}` } };
  });

  // Opened by the browser itself (a plain navigation): the signed link stands in for the sign-in.
  app.get('/backups/download', async (req, reply) => {
    const { token } = tokenQuery.parse(req.query);
    const link = deps.downloads.verify(token);
    if (!link?.id || !link.userId) return plain(reply, 410, 'This download link has expired or was already used. Go back to Admin → Backups and press Download again.');
    if (!(await deps.isActiveAdmin(link.userId))) return plain(reply, 403, 'Only administrators can download backups.');
    const file = await deps.service.fileFor(link.id);
    if (!file) return plain(reply, 404, 'That copy is no longer kept.');
    await record({ userId: link.userId, ip: req.ip ?? null, action: 'backup.download', entityId: link.id, newValue: { fileName: file.fileName, sizeBytes: file.sizeBytes } });
    return reply
      .header('content-type', file.fileName.endsWith('.enc') ? 'application/octet-stream' : 'application/gzip')
      .header('content-length', String(file.sizeBytes))
      .header('content-disposition', `attachment; filename="${file.fileName}"`)
      .header('cache-control', 'no-store')
      .send(createReadStream(file.path));
  });

  app.post('/backups/google/connect', admin, async (req) => ({ data: { url: deps.drive.connectUrl(req.user!.id) } }));

  // Google sends the administrator here after the consent screen.
  app.get('/backups/google/callback', async (req, reply) => {
    const answer = callbackQuery.safeParse(req.query);
    const done = answer.success ? await deps.drive.complete(answer.data) : { result: 'failed' as const, userId: null, email: null };
    if (done.result === 'connected') await record({ userId: done.userId, ip: req.ip ?? null, action: 'backup.drive-connect', newValue: { email: done.email } });
    return reply.redirect(`${deps.appUrl.replace(/\/+$/, '')}/admin/backups?drive=${done.result}`, 302);
  });

  app.delete('/backups/google', admin, async (req) => {
    const gone = await deps.drive.disconnect();
    await record({ userId: req.user!.id, ip: req.ip ?? null, action: 'backup.drive-disconnect', oldValue: gone ? { email: gone.email } : null });
    return { data: { disconnected: true } };
  });
}
