/* global process, console, fetch, setTimeout, document, window, location, URLSearchParams */
// The Management page's filters end to end, in a real Chrome against a local server: choosing projects, the owner,
// each status chip on and off (Completed and Archived too), the 4 / 12 / 26 week periods, Clear filters, a reload with
// the filters in the address and Back to the page. For each, every section follows: the header, the tiles, Project
// health, the KPI table, Waiting for approval, Inspections, People and workload, Trends, a list opened from a number
// and the PDF — each compared with what the server answers for the same filters, and the server's answer checked
// against the filters themselves (every project shown matches them). The Projects and Owner lists offer the right
// choices, and a project or owner that the other filters leave out is said so, never silently.
//
//   node "Web Portal/backend/e2e/management-filters-e2e.mjs" --web http://localhost:4460 --db mysql://mico:mico@127.0.0.1:3460/mgmtfix [--headed]
//
// - The server: API and built website on --web (a database seeded with prisma/seed.ts), started with ADMIN_TWO_STEP=off.
// - --db: the same database. The demo projects this check needs (Contoso Tower, Fabrikam Plant, Northwind Depot, Acme
//   Yard, Acme Plaza — one in each status, tasks and inspections over 26 weeks) are added once, through the built
//   server's own database client (dist/), when they aren't there yet.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one.
// - Screens: MGMT_FILTERS_OUT, default C:/mico-dev/tmp/mgmtfix/e2e. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const WEB = arg('web', 'http://localhost:4460').replace(/\/+$/, '');
const API = `${WEB}/api/v1`;
const DB = arg('db', process.env.DATABASE_URL ?? '');
const OUT = path.resolve(process.env.MGMT_FILTERS_OUT || 'C:/mico-dev/tmp/mgmtfix/e2e');
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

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
    console.log(`FAIL ${title}: ${e?.message?.split('\n')[0]?.slice(0, 300) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const show = (a) => [...a].sort().join(', ') || '(none)';
// The seed's project codes and DEMO's (below): the projects the expected lists name.
const KNOWN_CODES = new Set(['MICO', 'MOB', 'RIG', 'SUP', 'FIN', 'CON', 'FAB', 'NOR', 'ACY', 'ACP']);

// ── The demo projects ───────────────────────────────────────────────────────────────────────────────
const DEMO = [
  { code: 'CON', name: 'Contoso Tower', status: 'ACTIVE', owner: 'omar', team: ['omar', 'sara', 'nadia'] },
  { code: 'FAB', name: 'Fabrikam Plant', status: 'ON_HOLD', owner: 'sara', team: ['sara', 'yusuf'] },
  { code: 'NOR', name: 'Northwind Depot', status: 'COMPLETED', owner: 'omar', team: ['omar', 'imran'] },
  { code: 'ACY', name: 'Acme Yard', status: 'ARCHIVED', owner: 'bilal', team: ['bilal', 'mariam'] },
  { code: 'ACP', name: 'Acme Plaza', status: 'PLANNING', owner: 'sara', team: ['sara', 'hassan'] },
];

async function login(identifier) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${API} running with ADMIN_TWO_STEP=off?`);
  return (await r.json()).data;
}
const get = async (session, p, pick = null) => {
  const r = await fetch(`${API}${p}`, { headers: { authorization: `Bearer ${session.accessToken}`, ...(pick ? { 'X-Company-Id': pick } : {}) } });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`GET ${p}: ${r.status} ${JSON.stringify(body)}`);
  return body.data;
};

const SECOND_COMPANY = 'Fabrikam Holdings';

async function seedDemo(admin) {
  const have = (await get(admin, '/projects')).map((p) => p.code);
  const second = (await get(admin, '/companies')).some((c) => c.name === SECOND_COMPANY);
  if (DEMO.every((p) => have.includes(p.code)) && second) return;
  if (!DB) throw new Error('The demo projects are missing: give --db <DATABASE_URL> to add them.');
  const { createPrismaClient } = await import(pathToFileURL(path.resolve(here, '../dist/src/lib/prisma-adapter.js')).href);
  const prisma = createPrismaClient(DB);
  if (DEMO.every((p) => have.includes(p.code))) {
    await secondCompany(prisma);
    await prisma.$disconnect();
    return;
  }
  await seedProjects(prisma, admin, have);
  await secondCompany(prisma);
  await prisma.$disconnect();
  console.log('Added the demo projects.');
}

/** A second company with Fabrikam Plant in it only: the company picker in the top bar has a choice to make. */
async function secondCompany(prisma) {
  if (await prisma.company.findFirst({ where: { name: SECOND_COMPANY } })) return;
  const company = await prisma.company.create({ data: { name: SECOND_COMPANY, code: 'FABH' } });
  const people = await prisma.user.findMany({ where: { username: { in: ['admin', 'sara', 'yusuf', 'omar'] } }, select: { id: true } });
  for (const u of people) await prisma.companyMember.create({ data: { companyId: company.id, userId: u.id } });
  const fab = await prisma.project.findFirst({ where: { code: 'FAB' } });
  await prisma.projectCompany.deleteMany({ where: { projectId: fab.id } });
  await prisma.projectCompany.create({ data: { projectId: fab.id, companyId: company.id } });
  await prisma.project.update({ where: { id: fab.id }, data: { mainCompanyId: company.id } });
}

