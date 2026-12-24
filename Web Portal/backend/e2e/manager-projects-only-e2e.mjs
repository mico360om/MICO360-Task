/* global process, console, fetch, document, window */
// "Show my projects only" for a company Manager (owner, 24 Dec 2026), in a real Chrome on a local server that serves
// the built website: Settings → Projects, the Projects page's tick, an administrator's Manage account; Arabic, a phone.
//   node "Web Portal/backend/e2e/manager-projects-only-e2e.mjs" --base http://localhost:4750 --db mysql://…
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, f) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : f);
const BASE = arg('base', 'http://localhost:4750');
const OUT = 'C:/mico-dev/tmp/mpo-screens';
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs').href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const need = createRequire(path.resolve(here, '../package.json'));
const { PrismaClient } = need('@prisma/client');
const { PrismaMariaDb } = need('@prisma/adapter-mariadb');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(arg('db')) });
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${pass + fail}. ${name}${!ok ? ` — ${String(detail).slice(0, 400)}` : ''}`); };
const call = async (s, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { ...(s ? { authorization: `Bearer ${s.accessToken}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const login = async (identifier) => { const s = (await call(null, 'POST', '/auth/login', { identifier, password: PASSWORD, acceptTerms: true })).json.data; await call(s, 'POST', '/users/me/profile-setup/shown', {}); return s; };

