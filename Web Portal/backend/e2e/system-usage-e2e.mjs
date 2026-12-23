/* global process, console, fetch, document, window, FormData, Blob */
// System Usage & Storage (23 Dec 2026) end to end, in a real Chrome against a local server: an administrator opens
// Admin → System Usage and sees the hosting space, the growth chart and where the space goes (module, company, person)
// with the server's own numbers; the filters ask again and say what is shown; the plan size is saved, the bar and the
// message follow it, and crossing 80% then 90% sends administrators one bell notice and one email each; an employee
// can't read it. Then every width in English and Arabic, light and dark: direction, no sideways scroll, axe, screens.
//
//   node "Web Portal/backend/e2e/system-usage-e2e.mjs" --base http://localhost:4700 --db mysql://… --mail <outbox dir>
//
// - The server serves the built website and the API on --base, seeded with prisma/seed.ts, EMAIL_OUTBOX_DIR = --mail,
//   and SYSTEM_USAGE_SWEEP_MS=20000 (so the count that sends the warnings runs every 20 s, not every 6 h).
// - Screens: USAGE_E2E_OUT, default C:/mico-dev/tmp/usage/shots. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4700').replace(/\/+$/, '');
const DB_URL = arg('db', 'mysql://mico:mico@127.0.0.1:3594/rel_usage');
const MAIL = path.resolve(arg('mail', 'C:/mico-dev/tmp/rel/srv-usage/mail'));
const OUT = path.resolve(process.env.USAGE_E2E_OUT || 'C:/mico-dev/tmp/usage/shots');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const backendRequire = createRequire(path.resolve(here, '../package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const { PrismaMariaDb } = backendRequire('@prisma/adapter-mariadb');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });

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
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 500) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD, acceptChallenge: true }) });
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in as ${identifier} failed (${r.status})`);
  return body.data;
}
const api = async (session, method, p, body) => {
  const isForm = body instanceof FormData;
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { authorization: `Bearer ${session.accessToken}`, ...(body && !isForm ? { 'content-type': 'application/json' } : {}) }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: r.status, body: json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};
const KB = 1024;
const GB = 1024 ** 3;

// ─────────────────────────────────────────── set-up ──────────────────────────────
const admin = await login('admin');
const sara = await login('sara');
const omar = await login('omar');
// "Complete your profile" opens by itself once for each account: have it done with, so it never covers this page.
for (const s of [admin, sara, omar]) await api(s, 'POST', '/users/me/profile-setup/shown', {});
const setLocale = (session, locale) => api(session, 'PUT', '/users/me/preferences', { locale });
await setLocale(admin, 'en');
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const project = must(await api(admin, 'POST', '/projects', { name: `Contoso storage ${stamp}`, code: `SU${stamp}`, color: '#1E5A8B', status: 'ACTIVE' }), 'project');
must(await api(admin, 'POST', `/projects/${project.id}/members`, { userIds: [sara.user.id, omar.user.id] }), 'team');
const columns = must(await api(admin, 'GET', `/projects/${project.id}/columns`), 'columns').filter((c) => c.enabled !== false).sort((a, b) => a.position - b.position);
const task = must(await api(admin, 'POST', '/tasks', { title: `Storage drawings ${stamp}`, projectId: project.id, columnId: columns[0].id, assigneeIds: [sara.user.id, omar.user.id] }), 'task');
const upload = async (session, name, bytes) => {
  const form = new FormData();
  form.append('file', new Blob([Buffer.alloc(bytes, 'a')], { type: 'text/plain' }), name);
  return must(await api(session, 'POST', `/tasks/${task.id}/attachments`, form), `upload ${name}`);
};
await upload(sara, `site-notes-${stamp}.txt`, 300 * KB);
await upload(omar, `pump-log-${stamp}.txt`, 120 * KB);
await upload(admin, `handover-${stamp}.txt`, 50 * KB);
// A day a week ago, so the growth chart has two points (today's row is the server's own count).
const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
await prisma.storageUsageDay.deleteMany({ where: { day: { lt: new Date().toISOString().slice(0, 10) } } });
await prisma.storageUsageDay.create({ data: { day: weekAgo, filesBytes: 0n, databaseBytes: 5_000_000n, backupsBytes: 0n, applicationBytes: 500_000_000n, totalBytes: 505_000_000n } });
must(await api(admin, 'PUT', '/system-usage/plan', { planGb: null }), 'clear the plan');
const usage = async (q = '') => must(await api(admin, 'GET', `/system-usage${q}`), 'usage');
// Wait until the day's own row exists (the first count runs 20 s after the start).
let seen = await usage();
for (let i = 0; i < 60 && (seen.history.length < 2 || seen.totals.filesBytes < 470 * KB); i++) { await sleep(2000); seen = await usage(); }

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
async function contextFor(session, { width = 1440, height = 900, lang = 'en', theme = 'light', phone = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', bypassCSP: true, colorScheme: theme, serviceWorkers: 'block', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(({ s, l, th }) => {
    if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
    localStorage.setItem('mico360.theme', th);
    localStorage.setItem('mico360.lang', l);
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
    sessionStorage.setItem('e2e.ready', '1');
  }, { s: session, l: lang, th: theme });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
const open = async (page) => {
  await page.goto(`${BASE}/admin/system-usage`);
  await page.locator('[data-system-usage-page] [data-usage-total]').waitFor({ timeout: 30000 });
};
async function axeCheck(page, name) {
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async () => (await window.axe.run(document.querySelector('main') ?? document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.slice(0, 3).map((q) => `${q.target} ${q.failureSummary?.slice(0, 140)}`).join(' ; ')}`));
  check(`${name}: no accessibility problems (axe)`, v.length === 0, v.join(' | '));
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const region = (page, name) => page.getByRole('region', { name, exact: true });

