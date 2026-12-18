/* global process, console, fetch, setTimeout, document, window */
// Weather week (owner, 18 Dec 2026) end to end, in a real Chrome against a local server and the stand-in Open-Meteo
// (weather-stub.mjs, started here — never the real service):
// - the top-bar popover: feels like; rain chance, wind, humidity; sunrise, sunset, UV; then the 7 days — English,
//   Arabic (right to left), °F (and mph), a short window (it scrolls inside itself, never past the window);
// - a reading without the new fields (the stand-in's "sparse" answer): the old view, no gaps, no errors;
// - every door design: the strip of coming days (day name, icon, high / low — no extras), the screen still fits;
//   portrait, and an Arabic door;
// - privacy: still coordinates only, one forecast call per place (7 days in the same call).
//
//   node "Web Portal/backend/e2e/weather-week-e2e.mjs" --base http://localhost:4580 [--stub-port 4581] [--headed]
//
// The server: a FRESH database seeded with prisma/seed.ts, ADMIN_TWO_STEP=off, WEB_ROOT = the built site,
// WEATHER_FORECAST_URL and WEATHER_GEOCODING_URL = http://127.0.0.1:<stub-port>, WEATHER_CACHE_SECONDS=5.
// Screens: WEATHER_E2E_OUT (default C:/mico-dev/tmp/weather7/e2e); WEATHER_E2E_SHOTS: the few kept for the owner.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startWeatherStub } from './weather-stub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4580').replace(/\/+$/, '');
const API = `${BASE}/api/v1`;
const STUB_PORT = Number(arg('stub-port', '4581'));
const STUB = `http://127.0.0.1:${STUB_PORT}`;
const OUT = path.resolve(process.env.WEATHER_E2E_OUT || 'C:/mico-dev/tmp/weather7/e2e');
const KEEP = process.env.WEATHER_E2E_SHOTS ? path.resolve(process.env.WEATHER_E2E_SHOTS) : null;
fs.mkdirSync(OUT, { recursive: true });
if (KEEP) fs.mkdirSync(KEEP, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const DESIGNS = ['classic', 'split', 'fullcolour', 'timeline', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock', 'splitlayout'];

let pass = 0;
let fail = 0;
let n = 0;
const check = (name, ok, detail = '') => {
  n++;
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${detail}` : ''}`);
  return ok;
};
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.split('\n')[0]?.slice(0, 300) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 15000, every = 250 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

const stub = await startWeatherStub(STUB_PORT);
const stubLog = async () => (await fetch(`${STUB}/__log`)).json();
const stubSparse = (on) => fetch(`${STUB}/__sparse?on=${on ? 1 : 0}`, { method: 'POST' });

async function login(identifier) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${API} running with ADMIN_TWO_STEP=off?`);
  return (await r.json()).data;
}
const call = async (session, method, p, body, headers = {}) => {
  const r = await fetch(`${API}${p}`, { method, headers: { ...(session ? { authorization: `Bearer ${session.accessToken}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { text };
  }
  return { status: r.status, body: json };
};

const admin = await login('admin');
await call(admin, 'PUT', '/users/me/preferences', { locale: 'en', theme: 'light', weatherShown: true, temperatureUnit: 'C' });
await call(admin, 'PUT', '/system-settings/weather.enabled', { value: true });

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function fresh(viewport = { width: 1366, height: 860 }) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  return { context, page };
}
const shot = async (page, name, keep = false, el = null) => {
  const file = path.join(OUT, `${name}.png`);
  await (el ?? page).screenshot({ path: file }).catch(() => {});
  if (keep && KEEP) fs.copyFileSync(file, path.join(KEEP, `${name}.png`));
};
async function signIn(page, who) {
  await page.goto(`${BASE}/login`);
  await page.locator('#identifier').waitFor({ timeout: 60000 });
  await page.locator('#identifier').fill(who);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForSelector('main#main-content', { timeout: 60000 });
  await page.waitForLoadState('networkidle').catch(() => {});
}
async function toLanguage(page, lang) {
  await page.locator('[data-app-header]').getByRole('button', { name: /^(Language|اللغة): / }).click();
  await page.getByRole('menuitemradio', { name: lang === 'ar' ? 'العربية' : 'English' }).click();
  await until(async () => (await page.evaluate(() => document.documentElement.lang)) === lang);
}
const chip = (page) => page.locator('[data-topbar-weather]');
const details = (page) => page.locator('[data-weather-details]');
const stat = (page, k) => details(page).locator(`[data-weather-stat="${k}"]`).textContent({ timeout: 2000 }).catch(() => null);
async function openDetails(page) {
  await page.goto(`${BASE}/`);
  await chip(page).waitFor({ timeout: 20000 });
  await chip(page).click();
  await details(page).waitFor({ timeout: 5000 });
  // A frame for the panel to settle (it opens with a short scale-in).
  await page.waitForTimeout(300);
}
const SHORT_DAY = (i) => new Date(Date.now() + 14400e3 + i * 86_400_000).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });

