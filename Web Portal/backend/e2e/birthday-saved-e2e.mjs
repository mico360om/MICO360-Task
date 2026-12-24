/* global process, console, fetch, document, window */
// A birthday that was filled in is never lost (owner, 24 Dec 2026: "some users filled but still it's not showing"), in a
// real Chrome on a local server that serves the built website: My settings left without Save, Edit user's "Save changes",
// the guide closed with a half-typed year, "I'd rather not say"; and the Manager's "Show my projects only" in Edit user.
//   node "Web Portal/backend/e2e/birthday-saved-e2e.mjs" --base http://localhost:4750 --db mysql://…
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, f) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : f);
const BASE = arg('base', 'http://localhost:4750');
const OUT = 'C:/mico-dev/tmp/bds-screens';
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
const axeIn = async (page, name) => {
  await page.waitForTimeout(600);
  await page.evaluate(AXE);
  const v = await page.evaluate(() => window.axe.run(document.querySelector('[role=alertdialog]'), { runOnly: ['wcag2a', 'wcag2aa'] }).then((r) => r.violations.map((x) => `${x.id}: ${x.nodes[0].failureSummary.slice(0, 200)}`)));
  check(`${name}: no accessibility problems`, v.length === 0, v);
};
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end && !(v = await fn().catch(() => null))) await new Promise((r) => setTimeout(r, 250)); return v; };
const saved = async (u) => { const r = await prisma.user.findUniqueOrThrow({ where: { username: u } }); return r.birthMonth ? `${r.birthDay}/${r.birthMonth}${r.birthYear ? `/${r.birthYear}` : ''}` : ''; };
const wait = (u, want) => until(async () => (await saved(u)) === want);
const people = ['yusuf', 'omar', 'mariam'];
await prisma.user.updateMany({ where: { username: { in: people } }, data: { birthDay: null, birthMonth: null, birthYear: null, birthdayDeclined: false, birthdayShared: true } });
const admin = await login('admin');
const own = {}; for (const u of people) { own[u] = await login(u); await call(own[u], 'PUT', '/users/me/preferences', { locale: 'en' }); }
const pick = async (root, d, m, y) => { await root.locator('select[id$="-day"]').selectOption(String(d)); await root.locator('select[id$="-month"]').selectOption(String(m)); if (y) await root.locator('input[id$="-year"]').pressSequentially(y); };

// 1. My settings: chosen, then another page without pressing Save.
let page = await open('yusuf');
await page.goto(`${BASE}/settings#birthday`);
const mine = () => page.locator('[data-birthday-settings]');
await mine().waitFor();
await pick(mine(), 14, 3);
await page.getByRole('link', { name: 'Dashboard' }).first().click();
check('My settings: a birthday chosen is saved when the page is left without Save', await wait('yusuf', '14/3'), await saved('yusuf'));
await page.goto(`${BASE}/settings#birthday`);
await mine().waitFor();
await mine().locator('input[id$="-year"]').pressSequentially('1990');
check('… the year is added to it by itself', await wait('yusuf', '14/3/1990'), await saved('yusuf'));
await mine().locator('input[id$="-year"]').fill('19');
await page.waitForTimeout(1800);
check('… a half-typed year never loses the date', (await saved('yusuf')).startsWith('14/3'), await saved('yusuf'));
await mine().locator('input[id$="-year"]').fill('');
await pick(mine(), 29, 2, '1991');
check('… 29 February with a year without one: said at once', await mine().getByText('29 February 1991 isn’t a real date.').isVisible());
check('… and the day and month are saved all the same', await wait('yusuf', '29/2'), await saved('yusuf'));
await mine().locator('input[id$="-year"]').fill('');
await pick(mine(), 14, 3);
await wait('yusuf', '14/3');
await mine().locator('select[id$="-day"]').selectOption('15');
await page.goto('about:blank'); // gone at once, as a closed tab
check('… the site left at once after a change (another address, the tab closed): it is sent', await wait('yusuf', '15/3'), await saved('yusuf'));
await prisma.user.updateMany({ where: { username: 'yusuf' }, data: { birthDay: 14 } });
page = await open('yusuf');
await page.goto(`${BASE}/settings#birthday`);
await mine().waitFor();
await axe(page, 'My settings');
await mine().scrollIntoViewIfNeeded();
await page.screenshot({ path: `${OUT}/settings.png` });

