import { describe, it, expect } from 'vitest';
import { ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { DEFAULT_DOOR_TEMPLATE, DOOR_TEMPLATES, DOOR_TEMPLATE_KEY, DOOR_WEATHER_OFF_KEY, createDoorTemplates, effectiveTemplate, normalizeTemplate, readDefaultTemplate, weatherOffList } from './door-templates';

// Door screen templates (design 4 Dec 2026): 12 layouts; a site default (stored like the other site settings) and a
// per-room choice (null = follow the default). Unknown names fall back to Classic. Admins only, audited, and the
// door screens are told at once (they read the room again).
type Row = { id: string; name: string; doorTemplate: string | null; archivedAt: Date | null; building: { name: string } };

function fakePrisma(rooms: Row[], stored?: unknown) {
  const settings = new Map<string, unknown>(stored === undefined ? [] : [[DOOR_TEMPLATE_KEY, stored]]);
  return {
    settings,
    rooms,
    systemSetting: {
      async findUnique({ where }: { where: { key: string } }) {
        return settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null;
      },
      async upsert({ where, create }: { where: { key: string }; create: { value: unknown } }) {
        settings.set(where.key, create.value);
        return { key: where.key, value: create.value };
      },
    },
    room: {
      async findMany() {
        return rooms.filter((r) => !r.archivedAt);
      },
      async findUnique({ where }: { where: { id: string } }) {
        return rooms.find((r) => r.id === where.id) ?? null;
      },
      async update({ where, data }: { where: { id: string }; data: { doorTemplate: string | null } }) {
        const r = rooms.find((x) => x.id === where.id)!;
        r.doorTemplate = data.doorTemplate;
        return r;
      },
    },
  };
}

const admin = { id: 'a1', roles: ['ADMIN'] };
const staff = { id: 'u1', roles: ['EMPLOYEE'] };

function make(stored?: unknown) {
  const rooms: Row[] = [
    { id: 'r1', name: 'Room 1', doorTemplate: null, archivedAt: null, building: { name: 'HQ' } },
    { id: 'r2', name: 'Room 2', doorTemplate: 'split', archivedAt: null, building: { name: 'HQ' } },
    { id: 'r3', name: 'Old room', doorTemplate: 'gone-template', archivedAt: null, building: { name: 'Annex' } },
  ];
  const prisma = fakePrisma(rooms, stored);
  const audits: Array<Record<string, unknown>> = [];
  const pinged: string[][] = [];
  const svc = createDoorTemplates({ prisma: prisma as never, audit: async (e) => void audits.push(e), onRoomChanged: (ids) => pinged.push(ids) });
  return { svc, prisma, audits, pinged };
}

describe('door templates: names', () => {
  it('has the 13 approved templates, Classic first and the default', () => {
    expect(DOOR_TEMPLATES).toEqual(['classic', 'split', 'fullcolour', 'timeline', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock', 'splitlayout']);
    expect(DEFAULT_DOOR_TEMPLATE).toBe('classic');
  });
  it('an unknown or missing name falls back to Classic', () => {
    expect(normalizeTemplate('ribbon')).toBe('ribbon');
    expect(normalizeTemplate('gone')).toBe('classic');
    expect(normalizeTemplate(null)).toBe('classic');
    expect(normalizeTemplate(42)).toBe('classic');
  });
  it('the room’s own choice wins; null follows the default; an unknown room choice follows the default', () => {
    expect(effectiveTemplate('split', 'agenda')).toBe('split');
    expect(effectiveTemplate(null, 'agenda')).toBe('agenda');
    expect(effectiveTemplate('gone', 'agenda')).toBe('agenda');
    expect(effectiveTemplate(null, 'gone')).toBe('classic');
  });
  it('reads the stored default (absent or unknown: Classic)', async () => {
    expect(await readDefaultTemplate(fakePrisma([]) as never)).toBe('classic');
    expect(await readDefaultTemplate(fakePrisma([], 'timeline') as never)).toBe('timeline');
    expect(await readDefaultTemplate(fakePrisma([], 'nope') as never)).toBe('classic');
  });
});

describe('door templates: the admin service', () => {
  it('overview: the default, the templates and every room with its choice and the template it shows', async () => {
    const { svc } = make('agenda');
    const o = await svc.overview(admin);
    expect(o.default).toBe('agenda');
    expect(o.templates).toHaveLength(13);
    expect(o.rooms).toEqual([
      { id: 'r3', name: 'Old room', buildingName: 'Annex', doorTemplate: null, effective: 'agenda' },
      { id: 'r1', name: 'Room 1', buildingName: 'HQ', doorTemplate: null, effective: 'agenda' },
      { id: 'r2', name: 'Room 2', buildingName: 'HQ', doorTemplate: 'split', effective: 'split' },
    ]);
  });

  it('only administrators read or change them', async () => {
    const { svc } = make();
    await expect(svc.overview(staff)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.setDefault(staff, 'split')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.setRoom(staff, 'r1', 'split')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('Use for all rooms: stores the default, keeps it in the audit log and tells every room’s screens', async () => {
    const { svc, prisma, audits, pinged } = make();
    expect(await svc.setDefault(admin, 'timeline')).toEqual({ default: 'timeline' });
    expect(prisma.settings.get(DOOR_TEMPLATE_KEY)).toBe('timeline');
    expect(audits).toEqual([{ userId: 'a1', action: 'door.template.default', entityId: DOOR_TEMPLATE_KEY, oldValue: { template: 'Classic' }, newValue: { template: 'Timeline' } }]);
    expect(pinged).toEqual([['r1', 'r2', 'r3']]);
  });

  it('refuses a name that isn’t a template', async () => {
    const { svc, audits } = make();
    await expect(svc.setDefault(admin, 'fancy')).rejects.toBeInstanceOf(ValidationError);
    await expect(svc.setRoom(admin, 'r1', 'fancy')).rejects.toBeInstanceOf(ValidationError);
    expect(audits).toEqual([]);
  });

  it('a room’s own template (or back to the default): stored, audited, that room’s screens told', async () => {
    const { svc, prisma, audits, pinged } = make();
    expect(await svc.setRoom(admin, 'r1', 'photo')).toEqual({ id: 'r1', doorTemplate: 'photo', effective: 'photo' });
    expect(prisma.rooms[0]!.doorTemplate).toBe('photo');
    expect(await svc.setRoom(admin, 'r2', null)).toEqual({ id: 'r2', doorTemplate: null, effective: 'classic' });
    expect(audits).toEqual([
      { userId: 'a1', action: 'door.template.room', entityId: 'r1', oldValue: { room: 'Room 1', template: 'Default' }, newValue: { room: 'Room 1', template: 'Photo' } },
      { userId: 'a1', action: 'door.template.room', entityId: 'r2', oldValue: { room: 'Room 2', template: 'Split' }, newValue: { room: 'Room 2', template: 'Default' } },
    ]);
    expect(pinged).toEqual([['r1'], ['r2']]);
  });

  it('no change: nothing audited, nobody told', async () => {
    const { svc, audits, pinged } = make();
    await svc.setRoom(admin, 'r2', 'split');
    expect(audits).toEqual([]);
    expect(pinged).toEqual([]);
  });

  it('an unknown room', async () => {
    const { svc } = make();
    await expect(svc.setRoom(admin, 'nope', 'split')).rejects.toBeInstanceOf(NotFoundError);
  });
});

// Weather (owner, 16 Dec 2026): each door design can show the weather or not (all show it until an administrator
// turns one off) — stored as the list of designs it is off for, next to the site default.
describe('door templates: weather on each design', () => {
  it('reads the list (absent, broken or unknown names: on everywhere)', () => {
    expect(weatherOffList(undefined)).toEqual([]);
    expect(weatherOffList('split')).toEqual([]);
    expect(weatherOffList(['split', 'gone', 'split', 7, 'photo'])).toEqual(['split', 'photo']);
  });

  it('the overview says which designs have it off', async () => {
    const { svc, prisma } = make();
    expect((await svc.overview(admin)).weatherOff).toEqual([]);
    prisma.settings.set(DOOR_WEATHER_OFF_KEY, ['photo', 'ribbon']);
    expect((await svc.overview(admin)).weatherOff).toEqual(['photo', 'ribbon']);
  });

  it('off and on again for one design: stored, audited and every room’s screens told', async () => {
    const { svc, prisma, audits, pinged } = make();
    expect(await svc.setWeather(admin, 'split', false)).toEqual({ weatherOff: ['split'] });
    expect(await svc.setWeather(admin, 'photo', false)).toEqual({ weatherOff: ['split', 'photo'] });
    expect(await svc.setWeather(admin, 'split', true)).toEqual({ weatherOff: ['photo'] });
    expect(prisma.settings.get(DOOR_WEATHER_OFF_KEY)).toEqual(['photo']);
    expect(audits.map((a) => [a.action, a.newValue])).toEqual([
      ['door.template.weather', { template: 'Split', weather: 'Off' }],
      ['door.template.weather', { template: 'Photo', weather: 'Off' }],
      ['door.template.weather', { template: 'Split', weather: 'On' }],
    ]);
    expect(pinged).toHaveLength(3);
    // No change: nothing.
    await svc.setWeather(admin, 'split', true);
    expect(audits).toHaveLength(3);
  });

  it('administrators only, known designs only', async () => {
    const { svc } = make();
    await expect(svc.setWeather(staff, 'split', false)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.setWeather(admin, 'fancy', false)).rejects.toBeInstanceOf(ValidationError);
  });
});