let company;
let building;
const tokens = {};
const rooms = {};

await block('setup: the company’s city (Muscat), a building in Salalah, two rooms (English and Arabic screens)', async () => {
  company = (await call(admin, 'GET', '/admin/weather')).body.data.companies[0];
  check('a company to set', !!company?.id);
  check('company city set', (await call(admin, 'PUT', `/admin/weather/companies/${company.id}`, { place: { name: 'Muscat, Oman', latitude: 23.58413, longitude: 58.40778 } })).status === 200);
  building = (await call(admin, 'POST', '/admin/buildings', { companies: 'all', name: 'Contoso Tower', timeZone: 'Asia/Muscat' })).body.data;
  check('building city set', (await call(admin, 'PUT', `/admin/weather/buildings/${building.id}`, { place: { name: 'Salalah, Oman', latitude: 17.01505, longitude: 54.09237 } })).status === 200);
  const room = async (name, doorLanguage) => (await call(admin, 'POST', '/admin/rooms', { buildingId: building.id, name, capacity: 8, doorBookNow: true, doorCheckIn: true, doorEndEarly: true, doorExtend: true, doorIdentify: 'ANYONE', doorLanguage })).body.data;
  const pair = async (roomId, name) => {
    const tab = (await call(admin, 'POST', '/admin/room-tablets', { roomId, name })).body.data;
    return (await call(null, 'POST', '/door/pair', { code: tab.code, appVersion: 'e2e' })).body.data.token;
  };
  rooms.en = await room('Northwind Boardroom', 'en');
  rooms.ar = await room('Fabrikam Huddle', 'ar');
  tokens.en = await pair(rooms.en.id, 'Northwind door');
  tokens.ar = await pair(rooms.ar.id, 'Fabrikam door');
  check('rooms made and paired', !!(tokens.en && tokens.ar));
});

await block('API: the reading carries today’s details and 7 days', async () => {
  const w = (await call(admin, 'GET', '/weather')).body.data.weather;
  check('feels like, humidity, wind', w?.feelsLike === 34.2 && w?.humidity === 58 && w?.wind === 12.4, JSON.stringify(w));
  check('rain chance, UV, sunrise, sunset (the city’s clock)', w?.rainChance === 10 && w?.uv === 8.35 && w?.sunrise === '06:50' && w?.sunset === '17:21');
  check('7 days, the first is today’s high and low', w?.days?.length === 7 && w.days[0].high === 33.2 && w.days[0].low === 24.6);
  check('the city’s offset kept (which date is its today)', w?.utcOffsetSeconds === 14400, String(w?.utcOffsetSeconds));
  check('the first day is the city’s today, with its own sunrise / sunset / UV', w?.days?.[0]?.date === new Date(Date.now() + 14400e3).toISOString().slice(0, 10) && w.days[0].sunrise === '06:50' && w.days[0].uv === 8.35);
  const d = (await call(null, 'GET', '/door/weather', undefined, { 'x-door-token': tokens.en })).body.data.weather;
  check('a door screen gets its building’s 7 days (Salalah)', d?.days?.length === 7 && d.days[0].high === 28.1, JSON.stringify(d?.days?.[0]));
});

const desk = await fresh();
const P = desk.page;
await signIn(P, 'admin');

