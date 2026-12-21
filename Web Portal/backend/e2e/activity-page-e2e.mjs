/* global process, console, fetch, document, window, localStorage, sessionStorage */
// The Activity page (owner, 21 Dec 2026) end to end, in a real Chrome against a local server that serves the built
// website: the figures agree with the database; tiles, chart, breakdowns and lists agree with each other; filters and
// search, kept in the address; the Tasks view (expand, open a task, more); who sees what; then English and Arabic,
// light and dark, at 390, 768, 1440 and 1920 px: nothing scrolls sideways, no accessibility problems.
//
//   node "Web Portal/backend/e2e/activity-page-e2e.mjs" --base http://localhost:4750 --db mysql://… [--headed]
//
// - A database seeded with prisma/seed.ts (it adds its own projects, tasks and changes, dated over the last 40 days).
// - Playwright: PLAYWRIGHT_MODULE; Chrome: the installed one. Screens: ACTIVITY_E2E_OUT. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4750').replace(/\/+$/, '');
const DB_URL = arg('db', 'mysql://mico:mico@127.0.0.1:3594/actp_ui');
const OUT = path.resolve(process.env.ACTIVITY_E2E_OUT || 'C:/mico-dev/tmp/actp/screens');
fs.rmSync(OUT, { recursive: true, force: true });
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
  console.log(`${ok ? 'PASS' : 'FAIL'} ${pass + fail}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 500)}` : ''}`);
  return ok;
};
let current = null;
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 500) ?? e}`);
    if (current) await current.screenshot({ path: path.join(OUT, `fail-${title.replace(/[^A-Za-z0-9]+/g, '-')}.png`), fullPage: true }).catch(() => {});
  }
}
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
}
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD, acceptChallenge: true }) });
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in as ${identifier} failed (${r.status}): ${Object.keys(body?.data ?? body ?? {})}`);
  return body.data;
}
const api = async (session, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const out = await r.json().catch(() => null);
  if (r.status >= 300) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(out).slice(0, 300)}`);
  return out;
};

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
const admin = await login('admin');
const sara = await login('sara');
const omar = await login('omar');
const RUN = Date.now().toString(36).slice(-4).toUpperCase();
const make = async (name, code, color) => (await api(admin, 'POST', '/projects', { name, code: `${code}${RUN}`, color, status: 'ACTIVE' })).data;
const contoso = await make(`Contoso tower ${RUN}`, 'CT', '#1E5A8B');
const fabrikam = await make(`Fabrikam yard ${RUN}`, 'FY', '#7A5AA8');
await make(`Northwind depot ${RUN}`, 'ND', '#2F7D4F'); // nothing happens in it
await api(admin, 'POST', `/projects/${contoso.id}/members`, { userIds: [sara.user.id, omar.user.id] });
const day = 864e5;
const at = (daysAgo, hour) => new Date(new Date(Date.now() - daysAgo * day).setUTCHours(hour, 5 * (hour % 10), 0, 0));
const WORK = ['Check the crane certificate', 'Order the anchor bolts', 'مراجعة مخططات الإضاءة', 'Survey the north wall', 'Fix the site lighting 50%', 'Write the method statement', 'Inspect the scaffold', 'Update the delivery plan'];
const taskIds = [];
for (const [project, count] of [[contoso, 32], [fabrikam, 8]]) {
  const columns = await prisma.kanbanColumn.findMany({ where: { projectId: project.id }, orderBy: { position: 'asc' } });
  for (let i = 0; i < count; i++) {
    const column = columns[i % columns.length];
    const done = column.category === 'DONE';
    const t = await prisma.task.create({
      data: {
        key: `${project.code}-${i + 1}`, title: `${WORK[i % WORK.length]}${i >= WORK.length ? ` (${Math.floor(i / WORK.length) + 1})` : ''}`, projectId: project.id, columnId: column.id, createdById: admin.user.id,
        priority: ['NORMAL', 'HIGH', 'LOW', 'URGENT'][i % 4], completedAt: done ? at(1, 8) : null, dueDate: i % 3 === 0 ? new Date(new Date(Date.now() + (i % 2 ? 6 : -4) * day).toISOString().slice(0, 10)) : null,
        assignees: { create: (i % 4 === 0 ? [sara, omar] : i % 4 === 1 ? [sara] : i % 4 === 2 ? [omar] : []).map((p) => ({ userId: p.user.id })) },
      },
    });
    taskIds.push(t.id);
    const who = [sara, omar, admin][i % 3].user.id;
    const line = (action, daysAgo, hour, meta) => ({ taskId: t.id, projectId: project.id, userId: who, action, meta: meta ?? undefined, createdAt: at(daysAgo, hour) });
    await prisma.activity.createMany({
      data: [
        line('CREATED', i % 9, 5),
        line('MOVED', i % 6, 7, { from: 'To Do', to: column.name }),
        ...(i % 2 ? [line('ASSIGNED', i % 5, 6, { assignee: 'Omar Ahmed' })] : []),
        ...(done ? [line('COMPLETED', i % 4, 9, { to: 'Done' })] : []),
        ...(i % 7 === 0 ? [line('REOPENED', 2, 10, { to: 'To Do' })] : []),
        line('MOVED', 8 + (i % 30), 8, { from: 'Backlog', to: 'To Do' }),
      ],
    });
  }
}
await prisma.activity.deleteMany({ where: { createdAt: { gt: new Date() } } });

