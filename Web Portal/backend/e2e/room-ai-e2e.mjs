/* global process, console, fetch, setTimeout */
/**
 * Room AI (owner, 16 Dec 2026) end to end in a real Chrome against a local server and a STAND-IN AI provider (never a
 * real one): find a room by typing (simple reading at once, then the AI's) → book the best match with People filled
 * in; the right-size hint ("A smaller room is free — Switch"); a "Still need the room?" reminder for an organiser whose
 * rooms are often left empty (Keep it / Release it); Rooms › Insights with the standard sentences, "Write with AI",
 * an AI answer with invented figures refused, the AI failing (standard summary kept), Arabic for an Arabic reader,
 * repeat no-shows with "Release future dates" asked first, and the monthly email switch.
 *
 *   node "Web Portal/backend/e2e/room-ai-e2e.mjs" --base http://localhost:4890 --db mysql://mico:mico@127.0.0.1:3490/roomai_e2e \
 *        --ai http://127.0.0.1:4891 [--headed]
 *
 * - The server serves the built website (WEB_ROOT) on --base, seeded with prisma/seed.ts (admin@mico360.test, omar),
 *   with ADMIN_TWO_STEP=off, AI_ALLOW_PRIVATE_HOSTS=true and ROOM_AI_SWEEP_MS=15000 (the reminder job every 15 s).
 * - --ai: the stand-in AI (C:/mico-dev/tmp/roomai/fake-ai.mjs: OpenAI-style, POST /control {mode} = ok | fail | invent).
 * - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one.
 * - Screens: ROOM_AI_E2E_OUT, default C:/mico-dev/tmp/roomai. Exit code 0 = all passed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4890').replace(/\/+$/, '');
const DB_URL = arg('db', 'mysql://mico:mico@127.0.0.1:3490/roomai_e2e');
const AI = arg('ai', 'http://127.0.0.1:4891').replace(/\/+$/, '');
const OUT = path.resolve(process.env.ROOM_AI_E2E_OUT || 'C:/mico-dev/tmp/roomai');
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

const backendRequire = createRequire(path.resolve(here, '../package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const { PrismaMariaDb } = backendRequire('@prisma/adapter-mariadb');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });
const RUN = Date.now().toString(36).slice(-5);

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
  } finally {
    await aiMode('ok').catch(() => undefined);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 15000, every = 300 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${BASE} running?`);
  return (await r.json()).data;
}
async function api(session, method, p, body) {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { authorization: `Bearer ${session.accessToken}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
}
const aiMode = (mode) => fetch(`${AI}/control`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });

const browser = await chromium.launch({ channel: 'chrome', headless: !process.argv.includes('--headed') });
const shot = (pg, name) => pg.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
async function signIn(pg, who) {
  await pg.goto(`${BASE}/login`);
  await pg.locator('#identifier').waitFor();
  await pg.fill('#identifier', who);
  await pg.fill('#password', PASSWORD);
  await pg.getByRole('button', { name: 'Sign in', exact: true }).click();
  await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
}
async function newPage(who) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => console.log('  PAGE ERROR:', e.message.slice(0, 200)));
  await signIn(pg, who);
  return pg;
}

// ═════════════════════════════════════════ set-up ═════════════════════════════════════════
const admin = await login('admin@mico360.test');
const omarS = await login('omar');
const omar = (await api(omarS, 'GET', '/users/me')).body.data;
const ids = {};
await block('Set-up: the stand-in AI, rooms switched on, three rooms', async () => {
  await aiMode('ok');
  await api(admin, 'PUT', '/system-settings/rooms.enabled', { value: true });
  const p = await api(admin, 'POST', '/ai/providers', { name: `Stand-in ${RUN}`, kind: 'custom', preset: 'custom', apiBaseUrl: `${AI}/v1`, apiKey: 'stand-in' });
  // Adding the provider loads its models (the stand-in lists one); make it the chat model.
  const providerId = p.body?.data?.providers?.find((x) => x.name === `Stand-in ${RUN}`)?.id ?? p.body?.data?.id;
  const cfg = (await api(admin, 'GET', '/ai/config')).body?.data;
  let model = cfg?.models?.find((x) => x.providerId === providerId && x.modelKey === 'fake-room-model');
  if (!model) model = (await api(admin, 'POST', '/ai/models', { providerId, modelKey: 'fake-room-model', displayName: 'Stand-in', capabilities: ['chat'] })).body?.data;
  const d = await api(admin, 'PUT', '/ai/defaults/chat', { modelId: model?.id });
  check('the stand-in AI is the chat model', p.status < 300 && !!model?.id && d.status < 300, JSON.stringify([d.body]).slice(0, 300));
  // Earlier runs' rooms are archived (their matches would crowd this run's out of the top five).
  await prisma.room.updateMany({ where: { archivedAt: null, building: { name: { startsWith: 'Contoso HQ ' } } }, data: { archivedAt: new Date() } });
  const b = await api(admin, 'POST', '/admin/buildings', { companies: 'all', name: `Contoso HQ ${RUN}`, timeZone: 'Asia/Muscat' });
  ids.building = b.body?.data?.id;
  const room = async (name, capacity, extra = {}) => (await api(admin, 'POST', '/admin/rooms', { buildingId: ids.building, name, capacity, ...extra })).body?.data;
  ids.hall = await room(`Big Hall ${RUN}`, 12, { equipment: ['LCD / TV screen'], doorCheckIn: true });
  ids.small = await room(`Meeting Room 2 ${RUN}`, 4);
  ids.eight = await room(`Room 8 ${RUN}`, 8, { equipment: ['LCD / TV screen'] });
  check('a building and three rooms', !!(ids.hall?.id && ids.small?.id && ids.eight?.id), JSON.stringify(ids));
});

// ═════════════════════════════════════════ 8. find a room by typing ═════════════════════════════════════════
const page = await newPage('omar');
await block('8. Find a room by typing → book the best match', async () => {
  await page.goto(`${BASE}/rooms`);
  const box = page.locator('[data-room-finder]').first();
  await box.getByRole('textbox').fill('Room for 8 people tomorrow afternoon with a screen');
  await box.getByRole('button', { name: 'Find' }).click();
  const first = await until(async () => (await box.locator('[data-match]').count()) > 0 && box.locator('[data-match]').first());
  check('rooms that fit are listed', !!first);
  const said = await until(async () => /Read with AI/.test(await box.innerText()));
  check('the AI read the request too (stand-in)', !!said);
  const names = (await box.locator('[data-match]').evaluateAll((els) => els.map((e) => e.getAttribute('data-match')))).filter((x) => x.endsWith(RUN));
  check('Room 8 is the best fit, Big Hall next; the 4-seat room is not offered', names[0] === `Room 8 ${RUN}` && names.includes(`Big Hall ${RUN}`) && !names.includes(`Meeting Room 2 ${RUN}`), names.join(', '));
  check('8 people and Screen were understood', (await box.locator('input[type=number]').inputValue()) === '8' && (await box.getByRole('button', { name: 'Screen' }).getAttribute('aria-pressed')) === 'true');
  await shot(page, 'roomai-01-find');
  await box.locator(`[data-match="Room 8 ${RUN}"]`).getByRole('button', { name: 'Book' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  check('Book opens with People filled in', (await dlg.getByLabel(/^People/).inputValue()) === '8');
  await dlg.getByLabel(/^Title/).fill(`Planning ${RUN}`);
  await shot(page, 'roomai-02-book-prefilled');
  await dlg.getByRole('button', { name: 'Book', exact: true }).click();
  await dlg.waitFor({ state: 'detached', timeout: 15000 });
  const made = await until(async () => prisma.roomBooking.findFirst({ where: { title: `Planning ${RUN}` } }));
  check('the booking is made in Room 8, tomorrow 12:00 Muscat, for 8 people', made?.roomId === ids.eight.id && made?.peopleCount === 8 && new Date(made.startAt).getUTCHours() === 8, JSON.stringify(made));
  const calls = await (await fetch(`${AI}/calls`)).json();
  check('the AI was asked to read the request (and only read it)', calls.some((c) => JSON.stringify(c.messages).includes('request for a meeting room')));
});

await block('8. Arabic request and the AI failing: the simple reading, with a plain note', async () => {
  await aiMode('fail');
  await page.goto(`${BASE}/rooms`);
  const box = page.locator('[data-room-finder]').first();
  await box.getByRole('textbox').fill('غرفة لـ 3 أشخاص غدا الساعة 10 مع شاشة');
  await box.getByRole('button', { name: 'Find' }).click();
  const note = await until(async () => /couldn’t read that|didn’t answer in time/.test(await box.innerText()));
  check('a plain note says the simple reading is shown', !!note);
  check('the Arabic request was understood (3 people, 10:00, screen)', (await box.locator('input[type=number]').inputValue()) === '3' && (await box.locator('input[type=time]').inputValue()) === '10:00' && (await box.getByRole('button', { name: 'Screen' }).getAttribute('aria-pressed')) === 'true');
  await shot(page, 'roomai-03-find-arabic-fallback');
  await aiMode('ok');
});

// ═════════════════════════════════════════ 9. right-size hint ═════════════════════════════════════════
await block('9. Right-size hint → Switch', async () => {
  await page.goto(`${BASE}/rooms`);
  await page.getByRole('button', { name: 'Book a room' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  const opt = await dlg.locator('select').first().locator('option', { hasText: `Big Hall ${RUN}` }).getAttribute('value');
  await dlg.locator('select').first().selectOption(opt);
  const tomorrow = new Date(Date.now() + 86_400_000 + 4 * 3600_000).toISOString().slice(0, 10);
  await dlg.getByLabel(/^Date/).fill(tomorrow);
  await dlg.getByLabel(/^Start time/).fill('15:00');
  await dlg.getByLabel(/^People/).fill('2');
  const hint = await until(async () => (await dlg.locator('[data-right-size]').count()) > 0);
  check('"A smaller room is free" appears for 2 people in a 12-seat room', !!hint && (await dlg.locator('[data-right-size]').innerText()).includes(`Meeting Room 2 ${RUN}`));
  await shot(page, 'roomai-04-right-size');
  await dlg.locator('[data-right-size]').getByRole('button', { name: 'Switch' }).click();
  const now = await dlg.locator('select').first().inputValue();
  check('Switch picks Meeting Room 2', now === ids.small.id);
  check('the hint goes once the room fits', (await dlg.locator('[data-right-size]').count()) === 0);
  await dlg.getByLabel(/^People/).fill('7');
  await page.keyboard.press('Escape');
});

// ═════════════════════════════════════════ 10. no-show reminders ═════════════════════════════════════════
await block('10. "Still need the room?" → Keep it / Release it', async () => {
  await prisma.roomTablet.create({ data: { roomId: ids.hall.id, name: `Door ${RUN}`, createdById: omar.id, tokenHash: `roomai-${RUN}`, pairedAt: new Date() } });
  const day = 86_400_000;
  for (let i = 1; i <= 4; i++) {
    const start = new Date(Date.now() - i * 7 * day);
    await prisma.roomBooking.create({ data: { roomId: ids.hall.id, organizerId: omar.id, createdById: omar.id, title: `Old ${RUN} ${i}`, startAt: start, endAt: new Date(start.getTime() + 3600_000), status: 'RELEASED', freedAt: new Date(start.getTime() + 10 * 60_000) } });
  }
  const soon = (min) => new Date(Math.ceil((Date.now() + min * 60_000) / 300_000) * 300_000);
  const keep = await prisma.roomBooking.create({ data: { roomId: ids.hall.id, organizerId: omar.id, createdById: omar.id, title: `Keep ${RUN}`, startAt: soon(25), endAt: new Date(soon(25).getTime() + 1800_000), status: 'CONFIRMED' } });
  const rel = await prisma.roomBooking.create({ data: { roomId: ids.hall.id, organizerId: omar.id, createdById: omar.id, title: `Release ${RUN}`, startAt: soon(45), endAt: new Date(soon(45).getTime() + 1800_000), status: 'CONFIRMED' } });
  const told = await until(async () => {
    const list = await prisma.notification.findMany({ where: { userId: omar.id, entityType: 'room-check', entityId: { in: [keep.id, rel.id] } } });
    return list.length >= 2 && list;
  }, { timeout: 40000 });
  check('two reminders reached the organiser (the bell)', !!told, JSON.stringify(told));
  check('reminder says "Still need Big Hall … at …?" and opens that booking', !!told && told.some((t) => t.title.startsWith(`Still need Big Hall ${RUN} at`) && t.entityId === keep.id));
  await page.goto(`${BASE}/rooms?tab=mine&check=${keep.id}`);
  const card = page.locator('[data-room-checks]');
  await card.waitFor();
  check('My bookings shows "Still need these rooms?" with both', (await card.locator(`[data-check="${keep.id}"], [data-check="${rel.id}"]`).count()) === 2);
  await shot(page, 'roomai-05-still-need');
  await card.locator(`[data-check="${keep.id}"]`).getByRole('button', { name: 'Keep it' }).click();
  await until(async () => (await card.locator(`[data-check="${keep.id}"]`).count()) === 0);
  await card.locator(`[data-check="${rel.id}"]`).getByRole('button', { name: 'Release it' }).click();
  await until(async () => (await card.locator(`[data-check="${rel.id}"]`).count()) === 0);
  const after = await prisma.roomBooking.findMany({ where: { id: { in: [keep.id, rel.id] } } });
  const k = after.find((b) => b.id === keep.id);
  const r = after.find((b) => b.id === rel.id);
  check('Keep it: still booked, not asked again', k?.status === 'CONFIRMED' && !!k?.stillNeededAt);
  check('Release it: a room-only booking is cancelled (room free for others)', r?.status === 'CANCELLED');
  await sleep(16000);
  check('no second reminder for the kept booking', (await prisma.notification.count({ where: { userId: omar.id, entityType: 'room-check', entityId: keep.id } })) === 1);
});

// ═════════════════════════════════════════ 11. insights ═════════════════════════════════════════
const adminPage = await newPage('admin@mico360.test');
await block('11. Rooms › Insights: standard sentences, Write with AI, invented figures refused, AI failing, email switch', async () => {
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  for (let d = 2; d <= 12; d++) {
    const start = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), d, 5, 0));
    await prisma.roomBooking.create({ data: { roomId: ids.hall.id, organizerId: omar.id, createdById: omar.id, title: `Nov ${RUN} ${d}`, startAt: start, endAt: new Date(start.getTime() + 3 * 3600_000), status: d % 3 ? 'CHECKED_IN' : 'RELEASED', checkedInAt: d % 3 ? start : null, freedAt: d % 3 ? null : new Date(start.getTime() + 600_000), peopleCount: 3 } });
  }
  await adminPage.goto(`${BASE}/rooms?tab=insights`);
  const card = adminPage.locator('[data-room-insights]');
  await card.waitFor();
  await until(async () => (await card.locator('ul[data-source]').count()) > 0);
  check('the standard sentences show at once', (await card.locator('ul[data-source]').getAttribute('data-source')) === 'template' && /bookings/.test(await card.innerText()));
  await shot(adminPage, 'roomai-06-insights-template');
  await card.getByRole('button', { name: 'Write with AI' }).click();
  const ai = await until(async () => (await card.locator('ul[data-source]').getAttribute('data-source')) === 'ai', { timeout: 20000 });
  check('Write with AI: the AI’s sentences (from the numbers only) replace them', !!ai && /The meeting rooms had \d+ bookings this month/.test(await card.innerText()));
  await shot(adminPage, 'roomai-07-insights-ai');

  await aiMode('invent');
  await card.getByRole('button', { name: 'Write again with AI' }).click();
  const refused = await until(async () => /figures that aren’t in the data/.test(await card.innerText()), { timeout: 20000 });
  check('an AI answer with an invented figure (97%) is refused (the earlier checked summary stays)', !!refused && !(await card.innerText()).includes('97%'));
  await shot(adminPage, 'roomai-08-insights-refused');

  await aiMode('fail');
  await card.getByRole('button', { name: /Write (again )?with AI/ }).click();
  const failed = await until(async () => /couldn’t write the summary/.test(await card.innerText()), { timeout: 30000 });
  check('the AI failing: a plain note, the standard summary kept', !!failed);
  await aiMode('ok');

  const sw = card.getByRole('switch', { name: 'Monthly email' });
  check('the monthly email is off by default', (await sw.getAttribute('aria-checked')) === 'false');
  await sw.click();
  await until(async () => (await sw.getAttribute('aria-checked')) === 'true');
  const saved = await prisma.systemSetting.findUnique({ where: { key: 'rooms.insightsEmail' } });
  check('switching it on is saved', saved?.value === true);
  await sw.click();
  await until(async () => (await sw.getAttribute('aria-checked')) === 'false');
});

await block('11. An Arabic reader gets Arabic (Modern Standard Arabic, Western digits)', async () => {
  await prisma.user.update({ where: { id: (await api(admin, 'GET', '/users/me')).body.data.id }, data: { locale: 'ar' } });
  const r = await api(admin, 'GET', '/admin/room-insights');
  check('the standard sentences are Arabic, digits 0–9', r.body?.data?.lang === 'ar' && /[\u0600-\u06FF]/.test(r.body.data.sentences[0]) && !/[\u0660-\u0669]/.test(r.body.data.sentences.join(' ')), JSON.stringify(r.body).slice(0, 300));
  await api(admin, 'POST', '/admin/room-insights/write', {});
  const done = await until(async () => {
    const x = await api(admin, 'GET', '/admin/room-insights');
    return x.body?.data?.source === 'ai' && x.body.data;
  }, { timeout: 20000 });
  check('Write with AI in Arabic', !!done && /[\u0600-\u06FF]/.test(done.sentences[0]));
  await adminPage.goto(`${BASE}/rooms?tab=insights`);
  await adminPage.locator('[data-room-insights] ul[dir="rtl"]').waitFor();
  await shot(adminPage, 'roomai-09-insights-arabic');
  check('the sentences read right to left', true);
  await prisma.user.update({ where: { id: (await api(admin, 'GET', '/users/me')).body.data.id }, data: { locale: 'en' } });
});

await block('10. Repeat no-shows: listed for administrators; Release future dates asks first', async () => {
  const day = 86_400_000;
  // Five past dates (30, 23, 16, 9 and 2 days ago) and two to come.
  const base = new Date(Date.now() - 30 * day + 3600_000);
  const parent = await prisma.meeting.create({ data: { title: `Weekly sync ${RUN}`, organizerId: omar.id, createdById: omar.id, startAt: base, endAt: new Date(base.getTime() + 3600_000), status: 'SCHEDULED', roomId: ids.hall.id, recurrenceRule: { freq: 'WEEKLY', interval: 1 } } });
  for (let i = 0; i < 7; i++) {
    const start = new Date(base.getTime() + i * 7 * day);
    const m = i === 0 ? parent : await prisma.meeting.create({ data: { title: `Weekly sync ${RUN}`, organizerId: omar.id, createdById: omar.id, startAt: start, endAt: new Date(start.getTime() + 3600_000), status: 'SCHEDULED', roomId: ids.hall.id, recurrenceParentId: parent.id, recurrenceStart: start } });
    const past = start.getTime() < Date.now();
    await prisma.roomBooking.create({ data: { roomId: ids.hall.id, meetingId: m.id, organizerId: omar.id, createdById: omar.id, startAt: start, endAt: new Date(start.getTime() + 3600_000), status: past ? 'RELEASED' : 'CONFIRMED', freedAt: past ? new Date(start.getTime() + 600_000) : null } });
  }
  const card = adminPage.locator('[data-room-no-shows]');
  const row = card.locator(`[data-series="Weekly sync ${RUN}"]`);
  const listed = await until(async () => {
    await adminPage.goto(`${BASE}/rooms?tab=insights`);
    await card.waitFor({ timeout: 8000 });
    await adminPage.waitForTimeout(1500);
    return (await row.count()) > 0;
  }, { timeout: 45000, every: 1000 });
  check('the repeating meeting appears on Rooms › Insights', !!listed, await card.innerText().catch(() => ''));
  check('the repeating meeting is listed with its no-show count', /nobody checked in 5 of 5 times/.test(await row.innerText()), await row.innerText());
  await row.getByRole('button', { name: /Release future dates/ }).click();
  const confirm = adminPage.getByRole('alertdialog');
  await confirm.waitFor();
  const holding = await prisma.roomBooking.count({ where: { meeting: { title: `Weekly sync ${RUN}` }, status: 'CONFIRMED', startAt: { gt: new Date() } } });
  check('it asks first (nothing released yet)', holding >= 2);
  await shot(adminPage, 'roomai-10-release-confirm');
  await confirm.getByRole('button', { name: /^Release \d+ dates?/ }).click();
  await confirm.waitFor({ state: 'detached' });
  const left = await prisma.roomBooking.findMany({ where: { meeting: { title: `Weekly sync ${RUN}` }, startAt: { gt: new Date() } } });
  check('future dates released; the meetings stay', left.length >= 2 && left.every((b) => b.status === 'RELEASED') && (await prisma.meeting.count({ where: { title: `Weekly sync ${RUN}`, deletedAt: null } })) >= 7, JSON.stringify(left.map((b) => b.status)));
  check('an employee cannot see the list', (await api(omarS, 'GET', '/admin/room-no-shows')).status === 403);
});

await block('Reports › Meeting rooms shows the insights card', async () => {
  await adminPage.goto(`${BASE}/reports`);
  const open = adminPage.getByRole('button', { name: 'Show room reports' });
  await open.click();
  const card = adminPage.locator('[data-room-insights]');
  await card.waitFor({ timeout: 15000 });
  check('the room usage card is at the top of the room reports', (await card.count()) === 1);
  await shot(adminPage, 'roomai-11-reports');
});

await browser.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