await block('the popover in English (°C)', async () => {
  await openDetails(P);
  const text = await details(P).textContent();
  check('feels like', text.includes('Feels like 34°'), text);
  check('today’s high and low (as before)', text.includes('High 33° · Low 25°'));
  check('rain chance', (await stat(P, 'rain')) === 'Rain chance10%', await stat(P, 'rain'));
  check('wind in km/h', (await stat(P, 'wind')) === 'Wind12 km/h', await stat(P, 'wind'));
  check('humidity', (await stat(P, 'humidity')) === 'Humidity58%');
  check('sunrise (the city’s clock)', (await stat(P, 'sunrise')) === 'Sunrise6:50', await stat(P, 'sunrise'));
  check('sunset', (await stat(P, 'sunset')) === 'Sunset17:21', await stat(P, 'sunset'));
  check('UV in words', (await stat(P, 'uv')) === 'UV indexVery high (8)', await stat(P, 'uv'));
  const names = await details(P).locator('[data-weather-day-name]').allTextContents();
  check('7 days: Today, then short day names', names.length === 7 && names[0] === 'Today' && names[1] === SHORT_DAY(1), names.join(','));
  check('each day: an SVG icon (no emoji)', (await details(P).locator('[data-weather-day] svg[data-weather-icon]').count()) === 7);
  check('each day: high / low', (await details(P).locator('[data-weather-day]').first().textContent()).includes('33° / 25°'));
  check('each day: its rain chance', (await details(P).locator('[data-weather-day-rain]').count()) === 7);
  check('no emoji anywhere in it', !/\p{Extended_Pictographic}/u.test(text));
  const box = await details(P).boundingBox();
  check('the panel is inside the window', !!box && box.x >= 0 && box.x + box.width <= 1366 + 1 && box.y + box.height <= 860 + 1, JSON.stringify(box));
  await shot(P, 'weather-week-popover-en', true, details(P));
  await shot(P, 'weather-week-popover-en-page');
});

await block('a short window: the panel stays inside it and scrolls inside itself', async () => {
  await P.setViewportSize({ width: 1366, height: 520 });
  await openDetails(P);
  const fit = await P.evaluate(() => {
    const el = document.querySelector('[data-weather-details]');
    const r = el.getBoundingClientRect();
    return { bottom: r.bottom, inner: window.innerHeight, scrolls: el.scrollHeight > el.clientHeight };
  });
  check('inside the window', fit.bottom <= fit.inner + 1, JSON.stringify(fit));
  check('its own scroll for the rest', fit.scrolls, JSON.stringify(fit));
  check('the page itself does not scroll sideways', await P.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1));
  await P.keyboard.press('Escape');
  await P.setViewportSize({ width: 1366, height: 860 });
});

await block('a phone (390 px): the wider panel stays inside the screen', async () => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  const page = await phone.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  try {
    await signIn(page, 'omar');
    await chip(page).waitFor({ timeout: 20000 });
    await chip(page).tap();
    await details(page).waitFor();
    await page.waitForTimeout(300);
    const box = await details(page).boundingBox();
    check('phone: the details fit the screen', !!box && box.x >= 0 && box.x + box.width <= 390 + 1, JSON.stringify(box));
    check('phone: the 7 days are there', (await details(page).locator('[data-weather-day]').count()) === 7);
    check('phone: no sideways scrolling', await page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1));
    await shot(page, 'weather-week-popover-phone');
    // Phone fix (18 Dec 2026): after a tap inside the open panel, a tap on the button closes it — and it stays closed.
    await details(page).locator('[data-weather-stat="wind"]').tap();
    await page.waitForTimeout(400);
    check('phone: a tap inside the panel keeps it open', (await details(page).count()) === 1);
    await details(page).evaluate((el) => el.scrollBy(0, 120));
    await page.waitForTimeout(300);
    check('phone: scrolling inside the panel keeps it open', (await details(page).count()) === 1);
    await chip(page).tap();
    await page.waitForTimeout(600);
    check('phone: then a tap on the button closes it (and it stays closed)', (await details(page).count()) === 0 && (await chip(page).getAttribute('aria-expanded')) === 'false');
    await chip(page).tap();
    await page.waitForTimeout(600);
    check('phone: the next tap opens it again', (await details(page).count()) === 1);
    await chip(page).tap();
    await page.waitForTimeout(600);
    check('phone: and closes it again', (await details(page).count()) === 0);
  } finally {
    await phone.close();
  }
});

