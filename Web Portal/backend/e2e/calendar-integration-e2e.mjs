/* global process, console, fetch, setTimeout, document */
// Calendar integration (owner, 18 Dec 2026) end to end, in a real Chrome against a local server and a stand-in calendar
// (calendar-stub.mjs, started here — never a real Google or Outlook address):
// - important events: a project's added by whoever runs it, a company-wide one by a company Manager; an employee can't
//   add either; each person sees only their projects' and companies' events;
// - milestones, project start / target dates and the person's own room bookings on Month, Week and Agenda;
// - the Show menu turns each layer off and on (saved for the person);
// - My settings → Calendar: paste a private iCal link, Test, Add — its events show for that person only;
//   broken and internal links get a friendly answer and are never read;
// - New event from the Calendar, Delete with a confirm; Arabic (right to left).
//
//   node "Web Portal/backend/e2e/calendar-integration-e2e.mjs" --base http://localhost:4600 --db mysql://mico:mico@127.0.0.1:3566/calint_e2e
//     [--stub-port 4601] [--headed]   (--db: the server's database — project start / target dates have no form, so they are set there)
//
// - The server: a FRESH database seeded with prisma/seed.ts, ADMIN_TWO_STEP=off, WEB_ROOT = the built site,
//   CALENDAR_LINKS_ALLOW_PRIVATE_HOSTS=true and NODE_ENV=development (the stand-in is on this machine).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one.
// - Screens: CALINT_E2E_OUT, default C:/mico-dev/tmp/calint/screens. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startCalendarStub } from './calendar-stub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4600').replace(/\/+$/, '');
const API = `${BASE}/api/v1`;
const STUB_PORT = Number(arg('stub-port', '4601'));
const STUB = `http://127.0.0.1:${STUB_PORT}`;
const DB = arg('db', 'mysql://mico:mico@127.0.0.1:3566/calint_e2e');
const mysql = createRequire(import.meta.url)('mysql2/promise');
const OUT = path.resolve(process.env.CALINT_E2E_OUT || 'C:/mico-dev/tmp/calint/screens');
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const TZ = 'Asia/Muscat';

let pass = 0;
let fail = 0;
let n = 0;
const check = (name, ok, detail = '') => {
  n++;
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 400)}` : ''}`);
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
const short = (x) => JSON.stringify(x)?.slice(0, 300);

// ─────────────────────────────────────────── the stand-in and the API ───────────────────────────────────────────
const stub = await startCalendarStub(STUB_PORT);

async function login(identifier) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${API} running with ADMIN_TWO_STEP=off?`);
  return (await r.json()).data;
}
const call = async (session, method, p, body) => {
  const r = await fetch(`${API}${p}`, { method, headers: { authorization: `Bearer ${session.accessToken}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { text };
  }
  return { status: r.status, body: json };
};

const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const plusDays = (key, days) => new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
// Final test (19 Dec 2026): any time of day. Muscat is UTC+4 all year (no daylight saving). Too close to midnight for a
// booking later today: wait for the new day, so "today" doesn't change while the script runs.
const MUSCAT_MS = 4 * 3_600_000;
const muscatMinute = () => Math.floor(((Date.now() + MUSCAT_MS) % 86_400_000) / 60_000);
if (muscatMinute() >= 23 * 60 + 15) {
  const wait = (24 * 60 - muscatMinute() + 1) * 60_000;
  console.log(`NOTE — it is after 23:15 in Muscat: waiting ${Math.round(wait / 60_000)} min for the new day`);
  await new Promise((r) => setTimeout(r, wait));
}
const TODAY = dayKey(new Date());
// Timed things late in today (Muscat): 20:00 and 21:00 Muscat = 16:00Z / 17:00Z.
const at = (hourUtc) => `${TODAY}T${String(hourUtc).padStart(2, '0')}:00:00.000Z`;

