import { describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import sharp from 'sharp';
import { HttpError } from '../../lib/http-errors';
import { createImageShrinker } from '../../lib/image-shrink';
import { solidPng } from '../../lib/test-images';
import type { AuthGuard } from '../auth/auth-guard';
import { PHOTO_BOX, type PhotoPdfData, type PhotoPdfContext } from './photo-pdf';
import { MAX_PDF_PHOTOS, PHOTOS_PAGE, registerProjectPhotosRoutes, type ProjectPhotosRouteDeps } from './project-photos-routes';
import type { PhotoRow, ProjectPhotosSource } from './project-photos-source';

// The Photos tab's two routes: who may ask, what is asked of the database, and what reaches the PDF.
const row = (over: Partial<PhotoRow> = {}): PhotoRow => ({
  kind: 'task', id: 'a1', storageKey: 'k1.png', filename: 'slab.png', createdAt: new Date('2026-12-20T21:30:00.000Z'), by: 'Sara Ali', on: { id: 't1', key: 'CNT-1', title: 'Pour the slab' }, clientVisible: true, ...over,
});
const onMeeting = row({ kind: 'meeting', id: 'b1', storageKey: 'k2.png', createdAt: new Date('2026-12-19T08:00:00.000Z'), by: 'Omar Said', on: { id: 'm1', key: null, title: 'Contoso site walk' }, clientVisible: false });

async function setup(over: Partial<ProjectPhotosRouteDeps> = {}, src: Partial<ProjectPhotosSource> = {}) {
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => (err instanceof HttpError ? reply.status(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } }) : reply.status(500).send({ error: { code: 'INTERNAL', message: String(err) } })));
  const guard = {
    authenticate: async (req: FastifyRequest, reply: FastifyReply) => {
      const id = req.headers.authorization;
      if (!id) return reply.status(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Sign in.' } });
      (req as unknown as { user: unknown }).user = { id, roles: ['EMPLOYEE'] };
    },
  } as unknown as AuthGuard;
  const source = {
    project: vi.fn(async () => ({ code: 'CNT', name: 'Contoso plant', color: null, icon: null, imageUrl: null })),
    meetingsWithPhotos: vi.fn(async () => ['m1', 'hidden', 'invited']),
    page: vi.fn(async () => [row(), onMeeting]),
    shownToClient: vi.fn(async () => ({ total: 1, ids: ['a1'] })),
    byIds: vi.fn(async (r: { meetingIds: string[] }, ids: Array<{ kind: string; id: string }>) => [row(), onMeeting].filter((p) => ids.some((x) => x.kind === p.kind && x.id === p.id) && (p.kind === 'task' || r.meetingIds.includes(p.on.id)))),
  };
  Object.assign(source, src);
  const made: Array<{ data: PhotoPdfData; ctx: Omit<PhotoPdfContext, 'companyName'> }> = [];
  const audit = { record: vi.fn(async () => undefined as never) };
  await registerProjectPhotosRoutes(app, {
    guard,
    source: source as unknown as ProjectPhotosSource,
    render: async (load) => (made.push(await load()), Buffer.from('%PDF-1.7')),
    canViewProject: async (u, _r, p) => p === 'p1' && u !== 'outsider',
    canManageProject: async (u) => u === 'boss',
    meetingViews: async (_u, _r, ids) => new Map(ids.map((id) => [id, id === 'm1' ? 'full' : id === 'invited' ? 'invitee' : null])),
    timeZone: 'Asia/Muscat',
    readAttachment: async () => solidPng(4, 4),
    fitPhoto: async (raw) => raw,
    userName: async () => 'Bilal Boss',
    audit,
    ...over,
  });
  const get = (qs = '', user = 'sara', id = 'p1') => app.inject({ method: 'GET', url: `/projects/${id}/photos${qs}`, headers: user ? { authorization: user } : {} });
  const pdf = (body: unknown, user = 'boss') => app.inject({ method: 'POST', url: '/projects/p1/photos.pdf', headers: user ? { authorization: user } : {}, payload: body as object });
  return { app, get, pdf, source, made, audit };
}