await block('the popover in Arabic (right to left)', async () => {
  await P.goto(`${BASE}/`);
  await chip(P).waitFor({ timeout: 20000 });
  try {
    await toLanguage(P, 'ar');
    await until(async () => (await P.evaluate(() => document.documentElement.dir)) === 'rtl');
    await P.mouse.move(10, 500);
    await chip(P).click();
    await details(P).waitFor();
    await P.waitForTimeout(300);
    const t = await details(P).textContent();
    check('Arabic: feels like', t.includes('الإحساس الفعلي'), t);
    check('Arabic: wind', (await stat(P, 'wind'))?.includes('الرياح') && (await stat(P, 'wind'))?.includes('كم/س'), await stat(P, 'wind'));
    check('Arabic: humidity, sunrise, sunset, UV', ['الرطوبة', 'الشروق', 'الغروب', 'الأشعة فوق البنفسجية'].every((w) => t.includes(w)), t);
    const names = await details(P).locator('[data-weather-day-name]').allTextContents();
    check('Arabic: Today and Arabic day names', names[0] === 'اليوم' && names.slice(1).every((x) => !/[A-Za-z]/.test(x)), names.join(','));
    check('Arabic: no English labels left', !/Feels like|Sunrise|Sunset|Humidity|Wind|Today|UV index/.test(t), t);
    const box = await details(P).boundingBox();
    check('Arabic: inside the window', !!box && box.x >= 0 && box.x + box.width <= 1366 + 1);
    await shot(P, 'weather-week-popover-ar', true, details(P));
    await P.keyboard.press('Escape');
  } finally {
    await toLanguage(P, 'en');
  }
});

await block('°F: temperatures in °F, wind in mph', async () => {
  await call(admin, 'PUT', '/users/me/preferences', { temperatureUnit: 'F' });
  await P.reload();
  await openDetails(P);
  const text = await details(P).textContent();
  check('feels like in °F', text.includes('Feels like 94°'), text);
  check('high and low in °F', text.includes('High 92° · Low 76°'));
  check('wind in mph', (await stat(P, 'wind')) === 'Wind8 mph', await stat(P, 'wind'));
  check('the days in °F', (await details(P).locator('[data-weather-day]').first().textContent()).includes('92° / 76°'));
  await shot(P, 'weather-week-popover-fahrenheit', true, details(P));
  await P.keyboard.press('Escape');
  await call(admin, 'PUT', '/users/me/preferences', { temperatureUnit: 'C' });
});

await block('a reading without the new fields: the old view, no gaps, no errors', async () => {
  await stubSparse(true);
  await sleep(6500); // past the server's 5-second cache (WEATHER_CACHE_SECONDS=5)
  const w = (await call(admin, 'GET', '/weather')).body.data.weather;
  check('the server: the new fields are null, no days', w && w.feelsLike === null && w.uv === null && w.sunrise === null && Array.isArray(w.days) && w.days.length === 1, JSON.stringify(w));
  await P.reload();
  await openDetails(P);
  const text = await details(P).textContent();
  check('still the city, the words, high and low', text.includes('Muscat, Oman') && text.includes('Partly cloudy') && text.includes('High 33° · Low 25°'), text);
  check('no feels like', !text.includes('Feels like'));
  check('no details row', (await details(P).locator('[data-weather-stat]').count()) === 0);
  // The answer had today only: the high and low above say it, no list.
  check('no list of days (the answer had today only)', (await details(P).locator('[data-weather-day]').count()) === 0);
  await shot(P, 'weather-week-popover-sparse', false, details(P));
  await P.keyboard.press('Escape');
  const d = (await call(null, 'GET', '/door/weather', undefined, { 'x-door-token': tokens.en })).body.data.weather;
  check('a door: the same, no error', !!d && d.days.length <= 1);
  await stubSparse(false);
  await sleep(6500);
});

