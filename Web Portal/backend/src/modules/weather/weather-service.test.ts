import { describe, it, expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { ForbiddenError, NotFoundError } from '../../lib/http-errors';
import { DOOR_WEATHER_OFF_KEY } from '../rooms/door-templates';
import { WEATHER_SETTING_KEY, createWeather } from './weather-service';
import type { CachedReading } from './weather-cache';

// Weather (owner, 16 Dec 2026): where it is comes from the company (the top bar) or the room's building, else its
// company (door screens) — never the browser's location. An administrator's site switch turns it off for everyone,
// and each door design has its own switch. No city: no weather (quietly).

type Place = { weatherPlace: string | null; weatherLatitude: number | null; weatherLongitude: number | null };
const NONE: Place = { weatherPlace: null, weatherLatitude: null, weatherLongitude: null };
const at = (name: string, lat: number, lon: number): Place => ({ weatherPlace: name, weatherLatitude: lat, weatherLongitude: lon });

function world() {
  const settings = new Map<string, unknown>();
  const companies = new Map<string, { id: string; name: string; status: string } & Place>([
    ['c1', { id: 'c1', name: 'Contoso', status: 'ACTIVE', ...at('Muscat, Oman', 23.58413, 58.40778) }],
    ['c2', { id: 'c2', name: 'Fabrikam', status: 'ACTIVE', ...NONE }],
  ]);
  const buildings = new Map<string, { id: string; name: string; companyId: string } & Place>([
    ['b1', { id: 'b1', name: 'Contoso Tower', companyId: 'c1', ...at('Sohar, Oman', 24.34745, 56.70937) }],
    ['b2', { id: 'b2', name: 'Fabrikam Works', companyId: 'c1', ...NONE }],
    ['b3', { id: 'b3', name: 'Northwind Depot', companyId: 'c2', ...NONE }],
  ]);
  const rooms = new Map([
    ['r1', { id: 'r1', buildingId: 'b1', companyId: 'c1', doorTemplate: 'split' }],
    ['r2', { id: 'r2', buildingId: 'b2', companyId: 'c1', doorTemplate: null }],
    ['r3', { id: 'r3', buildingId: 'b3', companyId: 'c2', doorTemplate: null }],
  ]);
  const users = new Map([
    ['u1', { id: 'u1', primaryCompanyId: 'c1' }],
    ['u2', { id: 'u2', primaryCompanyId: null }],
    ['u3', { id: 'u3', primaryCompanyId: null }],
  ]);
  const members = [{ userId: 'u2', companyId: 'c2' }, { userId: 'u2', companyId: 'c1' }];
  const audit: Array<Record<string, unknown>> = [];
  const pick = <T extends Record<string, unknown>>(row: T | undefined) => (row ? { ...row } : null);
  const prisma = {
    systemSetting: {
      async findUnique({ where }: { where: { key: string } }) {
        return settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null;
      },
      async findMany({ where }: { where: { key: { in: string[] } } }) {
        return where.key.in.filter((k) => settings.has(k)).map((k) => ({ key: k, value: settings.get(k) }));
      },
    },
    user: { findUnique: async ({ where }: { where: { id: string } }) => pick(users.get(where.id)) },
    companyMember: {
      async findFirst({ where }: { where: { userId: string } }) {
        const m = members.find((x) => x.userId === where.userId && companies.get(x.companyId)?.status === 'ACTIVE');
        return m ? { companyId: m.companyId } : null;
      },
    },
    company: {
      findUnique: async ({ where }: { where: { id: string } }) => pick(companies.get(where.id)),
      findMany: async () => [...companies.values()].map((c) => ({ ...c })),
      async update({ where, data }: { where: { id: string }; data: Place }) {
        Object.assign(companies.get(where.id)!, data);
        return companies.get(where.id);
      },
    },
    building: {
      findUnique: async ({ where }: { where: { id: string } }) => pick(buildings.get(where.id)),
      findMany: async () => [...buildings.values()].map((b) => ({ ...b, company: { name: companies.get(b.companyId)!.name } })),
      async update({ where, data }: { where: { id: string }; data: Place }) {
        Object.assign(buildings.get(where.id)!, data);
        return buildings.get(where.id);
      },
    },
    room: {
      async findUnique({ where }: { where: { id: string } }) {
        const r = rooms.get(where.id);
        if (!r) return null;
        return { ...r, building: { ...buildings.get(r.buildingId)! }, company: { ...companies.get(r.companyId)! } };
      },
    },
  } as unknown as PrismaClient;
  const asked: Array<[number, number]> = [];
  let down = false;
  const reading = (lat: number): CachedReading => ({ temperature: Math.round(lat), code: 2, isDay: true, high: 33, low: 24, feelsLike: 26, humidity: 61, wind: 14, rainChance: 20, uv: 9, sunrise: '06:50', sunset: '17:21', days: [{ date: '2026-12-16', code: 2, high: 33, low: 24, rainChance: 20, uv: 9, sunrise: '06:50', sunset: '17:21' }], utcOffsetSeconds: 14400, observedAt: '2026-12-16T10:00:00.000Z', stale: false });
  const cache = {
    async get(lat: number, lon: number) {
      asked.push([lat, lon]);
      return down ? null : reading(lat);
    },
  };
  const searched: Array<[string, string]> = [];
  const weather = createWeather({
    prisma,
    cache,
    search: async (q, lang) => (searched.push([q, lang]), [{ name: 'Muscat', region: 'Muscat', country: 'Oman', latitude: 23.58413, longitude: 58.40778 }]),
    audit: async (e) => void audit.push(e),
  });
  return { weather, settings, companies, buildings, audit, asked, searched, setDown: (v: boolean) => (down = v) };
}

const admin = { id: 'a1', roles: ['ADMIN'] };
const staff = { id: 'u1', roles: ['EMPLOYEE'] };
const tablet = (roomId: string) => ({ id: 't1', roomId, name: 'North door', createdById: 'a1' });

describe('the top bar’s weather (a signed-in person)', () => {
  it('the picked company’s city, else their primary company’s, else their first company’s', async () => {
    const w = world();
    expect(await w.weather.forPerson(staff, null)).toEqual({
      enabled: true,
      weather: { place: 'Muscat, Oman', temperature: 24, code: 2, isDay: true, high: 33, low: 24, feelsLike: 26, humidity: 61, wind: 14, rainChance: 20, uv: 9, sunrise: '06:50', sunset: '17:21', days: [{ date: '2026-12-16', code: 2, high: 33, low: 24, rainChance: 20, uv: 9, sunrise: '06:50', sunset: '17:21' }], utcOffsetSeconds: 14400, observedAt: '2026-12-16T10:00:00.000Z', stale: false },
    });
    expect(w.asked).toEqual([[23.58413, 58.40778]]);
    // u2 has no primary company: their first (Fabrikam) has no city — no weather, quietly.
    expect(await w.weather.forPerson({ id: 'u2', roles: [] }, null)).toEqual({ enabled: true, weather: null });
    // u2 picked Contoso in the top bar.
    expect((await w.weather.forPerson({ id: 'u2', roles: [] }, 'c1')).weather?.place).toBe('Muscat, Oman');
    // No company at all.
    expect(await w.weather.forPerson({ id: 'u3', roles: [] }, null)).toEqual({ enabled: true, weather: null });
  });

  it('the administrator’s site switch off: nothing is asked', async () => {
    const w = world();
    w.settings.set(WEATHER_SETTING_KEY, false);
    expect(await w.weather.forPerson(staff, null)).toEqual({ enabled: false, weather: null });
    expect(w.asked).toEqual([]);
  });

  it('Open-Meteo down with nothing kept: no weather (never an error)', async () => {
    const w = world();
    w.setDown(true);
    expect(await w.weather.forPerson(staff, null)).toEqual({ enabled: true, weather: null });
  });
});

describe('a door screen’s weather', () => {
  it('its room’s building city, else the building’s home company city, else none', async () => {
    const w = world();
    expect((await w.weather.forDoor(tablet('r1'))).weather?.place).toBe('Sohar, Oman');
    expect((await w.weather.forDoor(tablet('r2'))).weather?.place).toBe('Muscat, Oman');
    expect(await w.weather.forDoor(tablet('r3'))).toEqual({ enabled: true, weather: null });
  });

  it('off for the room’s door design (the site default’s or its own), or for the whole site', async () => {
    const w = world();
    w.settings.set(DOOR_WEATHER_OFF_KEY, ['split']);
    expect(await w.weather.forDoor(tablet('r1'))).toEqual({ enabled: false, weather: null });
    // r2 follows the site default (Classic): still on.
    expect((await w.weather.forDoor(tablet('r2'))).enabled).toBe(true);
    w.settings.set('rooms.doorTemplateDefault', 'split');
    expect((await w.weather.forDoor(tablet('r2'))).enabled).toBe(false);
    w.settings.set(DOOR_WEATHER_OFF_KEY, []);
    w.settings.set(WEATHER_SETTING_KEY, false);
    expect(await w.weather.forDoor(tablet('r1'))).toEqual({ enabled: false, weather: null });
  });

  it('a room that is gone: no weather', async () => {
    const w = world();
    expect(await w.weather.forDoor(tablet('nope'))).toEqual({ enabled: true, weather: null });
  });
});

describe('Weather settings (administrators)', () => {
  it('lists the site switch, every company and every building with its city', async () => {
    const w = world();
    const o = await w.weather.overview(admin);
    expect(o.enabled).toBe(true);
    expect(o.companies).toEqual([
      { id: 'c1', name: 'Contoso', place: { name: 'Muscat, Oman', latitude: 23.58413, longitude: 58.40778 } },
      { id: 'c2', name: 'Fabrikam', place: null },
    ]);
    expect(o.buildings.map((b) => [b.id, b.companyName, b.place?.name ?? null])).toEqual([
      ['b1', 'Contoso', 'Sohar, Oman'],
      ['b2', 'Contoso', null],
      ['b3', 'Fabrikam', null],
    ]);
  });

  it('sets and clears a company’s or a building’s city (kept in the audit log)', async () => {
    const w = world();
    const place = { name: 'Salalah, Dhofar, Oman', latitude: 17.01505, longitude: 54.09237 };
    expect(await w.weather.setPlace(admin, 'company', 'c2', place)).toEqual({ id: 'c2', place });
    expect(w.companies.get('c2')).toMatchObject({ weatherPlace: 'Salalah, Dhofar, Oman', weatherLatitude: 17.01505, weatherLongitude: 54.09237 });
    expect(await w.weather.setPlace(admin, 'building', 'b1', null)).toEqual({ id: 'b1', place: null });
    expect(w.buildings.get('b1')).toMatchObject(NONE);
    expect(w.audit).toEqual([
      { userId: 'a1', action: 'weather.place', entityId: 'c2', oldValue: { company: 'Fabrikam', place: null }, newValue: { company: 'Fabrikam', place: 'Salalah, Dhofar, Oman' } },
      { userId: 'a1', action: 'weather.place', entityId: 'b1', oldValue: { building: 'Contoso Tower', place: 'Sohar, Oman' }, newValue: { building: 'Contoso Tower', place: null } },
    ]);
  });

  it('searches cities (the typed name and the screen language only)', async () => {
    const w = world();
    expect(await w.weather.search(admin, 'Musc', 'ar')).toHaveLength(1);
    expect(w.searched).toEqual([['Musc', 'ar']]);
  });

  it('administrators only; an unknown company or building is not found', async () => {
    const w = world();
    await expect(w.weather.overview(staff)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(w.weather.setPlace(staff, 'company', 'c1', null)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(w.weather.search(staff, 'Muscat', 'en')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(w.weather.setPlace(admin, 'building', 'nope', null)).rejects.toBeInstanceOf(NotFoundError);
    expect(w.audit).toEqual([]);
  });
});
