import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { createPrismaPreferences } from '../../src/modules/users/user-preferences';
import { createWeather } from '../../src/modules/weather/weather-service';
import { createDoorTemplates, DOOR_WEATHER_OFF_KEY } from '../../src/modules/rooms/door-templates';
import type { CachedReading } from '../../src/modules/weather/weather-cache';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied (20261227110000_weather).
// Weather (owner, 16 Dec 2026): the companies' and buildings' city (name + coordinates), each person's top-bar switch
// and unit, each door design's switch — on the real database. Open-Meteo is never called: a fake cache answers.
// Only this file's rows (codes starting WXT, emails @wxt.test) are made and removed.
const prisma = testPrisma();
const prefs = createPrismaPreferences(prisma);
const asked: Array<[number, number]> = [];
const cache = {
  async get(lat: number, lon: number): Promise<CachedReading> {
    asked.push([lat, lon]);
    return { temperature: 31, code: 0, isDay: true, high: 33, low: 24, feelsLike: null, humidity: null, wind: null, rainChance: null, uv: null, sunrise: null, sunset: null, days: [], utcOffsetSeconds: null, observedAt: '2026-12-16T10:00:00.000Z', stale: false };
  },
};
const weather = createWeather({ prisma, cache, search: async () => [] });
const templates = createDoorTemplates({ prisma });
const admin = { id: 'wxt-admin', roles: ['ADMIN'] };

