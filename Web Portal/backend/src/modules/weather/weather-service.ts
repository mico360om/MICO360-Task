import type { PrismaClient } from '@prisma/client';
import { ForbiddenError, HttpError, NotFoundError } from '../../lib/http-errors';
import { DOOR_TEMPLATE_KEY, DOOR_WEATHER_OFF_KEY, effectiveTemplate, weatherOffList } from '../rooms/door-templates';
import type { DoorTablet } from '../rooms/room-door';
import type { CachedReading } from './weather-cache';
import type { PlaceMatch } from './open-meteo';

/**
 * Weather (owner, 16 Dec 2026): the current weather in the top bar and on the meeting room door screens.
 *
 * Where: an administrator picks a city for each company and each building (System Settings → Weather; the search is
 * Open-Meteo's geocoding). The top bar uses the person's picked company, else their primary company, else their first;
 * a door screen its room's building, else the building's home company. Never the browser's location.
 *
 * Switches: the site switch (system_settings `weather.enabled`, on until an administrator turns it off) and one per door
 * design (`rooms.doorWeatherOff`, door-templates.ts). Each person may hide it from their own top bar and choose °F
 * (users.weatherShown / temperatureUnit — the website's preferences; the readings are always °C).
 *
 * Open-Meteo is asked by the server only, with the coordinates alone, through the shared cache (weather-cache.ts).
 * No city, the switch off, or the service down with nothing kept: no weather — quietly, never an error.
 */
export const WEATHER_SETTING_KEY = 'weather.enabled';

export interface WeatherPlace {
  name: string;
  latitude: number;
  longitude: number;
}

export interface WeatherNow extends CachedReading {
  /** The city's name as the administrator picked it ("Muscat, Oman"). */
  place: string;
}

/** enabled: false — the site switch (or, on a door, its design's switch) is off; weather null — nothing to show. */
export interface WeatherAnswer {
  enabled: boolean;
  weather: WeatherNow | null;
}

export interface WeatherViewer {
  id: string;
  roles: string[];
}

export interface WeatherDeps {
  prisma: PrismaClient;
  cache: { get(latitude: number, longitude: number): Promise<CachedReading | null> };
  search(name: string, language: string): Promise<PlaceMatch[]>;
  audit?(entry: { userId: string; action: string; entityId: string; oldValue?: unknown; newValue?: unknown }): Promise<void>;
}

type PlaceColumns = { weatherPlace: string | null; weatherLatitude: number | null; weatherLongitude: number | null };
const PLACE_SELECT = { weatherPlace: true, weatherLatitude: true, weatherLongitude: true } as const;

/** The stored columns as a place (all three set and sane), else null. */
export function placeOf(row: PlaceColumns | null | undefined): WeatherPlace | null {
  if (!row?.weatherPlace || typeof row.weatherLatitude !== 'number' || typeof row.weatherLongitude !== 'number') return null;
  if (Math.abs(row.weatherLatitude) > 90 || Math.abs(row.weatherLongitude) > 180) return null;
  return { name: row.weatherPlace, latitude: row.weatherLatitude, longitude: row.weatherLongitude };
}

const columnsOf = (p: WeatherPlace | null): PlaceColumns => (p ? { weatherPlace: p.name, weatherLatitude: p.latitude, weatherLongitude: p.longitude } : { weatherPlace: null, weatherLatitude: null, weatherLongitude: null });

export class WeatherSearchUnavailableError extends HttpError {
  constructor() {
    super('The city search isn’t available right now. Please try again in a moment.', 'WEATHER_SEARCH_UNAVAILABLE', 503);
  }
}