async function seedProjects(prisma, admin, have) {
  const DAY = 86_400_000;
  const now = Date.now();
  const ago = (d) => new Date(now - d * DAY);
  const dayOf = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const users = Object.fromEntries((await prisma.user.findMany({ select: { id: true, username: true } })).map((u) => [u.username, u.id]));
  // Owners for the seed's own projects (one left without).
  for (const [code, who] of [['MICO', 'omar'], ['RIG', 'zara'], ['FIN', 'bilal'], ['SUP', 'sara']]) await prisma.project.updateMany({ where: { code }, data: { ownerId: users[who] } });
  const sections = [{ id: 's1', title: 'Site', items: [{ id: 'i1', type: 'PASS_FAIL', label: 'Guard rails in place' }, { id: 'i2', type: 'PASS_FAIL', label: 'Fire exits clear' }, { id: 'i3', type: 'PASS_FAIL', label: 'Tools stored' }] }];
  const form = await prisma.inspectionForm.create({ data: { title: 'Site safety walk', sections, createdById: users.admin } });
  for (const [pi, p] of DEMO.entries()) {
    if (have.includes(p.code)) continue;
    const res = await fetch(`${API}/projects`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.accessToken}` }, body: JSON.stringify({ code: p.code, name: p.name, ownerId: users[p.owner], memberIds: p.team.map((u) => users[u]) }) });
    if (!res.ok) throw new Error(`Couldn't make ${p.code}: ${await res.text()}`);
    const id = (await res.json()).data.id;
    const cols = await prisma.kanbanColumn.findMany({ where: { projectId: id } });
    const todo = cols.find((c) => c.category === 'TODO');
    const done = cols.find((c) => c.category === 'DONE');
    let k = 1000;
    const task = async (d) => {
      k++;
      const t = await prisma.task.create({
        data: { key: `${p.code}-${k}`, title: d.title, projectId: id, columnId: d.doneAt ? done.id : todo.id, createdById: users.admin, dueDate: d.due ?? null, completedAt: d.doneAt ?? null, inspectionFormId: d.check ? form.id : null, createdAt: d.created, isMilestone: !!d.milestone, ...(d.waiting ? { needsApproval: true, approvalRequestedAt: new Date() } : {}) },
      });
      await prisma.taskAssignee.create({ data: { taskId: t.id, userId: users[p.team[k % p.team.length]] } });
      return t;
    };
    // Tasks over 26 weeks: one every ~9 days, two in three done; the open ones past their due day are late.
    const open = [];
    for (let i = 0; i < 20; i++) {
      const created = ago(175 - i * 9 - pi);
      const isDone = i % 3 !== 0;
      const t = await task({ title: `${p.name} task ${i + 1}`, created, due: dayOf(new Date(created.getTime() + 14 * DAY)), doneAt: isDone ? new Date(Math.min(now - DAY, created.getTime() + (10 + (i % 7)) * DAY)) : null, waiting: i === 19 && pi < 3 });
      if (!isDone && i !== 19) open.push(t);
    }
    if (p.status === 'ACTIVE' || p.status === 'ON_HOLD') await task({ title: `${p.name} handover`, created: ago(60), due: dayOf(ago(5)), milestone: true });
    // A check every 3 weeks (one in four missed), each done one with its finished inspection: 13–26 weeks ago and within 4.
    let last = null;
    for (let w = 0; w < 9; w++) {
      const due = dayOf(ago(170 - w * 21 + pi));
      const missed = w % 4 === 3;
      const finishedAt = new Date(due.getTime() + 8 * 3600_000);
      const t = await task({ title: `${p.name} safety walk ${w + 1}`, created: new Date(due.getTime() - 7 * DAY), due, doneAt: missed ? null : finishedAt, check: true });
      if (missed) continue;
      const inspector = users[p.team[0]];
      last = await prisma.inspection.create({ data: { projectId: id, formId: form.id, formVersion: 1, title: 'Site safety walk', structure: { sections }, place: `Zone ${w + 1}`, taskId: t.id, status: 'FINISHED', inspectorId: inspector, startedById: inspector, startedAt: finishedAt, finishedAt, itemCount: 3 } });
      const failed = (w + pi) % 2 === 0 ? 'i2' : null;
      for (const item of ['i1', 'i2', 'i3']) await prisma.inspectionAnswer.create({ data: { inspectionId: last.id, itemId: item, result: item === failed ? 'FAIL' : 'PASS', editedAt: finishedAt, answeredById: inspector } });
    }
    // A follow-up from the last inspection (open task), on three of them.
    if (last && ['CON', 'ACY', 'ACP'].includes(p.code) && open[0]) await prisma.inspectionFollowUp.create({ data: { inspectionId: last.id, itemId: 'i2', taskId: open[0].id, createdById: users[p.team[0]] } });
    await prisma.actionItem.create({ data: { projectId: id, description: `${p.name}: send the weekly photos`, assigneeId: users[p.team[1]], dueDate: ago(3), createdById: users.admin } });
    await prisma.project.update({ where: { id }, data: { status: p.status } });
  }
}

