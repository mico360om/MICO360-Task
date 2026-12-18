# Weather: more details + 7-day forecast Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Today's extra details (feels like, rain chance, wind, humidity, sunrise/sunset, UV) and a 7-day forecast in the
top-bar weather popover, and a compact strip of days on every door design that shows weather.

**Architecture:** The one Open-Meteo forecast call asks more fields and `forecast_days=7`; the reading gains nullable
fields and `days[]`; the cache fills missing fields of older readings with null / `[]`. The frontend formats them with
a new helper module (`lib/weather-details.ts`) imported only by lazy chunks (the weather popover chunk and the door
route chunk), never by the main chunk.

**Tech Stack:** Fastify 5 + TypeScript backend (vitest), React 18 + React Query + Vite 7 frontend (vitest + RTL), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-18-weather-week-design.md`

## Global Constraints

- Never call the real Open-Meteo in tests: unit tests use a fake fetch; the e2e uses `backend/e2e/weather-stub.mjs`.
- Still coordinates only to Open-Meteo; one call per city, 15-minute shared cache unchanged.
- Missing field = `null` = not shown, never an error; readings without the new fields (older cache/clients) still work.
- °F people: temperatures °F and wind mph; others °C and km/h. Door screens: always °C (no person).
- UV words: Low (0–2), Moderate (3–5), High (6–7), Very high (8–10), Extreme (11+).
- Sunrise / sunset: the city's local clock time (Open-Meteo `timezone=auto`), shown as a clock time, not converted.
- Arabic: t()/plural() with the `weather` context, strings in `locales/ar/weather.json`; RTL; `node tools/i18n/extract.mjs --check` clean.
- The site's own SVG icons, no emoji. Plain simple English.
- Main JS chunk ≤ 450 KB (`npm run check:size`): nothing new in the main chunk.
- Door screens never scroll and nothing is cut: door fit check (`C:/mico-dev/doorux-tools/door-fit-check.mjs` with the
  harness `frontend/tools/door-fit`) reports 0 problems on every design and size.

## Review Focus

1. Open-Meteo arrays shorter than 7, or with nulls inside → days kept with null values, shorter list; never a throw (Task 1 test "short and holey arrays").
2. An old reading (no `days`, no new fields) from the cache or an old client cache → popover shows the old view only (Task 2 cache test; Task 4 "old reading" test).
3. A door too narrow for 3 days (phone-sized 360 px) → strip hidden, not cramped (Task 5 test + fit check at 360x640).
4. Sunrise in a city in another time zone than the viewer → shown as the city's clock ("06:50" → "6:50 AM"), not shifted (Task 3 test).
5. UV boundary values 2.9 / 3 / 10.9 / 11 → rounded then banded (Task 3 test).

---

### Task 1: Open-Meteo asks and reads the new fields

**Files:** Modify `Web Portal/backend/src/modules/weather/open-meteo.ts`; Test `open-meteo.test.ts`

**Interfaces — Produces:**
```ts
export interface WeatherDay { date: string /* YYYY-MM-DD, the place's day */; code: number | null; high: number | null; low: number | null; rainChance: number | null }
export interface Reading { temperature; code; isDay; high; low; feelsLike: number|null; humidity: number|null; wind: number|null /* km/h */;
  rainChance: number|null /* today, % */; uv: number|null /* today's max */; sunrise: string|null /* "HH:MM" local */; sunset: string|null; days: WeatherDay[] /* ≤ 7 */ }
```
- [ ] Tests: full answer → all fields (sunrise "2026-12-16T06:50" → "06:50"); query params `current=temperature_2m,weather_code,is_day,apparent_temperature,relative_humidity_2m,wind_speed_10m`, `daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset`, `forecast_days=7`, same key list; missing fields → nulls and `days: []`; short / holey arrays (bad date dropped, nulls kept, max 7); humidity/rain chance clamped 0–100 and rounded.
- [ ] Run, see fail; implement; run, see pass; commit.

### Task 2: The cache fills older readings

**Files:** Modify `weather-cache.ts`; Test `weather-cache.test.ts`
- [ ] Test: a source returning the old shape → `get()` gives the new fields as null and `days: []`.
- [ ] Implement `complete(r: Partial<Reading>): Reading` used by `fresh()`/`fallback()`; update the existing service/route tests' fixtures if their `toEqual` need it; commit.

### Task 3: Frontend types + formatting helpers

**Files:** Modify `frontend/src/api/weather.ts` (`WeatherDay`, new fields optional `?: … | null`); Create `frontend/src/lib/weather-details.ts` + `weather-details.test.ts`

**Produces:** `windWords(kmh, unit): string` ("12 km/h" / "7 mph"), `uvLevel(uv): 'low'|'moderate'|'high'|'veryHigh'|'extreme'`, `uvWords(uv): string` ("3 · Moderate"),
`percent(n): string`, `clockTime(hhmm): string | null` (locale clock of a wall time, no zone shift), `dayLabel(date, index, style?: 'short'): string` (index 0 → "Today", else the short weekday of that date), `daysOf(w): WeatherDay[]` (`w.days ?? []`).
- [ ] Tests (EN + AR), fail, implement, pass, commit.

### Task 4: The top-bar popover

**Files:** Modify `components/weather/TopBarWeather.tsx` (+ new `WeatherDetails.tsx` in the same folder for the panel body); Test `TopBarWeather.test.tsx`
- [ ] Tests: "Feels like 34°"; rain chance / wind / humidity / sunrise / sunset / UV rows with `data-weather-stat`; 7 rows `[data-weather-day]` with "Today" then "Fri…", icon, "33° / 24°", "10%"; °F → °F + mph; Arabic labels + day names; old reading → no stats, no days, still city/high-low.
- [ ] Panel wider (w-80), max height = window, scrolls inside if the window is short; commit.

### Task 5: Door strip of days

**Files:** Create `components/rooms/door/DoorWeatherDays.tsx`; Modify `DoorWeather.tsx` (wrapper with the line + the strip), `frontend/tools/door-fit/main.tsx` (7 sample days); Test `DoorWeather.test.tsx`
- [ ] Tests: every design renders `[data-door-weather-days]` with day cells (`[data-door-day]`: day name, icon, "33° / 24°", no rain chance); no days → no strip; Arabic day names.
- [ ] Strip: one row of whole cells (wrap + clip to one row), cells that wrapped are `aria-hidden`/invisible; fewer than 3 fit → hidden. Commit.
- [ ] Door fit check: all designs × states × sizes, 0 problems (adjust a design's size/placement if needed).

### Task 6: i18n, stub, e2e, changelog

- [ ] Arabic strings in `locales/ar/weather.json`; `node tools/i18n/extract.mjs` then `--check` clean.
- [ ] `weather-stub.mjs`: 7 days + extras; `/__sparse?on=1` → only the old fields. Existing `weather-e2e.mjs` query-key check unchanged.
- [ ] New `backend/e2e/weather-week-e2e.mjs`: popover EN/AR/°F/sparse, door designs; screenshots.
- [ ] CHANGELOG `[Unreleased]` entry (CRLF). Commit.