/** The room's own door design (the API wants the room's building and name with it). */
async function setDesign(room, design) {
  const r = await call(admin, 'PATCH', `/admin/rooms/${room.id}`, { buildingId: building.id, name: room.name, doorTemplate: design });
  if (r.status !== 200 || r.body?.data?.doorTemplate !== design) throw new Error(`could not set the ${design} design: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
}
const doorPage = async (token, viewport) => {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((t) => {
    if (!localStorage.getItem('mico360-door-token')) localStorage.setItem('mico360-door-token', t);
  }, token);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`door ${page.url()}: ${e.message}`));
  await page.goto(`${BASE}/door`);
  await page.waitForSelector('[data-door-template]', { timeout: 30000 });
  return { context, page };
};
// Simple (owner, 18 Dec 2026, "Today only, bigger"): a door shows all 7 days or none — never 3 to 6; with none, today
// only, bigger: the icon, temperature and words, and "H 28° · L 22°" on its own line.
const shownDays = (page) => page.locator('[data-door-weather-days][role="img"] [data-door-day]').count();
async function settled(page) {
  await page.locator('[data-door-weather]').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  return { days: await shownDays(page), today: await page.locator('[data-door-weather-today]').count(), range: (await page.locator('[data-door-weather-range]').first().textContent().catch(() => null))?.replace(/[\u2066-\u2069]/g, '').trim() ?? null, any: await page.locator('[data-door-day]').count() };
}
const simpleShown = {};
const fits = (page) =>
  page.evaluate(() => {
    const se = document.scrollingElement;
    const cells = [...document.querySelectorAll('[data-door-day]')].map((c) => c.getBoundingClientRect());
    const strip = document.querySelector('[data-door-weather-days]')?.getBoundingClientRect();
    return {
      noScroll: se.scrollHeight <= window.innerHeight + 1 && se.scrollWidth <= window.innerWidth + 1,
      cellsInside: cells.every((r) => r.left >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1 && (!strip || (r.left >= strip.left - 1.5 && r.right <= strip.right + 1.5))),
      oneRow: new Set(cells.map((r) => Math.round(r.top))).size <= 1,
    };
  });

await block('door screens: every design shows all 7 days or today only, and still fits (1280 × 800)', async () => {
  for (const design of DESIGNS) {
    await setDesign(rooms.en, design);
    const d = await doorPage(tokens.en, { width: 1280, height: 800 });
    try {
      check(`${design}: the screen draws that design`, (await d.page.locator(`[data-door-template="${design}"]`).count()) === 1, await d.page.locator('[data-door-template]').first().getAttribute('data-door-template'));
      const st = await settled(d.page);
      simpleShown[design] = st.days;
      check(`${design}: all 7 days or none (never a part of the week)`, (st.days === 7 || st.days === 0) && st.any === st.days, JSON.stringify(st));
      if (st.days === 7) {
        const strip = d.page.locator('[data-door-weather-days][role="img"]');
        const names = await d.page.locator('[data-door-day-name]').allTextContents();
        check(`${design}: Today first, then day names`, names[0] === 'Today' && names[1] === SHORT_DAY(1), names.join(','));
        const text = await strip.textContent();
        check(`${design}: high / low only (no rain chance, no wind)`, !text.includes('%') && !text.includes('km/h') && /28°/.test(text), text);
        check(`${design}: an SVG icon per day`, (await d.page.locator('[data-door-day] svg[data-weather-icon]').count()) === 7);
        check(`${design}: no "today only" block beside the week`, st.today === 0);
      } else {
        check(`${design}: today only, bigger — "H … · L …" on its own line`, st.today === 1 && /^H \d+° · L \d+°$/.test(st.range ?? ''), JSON.stringify(st));
        check(`${design}: today's icon`, (await d.page.locator('[data-door-weather-today] svg[data-weather-icon]').count()) === 1);
      }
      const f = await fits(d.page);
      check(`${design}: the screen fits (no scrolling), every day whole, one row`, f.noScroll && f.cellsInside && f.oneRow, JSON.stringify(f));
      await shot(d.page, `simple-door-${design}-1280x800`, true);
    } finally {
      await d.context.close();
    }
  }
});

