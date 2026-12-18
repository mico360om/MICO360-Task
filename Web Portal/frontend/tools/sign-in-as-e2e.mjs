/* global process, console, fetch, setTimeout, document, window, localStorage, sessionStorage, getComputedStyle */
// Sign in as (owner, 12 Dec 2026), end to end in a real Chrome against a local server: an administrator starts
// "Sign in as" from User & Profile Management (the confirm words), the red bar on the page (who, time left, the
// page moved down below it, a phone-sized screen too), acting as the person (saved as theirs, with the
// administrator in actedById), what can't be done meanwhile, "Back to my account" (the end in the Audit log, the
// Audit log page's "Admin X as User Y"), "(by Admin X)" for administrators only, and the hour running out (a
// short lifetime: the server started with IMPERSONATION_SECONDS=45).
//
//   node "Web Portal/frontend/tools/sign-in-as-e2e.mjs" --base http://localhost:4591 \
//        --db mysql://mico:mico@127.0.0.1:3391/signas_e2e [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with
//   `prisma/seed.ts` (admin, omar, sara…), with ADMIN_TWO_STEP=off (no email code in this check) and
//   IMPERSONATION_SECONDS=45.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Output (screens): SIGN_IN_AS_E2E_OUT, default C:/mico-dev/tmp/signas-e2e/out.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4591').replace(/\/+$/, '');
const DB_URL = arg('db', process.env.SIGN_IN_AS_E2E_DB || 'mysql://mico:mico@127.0.0.1:3391/signas_e2e');
const OUT = path.resolve(process.env.SIGN_IN_AS_E2E_OUT || 'C:/mico-dev/tmp/signas-e2e/out');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);

const SEED = path.resolve(here, '../../backend/prisma/seed.ts');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(SEED, 'utf8'))[1];

const backendRequire = createRequire(path.resolve(here, '../../backend/package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const { PrismaMariaDb } = backendRequire('@prisma/adapter-mariadb'); // Prisma 7: a driver adapter (MariaDB and MySQL 8)
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });

let pass = 0;
let fail = 0;
const check = (n, name, ok, detail = '') => {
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
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 300) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 10000, every = 200 } = {}) {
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
async function api(who, method, p, body) {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { authorization: `Bearer ${who.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: r.status, json };
}

const admin = await prisma.user.findFirst({ where: { username: 'admin' } });
const omar = await prisma.user.findFirst({ where: { username: 'omar' } });
const sara = await prisma.user.findFirst({ where: { username: 'sara' } });
if (!admin || !omar || !sara) throw new Error('Seeded people admin / omar / sara not found');
const omarName = `${omar.firstName} ${omar.lastName}`.trim();
const saraName = `${sara.firstName} ${sara.lastName}`.trim();
const adminName = `${admin.firstName} ${admin.lastName}`.trim();
// A task Omar works on (assigned to him).
const omarTask = await prisma.task.findFirst({ where: { deletedAt: null, assignees: { some: { userId: omar.id } } } });
if (!omarTask) throw new Error('No task assigned to omar in the seed');
const startedAt = new Date();

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const shot = (pg, name) => pg.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false }).catch(() => {});
async function signIn(pg, who) {
  await pg.goto(`${BASE}/login`);
  await pg.locator('#identifier').waitFor();
  await pg.fill('#identifier', who);
  await pg.fill('#password', PASSWORD);
  await pg.getByRole('button', { name: 'Sign in', exact: true }).click();
  await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
}
const heldUserId = (pg) => pg.evaluate(() => JSON.parse(localStorage.getItem('mico360.user') || sessionStorage.getItem('mico360.user') || 'null')?.id ?? null);
const heldToken = (pg) => pg.evaluate(() => localStorage.getItem('mico360.accessToken') || sessionStorage.getItem('mico360.accessToken'));
const bar = (pg) => pg.getByRole('region', { name: 'Signed in as someone else' });

async function startFromUsersPage(pg, person) {
  await pg.goto(`${BASE}/admin/users`);
  const btn = pg.locator(`[data-sign-in-as="${person.id}"]`).first();
  await btn.waitFor({ timeout: 20000 });
  await btn.click();
  return pg.getByRole('alertdialog');
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
const page = await ctx.newPage();

await block('Start from User & Profile Management', async () => {
  await signIn(page, 'admin@mico360.test');
  await page.goto(`${BASE}/admin/users`);
  const self = page.locator(`[data-sign-in-as="${admin.id}"]`).first();
  await self.waitFor({ timeout: 20000 });
  check(1, 'no Sign in as on your own row (greyed)', await self.isDisabled());
  const dlg = await startFromUsersPage(page, omar);
  await dlg.waitFor();
  const words = (await dlg.innerText()).replace(/\s+/g, ' ');
  check(2, 'the confirm words', words.includes(`Sign in as ${omarName}?`) && words.includes('You’ll see and do everything as them. Everything you do is recorded under your name. Ends after 1 hour.'), words);
  await shot(page, 'a-confirm');
  await dlg.getByRole('button', { name: /^Sign in as / }).click();
  await page.waitForURL((u) => u.pathname === '/', { timeout: 20000 });
  check(3, 'the page opens as the person', (await until(async () => ((await heldUserId(page)) === omar.id ? true : null))) === true);
});

await block('The red bar', async () => {
  const b = bar(page);
  await b.waitFor({ timeout: 10000 });
  const text = (await b.innerText()).replace(/\s+/g, ' ');
  check(4, 'who, and that everything is recorded', text.includes(`You are signed in as ${omarName} (@omar). Everything you do is recorded.`), text);
  check(5, 'the time left (45-second test lifetime)', /less than a minute left|\d+ min left/.test(text), text);
  check(6, 'Back to my account', await b.getByRole('button', { name: 'Back to my account' }).isVisible());
  await page.locator('[data-app-header]').waitFor({ timeout: 15000 });
  const layout = await page.evaluate(() => {
    const barEl = document.querySelector('[data-impersonation-bar]');
    const header = document.querySelector('[data-app-header]');
    return { bar: barEl?.getBoundingClientRect().bottom ?? 0, headerTop: header?.getBoundingClientRect().top ?? -1, pad: parseFloat(getComputedStyle(document.body).paddingTop) };
  });
  check(7, 'the page moves down below the bar (nothing hidden)', layout.pad >= layout.bar - 1 && layout.headerTop >= layout.bar - 1, JSON.stringify(layout));
  await shot(page, 'b-bar');
});

let omarComment = null;
await block('Acting as the person', async () => {
  const token = await heldToken(page);
  const as = { accessToken: token };
  const c = await api(as, 'POST', `/tasks/${omarTask.id}/comments`, { body: 'Checked on site with Acme (signed in as).' });
  check(8, 'a comment is saved', c.status === 201 || c.status === 200, `${c.status} ${JSON.stringify(c.json)?.slice(0, 200)}`);
  omarComment = await prisma.comment.findFirst({ where: { taskId: omarTask.id, body: { contains: 'Checked on site with Acme' } } });
  check(9, 'saved as the person, with the administrator in actedById', omarComment?.userId === omar.id && omarComment?.actedById === admin.id, JSON.stringify(omarComment && { userId: omarComment.userId, actedById: omarComment.actedById }));
  const acts = await prisma.activity.findMany({ where: { taskId: omarTask.id, createdAt: { gte: startedAt } } });
  check(10, 'the task history line carries the administrator', acts.length > 0 && acts.every((a) => a.userId === omar.id && a.actedById === admin.id), JSON.stringify(acts.map((a) => [a.action, a.actedById])));
  const exp = await api(as, 'GET', '/users/me/export');
  const expRow = await until(async () => prisma.auditLog.findFirst({ where: { createdAt: { gte: startedAt }, action: 'user.data_exported' } }));
  check('10b', 'an audited action: the Audit log row is the person’s, with actedById the administrator', exp.status === 200 && expRow?.userId === omar.id && expRow?.actedById === admin.id, `${exp.status} ${JSON.stringify(expRow && { userId: expRow.userId, actedById: expRow.actedById })}`);
  const pw = await api(as, 'POST', '/users/me/password', { currentPassword: PASSWORD, newPassword: 'Another1!pass' });
  check(11, 'changing their password: 403 “Not allowed while signed in as someone else.”', pw.status === 403 && pw.json?.error?.message === 'Not allowed while signed in as someone else.', `${pw.status} ${JSON.stringify(pw.json)}`);
  const dev = await api(as, 'GET', '/users/me/devices');
  check(12, 'their devices: 403', dev.status === 403);
  const again = await api(as, 'POST', `/admin/users/${sara.id}/impersonate`, { refreshToken: 'x' });
  check(13, 'Sign in as again from inside: 403', again.status === 403);
  // Final test (19 Dec 2026): My settings shows one category at a time since 1.41 (My settings v2); the note and the
  // password controls are under Security, so open that category (as a person does from the menu).
  await page.goto(`${BASE}/settings#security`);
  await page.getByText('You’re signed in as someone else').waitFor({ timeout: 10000 });
  check(14, 'Settings: no Change password or two-step while signed in as them', (await page.getByRole('link', { name: 'Change password' }).count()) === 0);
});

await block('(by Admin X): administrators only', async () => {
  const own = await login('omar');
  const mine = await api(own, 'GET', `/tasks/${omarTask.id}/activity`);
  const rows = Array.isArray(mine.json?.data) ? mine.json.data : [];
  check(15, 'the person never sees who really did it', rows.length > 0 && rows.every((r) => !('actedBy' in r) && !('actedById' in r)), JSON.stringify(rows[0]));
  const adm = await login('admin@mico360.test');
  const theirs = await api(adm, 'GET', `/tasks/${omarTask.id}/activity`);
  const arows = Array.isArray(theirs.json?.data) ? theirs.json.data : [];
  check(16, 'an administrator sees “by” the administrator', arows.some((r) => r.actedBy?.id === admin.id && r.actedBy?.name === adminName), JSON.stringify(arows[0]));
});

await block('Back to my account', async () => {
  await bar(page).getByRole('button', { name: 'Back to my account' }).click();
  await page.waitForURL((u) => u.pathname === '/admin/users', { timeout: 20000 });
  check(17, 'back in the administrator’s own account', (await until(async () => ((await heldUserId(page)) === admin.id ? true : null))) === true);
  check(18, 'the bar is gone', (await bar(page).count()) === 0);
  check(19, 'says so once', await page.getByRole('status').filter({ hasText: 'You’re back in your own account.' }).first().isVisible());
  const logs = await prisma.auditLog.findMany({ where: { createdAt: { gte: startedAt }, action: { in: ['user.impersonate.start', 'user.impersonate.end'] } }, orderBy: { createdAt: 'asc' } });
  check(20, 'start and end in the Audit log, by the administrator', logs.length === 2 && logs.every((l) => l.userId === admin.id && l.entityId === omar.id) && logs[1].action === 'user.impersonate.end', JSON.stringify(logs.map((l) => [l.action, l.userId])));
  const after = await api({ accessToken: await heldToken(page) }, 'GET', '/users/me/devices');
  check(21, 'the administrator’s own session works fully again', after.status === 200, String(after.status));
  await page.goto(`${BASE}/admin/audit`);
  const cell = page.locator('[data-acted-by]').first();
  await cell.waitFor({ timeout: 15000 });
  const who = (await cell.innerText()).replace(/\s+/g, ' ');
  check(22, 'the Audit log page: “Admin X as User Y”', who === `${adminName} as ${omarName}`, who);
  await shot(page, 'c-audit');
});

await block('The hour runs out (45 s test lifetime) — on a phone-sized screen', async () => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await phone.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
  const pg = await phone.newPage();
  await signIn(pg, 'admin@mico360.test');
  const dlg = await startFromUsersPage(pg, sara);
  await dlg.getByRole('button', { name: /^Sign in as / }).click();
  await pg.waitForURL((u) => u.pathname === '/', { timeout: 20000 });
  await bar(pg).waitFor({ timeout: 10000 });
  await pg.locator('[data-app-header]').waitFor({ timeout: 15000 });
  const m = await pg.evaluate(() => {
    const b = document.querySelector('[data-impersonation-bar]').getBoundingClientRect();
    const el = document.querySelector('[data-impersonation-bar] button');
    const btn = el.getBoundingClientRect();
    // Phone app (15 Dec 2026): on a phone a control keeps its drawn size; its tap target is a 44px ::after box.
    const after = parseFloat(getComputedStyle(el, '::after').height) || 0;
    const top = document.querySelector('[data-app-header]')?.getBoundingClientRect();
    return { barBottom: b.bottom, barWidth: b.width, vw: window.innerWidth, btnH: Math.max(btn.height, after), headerTop: top?.top ?? -1, scrollW: document.documentElement.scrollWidth };
  });
  check(23, 'phone: the bar fits the width, the page starts below it', m.barWidth <= m.vw && m.scrollW <= m.vw + 1 && m.headerTop >= m.barBottom - 1, JSON.stringify(m));
  check(24, 'phone: Back to my account is a 44px target', m.btnH >= 43.5, String(m.btnH));
  await shot(pg, 'd-phone-bar');
  const back = await until(async () => ((await heldUserId(pg)) === admin.id ? true : null), { timeout: 75000, every: 1000 });
  check(25, 'when the time is up: back in the administrator’s account by itself', back === true);
  const notice = await until(async () => ((await pg.getByRole('status').filter({ hasText: `Your hour signed in as ${saraName} has ended` }).count()) > 0 ? true : null), { timeout: 15000 });
  check(26, 'with a notice saying so', notice === true);
  const end = await until(async () => prisma.auditLog.findFirst({ where: { createdAt: { gte: startedAt }, action: 'user.impersonate.end', entityId: sara.id } }), { timeout: 10000 });
  check(27, 'the end is in the Audit log (time up)', !!end && JSON.stringify(end.newValue ?? end.oldValue ?? {}).includes('time-up'), JSON.stringify(end?.newValue));
  await shot(pg, 'e-time-up');
  await phone.close();
});

await browser.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