const main = await contextFor(admin);
const page = main.page;

await block('The page, with the server’s own numbers', async () => {
  await page.goto(`${BASE}/dashboard`);
  const link = page.getByRole('link', { name: 'System Usage', exact: true });
  await link.first().waitFor({ timeout: 30000 });
  check('Admin menu has System Usage', (await link.count()) >= 1);
  await link.first().click();
  await page.locator('[data-usage-total]').waitFor({ timeout: 30000 });
  check('it opens /admin/system-usage', page.url().endsWith('/admin/system-usage'));
  check('the title is System Usage', (await page.getByRole('heading', { level: 1 }).innerText()).trim() === 'System Usage');
  const d = await usage();
  const space = region(page, 'Hosting space');
  check('no plan size yet: no bar, and it asks for the plan size', (await space.getByRole('progressbar').count()) === 0 && /Type your hosting plan/.test(await space.locator('[data-usage-message]').innerText()));
  const parts = await space.getByRole('list', { name: 'What the space is used by' }).getByRole('listitem').allInnerTexts();
  check('four parts: Files, Database, Backups, Application', parts.length === 4 && ['Files', 'Database', 'Backups', 'Application'].every((w, i) => parts[i].startsWith(w)), parts.join(' / '));
  check('the files part counts the three uploads (at least 470 KB)', d.totals.filesBytes >= 470 * KB, String(d.totals.filesBytes));
  check('the total is the four parts added up', d.totals.totalBytes === d.totals.filesBytes + d.totals.databaseBytes + d.totals.backupsBytes + d.totals.applicationBytes);
  const growth = region(page, 'Growth');
  check('the growth chart is drawn from two days', (await growth.getByRole('img').count()) === 1 && d.history.length >= 2, `history ${d.history.length}`);
  check('it says how much a week', /a week/.test(await growth.innerText()), (await growth.innerText()).slice(0, 120));
  const where = region(page, 'Where the space goes');
  const tasksRow = where.locator('[data-module="tasks"]');
  check('Tasks holds 470 KB', /470 KB/.test(await tasksRow.innerText()), await tasksRow.innerText());
  const mods = await where.getByRole('list', { name: 'Space by module' }).getByRole('listitem').evaluateAll((els) => els.map((e) => e.getAttribute('data-module')));
  check('modules in the server’s order, the biggest first', JSON.stringify(mods) === JSON.stringify(d.modules.map((m) => m.module)) && d.modules.every((m, i) => i === 0 || d.modules[i - 1].bytes >= m.bytes), mods.join(','));
  check('the database and the application are listed when no filter is on', mods.includes('database') && mods.includes('application'));
  const people = where.getByRole('table', { name: 'Space by person' });
  const rows = await people.locator('tbody tr').allInnerTexts();
  const named = rows.filter((r) => !/System files/.test(r));
  check('three people, the biggest first: 300, 120, 50 KB', named.length === 3 && /300 KB/.test(named[0]) && /120 KB/.test(named[1]) && /50 KB/.test(named[2]), rows.join(' / '));
  check('the built-in Learning Hub files are listed as system files, not as a person', rows.length === d.users.length && d.users.filter((u) => u.id === null).length <= 1);
  const comp = await where.getByRole('table', { name: 'Space by company' }).locator('tbody tr').allInnerTexts();
  check('the three people’s company holds their 470 KB', d.companies.some((c) => c.id && c.bytes === 470 * KB) && comp.length === d.companies.length, comp.join(' / '));
  check('the note says the page can’t see processor or memory', /processor or memory/.test(await page.locator('[data-usage-footnote]').innerText()));
  await shot(page, '01-page');
});

