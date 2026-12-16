import type { Prisma, PrismaClient } from '@prisma/client';
import { ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';

/**
 * Door screen templates (design docs/superpowers/specs/2026-12-04-door-templates-design.md): 13 layouts of the same
 * door screen. A site default (system_settings `rooms.doorTemplateDefault`, absent = Classic — stored like the other
 * site settings, so updates never reset it) and each room's own choice (`rooms.doorTemplate`, null = follow the
 * default). A name that isn't a template (one removed later) falls back to Classic. Administrators choose them in
 * System Settings → Door screens and the room's Edit dialog; each change is kept in the audit log and the room's door
 * screens are told at once (they read the room again).
 */
export const DOOR_TEMPLATES = ['classic', 'split', 'fullcolour', 'timeline', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock', 'splitlayout'] as const;
export type DoorTemplate = (typeof DOOR_TEMPLATES)[number];
export const DEFAULT_DOOR_TEMPLATE: DoorTemplate = 'classic';
/** The site default's key in system_settings (not in the generic settings API: it has its own routes). */
export const DOOR_TEMPLATE_KEY = 'rooms.doorTemplateDefault';
/**
 * Weather (owner, 16 Dec 2026): each design shows the weather or not — the designs it is OFF for (absent: on for all),
 * stored next to the default. The site's own Weather switch (weather.enabled) still turns it off everywhere.
 */
export const DOOR_WEATHER_OFF_KEY = 'rooms.doorWeatherOff';

/** The stored list as known designs, each once (anything else: on everywhere). */
export function weatherOffList(v: unknown): DoorTemplate[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter(isDoorTemplate))];
}

/** The names in words (the audit log). */
export const DOOR_TEMPLATE_WORDS: Record<DoorTemplate, string> = {
  classic: 'Classic',
  split: 'Split',
  fullcolour: 'Full colour',
  timeline: 'Timeline',
  agenda: 'Agenda',
  executive: 'Executive',
  clock: 'Clock',
  cards: 'Cards',
  photo: 'Photo',
  infoboard: 'Info board',
  ribbon: 'Ribbon',
  splitclock: 'Split + Clock',
  splitlayout: 'Split + Clock + Layout',
};

export const isDoorTemplate = (v: unknown): v is DoorTemplate => typeof v === 'string' && (DOOR_TEMPLATES as readonly string[]).includes(v);

/** A stored name → a template (anything else: Classic). */
export const normalizeTemplate = (v: unknown): DoorTemplate => (isDoorTemplate(v) ? v : DEFAULT_DOOR_TEMPLATE);

/** What a room's screen shows: its own (known) choice, else the site default. */
export const effectiveTemplate = (room: string | null | undefined, siteDefault: unknown): DoorTemplate => (isDoorTemplate(room) ? room : normalizeTemplate(siteDefault));

type SettingsReader = Pick<PrismaClient, 'systemSetting'>;

export async function readDefaultTemplate(prisma: SettingsReader): Promise<DoorTemplate> {
  const row = await prisma.systemSetting.findUnique({ where: { key: DOOR_TEMPLATE_KEY } });
  return normalizeTemplate(row?.value);
}

export async function readWeatherOff(prisma: SettingsReader): Promise<DoorTemplate[]> {
  const row = await prisma.systemSetting.findUnique({ where: { key: DOOR_WEATHER_OFF_KEY } });
  return weatherOffList(row?.value);
}

export interface DoorTemplateViewer {
  id: string;
  roles: string[];
}

export interface DoorTemplateDeps {
  prisma: PrismaClient;
  audit?(entry: { userId: string; action: string; entityId: string; oldValue?: unknown; newValue?: unknown }): Promise<void>;
  /** These rooms' door screens read the room again (the live door channel). */
  onRoomChanged?(roomIds: string[]): void;
}

export interface DoorTemplateRoom {
  id: string;
  name: string;
  buildingName: string;
  /** The room's own choice (null: follows the default). */
  doorTemplate: DoorTemplate | null;
  /** What its screen shows. */
  effective: DoorTemplate;
}