await block('door screens: portrait tablet, a short landscape tablet, an Arabic door', async () => {
  await setDesign(rooms.en, 'split');
  const portrait = await doorPage(tokens.en, { width: 800, height: 1280 });
  const ps = await settled(portrait.page);
  check('portrait (800 × 1280): all 7 days or today only', (ps.days === 7 && ps.today === 0) || (ps.days === 0 && ps.any === 0 && ps.today === 1), JSON.stringify(ps));
  const pf = await fits(portrait.page);
  check('portrait: fits', pf.noScroll && pf.cellsInside && pf.oneRow, JSON.stringify(pf));
  await shot(portrait.page, 'simple-door-split-portrait-800x1280', true);
  await portrait.context.close();

  await setDesign(rooms.en, 'classic');
  const short = await doorPage(tokens.en, { width: 1024, height: 600 });
  const ss = await settled(short.page);
  // Classic on a low landscape screen (under 720 px tall): no height for another row — today on the one compact line.
  const line = await short.page.locator('[data-door-weather]').first().textContent();
  check('Classic, 1024 × 600: today on one compact line, no days (no height to spare)', ss.any === 0 && ss.today === 0 && /\d+° \/ \d+°/.test(line ?? ''), JSON.stringify({ ...ss, line }));
  const sf = await fits(short.page);
  check('a short landscape tablet (1024 × 600): fits', sf.noScroll, JSON.stringify(sf));
  await shot(short.page, 'simple-door-classic-1024x600', true);
  await short.context.close();

  await setDesign(rooms.ar, 'infoboard');
  const ar = await doorPage(tokens.ar, { width: 1280, height: 800 });
  const as = await settled(ar.page);
  if (as.days === 7) {
    const names = await ar.page.locator('[data-door-day-name]').allTextContents();
    check('Arabic door: اليوم, then Arabic day names', names[0] === 'اليوم' && names.slice(1).every((x) => !/[A-Za-z]/.test(x)), names.join(','));
  } else check('Arabic door: today only, "العظمى … · الصغرى …"', as.any === 0 && as.today === 1 && /^العظمى \d+° · الصغرى \d+°$/.test(as.range ?? ''), JSON.stringify(as));
  // Each temperature reads left to right inside the Arabic ("28°", never "°28"): the ° sits right of its digits.
  const order = await ar.page.evaluate(() => {
    const el = document.querySelector('[data-door-weather-range]') ?? document.querySelector('[data-door-weather-range-short]');
    if (!el) return null;
    const pos = [];
    const walk = (n) => {
      if (n.nodeType === 3) for (let i = 0; i < n.data.length; i++) {
        if (!/[0-9°]/.test(n.data[i])) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        pos.push([n.data[i], r.getBoundingClientRect().left]);
      }
      else n.childNodes.forEach(walk);
    };
    walk(el);
    // Each "°" right of the digit just before it.
    return pos.every(([c, x], i) => c !== '°' || (i > 0 && x > pos[i - 1][1]));
  });
  check('Arabic door: temperatures read "28°", not "°28"', order === true, String(order));
  check('Arabic door: right to left', (await ar.page.evaluate(() => document.documentElement.dir)) === 'rtl');
  const af = await fits(ar.page);
  check('Arabic door: fits', af.noScroll && af.cellsInside && af.oneRow, JSON.stringify(af));
  await shot(ar.page, 'simple-door-infoboard-ar-1280x800', true);
  console.log('7-day strip shown at 1280 × 800:', JSON.stringify(simpleShown));
  await ar.context.close();
});

await block('a door design with its weather switched off: no line, no days', async () => {
  await setDesign(rooms.en, 'ribbon');
  check('switched off for Ribbon', (await call(admin, 'PUT', '/admin/door-templates/weather', { template: 'ribbon', on: false })).status === 200);
  const d = await doorPage(tokens.en, { width: 1280, height: 800 });
  await d.page.waitForTimeout(2500);
  check('no weather line and no days', (await d.page.locator('[data-door-weather], [data-door-weather-days]').count()) === 0);
  await d.context.close();
  await call(admin, 'PUT', '/admin/door-templates/weather', { template: 'ribbon', on: true });
});

await block('privacy: still coordinates only, one call per place for the whole week', async () => {
  const forecasts = (await stubLog()).filter((l) => l.path === '/v1/forecast');
  check('forecasts asked', forecasts.length >= 1);
  check('only coordinates and the fields wanted', forecasts.every((l) => Object.keys(l.query).sort().join(',') === 'current,daily,forecast_days,latitude,longitude,timezone'), JSON.stringify(forecasts[0]?.query));
  check('7 days in the same call', forecasts.every((l) => l.query.forecast_days === '7'));
  check('no cookies or sign-in sent', forecasts.every((l) => !l.headers.cookie && !l.headers.authorization));
  check('no names sent', !JSON.stringify(forecasts).includes('Contoso') && !JSON.stringify(forecasts).includes('Northwind'));
});

await block('no errors on any page', async () => {
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
});

await desk.context.close();
await browser.close();
await stub.close();
console.log(`\n${pass} passed, ${fail} failed (screens in ${OUT})`);
process.exit(fail ? 1 : 0);