// ── What the page should show ───────────────────────────────────────────────────────────────────────
const DEFAULT_STATUSES = ['PLANNING', 'ACTIVE', 'ON_HOLD'];
const ALL_STATUSES = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'];
/** The filters as the page keeps them in the address (?projects=&owner=&status=&weeks=). */
function filtersOf(search) {
  const p = new URLSearchParams(search);
  const list = (v) => (v ?? '').split(',').filter(Boolean);
  const st = ALL_STATUSES.filter((s) => list(p.get('status')).includes(s));
  const w = Number(p.get('weeks'));
  return { projectIds: list(p.get('projects')), ownerId: p.get('owner') || null, statuses: st.length ? st : DEFAULT_STATUSES, weeks: [4, 12, 26].includes(w) ? w : 12 };
}
const apiQuery = (f) => {
  const q = new URLSearchParams();
  if (f.projectIds.length) q.set('projectIds', f.projectIds.join(','));
  if (f.ownerId) q.set('ownerId', f.ownerId);
  q.set('status', f.statuses.join(','));
  q.set('weeks', String(f.weeks));
  return q.toString();
};

/** What the page shows, read from the screen. */
const readScreen = (page) =>
  page.evaluate(() => {
    const main = document.querySelector('[data-page="management"]');
    const sec = (id) => main.querySelector(`section[aria-labelledby="${id}"]`);
    const tiles = {};
    for (const el of main.querySelectorAll('.card .eyebrow')) {
      const tile = el.closest('.card');
      const value = tile.querySelector('.font-display')?.textContent.trim();
      if (value !== undefined) tiles[el.textContent.trim()] = value;
    }
    const figures = {};
    for (const f of sec('mgmt-inspections')?.querySelectorAll('.rounded-xl.border') ?? []) {
      const label = f.querySelector('.text-xs.font-semibold')?.textContent.trim();
      if (label) figures[label] = f.querySelector('.text-xl')?.textContent.trim();
    }
    const health = sec('mgmt-health');
    const people = sec('mgmt-people');
    const trends = sec('mgmt-trends');
    const approvals = sec('mgmt-approvals');
    const kpis = main.querySelector('[data-kpis="management"]');
    return {
      search: location.search,
      header: main.querySelector('p.mb-3')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      tiles,
      health: [...(health?.querySelectorAll('tbody tr td:nth-child(2) .font-semibold') ?? [])].map((x) => x.textContent.trim()),
      healthEmpty: health?.querySelector('tbody') ? null : health?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      kpis: [...(kpis?.querySelectorAll('tbody th') ?? [])].map((x) => x.textContent.trim().replace(/^[A-Z]{2}/, '')),
      kpiNote: kpis?.querySelector('p')?.textContent.trim() ?? '',
      kpiEmpty: kpis && !kpis.querySelector('tbody') ? kpis.textContent : null,
      approvals: approvals ? [...approvals.querySelectorAll('li bdi')].map((x) => x.textContent.trim()) : null,
      approvalsTotal: approvals?.querySelector('h2 + p')?.parentElement?.parentElement?.textContent.match(/In all:\s*(\d+)/)?.[1] ?? null,
      figures,
      people: [...(people?.querySelectorAll('tbody tr td:first-child bdi') ?? [])].map((x) => x.textContent.trim()),
      trendsNote: trends?.querySelector('h2 + p')?.textContent.trim() ?? '',
      chips: Object.fromEntries([...main.querySelectorAll('fieldset input[type=checkbox]')].map((i) => [i.parentElement.textContent.trim(), i.checked])),
      period: [...main.querySelectorAll('input[name=mgmt-period]')].find((i) => i.checked)?.parentElement.textContent.trim() ?? '',
      picker: main.querySelector('button[aria-haspopup="dialog"]')?.textContent.trim() ?? '',
      owner: main.querySelector('[aria-label="Owner"]')?.textContent.trim() ?? '',
      clear: !![...main.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Clear filters'),
      nowTags: [health, people].filter((s) => [...(s?.querySelectorAll('h2 + span') ?? [])].some((x) => x.textContent.trim() === 'Now')).length,
      kpiOwnPeriod: !!kpis?.textContent.includes('Uses its own period, not the 4 / 12 / 26 weeks.'),
    };
  });

const STATUS_WORD = { PLANNING: 'Planning', ACTIVE: 'Active', ON_HOLD: 'On hold', COMPLETED: 'Completed', ARCHIVED: 'Archived' };
const people = {};
const admin = await login('admin');
await seedDemo(admin);
people.admin = admin;
people.omar = await login('omar');
const allProjects = await get(admin, '/projects');
const idOf = Object.fromEntries(allProjects.map((p) => [p.code, p.id]));

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function open(who, at = '/management') {
  const s = people[who];
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true });
  await context.addInitScript((s) => {
    if (window.sessionStorage.getItem('mgmt-e2e-init')) return;
    window.sessionStorage.setItem('mgmt-e2e-init', '1');
    window.localStorage.setItem('mico360.accessToken', s.accessToken);
    window.localStorage.setItem('mico360.refreshToken', s.refreshToken);
    window.localStorage.setItem('mico360.user', JSON.stringify(s.user));
  }, s);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  const asked = [];
  page.on('request', (r) => {
    if (/\/api\/v1\/(management|kpis)\//.test(r.url())) asked.push(decodeURIComponent(r.url().slice(API.length)));
  });
  await page.goto(`${WEB}${at}`);
  await page.waitForSelector('[data-page="management"] section[aria-labelledby="mgmt-health"]', { timeout: 60000 });
  return { page, context, asked };
}
/** Wait until the page has settled: no request on its way and the figures for the address shown. */
async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForFunction(() => !document.querySelector('[data-page="management"] .opacity-60'), null, { timeout: 30000 }).catch(() => {});
  await sleep(250);
}