// A re-run starts clean: this script's own rows from an earlier run are removed first.
{
  const db = await mysql.createConnection(DB);
  await db.query('DELETE FROM calendar_events');
  await db.query('DELETE FROM calendar_links');
  await db.query("DELETE FROM room_bookings WHERE title = 'Acme supplier call'");
  await db.query("DELETE FROM rooms WHERE name = 'Fabrikam room'");
  await db.query("DELETE FROM building_companies WHERE buildingId IN (SELECT id FROM (SELECT id FROM buildings WHERE name = 'Contoso HQ') b)").catch(() => undefined);
  await db.query("DELETE FROM buildings WHERE name = 'Contoso HQ'");
  await db.query("UPDATE tasks SET deletedAt = NOW(3) WHERE title IN ('Northwind handover') AND deletedAt IS NULL");
  await db.end();
}
const admin = await login('admin');
const omar = await login('omar'); // runs MICO360 Platform
const hana = await login('hana'); // the company's Manager
const mariam = await login('mariam'); // an employee on Mobile App (Phase 2) only
const everyone = [admin, omar, hana, mariam];
for (const s of everyone) {
  await call(s, 'PUT', '/users/me/preferences', { locale: 'en', theme: 'light' });
  await call(s, 'PUT', '/calendar/preferences', { show: { tasks: true, meetings: true, blocks: true, reminders: true, events: true, milestones: true, bookings: true, external: true } });
}
await call(admin, 'PUT', '/system-settings/rooms.enabled', { value: true });
const projects = (await call(admin, 'GET', '/projects')).body?.data ?? [];
const MICO = projects.find((p) => p.code === 'MICO');
const MOB = projects.find((p) => p.code === 'MOB');
const ids = {};

await block('Important events: who may add them', async () => {
  const opts = await call(omar, 'GET', '/calendar/events/options');
  check('omar’s choices: the project he runs, no company', opts.status === 200 && opts.body.data.projects.some((p) => p.id === MICO.id) && opts.body.data.companies.length === 0, short(opts.body));
  const hOpts = await call(hana, 'GET', '/calendar/events/options');
  const company = hOpts.body?.data?.companies?.[0];
  ids.company = company?.id;
  check('hana (company Manager): her company is a choice', !!company, short(hOpts.body));
  const visit = await call(omar, 'POST', '/calendar/events', { title: 'Northwind site visit', kind: 'SITE_VISIT', allDay: true, start: TODAY, end: TODAY, projectId: MICO.id, location: 'Northwind yard' });
  ids.visit = visit.body?.data?.id;
  check('omar adds a project event (Site visit, all day)', visit.status === 201 && visit.body.data.canEdit === true, short(visit.body));
  const audit = await call(hana, 'POST', '/calendar/events', { title: 'Contoso ISO audit', kind: 'AUDIT', allDay: false, start: at(16), end: at(17), companyId: ids.company });
  ids.audit = audit.body?.data?.id;
  check('hana adds a company-wide event (Audit, 20:00–21:00)', audit.status === 201, short(audit.body));
  const empProject = await call(mariam, 'POST', '/calendar/events', { title: 'Nope', kind: 'OTHER', allDay: true, start: TODAY, projectId: MOB.id });
  check('mariam (employee on the team) can’t add a project event — 403 with words', empProject.status === 403 && /runs this project/.test(empProject.body?.error?.message ?? ''), short(empProject.body));
  const empCompany = await call(mariam, 'POST', '/calendar/events', { title: 'Nope', kind: 'OTHER', allDay: true, start: TODAY, companyId: ids.company });
  check('mariam can’t add a company-wide event — 403', empCompany.status === 403, short(empCompany.body));
  const pmCompany = await call(omar, 'POST', '/calendar/events', { title: 'Nope', kind: 'OTHER', allDay: true, start: TODAY, companyId: ids.company });
  check('omar (runs a project, not the company) can’t add a company-wide event — 403', pmCompany.status === 403, short(pmCompany.body));
  const notHis = await call(omar, 'POST', '/calendar/events', { title: 'Nope', kind: 'OTHER', allDay: true, start: TODAY, projectId: MOB.id });
  check('omar can’t add an event to a project he doesn’t run', notHis.status === 403 || notHis.status === 404, short(notHis.body));
  const edit = await call(mariam, 'PATCH', `/calendar/events/${ids.audit}`, { title: 'Changed' });
  check('mariam sees the company event but can’t change it — 403', edit.status === 403, short(edit.body));
  const hidden = await call(mariam, 'GET', `/calendar/events/${ids.visit}`);
  check('mariam (not on MICO) can’t open its event — 404', hidden.status === 404, short(hidden.body));
  const logs = await call(admin, 'GET', '/audit-logs?module=calendar');
  const actions = JSON.stringify(logs.body ?? {});
  check('every change is in the audit log', logs.status === 200 && actions.includes('calendar_event.created'), short(logs.body));
});

