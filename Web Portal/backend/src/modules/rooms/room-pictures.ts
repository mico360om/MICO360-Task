import type { PrismaClient } from '@prisma/client';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { storeImageUpload, type UploadedImage } from '../../lib/image-upload';
import { removeStoredFile, storedKeyOf } from '../../lib/stored-files';
import type { AttachmentStorage } from '../tasks/attachment-repository';

/**
 * 1.29 room details (owner, 4 Dec 2026: "While adding room can define the room layout also with pictures"):
 * administrators give a room up to 6 photos (in order — the first is its cover, each with an optional
 * description for screen readers) and one floor plan picture. Both are public pictures like a project's
 * (modules/files/file-access.ts), made smaller before they are kept (lib/image-shrink.ts, fail-safe), in the
 * room's company's `room-pictures` folder. A removed or replaced picture's file is deleted (tried again, then
 * logged); archiving a room keeps them (it can be brought back).
 */
export const SEATING_STYLES = ['BOARDROOM', 'U_SHAPE', 'CLASSROOM', 'THEATRE', 'HOLLOW_SQUARE', 'OPEN_SPACE', 'L_SHAPE_LEFT', 'L_SHAPE_RIGHT', 'TABLE_SOFA'] as const;
export type SeatingStyle = (typeof SEATING_STYLES)[number];
export const MAX_ROOM_PHOTOS = 6;

/** PNG, JPG or WebP up to 10 MB (or the site's upload limit); a phone's photo is fine — it is made smaller. */
export const ROOM_PICTURE_RULES = {
  allowedMime: ['image/png', 'image/jpeg', 'image/webp'],
  typeMessage: 'Use a PNG, JPG or WebP picture.',
  contentMessage: 'This file isn’t a real PNG, JPG or WebP picture — it may be damaged or renamed.',
  maxBytes: 10 * 1024 * 1024,
  minSide: 16,
  maxSide: 12_000,
};

export interface RoomPhoto {
  id: string;
  url: string;
  /** What the photo shows, for screen readers (null: not given). */
  alt: string | null;
}

export const PHOTO_ORDER = { orderBy: [{ position: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }], select: { id: true, url: true, alt: true } };

export interface RoomPictureDeps {
  prisma: PrismaClient;
  /** The uploads store (absent: uploads are off on this server). */
  storage?: Pick<AttachmentStorage, 'save' | 'remove'>;
  /** Makes a picture smaller before it is kept (the same bytes when it can't). */
  shrink?: (content: Buffer, mimeType: string) => Promise<Buffer>;
  /** The site's upload limit (bytes), when smaller than the pictures' own. */
  maxBytes?: number;
  logger?: { warn(message: string, context?: Record<string, unknown>): void };
}

const cleanAlt = (alt: string | null | undefined) => (alt ?? '').trim().slice(0, 200) || null;