await block('Filters', async () => {
  const where = region(page, 'Where the space goes');
  const asked = page.waitForResponse((r) => r.url().includes('/system-usage?') && r.url().includes(`userId=${sara.user.id}`), { timeout: 15000 });
  await page.getByLabel('Person', { exact: true }).selectOption(sara.user.id);
  await asked;
  const note = page.locator('[data-usage-filtered]');
  await note.waitFor({ timeout: 10000 });
  check('by person: 300 KB in 1 file', /300 KB in 1 file/.test(await note.innerText()), await note.innerText());
  const mods = await where.locator('[data-module]').evaluateAll((els) => els.map((e) => e.getAttribute('data-module')));
  check('only Tasks is left; database and application are left out', JSON.stringify(mods) === '["tasks"]', mods.join(','));
  check('one person in the table', (await where.getByRole('table', { name: 'Space by person' }).locator('tbody tr').count()) === 1);
  await shot(page, '02-filtered');
  await page.getByLabel('Module', { exact: true }).selectOption('chat');
  await page.getByText('No files match these filters.').waitFor({ timeout: 10000 });
  check('a module with no files says so', true);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await note.waitFor({ state: 'detached', timeout: 10000 });
  check('Clear filters brings everything back', (await where.locator('[data-module]').count()) >= 3 && (await page.getByLabel('Person', { exact: true }).inputValue()) === '');
  await page.getByLabel('Module', { exact: true }).selectOption('tasks');
  await note.waitFor({ timeout: 10000 });
  check('by module: 470 KB in 3 files', /470 KB in 3 files/.test(await note.innerText()), await note.innerText());
  await page.getByRole('button', { name: 'Clear filters' }).click();
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('From', { exact: true }).fill(tomorrow);
  await page.getByText('No files match these filters.').waitFor({ timeout: 10000 });
  check('from tomorrow: nothing yet', true);
  await page.getByLabel('To', { exact: true }).fill(weekAgo);
  await page.getByText('The last day is before the first day.').waitFor({ timeout: 10000 });
  check('dates the wrong way round are said, not sent', true);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  const d = await usage(`?companyId=none`);
  check('the API answers "no company" too', d.filtered === true && Array.isArray(d.modules));
});

const mailCount = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL, { recursive: true }).filter((f) => /\.(json|eml|html|txt)$/i.test(String(f))).length : 0);
const mailText = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL, { recursive: true }).filter((f) => fs.statSync(path.join(MAIL, String(f))).isFile()).map((f) => fs.readFileSync(path.join(MAIL, String(f)), 'utf8')).join('\n') : '');
const spaceNotices = async () => (must(await api(admin, 'GET', '/notifications?limit=100'), 'notices') ?? []).filter((x) => x.type === 'STORAGE_SPACE');

