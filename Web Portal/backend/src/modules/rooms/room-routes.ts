import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { Rooms, RoomViewer } from './rooms';
import { MAX_ROOM_PHOTOS, SEATING_STYLES, type RoomPictures } from './room-pictures';
import { ValidationError } from '../../lib/http-errors';
import { DOOR_TEMPLATES, type DoorTemplates } from './door-templates';
import { DOOR_ACTIONS, DOOR_LANGUAGES, PIN_PATTERN, type Door, type DoorTablet } from './room-door';
import { ROOM_BOOKING_STATUSES, ROOM_REPORTS, roomReportIn, roomReportPdf, roomReportXlsx, type RoomReportKind, type RoomReports } from './room-reports';
import { requestLang } from '../../lib/export-i18n';
import { XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import { HttpError } from '../../lib/http-errors';
import { todayKey, shiftDayKey } from '../../lib/due-date';
import type { PdfBrand } from '../companies/company-branding';
import type { Weather } from '../weather/weather-service';
import { NO_PICK, type PickOf } from '../companies/company-pick';

/**
 * 1.28 Meeting rooms (stage 1a): rooms for staff (which they may book, free or busy, a day per room, their
 * bookings, a room booked on its own) and Admin › Rooms (buildings and rooms — administrators only, checked
 * by the service). Client accounts are refused by the route tables (modules/companies/route-classes.ts).
 */
export interface RoomRouteDeps {
  rooms: Rooms;
  guard: AuthGuard;
  /** 1.28 stage 1b: room PINs, door screens and the door's own routes (/door/…, its device token). */
  door?: Door;
  /** 1.28 stage 1b: Admin › Reports › Rooms. */
  reports?: RoomReports;
  /** The site's time zone (the reports' default period) and names for the PDF footer. */
  timeZone?: string;
  userName?(id: string): Promise<string | null>;
  pdfBrand?(req: FastifyRequest): Promise<PdfBrand | null>;
  /** 1.29 room details: a room's photos and floor plan (administrators). */
  pictures?: RoomPictures;
  /** Door screen templates (Dec 2026): the site default and each room's own (administrators). */
  doorTemplates?: DoorTemplates;
  /** Weather (16 Dec 2026): the door screen's weather (GET /door/weather, its device token). */
  weather?: Weather;
  /**
   * Final test (19 Dec 2026): the company picked in the top bar. The rooms lists check it like every list — a
   * company the person isn't in is refused (403), never widened. A building can be in several companies, so the
   * lists still show every room the person may book.
   */
  pickOf?: PickOf;
}

/** The header a door screen sends its device token in (not a person's sign-in). */
export const DOOR_TOKEN_HEADER = 'x-door-token';

declare module 'fastify' {
  interface FastifyRequest {
    doorTablet?: DoorTablet;
  }
}

const id = z.string().min(1).max(64);
const when = z.coerce.date();
const name = z.string().trim().min(1).max(120);

const roomBody = z
  .object({
    // Ignored since 1.29 (a room's company is its building's); still accepted from older pages.
    companyId: id.optional(),
    buildingId: id,
    name,
    floor: z.string().trim().max(60).nullable().optional(),
    capacity: z.number().int().min(1).max(10000).nullable().optional(),
    equipment: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    colour: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    bookable: z.boolean().optional(),
    defaultLength: z.number().int().min(5).max(1440).optional(),
    bufferMinutes: z.number().int().min(0).max(120).optional(),
    // 1.29: only these of the building's companies may book it (null: all of the building's companies).
    limitTo: z.array(id).max(200).nullable().optional(),
    // 1.28 stage 1b: rules and door settings.
    openFrom: z.number().int().min(0).max(1439).nullable().optional(),
    openUntil: z.number().int().min(1).max(1440).nullable().optional(),
    openDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).nullable().optional(),
    minLength: z.number().int().min(5).max(1440).nullable().optional(),
    maxLength: z.number().int().min(5).max(1440).nullable().optional(),
    bookAheadDays: z.number().int().min(1).max(730).nullable().optional(),
    whoMayBook: z.enum(['everyone', 'people', 'roles']).optional(),
    bookerIds: z.array(id).max(500).optional(),
    bookerRoles: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    needsApproval: z.boolean().optional(),
    doorBookNow: z.boolean().optional(),
    doorCheckIn: z.boolean().optional(),
    doorEndEarly: z.boolean().optional(),
    doorExtend: z.boolean().optional(),
    doorIdentify: z.enum(['PIN', 'ANYONE', 'QR']).optional(),
    checkInGrace: z.number().int().min(0).max(60).optional(),
    privateAllowed: z.boolean().optional(),
    // Arabic version (Dec 2026): the language the room's door screens show.
    doorLanguage: z.enum(['en', 'ar']).optional(),
    // Door clarity (owner, 16 Dec 2026): "Show who booked" on the room's door screens.
    doorShowOrganizer: z.boolean().optional(),
    // 1.29 room details: how the seats are set out (null: not set).
    seatingStyle: z.enum(SEATING_STYLES).nullable().optional(),
    // Door screen templates (Dec 2026): the room's own template (null: the site default).
    doorTemplate: z.enum(DOOR_TEMPLATES).nullable().optional(),
  })
  .strict();

