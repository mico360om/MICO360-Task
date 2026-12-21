/* global process, console, fetch, document, window */
// Department Management (owner, 20 Dec 2026) end to end, in a real Chrome against a local server that serves the built
// website. Shared departments and a company's own; heads; a project in several departments; the Departments pages; the
// Department filter on Projects, User Management, Reports, Workload and Management; the Reports Departments section and
// its Excel/PDF; department search; the read-only person card; Import "Fill in missing details for people already
// here" (fills an EMPTY Department only, never overwrites); who may change what (administrator, company Manager,
// employee) and that department filters never reveal hidden projects or people. Then the pages in Arabic, and the
// Departments pages at 390, 768 and 1440 px in English and Arabic (no sideways scrolling), with screenshots.
//
//   node "Web Portal/backend/e2e/departments-e2e.mjs" --base http://localhost:4720 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: DEPT_E2E_OUT, default C:/mico-dev/tmp/dept/screens. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4720').replace(/\/+$/, '');
const OUT = path.resolve(process.env.DEPT_E2E_OUT || 'C:/mico-dev/tmp/dept/screens');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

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
let current = null;
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 400) ?? e}`);
    if (current) await current.screenshot({ path: path.join(OUT, `fail-${title.replace(/[^A-Za-z0-9]+/g, '-')}.png`), fullPage: true }).catch(() => {});
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v || Date.now() > end) return v;
    await sleep(200);
  }
}

async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD, acceptChallenge: true }) });
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in as ${identifier} failed (${r.status})`);
  return body.data;
}
const api = async (session, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = r.headers.get('content-type') ?? '';
  if (!type.includes('json')) return { status: r.status, type, size: (await r.arrayBuffer()).byteLength };
  const text = await r.text();
  return { status: r.status, type, body: text ? JSON.parse(text) : null };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
const admin = await login('admin');
const sara = await login('sara');
const hana = await login('hana'); // the company Manager (on no project's team)
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const companyId = must(await api(admin, 'GET', '/me/companies'), 'companies').companies[0].id;
const list0 = must(await api(admin, 'GET', '/departments'), 'departments');
const engineering = list0.find((d) => d.name === 'Engineering');
const field = must(await api(admin, 'POST', '/departments', { name: `Contoso Field Services ${stamp}`, code: `CF${stamp}`, description: 'Site crews and inspections.' }), 'shared department');
const own = must(await api(hana, 'POST', '/departments', { name: `Northwind Logistics ${stamp}`, companyId }), 'company department by the Manager');
const open = must(await api(admin, 'POST', '/projects', { name: `Contoso depot fit-out ${stamp}`, code: `DP${stamp}`, color: '#1E5A8B', status: 'ACTIVE' }), 'project');
must(await api(admin, 'POST', `/projects/${open.id}/members`, { userIds: [sara.user.id] }), 'team');
// Sara is not on this one: a department filter must never show it to her.
const hidden = must(await api(admin, 'POST', '/projects', { name: `Fabrikam yard ${stamp}`, code: `FY${stamp}`, color: '#7A5AA8', status: 'ACTIVE' }), 'hidden project');
must(await api(admin, 'PUT', `/projects/${open.id}/departments`, { departmentIds: [field.id, engineering.id] }), 'project departments');
must(await api(admin, 'PUT', `/projects/${hidden.id}/departments`, { departmentIds: [field.id] }), 'hidden project departments');
must(await api(admin, 'PUT', `/departments/${field.id}/heads`, { userIds: [hana.user.id] }), 'heads');
const columns = must(await api(admin, 'GET', `/projects/${open.id}/columns`), 'columns');
const todo = columns.find((c) => c.category === 'TODO');
must(await api(admin, 'POST', '/tasks', { title: 'Check the loading bay', projectId: open.id, columnId: todo.id, dueDate: '2026-01-05' }), 'overdue task');
must(await api(admin, 'POST', '/tasks', { title: 'Fit the shelving', projectId: open.id, columnId: todo.id }), 'open task');

await block('Rules on the server', async () => {
  check('an employee may not make a department', (await api(sara, 'POST', '/departments', { name: `Sara ${stamp}` })).status === 403);
  check('a company Manager may not make a shared department', (await api(hana, 'POST', '/departments', { name: `Shared by Hana ${stamp}` })).status === 403);
  check('a company Manager made their company’s own', own.companyId === companyId);
  check('the same name again in the same scope is refused', (await api(admin, 'POST', '/departments', { name: field.name })).status === 409);
  check('a department used by a project can’t be deleted', (await api(admin, 'DELETE', `/departments/${field.id}`)).status === 409);
  const users = must(await api(admin, 'GET', '/users/departments'), 'users/departments');
  check('GET /users/departments keeps its shape (id, name) and lists shared, active ones', Array.isArray(users) && users.some((d) => d.id === field.id) && !users.some((d) => d.id === own.id) && Object.keys(users[0]).sort().join() === 'id,name', JSON.stringify(users[0]));
  check('GET /users/departments stays for administrators', (await api(sara, 'GET', '/users/departments')).status === 403);
  const asSara = must(await api(sara, 'GET', `/departments/${field.id}`), 'department as Sara');
  check('a department filter never reveals a hidden project (Sara sees 1 of its 2 projects)', asSara.projects.length === 1 && asSara.projects[0].id === open.id, JSON.stringify(asSara.projects.map((p) => p.name)));
  const card = must(await api(sara, 'GET', `/people/${hana.user.id}/card`), 'person card');
  check('every staff member sees a person’s department on their card', card.department?.name === 'Operations', JSON.stringify(card));
  const rep = must(await api(admin, 'GET', `/reports/departments?departmentIds=${field.id}`), 'departments report');
  check('the Departments report counts the department’s tasks', rep.length === 1 && rep[0].projects === 2 && rep[0].open >= 2 && rep[0].overdue >= 1, JSON.stringify(rep));
  const xlsx = await api(admin, 'GET', `/reports/departments.xlsx?departmentIds=${field.id}`);
  const pdf = await api(admin, 'GET', `/reports/departments.pdf?departmentIds=${field.id}`);
  check('the Departments report downloads as Excel and PDF', xlsx.status === 200 && xlsx.size > 1000 && pdf.status === 200 && pdf.type.includes('pdf'), `${xlsx.status} ${xlsx.size} ${pdf.status} ${pdf.type}`);
  must(await api(admin, 'PUT', '/users/me/manager-view', { on: true }), 'Manager View on');
  const mv = await api(admin, 'GET', '/reports/departments');
  const mvPdf = await api(admin, 'GET', '/reports/departments.pdf');
  must(await api(admin, 'PUT', '/users/me/manager-view', { on: false }), 'Manager View off');
  check('an administrator in Manager View still has the Departments report (like every report)', mv.status === 200 && mvPdf.status === 200, `${mv.status} ${mvPdf.status}`);
  check('a department filter of garbage is refused plainly', (await api(admin, 'GET', '/reports/status?departmentIds=%3Cscript%3E')).status === 400);
});

await block('Import: fill in only an empty Department', async () => {
  const email = `fill${stamp.toLowerCase()}@mico360.test`;
  must(await api(admin, 'POST', '/users', { email, username: `fill${stamp.toLowerCase()}`, jobTitle: 'Site Engineer', firstName: 'Northwind', lastName: 'Tester', password: 'Kite-Mango-Fern-Ripple-472', roleNames: ['EMPLOYEE'], companyIds: [companyId] }), 'user without a department');
  const req = (fill) => ({ fileName: 'people.csv', headers: ['Email', 'First name', 'Last name', 'Department'], matches: ['email', 'firstName', 'lastName', 'department'], rows: [{ rowNumber: 2, cells: [email, 'Northwind', 'Tester', `CF${stamp}`] }, { rowNumber: 3, cells: ['omar@mico360.test', 'Omar', 'Ahmed', `CF${stamp}`] }], ...(fill ? { fillMissing: true } : {}) });
  const plain = must(await api(admin, 'POST', '/imports/users/preview', req(false)), 'preview');
  check('without the tick, people already here are skipped', plain.rows.every((r) => r.status === 'skipped'), JSON.stringify(plain.rows));
  const pre = must(await api(admin, 'POST', '/imports/users/preview', req(true)), 'preview fill');
  check('with the tick, the person with no department will be filled; Omar (has one) is skipped', pre.rows[0].status === 'ready' && /Department/.test(pre.rows[0].reason ?? '') && pre.rows[1].status === 'skipped' && pre.counts.fill === 1, JSON.stringify(pre));
  const run = must(await api(admin, 'POST', '/imports/users', req(true)), 'run fill');
  check('the import fills it in (not part of the batch)', run.counts.filled === 1 && run.counts.added === 0, JSON.stringify(run.counts));
  const users = must(await api(admin, 'GET', '/users'), 'users');
  const filled = users.find((u) => u.email === email);
  const omar = users.find((u) => u.username === 'omar');
  check('the empty Department is now the file’s; Omar’s is unchanged', filled?.departmentId === field.id && omar?.departmentName !== field.name, `${filled?.departmentId} ${omar?.departmentName}`);
});

// ─────────────────────────────────────────── browser ───────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function contextFor(session, { width = 1440, height = 900, lang = 'en', phone = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', bypassCSP: true, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(({ s, l }) => {
    if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
    localStorage.setItem('mico360.theme', 'light');
    localStorage.setItem('mico360.lang', l);
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
    sessionStorage.setItem('e2e.ready', '1');
  }, { s: session, l: lang });
  const page = await ctx.newPage();
  current = page;
  page.on('pageerror', (e) => errors.push(`${width}/${lang}: ${e.message}`));
  return { ctx, page };
}
/** The account's language (Settings) — the website follows it over this device's choice. */
const setLocale = async (session, locale) => must(await api(session, 'PUT', '/users/me/preferences', { locale }), `locale ${locale}`);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
/** axe on the page (or one part): only serious and critical problems count. */
async function axeCheck(page, name, selector) {
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async (sel) => {
    const r = await window.axe.run(sel ? document.querySelector(sel) : document, { resultTypes: ['violations'] });
    return r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target).join(' ; ')}`);
  }, selector ?? null);
  check(`${name}: no serious or critical accessibility problems (axe)`, v.length === 0, v.join(' | '));
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

const { ctx, page } = await contextFor(admin);

await block('Departments page (administrator)', async () => {
  await page.goto(`${BASE}/departments`);
  await page.getByRole('heading', { level: 1, name: 'Departments' }).waitFor({ timeout: 20000 });
  const card = page.locator(`[data-department="${field.name}"]`);
  await card.waitFor({ timeout: 10000 });
  check('the shared department shows its heads, people and projects', /Shared by every company/.test(await card.innerText()) && /Heads: Hana Ahmed/.test(await card.innerText()) && /2 projects/.test(await card.innerText()), await card.innerText());
  check('the company’s own department shows its company', /Northwind Logistics/.test(await page.locator('[data-departments-list]').innerText()));
  await shot(page, '01-departments-1440-en');
  await page.getByRole('button', { name: /New department/ }).click();
  const dialog = page.getByRole('dialog', { name: 'New department' });
  await dialog.getByLabel(/^Name/).fill(`Fabrikam Quality ${stamp}`);
  await dialog.getByLabel('Code').fill(`FQ${stamp}`);
  await shot(page, '02-new-department');
  await dialog.getByRole('button', { name: 'Create department' }).click();
  check('New department makes a shared one', !!(await until(async () => must(await api(admin, 'GET', '/departments'), 'list').some((d) => d.name === `Fabrikam Quality ${stamp}` && d.companyId === null))));
  check('…and the page says so', !!(await until(async () => (await page.getByText(`Fabrikam Quality ${stamp} saved.`).count()) > 0)));
});

await block('A department’s own page, with the person card', async () => {
  await page.goto(`${BASE}/departments/${field.id}`);
  await page.getByRole('heading', { level: 1, name: field.name }).waitFor({ timeout: 20000 });
  check('its projects are listed and open their page', (await page.getByRole('link', { name: new RegExp(`Contoso depot fit-out ${stamp}`) }).count()) === 1);
  const tile = (label) => page.locator('[data-department-figures] > *').filter({ hasText: label });
  check('its figures: 2 open tasks, 1 overdue', !!(await until(async () => /\b2\b/.test(await tile('Open tasks').innerText()) && /\b1\b/.test(await tile('Overdue').innerText()))), await page.locator('[data-department-figures]').innerText());
  await page.goto(`${BASE}/departments/${engineering.id}`);
  const person = page.getByRole('button', { name: /Aisha Khan/ });
  await person.waitFor({ timeout: 20000 });
  await person.click();
  const pc = page.getByRole('region', { name: 'About Aisha Khan' });
  check('a person opens their read-only card with their department', !!(await until(async () => /Engineering/.test(await pc.innerText()))));
  await shot(page, '03-department-page-1440-en');
});

await block('Department filters', async () => {
  await page.goto(`${BASE}/projects`);
  await page.locator('[data-project-card]').first().waitFor({ timeout: 20000 });
  await page.locator('[data-department-filter]').first().click();
  await page.getByRole('checkbox', { name: field.name }).check();
  await page.keyboard.press('Escape');
  const names = async () => (await page.locator('[data-project-card] h2').allInnerTexts()).map((s) => s.trim());
  check('Projects: only the department’s projects', !!(await until(async () => { const x = await names(); return x.length === 2 && x.every((s) => s.endsWith(stamp)); })), JSON.stringify(await names()));
  check('Projects: the cards carry their department chips', (await page.locator('[data-project-card]').filter({ hasText: `Contoso depot fit-out ${stamp}` }).getByRole('link', { name: 'Engineering' }).count()) === 1);
  await shot(page, '04-projects-filtered');
  await page.locator('[data-department-filter]').first().click();
  await page.getByRole('button', { name: 'Show all departments' }).click();
  await page.keyboard.press('Escape');

  await page.goto(`${BASE}/admin/users`);
  await page.locator('[data-department-filter]').first().waitFor({ timeout: 20000 });
  await page.locator('[data-department-filter]').first().click();
  await page.getByRole('checkbox', { name: /^Engineering\b/ }).check();
  await page.keyboard.press('Escape');
  check('User Management: only Engineering people, each showing it', !!(await until(async () => { const d = await page.locator('[data-user-department]').allInnerTexts(); return d.length > 0 && d.every((x) => x.trim() === 'Engineering'); })));
  await shot(page, '05-users-filtered');
  await page.locator('[data-department-filter]').first().click();
  await page.getByRole('button', { name: 'Show all departments' }).click();
  await page.keyboard.press('Escape');

  await page.goto(`${BASE}/reports`);
  const section = page.locator('[data-department-report]');
  await section.waitFor({ timeout: 30000 });
  check('Reports: a Departments section with a row per department', !!(await until(async () => /Engineering/.test(await section.innerText()) && (await section.getByRole('link', { name: field.name }).count()) === 1)), await section.innerText());
  const asked = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.locator('[data-department-filter]').first().click();
  await page.getByRole('checkbox', { name: field.name }).check();
  await page.keyboard.press('Escape');
  check('Reports: the filter goes with every report', !!(await until(async () => asked.some((u) => u.includes('/reports/status') && u.includes(`departmentIds=${field.id}`)) && asked.some((u) => u.includes('/reports/departments') && u.includes(`departmentIds=${field.id}`)))));
  await shot(page, '06-reports-departments');
  await page.locator('[data-department-filter]').first().click();
  await page.getByRole('button', { name: 'Show all departments' }).click();
  await page.keyboard.press('Escape');

  await page.goto(`${BASE}/workload`);
  await page.locator('[data-department-filter]').first().waitFor({ timeout: 20000 });
  asked.length = 0;
  await page.locator('[data-department-filter]').first().click();
  await page.getByRole('checkbox', { name: /^Engineering\b/ }).check();
  await page.keyboard.press('Escape');
  check('Workload: asks for the department’s people', !!(await until(async () => asked.some((u) => u.includes('/workload') && u.includes(`departmentIds=${engineering.id}`)))));
  await page.locator('[data-department-filter]').first().click();
  await page.getByRole('button', { name: 'Show all departments' }).click();
  await page.keyboard.press('Escape');

  await page.goto(`${BASE}/management`);
  const md = page.locator('[data-management-departments] [data-department-filter]');
  await md.waitFor({ timeout: 30000 });
  await md.click();
  await page.getByRole('checkbox', { name: field.name }).check();
  await page.keyboard.press('Escape');
  check('Management: the department picks its projects', !!(await until(async () => { const p = new URL(page.url()).searchParams.get('projects') ?? ''; return p.split(',').sort().join() === [open.id, hidden.id].sort().join(); })), page.url());
});

await block('Search finds departments', async () => {
  await page.goto(`${BASE}/search?q=${encodeURIComponent(`Field Services ${stamp}`)}`);
  const hits = page.locator('[data-department-hits]');
  check('the department is found by name and opens its page', !!(await until(async () => (await hits.getByRole('link', { name: new RegExp(field.name) }).count()) === 1, 20000)));
});

await block('An employee reads; the Edit project form sets a project’s departments', async () => {
  const s = await contextFor(sara);
  await s.page.goto(`${BASE}/departments`);
  await s.page.getByRole('heading', { level: 1, name: 'Departments' }).waitFor({ timeout: 20000 });
  check('an employee sees departments but no New department', !!(await until(async () => (await s.page.locator(`[data-department="${field.name}"]`).count()) === 1)) && (await s.page.getByRole('button', { name: /New department/ }).count()) === 0);
  await s.page.goto(`${BASE}/departments/${field.id}`);
  await s.page.getByRole('heading', { level: 1, name: field.name }).waitFor({ timeout: 20000 });
  check('…and only the projects she can see', (await s.page.getByRole('link', { name: new RegExp(`Fabrikam yard ${stamp}`) }).count()) === 0 && (await s.page.getByRole('link', { name: new RegExp(`Contoso depot fit-out ${stamp}`) }).count()) === 1);
  await s.ctx.close();
});

await block('Arabic', async () => {
  await setLocale(admin, 'ar');
  const a = await contextFor(admin, { lang: 'ar' });
  await a.page.goto(`${BASE}/departments`);
  await a.page.getByRole('heading', { level: 1, name: 'الأقسام' }).waitFor({ timeout: 20000 });
  check('the Departments page in Arabic, right to left', (await a.page.evaluate(() => document.documentElement.dir)) === 'rtl' && /مشترك بين كل الشركات/.test(await a.page.locator('[data-departments-list]').innerText()));
  await a.page.goto(`${BASE}/departments/${field.id}`);
  await a.page.getByRole('heading', { level: 1, name: field.name }).waitFor({ timeout: 20000 });
  check('a department’s page in Arabic', /الرؤساء/.test(await a.page.locator('main').innerText()) && /المهام المفتوحة/.test(await a.page.locator('[data-department-figures]').innerText()));
  const r = await fetch(`${BASE}/api/v1/departments`, { method: 'POST', headers: { authorization: `Bearer ${sara.accessToken}`, 'content-type': 'application/json', 'x-lang': 'ar' }, body: JSON.stringify({ name: 'x' }) });
  const body = await r.json();
  check('a refusal in Arabic', r.status === 403 && /[\u0600-\u06FF]/.test(body?.error?.message ?? ''), JSON.stringify(body));
  await a.ctx.close();
});

await block('Sizes: 390, 768 and 1440 px, English and Arabic', async () => {
  for (const lang of ['en', 'ar']) {
    await setLocale(admin, lang);
    for (const [width, height, phone] of [[390, 844, true], [768, 1024, false], [1440, 900, false]]) {
      const c = await contextFor(admin, { width, height, lang, phone });
      await c.page.goto(`${BASE}/departments`);
      await c.page.locator(`[data-department="${field.name}"]`).waitFor({ timeout: 20000 });
      check(`Departments at ${width} px (${lang}): nothing scrolls sideways`, await noSideways(c.page));
      await shot(c.page, `10-departments-${width}-${lang}`);
      await c.page.goto(`${BASE}/departments/${field.id}`);
      await c.page.locator('[data-department-figures]').waitFor({ timeout: 20000 });
      check(`A department at ${width} px (${lang}): nothing scrolls sideways`, await noSideways(c.page));
      await shot(c.page, `11-department-${width}-${lang}`);
      await c.ctx.close();
    }
  }
});

await setLocale(admin, 'en').catch(() => {});
await block('Design: every new piece, English and Arabic, with axe', async () => {
  for (const lang of ['en', 'ar']) {
    await setLocale(admin, lang);
    for (const [width, height, phone] of [[390, 844, true], [1440, 900, false]]) {
      const c = await contextFor(admin, { width, height, lang, phone });
      const p = c.page;
      const tag = `${width}-${lang}`;
      await p.goto(`${BASE}/departments`);
      await p.locator(`[data-department="${field.name}"]`).waitFor({ timeout: 20000 });
      await axeCheck(p, `Departments page ${tag}`, 'main');
      await p.getByRole('button', { name: /New department|قسم جديد/ }).click();
      await p.getByRole('dialog').waitFor();
      await shot(p, `20-new-department-${tag}`);
      await axeCheck(p, `New department dialog ${tag}`, '[role="dialog"]');
      await p.keyboard.press('Escape');

      await p.goto(`${BASE}/departments/${engineering.id}`);
      await p.locator('[data-department-figures]').waitFor({ timeout: 20000 });
      await p.locator('[aria-labelledby="dept-people"] button[aria-expanded]').first().click();
      await p.locator('[data-person-card]').waitFor({ timeout: 10000 });
      check(`the person card fits at ${tag}`, await noSideways(p));
      await shot(p, `21-person-card-${tag}`);
      await axeCheck(p, `Department page with a person card ${tag}`, 'main');

      await p.goto(`${BASE}/projects`);
      await p.locator('[data-department-filter]').first().waitFor({ timeout: 20000 });
      await p.locator('[data-department-filter]').first().click();
      await p.locator('[data-popover-heading]').waitFor();
      check(`the Department filter fits at ${tag}`, await noSideways(p));
      await shot(p, `22-department-filter-${tag}`);
      await axeCheck(p, `Department filter ${tag}`, '[data-popover-heading]');
      await p.keyboard.press('Escape');

      await p.goto(`${BASE}/admin/users`);
      const edit = p.getByRole('button', { name: /^(Edit|تعديل) omar$/ });
      await edit.first().waitFor({ timeout: 20000 });
      await edit.first().click();
      const dlg = p.getByRole('dialog');
      await dlg.waitFor();
      const dept = dlg.getByLabel(/^(Department|القسم)/).first();
      await dept.scrollIntoViewIfNeeded();
      check(`Edit user: the Department field shows their department at ${tag}`, /Engineering/.test(await dept.evaluate((el) => el.innerText || el.value || el.textContent || '')) || /Engineering/.test(await dlg.innerText()));
      await shot(p, `23-edit-user-department-${tag}`);
      await axeCheck(p, `Edit user ${tag}`, '[role="dialog"]');
      await p.keyboard.press('Escape');

      await p.goto(`${BASE}/import?kind=users`);
      await p.locator('input[type="file"]').waitFor({ state: 'attached', timeout: 20000 });
      await p.locator('input[type="file"]').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from('Email,First name,Last name,Department\nnew.person@mico360.test,Contoso,Person,Engineering\n') });
      const fillRow = p.locator('[data-fill-missing]');
      await fillRow.waitFor({ timeout: 20000 });
      const box = await fillRow.boundingBox();
      check(`Import: the whole fill-in row is the tick's target (${tag})`, !!box && (!phone || box.height >= 44), JSON.stringify(box));
      await fillRow.click({ position: { x: box.width / 2, y: box.height - 6 } });
      check(`Import: clicking the hint ticks it (${tag})`, await p.locator('#imp-fill').isChecked());
      await fillRow.scrollIntoViewIfNeeded();
      await shot(p, `24-import-fill-in-${tag}`);
      await axeCheck(p, `Import match step ${tag}`, 'main');
      check(`Import at ${tag}: nothing scrolls sideways`, await noSideways(p));
      await c.ctx.close();
    }
  }
  await setLocale(admin, 'en');
});