// yusuf becomes a Manager of the main company, on the team of exactly one of its projects.
const yusuf = await prisma.user.findUniqueOrThrow({ where: { username: 'yusuf' } });
const role = await prisma.role.upsert({ where: { name: 'MANAGER' }, update: {}, create: { name: 'MANAGER' } });
await prisma.userRole.deleteMany({ where: { userId: yusuf.id } });
await prisma.userRole.create({ data: { userId: yusuf.id, roleId: role.id } });
const admin = await login('admin');
const code = `CT${Date.now().toString(36).slice(-5).toUpperCase()}`;
await prisma.project.updateMany({ where: { name: 'Contoso handover' }, data: { deletedAt: new Date() } }); // an earlier run's
const extra = (await call(admin, 'POST', '/projects', { name: 'Contoso handover', code })).json;
if (!extra?.data?.id) throw new Error(JSON.stringify(extra));
const boss = await login('yusuf');
await call(boss, 'PUT', '/users/me/preferences', { myProjectsOnly: false, locale: 'en' });
const list = async (s = boss) => (await call(s, 'GET', '/projects')).json.data.map((p) => p.name).sort();
const all = await list();
check('off: the Manager lists projects they only lead', all.includes('Contoso handover'), all);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const open = async (who, opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/login`);
  await page.getByLabel(/email or username/i).first().fill(who);
  await page.locator('input[type=password]').fill(PASSWORD);
  const terms = page.getByRole('checkbox', { name: /agree|terms/i });
  if (await terms.count()) await terms.first().check();
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
};
const axe = async (page, name) => {
  await page.waitForTimeout(600); // the page's entrance has ended
  await page.evaluate(AXE);
  const v = await page.evaluate(() => window.axe.run(document.querySelector('main') ?? document, { runOnly: ['wcag2a', 'wcag2aa'] }).then((r) => r.violations.map((x) => `${x.id}: ${x.nodes[0].html.slice(0, 200)} ${x.nodes[0].failureSummary.slice(0, 150)}`)));
  check(`${name}: no accessibility problems`, v.length === 0, v);
  check(`${name}: nothing wider than the screen`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
};
const page = await open('yusuf');
await page.goto(`${BASE}/settings#my-projects`);
const sw = page.getByRole('switch', { name: 'Show my projects only' });
await sw.waitFor();
check('Settings shows the Manager the switch, off', (await sw.getAttribute('aria-checked')) === 'false');
const saved = page.waitForResponse((x) => x.url().endsWith('/users/me/preferences') && x.request().method() === 'PUT');
await sw.click();
await saved;
await page.waitForFunction(() => [...document.querySelectorAll('[role=switch]')].some((e) => e.getAttribute('aria-label') === 'Show my projects only' && e.getAttribute('aria-checked') === 'true'));
const mine = await list();
check('on: a project they only lead leaves their lists', !mine.includes('Contoso handover') && mine.length < all.length, mine);
await axe(page, 'Settings');
await page.screenshot({ path: `${OUT}/settings.png` });
await page.goto(`${BASE}/projects`);
await page.getByText('Showing only your projects').waitFor();
const tick = page.getByRole('checkbox', { name: 'Only my projects' });
await page.locator('[role=status], main').getByText(/^([0-9]+ projects? ·|No projects$)/).first().waitFor({ timeout: 20000 }); // the list is read
check('the Projects page says so, ticked', await tick.isChecked());
check('…and leaves the other project out', (await page.getByText('Contoso handover').count()) === 0);
await page.screenshot({ path: `${OUT}/projects-on.png` });
await axe(page, 'Projects');
await page.goto(`${BASE}/projects/${extra.data.id}`);
await page.getByText('Contoso handover').first().waitFor();
check('the project still opens by its link', true);
await page.goto(`${BASE}/projects`);
await tick.waitFor();
const unsaved = page.waitForResponse((x) => x.url().endsWith('/users/me/preferences') && x.request().method() === 'PUT');
await tick.click();
await unsaved;
await page.getByText('Contoso handover').first().waitFor();
check('unticked: every project is back, saved on the server', JSON.stringify(await list()) === JSON.stringify(all));

const a = await open('admin');
await a.goto(`${BASE}/admin/users`);
await a.getByRole('searchbox').or(a.getByPlaceholder(/search/i)).last().fill('yusuf');
await a.getByRole('button', { name: /(manage|edit).*yusuf|^manage$|^edit$/i }).first().click();
const dialog = a.getByRole('dialog');
const theirs = dialog.getByRole('switch', { name: 'Show my projects only' });
await theirs.waitFor({ timeout: 15000 });
check('Edit user of a Manager: the switch is there, off, and speaks of “they”', (await theirs.getAttribute('aria-checked')) === 'false' && (await dialog.innerText()).includes('they own, manage or are on the team of'));
await theirs.scrollIntoViewIfNeeded();
await a.screenshot({ path: `${OUT}/edit-user.png` });
await theirs.click();
await dialog.getByRole('button', { name: /^Save changes/ }).click();
await dialog.waitFor({ state: 'detached', timeout: 15000 });
check('… saved with Save changes: their lists change', (await list()).length === mine.length, await list());
await call(boss, 'PUT', '/users/me/preferences', { myProjectsOnly: false });
check('an administrator may set it for them', (await call(admin, 'PUT', `/users/${yusuf.id}`, { myProjectsOnly: true })).status === 200 && (await list()).length === mine.length);
await call(boss, 'PUT', '/users/me/preferences', { myProjectsOnly: false, locale: 'ar' });
const phone = await open('yusuf', { viewport: { width: 390, height: 844 } });
await phone.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 8000 }).catch(() => {});
await phone.goto(`${BASE}/settings#my-projects`);
await phone.locator('#my-projects-hint').waitFor();
await phone.waitForTimeout(800);
await phone.locator('#my-projects-hint').scrollIntoViewIfNeeded();
await axe(phone, 'phone');
check('phone: in Arabic, right to left', (await phone.evaluate(() => document.documentElement.dir)) === 'rtl');
await phone.screenshot({ path: `${OUT}/phone.png` });
const hana = await prisma.user.findFirst({ where: { roles: { every: { role: { name: 'EMPLOYEE' } }, some: {} }, status: 'ACTIVE' } });
const emp = await login(hana.username);
check('an employee is still refused', (await call(emp, 'PUT', '/users/me/preferences', { myProjectsOnly: true })).status === 403);
check('a Manager is still refused the admin pages', (await call(boss, 'GET', '/users')).status === 403);
await call(boss, 'PUT', '/users/me/preferences', { myProjectsOnly: true });
check('a Manager changes their own setting', (await prisma.user.findUniqueOrThrow({ where: { id: yusuf.id } })).myProjectsOnly === true);
const refused = [];
for (const [p, body] of [[`/users/${hana.id}`, { myProjectsOnly: true }], [`/users/${yusuf.id}`, { myProjectsOnly: false }], [`/users/${yusuf.id}`, { roleNames: ['ADMIN'] }], [`/users/${hana.id}/birthday`, { month: 1, day: 1 }]]) refused.push((await call(boss, 'PUT', p, body)).status);
check('… but nobody else’s, nor their own account, role or another’s birthday through the administrator’s address (403)', refused.every((x) => x === 403), refused);
await call(boss, 'PUT', '/users/me/preferences', { roleNames: ['ADMIN'], locale: 'ar' });
await call(boss, 'PATCH', '/users/me', { firstName: yusuf.firstName, roleNames: ['ADMIN'], myProjectsOnly: false });
const now = await prisma.user.findUniqueOrThrow({ where: { id: yusuf.id }, include: { roles: { include: { role: true } } } });
check('… a role sent along with their own changes is never taken', now.roles.map((r) => r.role.name).join() === 'MANAGER', now.roles.map((r) => r.role.name));
await call(boss, 'PUT', '/users/me/preferences', { myProjectsOnly: false });
check('no page errors', errors.length === 0, errors.join(' | '));
await call(boss, 'PUT', '/users/me/preferences', { locale: 'en' });
await browser.close();
await prisma.$disconnect();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