export function createRoomPictures(deps: RoomPictureDeps) {
  const { prisma } = deps;
  const rules = { ...ROOM_PICTURE_RULES, maxBytes: Math.min(ROOM_PICTURE_RULES.maxBytes, deps.maxBytes ?? ROOM_PICTURE_RULES.maxBytes) };

  function mustBeAdmin(v: { roles: string[] }) {
    if (!v.roles.includes('ADMIN')) throw new ForbiddenError('Only administrators manage rooms.');
  }
  async function roomOf(roomId: string) {
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { id: true, companyId: true, floorPlanUrl: true } });
    if (!room) throw new NotFoundError('That room no longer exists.');
    return room;
  }
  const photosOf = (roomId: string): Promise<RoomPhoto[]> => prisma.roomPhoto.findMany({ where: { roomId }, ...PHOTO_ORDER });
  const drop = async (url: string | null | undefined, what: string) => {
    const key = storedKeyOf(url);
    if (key && deps.storage) await removeStoredFile(deps.storage, key, { what, ...(deps.logger ? { logger: deps.logger } : {}) });
  };

  /** Check the picture, make it smaller and keep it in the room's company's room-pictures folder. */
  async function store(v: { id: string }, companyId: string, file: UploadedImage): Promise<{ url: string; storageKey: string }> {
    const storage = deps.storage;
    if (!storage) throw new ValidationError('Uploads are not enabled.');
    const shrinking = {
      save: async (f: UploadedImage, place: Parameters<AttachmentStorage['save']>[1]) =>
        storage.save({ ...f, content: deps.shrink ? await deps.shrink(f.content, f.mimeType) : f.content }, place),
      remove: storage.remove,
    };
    return storeImageUpload(shrinking as AttachmentStorage, file, rules, { companyId, userId: v.id, type: 'room-pictures' });
  }

  async function addPhoto(v: { id: string; roles: string[] }, roomId: string, file: UploadedImage, alt?: string | null): Promise<RoomPhoto[]> {
    mustBeAdmin(v);
    const room = await roomOf(roomId);
    const full = () => new ValidationError(`A room can have up to ${MAX_ROOM_PHOTOS} photos. Remove one first.`);
    if ((await prisma.roomPhoto.count({ where: { roomId } })) >= MAX_ROOM_PHOTOS) throw full();
    const saved = await store(v, room.companyId, file);
    try {
      // Under the room's lock: two uploads at once can't make it seven.
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
        const rows = await tx.roomPhoto.findMany({ where: { roomId }, select: { position: true } });
        if (rows.length >= MAX_ROOM_PHOTOS) throw full();
        const next = rows.reduce((m, r) => Math.max(m, r.position + 1), 0);
        await tx.roomPhoto.create({ data: { roomId, url: saved.url, alt: cleanAlt(alt), position: next } });
      });
    } catch (err) {
      await drop(saved.url, 'a room photo that could not be saved');
      throw err;
    }
    return photosOf(roomId);
  }

  async function removePhoto(v: { id: string; roles: string[] }, roomId: string, photoId: string): Promise<RoomPhoto[]> {
    mustBeAdmin(v);
    await roomOf(roomId);
    const photo = await prisma.roomPhoto.findFirst({ where: { id: photoId, roomId }, select: { id: true, url: true } });
    if (!photo) throw new NotFoundError('That photo was already removed.');
    // The row goes first, then the file: a row never points at a missing file.
    await prisma.roomPhoto.deleteMany({ where: { id: photo.id } });
    await drop(photo.url, 'a removed room photo');
    return photosOf(roomId);
  }

  /** The room's photos in this order (the first is the cover), each with its description. */
  async function arrangePhotos(v: { id: string; roles: string[] }, roomId: string, list: Array<{ id: string; alt?: string | null }>): Promise<RoomPhoto[]> {
    mustBeAdmin(v);
    await roomOf(roomId);
    const ids = list.map((p) => p.id);
    // 1.28.1 review: under the room's lock (as addPhoto), so a photo removed at the same moment is a plain 409.
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
      const have = (await tx.roomPhoto.findMany({ where: { roomId }, select: { id: true } })).map((p) => p.id);
      if (new Set(ids).size !== ids.length || ids.length !== have.length || ids.some((id) => !have.includes(id))) {
        throw new ConflictError('The photos changed — open the room again.');
      }
      for (const [position, p] of list.entries()) await tx.roomPhoto.update({ where: { id: p.id }, data: { position, alt: cleanAlt(p.alt) } });
    });
    return photosOf(roomId);
  }

  async function setPlan(v: { id: string; roles: string[] }, roomId: string, file: UploadedImage): Promise<{ floorPlanUrl: string | null }> {
    mustBeAdmin(v);
    const room = await roomOf(roomId);
    const saved = await store(v, room.companyId, file);
    let old: string | null = null;
    try {
      // 1.28.1 review: read the old plan and write the new one under the room's lock — two saves at once each delete
      // the plan they replaced, so no file is left behind.
      old = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
        const now = await tx.room.findUnique({ where: { id: roomId }, select: { floorPlanUrl: true } });
        if (!now) throw new NotFoundError('That room no longer exists.');
        await tx.room.update({ where: { id: roomId }, data: { floorPlanUrl: saved.url } });
        return now.floorPlanUrl;
      });
    } catch (err) {
      await drop(saved.url, 'a floor plan that could not be saved');
      throw err;
    }
    if (old && old !== saved.url) await drop(old, 'a replaced floor plan');
    return { floorPlanUrl: saved.url };
  }

  async function clearPlan(v: { id: string; roles: string[] }, roomId: string): Promise<{ floorPlanUrl: null }> {
    mustBeAdmin(v);
    const room = await roomOf(roomId);
    if (room.floorPlanUrl) {
      await prisma.room.update({ where: { id: roomId }, data: { floorPlanUrl: null } });
      await drop(room.floorPlanUrl, 'a removed floor plan');
    }
    return { floorPlanUrl: null };
  }

  /** A deleted room's pictures: their files are deleted too (tried again, then logged — never an error). */
  async function dropFiles(urls: string[]): Promise<void> {
    for (const url of urls) await drop(url, 'a deleted room’s picture').catch(() => undefined);
  }

  return { addPhoto, removePhoto, arrangePhotos, setPlan, clearPlan, dropFiles };
}

export type RoomPictures = ReturnType<typeof createRoomPictures>;