await block('Milestones, project dates and my room booking', async () => {
  const db = await mysql.createConnection(DB);
  const [res] = await db.query('UPDATE projects SET startDate = ?, targetDate = ? WHERE id = ?', [`${TODAY} 00:00:00`, `${plusDays(TODAY, 1)} 00:00:00`, MICO.id]);
  await db.end();
  check('MICO’s start is today, its target tomorrow', res.affectedRows === 1, short(res));
  const cols = (await call(omar, 'GET', `/projects/${MICO.id}/columns`)).body?.data ?? [];
  const ms = await call(omar, 'POST', '/tasks', { title: 'Northwind handover', projectId: MICO.id, columnId: cols[0]?.id, dueDate: TODAY, isMilestone: true });
  check('a milestone due today', ms.status === 201, short(ms.body));
  const b = await call(admin, 'POST', '/admin/buildings', { companies: 'all', name: 'Contoso HQ', timeZone: TZ });
  const r = await call(admin, 'POST', '/admin/rooms', { buildingId: b.body?.data?.id, name: 'Fabrikam room', capacity: 8 });
  // 21:00–22:00 Muscat today — or, later in the evening (a time that has passed can't be booked), the next 5 minutes
  // that are at least 10 minutes away, for half an hour (still today: the script waits after 23:15).
  const startMs = Math.max(Date.parse(at(17)), Math.ceil((Date.now() + 10 * 60_000) / 300_000) * 300_000);
  const endMs = startMs === Date.parse(at(17)) ? Date.parse(at(18)) : startMs + 30 * 60_000;
  const hhmm = (ms) => new Date(ms + MUSCAT_MS).toISOString().slice(11, 16);
  const book = await call(omar, 'POST', '/room-bookings', { roomId: r.body?.data?.id, startAt: new Date(startMs).toISOString(), endAt: new Date(endMs).toISOString(), title: 'Acme supplier call' });
  check(`omar books a room ${hhmm(startMs)}–${hhmm(endMs)} today`, book.status === 201 && dayKey(new Date(startMs)) === TODAY, short(book.body));
  const lay = (await call(omar, 'GET', `/calendar/layers?from=${TODAY}&to=${plusDays(TODAY, 1)}`)).body?.data;
  check('omar’s layers: 2 events, the milestone, both project dates, his booking', lay?.events?.length === 2 && lay.milestones.some((m) => m.title === 'Northwind handover') && lay.projectDates.filter((d) => d.projectId === MICO.id).length === 2 && lay.bookings.some((x) => x.title === 'Acme supplier call') && lay.canAddEvents === true, short(lay));
  const ml = (await call(mariam, 'GET', `/calendar/layers?from=${TODAY}&to=${plusDays(TODAY, 1)}`)).body?.data;
  check('mariam’s layers: the company event only — not MICO’s event, milestone, dates or omar’s booking', ml?.events?.length === 1 && ml.events[0].id === ids.audit && !ml.milestones.some((m) => m.projectId === MICO.id) && !ml.projectDates.some((d) => d.projectId === MICO.id) && ml.bookings.length === 0 && ml.canAddEvents === false, short(ml));
  const al = (await call(admin, 'GET', `/calendar/layers?from=${TODAY}&to=${plusDays(TODAY, 1)}`)).body?.data;
  check('admin sees both events but not omar’s booking', al?.events?.length === 2 && al.bookings.length === 0, short(al));
  await call(admin, 'PUT', '/system-settings/rooms.enabled', { value: false });
  const off = (await call(omar, 'GET', `/calendar/layers?from=${TODAY}&to=${TODAY}`)).body?.data;
  check('rooms switched off site-wide → no bookings on the Calendar', Array.isArray(off?.bookings) && off.bookings.length === 0, short(off));
  await call(admin, 'PUT', '/system-settings/rooms.enabled', { value: true });
});

