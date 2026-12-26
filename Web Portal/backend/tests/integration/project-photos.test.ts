import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AuditService } from '../../src/modules/audit/audit-service';
import { createImageShrinker } from '../../src/lib/image-shrink';
import { solidPng } from '../../src/lib/test-images';
import { createCompanyAccess } from '../../src/modules/companies/company-access';
import { createMeetingAccess } from '../../src/modules/meetings/meeting-access';
import { createPrismaMeetingRepository } from '../../src/modules/meetings/prisma-meeting-repository';
import { PHOTO_BOX, type PhotoPdfData } from '../../src/modules/project-photos/photo-pdf';
import { PHOTOS_PAGE } from '../../src/modules/project-photos/project-photos-routes';
import { createPrismaProjectPhotosSource } from '../../src/modules/project-photos/project-photos-source';
import { buildCompanyApp, type CompanyApp } from './company-app';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { testPrisma } from './test-prisma';

// The project page's Photos tab on a real database (TEST_DATABASE_URL; MySQL 8 and MariaDB 11.8): what is listed and
// what isn't, the days, the paging, who may see which meeting's pictures, and the ids sent for the PDF.
const prisma = testPrisma();
let w: CompanyWorld;
let site: CompanyApp;
const pdfs: PhotoPdfData[] = [];
const audited: Array<Record<string, unknown>> = [];
/** Meetings nobody but an administrator may open in full (a rule of the meeting's own). */
const closed = new Set<string>();
const ids: Record<string, string> = {};

interface Photo { id: string; day: string; by: string; kind: string; on: { id: string; key: string | null; title: string }; url: string; clientVisible: boolean }
interface Answer { photos: Photo[]; nextCursor: string | null; canMakePdf: boolean; shownToClient?: { total: number; ids: string[] } }
const list = (who: keyof CompanyWorld['as'], qs = '', project = w.projects.PA) => site.get(w.as[who], `/projects/${project}/photos${qs}`) as Promise<Answer>;
const names = (a: Answer) => a.photos.map((p) => Object.entries(ids).find(([, id]) => p.id.endsWith(`-${id}`))?.[0]);