/** Every section against the server's answer for the filters in the address, and that answer against the filters. */
async function compare(page, who, label, { expectCodes, sheet = false, pick = null } = {}) {
  await settle(page);
  const ui = await readScreen(page);
  const f = filtersOf(ui.search);
  const o = await get(people[who], `/management/overview?${apiQuery(f)}`, pick);
  const k = await get(people[who], `/kpis/management?${apiQuery(f)}`, pick);
  const pre = `${label}:`;
  // The server's answer follows the filters.
  const shown = o.projects;
  check(`${pre} server echoes the filters`, same(o.filters.statuses, f.statuses) && o.filters.weeks === f.weeks && (o.filters.ownerId ?? null) === f.ownerId && same(o.filters.projectIds, f.projectIds), JSON.stringify(o.filters));
  check(
    `${pre} every project shown matches the filters`,
    shown.every((p) => f.statuses.includes(p.status) && (!f.ownerId || p.owner?.id === f.ownerId) && (!f.projectIds.length || f.projectIds.includes(p.id))),
    shown.map((p) => `${p.code}:${p.status}:${p.owner?.name}`).join(' '),
  );
  const optionIds = o.options.projects.map((p) => p.id);
  const ownerOf = Object.fromEntries(allProjects.map((p) => [p.id, p.ownerId ?? null]));
  const statusOf = Object.fromEntries(o.options.projects.map((p) => [p.id, p.status]));
  const wanted = optionIds.filter((id) => f.statuses.includes(statusOf[id]) && (!f.ownerId || ownerOf[id] === f.ownerId) && (!f.projectIds.length || f.projectIds.includes(id)));
  check(`${pre} no project that matches is left out`, same(shown.map((p) => p.id), wanted), `${show(shown.map((p) => p.code))} vs ${wanted.length}`);
  // Only this check's own projects (the seed's and DEMO): other e2e scripts run against the same database may have
  // added projects of their own (1.43.0 battery), which the checks above still cover.
  const ours = shown.map((p) => p.code).filter((c) => KNOWN_CODES.has(c));
  if (expectCodes) check(`${pre} the projects are ${show(expectCodes)}`, same(ours, expectCodes), show(ours));
  check(`${pre} period is ${f.weeks} weeks (server)`, o.period.weeks === f.weeks && o.trends.length === f.weeks, `${o.period.weeks}/${o.trends.length}`);
  check(`${pre} KPI table rows = the projects shown (server)`, same(k.rows.map((r) => r.project.id), shown.map((p) => p.id)), `${show(k.rows.map((r) => r.project.code))}`);
  // The screen.
  check(`${pre} period button ${f.weeks} weeks is on`, ui.period === `${f.weeks} weeks`, ui.period);
  check(`${pre} status chips match the address`, ALL_STATUSES.every((s) => ui.chips[STATUS_WORD[s]] === f.statuses.includes(s)), JSON.stringify(ui.chips));
  check(`${pre} header: last ${f.weeks} weeks`, ui.header.includes(`last ${f.weeks} weeks`), ui.header);
  // The header says what is shown (it said "All projects" whatever the filters).
  const defaultStatuses = same(f.statuses, ['PLANNING', 'ACTIVE', 'ON_HOLD']);
  const narrowed = f.projectIds.length > 0 || !!f.ownerId || !defaultStatuses;
  const lead = o.myProjectsOnly ? 'Only my projects' : o.scope === 'RUN' ? 'The projects you run' : null;
  const total = o.options.projects.length;
  const words = [
    ...(lead ? [lead] : []),
    narrowed ? `${shown.length} of ${total} project${total === 1 ? '' : 's'}` : lead ? `${shown.length} project${shown.length === 1 ? '' : 's'}` : 'All projects',
    ...(f.ownerId ? [`Owner: ${o.options.owners.find((p) => p.id === f.ownerId)?.name}`] : []),
    ...(defaultStatuses ? [] : [ALL_STATUSES.filter((s) => f.statuses.includes(s)).map((s) => STATUS_WORD[s]).join(', ')]),
  ].join(' · ');
  check(`${pre} header says “${words}”`, ui.header.startsWith(`${words} · last`), ui.header);
  check(`${pre} the “now” figures and the KPI table’s own period are marked`, ui.nowTags === 2 && ui.kpiOwnPeriod, `${ui.nowTags} ${ui.kpiOwnPeriod}`);
  check(`${pre} tiles: projects ${o.tiles.projects}, red ${o.tiles.red}, late ${o.tiles.lateTasks}, missing ${o.tiles.missingChecks}`,
    ui.tiles.Projects === String(o.tiles.projects) && ui.tiles['In red'] === String(o.tiles.red) && ui.tiles['Late tasks'] === String(o.tiles.lateTasks) && ui.tiles['Missing checks'] === String(o.tiles.missingChecks),
    JSON.stringify(ui.tiles));
  check(`${pre} tiles: checks done ${o.tiles.checksDone} of ${o.tiles.checksDue}, follow-ups ${o.tiles.openFollowUps}`, ui.tiles['Checks done'] === `${o.tiles.checksDone} of ${o.tiles.checksDue}` && ui.tiles['Open follow-ups'] === String(o.tiles.openFollowUps), JSON.stringify(ui.tiles));
  check(`${pre} Project health lists ${shown.length} projects`, same(ui.health, shown.map((p) => p.name)), `${show(ui.health)} vs ${show(shown.map((p) => p.name))}`);
  check(`${pre} KPI table lists the same projects`, same(ui.kpis, shown.map((p) => p.name)), `${show(ui.kpis)}`);
  check(`${pre} Waiting for approval: ${o.approvals.total} in ${show(o.approvals.projects.map((p) => p.code))}`, ui.approvals !== null && same(ui.approvals, o.approvals.projects.map((p) => p.name)) && (ui.approvalsTotal ?? '0') === String(o.approvals.total), `${show(ui.approvals ?? [])} total ${ui.approvalsTotal}`);
  const ins = o.inspections;
  const nothing = ins.due === 0 && ins.finished === 0 && ins.missing === 0 && ins.openFollowUps === 0;
  check(`${pre} Inspections: due ${ins.due}, done ${ins.done}, missing ${ins.missing}, finished ${ins.finished}`,
    nothing ? Object.keys(ui.figures).length === 0 : ui.figures['Checks due'] === String(ins.due) && ui.figures.Done === String(ins.done) && ui.figures['Missing now'] === String(ins.missing) && ui.figures['Inspections finished'] === String(ins.finished),
    JSON.stringify(ui.figures));
  check(`${pre} People and workload: ${o.people.length} people`, same(ui.people, o.people.map((p) => p.name)), `${show(ui.people)} vs ${show(o.people.map((p) => p.name))}`);
  check(`${pre} Trends: ${f.weeks} weeks`, ui.trendsNote.startsWith(`${f.weeks} weeks from`), ui.trendsNote);
  if (sheet && o.tiles.lateTasks > 0) {
    await page.getByRole('button', { name: /late tasks? in (all projects|the projects you run|.*): show the list/ }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('status').filter({ hasText: /\d/ }).waitFor({ timeout: 20000 });
    const status = (await dialog.getByRole('status').textContent()) ?? '';
    const listed = await get(people[who], `/management/items?${apiQuery(f)}&metric=late-tasks`, pick);
    check(`${pre} the Late tasks list says ${o.tiles.lateTasks}`, status.includes(String(o.tiles.lateTasks)) && listed.total === o.tiles.lateTasks, `${status} / ${listed.total}`);
    check(`${pre} the Late tasks list is only from the projects shown`, listed.rows.every((r) => shown.some((p) => p.id === r.project?.id)));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' }).catch(() => {});
  }
  return { ui, o, f };
}

async function pdfAsked(page, asked) {
  asked.length = 0;
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: 'Download PDF' }).click()]);
  const file = path.join(OUT, `overview-${Date.now()}.pdf`);
  await download.saveAs(file);
  const bytes = fs.statSync(file).size;
  fs.rmSync(file, { force: true });
  return { url: asked.find((u) => u.startsWith('/management/overview.pdf')) ?? '', bytes };
}