await block('Calendar links: friendly answers, internal addresses never read', async () => {
  const before = stub.log.length;
  const t1 = await call(omar, 'POST', '/users/me/calendar-links/test', { url: `${STUB}/missing.ics` });
  check('a missing calendar → NOT_FOUND', t1.body?.data?.ok === false && t1.body.data.problem === 'NOT_FOUND', short(t1.body));
  const t2 = await call(omar, 'POST', '/users/me/calendar-links/test', { url: `${STUB}/page.html` });
  check('a web page → NOT_ICAL', t2.body?.data?.problem === 'NOT_ICAL', short(t2.body));
  const read = stub.log.length - before;
  const t3 = await call(omar, 'POST', '/users/me/calendar-links/test', { url: 'https://169.254.169.254/latest/meta-data.ics' });
  check('the cloud metadata address → NOT_ALLOWED', t3.body?.data?.problem === 'NOT_ALLOWED', short(t3.body));
  const t4 = await call(omar, 'POST', '/users/me/calendar-links/test', { url: 'https://10.20.30.40/cal.ics' });
  check('an internal address → NOT_ALLOWED', t4.body?.data?.problem === 'NOT_ALLOWED', short(t4.body));
  const t5 = await call(omar, 'POST', '/users/me/calendar-links/test', { url: 'http://calendar.example.com/cal.ics' });
  check('plain http to the internet → BAD_LINK (https only)', t5.body?.data?.problem === 'BAD_LINK', short(t5.body));
  const t6 = await call(omar, 'POST', '/users/me/calendar-links/test', { url: 'file:///C:/Windows/win.ini' });
  check('a file address → BAD_LINK', t6.body?.data?.problem === 'BAD_LINK', short(t6.body));
  check('only the two stand-in reads reached the stand-in, with no cookie or sign-in', read === 2 && stub.log.length - before === 2 && stub.log.every((l) => !l.cookie && !l.authorization), short(stub.log));
});

// ─────────────────────────────────────────── the browser ───────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function fresh() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', timezoneId: TZ });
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
const layer = (page, kind, name) => page.locator(`[data-layer="${kind}"]${name ? `[title*="${name}"]` : ''}`);
const seen = async (page, kind, name) => (await layer(page, kind, name).count()) > 0;
async function toView(page, label) {
  await page.getByRole('button', { name: label, exact: true }).first().click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(400);
}
async function showMenu(page) {
  const button = page.locator('button[aria-controls="calendar-show"]');
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  return page.locator('#calendar-show');
}
async function toggle(page, label, on) {
  const menu = await showMenu(page);
  const box = menu.getByLabel(label, { exact: true });
  if ((await box.isChecked()) !== on) await box.click();
  await sleep(500);
}
const closeMenu = (page) => page.keyboard.press('Escape').then(() => sleep(200));