// ───────────────────────────────────── what the database says ─────────────────────────────────
const MUSCAT = 4 * 36e5; // no daylight saving
const dayKey = (d) => new Date(d.getTime() + MUSCAT).toISOString().slice(0, 10);
const today = dayKey(new Date());
const shift = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * day).toISOString().slice(0, 10);
/** Counted row by row here, not with the server's queries: what a person sees in these days, with these filters. */
async function truth(session, from, to, keep = () => true) {
  const isAdmin = session.user.roles.includes('ADMIN');
  const mine = isAdmin ? null : new Set((await api(session, 'GET', '/projects')).data.map((p) => p.id));
  const rows = (await prisma.activity.findMany({ where: { createdAt: { gte: new Date(Date.parse(`${from}T00:00:00Z`) - MUSCAT), lt: new Date(Date.parse(`${shift(to, 1)}T00:00:00Z`) - MUSCAT) } }, include: { task: { include: { column: true, project: true } }, project: true, user: true } }))
    .filter((a) => (a.project ? !a.project.deletedAt && (!mine || mine.has(a.project.id)) : !mine))
    .filter(keep);
  const shown = rows.filter((a) => a.task && !a.task.deletedAt && !a.task.project.deletedAt && (!mine || mine.has(a.task.projectId)));
  const tasks = new Map(shown.map((a) => [a.taskId, a.task]));
  const n = (...actions) => rows.filter((a) => actions.includes(a.action)).length;
  const late = [...tasks.values()].filter((t) => t.dueDate && t.dueDate.toISOString().slice(0, 10) < today && !t.completedAt && t.column.category !== 'DONE' && !t.approvalRequestedAt && !t.archivedAt).length;
  const status = {};
  for (const t of tasks.values()) status[t.column.category] = (status[t.column.category] ?? 0) + 1;
  const project = {};
  for (const a of rows) project[a.projectId ?? 'none'] = (project[a.projectId ?? 'none'] ?? 0) + 1;
  return { figures: { changes: rows.length, tasks: tasks.size, created: n('CREATED'), completed: n('COMPLETED', 'APPROVED'), moved: n('MOVED'), assigned: n('ASSIGNED'), overdue: late }, status, project };
}

