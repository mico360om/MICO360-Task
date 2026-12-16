/* global process, console, fetch, setTimeout */
/**
 * Door clarity (owner, 16 Dec 2026) end to end: the door screen in a real Chrome against a local server.
 *  - Offline: the big word is the LAST KNOWN status (striped "Last known · 10:42" tag, muted word, "Last known: …" for
 *    a screen reader); the buttons are blocked with a short reason beside them; nothing is kept to send later.
 *  - The language button is the one thing kept for later: "Pending" until the server confirms; saved → said; refused
 *    when sent again → the screen goes back to the room's language and says so plainly.
 *  - The connection dropping while a button is sent: a plain sentence, never "Failed to fetch".
 *  - Labels: "2 upcoming bookings" / "No more bookings today" (English and Arabic plurals); never "bookings left".
 *  - "Show who booked" (room setting, on by default): off → the door API leaves organizerName out (status, week);
 *    private and at-the-door bookings never show it.
 *  - Booked screens use their empty space: Classic's Next card (full HD), Full colour's "Up next" card, Ribbon's room
 *    facts and facilities.
 *
 *   node "Web Portal/backend/e2e/door-clarity-e2e.mjs" --base http://localhost:4502 [--headed]
 *
 * - The server serves the built website (WEB_ROOT) on --base, seeded with prisma/seed.ts (admin@mico360.test, omar,
 *   sara) with ADMIN_TWO_STEP=off.
 * - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: CHROME_PATH (default the installed one).
 * - Screens: DOOR_CLARITY_OUT (default C:/mico-dev/tmp/door-clarity). Exit code 0 = all passed. The room is archived
 *   and its screen turned off at the end.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4502').replace(/\/+$/, '');
const API = `${BASE}/api/v1`;
const OUT = path.resolve(process.env.DOOR_CLARITY_OUT || 'C:/mico-dev/tmp/door-clarity');
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const RUN = Date.now().toString(36).slice(-5);
const TOKEN_KEY = 'mico360-door-token';
const PENDING_KEY = 'mico360-door-lang-pending';

let pass = 0;
let fail = 0;
let n = 0;
const check = (name, ok, detail = '') => {
  n++;
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 300)}` : ''}`);
  return ok;
};
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 400) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (v) => JSON.stringify(v)?.slice(0, 240);

async function api(method, p, token, body, doorToken) {
  const headers = {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(doorToken ? { 'x-door-token': doorToken } : {}),
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
  };
  const r = await fetch(`${API}${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
}
async function login(identifier) {
  const r = await api('POST', '/auth/login', null, { identifier, password: PASSWORD });
  if (!r.body?.data?.accessToken) throw new Error(`sign-in failed for ${identifier}: ${short(r.body)}`);
  return r.body.data.accessToken;
}

/** A time zone where it is daytime now (07:00–15:59), so "later today" bookings stay today. */
function daytimeZone() {
  const zones = ['Asia/Muscat', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland', 'America/Sao_Paulo', 'Asia/Singapore', 'Europe/Berlin', 'Pacific/Honolulu'];
  for (const z of zones) {
    const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: z }).format(new Date()));
    if (h >= 7 && h <= 15) return z;
  }
  return 'Asia/Muscat';
}

const admin = await login('admin@mico360.test');
const saraToken = await login('sara');
const omarToken = await login('omar');
const sara = (await api('GET', '/users/me', saraToken)).body?.data;
const saraName = `${sara?.firstName ?? ''} ${sara?.lastName ?? ''}`.trim();
check('the administrator, sara and omar sign in', !!admin && !!saraToken && !!omarToken && !!saraName);