// ───────────────────── follow-up: Dashboard, Calendar and board filters; Manager View; people in search ─────────────────────
const today = new Date().toISOString().slice(0, 10);
const third = must(await api(admin, 'POST', '/projects', { name: `Northwind annex ${stamp}`, code: `NA${stamp}`, color: '#2E7D5B', status: 'ACTIVE' }), 'project without a department');
must(await api(admin, 'POST', `/projects/${third.id}/members`, { userIds: [sara.user.id] }), 'team (third)');
const thirdTodo = must(await api(admin, 'GET', `/projects/${third.id}/columns`), 'columns (third)').find((c) => c.category === 'TODO');
const hiddenTodo = must(await api(admin, 'GET', `/projects/${hidden.id}/columns`), 'columns (hidden)').find((c) => c.category === 'TODO');
must(await api(admin, 'POST', '/tasks', { title: `Annex wiring ${stamp}`, projectId: third.id, columnId: thirdTodo.id }), 'task (third)');
must(await api(admin, 'POST', '/tasks', { title: `Yard secret ${stamp}`, projectId: hidden.id, columnId: hiddenTodo.id }), 'task (hidden)');
must(await api(admin, 'POST', '/calendar/events', { title: `Depot handover ${stamp}`, kind: 'SITE_VISIT', allDay: true, start: today, end: today, projectId: open.id }), 'event (open)');
must(await api(admin, 'POST', '/calendar/events', { title: `Annex survey ${stamp}`, kind: 'SITE_VISIT', allDay: true, start: today, end: today, projectId: third.id }), 'event (third)');
must(await api(admin, 'POST', '/calendar/events', { title: `Yard audit ${stamp}`, kind: 'AUDIT', allDay: true, start: today, end: today, projectId: hidden.id }), 'event (hidden)');

