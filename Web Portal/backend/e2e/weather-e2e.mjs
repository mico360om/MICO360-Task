/* global process, console, fetch, setTimeout, document */
// Weather (owner, 16 Dec 2026) end to end, in a real Chrome against a local server and a stand-in Open-Meteo (never the
// real one — weather-stub.mjs, started here):
// - an administrator sets a company's and a building's city with the city search (System Settings → Weather);
// - the top bar: icon + temperature, hover/tap → city, the weather in words, today's high and low; light, dark,
//   Arabic (right to left) and a phone; hidden on the narrowest phones;
// - each person: hide it, or °F (Settings → Look & language → Weather);
// - the administrator's site switch off → gone from the top bar and the door screens; each door design's own switch;
// - door screens in English and Arabic (the room's Screen language), the building's city else the company's;
// - Open-Meteo down: the last reading, marked "Last updated", or nothing (a city never read) — the page carries on;
// - privacy: the stand-in only ever receives coordinates (no names, no cookies, no sign-in).
//
//   node "Web Portal/backend/e2e/weather-e2e.mjs" --base http://localhost:4490 [--stub-port 4491] [--headed]
//
// - The server: a FRESH database seeded with prisma/seed.ts, ADMIN_TWO_STEP=off, WEB_ROOT = the built site,
//   WEATHER_FORECAST_URL and WEATHER_GEOCODING_URL = http://127.0.0.1:<stub-port>, WEATHER_CACHE_SECONDS=5.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one.
// - Screens: WEATHER_E2E_OUT, default C:/mico-dev/tmp/weather. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startWeatherStub } from './weather-stub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4490').replace(/\/+$/, '');
const API = `${BASE}/api/v1`;
const STUB_PORT = Number(arg('stub-port', '4491'));
const STUB = `http://127.0.0.1:${STUB_PORT}`;
const OUT = path.resolve(process.env.WEATHER_E2E_OUT || 'C:/mico-dev/tmp/weather');
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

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

// ─────────────────────────────────────────── the stand-in and the API ───────────────────────────────────────────
const stub = await startWeatherStub(STUB_PORT);
const stubLog = async () => (await fetch(`${STUB}/__log`)).json();
const stubFail = (on) => fetch(`${STUB}/__fail?on=${on ? 1 : 0}`, { method: 'POST' });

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
const door = (token, p) => call(null, 'GET', p, undefined, { 'x-door-token': token });

const admin = await login('admin');
const omar = await login('omar');
await call(admin, 'PUT', '/users/me/preferences', { locale: 'en', theme: 'light', weatherShown: true, temperatureUnit: 'C' });
await call(admin, 'PUT', '/system-settings/weather.enabled', { value: true });