// ── The checks ──────────────────────────────────────────────────────────────────────────────────────
await block('Administrator: defaults, the period and each status chip', async () => {
  const { page, context, asked } = await open('admin');
  let r = await compare(page, 'admin', 'defaults', { expectCodes: ['ACP', 'CON', 'FAB', 'FIN', 'MICO', 'MOB', 'RIG', 'SUP'], sheet: true });
  check('defaults: the address has no filters', r.ui.search === '', r.ui.search);
  check('defaults: no Clear filters button', !r.ui.clear);
  const weeks = {};
  for (const w of [4, 26, 12]) {
    await page.locator('label', { hasText: new RegExp(`^${w} weeks$`) }).click();
    r = await compare(page, 'admin', `${w} weeks`);
    weeks[w] = r.o;
    check(`${w} weeks: the address says so`, w === 12 ? !r.ui.search.includes('weeks') : r.ui.search.includes(`weeks=${w}`), r.ui.search);
  }
  check('the period changes the inspections counted (4 < 12 < 26 weeks)', weeks[4].inspections.due < weeks[12].inspections.due && weeks[12].inspections.due < weeks[26].inspections.due, `${weeks[4].inspections.due}/${weeks[12].inspections.due}/${weeks[26].inspections.due}`);
  check('the period changes the trend weeks', weeks[4].trends.length === 4 && weeks[26].trends.length === 26);
  await page.locator('label', { hasText: /^26 weeks$/ }).click();
  await settle(page);
  await page.screenshot({ path: path.join(OUT, '1-26-weeks-default-statuses.png'), fullPage: false });
  for (const [s, codes] of [
    ['Completed', ['ACP', 'CON', 'FAB', 'FIN', 'MICO', 'MOB', 'RIG', 'SUP', 'NOR']],
    ['Archived', ['ACP', 'CON', 'FAB', 'FIN', 'MICO', 'MOB', 'RIG', 'SUP', 'NOR', 'ACY']],
    ['Planning', ['CON', 'FAB', 'MICO', 'RIG', 'SUP', 'NOR', 'ACY']],
    ['Active', ['FAB', 'SUP', 'NOR', 'ACY']],
    ['On hold', ['NOR', 'ACY']],
    ['Completed', ['ACY']],
  ]) {
    await page.locator('label', { hasText: new RegExp(`^${s}$`) }).click();
    await compare(page, 'admin', `${s} ${r.ui.chips[s] ? 'off' : 'toggled'}`, { expectCodes: codes, sheet: s === 'Archived' });
    r = { ui: await readScreen(page) };
  }
  await page.screenshot({ path: path.join(OUT, '2-archived-only.png'), fullPage: false });
  // Taking the last status away goes back to the projects still going.
  await page.locator('label', { hasText: /^Archived$/ }).click();
  r = await compare(page, 'admin', 'last status taken away', { expectCodes: ['ACP', 'CON', 'FAB', 'FIN', 'MICO', 'MOB', 'RIG', 'SUP'] });
  const pdf = await pdfAsked(page, asked);
  check('PDF: asked with the page’s filters (26 weeks, the statuses)', pdf.url.includes('weeks=26') && pdf.url.includes('status=PLANNING,ACTIVE,ON_HOLD'), pdf.url);
  check('PDF: a file came', pdf.bytes > 5000, String(pdf.bytes));
  await context.close();
});