await block('Follow-up: no unauthorised access on the server', async () => {
  must(await api(admin, 'PUT', '/users/me/manager-view', { on: true }), 'Manager View on');
  const made = await api(admin, 'POST', '/departments', { name: `Manager View ${stamp}` });
  const renamed = await api(admin, 'PATCH', `/departments/${field.id}`, { description: 'changed in Manager View' });
  const heads = await api(admin, 'PUT', `/departments/${field.id}/heads`, { userIds: [] });
  const listed = await api(admin, 'GET', '/departments');
  must(await api(admin, 'PUT', '/users/me/manager-view', { on: false }), 'Manager View off');
  check('Manager View: an administrator can’t make, change or set Heads of departments (403)', made.status === 403 && renamed.status === 403 && heads.status === 403, `${made.status} ${renamed.status} ${heads.status}`);
  check('Manager View: the list still shows them all, none manageable', listed.status === 200 && listed.body.data.length >= 3 && listed.body.data.every((d) => d.canManage === false), JSON.stringify(listed.body?.data?.map((d) => d.canManage)));
  check('Manager View off: the administrator manages them again', must(await api(admin, 'GET', '/departments'), 'list').find((d) => d.id === field.id)?.canManage === true);
  const fieldNow = must(await api(admin, 'GET', `/departments/${field.id}`), 'field');
  check('nothing was changed while refused (description and Heads kept)', fieldNow.description === 'Site crews and inspections.' && fieldNow.heads.some((h) => h.id === hana.user.id), JSON.stringify({ d: fieldNow.description, h: fieldNow.heads }));
  const found = must(await api(sara, 'GET', '/departments/search?q=Engineering'), 'search');
  const eng = found.find((d) => d.id === engineering.id);
  check('Search: a department found by name lists its people (Aisha Khan in Engineering)', !!eng && eng.people.some((p) => p.name === 'Aisha Khan') && eng.peopleCount >= eng.people.length, JSON.stringify(eng));
  const all = must(await api(sara, 'GET', `/search/all?q=${encodeURIComponent(field.name)}`), 'search all');
  const raw = await api(sara, 'GET', `/search/all?q=${encodeURIComponent(field.name)}`);
  check('Search page: a project found by its department’s name is listed, not only counted (and never the hidden one)', all.some((h) => h.kind === 'project' && h.id === open.id) && !all.some((h) => h.id === hidden.id) && raw.body.counts.project === all.filter((h) => h.kind === 'project').length, JSON.stringify(raw.body).slice(0, 400));
  check('Search: each person carries only id, name, job title and picture', !!eng && Object.keys(eng.people[0] ?? {}).sort().join() === 'avatarUrl,id,jobTitle,name');
});