// ─────────────────────────────────────────── the browser ───────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
const DEVICES = {
  desktop: { viewport: { width: 1366, height: 860 } },
  iphone13: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  tiny: { viewport: { width: 340, height: 700 }, isMobile: true, hasTouch: true },
};
async function fresh(device = 'desktop') {
  const context = await browser.newContext({ ...DEVICES[device], reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  return { context, page };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
async function signIn(page, who) {
  await page.goto(`${BASE}/login`);
  await page.locator('#identifier').waitFor({ timeout: 60000 });
  await page.locator('#identifier').fill(who);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForSelector('main#main-content', { timeout: 60000 });
  await page.waitForLoadState('networkidle').catch(() => {});
}
/** The top bar's Language button → English / العربية (saved on the account). */
async function toLanguage(page, lang) {
  const button = page.locator('[data-app-header]').getByRole('button', { name: /^(Language|اللغة): / });
  await button.click();
  await page.getByRole('menuitemradio', { name: lang === 'ar' ? 'العربية' : 'English' }).click();
  await until(async () => (await page.evaluate(() => document.documentElement.lang)) === lang);
}
const chip = (page) => page.locator('[data-topbar-weather]');
const chipText = (page) => chip(page).textContent({ timeout: 2000 }).catch(() => null);
const details = (page) => page.locator('[data-weather-details]');

let company;
let contoso;
let annex;
const tokens = {};

await block('API: who may do what', async () => {
  check('GET /weather without signing in → 401', (await call(null, 'GET', '/weather')).status === 401);
  const none = await call(omar, 'GET', '/weather');
  check('no city yet → on, no weather', none.status === 200 && none.body.data.enabled === true && none.body.data.weather === null, JSON.stringify(none.body));
  check('an employee may not open the weather settings → 403', (await call(omar, 'GET', '/admin/weather')).status === 403);
  check('an employee may not search cities → 403', (await call(omar, 'GET', '/admin/weather/places?q=Mus')).status === 403);
  check('an employee may not set a city → 403', (await call(omar, 'PUT', '/admin/weather/companies/x', { place: null })).status === 403);
  check('an employee may not switch a design → 403', (await call(omar, 'PUT', '/admin/door-templates/weather', { template: 'classic', on: false })).status === 403);
  const found = await call(admin, 'GET', '/admin/weather/places?q=Mus&lang=en');
  check('the city search (through the server)', found.status === 200 && found.body.data[0]?.name === 'Muscat' && found.body.data[0]?.country === 'Oman', JSON.stringify(found.body));
  check('a bad place is refused → 400', (await call(admin, 'PUT', '/admin/weather/companies/x', { place: { name: 'X', latitude: 200, longitude: 0 } })).status === 400);
  check('a door screen’s weather needs its token → 401', (await call(null, 'GET', '/door/weather')).status === 401);
  check('a person’s sign-in is not a door screen → 401', (await call(admin, 'GET', '/door/weather')).status === 401);
  const ov = (await call(admin, 'GET', '/admin/weather')).body.data;
  company = ov.companies[0];
  check('the overview lists the company', !!company?.id, JSON.stringify(ov));
});

await block('setup: two buildings, three rooms (English and Arabic screens), paired', async () => {
  contoso = (await call(admin, 'POST', '/admin/buildings', { companies: 'all', name: 'Contoso Tower', timeZone: 'Asia/Muscat' })).body.data;
  annex = (await call(admin, 'POST', '/admin/buildings', { companies: 'all', name: 'Acme Annex', timeZone: 'Asia/Muscat' })).body.data;
  const room = async (buildingId, name, doorLanguage) => (await call(admin, 'POST', '/admin/rooms', { buildingId, name, capacity: 8, doorBookNow: true, doorCheckIn: true, doorEndEarly: true, doorExtend: true, doorIdentify: 'ANYONE', doorLanguage })).body.data;
  const pair = async (roomId, name) => {
    const tab = (await call(admin, 'POST', '/admin/room-tablets', { roomId, name })).body.data;
    return (await call(null, 'POST', '/door/pair', { code: tab.code, appVersion: 'e2e' })).body.data.token;
  };
  const rooms = { boardroom: await room(contoso.id, 'Northwind Boardroom', 'en'), huddle: await room(contoso.id, 'Fabrikam Huddle', 'ar'), annex: await room(annex.id, 'Acme Room', 'en') };
  for (const [k, r] of Object.entries(rooms)) tokens[k] = await pair(r.id, `${r.name} door`);
  check('buildings, rooms and screens made', !!(contoso?.id && annex?.id && tokens.boardroom && tokens.huddle && tokens.annex));
  const w = await door(tokens.boardroom, '/door/weather');
  check('a door screen with no city anywhere → no weather', w.status === 200 && w.body.data.weather === null, JSON.stringify(w.body));
});

const desk = await fresh('desktop');
const P = desk.page;
await signIn(P, 'admin');

await block('the administrator sets the cities (System Settings → Weather)', async () => {
  await P.goto(`${BASE}/admin/settings`);
  await P.getByRole('link', { name: /Open Weather/ }).first().click();
  await P.waitForSelector('[data-page="weather-settings"]');
  check('System Settings → Weather opens', P.url().endsWith('/admin/settings/weather'));
  await shot(P, '01-admin-weather-page-empty');
  const row = P.locator(`[data-weather-row="company:${company.id}"]`);
  await row.getByRole('button', { name: `Set the city of ${company.name}` }).click();
  await row.getByRole('searchbox').fill('Mus');
  const option = row.locator('[data-place-option]').filter({ hasText: 'Muscat' }).first();
  await option.waitFor({ timeout: 10000 });
  check('the search lists Muscat, Muscat Governorate, Oman', (await option.textContent())?.includes('Muscat Governorate, Oman'));
  await shot(P, '02-admin-city-search');
  await option.click();
  const set = await until(async () => (await row.locator('[data-weather-place]').textContent())?.includes('Muscat, Oman'));
  check('the company’s city is Muscat, Oman', !!set);
  const b = P.locator(`[data-weather-row="building:${contoso.id}"]`);
  await b.getByRole('button', { name: 'Set the city of Contoso Tower' }).click();
  await b.getByRole('searchbox').fill('Sal');
  await b.locator('[data-place-option]').filter({ hasText: 'Salalah' }).first().click();
  check('Contoso Tower’s city is Salalah, Oman', !!(await until(async () => (await b.locator('[data-weather-place]').textContent())?.includes('Salalah, Oman'))));
  check('Acme Annex uses the company’s city', (await P.locator(`[data-weather-row="building:${annex.id}"] [data-weather-place]`).textContent())?.includes(`Uses ${company.name}’s city: Muscat, Oman`));
  await shot(P, '03-admin-cities-set');
  const ov = (await call(admin, 'GET', '/admin/weather')).body.data;
  check('saved: rounded-free coordinates as found', ov.companies.find((c) => c.id === company.id)?.place?.latitude === 23.58413 && ov.buildings.find((x) => x.id === contoso.id)?.place?.name === 'Salalah, Oman');
  const audit = await call(admin, 'GET', '/audit-logs?module=settings&limit=50');
  check('the change is in the audit log', audit.status === 200 && JSON.stringify(audit.body).includes('weather.place'), `status ${audit.status}`);
});

await block('the top bar: icon and temperature; hover → city, words, high and low', async () => {
  await P.goto(`${BASE}/`);
  await chip(P).waitFor({ timeout: 20000 });
  check('the top bar shows 31°', (await chipText(P))?.trim() === '31°', await chipText(P));
  check('an SVG icon (partly cloudy), not an emoji', (await chip(P).locator('svg[data-weather-icon="partly"]').count()) === 1);
  check('its name says it all', (await chip(P).getAttribute('aria-label')) === 'Weather in Muscat, Oman: 31°, Partly cloudy');
  check('beside Language and Look', await P.evaluate(() => {
    const w = document.querySelector('[data-topbar-weather]');
    const lang = [...document.querySelectorAll('[data-app-header] button')].find((b) => /^Language: /.test(b.getAttribute('aria-label') ?? ''));
    return !!(w && lang && w.compareDocumentPosition(lang) & 4);
  }));
  await chip(P).hover();
  await details(P).waitFor({ timeout: 5000 });
  const text = await details(P).textContent();
  check('details: the city', text.includes('Muscat, Oman'));
  check('details: the weather in words', text.includes('Partly cloudy'));
  check('details: today’s high and low', text.includes('High 33° · Low 25°'), text);
  await shot(P, '04-topbar-light-details');
  await P.mouse.move(10, 500);
  check('it closes when the pointer leaves', !!(await until(async () => (await details(P).count()) === 0, { timeout: 3000 })));
  await chip(P).click();
  check('a tap opens it too', (await details(P).count()) === 1);
  await P.keyboard.press('Escape');
});

await block('privacy: Open-Meteo only ever gets coordinates', async () => {
  const log = await stubLog();
  const forecasts = log.filter((l) => l.path === '/v1/forecast');
  const searches = log.filter((l) => l.path === '/v1/search');
  check('forecasts asked', forecasts.length >= 1);
  check('forecast: only coordinates and the fields wanted', forecasts.every((l) => Object.keys(l.query).sort().join(',') === 'current,daily,forecast_days,latitude,longitude,timezone'), JSON.stringify(forecasts[0]?.query));
  check('forecast coordinates are rounded (2 places)', forecasts.every((l) => /^-?\d+(\.\d{1,2})?$/.test(l.query.latitude) && /^-?\d+(\.\d{1,2})?$/.test(l.query.longitude)));
  check('search: the typed words only', searches.every((l) => Object.keys(l.query).sort().join(',') === 'count,format,language,name'), JSON.stringify(searches[0]?.query));
  check('no cookies or sign-in sent', log.every((l) => !l.headers.cookie && !l.headers.authorization));
  const names = JSON.stringify(log);
  check('no company, building or person names sent', ![company.name, 'Contoso Tower', 'Acme', 'admin'].some((x) => names.includes(x)));
  const pageAsked = [];
  P.on('request', (r) => pageAsked.push(r.url()));
  await P.reload();
  await chip(P).waitFor();
  check('the browser never calls Open-Meteo', !pageAsked.some((u) => u.includes('open-meteo') || u.includes(`:${STUB_PORT}`)));
  // One reading per place for everyone (the cache): 25 people asking → no more forecasts.
  const before = (await stubLog()).filter((l) => l.path === '/v1/forecast').length;
  await Promise.all(Array.from({ length: 25 }, () => call(omar, 'GET', '/weather')));
  const after = (await stubLog()).filter((l) => l.path === '/v1/forecast').length;
  check('shared per place (cached): no extra forecasts for 25 readers', after - before <= 1, `${before} → ${after}`);
});

await block('dark mode, Arabic (right to left), a phone', async () => {
  await call(admin, 'PUT', '/users/me/preferences', { theme: 'dark' });
  await P.reload();
  await chip(P).waitFor();
  await chip(P).hover();
  await details(P).waitFor();
  await shot(P, '05-topbar-dark-details');
  check('dark: shown', (await chipText(P))?.trim() === '31°');
  await call(admin, 'PUT', '/users/me/preferences', { theme: 'light' });
  await P.reload();
  await chip(P).waitFor();
  try {
    await toLanguage(P, 'ar');
    check('Arabic: the page is right to left', !!(await until(async () => (await P.evaluate(() => document.documentElement.dir)) === 'rtl')));
    check('Arabic: its name', !!(await until(async () => (await chip(P).getAttribute('aria-label'))?.startsWith('الطقس في Muscat, Oman'))), await chip(P).getAttribute('aria-label'));
    await P.mouse.move(10, 500);
    await chip(P).click();
    await details(P).waitFor();
    const t = await details(P).textContent();
    check('Arabic: the weather in words', t.includes('غائم جزئيًا'), t);
    check('Arabic: high and low', t.includes('العظمى') && t.includes('الصغرى'), t);
    const box = await details(P).boundingBox();
    check('Arabic: the details open inside the window', !!box && box.x >= 0 && box.x + box.width <= 1366 + 1);
    await shot(P, '06-topbar-arabic-details');
    await P.keyboard.press('Escape');
  } finally {
    await toLanguage(P, 'en');
  }
  check('back in English', !!(await until(async () => (await P.evaluate(() => document.documentElement.dir)) !== 'rtl')));

  const phone = await fresh('iphone13');
  await signIn(phone.page, 'omar');
  await chip(phone.page).waitFor({ timeout: 20000 });
  check('phone: shown on the top bar', (await chipText(phone.page))?.trim() === '31°');
  await chip(phone.page).tap();
  await details(phone.page).waitFor();
  const box = await details(phone.page).boundingBox();
  check('phone: the details fit the screen', !!box && box.x >= 0 && box.x + box.width <= 390 + 1);
  check('phone: no sideways scrolling', await phone.page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1));
  await shot(phone.page, '07-phone-details');
  await phone.context.close();
  const tiny = await fresh('tiny');
  await signIn(tiny.page, 'omar');
  await tiny.page.waitForTimeout(1500);
  check('narrowest phones (340 px): hidden', !(await chip(tiny.page).isVisible().catch(() => false)));
  await tiny.context.close();
});

await block('each person: °F, or hide it (Settings → Look & language → Weather)', async () => {
  await P.goto(`${BASE}/settings#weather`);
  const card = P.locator('[data-weather-settings]');
  await card.waitFor({ timeout: 15000 });
  await card.getByRole('radio', { name: '°F' }).or(card.getByRole('button', { name: '°F' })).first().click();
  check('°F saved on the account', !!(await until(async () => (await call(admin, 'GET', '/users/me/preferences')).body.data.temperatureUnit === 'F')));
  await shot(P, '08-my-settings-weather-F');
  await P.goto(`${BASE}/`);
  await chip(P).waitFor();
  check('the top bar says 89° (°F)', (await chipText(P))?.trim() === '89°', await chipText(P));
  await chip(P).hover();
  await details(P).waitFor();
  check('details in °F', (await details(P).textContent()).includes('High 92° · Low 76°'));
  check('another person still sees °C', (await call(omar, 'GET', '/users/me/preferences')).body.data.temperatureUnit === 'C');
  await P.goto(`${BASE}/settings#weather`);
  await card.waitFor();
  await card.getByRole('switch', { name: 'Show the weather on the top bar' }).click();
  check('hidden: saved', !!(await until(async () => (await call(admin, 'GET', '/users/me/preferences')).body.data.weatherShown === false)));
  await P.goto(`${BASE}/`);
  await P.waitForSelector('main#main-content');
  await P.waitForTimeout(1500);
  check('hidden: not on my top bar', (await chip(P).count()) === 0);
  const other = await fresh('desktop');
  await signIn(other.page, 'omar');
  check('…but still on another person’s', !!(await chip(other.page).waitFor({ timeout: 15000 }).then(() => true).catch(() => false)));
  await other.context.close();
  await call(admin, 'PUT', '/users/me/preferences', { weatherShown: true, temperatureUnit: 'C' });
});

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
const doorWeather = (page) => page.locator('[data-door-weather]');
const doors = {};

await block('door screens: English and Arabic; the building’s city, else the company’s', async () => {
  doors.boardroom = await doorPage(tokens.boardroom, { width: 1280, height: 800 });
  const w = doorWeather(doors.boardroom.page);
  await w.waitFor({ timeout: 20000 });
  const t = await w.textContent();
  check('English door: Salalah’s weather (its building’s city)', t.includes('26°') && t.includes('Light rain') && (t.includes('28° / 22°') || t.replace(/[\u2066-\u2069]/g, '').includes('H 28° · L 22°')), t);
  check('English door: an SVG icon', (await w.locator('svg[data-weather-icon="rain"]').count()) === 1);
  check('English door: °C', (await w.getAttribute('aria-label'))?.includes('Weather in Salalah, Oman: 26°'));
  await shot(doors.boardroom.page, '09-door-en-landscape');
  doors.huddle = await doorPage(tokens.huddle, { width: 1280, height: 800 });
  const a = doorWeather(doors.huddle.page);
  await a.waitFor({ timeout: 20000 });
  check('Arabic door (its Screen language): the words in Arabic', (await a.textContent()).includes('مطر خفيف'), await a.textContent());
  check('Arabic door: right to left', (await doors.huddle.page.evaluate(() => document.documentElement.dir)) === 'rtl');
  await shot(doors.huddle.page, '10-door-ar-landscape');
  doors.annex = await doorPage(tokens.annex, { width: 800, height: 1280 });
  const m = doorWeather(doors.annex.page);
  await m.waitFor({ timeout: 20000 });
  check('a building without a city: the company’s (Muscat)', (await m.textContent()).includes('31°') && (await m.textContent()).includes('Partly cloudy'));
  await shot(doors.annex.page, '11-door-en-portrait');
  for (const [k, d] of Object.entries(doors)) {
    const fits = await d.page.evaluate(() => {
      const se = document.scrollingElement;
      return se.scrollHeight <= window.innerHeight + 1 && se.scrollWidth <= window.innerWidth + 1;
    });
    check(`${k}: the screen still fits (no scrolling)`, fits);
  }
  const phoneDoor = await doorPage(tokens.huddle, { width: 360, height: 640 });
  await doorWeather(phoneDoor.page).waitFor({ timeout: 20000 });
  check('a phone-sized door: still fits', await phoneDoor.page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1 && document.scrollingElement.scrollHeight <= window.innerHeight + 1));
  await shot(phoneDoor.page, '12-door-ar-phone');
  await phoneDoor.context.close();
});

await block('each door design’s own switch (Door screens)', async () => {
  const effective = (await call(admin, 'GET', '/admin/door-templates')).body.data.default;
  await P.goto(`${BASE}/admin/settings/door-screens`);
  const card = P.locator(`[data-template-card="${effective}"]`);
  await card.waitFor({ timeout: 20000 });
  const sw = card.locator('[data-template-weather] [role="switch"]');
  check('on by default', (await sw.getAttribute('aria-checked')) === 'true');
  await card.scrollIntoViewIfNeeded();
  check('its preview shows the weather', !!(await until(async () => (await card.locator('[data-door-weather]').count()) === 1)));
  await sw.click();
  check('turned off: saved', !!(await until(async () => ((await call(admin, 'GET', '/admin/door-templates')).body.data.weatherOff ?? []).includes(effective))));
  await card.scrollIntoViewIfNeeded();
  await shot(P, '13-door-screens-design-switch-off');
  check('the door API says off', (await door(tokens.boardroom, '/door/weather')).body.data.enabled === false);
  check('the open door screen drops it by itself', !!(await until(async () => (await doorWeather(doors.boardroom.page).count()) === 0, { timeout: 40000 })));
  check('the top bar keeps it (a design’s switch is for door screens)', (await call(admin, 'GET', '/weather')).body.data.weather !== null);
  await card.locator('[data-template-weather] [role="switch"]').click();
  check('on again: saved', !!(await until(async () => !((await call(admin, 'GET', '/admin/door-templates')).body.data.weatherOff ?? []).includes(effective))));
  check('the door screen shows it again', !!(await until(async () => (await doorWeather(doors.boardroom.page).count()) === 1, { timeout: 40000 })));
});

await block('the administrator’s site switch', async () => {
  await P.goto(`${BASE}/admin/settings/weather`);
  const sw = P.getByRole('switch', { name: 'Show the weather' });
  await sw.waitFor();
  await sw.click();
  check('off: saved', !!(await until(async () => (await call(admin, 'GET', '/admin/weather')).body.data.enabled === false)));
  await shot(P, '14-admin-switch-off');
  check('GET /weather: off', (await call(omar, 'GET', '/weather')).body.data.enabled === false);
  check('GET /door/weather: off', (await door(tokens.annex, '/door/weather')).body.data.enabled === false);
  check('gone from the top bar at once (no reload)', !!(await until(async () => (await chip(P).count()) === 0)));
  check('gone from the open door screens', !!(await until(async () => (await doorWeather(doors.huddle.page).count()) === 0, { timeout: 40000 })));
  await P.reload();
  await P.waitForSelector('[data-page="weather-settings"]');
  await P.waitForTimeout(1000);
  check('after a reload: still gone', (await chip(P).count()) === 0);
  await P.getByRole('switch', { name: 'Show the weather' }).click();
  check('on again: back on the top bar', !!(await until(async () => (await chip(P).count()) === 1)));
  check('on again: back on the door screens', !!(await until(async () => (await doorWeather(doors.huddle.page).count()) === 1, { timeout: 40000 })));
});

await block('Open-Meteo down: the last reading (marked), or nothing — never a broken page', async () => {
  await stubFail(true);
  await sleep(6500); // past the server's 5-second cache (WEATHER_CACHE_SECONDS=5)
  const r = await call(omar, 'GET', '/weather');
  check('the server keeps the last reading, marked stale', r.body.data.weather?.temperature === 31.4 && r.body.data.weather?.stale === true, JSON.stringify(r.body));
  await P.goto(`${BASE}/`);
  await chip(P).waitFor({ timeout: 20000 });
  await chip(P).hover();
  await details(P).waitFor();
  check('the details say when it was last updated', (await details(P).textContent()).includes('Last updated'));
  await shot(P, '15-failure-stale');
  // A city never read while Open-Meteo is down: no weather at all, quietly.
  await call(admin, 'PUT', `/admin/weather/companies/${company.id}`, { place: { name: 'Sohar, Oman', latitude: 24.34745, longitude: 56.70937 } });
  const none = await call(omar, 'GET', '/weather');
  check('a city never read: no weather (not an error)', none.status === 200 && none.body.data.weather === null, JSON.stringify(none.body));
  await P.reload();
  await P.waitForSelector('main#main-content');
  await P.waitForTimeout(1500);
  check('the top bar quietly has no weather', (await chip(P).count()) === 0);
  check('the page carries on (its content is there)', (await P.locator('main#main-content').count()) === 1);
  await shot(P, '16-failure-hidden');
  const d = await door(tokens.annex, '/door/weather');
  check('a door screen: the same — no weather, no error', d.status === 200 && d.body.data.weather === null);
  const s = await call(admin, 'GET', '/admin/weather/places?q=Mus&lang=en');
  check('the city search still answers (a different service)', s.status === 200);
  await stubFail(false);
  await call(admin, 'PUT', `/admin/weather/companies/${company.id}`, { place: { name: 'Muscat, Oman', latitude: 23.58413, longitude: 58.40778 } });
});

await block('no errors on any page', async () => {
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
});

for (const d of Object.values(doors)) await d.context.close().catch(() => {});
await desk.context.close();
await browser.close();
await stub.close();
console.log(`\n${pass} passed, ${fail} failed (screens in ${OUT})`);
process.exit(fail ? 1 : 0);
