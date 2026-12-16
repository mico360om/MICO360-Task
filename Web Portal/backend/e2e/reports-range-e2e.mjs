/* global process, console, fetch, setTimeout, document, window, getComputedStyle */
/**
 * Reports date range (owner, 16 Dec 2026) end to end in a real Chrome against a local server: one period at the top of
 * Reports drives every section and export, and a period counts "the work in the period".
 * - The page opens on This month (the 1st to today, company time zone), and every report asks for it.
 * - Each quick choice (This month, Last month, This quarter, This year, Last 30 days) and a Custom range change every
 *   section: the project table, the tiles, Employee workload, Tasks by status and Trends & burndown.
 * - The numbers follow the rule against seeded tasks with known dates (a task carried over from last month, one
 *   completed last month, one completed this month, a new open one, an old finished one and a deleted one).
 * - The period stays in the address (a reload keeps it); the exports (Excel, PDF, CSV) carry it in their names and
 *   headers; Arabic (right to left) and a phone look right (screens saved).
 *
 *   node "Web Portal/backend/e2e/reports-range-e2e.mjs" --base http://localhost:4470 --db mysql://mico:mico@127.0.0.1:3470/rre2e [--headed]
 *
 * - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts
 *   (admin, omar…), started with ADMIN_TWO_STEP=off. The backend is built (dist: the xlsx / pdf readers).
 * - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
 * - Screens: REPORTS_RANGE_OUT, default C:/mico-dev/tmp/reports-range. Exit code 0 = all passed. The seeded project is
 *   left in the test database; the administrator's language is put back to English.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4470').replace(/\/+$/, '');
const API = `${BASE}/api/v1`;
const DB_URL = arg('db', 'mysql://mico:mico@127.0.0.1:3470/rre2e');
const OUT = path.resolve(process.env.REPORTS_RANGE_OUT || 'C:/mico-dev/tmp/reports-range');
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const { inspectXlsx } = await import(pathToFileURL(path.resolve(here, '../dist/src/lib/xlsx-inspect.js')).href);
const { inspectPdf } = await import(pathToFileURL(path.resolve(here, '../dist/src/lib/pdf-inspect.js')).href);

const backendRequire = createRequire(path.resolve(here, '../package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const { PrismaMariaDb } = backendRequire('@prisma/adapter-mariadb');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });
const RUN = Date.now().toString(36).slice(-5).toUpperCase();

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
    console.log(`FAIL ${title}: ${e?.message?.split('\n')[0]?.slice(0, 400) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 10000, every = 150 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ─────────────────────────────────────────── days (company time zone) ───────────────────────────────────────────
const config = await (await fetch(`${API}/config`)).json();
const TZ = config.data?.timeZone || 'Asia/Muscat';
const dayKey = (at) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
const shift = (key, days) => new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const offsetMs = (at) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at.getTime();
};
/** The instant a company day starts. */
const startOf = (key) => {
  const guess = Date.parse(`${key}T00:00:00Z`);
  return guess - offsetMs(new Date(guess - offsetMs(new Date(guess))));
};
const TODAY = dayKey(new Date());
const M1 = `${TODAY.slice(0, 7)}-01`;
const LM_END = shift(M1, -1);
const LM1 = `${LM_END.slice(0, 7)}-01`;
const lm = (d) => `${LM1.slice(0, 8)}${String(d).padStart(2, '0')}`;
const Q1 = `${TODAY.slice(0, 4)}-${String(Math.floor((+TODAY.slice(5, 7) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
const RANGES = {
  'This month': { from: M1, to: TODAY },
  'Last month': { from: LM1, to: LM_END },
  'This quarter': { from: Q1, to: TODAY },
  'This year': { from: `${TODAY.slice(0, 4)}-01-01`, to: TODAY },
  'Last 30 days': { from: shift(TODAY, -29), to: TODAY },
};
const CUSTOM = { from: LM1, to: TODAY };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (k, year = true) => `${+k.slice(8)} ${MONTHS[+k.slice(5, 7) - 1]}${year ? ` ${k.slice(0, 4)}` : ''}`;
/** As the page writes a period: "1 Dec – 16 Dec 2026". */
const words = ({ from, to }) => (from === to ? day(to) : `${day(from, from.slice(0, 4) !== to.slice(0, 4))} – ${day(to)}`);
/** As the exports write it: "1 Dec 2026 – 16 Dec 2026". */
const fullWords = ({ from, to }) => `${day(from)} – ${day(to)}`;

// ─────────────────────────────────────────── the seeded project ───────────────────────────────────────────
const admin = await prisma.user.findFirst({ where: { username: 'admin' } });
const omar = await prisma.user.findFirst({ where: { username: 'omar' } });
if (!admin || !omar) throw new Error('Seed the database with prisma/seed.ts first (admin, omar).');
const PROJECT = `Contoso Tower ${RUN}`;
const project = await prisma.project.create({
  data: { code: `CT${RUN}`, name: PROJECT, status: 'ACTIVE', createdById: admin.id, members: { create: [{ userId: admin.id }, { userId: omar.id }] } },
});
const todo = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', category: 'TODO', position: 0 } });
const done = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'Done', category: 'DONE', position: 1 } });
const at = (key, hourUtc = 6) => new Date(`${key}T${String(hourUtc).padStart(2, '0')}:00:00Z`);
const now = Date.now();
const C_CREATED = new Date(Math.min(at(M1).getTime(), now - 3 * 3600_000));
/** The seeded tasks: what the rule is checked against. */
const SEED = [
  { key: 'A', title: 'Carried over from last month (open, late)', created: at(lm(10)), due: at(lm(20), 0) },
  { key: 'B', title: 'Completed last month', created: at(lm(3)), completed: at(lm(12)), due: at(lm(15), 0) },
  { key: 'C', title: 'Completed this month', created: C_CREATED, completed: new Date(now - 3600_000), due: at(shift(TODAY, 5), 0) },
  { key: 'D', title: 'New this month (open)', created: new Date(now - 2 * 3600_000), due: at(shift(TODAY, 10), 0) },
  { key: 'E', title: 'Finished before last month', created: at(shift(LM1, -40)), completed: at(shift(LM1, -20)), due: at(shift(LM1, -15), 0) },
  { key: 'F', title: 'Deleted (never counted)', created: at(M1), deleted: new Date(now - 600_000) },
];
for (const [i, s] of SEED.entries()) {
  await prisma.task.create({
    data: {
      key: `CT${RUN}-${i + 1}`,
      title: `Northwind fit-out ${s.key}: ${s.title}`,
      projectId: project.id,
      columnId: s.completed ? done.id : todo.id,
      position: i,
      createdById: admin.id,
      createdAt: s.created,
      dueDate: s.due ?? null,
      completedAt: s.completed ?? null,
      deletedAt: s.deleted ?? null,
      assignees: { create: { userId: omar.id } },
    },
  });
}
/** The rule, for the seeded tasks: open in the period, finished in it, overdue at its end (or today). */
function expected({ from, to }) {
  const start = startOf(from);
  const end = startOf(shift(to, 1));
  const last = to < TODAY ? to : TODAY;
  const lastEnd = startOf(shift(last, 1));
  const counted = SEED.filter((s) => !s.deleted && s.created.getTime() < end && !(s.completed && s.completed.getTime() < start));
  const completed = counted.filter((s) => s.completed && s.completed.getTime() >= start && s.completed.getTime() < end).length;
  const overdue = counted.filter((s) => !(s.completed && s.completed.getTime() < lastEnd) && s.due && dayKey(s.due) < last).length;
  return { total: counted.length, completed, overdue };
}
console.log(`Today ${TODAY} (${TZ}); project ${PROJECT}. This month ${JSON.stringify(expected(RANGES['This month']))}, last month ${JSON.stringify(expected(RANGES['Last month']))}.`);

// ─────────────────────────────────────────── the API ───────────────────────────────────────────
async function login(identifier) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${API} running with ADMIN_TWO_STEP=off?`);
  return (await r.json()).data;
}
const adminSession = await login('admin');
const call = async (method, p, body) => {
  const r = await fetch(`${API}${p}`, { method, headers: { authorization: `Bearer ${adminSession.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
await call('PUT', '/users/me/preferences', { locale: 'en' });

// ─────────────────────────────────────────── the browser ───────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  iphone13: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
};
const asked = [];
async function fresh(device = 'desktop') {
  const context = await browser.newContext({ ...DEVICES[device], reducedMotion: 'reduce', acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/reports/')) asked.push(r.url());
  });
  return { context, page };
}
const shot = (page, name, fullPage = false) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage }).catch(() => {});
async function signIn(page, who = 'admin') {
  await page.goto(`${BASE}/login`);
  await page.locator('#identifier').waitFor({ timeout: 60000 });
  await page.locator('#identifier').fill(who);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForSelector('main#main-content', { timeout: 60000 });
}
async function openReports(page, query = '') {
  await page.goto(`${BASE}/reports${query}`);
  await page.getByRole('radio', { name: /^(This month|هذا الشهر)$/ }).waitFor({ state: 'attached', timeout: 30000 });
  await page.waitForLoadState('networkidle').catch(() => {});
}
const PATHS = ['/reports/projects', '/reports/status', '/reports/workload', '/reports/completion', '/reports/timeseries'];
/** Every report on the page was asked for this period (and the project, when given). */
const everyReportAsked = (r, projectId) =>
  until(async () =>
    PATHS.every((p) => asked.some((u) => u.includes(`/api/v1${p}?`) && u.includes(`from=${r.from}`) && u.includes(`to=${r.to}`) && (!projectId || u.includes(`projectId=${projectId}`)))),
  );
async function pickProject(page) {
  await page.getByRole('button', { name: 'Filter by project' }).click();
  await page.getByRole('option', { name: new RegExp(PROJECT) }).click();
}
/** The project's row of Project progress: [total, completed, pending, overdue]. */
const projectRow = (page) =>
  page.locator('section[aria-label="Project progress"] tbody tr', { hasText: PROJECT }).first().locator('td').allInnerTexts().then((c) => c.slice(1, 5).map(Number));
/** Omar's row of Employee workload: [assigned, completed, overdue]. */
const omarRow = (page) =>
  page.locator('section[aria-label="Employee workload"] tbody tr', { hasText: 'Omar' }).first().locator('td').allInnerTexts().then((c) => c.slice(1, 4).map(Number));
/** A summary tile's or trend figure's number, by its label. */
const figure = (page, label) =>
  page.evaluate((l) => {
    const el = [...document.querySelectorAll('span.eyebrow, div.text-xs')].find((e) => e.textContent?.trim() === l);
    return el?.previousElementSibling?.textContent?.trim() ?? null;
  }, label);
const periodWords = (page) => page.locator('[data-period-words]').innerText();
const trendCaption = (page) => page.locator('section.card', { hasText: 'Trends & burndown' }).locator('p').first().innerText();
/** The figures the page shows for the seeded project, each section. */
async function shown(page) {
  const [total, completed, pending, overdue] = await projectRow(page);
  const [assigned, oCompleted, oOverdue] = await omarRow(page);
  return {
    table: { total, completed, overdue, pending },
    tiles: { total: Number(await figure(page, 'Total tasks')), completed: Number(await figure(page, 'Completed')), overdue: Number(await figure(page, 'Overdue')) },
    workload: { total: assigned, completed: oCompleted, overdue: oOverdue },
    trendCompleted: Number(await figure(page, 'Completed in range')),
  };
}
async function lastStatus(r) {
  const res = await call('GET', `/reports/status?projectId=${project.id}&from=${r.from}&to=${r.to}`);
  return Object.values(res.body.data).reduce((a, b) => a + b, 0);
}
/** Waits until every section shows the rule's numbers for this period. */
async function sectionsMatch(page, label, r) {
  const want = expected(r);
  const ok = await until(async () => {
    const s = await shown(page);
    return same(s.table, { ...want, pending: want.total - want.completed }) && same(s.tiles, want) && same(s.workload, want) && s.trendCompleted === want.completed ? s : null;
  }, { timeout: 15000 });
  const s = ok || (await shown(page).catch((e) => e.message));
  check(`${label}: the project table, tiles, workload and trend show ${JSON.stringify(want)}`, !!ok, JSON.stringify(s));
  check(`${label}: Tasks by status counts the same ${want.total} tasks`, (await lastStatus(r)) === want.total);
  check(`${label}: the period in words — "${words(r)}"`, (await periodWords(page)) === words(r), await periodWords(page));
  check(`${label}: the trend card names the same period`, (await trendCaption(page)).includes(words(r)), await trendCaption(page));
}

const downloads = path.join(OUT, 'downloads');
fs.mkdirSync(downloads, { recursive: true });
async function download(page, button) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: button, exact: true }).click()]);
  const file = path.join(downloads, dl.suggestedFilename());
  await dl.saveAs(file);
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(file) };
}
async function pickExport(page, name) {
  await page.getByRole('button', { name: 'Report to export' }).click();
  await page.getByRole('option', { name }).click();
}

const { context, page } = await fresh('desktop');
await signIn(page);

await block('Opens on This month (company time zone)', async () => {
  asked.length = 0;
  await openReports(page);
  check('This month is chosen', await page.getByRole('radio', { name: 'This month' }).isChecked());
  check(`every report asks for ${M1} – ${TODAY}`, !!(await everyReportAsked(RANGES['This month'])));
  check('the address stays plain (This month is the default)', !new URL(page.url()).search.includes('range') && !new URL(page.url()).search.includes('from'));
  check('no date boxes until Custom', (await page.getByLabel('From date').count()) === 0);
});

await block('This month for the seeded project: work in the period', async () => {
  asked.length = 0;
  await pickProject(page);
  check('every report asks for the project and the period', !!(await everyReportAsked(RANGES['This month'], project.id)));
  const want = expected(RANGES['This month']);
  // A carried-over open task (A) counts; B finished last month doesn't; C finished this month; D new; F deleted.
  check('This month by the rule: 3 tasks (carried-over A, C, D), 1 completed (C), 1 overdue (A)', same(want, { total: 3, completed: 1, overdue: 1 }), JSON.stringify(want));
  await sectionsMatch(page, 'This month', RANGES['This month']);
  check('"Overdue now" for a period up to today', (await figure(page, 'Overdue now')) === String(want.overdue));
  await shot(page, 'reports-en-desktop', true);
});

for (const label of ['Last month', 'This quarter', 'This year', 'Last 30 days']) {
  await block(`${label}`, async () => {
    asked.length = 0;
    await page.getByRole('radio', { name: label }).check();
    check(`${label} is chosen`, await page.getByRole('radio', { name: label }).isChecked());
    check(`every report asks for ${RANGES[label].from} – ${RANGES[label].to}`, !!(await everyReportAsked(RANGES[label], project.id)));
    if (label === 'Last month') {
      const want = expected(RANGES[label]);
      check('Last month by the rule: 2 tasks (A open, B completed), 1 completed (B), 1 overdue at its end (A)', same(want, { total: 2, completed: 1, overdue: 1 }), JSON.stringify(want));
      check(`"Overdue on ${day(LM_END, false)}" for a past month`, (await until(() => figure(page, `Overdue on ${day(LM_END, false)}`))) === String(want.overdue));
    }
    await sectionsMatch(page, label, RANGES[label]);
  });
}

await block('The period stays in the address; a reload keeps it', async () => {
  await page.getByRole('radio', { name: 'Last month' }).check();
  await until(async () => new URL(page.url()).searchParams.get('range') === 'lastMonth');
  check('?range=lastMonth', new URL(page.url()).searchParams.get('range') === 'lastMonth', page.url());
  asked.length = 0;
  await page.reload();
  await page.getByRole('radio', { name: 'Last month' }).waitFor({ state: 'attached' });
  check('after a reload, Last month is still chosen', await until(() => page.getByRole('radio', { name: 'Last month' }).isChecked()));
  check('…and every report asks for it', !!(await everyReportAsked(RANGES['Last month'])));
  await pickProject(page);
});

await block('Custom: two date boxes (the end may be today; a whole past month is fine)', async () => {
  asked.length = 0;
  await page.getByRole('radio', { name: 'Custom' }).check();
  check('the date boxes open with the period shown', (await page.getByLabel('From date').inputValue()) === LM1 && (await page.getByLabel('To date').inputValue()) === LM_END);
  await page.getByLabel('To date').fill(TODAY);
  await page.getByLabel('To date').blur();
  check(`every report asks for ${CUSTOM.from} – ${CUSTOM.to}`, !!(await everyReportAsked(CUSTOM, project.id)));
  const want = expected(CUSTOM);
  check('Last month to today by the rule: 4 tasks, 2 completed, 1 overdue', same(want, { total: 4, completed: 2, overdue: 1 }), JSON.stringify(want));
  await sectionsMatch(page, 'Custom', CUSTOM);
  check('the address keeps the days', new URL(page.url()).searchParams.get('from') === CUSTOM.from && new URL(page.url()).searchParams.get('to') === CUSTOM.to, page.url());
  // A day after today is refused, with the reason.
  await page.getByLabel('To date').fill(shift(TODAY, 3));
  await page.getByLabel('To date').blur();
  const alert = await until(() => page.getByRole('alert').first().innerText());
  check('an end after today is refused and says so', /can’t be after today/.test(alert ?? ''), alert);
  await page.getByLabel('To date').fill(TODAY);
  await page.getByLabel('To date').blur();
  check('putting it right clears the message', !!(await until(async () => (await page.getByRole('alert').count()) === 0)));
  await shot(page, 'reports-en-custom');
});

await block('The exports carry the period', async () => {
  await page.getByRole('radio', { name: 'Last month' }).check();
  await everyReportAsked(RANGES['Last month'], project.id);
  const span = `${LM1}-to-${LM_END}`;
  const xlsx = await download(page, 'Excel');
  check(`the full report's Excel file is named for the period (${xlsx.name})`, xlsx.name.includes(span));
  const book = inspectXlsx(xlsx.bytes);
  check(`its header says "Period: ${fullWords(RANGES['Last month'])}"`, book.text[0].join(' ').includes(`Period: ${fullWords(RANGES['Last month'])}`), book.text[0].slice(0, 4).join(' | '));
  const listed = book.text[book.sheets.indexOf('Tasks')].join(' ');
  check('its task list holds last month’s work only (A and B; not C, D, E or the deleted F)', listed.includes('Northwind fit-out A') && listed.includes('Northwind fit-out B') && !/Northwind fit-out [CDEF]/.test(listed));
  const pdf = await download(page, 'PDF');
  check(`the full report's PDF is named for the period (${pdf.name})`, pdf.name.includes(span) && pdf.name.endsWith('.pdf'));
  check('its header says the period', inspectPdf(pdf.bytes).pages.flat().join(' ').includes(`Period: ${fullWords(RANGES['Last month'])}`));
  for (const [report, button, ext] of [['Project performance', 'CSV', 'csv'], ['Employee workload', 'PDF', 'pdf'], ['Task status', 'Excel', 'xlsx'], ['Completion trend', 'CSV', 'csv']]) {
    await pickExport(page, report);
    const file = await download(page, button);
    check(`${report} (${ext}) is named for the period (${file.name})`, file.name.includes(span) && file.name.endsWith(`.${ext}`));
  }
  await pickExport(page, 'Project performance');
  const csv = (await download(page, 'CSV')).bytes.toString('utf8');
  const row = csv.split(/\r?\n/).find((l) => l.includes(PROJECT)) ?? '';
  const want = expected(RANGES['Last month']);
  check(`the CSV's row counts the period (${want.total} tasks, ${want.completed} completed, ${want.overdue} overdue)`, row.includes(`,${want.total},${want.completed},${want.overdue},`), row);
});

await context.close();

await block('Arabic (right to left)', async () => {
  await call('PUT', '/users/me/preferences', { locale: 'ar' });
  const { context: c, page: p } = await fresh('desktop');
  try {
    await signIn(p);
    await openReports(p, '?range=lastMonth');
    check('the page is right to left', (await p.evaluate(() => document.documentElement.dir)) === 'rtl');
    check('the quick choices are in Arabic, Last month chosen', await p.getByRole('radio', { name: 'الشهر الماضي' }).isChecked());
    for (const name of ['هذا الشهر', 'هذا الربع', 'هذا العام', 'آخر 30 يومًا', 'مخصص']) check(`"${name}" is offered`, (await p.getByRole('radio', { name }).count()) === 1);
    const w = await p.locator('[data-period-words]').innerText();
    check('the period in words is in Arabic', /[\u0600-\u06FF]/.test(w), w);
    check('nothing spills sideways', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p.getByRole('radio', { name: 'مخصص' }).check();
    await shot(p, 'reports-ar-desktop', true);
    const xlsx = await download(p, 'Excel');
    check('the Arabic Excel file says the period in Arabic (الفترة)', inspectXlsx(xlsx.bytes).text[0].join(' ').includes('الفترة'));
  } finally {
    await c.close();
  }
});

await block('A phone (iPhone 13), English and Arabic', async () => {
  for (const lang of ['en', 'ar']) {
    await call('PUT', '/users/me/preferences', { locale: lang });
    const { context: c, page: p } = await fresh('iphone13');
    try {
      await signIn(p);
      await openReports(p);
      check(`${lang}: nothing spills sideways`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      const radios = await p.getByRole('radio').count();
      check(`${lang}: the six choices are there`, radios >= 6);
      // On a phone a choice keeps its drawn size; its tap target (an invisible box centred on it) is 44 px.
      const target = await p.locator('label:has(input[name="reports-period"])').first().evaluate((el) => {
        const after = getComputedStyle(el, "::after");
        return { w: parseFloat(after.width), h: parseFloat(after.height) };
      });
      check(`${lang}: a choice is big enough to tap (a 44 px target)`, target.w >= 43.5 && target.h >= 43.5, JSON.stringify(target));
      await p.locator('label:has(input[name="reports-period"])').nth(1).tap();
      check(`${lang}: tapping Last month applies it`, !!(await everyReportAsked(RANGES['Last month'])));
      await p.locator('label:has(input[name="reports-period"])').nth(5).tap();
      check(`${lang}: Custom opens the date boxes on a phone`, (await p.locator('input[type="date"]').count()) === 2);
      check(`${lang}: still nothing spills sideways`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await shot(p, `reports-${lang}-phone`);
    } finally {
      await c.close();
    }
  }
  await call('PUT', '/users/me/preferences', { locale: 'en' });
});

check('no page errors', errors.length === 0, errors.join(' | '));
await call('PUT', '/users/me/preferences', { locale: 'en' }).catch(() => {});
await browser.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed. Screens in ${OUT}`);
process.exit(fail ? 1 : 0);
