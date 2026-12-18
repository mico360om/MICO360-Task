// Weather e2e (16 Dec 2026): a stand-in for Open-Meteo, so no test ever calls the real one. Point the server at it:
//   WEATHER_FORECAST_URL=http://127.0.0.1:<port> WEATHER_GEOCODING_URL=http://127.0.0.1:<port>
//   node e2e/weather-stub.mjs [port]      (weather-e2e.mjs starts it itself: startWeatherStub(port))
// Answers GET /v1/forecast (by rounded coordinates) and GET /v1/search (a few demo cities). The test drives it:
//   GET /__log    every request it was sent (path + query), to check only coordinates arrive
//   POST /__fail  ?on=1 → every forecast answers 503 (the "Open-Meteo is down" case); ?on=0 → back to normal
//   POST /__reset forget the log
//   POST /__sparse ?on=1 → the forecast answers as before the 7 days (now + today's high / low only); ?on=0 → in full
// Weather week (18 Dec 2026): in full, also feels like, humidity, wind, and 7 days (code, high / low, rain chance, UV,
// sunrise / sunset in the place's own time) — the first day keeps today's high and low.
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const CITIES = [
  { name: 'Muscat', admin1: 'Muscat Governorate', country: 'Oman', latitude: 23.58413, longitude: 58.40778 },
  { name: 'Salalah', admin1: 'Dhofar Governorate', country: 'Oman', latitude: 17.01505, longitude: 54.09237 },
  { name: 'Sohar', admin1: 'Al Batinah North', country: 'Oman', latitude: 24.34745, longitude: 56.70937 },
];
// By rounded latitude: Muscat partly cloudy 31.4 °C, Salalah light rain 26.2 °C, anything else clear 20 °C.
const WEATHER = {
  '23.58': { temperature_2m: 31.4, weather_code: 2, is_day: 1, max: 33.2, min: 24.6 },
  '17.02': { temperature_2m: 26.2, weather_code: 61, is_day: 1, max: 28.1, min: 22.4 },
};

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

/** Starts the stand-in; resolves with { close } once it listens. */
export function startWeatherStub(port) {
  let failing = false;
  let sparse = false;
  const log = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    if (url.pathname === '/__log') return send(res, 200, log);
    if (url.pathname === '/__reset') {
      log.length = 0;
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/__sparse') {
      sparse = url.searchParams.get('on') === '1';
      return send(res, 200, { sparse });
    }
    if (url.pathname === '/__fail') {
      failing = url.searchParams.get('on') === '1';
      return send(res, 200, { failing });
    }
    log.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), headers: { 'user-agent': req.headers['user-agent'] ?? null, cookie: req.headers.cookie ?? null, authorization: req.headers.authorization ?? null } });
    if (url.pathname === '/v1/forecast') {
      if (failing) return send(res, 503, { error: true, reason: 'down for the test' });
      const w = WEATHER[Number(url.searchParams.get('latitude')).toFixed(2)] ?? { temperature_2m: 20, weather_code: 0, is_day: 1, max: 24, min: 15 };
      // The places are in Oman (UTC+4): "today" is the city's date, as Open-Meteo's timezone=auto gives it.
      const OFFSET = 4 * 3600;
      const today = new Date(Date.now() + OFFSET * 1000).toISOString().slice(0, 10);
      const base = {
        latitude: Number(url.searchParams.get('latitude')),
        longitude: Number(url.searchParams.get('longitude')),
        current: { time: new Date().toISOString().slice(0, 16), temperature_2m: w.temperature_2m, weather_code: w.weather_code, is_day: w.is_day },
        daily: { time: [today], temperature_2m_max: [w.max], temperature_2m_min: [w.min] },
      };
      if (sparse) return send(res, 200, base);
      const n = Math.min(7, Number(url.searchParams.get('forecast_days')) || 1);
      const day = (i) => new Date(Date.parse(`${today}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      const pick = (list, i) => list[i % list.length];
      return send(res, 200, {
        ...base,
        utc_offset_seconds: OFFSET,
        current: { ...base.current, apparent_temperature: Math.round((w.temperature_2m + 2.8) * 10) / 10, relative_humidity_2m: 58, wind_speed_10m: 12.4 },
        daily: {
          time: Array.from({ length: n }, (_, i) => day(i)),
          weather_code: Array.from({ length: n }, (_, i) => (i === 0 ? w.weather_code : pick([3, 61, 80, 0, 95, 1], i - 1))),
          temperature_2m_max: Array.from({ length: n }, (_, i) => (i === 0 ? w.max : Math.round((w.max - i * 0.9) * 10) / 10)),
          temperature_2m_min: Array.from({ length: n }, (_, i) => (i === 0 ? w.min : Math.round((w.min - i * 0.6) * 10) / 10)),
          precipitation_probability_max: Array.from({ length: n }, (_, i) => pick([10, 0, 20, 80, 65, 5, 90], i)),
          uv_index_max: Array.from({ length: n }, (_, i) => pick([8.35, 8, 7, 3, 4, 9, 5], i)),
          sunrise: Array.from({ length: n }, (_, i) => `${day(i)}T06:50`),
          sunset: Array.from({ length: n }, (_, i) => `${day(i)}T17:21`),
        },
      });
    }
    if (url.pathname === '/v1/search') {
      const q = (url.searchParams.get('name') ?? '').toLowerCase();
      const found = CITIES.filter((c) => c.name.toLowerCase().startsWith(q)).map((c, i) => ({ id: i + 1, ...c }));
      return send(res, 200, found.length ? { results: found } : {});
    }
    return send(res, 404, { error: true });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ close: () => new Promise((r) => server.close(() => r())) })));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] ?? 4491);
  await startWeatherStub(port);
  console.log(`weather stub on ${port}`);
}