const tz = daytimeZone();
const b = await api('POST', '/admin/buildings', admin, { companies: 'all', name: `Fabrikam Tower ${RUN}`, timeZone: tz });
const roomBody = {
  buildingId: b.body?.data?.id,
  name: `Contoso Boardroom ${RUN}`,
  capacity: 12,
  seatingStyle: 'BOARDROOM',
  equipment: ['tv', 'whiteboard', 'video'],
  doorBookNow: true,
  doorCheckIn: false,
  doorEndEarly: true,
  doorExtend: true,
  doorIdentify: 'ANYONE',
  privateAllowed: true,
  doorTemplate: 'classic',
  doorLanguage: 'en',
};
const r = await api('POST', '/admin/rooms', admin, roomBody);
const roomId = r.body?.data?.id;
check(`a building (${tz}) and a room with 12 seats and three facilities`, b.status === 201 && r.status === 201, short(r.body));
const patchRoom = (extra) => api('PATCH', `/admin/rooms/${roomId}`, admin, { ...roomBody, ...extra });
const tablet = await api('POST', '/admin/room-tablets', admin, { roomId, name: 'Main door' });
const paired = await api('POST', '/door/pair', null, { code: tablet.body?.data?.code, appVersion: 'e2e' });
const doorToken = paired.body?.data?.token;
check('a door screen added and paired', !!doorToken, short(paired.body));
const doorApi = (method, p, body) => api(method, p, null, body, doorToken);

// ── The door API and the “Show who booked” switch ──
const minute = 60_000;
const at = (min) => new Date(Math.ceil(Date.now() / minute) * minute + min * minute).toISOString();
await block('Show who booked: the door API', async () => {
  const room = (await api('GET', '/admin/rooms', admin)).body?.data?.find((x) => x.id === roomId);
  check('a new room shows who booked (on by default)', room?.doorShowOrganizer === true, short(room));
  const now = await doorApi('POST', '/door/actions', { action: 'BOOK_NOW', minutes: 30 });
  check('Book now at the door (a booking made at the door)', now.status === 200, short(now.body));
  const s1 = await api('POST', '/room-bookings', saraToken, { roomId, startAt: at(60), endAt: at(90), title: 'Budget review' });
  const s2 = await api('POST', '/room-bookings', omarToken, { roomId, startAt: at(120), endAt: at(150), title: 'Quiet one', private: true });
  check('sara books “Budget review” and omar a private booking later today', s1.status === 201 && s2.status === 201, short([s1.body, s2.body]));
  const on = (await doorApi('GET', '/door/status')).body?.data;
  check('switch on: the next booking names sara', on?.next?.title === 'Budget review' && on.next.organizerName === saraName, short(on?.next));
  check('… the booking made at the door names no one', on?.current?.atDoor === true && on.current.organizerName === null, short(on?.current));
  check('… the private one says only “Booked”, no name', on?.today?.some((x) => x.title === 'Booked' && x.private && x.organizerName === null), short(on?.today));
  const off = await patchRoom({ doorShowOrganizer: false });
  check('the administrator turns “Show who booked” off', off.status === 200 && off.body?.data?.doorShowOrganizer === false, short(off.body));
  const hidden = (await doorApi('GET', '/door/status')).body?.data;
  const all = [hidden?.current, hidden?.next, ...(hidden?.today ?? [])].filter(Boolean);
  check('switch off: no organizer name anywhere in the door status', all.length >= 3 && all.every((x) => x.organizerName === null), short(all.map((x) => [x.title, x.organizerName])));
  check('… the title and time still show', hidden?.next?.title === 'Budget review' && !!hidden.next.startAt);
  const week = (await doorApi('GET', '/door/week')).body?.data;
  const wb = (week?.days ?? []).flatMap((d) => d.bookings);
  check('… and none in Next 7 days either', wb.length >= 3 && wb.every((x) => x.organizerName === null), short(wb.map((x) => [x.title, x.organizerName])));
  const bad = await api('PATCH', `/admin/rooms/${roomId}`, admin, { ...roomBody, doorShowOrganizer: 'no' });
  check('a switch that isn’t on or off is refused', bad.status === 400, short(bad.body));
  const back = await patchRoom({ doorShowOrganizer: true });
  check('turned back on: sara’s name shows again', back.status === 200 && (await doorApi('GET', '/door/status')).body?.data?.next?.organizerName === saraName);
});