await block('Administrator: projects and owner', async () => {
  const { page, context, asked } = await open('admin');
  await settle(page);
  const o = await get(admin, '/management/overview');
  await page.getByRole('button', { name: /^Projects: All/ }).click();
  const offered = await page.getByRole('dialog', { name: 'Projects to show' }).getByRole('checkbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  check('the Projects list offers every project in scope, whatever its status', same(offered, o.options.projects.map((p) => p.name)) && offered.length === allProjects.length, show(offered));
  // A completed project chosen brings its status in, so it shows.
  await page.getByRole('checkbox', { name: 'Northwind Depot', exact: true }).click();
  let r = await compare(page, 'admin', 'Northwind chosen', { expectCodes: ['NOR'], sheet: true });
  check('Northwind chosen: Completed ticked with it', r.ui.chips.Completed === true);
  check('Northwind chosen: the picker says so', r.ui.picker === 'Projects: Northwind Depot', r.ui.picker);
  await page.getByRole('button', { name: /^Projects: Northwind Depot/ }).click();
  await page.getByRole('checkbox', { name: 'Contoso Tower', exact: true }).click();
  r = await compare(page, 'admin', 'Northwind + Contoso', { expectCodes: ['NOR', 'CON'] });
  check('two chosen: the picker says 2 chosen', r.ui.picker === 'Projects: 2 chosen', r.ui.picker);
  await page.screenshot({ path: path.join(OUT, '3-two-projects.png'), fullPage: false });
  const pdf = await pdfAsked(page, asked);
  check('PDF: asked with the chosen projects', pdf.url.includes(`projectIds=${idOf.NOR},${idOf.CON}`) || pdf.url.includes(`projectIds=${idOf.CON},${idOf.NOR}`), pdf.url);
  // Unticking the project's status: the page says why it's gone (never silently empty).
  await page.keyboard.press('Escape');
  await page.locator('label', { hasText: /^Completed$/ }).click();
  r = await compare(page, 'admin', 'Completed taken away', { expectCodes: ['CON'] });
  await page.locator('label', { hasText: /^Active$/ }).click();
  r = await compare(page, 'admin', 'Active taken away too', { expectCodes: [] });
  check('chosen projects all left out by status: the page says so', /status the filter leaves out/.test(r.ui.healthEmpty ?? ''), r.ui.healthEmpty ?? '');
  check('KPI table says nothing matches', /No projects match these filters/.test(r.ui.kpiEmpty ?? ''), r.ui.kpiEmpty ?? '');
  await page.getByRole('button', { name: /Projects: 2 chosen/ }).click();
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  await page.keyboard.press('Escape');
  r = await compare(page, 'admin', 'Show all', {});
  // Owner.
  await page.getByRole('button', { name: /Clear filters/ }).click();
  await settle(page);
  await page.getByLabel('Owner').click();
  const owners = (await page.getByRole('option').allTextContents()).filter((x) => !['Worst first', 'Most late tasks', 'Least done', 'Name'].includes(x));
  check('the Owner list offers Anyone and each project owner', same(owners, ['Owner: Anyone', ...o.options.owners.map((x) => x.name)]), show(owners));
  check('the Owner list has the demo owners', ['Omar Ahmed', 'Sara Ahmed', 'Bilal Ahmed'].every((x) => owners.includes(x)), show(owners));
  await page.getByRole('option', { name: 'Sara Ahmed' }).click();
  r = await compare(page, 'admin', 'owner Sara', { expectCodes: ['ACP', 'FAB', 'SUP'], sheet: true });
  check('owner Sara: the address says so', r.ui.search.includes('owner='), r.ui.search);
  check('owner Sara: the Owner box shows her', r.ui.owner.includes('Sara Ahmed'), r.ui.owner);
  await page.locator('label', { hasText: /^4 weeks$/ }).click();
  r = await compare(page, 'admin', 'owner Sara, 4 weeks', { expectCodes: ['ACP', 'FAB', 'SUP'] });
  // Owner + a project of someone else: the page says the owner leaves it out (not the status).
  await page.getByRole('button', { name: /^Projects: All/ }).click();
  await page.getByRole('checkbox', { name: 'Contoso Tower', exact: true }).click();
  await page.keyboard.press('Escape');
  r = await compare(page, 'admin', 'owner Sara + Contoso (Omar’s)', { expectCodes: [] });
  check('owner + another owner’s project: the page doesn’t blame the status', !/status the filter leaves out/.test(r.ui.healthEmpty ?? '') && /owner/i.test(r.ui.healthEmpty ?? ''), r.ui.healthEmpty ?? '');
  await page.screenshot({ path: path.join(OUT, '4-owner-and-other-project.png'), fullPage: false });
  await context.close();
});

await block('The address: reload, Back to the page, Clear filters', async () => {
  const at = `/management?projects=${idOf.NOR},${idOf.CON}&owner=${encodeURIComponent((await get(admin, '/management/overview')).options.owners.find((x) => x.name === 'Omar Ahmed').id)}&status=ACTIVE,COMPLETED&weeks=26`;
  const { page, context } = await open('admin', at);
  let r = await compare(page, 'admin', 'opened with filters in the address', { expectCodes: ['NOR', 'CON'] });
  check('opened with filters: chips, period, picker and owner as the address says', r.ui.chips.Active && r.ui.chips.Completed && !r.ui.chips.Planning && r.ui.period === '26 weeks' && r.ui.picker === 'Projects: 2 chosen' && r.ui.owner.includes('Omar Ahmed'), JSON.stringify([r.ui.chips, r.ui.period, r.ui.picker, r.ui.owner]));
  await page.locator('label', { hasText: /^4 weeks$/ }).click();
  await settle(page);
  await page.reload();
  await page.waitForSelector('[data-page="management"] section[aria-labelledby="mgmt-health"]');
  r = await compare(page, 'admin', 'after a reload', { expectCodes: ['NOR', 'CON'] });
  check('after a reload: still 4 weeks', r.ui.period === '4 weeks');
  // Away to a project and Back: the filters come back.
  await page.locator('section[aria-labelledby="mgmt-health"] tbody a').first().click();
  await page.waitForURL(/\/projects\//);
  await page.goBack();
  await page.waitForSelector('[data-page="management"] section[aria-labelledby="mgmt-health"]');
  r = await compare(page, 'admin', 'Back from a project', { expectCodes: ['NOR', 'CON'] });
  check('Back from a project: the same filters', r.ui.period === '4 weeks' && r.ui.picker === 'Projects: 2 chosen', JSON.stringify([r.ui.period, r.ui.picker]));
  await page.goForward();
  await page.waitForURL(/\/projects\//);
  await page.goBack();
  await page.waitForSelector('[data-page="management"] section[aria-labelledby="mgmt-health"]');
  r = await compare(page, 'admin', 'Forward then Back', { expectCodes: ['NOR', 'CON'] });
  await page.getByRole('button', { name: /Clear filters/ }).click();
  r = await compare(page, 'admin', 'Clear filters', { expectCodes: ['ACP', 'CON', 'FAB', 'FIN', 'MICO', 'MOB', 'RIG', 'SUP'] });
  check('Clear filters: the address is clean and every control is back', r.ui.search === '' && r.ui.period === '12 weeks' && r.ui.picker === 'Projects: All' && /Anyone/.test(r.ui.owner) && !r.ui.clear, JSON.stringify([r.ui.search, r.ui.period, r.ui.picker, r.ui.owner]));
  await context.close();
});

await block('A company picked in the top bar while a project of another company is chosen', async () => {
  // 16 Dec 2026: the server answered 404 for the chosen project and the whole page said only "Couldn't load".
  const second = (await get(admin, '/companies')).find((c) => c.name === SECOND_COMPANY);
  const { page, context } = await open('admin', `/management?projects=${idOf.CON},${idOf.FAB}&weeks=26`);
  let r = await compare(page, 'admin', 'Contoso + Fabrikam, all my companies', { expectCodes: ['CON', 'FAB'] });
  await page.getByRole('button', { name: /^Company: / }).click();
  await page.getByRole('menuitemradio', { name: SECOND_COMPANY }).click();
  await page.waitForFunction((name) => document.querySelector('[data-page="management"]') && /Projects: (Fabrikam Plant|All)/.test(document.querySelector('[data-page="management"] button[aria-haspopup="dialog"]')?.textContent ?? ''), SECOND_COMPANY, { timeout: 30000 }).catch(() => {});
  await settle(page);
  check('company switched: no "Couldn’t load"', (await page.getByText(/Couldn’t load/).count()) === 0);
  r = await compare(page, 'admin', `${SECOND_COMPANY} picked`, { expectCodes: ['FAB'], pick: second.id });
  check('company switched: Contoso (another company’s) left the address, Fabrikam stays', !r.ui.search.includes(idOf.CON) && r.ui.search.includes(idOf.FAB) && r.ui.picker === 'Projects: Fabrikam Plant', `${r.ui.search} ${r.ui.picker}`);
  await page.screenshot({ path: path.join(OUT, '5-company-switched.png'), fullPage: false });
  // Only another company's project chosen: the page shows that company's projects, the address clean.
  await page.goto(`${WEB}/management?projects=${idOf.CON}`);
  await page.waitForSelector('[data-page="management"] section[aria-labelledby="mgmt-health"]', { timeout: 60000 });
  r = await compare(page, 'admin', 'only another company’s project in the address', { expectCodes: ['FAB'], pick: second.id });
  check('only another company’s project: the address is clean, Projects: All', r.ui.search === '' && r.ui.picker === 'Projects: All', `${r.ui.search} ${r.ui.picker}`);
  // Back to all my companies for the next checks.
  await page.getByRole('button', { name: /^Company: / }).click();
  await page.getByRole('menuitemradio', { name: 'All my companies' }).click();
  await settle(page);
  await context.close();
});

await block('An administrator with “Only my projects” on: the header says so', async () => {
  if (!DB) return check('“Only my projects” needs --db', false);
  const { createPrismaClient } = await import(pathToFileURL(path.resolve(here, '../dist/src/lib/prisma-adapter.js')).href);
  const prisma = createPrismaClient(DB);
  await prisma.user.update({ where: { id: admin.user.id }, data: { myProjectsOnly: true } });
  try {
    const { page, context } = await open('admin', '/management?weeks=26');
    const r = await compare(page, 'admin', 'Only my projects');
    check('Only my projects: the server says so, and narrows the page', r.o.myProjectsOnly === true && r.ui.header.startsWith('Only my projects · '), r.ui.header);
    await page.screenshot({ path: path.join(OUT, '7-only-my-projects.png'), fullPage: false });
    await context.close();
  } finally {
    await prisma.user.update({ where: { id: admin.user.id }, data: { myProjectsOnly: false } });
    await prisma.$disconnect();
  }
});

await block('Someone who runs projects (omar): only theirs, filters too', async () => {
  const { page, context } = await open('omar');
  let r = await compare(page, 'omar', 'omar defaults', { expectCodes: ['CON', 'MICO'] });
  check('omar: the header says the projects he runs', /The projects you run/.test(r.ui.header), r.ui.header);
  await page.getByRole('button', { name: /^Projects: All/ }).click();
  const offered = await page.getByRole('dialog', { name: 'Projects to show' }).getByRole('checkbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  check('omar: the Projects list offers only his projects', same(offered, r.o.options.projects.map((p) => p.name)) && offered.includes('Northwind Depot') && !offered.includes('Fabrikam Plant'), show(offered));
  await page.getByRole('checkbox', { name: 'Northwind Depot', exact: true }).click();
  await page.keyboard.press('Escape');
  r = await compare(page, 'omar', 'omar: Northwind', { expectCodes: ['NOR'], sheet: true });
  await page.locator('label', { hasText: /^26 weeks$/ }).click();
  r = await compare(page, 'omar', 'omar: Northwind, 26 weeks', { expectCodes: ['NOR'] });
  await page.screenshot({ path: path.join(OUT, '6-runner-one-project.png'), fullPage: false });
  await context.close();
});

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