await block('Plan size, the bar, and the 80% / 90% warnings', async () => {
  const d = await usage();
  const space = region(page, 'Hosting space');
  const box = page.getByLabel('Hosting plan storage (GB)');
  await box.fill('0');
  await page.getByRole('button', { name: 'Save plan size' }).click();
  await page.getByText('Type the size in GB, more than 0.').waitFor({ timeout: 5000 });
  check('0 is refused on the page', true);
  // A plan that makes the space about 84% full.
  const plan80 = Math.round((d.totals.totalBytes / GB / 0.84) * 1000) / 1000;
  const before = (await spaceNotices()).length;
  await box.fill(String(plan80));
  await page.getByRole('button', { name: 'Save plan size' }).click();
  await page.getByText('Plan size saved.').waitFor({ timeout: 10000 });
  const bar = space.getByRole('progressbar', { name: 'Hosting space used' });
  await bar.waitFor({ timeout: 10000 });
  const now = Number(await bar.getAttribute('aria-valuenow'));
  check('the bar shows 80–89% in the warning colour', now >= 80 && now < 90 && (await bar.getAttribute('data-level')) === 'warn', `${now} ${await bar.getAttribute('data-level')}`);
  check('the message says to plan ahead', /Plan ahead/.test(await space.locator('[data-usage-message]').innerText()));
  check('it says how much is left', / left/.test(await space.locator('[data-usage-total]').innerText()), await space.locator('[data-usage-total]').innerText());
  await shot(page, '03-warn');
  let notices = [];
  for (let i = 0; i < 30; i++) { notices = await spaceNotices(); if (notices.length > before) break; await sleep(2000); }
  check('administrators get one bell notice at 80%', notices.length === before + 1, `${notices.length - before}`);
  check('it reads "Hosting space is 8x% full" and opens the page', /Hosting space is 8\d% full/.test(notices[0]?.title ?? '') && notices[0]?.entityType === 'system-usage', JSON.stringify(notices[0] ?? {}).slice(0, 200));
  await sleep(3000);
  check('and one email in the test mailbox', /Hosting space is 8\d% full/.test(mailText()), `files ${mailCount()}`);
  await sleep(25000);
  check('the next count doesn’t send it again', (await spaceNotices()).length === before + 1);
  // Now about 94% full.
  const plan90 = Math.round((d.totals.totalBytes / GB / 0.94) * 1000) / 1000;
  await box.fill(String(plan90));
  await page.getByRole('button', { name: 'Save plan size' }).click();
  await page.getByText('Plan size saved.').waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('[role="progressbar"][data-level="full"]'), null, { timeout: 10000 });
  check('at 90% the bar turns to the danger colour and says uploads will stop', /uploads and backups stop/.test(await space.locator('[data-usage-message]').innerText()));
  await shot(page, '04-full');
  for (let i = 0; i < 30; i++) { notices = await spaceNotices(); if (notices.length > before + 1) break; await sleep(2000); }
  check('a second notice at 90%', notices.length === before + 2 && /Hosting space is 9\d% full/.test(notices[0]?.title ?? ''), notices.map((x) => x.title).join(' | '));
  // Smaller than what is used: over the plan.
  const over = Math.round((d.totals.totalBytes / GB / 1.5) * 1000) / 1000;
  await box.fill(String(over));
  await page.getByRole('button', { name: 'Save plan size' }).click();
  await page.getByText(/over the plan/).waitFor({ timeout: 10000 });
  check('over the plan: the bar stays at 100 and says how much is over', (await bar.getAttribute('aria-valuenow')) === '100');
  check('the bell’s notice opens System Usage', await (async () => {
    await page.goto(`${BASE}/notifications`);
    const item = page.getByText(/Hosting space is \d+% full/).first();
    await item.waitFor({ timeout: 20000 });
    await item.click();
    await page.waitForURL(/\/admin\/system-usage/, { timeout: 15000 }).catch(() => {});
    return page.url().includes('/admin/system-usage');
  })(), page.url());
});