// ── The screen ──
const browser = await chromium.launch({ headless: !process.argv.includes('--headed'), ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) });
async function screenAt(w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await ctx.addInitScript(([k, v]) => {
    if (!sessionStorage.getItem('door-e2e-set')) {
      localStorage.setItem(k, v);
      sessionStorage.setItem('door-e2e-set', '1');
    }
  }, [TOKEN_KEY, doorToken]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/door`);
  // Live: the page's data AND its live connection (the first second or so, before the socket is up, reads as offline).
  await page.waitForSelector('[role="status"][data-door-word="live"]', { timeout: 20_000 });
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
/** Waits (up to ms) for the text to show. */
const seen = (loc, ms) => loc.first().waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false);
const text = (page, sel) => page.locator(sel).first().innerText({ timeout: 5000 }).catch(() => '');

// Follow-up (16 Dec 2026): the first second or so of a load, before the live connection is up, must not look offline.
await block('A normal load never looks offline', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(([k, v]) => {
    localStorage.setItem(k, v);
    // Watch the page from its first moment: any "Last known" tag or button reason, however brief, is counted.
    window.__doorOfflineSeen = 0;
    new MutationObserver(() => {
      if (document.querySelector('[data-door-stale], [data-door-actions-note]')) window.__doorOfflineSeen++;
    }).observe(document, { subtree: true, childList: true, attributes: true });
  }, [TOKEN_KEY, doorToken]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/door`);
  await page.waitForSelector('[role="status"][data-door-word="live"]', { timeout: 20_000 });
  await sleep(6000); // past the offline grace
  check('no “Last known” tag or button reason at any moment of a normal load (6 s watched)', (await page.evaluate(() => window.__doorOfflineSeen)) === 0);
  check('… and the word is live, the buttons usable', (await page.locator('[role="status"][data-door-word]').first().getAttribute('data-door-word')) === 'live' && (await page.getByRole('button', { name: 'End now' }).isEnabled()));
  await ctx.close();
});

await block('Labels: upcoming bookings (English and Arabic)', async () => {
  const { ctx, page } = await screenAt(1280, 800);
  const body = await page.locator('body').innerText();
  check('Classic: “2 upcoming bookings”', body.includes('2 upcoming bookings'), body.slice(0, 300));
  check('… never “bookings left” / “booking left”', !/bookings? left/.test(body));
  await shot(page, 'classic-busy-landscape-en');
  await patchRoom({ doorLanguage: 'ar' });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === 'ar', null, { timeout: 15_000 });
  const ar = await page.locator('body').innerText();
  check('Arabic: “حجزان قادمان” (two upcoming bookings, its own plural form)', ar.includes('حجزان قادمان'), ar.slice(0, 300));
  await shot(page, 'classic-busy-landscape-ar');
  await patchRoom({ doorLanguage: 'en' });
  await ctx.close();
});