const o = await fresh();
await block('omar: Month, Week and Agenda', async () => {
  await signIn(o.page, 'omar');
  await o.page.goto(`${BASE}/calendar`);
  await until(() => seen(o.page, 'event', 'Northwind site visit'), { timeout: 30000 });
  await toView(o.page, 'Month');
  await until(() => seen(o.page, 'event', 'Northwind site visit'));
  check('Month: the project event', await seen(o.page, 'event', 'Northwind site visit'));
  check('Month: the company event', await seen(o.page, 'event', 'Contoso ISO audit'));
  check('Month: the project’s start', await seen(o.page, 'start', 'MICO360 Platform'));
  check('Month: my booking', await seen(o.page, 'booking', 'Acme supplier call'));
  check('Month: the milestone isn’t repeated while its task shows', !(await seen(o.page, 'milestone', 'Northwind handover')));
  const menu = await showMenu(o.page);
  for (const label of ['Important events', 'Milestones & project dates', 'My room bookings']) check(`Show menu: “${label}”`, (await menu.getByLabel(label, { exact: true }).count()) === 1);
  check('Show menu: no “My other calendars” before a link is added', (await menu.getByLabel('My other calendars', { exact: true }).count()) === 0);
  await toggle(o.page, 'Tasks', false);
  check('Tasks off → the milestone shows as a milestone', await until(() => seen(o.page, 'milestone', 'Northwind handover'), { timeout: 5000 }));
  await toggle(o.page, 'Important events', false);
  check('Important events off → gone', await until(async () => !(await seen(o.page, 'event')), { timeout: 5000 }));
  check('… and the button counts what’s hidden', /Show \(\d+ of \d+\)/.test((await o.page.locator('button[aria-controls="calendar-show"]').textContent()) ?? ''));
  await toggle(o.page, 'Milestones & project dates', false);
  check('Milestones & project dates off → gone', await until(async () => !(await seen(o.page, 'milestone')) && !(await seen(o.page, 'start')), { timeout: 5000 }));
  await toggle(o.page, 'My room bookings', false);
  check('My room bookings off → gone', await until(async () => !(await seen(o.page, 'booking')), { timeout: 5000 }));
  const saved = (await call(omar, 'GET', '/calendar/preferences')).body?.data?.show;
  check('the choices are saved for omar', saved?.events === false && saved.milestones === false && saved.bookings === false, short(saved));
  for (const label of ['Important events', 'Milestones & project dates', 'My room bookings']) await toggle(o.page, label, true);
  await closeMenu(o.page);
  check('… all back on', await until(() => seen(o.page, 'event', 'Northwind site visit').then((x) => x && seen(o.page, 'milestone', 'Northwind handover')), { timeout: 5000 }));
  await shot(o.page, '01-month-layers');
  await toggle(o.page, 'Tasks', true);
  await closeMenu(o.page);

  await toView(o.page, 'Week');
  check('Week: the all-day project event', await until(() => seen(o.page, 'event', 'Northwind site visit')));
  check('Week: the timed company event', await seen(o.page, 'event', 'Contoso ISO audit'));
  check('Week: my booking', await seen(o.page, 'booking', 'Acme supplier call'));
  check('Week: the project’s start', await seen(o.page, 'start', 'MICO360 Platform'));
  await shot(o.page, '02-week-layers');

  await toView(o.page, 'Agenda');
  check('Agenda: the project event', await until(() => seen(o.page, 'event', 'Northwind site visit')));
  check('Agenda: the company event', await seen(o.page, 'event', 'Contoso ISO audit'));
  check('Agenda: my booking', await seen(o.page, 'booking', 'Acme supplier call'));
  check('Agenda: start and target dates', (await seen(o.page, 'start', 'MICO360 Platform')) && (await seen(o.page, 'end', 'MICO360 Platform')));
  await shot(o.page, '03-agenda-layers');

  await layer(o.page, 'event', 'Contoso ISO audit').first().click();
  const dlg = o.page.getByRole('dialog');
  await dlg.waitFor({ timeout: 5000 });
  const text = (await dlg.textContent()) ?? '';
  check('opening the company event shows its details', /Contoso ISO audit/.test(text) && /Audit/.test(text));
  check('… with no Edit or Delete for omar', (await dlg.getByRole('button', { name: 'Edit', exact: true }).count()) === 0 && (await dlg.getByRole('button', { name: 'Delete', exact: true }).count()) === 0);
  await o.page.keyboard.press('Escape');
});