/** The URLs the page asks of /reports while `fn` runs. */
async function reportsAsked(p, fn) {
  const urls = [];
  const on = (r) => r.url().includes('/api/v1/reports/') && urls.push(r.url());
  p.on('request', on);
  await fn();
  await sleep(800);
  p.off('request', on);
  return urls;
}
const tick = async (p, name) => {
  await p.locator('[data-popover-heading]').waitFor({ timeout: 10000 });
  await p.getByRole('checkbox', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).click();
};
const filterButton = (p) => p.getByRole('button', { name: /^Department filter:/ });

await block('Follow-up: Dashboard company figures follow the Department filter', async () => {
  const p = page;
  const before = await reportsAsked(p, async () => {
    await p.goto(`${BASE}/dashboard`);
    await p.locator('[data-dashboard-departments]').waitFor({ timeout: 20000 });
  });
  check('no department chosen: the figures are asked exactly as before (no departmentIds)', before.some((u) => /\/reports\/status$/.test(u)) && before.some((u) => /\/reports\/projects$/.test(u)) && !before.some((u) => u.includes('departmentIds')), before.join(' '));
  const tile = p.locator('[data-testid="stat-tiles"] a').filter({ hasText: 'All tasks' });
  const all = must(await api(admin, 'GET', '/reports/projects'), 'projects report').reduce((s, r) => s + r.total, 0);
  check('…and they show today’s figure', !!(await until(async () => (await tile.innerText()).includes(String(all)))), `${await tile.innerText()} vs ${all}`);
  await shot(p, '30-dashboard-filter-closed');
  const after = await reportsAsked(p, async () => {
    await filterButton(p).click();
    await tick(p, field.name);
  });
  check('a chosen department asks the server for its figures', after.some((u) => u.includes(`departmentIds=${field.id}`)), after.join(' '));
  const want = must(await api(admin, 'GET', `/reports/projects?departmentIds=${field.id}`), 'filtered').reduce((s, r) => s + r.total, 0);
  await p.keyboard.press('Escape');
  check('the All tasks tile shows the department’s total', !!(await until(async () => (await tile.innerText()).includes(String(want)))), `${await tile.innerText()} vs ${want}`);
  await shot(p, '31-dashboard-filter-chosen');
  await p.reload();
  check('remembered on this device after a reload', !!(await until(async () => new RegExp(field.name).test((await filterButton(p).getAttribute('aria-label')) ?? ''))));
  await filterButton(p).click();
  await axeCheck(p, 'Dashboard Department filter', '[data-popover-heading]');
  await p.getByRole('button', { name: 'Show all departments' }).click().catch(async () => p.keyboard.press('Escape'));
  await p.keyboard.press('Escape');
});