describe('GET /projects/:id/photos', () => {
  it('each picture with its task or meeting, who added it and its day in the company’s time', async () => {
    const { get } = await setup();
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({
      photos: [
        { id: 't-a1', day: '2026-12-21', by: 'Sara Ali', kind: 'task', on: { id: 't1', key: 'CNT-1', title: 'Pour the slab' }, clientVisible: true },
        { id: 'm-b1', day: '2026-12-19', kind: 'meeting', on: { id: 'm1', title: 'Contoso site walk' }, clientVisible: false },
      ],
      nextCursor: null,
      canMakePdf: false,
    });
    expect(res.json().data.shownToClient).toBeUndefined();
    expect(res.body).not.toContain('storageKey');
  });

  it('only the meetings the person can open in full are asked for (an invitee’s view is not enough)', async () => {
    const { get, source } = await setup();
    await get();
    expect(source.page.mock.calls[0]![0 as never]).toMatchObject({ projectId: 'p1', meetingIds: ['m1'], kinds: ['task', 'meeting'] });
    const none = await setup({ meetingViews: undefined });
    await none.get();
    expect(none.source.page.mock.calls[0]![0 as never]).toMatchObject({ meetingIds: [] });
  });

  it('the days are the company’s, the last one included; tasks or meetings alone', async () => {
    const { get, source } = await setup();
    await get('?from=2026-12-01&to=2026-12-20&show=tasks');
    expect(source.page.mock.calls[0]![0 as never]).toMatchObject({ kinds: ['task'], from: new Date('2026-11-30T20:00:00.000Z'), before: new Date('2026-12-20T20:00:00.000Z') });
    expect(source.meetingsWithPhotos).not.toHaveBeenCalled();
    for (const bad of ['?from=2026-02-31', '?to=x', '?show=chat', '?to=9999-12-31', '?from=0001-01-01', '?cursor=nope', '?from=2026-12-01&from=2026-12-02']) expect((await get(bad)).statusCode, bad).toBe(400);
  });

  it('more: a cursor after the last one shown', async () => {
    const rows = Array.from({ length: PHOTOS_PAGE + 1 }, (_, i) => row({ id: `a${i}`, createdAt: new Date(1_766_000_000_000 - i) }));
    const { get, source } = await setup({}, { page: vi.fn(async () => rows) });
    const first = (await get('', 'boss')).json().data;
    expect(first.photos).toHaveLength(PHOTOS_PAGE);
    expect(first.shownToClient).toEqual({ total: 1, ids: ['t-a1'] });
    const second = (await get(`?cursor=${first.nextCursor}`, 'boss')).json().data;
    expect((source.page as ReturnType<typeof vi.fn>).mock.calls.at(-1)).toMatchObject([{}, PHOTOS_PAGE + 1, { kind: 'task', id: `a${PHOTOS_PAGE - 1}`, at: rows[PHOTOS_PAGE - 1]!.createdAt }]);
    expect(second.shownToClient).toBeUndefined();
  });

  it('401 signed out; 404 for someone who can’t see the project, a bad id and a deleted project', async () => {
    const { get } = await setup();
    expect((await get('', '')).statusCode).toBe(401);
    for (const r of [await get('', 'outsider'), await get('', 'sara', 'p2'), await get('', 'sara', 'a%20b')]) expect(r.statusCode).toBe(404);
    const gone = await setup({}, { project: async () => null });
    expect((await gone.get()).statusCode).toBe(404);
  });
});

