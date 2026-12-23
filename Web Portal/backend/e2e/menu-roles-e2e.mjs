/* global process, console, fetch, document, window, localStorage */
// The menus, role by role (owner, 21 Dec 2026), in a real Chrome against a local server that serves the built website:
// each kind of person's left menu is exactly theirs; every link in it opens a page they may use (no "for
// administrators" page, no refused request); pages outside it are refused politely; the search offers the same pages;
// the account menu says the right role; the phone's More menu and the tablet's icon rail hold the same pages; Arabic,
// light and dark, no accessibility problems, nothing wider than the screen.
//
//   node "Web Portal/backend/e2e/menu-roles-e2e.mjs" --base http://localhost:4750 --db mysql://…
//
// - A database seeded with prisma/seed.ts (two of its people are given a role here).
// - Playwright: PLAYWRIGHT_MODULE; Chrome: the installed one. Screens: MENU_E2E_OUT. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4750').replace(/\/+$/, '');
const DB_URL = arg('db');
const OUT = path.resolve(process.env.MENU_E2E_OUT || 'C:/mico-dev/tmp/menu/screens');
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs').href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const backendRequire = createRequire(path.resolve(here, '../package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const { PrismaMariaDb } = backendRequire('@prisma/adapter-mariadb');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${pass + fail}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 600)}` : ''}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD, acceptChallenge: true }) });
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`sign-in as ${identifier} failed (${r.status})`);
  const s = body.data;
  await call(s, 'POST', '/users/me/profile-setup/shown', {});
  return s;
}
const call = async (s, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { authorization: `Bearer ${s.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};

// ── people ──
await prisma.user.update({ where: { username: 'yusuf' }, data: { appreciationManager: true, trainingManager: true } });
await prisma.user.update({ where: { username: 'mariam' }, data: { language: 'ar' } }).catch(() => null);
const EVERYONE = [
  ['Workspace', ['Dashboard', 'My Tasks', 'My Action Items', 'Bookmarks', 'Starred']],
  ['Projects', ['Projects', 'Kanban Board', 'Calendar', 'Timeline', 'Workload', 'Templates']],
  ['Meetings', ['Meetings', 'Rooms']],
  ['People', ['Departments', 'My performance', 'Learning Hub']],
  ['Communication', ['Chat', 'MICO AI', 'Notifications', 'Activity']],
];
const ADMIN = ['User Management', 'Third Party', 'Clients', 'Guest contacts', 'Celebrations', 'Birthdays', 'Appreciations', 'Reporting', 'Management', 'Reports', 'Monthly reports', 'Management reports', 'Monthly reports setup', 'Meeting rooms', 'Manage rooms', 'Room approvals', 'AI Management', 'System Usage', 'Backups', 'System Settings'];
const ROLES = [
  { who: 'nadia', title: 'employee', label: 'Employee', extra: [] },
  { who: 'omar', title: 'project manager', label: 'Employee', extra: [['Manage', ['Management']]] },
  { who: 'yusuf', title: 'appreciation manager', label: 'Employee', extra: [['Manage', ['Appreciations']]] },
  { who: 'hana', title: 'company Manager', label: 'Manager', extra: [['Manage', ['Reporting', 'Management', 'Reports', 'Room approvals', 'Automatic rules', 'Birthdays']]] },
  { who: 'admin', title: 'administrator', label: 'Administrator', extra: [['Admin', ADMIN]] },
];
const CLOSED = ['/admin/users', '/admin/settings', '/admin/ai', '/admin/audit', '/admin/clients', '/admin/birthdays', '/admin/room-approvals', '/admin/settings/rules', '/reports'];
const REFUSED = /This page is for administrators|Manager View is on — turn it off/;

