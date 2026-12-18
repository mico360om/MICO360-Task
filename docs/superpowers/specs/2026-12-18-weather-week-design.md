# Weather: more details + 7-day forecast — design (18 Dec 2026)

## Why
The owner wants the weather popover to be genuinely useful for planning the week: more detail about today and the
whole week ahead, both in the website's top bar and on the meeting room door screens.

## Owner decisions
- Today's extra details (all four picked): **Feels like**, **chance of rain + wind**, **humidity**,
  **sunrise / sunset + UV level**.
- **7-day forecast** (today + 6 days): each day shows its day name, icon, high / low and chance of rain.
- **Both places**: the top-bar popover AND the door screens.

## Approach (one sensible way)
Extend the request the server already makes to Open-Meteo (same free service, no key, still coordinates only) with
more fields and `forecast_days=7`. It stays one call per city, kept 15 minutes in the existing shared cache.
Rejected: a second, separate request for the week (more calls, two caches to keep in step, no benefit).

## What changes
**Server** (`modules/weather/`)
- `open-meteo.ts`: also ask `apparent_temperature, relative_humidity_2m, wind_speed_10m` (current) and
  `weather_code, temperature_2m_max/min, precipitation_probability_max, uv_index_max, sunrise, sunset` (daily, 7 days).
- The reading gains: `feelsLike, humidity, wind (km/h), rainChance, uv, sunrise, sunset` and `days[]`
  (`date, code, high, low, rainChance`). Any missing field is `null` and simply not shown — never an error.
- Sunrise/sunset are the city's own local time (Open-Meteo `timezone=auto`), shown as a clock time.
- Old cached readings without the new fields still work (the popover just shows less until refreshed).

**Top-bar popover** (`components/weather/`)
- Header: city + "Updated" time. Now: icon, temperature, sky, "Feels like".
- Today's high / low, then a row: rain chance · wind · humidity; then sunrise · sunset · UV (Low / Moderate / High /
  Very high / Extreme).
- Then the 7 days: "Today", then short day names (Fri, Sat…), icon, high / low, rain chance.
- °F for people who chose it; wind in mph for °F people, km/h otherwise (my call).
- Arabic: day names, labels and right-to-left order; the site's own weather icons, no emoji.
- Stays in its own lazy-loaded piece (the main file is at 449 of 450 KB — nothing new may go into it).

**Door screens** (`components/rooms/door/`)
- On every door design that shows weather: a compact strip of the coming days — day name, icon, high / low (no extras,
  read from a distance). Today's extras are not added to doors.
- Each design shows as many days as fit cleanly (up to 7, at least 3); the existing door fit check must report
  0 problems on every design and tablet size.
- The design's own weather switch still hides it all.

## Not changing
Where the city comes from (company / building), the site switch, the personal hide switch, privacy (coordinates only),
the 15-minute cache, the Android app.

## Tests (builder)
Unit tests for parsing (all fields, missing fields, short arrays), popover in EN / AR, °C / °F, door strip per
design; door fit check; e2e with the local Open-Meteo stand-in (never the real service). Ships as 1.45.0, web-only.