export function createDoorTemplates(deps: DoorTemplateDeps) {
  const { prisma } = deps;
  const mustBeAdmin = (v: DoorTemplateViewer) => {
    if (!v.roles.includes('ADMIN')) throw new ForbiddenError('Only administrators choose door screen templates.');
  };
  const mustBeTemplate = (name: string) => {
    if (!isDoorTemplate(name)) throw new ValidationError('Pick a door screen template from the list.');
  };
  const audit = (e: Parameters<NonNullable<DoorTemplateDeps['audit']>>[0]) => deps.audit?.(e).catch(() => undefined);

  /** Settings → Door screens: the default and every room (not archived), by building then name. */
  async function overview(v: DoorTemplateViewer): Promise<{ default: DoorTemplate; templates: readonly DoorTemplate[]; rooms: DoorTemplateRoom[]; weatherOff: DoorTemplate[] }> {
    mustBeAdmin(v);
    const def = await readDefaultTemplate(prisma);
    const rows = await prisma.room.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true, doorTemplate: true, building: { select: { name: true } } },
      orderBy: [{ name: 'asc' }],
    });
    const rooms = rows
      .map((r) => ({ id: r.id, name: r.name, buildingName: r.building.name, doorTemplate: isDoorTemplate(r.doorTemplate) ? r.doorTemplate : null, effective: effectiveTemplate(r.doorTemplate, def) }))
      .sort((a, b) => a.buildingName.localeCompare(b.buildingName, 'en') || a.name.localeCompare(b.name, 'en'));
    return { default: def, templates: DOOR_TEMPLATES, rooms, weatherOff: await readWeatherOff(prisma) };
  }

  /** "Use for all rooms": the site default (rooms with their own choice keep it). */
  async function setDefault(v: DoorTemplateViewer, name: string): Promise<{ default: DoorTemplate }> {
    mustBeAdmin(v);
    mustBeTemplate(name);
    const was = await readDefaultTemplate(prisma);
    const value = name as Prisma.InputJsonValue;
    await prisma.systemSetting.upsert({ where: { key: DOOR_TEMPLATE_KEY }, update: { value }, create: { key: DOOR_TEMPLATE_KEY, value } });
    if (was !== name) {
      await audit({ userId: v.id, action: 'door.template.default', entityId: DOOR_TEMPLATE_KEY, oldValue: { template: DOOR_TEMPLATE_WORDS[was] }, newValue: { template: DOOR_TEMPLATE_WORDS[name as DoorTemplate] } });
      const ids = (await prisma.room.findMany({ where: { archivedAt: null }, select: { id: true } })).map((r) => r.id);
      if (ids.length) deps.onRoomChanged?.(ids);
    }
    return { default: name as DoorTemplate };
  }

  /** One room's own template (null: follow the default). */
  async function setRoom(v: DoorTemplateViewer, roomId: string, name: string | null): Promise<{ id: string; doorTemplate: DoorTemplate | null; effective: DoorTemplate }> {
    mustBeAdmin(v);
    if (name !== null) mustBeTemplate(name);
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { id: true, name: true, doorTemplate: true } });
    if (!room) throw new NotFoundError('That room no longer exists.');
    const was = isDoorTemplate(room.doorTemplate) ? room.doorTemplate : null;
    if (was !== name || room.doorTemplate !== name) await prisma.room.update({ where: { id: roomId }, data: { doorTemplate: name } });
    if (was !== name) {
      await recordRoomChange(v.id, room, was, name as DoorTemplate | null);
      deps.onRoomChanged?.([roomId]);
    }
    return { id: roomId, doorTemplate: name as DoorTemplate | null, effective: effectiveTemplate(name, await readDefaultTemplate(prisma)) };
  }

  /** Weather (16 Dec 2026): show the weather on this design or not — every room's screens are told (they read it again). */
  async function setWeather(v: DoorTemplateViewer, name: string, on: boolean): Promise<{ weatherOff: DoorTemplate[] }> {
    mustBeAdmin(v);
    mustBeTemplate(name);
    const was = await readWeatherOff(prisma);
    const next = on ? was.filter((t) => t !== name) : was.includes(name as DoorTemplate) ? was : [...was, name as DoorTemplate];
    if (next.length !== was.length) {
      const value = next as Prisma.InputJsonValue;
      await prisma.systemSetting.upsert({ where: { key: DOOR_WEATHER_OFF_KEY }, update: { value }, create: { key: DOOR_WEATHER_OFF_KEY, value } });
      await audit({ userId: v.id, action: 'door.template.weather', entityId: DOOR_WEATHER_OFF_KEY, oldValue: { template: DOOR_TEMPLATE_WORDS[name as DoorTemplate], weather: on ? 'Off' : 'On' }, newValue: { template: DOOR_TEMPLATE_WORDS[name as DoorTemplate], weather: on ? 'On' : 'Off' } });
      const ids = (await prisma.room.findMany({ where: { archivedAt: null }, select: { id: true } })).map((r) => r.id);
      if (ids.length) deps.onRoomChanged?.(ids);
    }
    return { weatherOff: next };
  }

  /** The audit line for a room's template (also used by the room's Edit dialog save). */
  async function recordRoomChange(userId: string, room: { id: string; name: string }, was: DoorTemplate | null, now: DoorTemplate | null): Promise<void> {
    const words = (t: DoorTemplate | null) => (t ? DOOR_TEMPLATE_WORDS[t] : 'Default');
    await audit({ userId, action: 'door.template.room', entityId: room.id, oldValue: { room: room.name, template: words(was) }, newValue: { room: room.name, template: words(now) } });
  }

  return { overview, setDefault, setRoom, setWeather, recordRoomChange };
}

export type DoorTemplates = ReturnType<typeof createDoorTemplates>;