await block('Booked screens use their empty space', async () => {
  const hd = await screenAt(1920, 1080);
  const next = await text(hd.page, '[data-door-next]');
  check('Classic (full HD): the status panel shows the next booking with its time and who booked it', next.includes('Budget review') && next.includes(saraName), next);
  await shot(hd.page, 'classic-busy-1920-en');
  await hd.ctx.close();

  await patchRoom({ doorTemplate: 'fullcolour' });
  for (const [w, h, tag] of [[1280, 800, 'landscape'], [800, 1280, 'portrait']]) {
    const { ctx, page } = await screenAt(w, h);
    const card = await text(page, '[data-door-up-next]');
    check(`Full colour (${tag}): an “Up next” card with the next booking and sara`, card.includes('Budget review') && card.includes(saraName), card);
    await shot(page, `fullcolour-busy-${tag}-en`);
    await ctx.close();
  }
  await patchRoom({ doorTemplate: 'fullcolour', doorShowOrganizer: false });
  {
    const { ctx, page } = await screenAt(1280, 800);
    const card = await text(page, '[data-door-up-next]');
    check('… with “Show who booked” off the card keeps the title and drops the name', card.includes('Budget review') && !card.includes(saraName), card);
    check('… and sara’s name is nowhere on the screen', !(await page.locator('body').innerText()).includes(saraName));
    await ctx.close();
  }
  await patchRoom({ doorTemplate: 'ribbon', doorShowOrganizer: true });
  for (const [w, h, tag] of [[1280, 800, 'landscape'], [800, 1280, 'portrait']]) {
    const { ctx, page } = await screenAt(w, h);
    const info = await text(page, '[data-door-room-info]');
    check(`Ribbon (${tag}): the room’s seats, seating style and facilities under Later today`, info.includes('12 seats') && /Boardroom/i.test(info) && (await page.locator('[data-door-room-info] li, [data-door-room-info] [role="listitem"]').count()) > 0, info);
    await shot(page, `ribbon-busy-${tag}-en`);
    await ctx.close();
  }
  await patchRoom({ doorTemplate: 'classic' });
});

await block('Offline: last known status, blocked buttons, nothing queued', async () => {
  const { ctx, page } = await screenAt(1280, 800);
  await ctx.setOffline(true);
  await page.waitForSelector('[data-door-stale]', { timeout: 15_000 });
  const tag = await text(page, '[data-door-stale]');
  check('the striped tag reads “Last known · <time>”', /^Last known · \d{1,2}:\d{2}\s?[AP]M$/i.test(tag.trim()) || /^LAST KNOWN · /i.test(tag.trim()), tag);
  const word = page.locator('[role="status"][data-door-word]').first();
  check('the big word is marked last known (muted), and a screen reader hears “Last known: …”', (await word.getAttribute('data-door-word')) === 'stale' && /^Last known: /.test((await word.getAttribute('aria-label')) ?? ''), await word.getAttribute('aria-label'));
  check('… it still says the state (In use)', /in use/i.test(await word.innerText()));
  const note = await text(page, '[data-door-actions-note]');
  check('beside the buttons: “These buttons need a connection”', note.trim() === 'These buttons need a connection', note);
  const end = page.getByRole('button', { name: 'End now' });
  check('… End now is blocked', await end.isDisabled());
  await shot(page, 'classic-offline-landscape-en');
  await ctx.setOffline(false);
  await page.waitForSelector('[data-door-stale]', { state: 'detached', timeout: 20_000 });
  check('back online: the tag goes and the word is live again', (await word.getAttribute('data-door-word')) === 'live');
  check('… nothing was sent while offline (the booking is unchanged)', (await doorApi('GET', '/door/status')).body?.data?.state === 'BUSY');
  await ctx.close();

  // Free + offline: Book now says why.
  await doorApi('POST', '/door/actions', { action: 'END_EARLY' });
  const free = await screenAt(800, 1280);
  await free.ctx.setOffline(true);
  await free.page.waitForSelector('[data-door-actions-note]', { timeout: 15_000 });
  check('free room offline: “Booking needs a connection” beside Book now', (await text(free.page, '[data-door-actions-note]')).trim() === 'Booking needs a connection');
  await shot(free.page, 'classic-free-offline-portrait-en');
  await free.ctx.setOffline(false);
  await free.ctx.close();
  await doorApi('POST', '/door/actions', { action: 'BOOK_NOW', minutes: 30 });
});

await block('The connection dropping while a button is sent', async () => {
  const { ctx, page } = await screenAt(1280, 800);
  await page.route('**/api/v1/door/actions', (route) => route.abort('internetdisconnected'));
  await page.getByRole('button', { name: 'Extend +15' }).click();
  const said = await seen(page.getByText('The connection dropped. When the screen is back online, check it before trying again.'), 8000);
  check('a plain sentence, not “Failed to fetch”', said && !(await page.locator('body').innerText()).includes('Failed to fetch'));
  await shot(page, 'classic-connection-dropped-en');
  await ctx.close();
});