await block('Who may see it', async () => {
  for (const [who, s] of [['an employee', omar], ['a project manager', sara]]) {
    check(`${who} can’t read the numbers (403)`, (await api(s, 'GET', '/system-usage')).status === 403);
    check(`${who} can’t change the plan size (403)`, (await api(s, 'PUT', '/system-usage/plan', { planGb: 5 })).status === 403);
  }
  const c = await contextFor(omar);
  await c.page.goto(`${BASE}/admin/system-usage`);
  await c.page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  check('an employee who types the address doesn’t get the page', (await c.page.locator('[data-system-usage-page]').count()) === 0, c.page.url());
  check('and has no System Usage in the menu', (await c.page.getByRole('link', { name: 'System Usage', exact: true }).count()) === 0);
  await c.ctx.close();
  check('without signing in: 401', (await fetch(`${BASE}/api/v1/system-usage`)).status === 401);
});

// Leave a plan that shows the warning state for the screens.
{
  const d = await usage();
  must(await api(admin, 'PUT', '/system-usage/plan', { planGb: Math.round((d.totals.totalBytes / GB / 0.84) * 1000) / 1000 }), 'plan for the screens');
}
for (const lang of ['en', 'ar']) {
  await setLocale(admin, lang);
  for (const theme of ['light', 'dark']) {
    for (const [width, height, phone] of [[390, 844, true], [768, 1024, true], [1440, 900, false], [1920, 1080, false]]) {
      const tag = `${width}-${lang}-${theme}`;
      await block(tag, async () => {
        const c = await contextFor(admin, { width, height, lang, theme, phone });
        await open(c.page);
        check(`${tag}: in the right direction`, ((await c.page.evaluate(() => document.documentElement.dir)) === 'rtl') === (lang === 'ar'));
        check(`${tag}: no sideways scroll`, await noSideways(c.page));
        if (lang === 'ar') {
          const latin = await c.page.locator('[data-system-usage-page] h1, [data-system-usage-page] h2, [data-system-usage-page] h3, [data-system-usage-page] label, [data-system-usage-page] th[scope="col"], [data-system-usage-page] button').evaluateAll((els) => els.map((e) => e.textContent.trim()).filter((s) => s && /^[A-Za-z][A-Za-z ’'&-]+$/.test(s)));
          check(`${tag}: no English left in headings, labels and buttons`, latin.length === 0, latin.slice(0, 8).join(' | '));
        }
        if (width >= 1440) {
          const w = await c.page.evaluate(() => { const m = document.querySelector('[data-system-usage-page]').getBoundingClientRect(); const p = document.querySelector('main').getBoundingClientRect(); return [m.width, p.width]; });
          check(`${tag}: the page uses the full width`, w[0] >= w[1] * 0.9, w.join(' of '));
        }
        if (width === 768) {
          const small = await c.page.locator('[data-system-usage-page] button:visible, [data-system-usage-page] input:visible, [data-system-usage-page] select:visible').evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.height < 43.5 && !e.closest('[data-page-header]'); }).map((e) => `${e.tagName} ${(e.textContent || e.getAttribute('aria-label') || e.id || '').trim().slice(0, 30)} ${Math.round(e.getBoundingClientRect().height)}`));
          check(`${tag}: every control is tall enough for a finger`, small.length === 0, small.slice(0, 8).join(' | '));
        }
        const cut = await c.page.locator('[data-usage-part] span, [data-usage-total] span').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 30)));
        check(`${tag}: no number is cut off`, cut.length === 0, cut.join(' | '));
        await axeCheck(c.page, tag);
        await shot(c.page, `page-${tag}`);
        check(`${tag}: no errors on the page`, c.errors.length === 0, c.errors.join(' | '));
        await c.ctx.close();
      });
    }
  }
}
await setLocale(admin, 'en');

await block('Tidy', async () => {
  must(await api(admin, 'PUT', '/system-usage/plan', { planGb: null }), 'clear the plan');
  await page.goto(`${BASE}/admin/system-usage`);
  await page.locator('[data-usage-message]').waitFor({ timeout: 20000 });
  check('with the plan size removed the page asks for it again', /Type your hosting plan/.test(await page.locator('[data-usage-message]').innerText()));
  check('no errors on the main page all the way through', main.errors.length === 0, main.errors.join(' | '));
});

await browser.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