export function createWeather(deps: WeatherDeps) {
  const { prisma } = deps;
  const OFF: WeatherAnswer = { enabled: false, weather: null };
  const mustBeAdmin = (v: WeatherViewer) => {
    if (!v.roles.includes('ADMIN')) throw new ForbiddenError('Only administrators change the weather settings.');
  };
  const audit = (e: Parameters<NonNullable<WeatherDeps['audit']>>[0]) => deps.audit?.(e).catch(() => undefined);

  /** The site switch: on unless an administrator turned it off (a broken value keeps it on). */
  async function enabled(): Promise<boolean> {
    const row = await prisma.systemSetting.findUnique({ where: { key: WEATHER_SETTING_KEY } });
    return row?.value !== false;
  }

  async function readingAt(place: WeatherPlace | null): Promise<WeatherAnswer> {
    if (!place) return { enabled: true, weather: null };
    const reading = await deps.cache.get(place.latitude, place.longitude).catch(() => null);
    return { enabled: true, weather: reading ? { ...reading, place: place.name } : null };
  }

  /** The top bar: the picked company (already checked), else the primary one, else the first (active) one. */
  async function forPerson(viewer: WeatherViewer, pick: string | null): Promise<WeatherAnswer> {
    if (!(await enabled())) return OFF;
    let companyId = pick;
    if (!companyId) companyId = (await prisma.user.findUnique({ where: { id: viewer.id }, select: { primaryCompanyId: true } }))?.primaryCompanyId ?? null;
    if (!companyId) companyId = (await prisma.companyMember.findFirst({ where: { userId: viewer.id, company: { status: 'ACTIVE' } }, orderBy: { addedAt: 'asc' }, select: { companyId: true } }))?.companyId ?? null;
    if (!companyId) return { enabled: true, weather: null };
    return readingAt(placeOf(await prisma.company.findUnique({ where: { id: companyId }, select: PLACE_SELECT })));
  }

  /** A door screen: its room's building, else the building's home company — while its design shows weather. */
  async function forDoor(tablet: Pick<DoorTablet, 'roomId'>): Promise<WeatherAnswer> {
    const keys = await prisma.systemSetting.findMany({ where: { key: { in: [WEATHER_SETTING_KEY, DOOR_WEATHER_OFF_KEY, DOOR_TEMPLATE_KEY] } } });
    const value = (k: string) => keys.find((r) => r.key === k)?.value;
    if (value(WEATHER_SETTING_KEY) === false) return OFF;
    const room = await prisma.room.findUnique({ where: { id: tablet.roomId }, select: { doorTemplate: true, building: { select: PLACE_SELECT }, company: { select: PLACE_SELECT } } });
    if (!room) return { enabled: true, weather: null };
    if (weatherOffList(value(DOOR_WEATHER_OFF_KEY)).includes(effectiveTemplate(room.doorTemplate, value(DOOR_TEMPLATE_KEY)))) return OFF;
    return readingAt(placeOf(room.building) ?? placeOf(room.company));
  }

  /** System Settings → Weather: the switch, every company and every building with its city. */
  async function overview(v: WeatherViewer) {
    mustBeAdmin(v);
    const [on, companies, buildings] = await Promise.all([
      enabled(),
      prisma.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, ...PLACE_SELECT }, orderBy: { name: 'asc' } }),
      prisma.building.findMany({ select: { id: true, name: true, ...PLACE_SELECT, company: { select: { name: true } } }, orderBy: { name: 'asc' } }),
    ]);
    return {
      enabled: on,
      companies: companies.map((c) => ({ id: c.id, name: c.name, place: placeOf(c) })),
      buildings: buildings
        .map((b) => ({ id: b.id, name: b.name, companyName: b.company.name, place: placeOf(b) }))
        .sort((a, b) => a.companyName.localeCompare(b.companyName, 'en') || a.name.localeCompare(b.name, 'en')),
    };
  }

  /** A company's or a building's city (null: none — a building then uses its company's). */
  async function setPlace(v: WeatherViewer, kind: 'company' | 'building', id: string, place: WeatherPlace | null): Promise<{ id: string; place: WeatherPlace | null }> {
    mustBeAdmin(v);
    const select = { name: true, ...PLACE_SELECT } as const;
    const row = kind === 'company' ? await prisma.company.findUnique({ where: { id }, select }) : await prisma.building.findUnique({ where: { id }, select });
    if (!row) throw new NotFoundError(kind === 'company' ? 'That company no longer exists.' : 'That building no longer exists.');
    const data = columnsOf(place);
    if (kind === 'company') await prisma.company.update({ where: { id }, data });
    else await prisma.building.update({ where: { id }, data });
    const was = placeOf(row);
    if (was?.name !== place?.name || was?.latitude !== place?.latitude || was?.longitude !== place?.longitude) {
      await audit({ userId: v.id, action: 'weather.place', entityId: id, oldValue: { [kind]: row.name, place: was?.name ?? null }, newValue: { [kind]: row.name, place: place?.name ?? null } });
    }
    return { id, place };
  }

  /** The city search (Open-Meteo geocoding): only the typed name and the screen language are sent. */
  async function search(v: WeatherViewer, name: string, language: string): Promise<PlaceMatch[]> {
    mustBeAdmin(v);
    try {
      return await deps.search(name, language);
    } catch {
      throw new WeatherSearchUnavailableError();
    }
  }

  return { enabled, forPerson, forDoor, overview, setPlace, search };
}

export type Weather = ReturnType<typeof createWeather>;