// 1.29: a building is in several companies ("all": every company, also ones added later); companyId = its home.
const buildingBody = z
  .object({ companyId: id.optional(), companies: z.union([z.literal('all'), z.array(id).min(1).max(200)]).optional(), name, timeZone: z.string().trim().max(64).nullable().optional() })
  .strict()
  .refine((b) => b.companyId || b.companies, { message: 'Pick at least one company for the building.' });

export async function registerRoomRoutes(app: FastifyInstance, deps: RoomRouteDeps): Promise<void> {
  const { rooms, guard } = deps;
  const own = { preHandler: guard.authenticate };
  const viewerOf = (req: FastifyRequest): RoomViewer => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  const idParam = z.object({ id });
  const checkPick = async (req: FastifyRequest): Promise<void> => {
    await (deps.pickOf ?? NO_PICK)(req);
  };

  app.get('/rooms', own, async (req) => {
    await checkPick(req);
    return { data: await rooms.bookableRooms(viewerOf(req)) };
  });

  app.get('/rooms/availability', own, async (req) => {
    await checkPick(req);
    const q = z.object({ startAt: when, endAt: when, meetingId: id.optional(), bookingId: id.optional() }).parse(req.query ?? {});
    return { data: await rooms.availability(viewerOf(req), { startAt: q.startAt, endAt: q.endAt, excludeMeetingId: q.meetingId, excludeBookingId: q.bookingId }) };
  });

  app.get('/rooms/day', own, async (req) => {
    await checkPick(req);
    const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), buildingId: id.optional() }).parse(req.query ?? {});
    return { data: await rooms.day(viewerOf(req), q) };
  });

  // 1.29 room details: one room — all its photos, the plan, who can book it (staff of its companies).
  app.get('/rooms/:id', own, async (req) => ({ data: await rooms.details(viewerOf(req), idParam.parse(req.params).id) }));

  // Owner, 5 Dec 2026: who it is for — a company and, optionally, a project (null: none; left out: none / kept).
  const bookingBody = z
    .object({
      roomId: id, startAt: when, endAt: when, title: z.string().trim().min(1).max(200), private: z.boolean().optional(),
      companyId: id.nullable().optional(), projectId: id.nullable().optional(),
      // Room AI (16 Dec 2026): how many people (optional; the right-size hint and the insights use it).
      people: z.number().int().min(1).max(10000).nullable().optional(),
    })
    .strict();

  app.get('/room-bookings/mine', own, async (req) => ({ data: await rooms.mine(viewerOf(req)) }));

  app.post('/room-bookings', own, async (req, reply) => {
    const body = bookingBody.parse(req.body ?? {});
    reply.code(201);
    return { data: await rooms.book(viewerOf(req), body) };
  });

  // Owner, 5 Dec 2026: change a booking (room, time, title, Private) while the new room is free.
  app.patch('/room-bookings/:id', own, async (req) => {
    const body = bookingBody.parse(req.body ?? {});
    return { data: await rooms.editBooking(viewerOf(req), idParam.parse(req.params).id, body) };
  });

  app.delete('/room-bookings/:id', own, async (req, reply) => {
    await rooms.cancelBooking(viewerOf(req), idParam.parse(req.params).id);
    reply.code(204);
    return null;
  });

  // ── Admin › Rooms ──────────────────────────────────────────────────────────
  app.get('/admin/buildings', own, async (req) => ({ data: await rooms.listBuildings(viewerOf(req)) }));

  app.post('/admin/buildings', own, async (req, reply) => {
    reply.code(201);
    return { data: await rooms.saveBuilding(viewerOf(req), buildingBody.parse(req.body ?? {})) };
  });

  app.patch('/admin/buildings/:id', own, async (req) => {
    const { id: buildingId } = idParam.parse(req.params);
    return { data: await rooms.saveBuilding(viewerOf(req), { ...buildingBody.parse(req.body ?? {}), id: buildingId }) };
  });

  app.delete('/admin/buildings/:id', own, async (req, reply) => {
    await rooms.deleteBuilding(viewerOf(req), idParam.parse(req.params).id);
    reply.code(204);
    return null;
  });

  app.get('/admin/rooms', own, async (req) => {
    const q = z.object({ archived: z.enum(['1', '0']).optional() }).parse(req.query ?? {});
    return { data: await rooms.listRooms(viewerOf(req), { includeArchived: q.archived === '1' }) };
  });

  app.post('/admin/rooms', own, async (req, reply) => {
    reply.code(201);
    return { data: await rooms.saveRoom(viewerOf(req), roomBody.parse(req.body ?? {})) };
  });

  app.patch('/admin/rooms/:id', own, async (req) => {
    const { id: roomId } = idParam.parse(req.params);
    const body = req.body as { archived?: unknown } | undefined;
    if (body && typeof body === 'object' && 'archived' in body && Object.keys(body).length === 1) {
      return { data: await rooms.archiveRoom(viewerOf(req), roomId, z.boolean().parse(body.archived)) };
    }
    return { data: await rooms.saveRoom(viewerOf(req), { ...roomBody.parse(req.body ?? {}), id: roomId }) };
  });

  // Owner, 4 Dec 2026: only a room with no booking history (409 otherwise: archive it, the record stays).
  app.delete('/admin/rooms/:id', own, async (req, reply) => {
    const { pictureUrls } = await rooms.deleteRoom(viewerOf(req), idParam.parse(req.params).id);
    if (pictureUrls.length && deps.pictures) await deps.pictures.dropFiles(pictureUrls).catch(() => undefined);
    reply.code(204);
    return null;
  });

  // ── 1.29 room details: photos (up to 6; the first is the cover) and the floor plan ──
  const { pictures } = deps;
  if (pictures) {
    const upload = async (req: FastifyRequest) => {
      const file = await req.file();
      if (!file) throw new ValidationError('No file uploaded.');
      return { filename: file.filename, mimeType: file.mimetype, content: await file.toBuffer() };
    };
    const photoParam = z.object({ id, photoId: id });
    app.post('/admin/rooms/:id/photos', own, async (req, reply) => {
      const { id: roomId } = idParam.parse(req.params);
      const photos = await pictures.addPhoto(viewerOf(req), roomId, await upload(req));
      reply.code(201);
      return { data: photos };
    });
    app.put('/admin/rooms/:id/photos', own, async (req) => {
      const { id: roomId } = idParam.parse(req.params);
      const body = z.object({ photos: z.array(z.object({ id, alt: z.string().max(200).nullable().optional() }).strict()).max(MAX_ROOM_PHOTOS) }).strict().parse(req.body ?? {});
      return { data: await pictures.arrangePhotos(viewerOf(req), roomId, body.photos) };
    });
    app.delete('/admin/rooms/:id/photos/:photoId', own, async (req) => {
      const p = photoParam.parse(req.params);
      return { data: await pictures.removePhoto(viewerOf(req), p.id, p.photoId) };
    });
    app.post('/admin/rooms/:id/plan', own, async (req) => {
      const { id: roomId } = idParam.parse(req.params);
      return { data: await pictures.setPlan(viewerOf(req), roomId, await upload(req)) };
    });
    app.delete('/admin/rooms/:id/plan', own, async (req) => ({ data: await pictures.clearPlan(viewerOf(req), idParam.parse(req.params).id) }));
  }

  // ── Door screen templates (Dec 2026): Settings → Door screens (administrators) ──
  const { doorTemplates } = deps;
  if (doorTemplates) {
    const templateBody = z.object({ template: z.enum(DOOR_TEMPLATES) }).strict();
    const roomTemplateBody = z.object({ template: z.enum(DOOR_TEMPLATES).nullable() }).strict();
    app.get('/admin/door-templates', own, async (req) => ({ data: await doorTemplates.overview(viewerOf(req)) }));
    app.put('/admin/door-templates/default', own, async (req) => ({ data: await doorTemplates.setDefault(viewerOf(req), templateBody.parse(req.body ?? {}).template) }));
    app.put('/admin/door-templates/rooms/:id', own, async (req) => {
      const { id: roomId } = idParam.parse(req.params);
      return { data: await doorTemplates.setRoom(viewerOf(req), roomId, roomTemplateBody.parse(req.body ?? {}).template) };
    });
    // Weather (16 Dec 2026): show the weather on this design or not.
    app.put('/admin/door-templates/weather', own, async (req) => {
      const body = z.object({ template: z.enum(DOOR_TEMPLATES), on: z.boolean() }).strict().parse(req.body ?? {});
      return { data: await doorTemplates.setWeather(viewerOf(req), body.template, body.on) };
    });
  }

  // ── 1.28 stage 1b: approvals (administrators) ──────────────────────────────
  app.get('/admin/room-approvals', own, async (req) => ({ data: await rooms.approvals(viewerOf(req)) }));
  app.post('/admin/room-approvals/decide', own, async (req) => {
    const body = z.object({ ids: z.array(id).min(1).max(500), decision: z.enum(['approve', 'decline']), reason: z.string().trim().max(300).nullable().optional() }).strict().parse(req.body ?? {});
    return { data: await rooms.decide(viewerOf(req), body) };
  });

  const { door, reports } = deps;
  if (door) {
    // ── Personal room PIN (the person's own) ─────────────────────────────────
    app.get('/users/me/room-pin', own, async (req) => ({ data: await door.pinStatus(req.user!.id) }));
    // The person chooses it (4–6 digits; everyone starts with 1234). DELETE: back to 1234.
    app.post('/users/me/room-pin', own, async (req) => {
      const body = z.object({ pin: z.string().regex(PIN_PATTERN, 'Your room PIN must be 4 to 6 digits.') }).strict().parse(req.body ?? {});
      await door.setPin(req.user!.id, body.pin);
      return { data: await door.pinStatus(req.user!.id) };
    });
    app.delete('/users/me/room-pin', own, async (req, reply) => {
      await door.resetPin(req.user!.id);
      reply.code(204);
      return null;
    });

    // ── The phone confirming a door screen's QR code ────────────────────────
    const tokenParam = z.object({ token: z.string().min(20).max(64) });
    app.get('/door-requests/:token', own, async (req) => ({ data: await door.describeQr(viewerOf(req), tokenParam.parse(req.params).token) }));
    app.post('/door-requests/:token/confirm', own, async (req) => ({ data: await door.confirmQr(viewerOf(req), tokenParam.parse(req.params).token) }));

    // ── Door screens (administrators) ───────────────────────────────────────
    app.get('/admin/room-tablets', own, async (req) => {
      const q = z.object({ roomId: id.optional() }).parse(req.query ?? {});
      return { data: await door.listTablets(viewerOf(req), q.roomId) };
    });
    app.post('/admin/room-tablets', own, async (req, reply) => {
      const body = z.object({ roomId: id, name: z.string().trim().min(1).max(80) }).strict().parse(req.body ?? {});
      reply.code(201);
      return { data: await door.createTablet(viewerOf(req), body) };
    });
    // Several doors per room (Dec 2026): a screen's new name (unique in its room).
    app.patch('/admin/room-tablets/:id', own, async (req) => {
      const body = z.object({ name: z.string().trim().min(1).max(80) }).strict().parse(req.body ?? {});
      return { data: await door.renameTablet(viewerOf(req), idParam.parse(req.params).id, body) };
    });
    app.post('/admin/room-tablets/:id/code', own, async (req) => ({ data: await door.newPairingCode(viewerOf(req), idParam.parse(req.params).id) }));
    app.delete('/admin/room-tablets/:id', own, async (req, reply) => {
      await door.revokeTablet(viewerOf(req), idParam.parse(req.params).id);
      reply.code(204);
      return null;
    });
    app.get('/admin/rooms/:id/door', own, async (req) => ({ data: await door.preview(viewerOf(req), idParam.parse(req.params).id) }));
    app.get('/admin/rooms/:id/door-week', own, async (req) => ({ data: await door.previewWeek(viewerOf(req), idParam.parse(req.params).id) }));
    // Owner, 5 Dec 2026: View tablet screen's buttons work — as the signed-in administrator (no PIN).
    app.post('/admin/rooms/:id/door-actions', { ...own, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
      const body = z.object({ action: z.enum(DOOR_ACTIONS as [string, ...string[]]), minutes: z.number().int().min(5).max(120).nullable().optional() }).strict().parse(req.body ?? {});
      return { data: await door.previewAct(viewerOf(req), idParam.parse(req.params).id, { action: body.action as never, minutes: body.minutes ?? null }) };
    });

    // ── The door screen itself: its own device token, never a person's sign-in ──
    const unpaired = () => new HttpError('This screen isn’t paired (or was turned off). Ask an administrator for a pairing code.', 'DOOR_UNPAIRED', 401);
    const screen = {
      preHandler: async (req: FastifyRequest) => {
        const raw = req.headers[DOOR_TOKEN_HEADER];
        const tablet = await door.authenticate(Array.isArray(raw) ? raw[0] : raw);
        if (!tablet) throw unpaired();
        req.doorTablet = tablet;
      },
    };
    app.post('/door/pair', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
      const body = z.object({ code: z.string().trim().min(4).max(20), appVersion: z.string().trim().max(40).nullable().optional() }).strict().parse(req.body ?? {});
      const { token, tablet } = await door.pair(body.code, { appVersion: body.appVersion ?? null });
      return { data: { token, tablet: { id: tablet.id, name: tablet.name, roomId: tablet.roomId } } };
    });
    // An administrator's code checked at the screen (never pairing it): Leave kiosk mode, and Unpair this screen.
    const codeBody = z.object({ code: z.string().trim().min(4).max(20) }).strict();
    app.post('/door/unlock', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
      await door.checkAdminCode(codeBody.parse(req.body ?? {}).code, null);
      return { data: { ok: true } };
    });
    app.post('/door/unpair', { ...screen, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
      await door.unpairSelf(req.doorTablet!, codeBody.parse(req.body ?? {}).code);
      return { data: { ok: true } };
    });
    app.get('/door/status', screen, async (req) => ({ data: await door.status(req.doorTablet!) }));
    // Weather (16 Dec 2026): the room's building's (else its company's) weather, while its design shows it.
    const { weather } = deps;
    if (weather) app.get('/door/weather', { ...screen, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => ({ data: await weather.forDoor(req.doorTablet!) }));
    // Owner, 5 Dec 2026: the door's "Next 7 days" list (look only).
    app.get('/door/week', { ...screen, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => ({ data: await door.week(req.doorTablet!) }));
    // Owner 4 Dec: "Who are you?" for a booking made at the door — staff who may book the room (id, name, small photo).
    app.get('/door/people', { ...screen, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
      const q = z.object({ q: z.string().max(60).optional() }).parse(req.query ?? {});
      return { data: await door.staffList(req.doorTablet!, { q: q.q ?? null }) };
    });
    app.post('/door/heartbeat', screen, async (req) => {
      const body = z.object({ battery: z.number().min(0).max(100).nullable().optional(), appVersion: z.string().trim().max(40).nullable().optional() }).strict().parse(req.body ?? {});
      await door.seen(req.doorTablet!, body);
      return { data: { ok: true } };
    });
    // Owner, 16 Dec 2026: the door's language button — the room's Screen language, for good (its own room only).
    app.post('/door/language', { ...screen, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
      const body = z.object({ language: z.enum(DOOR_LANGUAGES), roomId: id.nullable().optional() }).strict().parse(req.body ?? {});
      return { data: await door.setLanguage(req.doorTablet!, { language: body.language, roomId: body.roomId ?? null }) };
    });
    const actionBody =z.object({ action: z.enum(DOOR_ACTIONS as [string, ...string[]]), minutes: z.number().int().min(5).max(120).nullable().optional(), userId: id.nullable().optional(), pin: z.string().max(12).nullable().optional() }).strict();
    app.post('/door/actions', { ...screen, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
      const body = actionBody.parse(req.body ?? {});
      return { data: await door.act(req.doorTablet!, { action: body.action as never, minutes: body.minutes ?? null, userId: body.userId ?? null, pin: body.pin ?? null }) };
    });
    app.post('/door/qr', screen, async (req) => {
      const body = actionBody.omit({ pin: true, userId: true }).parse(req.body ?? {});
      return { data: await door.qrRequest(req.doorTablet!, { action: body.action as never, minutes: body.minutes ?? null }) };
    });
    app.get('/door/qr/:token', screen, async (req) => ({ data: await door.qrState(req.doorTablet!, z.object({ token: z.string().min(20).max(64) }).parse(req.params).token) }));
  }

  // ── Admin › Reports › Rooms ────────────────────────────────────────────────
  if (reports) {
    const tz = deps.timeZone ?? 'UTC';
    const filterOf = (req: FastifyRequest) => {
      // Owner, 4 Dec 2026: a room, a person (organizer or booker) and a status too; blank = all.
      const blank = (v: unknown) => (v === '' ? undefined : v);
      const q = z
        .object({
          from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          buildingId: z.preprocess(blank, id.optional()),
          roomId: z.preprocess(blank, id.optional()),
          personId: z.preprocess(blank, id.optional()),
          status: z.preprocess(blank, z.enum(ROOM_BOOKING_STATUSES).optional()),
          // 1.34.0: who the booking is for.
          companyId: z.preprocess(blank, id.optional()),
          projectId: z.preprocess(blank, id.optional()),
        })
        .parse(req.query ?? {});
      const to = q.to ?? todayKey(tz);
      return {
        from: q.from ?? shiftDayKey(to, -29),
        to,
        buildingId: q.buildingId ?? null,
        roomId: q.roomId ?? null,
        personId: q.personId ?? null,
        status: q.status ?? null,
        companyId: q.companyId ?? null,
        projectId: q.projectId ?? null,
      };
    };
    const adminOnly = { preHandler: guard.requireRoles('ADMIN') };
    // 1.34.0 (owner, 6 Dec 2026): one booking's history — the History panel of the bookings list.
    app.get('/reports/rooms/bookings/:id/history', adminOnly, async (req) => ({ data: await reports.history(z.object({ id }).parse(req.params).id) }));
    for (const kind of Object.keys(ROOM_REPORTS) as RoomReportKind[]) {
      app.get(`/reports/rooms/${kind}`, adminOnly, async (req) => ({ data: await reports.report(kind, filterOf(req)) }));
      for (const format of ['pdf', 'xlsx'] as const) {
        app.get(`/reports/rooms/${kind}.${format}`, adminOnly, async (req, reply) => {
          const f = filterOf(req);
          // 1.34.0: Excel's History sheet has every booking's steps (the PDF has none).
          // Arabic version (Dec 2026): the file is in the language of the person who downloads it.
          const lang = await requestLang(req);
          const r = roomReportIn(format === 'xlsx' && kind === 'bookings' ? await reports.report(kind, f, { history: true }) : await reports.report(kind, f), lang);
          const at = new Date();
          const body =
            format === 'xlsx'
              ? roomReportXlsx(r, at, lang)
              : roomReportPdf(r, { generatedAt: at, timeZone: tz, generatedBy: deps.userName ? await deps.userName(req.user!.id).catch(() => null) : null, company: deps.pdfBrand ? await deps.pdfBrand(req).catch(() => null) : null }, lang);
          const name = `${ROOM_REPORTS[kind].file}-${kind === 'tablets' ? todayKey(tz) : `${f.from}-to-${f.to}`}.${format}`;
          return reply
            .header('Content-Type', format === 'xlsx' ? XLSX_CONTENT_TYPE : 'application/pdf')
            .header('Content-Disposition', `attachment; filename="${name}"`)
            .header('Cache-Control', 'no-store')
            .send(body);
        });
      }
    }
  }
}