await block('omar: New event from the Calendar, then Delete with a confirm', async () => {
  await o.page.getByRole('button', { name: 'New event', exact: true }).first().click();
  const dlg = o.page.getByRole('dialog');
  await dlg.waitFor({ timeout: 5000 });
  await dlg.getByLabel('Title').fill('Fabrikam permit deadline');
  await dlg.getByLabel('Type').selectOption('DEADLINE');
  await dlg.getByLabel('For').selectOption(`p:${MICO.id}`);
  await shot(o.page, '04-new-event-dialog');
  await dlg.getByRole('button', { name: 'Add event' }).click();
  check('the new event shows on the Calendar', await until(() => seen(o.page, 'event', 'Fabrikam permit deadline')));
  await layer(o.page, 'event', 'Fabrikam permit deadline').first().click();
  const view = o.page.getByRole('dialog');
  await view.getByRole('button', { name: 'Delete', exact: true }).click();
  const confirm = o.page.getByRole('alertdialog');
  check('Delete asks first', await until(() => confirm.isVisible()));
  await confirm.getByRole('button', { name: 'Delete event' }).click();
  check('… and the event is gone', await until(async () => !(await seen(o.page, 'event', 'Fabrikam permit deadline'))));
  const logs = JSON.stringify((await call(admin, 'GET', '/audit-logs?module=calendar')).body ?? {});
  check('the deletion is in the audit log', logs.includes('calendar_event.deleted'));
});

await block('omar: paste his calendar link in My settings', async () => {
  await o.page.goto(`${BASE}/settings#calendar-links`);
  await o.page.getByRole('button', { name: 'Add a calendar', exact: true }).click({ timeout: 20000 });
  await o.page.getByLabel(/^Name/).fill('Acme personal');
  await o.page.getByLabel('Private iCal address').fill(`${STUB}/acme-personal.ics`);
  await o.page.getByRole('button', { name: 'Test', exact: true }).click();
  check('Test → “It works: N events found.”', await until(() => o.page.getByText(/It works: \d+ events found\./).isVisible()));
  await o.page.getByRole('button', { name: 'Add calendar', exact: true }).click();
  check('Add → listed with its events read', await until(() => o.page.getByText(/\d+ events · read/).first().isVisible()));
  const page = (await o.page.content()) ?? '';
  check('the full link isn’t shown again (host only)', !page.includes('/acme-personal.ics'));
  await shot(o.page, '05-settings-calendar-links');
  const list = (await call(omar, 'GET', '/users/me/calendar-links')).body?.data ?? [];
  check('the API never returns the link either', list.length === 1 && !JSON.stringify(list).includes('acme-personal.ics'), short(list));
  ids.link = list[0]?.id;
});