const browser = await chromium.launch({ channel: 'chrome', headless: true });
async function open(session, { width = 1440, height = 900, scheme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, hasTouch: width < 1024, serviceWorkers: 'block', bypassCSP: true });
  await ctx.addInitScript((s) => {
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
  }, session);
  const page = await ctx.newPage();
  page.refused = [];
  page.errors = [];
  page.on('response', (r) => { if (r.url().includes('/api/') && [403, 500].includes(r.status())) page.refused.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  page.on('pageerror', (e) => page.errors.push(String(e).slice(0, 200)));
  await page.goto(`${BASE}/dashboard`);
  await page.waitForSelector('h1');
  await page.waitForLoadState('networkidle').catch(() => {});
  return page;
}
/** The menu on screen, small groups opened: [[section, [names]]], and its links. */
const readMenu = async (page, root = '#main-menu') => {
  const closed = page.locator(`${root} [data-subgroup] > button[aria-expanded="false"]`);
  while (await closed.count()) await closed.first().click();
  return page.evaluate((sel) => {
    const out = [];
    const links = [];
    for (const list of document.querySelectorAll(`${sel} .overflow-y-auto > .flex.flex-col`)) {
      const title = list.previousElementSibling?.textContent ?? '';
      const names = [...list.querySelectorAll('a, button')].map((e) => (e.querySelector('.truncate')?.textContent ?? e.textContent).trim());
      out.push([title, names]);
      for (const a of list.querySelectorAll('a')) links.push({ name: (a.querySelector('.truncate')?.textContent ?? a.textContent).trim(), href: a.getAttribute('href') });
    }
    return { out, links };
  }, root);
};
const axe = async (page, sel) => {
  await page.addScriptTag({ content: AXE });
  return page.evaluate(async (s) => (await window.axe.run(document.querySelector(s))).violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 140)}`), sel);
};
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function role({ who, title, label, extra }) {
  const session = await login(who);
  const page = await open(session);
  await page.waitForTimeout(600);
  const menu = await readMenu(page);
  const want = [...EVERYONE, ...extra];
  check(`${title}: the menu is exactly theirs`, same(menu.out, want), JSON.stringify(menu.out));
  check(`${title}: no page twice`, new Set(menu.links.map((l) => l.href)).size === menu.links.length);
  await page.screenshot({ path: path.join(OUT, `${who}-1440.png`) });
  // Every link opens a page they may use.
  for (const l of menu.links) {
    page.refused.length = 0;
    page.errors.length = 0;
    await readMenu(page);
    await page.locator(`#main-menu a[href="${l.href}"]`).click();
    // The old page stays on screen until the new one is ready: wait for the menu to mark it.
    await page.waitForSelector(`#main-menu a[href="${l.href}"][aria-current="page"]`, { timeout: 8000 }).catch(() => {});
    await page.waitForSelector('main h1', { timeout: 10000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    const text = await page.locator('main').innerText().catch(() => '');
    const at = await page.evaluate(() => window.location.pathname);
    const marked = await page.locator('#main-menu a[aria-current="page"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    check(`${title}: ${l.name} opens`, at.startsWith(l.href) && !REFUSED.test(text) && text.trim().length > 0 && page.refused.length === 0 && page.errors.length === 0, JSON.stringify({ at, refused: page.refused, errors: page.errors, text: text.slice(0, 120) }));
    check(`${title}: ${l.name} is marked in the menu, alone`, same(marked, [l.href]), JSON.stringify(marked));
  }
  // Admin pages that are not in their menu are refused, never broken.
  const mine = new Set(menu.links.map((l) => l.href));
  for (const p of CLOSED.filter((x) => !mine.has(x) && who !== 'admin')) {
    await page.goto(`${BASE}${p}`);
    const ok = await page.getByText('This page is for administrators').first().waitFor({ timeout: 8000 }).then(() => true, () => false);
    check(`${title}: ${p} says it is for administrators`, ok);
  }
  // The search offers what the menu has.
  await page.goto(`${BASE}/dashboard`);
  await page.waitForSelector('h1');
  await page.waitForLoadState('networkidle').catch(() => {});
  for (const [q, href] of [['Meetings', '/meetings'], ['Learning Hub', '/training'], ['My performance', '/performance'], ['Birthdays', '/admin/birthdays'], ['Automatic rules', '/admin/settings/rules'], ['Guest contacts', '/admin/guests']]) {
    await page.keyboard.press('Control+k');
    await page.keyboard.type(q);
    await page.waitForTimeout(400);
    const found = await page.locator('button[data-active]').filter({ hasText: new RegExp(`^${q}$`) }).count();
    const should = mine.has(href) || (who === 'admin' && href.startsWith('/admin/'));
    check(`${title}: the search ${should ? 'offers' : 'does not offer'} ${q}`, should ? found > 0 : found === 0, `found ${found}`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Account menu' }).click();
  const account = await page.getByRole('menu').innerText();
  check(`${title}: the account menu says ${label}`, account.toUpperCase().includes(label.toUpperCase()), account.slice(0, 160));
  await page.context().close();

  // The phone's More menu has the same pages.
  const phone = await open(session, { width: 390, height: 844 });
  await phone.locator('[data-bottom-tabs] button').click();
  await phone.waitForSelector('[role="dialog"] .overflow-y-auto');
  await phone.waitForTimeout(500);
  const more = await readMenu(phone, '[role="dialog"]');
  check(`${title}: the phone’s More menu is the same`, same(more.out, want), JSON.stringify(more.out));
  check(`${title}: phone — nothing wider than the screen`, (await wide(phone)) <= 0);
  await phone.screenshot({ path: path.join(OUT, `${who}-390.png`) });
  const bad = await axe(phone, '[role="dialog"]');
  check(`${title}: phone menu — no accessibility problems`, bad.length === 0, bad.join(' | '));
  await phone.context().close();

  // The tablet's rail: the same pages, the last group behind one icon.
  const tab = await open(session, { width: 820, height: 1180 });
  await tab.waitForTimeout(400);
  const direct = await tab.locator('#main-menu .overflow-y-auto a').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  const group = tab.locator('#main-menu [data-flyout]');
  let inside = [];
  if (await group.count()) {
    await group.last().click();
    await tab.waitForSelector('[role="menu"]');
    inside = await tab.locator('[role="menu"] a[role="menuitem"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    await tab.screenshot({ path: path.join(OUT, `${who}-820.png`) });
    for (const sub of await tab.locator('[role="menu"] [data-submenu]').all()) {
      await sub.click();
      await tab.waitForTimeout(80);
      inside.push(...(await tab.locator('[role="menu"] a[role="menuitem"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')))));
    }
  }
  const all = new Set([...direct, ...inside]);
  check(`${title}: the tablet’s rail reaches the same pages`, same([...all].sort(), [...mine].sort()), JSON.stringify([...all]));
  await tab.context().close();
}

await Promise.all(ROLES.slice(0, 3).map((r) => role(r).catch((e) => check(`${r.title}: ran to the end`, false, e.message))));
await Promise.all(ROLES.slice(3).map((r) => role(r).catch((e) => check(`${r.title}: ran to the end`, false, e.message))));

// ── Manager View ──
{
  const s = await login('admin');
  await call(s, 'PUT', '/users/me/manager-view', { on: true }).then((r) => check('Manager View turned on', r.status === 200, JSON.stringify(r)));
  const page = await open(s);
  await page.waitForTimeout(800);
  const menu = await readMenu(page);
  const manage = menu.out.find(([t]) => t === 'Manage')?.[1] ?? [];
  check('Manager View: no Admin group, Management and Reports in Manage, no Birthdays', !menu.out.some(([t]) => t === 'Admin') && manage.includes('Management') && manage.includes('Reports') && !manage.includes('Birthdays'), JSON.stringify(menu.out));
  for (const l of menu.links.filter((x) => /management|report/.test(x.href))) {
    page.refused.length = 0;
    await page.locator(`#main-menu a[href="${l.href}"]`).click();
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    const text = await page.locator('main').innerText();
    check(`Manager View: ${l.name} opens`, !REFUSED.test(text) && page.refused.length === 0, `${page.refused} ${text.slice(0, 100)}`);
  }
  await page.goto(`${BASE}/rooms`);
  await page.waitForSelector('h1');
  await page.waitForLoadState('networkidle').catch(() => {});
  check('Manager View: Rooms has no link to the closed Manage rooms page', (await page.locator('main a[href="/admin/rooms"]').count()) === 0);
  await page.screenshot({ path: path.join(OUT, 'manager-view-1440.png') });
  await page.context().close();
  await call(s, 'PUT', '/users/me/manager-view', { on: false });
}

// ── Arabic, dark, short window ──
await Promise.all([['hana', 'light'], ['admin', 'dark']].map(async ([who, scheme]) => {
  const s = await login(who);
  await call(s, 'PUT', '/users/me/preferences', { locale: 'ar' });
  const page = await open(s, { height: 768, scheme });
  await page.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
  const menu = await readMenu(page);
  const words = menu.out.flat(2).filter((w) => w !== 'MICO AI'); // the product's own name
  check(`Arabic (${who}): right to left, every word Arabic`, (await page.evaluate(() => document.documentElement.dir)) === 'rtl' && words.every((w) => /[؀-ۿ]/.test(w)), words.filter((w) => !/[؀-ۿ]/.test(w)).join(', '));
  check(`Arabic (${who}): no two pages with the same name`, new Set(menu.links.map((l) => l.name)).size === menu.links.length, JSON.stringify(menu.links.map((l) => l.name)));
  check(`Arabic (${who}): no section named like a page of another section`, !menu.out.some(([t]) => t && menu.out.some(([o, names]) => o !== t && names.includes(t))), JSON.stringify(menu.out));
  const bad = await axe(page, '#main-menu');
  check(`Arabic (${who}, ${scheme}): no accessibility problems in the menu`, bad.length === 0, bad.join(' | '));
  check(`Arabic (${who}): nothing wider than the screen`, (await wide(page)) <= 0);
  await page.screenshot({ path: path.join(OUT, `${who}-ar-${scheme}.png`) });
  await page.context().close();
}));

await browser.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed. Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