await block('Follow-up: Calendar project layers follow the Department filter', async () => {
  const p = page;
  await p.goto(`${BASE}/calendar`);
  const chip = (t) => p.locator('[data-layer]').filter({ hasText: t }).first();
  await chip(`Depot handover ${stamp}`).waitFor({ timeout: 20000 });
  check('no department chosen: every project’s layers show', (await chip(`Annex survey ${stamp}`).count()) === 1 && (await chip(`Yard audit ${stamp}`).count()) === 1);
  await filterButton(p).click();
  await tick(p, field.name);
  await p.keyboard.press('Escape');
  check('a department keeps its projects’ layers and drops the others', !!(await until(async () => (await chip(`Annex survey ${stamp}`).count()) === 0)) && (await chip(`Depot handover ${stamp}`).count()) === 1 && (await chip(`Yard audit ${stamp}`).count()) === 1);
  await shot(p, '32-calendar-filter');
  await filterButton(p).click();
  await tick(p, field.name);
  await tick(p, 'No department');
  await axeCheck(p, 'Calendar Department filter', '[data-popover-heading]');
  await p.keyboard.press('Escape');
  check('“No department” shows only projects without one', !!(await until(async () => (await chip(`Depot handover ${stamp}`).count()) === 0)) && (await chip(`Annex survey ${stamp}`).count()) === 1);
  await p.reload();
  check('remembered on this device after a reload', !!(await until(async () => /No department/.test((await filterButton(p).getAttribute('aria-label')) ?? ''))));
  await filterButton(p).click();
  await p.getByRole('button', { name: 'Show all departments' }).click().catch(() => {});
  await p.keyboard.press('Escape');
});