await block('omar sees his own calendar; nobody else does', async () => {
  await o.page.goto(`${BASE}/calendar`);
  await toView(o.page, 'Week');
  check('Week: the stand-in’s event, today', await until(() => seen(o.page, 'external', 'Dentist (stub)'), { timeout: 20000 }));
  const menu = await showMenu(o.page);
  check('Show menu now offers “My other calendars”', (await menu.getByLabel('My other calendars', { exact: true }).count()) === 1);
  await closeMenu(o.page);
  await shot(o.page, '06-week-with-own-calendar');
  await layer(o.page, 'external', 'Dentist (stub)').first().click();
  const dlg = o.page.getByRole('dialog');
  check('opening it: “Only you see this.”', await until(() => dlg.getByText(/Only you see this/).isVisible()));
  await o.page.keyboard.press('Escape');
  await toggle(o.page, 'My other calendars', false);
  check('My other calendars off → gone', await until(async () => !(await seen(o.page, 'external')), { timeout: 5000 }));
  await toggle(o.page, 'My other calendars', true);
  await closeMenu(o.page);
  for (const [s, who] of [[admin, 'admin'], [hana, 'hana'], [mariam, 'mariam']]) {
    const l = (await call(s, 'GET', `/calendar/layers?from=${TODAY}&to=${plusDays(TODAY, 1)}`)).body?.data;
    check(`${who} never gets omar’s calendar`, Array.isArray(l?.external) && l.external.length === 0, short(l?.external));
  }
  const team = await call(admin, 'GET', `/calendar?from=${TODAY}&to=${TODAY}&team=true`);
  check('the Team view doesn’t carry it', !JSON.stringify(team.body ?? {}).includes('Dentist'));
});

await block('mariam (employee): sees what she may, adds nothing', async () => {
  const m = await fresh();
  await signIn(m.page, 'mariam');
  await m.page.goto(`${BASE}/calendar`);
  await toView(m.page, 'Week');
  check('the company event', await until(() => seen(m.page, 'event', 'Contoso ISO audit'), { timeout: 20000 }));
  check('not MICO’s event', !(await seen(m.page, 'event', 'Northwind site visit')));
  check('not omar’s calendar or booking', !(await seen(m.page, 'external')) && !(await seen(m.page, 'booking')));
  check('no New event button', (await m.page.getByRole('button', { name: 'New event', exact: true }).count()) === 0);
  await shot(m.page, '07-employee-week');
  await m.context.close();
});

await block('Arabic', async () => {
  await call(omar, 'PUT', '/users/me/preferences', { locale: 'ar' });
  await o.page.goto(`${BASE}/calendar`);
  await until(async () => (await o.page.evaluate(() => document.documentElement.dir)) === 'rtl', { timeout: 20000 });
  check('right to left', (await o.page.evaluate(() => document.documentElement.dir)) === 'rtl');
  check('“New event” in Arabic', await until(() => o.page.getByRole('button', { name: 'حدث جديد', exact: true }).first().isVisible()));
  check('the events still show', await until(() => seen(o.page, 'event', 'Northwind site visit')));
  const menu = await showMenu(o.page);
  check('Show menu in Arabic', (await menu.getByLabel('الأحداث المهمة', { exact: true }).count()) === 1 && (await menu.getByLabel('تقويماتي الأخرى', { exact: true }).count()) === 1);
  await closeMenu(o.page);
  await layer(o.page, 'event', 'Northwind site visit').first().click();
  check('the event’s kind in Arabic', await until(() => o.page.getByRole('dialog').getByText('زيارة موقع').first().isVisible()));
  await shot(o.page, '08-arabic-event');
  await o.page.keyboard.press('Escape');
  await o.page.goto(`${BASE}/settings#calendar-links`);
  check('My settings → Your other calendars in Arabic', await until(() => o.page.getByText('تقويماتك الأخرى').first().isVisible(), { timeout: 20000 }));
  await call(omar, 'PUT', '/users/me/preferences', { locale: 'en' });
});

await block('Removing the link removes its events', async () => {
  const del = await call(omar, 'DELETE', `/users/me/calendar-links/${ids.link}`);
  check('Remove → 204', del.status === 204, short(del.body));
  const l = (await call(omar, 'GET', `/calendar/layers?from=${TODAY}&to=${plusDays(TODAY, 1)}`)).body?.data;
  check('its events are gone', Array.isArray(l?.external) && l.external.length === 0, short(l?.external));
});

check('no page errors', errors.length === 0, errors.join(' | '));
await o.context.close();
await browser.close();
await stub.close();
console.log(`\n${pass} passed, ${fail} failed (${n} checks)`);
process.exit(fail ? 1 : 0);
