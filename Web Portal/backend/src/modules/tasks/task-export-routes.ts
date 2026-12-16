import type { FastifyInstance } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { buildXlsx, XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import { BRAND, fileSlug } from '../../lib/export-format';
import { requestLang } from '../../lib/export-i18n';
import { readProjectPicture } from '../../lib/pdf-image';
import { withoutHiddenBlockers } from '../activity/hidden-blockers';
import { taskPdf, taskSheets, withPictures, type TaskExportData, type TaskExportLink, type TaskExportSource } from './task-export';
import type { PdfBrand } from '../companies/company-branding';

export interface TaskExportRouteDeps {
  guard: AuthGuard;
  source: TaskExportSource;
  /** Who may see a task (as for GET /tasks/:id); undefined leaves the routes open (unit tests). */
  canViewTask?: (userId: string, roles: string[], taskId: string) => Promise<boolean>;
  /** Who may see a meeting: the meeting a task came from is named only to them (as GET /tasks/:id does); undefined names it to all (unit tests). */
  canViewMeeting?: (userId: string, roles: string[], meetingId: string) => Promise<boolean>;
  /** The signed-in user's name, shown as the document's author. */
  userName?: (userId: string) => Promise<string | null>;
  timeZone: string;
  /** Reads an attached file's stored bytes (by its storage key), so the PDF shows the task's pictures; without it they are listed. */
  readAttachment?: (storageKey: string) => Promise<Buffer | null>;
  /** Makes a small picture a PDF can print (a JPEG thumbnail) from a stored one; without it a JPEG or PNG is printed as stored. */
  pictureThumbnail?: (raw: Buffer) => Promise<Buffer | null>;
  /** Reads the project's uploaded picture ('/uploads/…') for the PDF's badge, as the minutes PDF does. */
  readProjectImage?: (imageUrl: string) => Promise<Buffer | null>;
  /** Converts a project picture the PDF can't take as stored (WebP, GIF, some PNGs). */
  printableProjectImage?: (raw: Buffer) => Promise<Buffer | null>;
  /** 1.23.11: makes the project picture the size its badge prints it at (≤ 200 dpi); without it, as above. */
  fitProjectImage?: (raw: Buffer) => Promise<Buffer | null>;
  /** Companies: the task's project's company brand on its PDF (name with 2+ companies, logo); absent: the site's. */
  pdfBrand?: (taskId: string) => Promise<PdfBrand>;
}

/** Linked tasks are checked this many at a time. */
const CHECK_AT_ONCE = 10;

/**
 * The task as this reader may see it, as the website shows it to them: the meeting it came from is
 * named only to someone who can see that meeting (anyone else is told only that there is one), and
 * a dependency never reveals a task they can't open.
 */
async function asSeenBy(data: TaskExportData, user: { id: string; roles?: string[] }, deps: TaskExportRouteDeps): Promise<TaskExportData> {
  const roles = user.roles ?? [];
  const meeting = data.meeting && deps.canViewMeeting && !(await deps.canViewMeeting(user.id, roles, data.meeting.id)) ? { id: data.meeting.id, title: null, startAt: null } : data.meeting;
  const canView = deps.canViewTask;
  if (!canView) return { ...data, meeting };
  const ids = [...new Set([...data.blockedBy, ...data.blocks].map((d) => d.id))];
  const open = new Set<string>();
  for (let i = 0; i < ids.length; i += CHECK_AT_ONCE) {
    const batch = ids.slice(i, i + CHECK_AT_ONCE);
    const seen = await Promise.all(batch.map((taskId) => canView(user.id, roles, taskId)));
    batch.forEach((taskId, j) => seen[j] && open.add(taskId));
  }
  const visible = (list: TaskExportLink[]) => list.filter((d) => open.has(d.id));
  // The activity names a blocker only to someone who can open it, as the task's timeline does.
  const activity = await withoutHiddenBlockers(data.activity, (taskId) => (open.has(taskId) ? Promise.resolve(true) : canView(user.id, roles, taskId)));
  return { ...data, meeting, blockedBy: visible(data.blockedBy), blocks: visible(data.blocks), activity };
}

/** The task with what only its PDF shows: the project's picture and the task's own pictures. */
async function forPdf(data: TaskExportData, deps: TaskExportRouteDeps): Promise<TaskExportData> {
  const [projectImage, withFiles] = await Promise.all([
    readProjectPicture(data.projectImageUrl, deps.readProjectImage, deps.printableProjectImage, deps.fitProjectImage),
    deps.readAttachment ? withPictures(data, { read: deps.readAttachment, thumbnail: deps.pictureThumbnail }) : data,
  ]);
  return projectImage ? { ...withFiles, projectImage } : withFiles;
}

/** GET /tasks/:id/export.xlsx and /tasks/:id/export.pdf — one task as a document, for anyone who can open it. */
export async function registerTaskExportRoutes(app: FastifyInstance, deps: TaskExportRouteDeps): Promise<void> {
  /** Companies: the PDF's company name and logo (read after the access check; nothing when it can't be read). */
  const companyOf = async (taskId: string): Promise<{ companyName?: string; logo?: Buffer }> => {
    const b = deps.pdfBrand ? await deps.pdfBrand(taskId).catch(() => null) : null;
    return { ...(b?.companyName ? { companyName: b.companyName } : {}), ...(b?.logo ? { logo: b.logo } : {}) };
  };
  for (const format of ['xlsx', 'pdf'] as const) {
    app.get(`/tasks/:id/export.${format}`, { preHandler: deps.guard.authenticate }, async (req, reply) => {
      const { id } = req.params as { id: string };
      const user = req.user!;
      const notFound = () => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Task not found.' } });
      if (deps.canViewTask && !(await deps.canViewTask(user.id, user.roles ?? [], id))) return notFound();
      const loaded = await deps.source.load(id);
      if (!loaded) return notFound();
      const data = await asSeenBy(loaded, user, deps);
      const lang = await requestLang(req);
      const ctx = { generatedAt: new Date(), timeZone: deps.timeZone, generatedBy: (await deps.userName?.(user.id)) ?? null, lang };
      const file = `${data.key}-${fileSlug(data.title)}.${format}`;
      const body =
        format === 'xlsx'
          ? buildXlsx(taskSheets(data, ctx), { title: `${data.key} · ${data.title}`, brand: BRAND, lang }, ctx.generatedAt)
          : taskPdf(await forPdf(data, deps), { ...ctx, ...(await companyOf(id)) });
      return reply
        .header('Content-Type', format === 'xlsx' ? XLSX_CONTENT_TYPE : 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${file}"`)
        .header('Cache-Control', 'no-store')
        .send(body);
    });
  }
}