await block('Follow-up: the All-projects board follows the Department filter, never revealing hidden projects', async () => {
  const p = page;
  await p.goto(`${BASE}/board?project=all`);
  const card = (t) => p.getByText(t, { exact: false });
  await card(`Annex wiring ${stamp}`).first().waitFor({ timeout: 20000 });
  check('no department chosen: every project’s cards', (await card('Fit the shelving').count()) >= 1 && (await card(`Yard secret ${stamp}`).count()) >= 1);
  await filterButton(p).click();
  await tick(p, field.name);
  await axeCheck(p, 'Board Department filter', '[data-popover-heading]');
  await p.keyboard.press('Escape');
  check('a department keeps only its projects’ cards', !!(await until(async () => (await card(`Annex wiring ${stamp}`).count()) === 0)) && (await card('Fit the shelving').count()) >= 1);
  check('the board’s toolbar still fits (1440)', await noSideways(p));
  await shot(p, '33-board-filter');
  await p.reload();
  check('remembered on this device after a reload', !!(await until(async () => new RegExp(field.name).test((await filterButton(p).getAttribute('aria-label')) ?? ''))));
  await filterButton(p).click();
  await p.getByRole('button', { name: 'Show all departments' }).click().catch(() => {});
  await p.keyboard.press('Escape');

  // Sara is on the open project and the annex, not the yard: her filtered board never shows the yard.
  const s = await contextFor(sara);
  await s.page.goto(`${BASE}/board?project=all`);
  await s.page.getByText(`Annex wiring ${stamp}`).first().waitFor({ timeout: 20000 });
  await filterButton(s.page).click();
  await tick(s.page, field.name);
  await s.page.keyboard.press('Escape');
  check('Sara’s board filtered by a department she shares with a hidden project: only her own project’s cards', !!(await until(async () => (await s.page.getByText(`Annex wiring ${stamp}`).count()) === 0)) && (await s.page.getByText('Fit the shelving').count()) >= 1 && (await s.page.getByText(`Yard secret ${stamp}`).count()) === 0);
  await s.ctx.close();
});

