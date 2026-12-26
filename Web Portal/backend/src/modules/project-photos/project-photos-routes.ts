import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import type { PdfBrand } from '../companies/company-branding';
import type { MeetingView } from '../meetings/invitee-view';
import { ForbiddenError, HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { shiftDayKey, zonedDayKey, zonedStartOfDay } from '../../lib/due-date';
import { fileSlug } from '../../lib/export-format';
import { requestLang, words } from '../../lib/export-i18n';
import { readProjectPicture } from '../../lib/pdf-image';
import { closedSignal } from '../../lib/pdf-worker';
import { viewerOfRequest, type FileLinks } from '../files/file-links';
import type { PictureReader } from '../tasks/task-export';
import type { RenderPhotoPdf } from './photo-pdf-run';
import type { PhotoKind, PhotoPlace, PhotoRange, PhotoRow, ProjectPhotosSource } from './project-photos-source';

/**
 * The project page's Photos tab (27 Dec 2026, docs/superpowers/specs/2026-12-27-photos-decisions-helper-design.md §1):
 *
 *   GET  /projects/:id/photos      the pictures on its tasks and on its meetings' notes, the newest first, for whoever
 *                                  may open the project; a meeting's only for who can open that meeting in full
 *   POST /projects/:id/photos.pdf  the ticked ones as a PDF for the client, for whoever runs the project
 *
 * A meeting the person can't open leaves no trace: no picture, no count, no place in the paging, and its picture's id
 * sent for the PDF gets the same answer as an id that isn't there. The files themselves are opened through the same
 * signed links as everywhere (modules/files), each checked again when it is opened. A client account is refused by
 * the guard's route table.
 */
export interface ProjectPhotosRouteDeps {
  guard: AuthGuard;
  source: ProjectPhotosSource;
  render: RenderPhotoPdf;
  canViewProject: (userId: string, roles: string[], projectId: string) => Promise<boolean>;
  canManageProject: (userId: string, roles: string[], projectId: string) => Promise<boolean>;
  /** How the person sees these meetings (meeting-access viewsOf). Absent: no meeting's pictures. */
  meetingViews?: (userId: string, roles: string[], meetingIds: string[]) => Promise<Map<string, MeetingView>>;
  /** Each file's link, signed for the person asking. Absent (unit tests): the stored address. */
  fileLinks?: FileLinks;
  timeZone: string;
  readAttachment?: PictureReader['read'];
  /**
   * A picture made anew at the size the PDF prints it (image-shrink toDocumentPicture for PHOTO_BOX): that leaves out
   * what the camera wrote in the file (where it was taken, by which phone). One it can't make anew is not printed:
   * the file as stored never goes into a PDF for the client.
   */
  fitPhoto?: PictureReader['thumbnail'];
  readProjectImage?: (imageUrl: string) => Promise<Buffer | null>;
  printableProjectImage?: (raw: Buffer) => Promise<Buffer | null>;
  fitProjectImage?: (raw: Buffer) => Promise<Buffer | null>;
  pdfBrand?: (projectId: string) => Promise<PdfBrand>;
  userName?: (userId: string) => Promise<string | null>;
  audit?: Pick<AuditService, 'record'>;
  /** Files per person a minute (default 5): each takes real work to make. */
  filesPerMinute?: number;
  /** How long reading the pictures may take in all; the file says how many are missing. */
  picturesTimeMs?: number;
}

/** Pictures in one answer, and in one PDF. */
export const PHOTOS_PAGE = 40;
export const MAX_PDF_PHOTOS = 60;
/** All of a file's pictures together: only met when the server can't make pictures smaller. */
const MAX_PDF_BYTES = 80 * 1024 * 1024;
const PICTURES_AT_ONCE = 4;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A picture's id on this page: `t-<task file>` or `m-<meeting file>`. */
const PHOTO_ID = /^([tm])-([A-Za-z0-9_-]{1,64})$/;
const CURSOR = /^(\d{1,15})\.([tm])-([A-Za-z0-9_-]{1,64})$/;
const kindOf = (letter: string): PhotoKind => (letter === 't' ? 'task' : 'meeting');
const photoId = (p: Pick<PhotoRow, 'kind' | 'id'>) => `${p.kind === 'task' ? 't' : 'm'}-${p.id}`;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  // Years a picture can have: the last day a date can hold has no day after it.
  if (s < '1970-01-02' || s > '2999-12-31') return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
});
const listQuery = z.object({
  from: day.optional(),
  to: day.optional(),
  show: z.enum(['all', 'tasks', 'meetings']).default('all'),
  cursor: z.string().regex(CURSOR).optional(),
});
const pdfBody = z.object({
  ids: z.array(z.string().regex(PHOTO_ID)).min(1).max(MAX_PDF_PHOTOS),
  title: z.string().trim().max(120).default(''),
  showNames: z.boolean().default(false),
});

