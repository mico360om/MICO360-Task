import type { ApiClient } from '../lib/api-client';

/**
 * Weather (owner, 16 Dec 2026): the server's answers (modules/weather). Readings are always °C; the website converts
 * for a person who chose °F. code: the WMO weather code (lib/weather.ts says it in words and draws its icon).
 */
export interface WeatherNow {
  /** The city as the administrator picked it ("Muscat, Oman"). */
  place: string;
  temperature: number;
  code: number;
  isDay: boolean;
  high: number | null;
  low: number | null;
  /**
   * Weather week (18 Dec 2026): today's details and the 7 days. Optional: a reading kept from before (an older server,
   * a cached page) has none of them — each missing one is simply not shown.
   */
  /** "Feels like", °C. */
  feelsLike?: number | null;
  /** 0–100 %. */
  humidity?: number | null;
  /** km/h. */
  wind?: number | null;
  /** Today's highest chance of rain, 0–100 %. */
  rainChance?: number | null;
  /** Today's highest UV index. */
  uv?: number | null;
  /** The city's own clock time, "06:50". */
  sunrise?: string | null;
  sunset?: string | null;
  days?: WeatherDay[] | null;
  /** The city's offset from UTC when read: which date is the city's today (lib/weather-details.ts forCityToday). */
  utcOffsetSeconds?: number | null;
  /** When the server last read it from Open-Meteo (ISO). */
  observedAt: string;
  /** Open-Meteo failed just now: this is the last good reading. */
  stale: boolean;
}

/** Weather week (18 Dec 2026): one day of the 7-day forecast, the place's own day (°C). */
export interface WeatherDay {
  /** YYYY-MM-DD: the first is the place's today. */
  date: string;
  code: number | null;
  high: number | null;
  low: number | null;
  /** The day's highest chance of rain, 0–100 %. */
  rainChance: number | null;
  /** Review fix (18 Dec 2026): the day's UV, sunrise and sunset (absent from a reading kept from before). */
  uv?: number | null;
  sunrise?: string | null;
  sunset?: string | null;
}

/** enabled false: switched off (the site, or the door's design); weather null: nothing to show. */
export interface WeatherAnswer {
  enabled: boolean;
  weather: WeatherNow | null;
}

export interface WeatherPlace {
  name: string;
  latitude: number;
  longitude: number;
}

/** A city the search found. */
export interface PlaceMatch {
  name: string;
  region: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
}

export interface WeatherOverview {
  enabled: boolean;
  companies: Array<{ id: string; name: string; place: WeatherPlace | null }>;
  buildings: Array<{ id: string; name: string; companyName: string; place: WeatherPlace | null }>;
}

export const WEATHER_KEY = ['weather'] as const;
export const WEATHER_ADMIN_KEY = ['weather', 'admin'] as const;

export function weatherApi(client: ApiClient) {
  return {
    /** The top bar's: the picked company's city (else the person's own company's). */
    mine: () => client.get<{ data: WeatherAnswer }>('/weather').then((r) => r.data),
    admin: {
      overview: () => client.get<{ data: WeatherOverview }>('/admin/weather').then((r) => r.data),
      search: (q: string, lang: 'en' | 'ar') => client.get<{ data: PlaceMatch[] }>(`/admin/weather/places?q=${encodeURIComponent(q)}&lang=${lang}`).then((r) => r.data),
      setCompany: (id: string, place: WeatherPlace | null) => client.put<{ data: { id: string; place: WeatherPlace | null } }>(`/admin/weather/companies/${encodeURIComponent(id)}`, { place }).then((r) => r.data),
      setBuilding: (id: string, place: WeatherPlace | null) => client.put<{ data: { id: string; place: WeatherPlace | null } }>(`/admin/weather/buildings/${encodeURIComponent(id)}`, { place }).then((r) => r.data),
    },
  };
}