// 2. Edit user: "Save changes" saves the birthday too.
const a = await open('admin');
const edit = async (name) => {
  await a.goto(`${BASE}/admin/users`);
  await a.getByRole('searchbox').or(a.getByPlaceholder(/search/i)).last().fill(name);
  await a.getByRole('button', { name: new RegExp(`(manage|edit).*${name}|^manage$|^edit$`, 'i') }).first().click();
  const box = a.locator('[data-person-birthday]');
  await box.waitFor();
  return box;
};
let box = await edit('yusuf');
check('Edit user shows what the person saved', (await box.locator('select[id$="-day"]').inputValue()) === '14' && (await box.locator('select[id$="-month"]').inputValue()) === '3');
box = await edit('omar');
check('a person without one: it says so, not "Colleagues are told"', (await box.innerText()).includes('No birthday saved for this person yet.') && !(await box.innerText()).includes('Colleagues are told on their birthday'), await box.innerText());
await box.scrollIntoViewIfNeeded();
await a.screenshot({ path: `${OUT}/edit-empty.png` });
await pick(box, 5, 7);
check('Edit user says there is something unsaved', await until(async () => await a.getByText('Unsaved changes').isVisible(), 2000));
await a.getByRole('button', { name: /^Save changes/ }).click();
check('Edit user: "Save changes" saves the birthday too', await wait('omar', '5/7'), await saved('omar'));
box = await edit('omar');
await pick(box, 5, 7, '99');
await a.getByRole('button', { name: /^Save changes/ }).click();
await a.waitForTimeout(800);
check('… a wrong year is said, and the window stays open', await box.isVisible() && /between 1900/.test(await box.innerText()));
await a.keyboard.press('Escape');
const ask = a.getByRole('alertdialog', { name: 'Discard your changes?' });
check('… closing it then asks first', await until(async () => await ask.isVisible(), 4000));
await axeIn(a, 'the question');
await a.screenshot({ path: `${OUT}/edit-discard.png` });
await ask.getByRole('button', { name: /Keep editing/ }).click();
check('… and “Keep editing” keeps what was typed', (await box.locator('input[id$="-year"]').inputValue()) === '99');

// 3. The guide: a half-typed year, then closed.
const g = await open('mariam');
await g.goto(`${BASE}/settings`);
await g.evaluate(() => window.scrollTo(0, 0));
await g.locator('[data-missing="birthday"], button:has-text("Birthday")').first().click();
const step = g.locator('[data-step-panel="birthday"]');
await step.waitFor({ timeout: 10000 });
await pick(step, 9, 11, '19');
await g.locator('[data-guide-later]').click();
check('the guide: closed with a half-typed year, the day and month are saved', await wait('mariam', '9/11'), await saved('mariam'));

// 3b. A date typed in the guide before this version and never saved: saved at the next visit.
await prisma.user.updateMany({ where: { username: 'mariam' }, data: { birthDay: null, birthMonth: null, birthYear: null } });
await g.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: 'mico360.u.' + own.mariam.user.id + '.profile-draft.birthday', v: JSON.stringify({ month: 8, day: 21, year: '19' }) });
await g.goto(`${BASE}/dashboard`);
check('a birthday typed before and never saved is saved by itself', await wait('mariam', '21/8'), await saved('mariam'));

// 3c. Who may change someone else's.
check('an employee can’t change another person’s birthday (403)', (await call(own.omar, 'PUT', `/users/${own.mariam.user.id}/birthday`, { month: 1, day: 1 })).status === 403);

// 4. "I'd rather not say" is said to the administrator.
await prisma.user.updateMany({ where: { username: 'mariam' }, data: { birthDay: null, birthMonth: null, birthYear: null, birthdayDeclined: true } });
box = await edit('mariam');
check('"I’d rather not say" is shown in Edit user', /rather not say|prefer/i.test(await box.innerText()), await box.innerText());
await box.scrollIntoViewIfNeeded();
await a.screenshot({ path: `${OUT}/edit-declined.png` });

// 5. "Show my projects only" for a Manager, by the administrator.
const role = await prisma.role.upsert({ where: { name: 'MANAGER' }, update: {}, create: { name: 'MANAGER' } });
const yusuf = await prisma.user.findUniqueOrThrow({ where: { username: 'yusuf' } });
await prisma.userRole.deleteMany({ where: { userId: yusuf.id } });
await prisma.userRole.create({ data: { userId: yusuf.id, roleId: role.id } });
await edit('yusuf');
const sw = a.getByRole('dialog').getByRole('switch', { name: /Show my projects only|projects only/i });
check('Edit user of a Manager has "Show my projects only"', (await sw.count()) === 1);
await sw.click();
await a.getByRole('button', { name: /^Save changes/ }).click();
check('… and it is saved', await until(async () => (await prisma.user.findUniqueOrThrow({ where: { id: yusuf.id } })).myProjectsOnly === true));

// 6. Arabic on a phone.
await call(own.omar, 'PUT', '/users/me/preferences', { locale: 'ar' });
const phone = await open('omar', { viewport: { width: 390, height: 844 } });
await phone.goto(`${BASE}/settings#birthday`);
await phone.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 8000 }).catch(() => {});
await phone.locator('[data-birthday-settings]').scrollIntoViewIfNeeded();
await axe(phone, 'phone, Arabic');
await phone.screenshot({ path: `${OUT}/phone.png` });
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
await prisma.$disconnect();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