export async function registerProjectPhotosRoutes(app: FastifyInstance, deps: ProjectPhotosRouteDeps): Promise<void> {
  const perMinute = deps.filesPerMinute ?? 5;
  const made = new Map<string, number[]>();
  const busy = new Set<string>();

  /** One file at a time per person, and so many a minute. */
  function allow(userId: string) {
    if (busy.has(userId)) throw new HttpError('Your last photo PDF is still being made. Please wait for it to finish.', 'EXPORT_BUSY', 429);
    const at = Date.now();
    for (const [k, v] of made) if (!v.some((t) => at - t < 60_000)) made.delete(k);
    const recent = (made.get(userId) ?? []).filter((t) => at - t < 60_000);
    if (recent.length >= perMinute) throw new HttpError('Too many PDFs in a minute. Please wait a moment and try again.', 'RATE_LIMITED', 429);
    made.set(userId, [...recent, at]);
  }

  /** The project in the address, when this person may open it. */
  async function visible(req: FastifyRequest): Promise<{ id: string; userId: string; roles: string[] }> {
    const { id } = req.params as { id?: string };
    const user = req.user!;
    const roles = user.roles ?? [];
    if (typeof id !== 'string' || !ID.test(id) || !(await deps.canViewProject(user.id, roles, id))) throw new NotFoundError('Project not found.');
    return { id, userId: user.id, roles };
  }

  /** The project's meetings with pictures that this person can open in full. */
  async function openMeetings(userId: string, roles: string[], projectId: string): Promise<string[]> {
    if (!deps.meetingViews) return [];
    const all = await deps.source.meetingsWithPhotos(projectId);
    if (!all.length) return [];
    const views = await deps.meetingViews(userId, roles, all);
    return all.filter((id) => views.get(id) === 'full');
  }

  app.get('/projects/:id/photos', { preHandler: deps.guard.authenticate }, async (req) => {
    const { id, userId, roles } = await visible(req);
    const asked = listQuery.safeParse(req.query);
    if (!asked.success) throw new ValidationError('Those filters aren’t right.');
    const q = asked.data;
    const kinds: PhotoKind[] = q.show === 'tasks' ? ['task'] : q.show === 'meetings' ? ['meeting'] : ['task', 'meeting'];
    const [project, meetingIds, canMakePdf] = await Promise.all([
      deps.source.project(id),
      kinds.includes('meeting') ? openMeetings(userId, roles, id) : [],
      deps.canManageProject(userId, roles, id),
    ]);
    if (!project) throw new NotFoundError('Project not found.');
    const range: PhotoRange = {
      projectId: id,
      meetingIds,
      kinds,
      ...(q.from ? { from: zonedStartOfDay(q.from, deps.timeZone) } : {}),
      ...(q.to ? { before: zonedStartOfDay(shiftDayKey(q.to, 1), deps.timeZone) } : {}),
    };
    const c = q.cursor ? CURSOR.exec(q.cursor)! : null;
    const after: PhotoPlace | undefined = c ? { at: new Date(Number(c[1])), kind: kindOf(c[2]!), id: c[3]! } : undefined;
    const [rows, shown] = await Promise.all([
      deps.source.page(range, PHOTOS_PAGE + 1, after),
      // What starts ticked for the PDF, further down the list too: with the first answer, for whoever makes it.
      canMakePdf && !after ? deps.source.shownToClient(range, MAX_PDF_PHOTOS) : null,
    ]);
    const page = rows.slice(0, PHOTOS_PAGE);
    const last = page.at(-1);
    const viewer = viewerOfRequest(req);
    return {
      data: {
        photos: page.map((p) => ({
          id: photoId(p),
          url: deps.fileLinks ? deps.fileLinks.sign(p.storageKey, viewer) : `/uploads/${p.storageKey}`,
          filename: p.filename,
          createdAt: p.createdAt.toISOString(),
          /** Its day in the company's time zone. */
          day: zonedDayKey(p.createdAt, deps.timeZone),
          by: p.by,
          kind: p.kind,
          on: p.on,
          clientVisible: p.clientVisible,
        })),
        nextCursor: rows.length > page.length && last ? `${last.createdAt.getTime()}.${photoId(last)}` : null,
        canMakePdf,
        ...(shown ? { shownToClient: { total: shown.total, ids: shown.ids.map((x) => `t-${x}`) } } : {}),
      },
    };
  });

  /** The pictures' bytes, a few at a time, until the time or the room is up, or the person has gone; null for one that can't be read. */
  async function pictures(rows: PhotoRow[], signal: AbortSignal): Promise<Array<Buffer | null>> {
    const out: Array<Buffer | null> = rows.map(() => null);
    const { readAttachment, fitPhoto } = deps;
    if (!readAttachment || !fitPhoto) return out;
    const made = async (key: string) => {
      const raw = await readAttachment(key);
      return raw ? fitPhoto(raw) : null;
    };
    const until = Date.now() + (deps.picturesTimeMs ?? 40_000);
    let room = MAX_PDF_BYTES;
    let next = 0;
    const work = async () => {
      while (!signal.aborted && next < rows.length && Date.now() < until && room > 0) {
        const i = next++;
        const picture = await made(rows[i]!.storageKey).catch(() => null);
        if (!picture || picture.length > room) continue;
        room -= picture.length;
        out[i] = picture;
      }
    };
    await Promise.all(Array.from({ length: PICTURES_AT_ONCE }, work));
    signal.throwIfAborted();
    return out;
  }

  app.post('/projects/:id/photos.pdf', { preHandler: deps.guard.authenticate }, async (req, reply) => {
    const { id, userId, roles } = await visible(req);
    if (!(await deps.canManageProject(userId, roles, id))) throw new ForbiddenError('Only the people who run this project can make this PDF.');
    const asked = pdfBody.safeParse(req.body);
    if (!asked.success) throw new ValidationError(`Tick 1 to ${MAX_PDF_PHOTOS} pictures for the PDF, and keep its title under 120 characters.`);
    const { title, showNames } = asked.data;
    const ids = [...new Set(asked.data.ids)].map((x) => {
      const [, letter, own] = PHOTO_ID.exec(x)!;
      return { kind: kindOf(letter!), id: own! };
    });
    allow(userId);
    busy.add(userId);
    const gone = closedSignal(reply);
    try {
      let name = '';
      let printed = 0;
      const pdf = await deps.render(async () => {
        const [project, meetingIds] = await Promise.all([deps.source.project(id), ids.some((x) => x.kind === 'meeting') ? openMeetings(userId, roles, id) : []]);
        if (!project) throw new NotFoundError('Project not found.');
        const rows = await deps.source.byIds({ projectId: id, meetingIds, kinds: ['task', 'meeting'] }, ids);
        // The same answer for a deleted picture, another project's and one they may not see; which of their own ticks it is.
        const here = new Set(rows.map(photoId));
        const missing = ids.map(photoId).filter((x) => !here.has(x));
        if (missing.length) throw new HttpError('Some of the ticked pictures aren’t here any more. Reload the page and tick them again.', 'PHOTOS_CHANGED', 409, { ids: missing });
        const [read, image, brand, lang, generatedBy] = await Promise.all([
          pictures(rows, gone),
          readProjectPicture(project.imageUrl, deps.readProjectImage, deps.printableProjectImage, deps.fitProjectImage),
          deps.pdfBrand ? deps.pdfBrand(id).catch(() => null) : null,
          requestLang(req),
          showNames && deps.userName ? deps.userName(userId).catch(() => null) : null,
        ]);
        printed = read.filter(Boolean).length;
        if (!printed) throw new HttpError('None of the ticked pictures could be read. Please try again.', 'PHOTOS_UNREADABLE', 422);
        name = `${project.code} ${project.name}`;
        return {
          data: {
            project: { name: project.name, color: project.color, icon: project.icon, image },
            title: title || words(lang).t('Project photos'),
            photos: rows.map((p, i) => ({
              at: p.createdAt,
              picture: read[i]!,
              ...(showNames ? { names: { on: [p.on.key, p.on.title].filter(Boolean).join(' '), by: p.by } } : {}),
            })),
          },
          ctx: { generatedAt: new Date(), timeZone: deps.timeZone, generatedBy, companyName: brand?.companyName ?? null, logo: brand?.logo ?? null, lang },
        };
      }, gone);
      await deps.audit?.record({
        userId,
        ip: req.ip ?? null,
        module: 'projects',
        action: 'project.photos_exported',
        entityId: id,
        newValue: { format: 'pdf', pictures: printed, bytes: pdf.length },
      });
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${fileSlug(name)}-photos.pdf"`)
        .header('Cache-Control', 'no-store')
        .send(pdf);
    } finally {
      busy.delete(userId);
    }
  });
}