// The room is in Arabic first (its words loaded while online); offline the button turns the screen English — kept for
// later. (A language whose words were never loaded can't be drawn offline: the choice is still kept and sent.)
await block('The language button: kept for later, then saved', async () => {
  await patchRoom({ doorLanguage: 'ar' });
  const { ctx, page } = await screenAt(1280, 800);
  await page.waitForFunction(() => document.documentElement.lang === 'ar', null, { timeout: 15_000 });
  await ctx.setOffline(true);
  await page.waitForSelector('[data-door-stale]', { timeout: 15_000 });
  await page.locator('[data-door-language-button]').first().click();
  await page.waitForSelector('[data-door-language-pending="yes"]', { timeout: 15_000 });
  check('offline: the screen turns English and the button says “Pending”', (await page.evaluate(() => document.documentElement.lang)) === 'en' && (await page.locator('[data-door-language-pending="yes"]').innerText()).includes('Pending'));
  check('… kept on the screen to send later', (await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)) !== null);
  await shot(page, 'classic-offline-language-pending-en');
  await ctx.setOffline(false);
  await page.waitForSelector('[data-door-language-pending="yes"]', { state: 'detached', timeout: 30_000 });
  check('back online: sent, and the screen says “Screen language saved for the room.”', await seen(page.getByText('Screen language saved for the room.'), 10_000));
  const room = (await api('GET', '/admin/rooms', admin)).body?.data?.find((x) => x.id === roomId);
  check('… the room’s door language is now English', room?.doorLanguage === 'en', room?.doorLanguage);
  await ctx.close();
});

await block('The language button: kept for later, then refused', async () => {
  await patchRoom({ doorLanguage: 'ar' });
  const { ctx, page } = await screenAt(1280, 800);
  await page.waitForFunction(() => document.documentElement.lang === 'ar', null, { timeout: 15_000 });
  await ctx.setOffline(true);
  await page.waitForSelector('[data-door-stale]', { timeout: 15_000 });
  await page.locator('[data-door-language-button]').first().click();
  await page.waitForSelector('[data-door-language-pending="yes"]', { timeout: 15_000 });
  // The room refuses it when it is sent again (as a server would for a screen whose room changed meanwhile).
  await page.route('**/api/v1/door/language', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'CONFLICT', message: 'Not now.' } }) }));
  await ctx.setOffline(false);
  // "The room didn't accept the language change, so the screen went back to the room's language." in Arabic.
  const refused = page.getByText('لم تقبل القاعة تغيير اللغة، فعادت الشاشة إلى لغة القاعة.');
  check('refused when sent again: the screen says so plainly, in the room’s language (Arabic)', await seen(refused, 30_000));
  check('… the screen is back in Arabic and nothing is pending', (await page.evaluate(() => document.documentElement.lang)) === 'ar' && (await page.locator('[data-door-language-pending="yes"]').count()) === 0 && (await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)) === null);
  await sleep(10_000);
  check('… and the note is still there after 10 seconds (not a blink)', await refused.first().isVisible());
  await shot(page, 'classic-language-refused-ar');
  await ctx.close();
  await patchRoom({ doorLanguage: 'en' });
});

await browser.close();
// Tidy up: the screen off, the room archived (the building stays).
await doorApi('POST', '/door/actions', { action: 'END_EARLY' }).catch(() => undefined);
if (tablet.body?.data?.tablet?.id) await api('DELETE', `/admin/room-tablets/${tablet.body.data.tablet.id}`, admin);
await api('PATCH', `/admin/rooms/${roomId}`, admin, { archived: true });
console.log(`\n${pass} passed, ${fail} failed (screens in ${OUT})`);
process.exit(fail ? 1 : 0);