await block('Follow-up: people found by their department on the Search page', async () => {
  const s = await contextFor(sara);
  await s.page.goto(`${BASE}/search?q=Engineering`);
  const people = s.page.getByRole('list', { name: 'People in Engineering' });
  await people.waitFor({ timeout: 20000 });
  const aisha = people.getByRole('button', { name: /Aisha Khan/ });
  check('Engineering’s people are listed under it', (await aisha.count()) === 1);
  await aisha.click();
  check('a person opens their card', !!(await until(async () => /Engineering/.test(await s.page.getByRole('region', { name: 'About Aisha Khan' }).innerText()))));
  await shot(s.page, '34-search-department-people');
  await axeCheck(s.page, 'Search page department people', '[data-department-hits]');
  for (const [w, h, tag] of [[390, 844, 'phone'], [820, 1180, 'tablet']]) {
    await s.page.setViewportSize({ width: w, height: h });
    await sleep(300);
    check(`Search department people fit at ${tag}`, await noSideways(s.page));
    await shot(s.page, `35-search-department-people-${tag}`);
  }
  await s.ctx.close();
});

for (const [w, h, tag] of [[390, 844, 'phone'], [820, 1180, 'tablet']]) {
  await block(`Follow-up: the new filters at ${tag}`, async () => {
    const c = await contextFor(admin, { width: w, height: h, phone: tag === 'phone' });
    for (const [where, name] of [['/dashboard', 'dashboard'], ['/calendar', 'calendar'], ['/board?project=all', 'board']]) {
      await c.page.goto(`${BASE}${where}`);
      const b = filterButton(c.page);
      const shown = await b.first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
      check(`${name}: the Department filter is there at ${tag}`, shown);
      if (!shown) continue;
      await b.first().scrollIntoViewIfNeeded();
      const box = await b.first().boundingBox();
      check(`${name}: its button is a good target at ${tag} (≥36 px tall)`, !!box && box.height >= 36, JSON.stringify(box));
      await b.first().click();
      await c.page.locator('[data-popover-heading]').waitFor({ timeout: 10000 });
      check(`${name}: nothing scrolls sideways with it open at ${tag}`, await noSideways(c.page));
      await shot(c.page, `36-${name}-filter-${tag}`);
      await c.page.keyboard.press('Escape');
    }
    await c.ctx.close();
  });
}

check('no errors on the pages', errors.length === 0, errors.join(' | '));
await ctx.close();
await browser.close();
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