async function clean() {
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'WXT' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'WXT' } } } });
  await prisma.companyMember.deleteMany({ where: { company: { code: { startsWith: 'WXT' } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@wxt.test' } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'WXT' } } });
  await prisma.systemSetting.deleteMany({ where: { key: { in: ['weather.enabled', DOOR_WEATHER_OFF_KEY] } } });
}

beforeAll(async () => {
  await prisma.$connect();
});
beforeEach(async () => {
  await clean();
  asked.length = 0;
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

async function world() {
  const contoso = await prisma.company.create({ data: { name: 'WXT Contoso', code: 'WXTC' } });
  const fabrikam = await prisma.company.create({ data: { name: 'WXT Fabrikam', code: 'WXTF' } });
  const tower = await prisma.building.create({ data: { companyId: contoso.id, name: 'WXT Tower', timeZone: 'Asia/Muscat' } });
  const depot = await prisma.building.create({ data: { companyId: contoso.id, name: 'WXT Depot' } });
  const hall = await prisma.room.create({ data: { companyId: contoso.id, buildingId: tower.id, name: 'Hall', equipment: [], doorTemplate: 'split' } });
  const pod = await prisma.room.create({ data: { companyId: contoso.id, buildingId: depot.id, name: 'Pod', equipment: [] } });
  const ada = await prisma.user.create({ data: { email: 'ada@wxt.test', username: 'wxt-ada', passwordHash: 'x', firstName: 'Ada', lastName: 'T', primaryCompanyId: contoso.id } });
  const bo = await prisma.user.create({ data: { email: 'bo@wxt.test', username: 'wxt-bo', passwordHash: 'x', firstName: 'Bo', lastName: 'T' } });
  await prisma.companyMember.create({ data: { companyId: fabrikam.id, userId: bo.id } });
  return { contoso, fabrikam, tower, depot, hall, pod, ada, bo };
}

describe('weather on the database', () => {
  it('the migration’s defaults: no city anywhere, everyone shown in °C', async () => {
    const w = await world();
    expect(await prisma.company.findUnique({ where: { id: w.contoso.id }, select: { weatherPlace: true, weatherLatitude: true, weatherLongitude: true } })).toEqual({ weatherPlace: null, weatherLatitude: null, weatherLongitude: null });
    expect(await prisma.building.findUnique({ where: { id: w.tower.id }, select: { weatherPlace: true, weatherLatitude: true, weatherLongitude: true } })).toEqual({ weatherPlace: null, weatherLatitude: null, weatherLongitude: null });
    expect(await prefs.get(w.ada.id)).toMatchObject({ weatherShown: true, temperatureUnit: 'C' });
    expect(await weather.forPerson({ id: w.ada.id, roles: [] }, null)).toEqual({ enabled: true, weather: null });
    expect(asked).toEqual([]);
  });

  it('keeps a company’s and a building’s city with its exact coordinates; clears them', async () => {
    const w = await world();
    await weather.setPlace(admin, 'company', w.contoso.id, { name: 'Muscat, Muscat, Oman', latitude: 23.58413, longitude: 58.40778 });
    await weather.setPlace(admin, 'building', w.tower.id, { name: 'صحار، عُمان', latitude: 24.34745, longitude: 56.70937 });
    expect(await prisma.company.findUnique({ where: { id: w.contoso.id }, select: { weatherPlace: true, weatherLatitude: true, weatherLongitude: true } })).toEqual({ weatherPlace: 'Muscat, Muscat, Oman', weatherLatitude: 23.58413, weatherLongitude: 58.40778 });
    // An Arabic name is kept as typed (utf8mb4).
    expect((await prisma.building.findUnique({ where: { id: w.tower.id } }))?.weatherPlace).toBe('صحار، عُمان');

    // The top bar: Ada's primary company; Bo's only company has no city.
    expect((await weather.forPerson({ id: w.ada.id, roles: [] }, null)).weather).toMatchObject({ place: 'Muscat, Muscat, Oman', temperature: 31 });
    expect(await weather.forPerson({ id: w.bo.id, roles: [] }, null)).toEqual({ enabled: true, weather: null });
    // Door screens: the Tower's own city; the Depot falls back to Contoso's.
    expect((await weather.forDoor({ roomId: w.hall.id })).weather?.place).toBe('صحار، عُمان');
    expect((await weather.forDoor({ roomId: w.pod.id })).weather?.place).toBe('Muscat, Muscat, Oman');
    expect(asked).toEqual([
      [23.58413, 58.40778],
      [24.34745, 56.70937],
      [23.58413, 58.40778],
    ]);

    const o = await weather.overview(admin);
    expect(o.companies.find((c) => c.id === w.contoso.id)?.place).toEqual({ name: 'Muscat, Muscat, Oman', latitude: 23.58413, longitude: 58.40778 });
    expect(o.buildings.filter((b) => b.companyName === 'WXT Contoso').map((b) => [b.name, b.place?.name ?? null])).toEqual([
      ['WXT Depot', null],
      ['WXT Tower', 'صحار، عُمان'],
    ]);

    await weather.setPlace(admin, 'building', w.tower.id, null);
    expect(await prisma.building.findUnique({ where: { id: w.tower.id }, select: { weatherPlace: true, weatherLatitude: true, weatherLongitude: true } })).toEqual({ weatherPlace: null, weatherLatitude: null, weatherLongitude: null });
    expect((await weather.forDoor({ roomId: w.hall.id })).weather?.place).toBe('Muscat, Muscat, Oman');
  });

  it('the person’s own switch and unit are kept on their account', async () => {
    const w = await world();
    expect(await prefs.set(w.ada.id, { weatherShown: false, temperatureUnit: 'F' })).toMatchObject({ weatherShown: false, temperatureUnit: 'F' });
    expect(await prisma.user.findUnique({ where: { id: w.ada.id }, select: { weatherShown: true, temperatureUnit: true } })).toEqual({ weatherShown: false, temperatureUnit: 'F' });
    expect(await prefs.get(w.bo.id)).toMatchObject({ weatherShown: true, temperatureUnit: 'C' });
    // An unexpected stored unit reads as °C.
    await prisma.user.update({ where: { id: w.ada.id }, data: { temperatureUnit: 'K' } });
    expect((await prefs.get(w.ada.id)).temperatureUnit).toBe('C');
  });

  it('the site switch and each door design’s switch', async () => {
    const w = await world();
    await weather.setPlace(admin, 'company', w.contoso.id, { name: 'Muscat, Oman', latitude: 23.58, longitude: 58.4 });
    await templates.setWeather(admin, 'split', false);
    expect(await weather.forDoor({ roomId: w.hall.id })).toEqual({ enabled: false, weather: null });
    expect((await weather.forDoor({ roomId: w.pod.id })).enabled).toBe(true);
    expect((await templates.overview(admin)).weatherOff).toEqual(['split']);
    await prisma.systemSetting.create({ data: { key: 'weather.enabled', value: false } });
    expect(await weather.forPerson({ id: w.ada.id, roles: [] }, null)).toEqual({ enabled: false, weather: null });
    expect(await weather.forDoor({ roomId: w.pod.id })).toEqual({ enabled: false, weather: null });
  });
});