describe('POST /projects/:id/photos.pdf', () => {
  it('a picture that can’t be made anew is never printed from the stored file (it may say where it was taken)', async () => {
    const stored = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), Buffer.from('Exif GPS 23.6'), Buffer.alloc(200, 1)]);
    const { pdf, made } = await setup({ readAttachment: async (key) => (key === 'k1.png' ? stored : solidPng(4, 4)), fitPhoto: async (raw) => (raw === stored ? null : raw) });
    expect((await pdf({ ids: ['t-a1', 'm-b1'] })).statusCode).toBe(200);
    expect(made[0]!.data.photos.map((p) => p.picture !== null)).toEqual([false, true]);
    const none = await setup({ readAttachment: async () => stored, fitPhoto: undefined });
    expect((await none.pdf({ ids: ['t-a1'] })).statusCode).toBe(422);
  });

  it('a phone’s photo, whole or damaged: nothing of what the phone wrote in it is printed', async () => {
    const whole = await sharp({ create: { width: 900, height: 600, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 } } } as never).jpeg().withExif({ IFD0: { Make: 'ACMEPHONE' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '23/1 36/1 0/1' } }).toBuffer();
    expect(whole.includes('ACMEPHONE')).toBe(true);
    const cut = whole.subarray(0, Math.floor(whole.length * 0.9));
    const { pdf, made } = await setup({ readAttachment: async (key) => (key === 'k1.png' ? whole : cut), fitPhoto: (raw) => createImageShrinker().toDocumentPicture(raw, PHOTO_BOX) });
    expect((await pdf({ ids: ['t-a1', 'm-b1'] })).statusCode).toBe(200);
    expect(made[0]!.data.photos[0]!.picture).not.toBeNull();
    for (const p of made[0]!.data.photos) expect(p.picture?.includes('ACMEPHONE') ?? false).toBe(false);
  });

  it('says which of the ticks are gone, the same for deleted and hidden ones', async () => {
    const { pdf } = await setup();
    const res = await pdf({ ids: ['t-a1', 't-gone', 'm-b9'] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details).toEqual({ ids: ['t-gone', 'm-b9'] });
  });

  it('stops reading the pictures once the person has gone', async () => {
    let read = 0;
    const rows = Array.from({ length: 40 }, (_, i) => row({ id: `a${i}` }));
    const { app } = await setup({ readAttachment: async () => (read++, await new Promise((ok) => setTimeout(ok, 40)), solidPng(4, 4)) }, { byIds: async () => rows });
    const at = await app.listen({ port: 0, host: '127.0.0.1' });
    const stop = new AbortController();
    const asked = fetch(`${at}/projects/p1/photos.pdf`, { method: 'POST', signal: stop.signal, headers: { authorization: 'boss', 'content-type': 'application/json' }, body: JSON.stringify({ ids: rows.map((r) => `t-${r.id}`) }) }).catch(() => null);
    await vi.waitFor(() => expect(read).toBeGreaterThan(0));
    stop.abort();
    await asked;
    await new Promise((ok) => setTimeout(ok, 600)); // all forty would take 400 ms
    expect(read).toBeLessThan(40);
    await app.close();
  });


  it('the ticked pictures, without names or who made it; one audit line', async () => {
    const { pdf, made, audit } = await setup();
    const res = await pdf({ ids: ['t-a1', 'm-b1', 't-a1'], title: '  Slab works  ' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="cnt-contoso-plant-photos.pdf"');
    expect(made[0]!.data).toMatchObject({ title: 'Slab works', project: { name: 'Contoso plant' } });
    expect(made[0]!.data.photos).toHaveLength(2);
    expect(made[0]!.ctx.generatedBy).toBeNull();
    const said = JSON.stringify({ ...made[0]!.data, photos: made[0]!.data.photos.map((p) => ({ ...p, picture: null })) });
    for (const name of ['Sara', 'Omar', 'Pour the slab', 'CNT-1', 'site walk', 'slab.png']) expect(said).not.toContain(name);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'boss', module: 'projects', action: 'project.photos_exported', entityId: 'p1', newValue: { format: 'pdf', pictures: 2, bytes: 8 } }));
  });

  it('with names when asked; the default title', async () => {
    const { pdf, made } = await setup();
    await pdf({ ids: ['t-a1', 'm-b1'], showNames: true });
    expect(made[0]!.data.title).toBe('Project photos');
    expect(made[0]!.data.photos.map((p) => p.names)).toEqual([{ on: 'CNT-1 Pour the slab', by: 'Sara Ali' }, { on: 'Contoso site walk', by: 'Omar Said' }]);
    expect(made[0]!.ctx.generatedBy).toBe('Bilal Boss');
  });

  it('only for whoever runs the project: 403 for a member, 404 for an outsider, 401 signed out', async () => {
    const { pdf, made } = await setup();
    expect((await pdf({ ids: ['t-a1'] }, 'sara')).statusCode).toBe(403);
    expect((await pdf({ ids: ['t-a1'] }, 'outsider')).statusCode).toBe(404);
    expect((await pdf({ ids: ['t-a1'] }, '')).statusCode).toBe(401);
    expect(made).toHaveLength(0);
  });

  it('a hidden meeting’s picture gets exactly the answer of one that isn’t there', async () => {
    const { pdf, audit } = await setup({ meetingViews: async (_u, _r, ids) => new Map(ids.map((id) => [id, null])) });
    const hidden = await pdf({ ids: ['t-a1', 'm-b1'] });
    const missing = await pdf({ ids: ['t-a1', 'm-nothere'] });
    expect(hidden.statusCode).toBe(409);
    expect(missing.statusCode).toBe(409);
    expect(hidden.json().error.details).toEqual({ ids: ['m-b1'] });
    expect(hidden.body.replace('m-b1', 'x')).toBe(missing.body.replace('m-nothere', 'x')); // only their own id differs
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('none, too many, a bad id or a long title: 400', async () => {
    const { pdf } = await setup();
    for (const body of [{}, { ids: [] }, { ids: Array.from({ length: MAX_PDF_PHOTOS + 1 }, (_, i) => `t-${i}`) }, { ids: ['x-1'] }, { ids: ['t-a1'], title: 'x'.repeat(121) }]) expect((await pdf(body)).statusCode).toBe(400);
  });

  it('a picture that can’t be read is null (the file says so); none at all is an error', async () => {
    const { pdf, made } = await setup({ readAttachment: async (key) => (key === 'k1.png' ? solidPng(4, 4) : null) });
    expect((await pdf({ ids: ['t-a1', 'm-b1'] })).statusCode).toBe(200);
    expect(made[0]!.data.photos.map((p) => p.picture !== null)).toEqual([true, false]);
    const none = await setup({ readAttachment: async () => null });
    expect((await none.pdf({ ids: ['t-a1'] })).json().error.code).toBe('PHOTOS_UNREADABLE');
  });

  it('one at a time per person, and a few a minute', async () => {
    let finish = () => {};
    const { pdf } = await setup({ filesPerMinute: 1, render: () => new Promise((r) => (finish = () => r(Buffer.from('%PDF-1.7')))) });
    const first = pdf({ ids: ['t-a1'] });
    await new Promise((r) => setTimeout(r, 60));
    expect((await pdf({ ids: ['t-a1'] })).json().error.code).toBe('EXPORT_BUSY');
    finish();
    expect((await first).statusCode).toBe(200);
    expect((await pdf({ ids: ['t-a1'] })).json().error.code).toBe('RATE_LIMITED');
  });
});