async function onTask(name: string, taskId: string, at: string, over: { mimeType?: string; clientVisible?: boolean; by?: string } = {}) {
  const key = `${randomUUID()}.jpg`;
  ids[name] = (await prisma.attachment.create({ data: { taskId, uploadedById: over.by ?? w.people.ana, filename: `${name}.jpg`, mimeType: over.mimeType ?? 'image/jpeg', sizeBytes: 9, storageKey: key, url: `/uploads/${key}`, createdAt: new Date(at), clientVisible: over.clientVisible ?? false } })).id;
}
async function onNote(name: string, noteId: string, at: string, mimeType = 'image/png') {
  ids[name] = (await prisma.meetingNoteAttachment.create({ data: { noteId, uploadedById: w.people.cat, fileName: `${name}.png`, mimeType, sizeBytes: 9, storageKey: `${randomUUID()}.png`, createdAt: new Date(at) } })).id;
}

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  await prisma.project.update({ where: { id: w.projects.PA }, data: { managerId: w.people.cat } });
  site = await buildCompanyApp(prisma, (base) => {
    // The companies rule for a meeting's own people, as server.ts wires it.
    const companyAccess = createCompanyAccess(prisma);
    const access = createMeetingAccess({
      meetings: createPrismaMeetingRepository(prisma),
      projectAccess: { canViewProject: (u, r, p) => base.projectAccess!.canViewProject(u, r, p), accessibleProjectIds: async () => [] },
      meetingView: (viewer, m) => companyAccess.meetingView(viewer, m),
    });
    return {
      meetingAccess: {
        ...base.meetingAccess!,
        viewsOf: async (u, r, all) => {
          const views = await access.viewsOf(u, r, all);
          for (const id of closed) if (views.has(id) && !r.includes('ADMIN')) views.set(id, 'invitee');
          return views;
        },
      },
      projectPhotos: { source: createPrismaProjectPhotosSource(prisma), render: async (load) => (pdfs.push((await load()).data), Buffer.from('%PDF-1.7')), fitPhoto: (raw) => createImageShrinker().toDocumentPicture(raw, PHOTO_BOX), filesPerMinute: 100 },
      readAttachment: async () => solidPng(4, 4),
      auditService: { record: async (e: Record<string, unknown>) => void audited.push(e) } as unknown as AuditService,
    };
  });
  await onTask('old', w.tasks.TA1, '2026-12-01T08:00:00.000Z', { clientVisible: true });
  await onTask('late', w.tasks.TA2, '2026-12-10T21:00:00.000Z'); // the 11th in Muscat
  await onTask('same1', w.tasks.TA1, '2026-12-15T08:00:00.000Z');
  await onTask('same2', w.tasks.TA1, '2026-12-15T08:00:00.000Z');
  await onNote('walk', w.notes.MA, '2026-12-15T08:00:00.000Z');
  // What never shows: another kind of file, a binned task, a deleted note, a deleted meeting, another project.
  await onTask('plan', w.tasks.TA1, '2026-12-16T08:00:00.000Z', { mimeType: 'application/pdf' });
  await onTask('drawing', w.tasks.TA1, '2026-12-16T08:00:00.000Z', { mimeType: 'image/svg+xml' });
  const column = (await prisma.kanbanColumn.findFirstOrThrow({ where: { projectId: w.projects.PA } })).id;
  const task = async (key: string, data: { deletedAt?: Date; archivedAt?: Date }) => (await prisma.task.create({ data: { key: `${key}${w.tag}`, title: key, projectId: w.projects.PA, columnId: column, createdById: w.people.ana, ...data } })).id;
  await onTask('binned', await task('PHB', { deletedAt: new Date() }), '2026-12-17T08:00:00.000Z', { clientVisible: true });
  await onTask('archived', await task('PHA', { archivedAt: new Date() }), '2026-12-02T08:00:00.000Z');
  const goneNote = await prisma.meetingNote.create({ data: { meetingId: w.meetings.MA, authorId: w.people.ana, body: 'x', deletedAt: new Date() } });
  await onNote('goneNote', goneNote.id, '2026-12-17T08:00:00.000Z');
  const meeting = async (title: string, deletedAt?: Date) => {
    const m = await prisma.meeting.create({ data: { title, projectId: w.projects.PA, organizerId: w.people.ana, createdById: w.people.ana, startAt: new Date(), ...(deletedAt ? { deletedAt } : {}) } });
    return { id: m.id, note: (await prisma.meetingNote.create({ data: { meetingId: m.id, authorId: w.people.ana, body: 'x' } })).id };
  };
  await onNote('goneMeeting', (await meeting('Gone', new Date())).note, '2026-12-17T08:00:00.000Z');
  const secret = await meeting('Contoso board only');
  await onNote('secret', secret.note, '2026-12-20T08:00:00.000Z');
  closed.add(secret.id);
  await onTask('other', w.tasks.TB1, '2026-12-17T08:00:00.000Z');
});
afterAll(async () => {
  await site?.close();
  if (w) await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('the Photos tab on the database', () => {
  it('lists the pictures of tasks and meetings, newest first; nothing deleted, no other files or projects', async () => {
    const a = await list('ana');
    const got = names(a);
    expect(got.slice(2)).toEqual(['walk', 'late', 'archived', 'old']);
    expect(got.slice(0, 2).sort()).toEqual(['same1', 'same2']);
    expect(a.nextCursor).toBeNull();
    expect(a.photos.find((p) => p.id === `t-${ids.late}`)).toMatchObject({ day: '2026-12-11', by: `Ana Alpha ${w.tag}`, on: { id: w.tasks.TA2, title: 'TA2 ZZALPHA task' } });
    expect(a.photos.find((p) => p.id === `m-${ids.walk}`)).toMatchObject({ kind: 'meeting', by: `Cat Both ${w.tag}`, on: { id: w.meetings.MA, key: null, title: 'MA ZZALPHA meeting' } });
  });

  it('a meeting that isn’t open to the person leaves no trace; the administrator sees it', async () => {
    const res = await site.getRaw(w.as.ana, `/projects/${w.projects.PA}/photos`);
    expect(res.body).not.toContain('Contoso board only');
    expect(res.body).not.toContain(ids.secret!);
    expect(names(await list('ana', '?show=meetings'))).toEqual(['walk']);
    expect(names(await list('admin', '?show=meetings'))).toEqual(['secret', 'walk']);
  });

  it('filters by the company’s days and by where it is', async () => {
    expect(names(await list('ana', '?from=2026-12-11&to=2026-12-11'))).toEqual(['late']);
    expect(names(await list('ana', '?to=2026-12-10'))).toEqual(['archived', 'old']);
    expect((await list('ana', '?show=tasks')).photos.every((p) => p.kind === 'task')).toBe(true);
  });

  it('is for whoever may open the project; the PDF for whoever runs it', async () => {
    for (const who of ['amy', 'ben', 'bob'] as const) expect((await site.getRaw(w.as[who], `/projects/${w.projects.PA}/photos`)).statusCode).toBe(404);
    expect(await list('ana')).toMatchObject({ canMakePdf: false });
    expect(await list('cat')).toMatchObject({ canMakePdf: true, shownToClient: { total: 1, ids: [`t-${ids.old}`] } });
    expect((await site.post(w.as.ana, `/projects/${w.projects.PA}/photos.pdf`, { ids: [`t-${ids.old}`] })).statusCode).toBe(403);
  });

  it('the PDF: the ticked ones of this project, in the page’s order; no client mark changes', async () => {
    const res = await site.post(w.as.cat, `/projects/${w.projects.PA}/photos.pdf`, { ids: [`t-${ids.old}`, `m-${ids.walk}`, `t-${ids.late}`], showNames: true });
    expect(res.statusCode).toBe(200);
    expect(pdfs.at(-1)!.photos.map((p) => p.names!.on.replace(/^\S+ (?=TA)/, ''))).toEqual(['MA ZZALPHA meeting', 'TA2 ZZALPHA task', 'TA1 ZZALPHA task']);
    expect(audited.filter((e) => e.action === 'project.photos_exported')).toMatchObject([{ userId: w.people.cat, entityId: w.projects.PA, newValue: { pictures: 3 } }]);
    expect(await prisma.attachment.count({ where: { taskId: { in: [w.tasks.TA1, w.tasks.TA2] }, clientVisible: true } })).toBe(1);
  });

  it('an id of another project, a deleted task or a closed meeting is refused, all with the same words', async () => {
    const answers = [];
    for (const id of [`t-${ids.other}`, `t-${ids.binned}`, `t-${ids.plan}`, `m-${ids.secret}`, `m-${ids.goneNote}`, `t-${ids.walk}`, 't-nothing']) {
      const res = await site.post(w.as.cat, `/projects/${w.projects.PA}/photos.pdf`, { ids: [`t-${ids.old}`, id] });
      expect(res.statusCode, id).toBe(409);
      expect(JSON.parse(res.body).error.details, id).toEqual({ ids: [id] });
      answers.push(res.body.replace(id, 'x')); // only their own id differs
    }
    expect(new Set(answers).size).toBe(1);
  });

  it('an archived project can still be looked at and its PDF made', async () => {
    await prisma.project.update({ where: { id: w.projects.PA }, data: { status: 'ARCHIVED' } });
    try {
      expect((await list('cat')).photos.length).toBeGreaterThan(0);
      expect((await site.post(w.as.cat, `/projects/${w.projects.PA}/photos.pdf`, { ids: [`t-${ids.old}`] })).statusCode).toBe(200);
    } finally {
      await prisma.project.update({ where: { id: w.projects.PA }, data: { status: 'ACTIVE' } });
    }
  });

  it('page after page: each picture once, also when many were added at the same moment', async () => {
    const at = new Date('2026-12-21T08:00:00.000Z');
    const note = (await prisma.meetingNote.create({ data: { meetingId: w.meetings.MA, authorId: w.people.ana, body: 'x' } })).id;
    await prisma.attachment.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ taskId: w.tasks.TA1, uploadedById: w.people.ana, filename: `b${i}.jpg`, mimeType: 'image/jpeg', sizeBytes: 1, storageKey: `${randomUUID()}.jpg`, url: 'x', createdAt: at })) });
    await prisma.meetingNoteAttachment.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ noteId: note, uploadedById: w.people.ana, fileName: `m${i}.jpg`, mimeType: 'image/jpeg', sizeBytes: 1, storageKey: `${randomUUID()}.jpg`, createdAt: at })) });
    const seen: string[] = [];
    let cursor: string | null = '';
    let pages = 0;
    while (cursor !== null) {
      const a: Answer = await list('ana', cursor ? `?cursor=${cursor}` : '');
      expect(a.photos.length).toBeLessThanOrEqual(PHOTOS_PAGE);
      seen.push(...a.photos.map((p) => p.id));
      cursor = a.nextCursor;
      pages++;
    }
    expect(seen).toHaveLength(106);
    expect(new Set(seen).size).toBe(106);
    expect(pages).toBe(3);
  });
});