// ─────────────────────────────────────────── browser ───────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: !process.argv.includes('--headed') });
const errors = [];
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
  current = page;
  page.on('pageerror', (e) => errors.push(`${width}/${lang}/${theme}: ${e.message}`));
  return { ctx, page };
}
const settle = (page) => until(async () => (await page.locator('[data-activity-figures]').count()) === 1 && (await page.locator('main .skeleton').count()) === 0 && (await page.locator('main [aria-busy="true"]').count()) === 0, 20000);
const open = async (page, q = '') => {
  await page.goto(`${BASE}/activity${q}`);
  if (!(await settle(page))) throw new Error(`the page did not settle: ${q}`);
};
const num = (s) => Number(String(s).replace(/[^\d]/g, ''));
/** The page's own numbers: tiles, breakdowns and (for the Tasks view) its total. */
async function onScreen(page) {
  const names = ['changes', 'tasks', 'created', 'completed', 'moved', 'assigned', 'overdue'];
  const values = await page.locator('[data-activity-figures] .font-display').allInnerTexts();
  const bars = async (name) => Object.fromEntries(await page.locator(`[data-activity-breakdown="${name}"] [data-bar-row]`).evaluateAll((els) => els.map((e) => [e.dataset.barRow, Number(e.dataset.value)])));
  return { figures: Object.fromEntries(names.map((k, i) => [k, num(values[i])])), status: await bars('status'), kind: await bars('kind'), project: await bars('project') };
}
const same = (a, b) => JSON.stringify(Object.entries(a).filter(([, v]) => v).sort()) === JSON.stringify(Object.entries(b).filter(([, v]) => v).sort());
async function agrees(page, name, expected) {
  const seen = await until(async () => {
    const s = await onScreen(page);
    return same(s.figures, expected.figures) ? s : null;
  });
  const s = seen || (await onScreen(page));
  check(`${name}: the tiles are the database’s own counts`, !!seen, `${JSON.stringify(s.figures)} ≠ ${JSON.stringify(expected.figures)}`);
  check(`${name}: so are the statuses and the projects`, same(s.status, expected.status) && Object.entries(s.project).every(([id, v]) => expected.project[id] === v), JSON.stringify([s.status, expected.status, s.project, expected.project]));
}
async function axeCheck(page, name) {
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async () => (await window.axe.run(document.querySelector('main') ?? document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.slice(0, 3).map((n) => `${n.target} ${n.failureSummary?.slice(0, 160)}`).join(' ; ')}`));
  check(`${name}: no accessibility problems (axe)`, v.length === 0, v.join(' | '));
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
const setLocale = (session, locale) => api(session, 'PUT', '/users/me/preferences', { locale });
const tile = (page, name) => page.locator('[data-activity-figures]').getByRole('button', { name });

await setLocale(sara, 'en');
await setLocale(admin, 'en');
const { ctx, page } = await contextFor(sara);
const week = [shift(today, -6), today];

await block('Figures', async () => {
  await open(page);
  await agrees(page, 'Sara, last 7 days', await truth(sara, ...week));
  await page.getByRole('button', { name: 'Last 30 days' }).click();
  await agrees(page, 'Sara, last 30 days', await truth(sara, shift(today, -29), today));
  check('the period is in the address, and a reload keeps it', new URL(page.url()).searchParams.get('period') === 'last30');
  await page.reload();
  await settle(page);
  check('…', (await page.getByRole('button', { name: 'Last 30 days' }).getAttribute('aria-pressed')) === 'true');
  await open(page, `?from=${shift(today, -40)}&to=${shift(today, -10)}`);
  await agrees(page, 'Sara, days of her own', await truth(sara, shift(today, -40), shift(today, -10)));
  await open(page, `?from=${shift(today, -365)}&to=${today}`);
  check('a year is drawn a week to a bar', (await page.locator('[data-activity-trend="week"]').count()) === 1);
  const a = await contextFor(admin);
  await open(a.page);
  await agrees(a.page, 'The administrator', await truth(admin, ...week));
  const facts = await a.page.locator('[data-activity-insights] li').allInnerTexts();
  check('at most four facts in plain words, the quiet project among them', facts.length > 0 && facts.length <= 4 && facts.some((f) => /had no activity/.test(f)), facts.join(' / '));
  await a.ctx.close();
});

await block('Filters', async () => {
  await open(page);
  await tile(page, /^Moved: /).click();
  const moved = await truth(sara, ...week, (a) => a.action === 'MOVED');
  await settle(page);
  check('a kind’s tile filters: Changes is that kind’s number, the other kinds still offer theirs', (await until(async () => (await onScreen(page)).figures.changes === moved.figures.changes)) && (await onScreen(page)).figures.created === (await truth(sara, ...week)).figures.created);
  const total = await until(async () => { const l = await page.locator('main ol > li').count(); return l === Math.min(50, moved.figures.changes) ? l : null; });
  check('…and the list has only those', !!total, `${await page.locator('main ol > li').count()} of ${moved.figures.changes}`);
  await page.getByRole('button', { name: 'Remove Moved' }).click();
  await page.getByRole('searchbox', { name: 'Search activity' }).fill('CRANE');
  await agrees(page, 'Search “CRANE”', await truth(sara, ...week, (a) => /crane/i.test(`${a.task?.title}`)));
  await page.getByRole('searchbox', { name: 'Search activity' }).fill('الاضاءه');
  await agrees(page, 'Search in Arabic, other letter forms', await truth(sara, ...week, (a) => /الإضاءة/.test(`${a.task?.title}`)));
  await page.getByRole('searchbox', { name: 'Search activity' }).fill('50%');
  await agrees(page, 'Search “50%”', await truth(sara, ...week, (a) => `${a.task?.title}`.includes('50%')));
  await page.getByRole('button', { name: 'Clear all' }).click();
  check('Clear all empties the address', !!(await until(async () => new URL(page.url()).search === '')));
  await page.getByRole('button', { name: 'Filter by person' }).click();
  const people = await page.getByRole('option').allInnerTexts();
  await page.getByRole('option', { name: /Omar/ }).first().click();
  await agrees(page, 'Omar’s changes', await truth(sara, ...week, (a) => a.userId === omar.user.id));
  check('the people to pick made changes Sara can see', people.length > 1);
  await open(page);
  await page.getByRole('button', { name: 'Filter by project' }).click();
  check('Sara can’t pick a project she isn’t on', !(await page.getByRole('option').allInnerTexts()).some((o) => o.includes(`Fabrikam yard ${RUN}`)));
  await page.getByRole('option', { name: new RegExp(`Contoso tower ${RUN}`) }).click();
  await agrees(page, 'One project', { ...(await truth(sara, ...week, (a) => a.projectId === contoso.id)), project: (await truth(sara, ...week)).project });
  await shot(page, '01-project-filter-1440');
  // Another person's address with a project she can't see: no filter, nothing named.
  await open(page, `?project=${fabrikam.id}`);
  check('a hidden project in the address is no filter, and isn’t named', (await page.getByRole('list', { name: 'Filters in use' }).count()) === 0 && !(await page.locator('main').innerText()).includes('Fabrikam yard'));
  const direct = (await api(sara, 'GET', `/activity/summary?from=${week[0]}&to=${week[1]}&projectId=${fabrikam.id}`)).data;
  check('…and the server counts nothing in it for her', direct.figures.changes === 0 && direct.projects.length === 0 && direct.insights.length === 0, JSON.stringify(direct));
});

await block('Tasks view', async () => {
  await open(page, '?period=last30');
  const all = await truth(sara, shift(today, -29), today);
  await tile(page, /^Tasks worked on: /).click();
  const total = page.locator('[data-activity-tasks-total]');
  await total.waitFor({ timeout: 15000 });
  check('Tasks worked on opens it, with as many tasks', num(await total.getAttribute('data-activity-tasks-total')) === all.figures.tasks, `${await total.innerText()} vs ${all.figures.tasks}`);
  const rows = page.locator('[data-activity-task]');
  check('25 at first', (await rows.count()) === 25);
  while (await page.getByRole('button', { name: 'Show more' }).count()) {
    const before = await rows.count();
    await page.getByRole('button', { name: 'Show more' }).click();
    if (!(await until(async () => (await rows.count()) > before))) break;
  }
  const ids = await rows.evaluateAll((els) => els.map((e) => e.dataset.activityTask));
  check('Show more to the end: every task once', ids.length === all.figures.tasks && new Set(ids).size === ids.length, `${ids.length} of ${all.figures.tasks}`);
  await open(page);
  await tile(page, /^Overdue: /).click();
  await settle(page);
  const late = (await truth(sara, ...week)).figures.overdue;
  check('Overdue shows the late ones only', !!(await until(async () => (await rows.count()) === Math.min(25, late) && (await rows.getByText(/^Overdue · /).count()) === (await rows.count()))), `${await rows.count()} of ${late}`);
  await page.getByRole('button', { name: 'Clear all' }).click();
  const wanted = await truth(sara, ...week);
  const [category, count] = Object.entries(wanted.status).find(([c]) => c === 'IN_PROGRESS') ?? Object.entries(wanted.status)[0];
  await page.locator(`[data-activity-breakdown="status"] [data-bar-row="${category}"] button`).click();
  check('a status opens its tasks, as many as it said', !!(await until(async () => num(await total.getAttribute('data-activity-tasks-total')) === count)), `${category} ${count}`);
  await page.getByRole('button', { name: 'Clear all' }).click();
  await until(async () => num(await total.getAttribute('data-activity-tasks-total')) === wanted.figures.tasks && (await rows.count()) === Math.min(25, wanted.figures.tasks));
  await settle(page);
  const row = rows.first();
  const id = await row.getAttribute('data-activity-task');
  const n = await prisma.activity.count({ where: { taskId: id, createdAt: { gte: new Date(Date.parse(`${week[0]}T00:00:00Z`) - MUSCAT) } } });
  await row.getByRole('button', { expanded: false }).click();
  check('a row opens to its changes in the period', !!(await until(async () => (await row.locator('ol > li').count()) === n)), `${await row.locator('ol > li').count()} vs ${n}`);
  await shot(page, '02-tasks-expanded-1440');
  const key = await row.locator('[data-task-key]').first().getAttribute('data-task-key');
  await row.getByRole('button', { name: new RegExp(`^${key}: `) }).click();
  check('its title opens the task', !!(await until(async () => (await page.getByRole('dialog').count()) > 0 && (await page.getByRole('dialog').first().innerText()).includes(key))));
  await page.keyboard.press('Escape');
  await page.reload();
  await settle(page);
  check('the view is remembered', (await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Tasks' }).getAttribute('aria-pressed')) === 'true');
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' }).click();
});

await block('List: older pages; Calendar follows the filters', async () => {
  await open(page, '?period=last30');
  const all = (await truth(sara, shift(today, -29), today)).figures.changes;
  const lines = page.locator('main ol > li');
  check('50 at first', !!(await until(async () => (await lines.count()) === Math.min(50, all))), await lines.count());
  while (await page.getByRole('button', { name: 'Show older' }).count()) {
    const before = await lines.count();
    await page.getByRole('button', { name: 'Show older' }).click();
    if (!(await until(async () => (await lines.count()) > before))) break;
  }
  check('Show older to the end: as many lines as the Changes tile', (await lines.count()) === all, `${await lines.count()} of ${all}`);
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Calendar' }).click();
  const asked = page.waitForRequest((r) => r.url().includes('/activity?') && r.url().includes(`projectId=${contoso.id}`));
  await page.getByRole('button', { name: 'Filter by project' }).click();
  await page.getByRole('option', { name: new RegExp(`Contoso tower ${RUN}`) }).click();
  check('the calendar follows the project', !!(await asked));
  await shot(page, '03-calendar-1440');
});
await ctx.close();

await block('Someone on no project', async () => {
  const row = await prisma.user.findFirst({ where: { username: { notIn: ['admin', 'sara', 'omar', 'hana'] }, deletedAt: null, roles: { every: { role: { name: 'EMPLOYEE' } } } }, orderBy: { createdAt: 'asc' }, skip: 3 });
  await prisma.projectMember.deleteMany({ where: { userId: row.id } });
  const newcomer = await login(row.username);
  const s = await contextFor(newcomer);
  await s.page.goto(`${BASE}/activity`);
  check('sees that there is no activity yet, and no filters over it', !!(await until(async () => /No activity yet/.test(await s.page.locator('main').innerText()) && (await s.page.locator('[data-activity-figures]').count()) === 0)), await s.page.locator('main').innerText());
  await s.ctx.close();
});

// ─────────────────────────────── every size, language and theme ───────────────────────────────
for (const lang of ['en', 'ar']) {
  await setLocale(admin, lang);
  for (const theme of ['light', 'dark']) {
    for (const [width, height, phone] of [[390, 844, true], [768, 1024, true], [1440, 900, false], [1920, 1080, false]]) {
      const tag = `${width}-${lang}-${theme}`;
      await block(tag, async () => {
        const c = await contextFor(admin, { width, height, lang, theme, phone });
        await open(c.page);
        check(`${tag}: in the right direction and theme`, ((await c.page.evaluate(() => document.documentElement.dir)) === 'rtl') === (lang === 'ar') && (await c.page.evaluate(() => document.documentElement.classList.contains('dark') || document.documentElement.dataset.theme === 'dark')) === (theme === 'dark'));
        check(`${tag}: the list doesn’t scroll sideways`, await noSideways(c.page));
        await axeCheck(c.page, `${tag} list`);
        await shot(c.page, `list-${tag}`);
        if (width === 768) { // a tablet draws them 44px tall; a phone keeps the drawn size, with a 44px target (index.css)
          const small = await c.page.locator('main button:visible, main input:visible').evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.height < 43.5 && !e.closest('[data-page-header]'); }).map((e) => `${e.innerText || e.ariaLabel} ${Math.round(e.getBoundingClientRect().height)}`));
          check(`${tag}: every button is tall enough for a finger`, small.length === 0, small.slice(0, 8).join(' | '));
        }
        if (width === 390) {
          const toggle = c.page.locator('main button[aria-expanded="false"]').filter({ hasText: /trends|الاتجاهات/ });
          await toggle.click();
          await c.page.locator('section[aria-label] button[aria-expanded]').filter({ hasText: /^(Filters|عوامل التصفية|.*تصفية)/ }).first().click();
          check(`${tag}: with the filters and the charts open, still not`, await noSideways(c.page));
          await axeCheck(c.page, `${tag} filters`);
          await shot(c.page, `filters-${tag}`);
          await toggle.or(c.page.locator('main button[aria-expanded="true"]').filter({ hasText: /trends|الاتجاهات/ })).first().click();
        }
        await c.page.locator('[data-activity-figures] button').nth(1).click();
        await c.page.locator('[data-activity-task]').first().waitFor({ timeout: 15000 });
        await settle(c.page);
        check(`${tag}: the Tasks view doesn’t scroll sideways`, await noSideways(c.page));
        await axeCheck(c.page, `${tag} tasks`);
        await shot(c.page, `tasks-${tag}`);
        await c.ctx.close();
      });
    }
  }
}
await setLocale(admin, 'en');
check('no script errors on any page', errors.length === 0, errors.join(' | '));
await browser.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
