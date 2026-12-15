/* global process, console, fetch, setTimeout */
// Custom task fields (15 Dec 2026) end to end, in a real Chrome against a local server: an administrator defines a
// project's Task fields in its Edit window (Site — a dropdown, Required, on cards; Cost — money; PO number — text,
// Clients can see) and copies them to another project; a task is made in the New task form (Required asked first),
// changed in the task panel (its history says "changed Cost from … to …"), shown on its board card, filtered (Cost
// from 100) and shown as a Table column; full search finds it by its PO number and its amount; the task list Excel
// export has a column per field; an Excel import fills them by column name; a move to a project without Cost keeps
// Site and PO number and says Cost is left behind; the Client portal shows only "Clients can see" fields; and the form
// and panel fit a phone-sized screen. Follow-ups: a project template keeps the fields; Duplicate copies the values;
// the import page shows field columns as matched; a merge asks which of two different values to keep.
//
//   node "Web Portal/backend/e2e/custom-fields-e2e.mjs" --base http://localhost:4855 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts
//   (admin, omar…, projects MICO and RIG), started with ADMIN_TWO_STEP=off.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: FIELDS_E2E_OUT, default C:/mico-dev/tmp/fields/e2e. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4855').replace(/\/+$/, '');
const OUT = path.resolve(process.env.FIELDS_E2E_OUT || 'C:/mico-dev/tmp/fields/e2e');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
// Windows' own tar reads .zip (an .xlsx); Git's takes C: for a host.
const TAR = process.platform === 'win32' ? 'C:/Windows/System32/tar.exe' : 'tar';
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
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 500) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 15000, every = 300 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

// ─────────────────────────────────────────── the API ───────────────────────────────────────────
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${BASE} running with ADMIN_TWO_STEP=off?`);
  return (await r.json()).data;
}
const api = async (session, method, p, body, raw = false) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { ...(session ? { authorization: `Bearer ${session.accessToken}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (raw) return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) };
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};

const admin = await login('admin');
const projects = must(await api(admin, 'GET', '/projects'), 'projects');
const MICO = projects.find((p) => p.code === 'MICO');
const RIG = projects.find((p) => p.code === 'RIG');
const fieldsOf = async (projectId) => must(await api(admin, 'GET', `/projects/${projectId}/task-fields`), 'fields').fields;
const taskOf = async (id) => must(await api(admin, 'GET', `/tasks/${id}`), 'task');
const activityOf = async (taskId) => {
  const d = must(await api(admin, 'GET', `/tasks/${taskId}/activity`), 'activity');
  return Array.isArray(d) ? d : (d?.items ?? d?.rows ?? []);
};
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const PO = `PO-77${stamp}`;

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const shot = (pg, name) => pg.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
async function signIn(pg, who) {
  await pg.goto(`${BASE}/login`);
  await pg.locator('#identifier').waitFor();
  await pg.fill('#identifier', who);
  await pg.fill('#password', PASSWORD);
  await pg.getByRole('button', { name: 'Sign in', exact: true }).click();
  await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
}
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true });
await ctx.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
const pg = await ctx.newPage();
const pageErrors = [];
pg.on('pageerror', (e) => pageErrors.push(String(e)));
await signIn(pg, 'admin');

async function openEdit(project) {
  await pg.goto(`${BASE}/projects/${project.id}`);
  await pg.getByRole('button', { name: /Edit project/ }).first().click();
  const dlg = pg.getByRole('dialog', { name: 'Edit project' });
  await dlg.waitFor();
  const section = dlg.locator('[data-task-fields-editor]');
  await section.scrollIntoViewIfNeeded();
  const toggle = section.getByRole('button', { name: /^Task fields/ });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  return { dlg, section };
}
async function addField(section, { name, type, options, required, onCards, clients }) {
  const add = section.getByRole('group', { name: 'Add a task field' });
  await add.getByLabel('Field name').fill(name);
  await add.getByLabel('Type').selectOption({ label: type });
  if (options) await add.getByLabel(/Options, one a line/).fill(options.join('\n'));
  if (required) await add.getByRole('checkbox', { name: /^Required/ }).check();
  if (onCards) await add.getByRole('checkbox', { name: /^Show on cards/ }).check();
  if (clients) await add.getByRole('checkbox', { name: /^Clients can see/ }).check();
  await add.getByRole('button', { name: 'Add field' }).click();
  await section.locator(`li[data-field-name="${name}"]`).waitFor({ timeout: 10000 });
}

await block('Define the fields in the project’s Edit window', async () => {
  const { dlg, section } = await openEdit(MICO);
  await addField(section, { name: 'Site', type: 'Dropdown', options: ['Rig 3', 'Yard'], required: true, onCards: true });
  await addField(section, { name: 'Cost', type: 'Money', onCards: true });
  await addField(section, { name: 'PO number', type: 'Text', clients: true });
  await shot(pg, '01-fields-defined');
  const rows = await section.locator('li[data-field-name]').evaluateAll((els) => els.map((e) => e.getAttribute('data-field-name')));
  check('three fields listed in order', JSON.stringify(rows) === JSON.stringify(['Site', 'Cost', 'PO number']), JSON.stringify(rows));
  check('Site is marked Required and On cards', /Required/.test(await section.locator('li[data-field-name="Site"]').innerText()) && /On cards/.test(await section.locator('li[data-field-name="Site"]').innerText()));
  const saved = await fieldsOf(MICO.id);
  check('the server has them (Cost in OMR, PO number for clients)', saved.find((f) => f.name === 'Cost')?.currency === 'OMR' && saved.find((f) => f.name === 'PO number')?.clientVisible === true);
  // A third "show on cards" field is refused (at most 2).
  const r = await api(admin, 'POST', `/projects/${MICO.id}/task-fields`, { name: 'Zone', type: 'TEXT', showOnCard: true });
  check('a third card field is refused', r.status === 409 || r.status === 400, String(r.status));
  await dlg.getByRole('button', { name: /^Close|Cancel/ }).first().click().catch(() => pg.keyboard.press('Escape'));
});

await block('Copy the fields to another project, then archive and delete Cost there', async () => {
  const { dlg, section } = await openEdit(RIG);
  await section.getByLabel('Copy fields from another project').selectOption({ label: MICO.name });
  await section.getByRole('button', { name: 'Copy fields' }).click();
  await until(() => section.getByRole('status').innerText().then((t) => /Copied 3 fields/.test(t)));
  check('“Copied 3 fields from …” said', /Copied 3 fields/.test(await section.getByRole('status').innerText()));
  await section.getByRole('button', { name: 'Archive Cost' }).click();
  await section.getByRole('button', { name: 'Delete Cost' }).click();
  const confirm = pg.getByRole('alertdialog', { name: 'Delete Cost?' });
  check('deleting asks first, saying it can’t be undone', /can’t be undone/.test(await confirm.innerText()));
  await confirm.getByRole('button', { name: 'Delete field and values' }).click();
  await until(async () => !(await fieldsOf(RIG.id)).some((f) => f.name === 'Cost'));
  check('RIG keeps Site and PO number only', JSON.stringify((await fieldsOf(RIG.id)).map((f) => f.name)) === JSON.stringify(['Site', 'PO number']));
  await shot(pg, '02-copied-and-deleted');
  await pg.keyboard.press('Escape');
  await dlg.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
});

let taskId = null;
await block('Fill them in the New task form (Required asked first)', async () => {
  await pg.goto(`${BASE}/projects/${MICO.id}?tab=tasks`);
  await pg.getByRole('button', { name: /new task/i }).first().click();
  const form = pg.getByRole('dialog', { name: /new task/i });
  await form.waitFor();
  await form.getByLabel('Task title').fill(`Fence repair ${stamp}`);
  const fields = form.locator('[data-task-fields]');
  await fields.waitFor();
  check('the form shows the project’s Task fields', (await fields.locator('[data-field-name]').count()) === 3);
  await form.getByRole('button', { name: 'Create task' }).click();
  check('Site is asked for (Required)', await until(() => fields.getByText('Fill in Site.').isVisible()));
  await fields.locator('[data-field-name="Site"] select').selectOption('Yard');
  await fields.locator('[data-field-name="Cost"] input').fill('150');
  await fields.locator('[data-field-name="PO number"] input').fill(PO);
  await shot(pg, '03-new-task-form');
  await form.getByRole('button', { name: 'Create task' }).click();
  await form.waitFor({ state: 'hidden', timeout: 15000 });
  const list = must(await api(admin, 'GET', `/tasks?projectId=${MICO.id}`), 'tasks');
  const made = (Array.isArray(list) ? list : list.items ?? list.tasks ?? []).find((t) => t.title === `Fence repair ${stamp}`);
  taskId = made?.id;
  const t = await taskOf(taskId);
  const byName = Object.fromEntries((await fieldsOf(MICO.id)).map((f) => [f.name, t.fields?.[f.id]]));
  check('saved in their stored forms', byName.Site === 'Yard' && byName.Cost === '150.000' && byName['PO number'] === PO, JSON.stringify(byName));
});

await block('Change a value in the task panel; the history says so', async () => {
  await pg.goto(`${BASE}/projects/${MICO.id}?tab=tasks`);
  await pg.getByText(`Fence repair ${stamp}`).first().click();
  const box = pg.locator('[data-task-fields-box]');
  await box.waitFor({ timeout: 15000 });
  check('the panel shows 150.000 OMR', /150\.000 OMR/.test(await box.innerText()));
  await box.getByRole('button', { name: 'Edit task fields' }).click();
  await box.locator('[data-field-name="Cost"] input').fill('175.5');
  await box.getByRole('button', { name: 'Save' }).click();
  await until(() => box.innerText().then((t) => /175\.500 OMR/.test(t)));
  check('the panel shows 175.500 OMR', /175\.500 OMR/.test(await box.innerText()));
  const acts = await until(async () => {
    const a = await activityOf(taskId);
    return a.some((x) => x.action === 'FIELD_CHANGED' && /changed Cost from 150\.000 OMR to 175\.500 OMR/.test(x.meta?.text ?? '')) ? a : null;
  });
  check('history: “changed Cost from 150.000 OMR to 175.500 OMR”', !!acts);
  await shot(pg, '04-panel');
});

await block('Board card, filter and Table column', async () => {
  // A second task in Rig 3 for 20 OMR (the API).
  const fs1 = await fieldsOf(MICO.id);
  const id = (name) => fs1.find((f) => f.name === name).id;
  const cols = must(await api(admin, 'GET', `/projects/${MICO.id}/columns`), 'columns');
  const other = must(await api(admin, 'POST', '/tasks', { title: `Gate check ${stamp}`, projectId: MICO.id, columnId: cols[0].id }), 'task');
  must(await api(admin, 'PUT', `/tasks/${other.id}/fields`, { values: { [id('Site')]: 'Rig 3', [id('Cost')]: '20' } }), 'fields');
  await pg.goto(`${BASE}/projects/${MICO.id}?tab=board`);
  const card = pg.locator('[data-card-fields]').filter({ hasText: '175.500 OMR' }).first();
  await card.waitFor({ timeout: 15000 });
  check('the card shows Site and Cost', /Site:\s*Yard/.test(await card.innerText()) && /Cost:\s*175\.500 OMR/.test(await card.innerText()));
  await shot(pg, '05-board-card');

  await pg.goto(`${BASE}/projects/${MICO.id}?tab=tasks`);
  await pg.getByRole('button', { name: /^Task fields/ }).click();
  await pg.getByLabel('Cost (OMR) from').fill('100');
  await pg.getByRole('button', { name: 'Done' }).click();
  await until(() => pg.getByText(`Gate check ${stamp}`).count().then((c) => c === 0));
  check('Cost from 100: Fence repair shown, Gate check not', (await pg.getByText(`Fence repair ${stamp}`).count()) > 0 && (await pg.getByText(`Gate check ${stamp}`).count()) === 0);
  await shot(pg, '06-filtered');
  await pg.getByRole('button', { name: /^Task fields/ }).click();
  await pg.getByRole('button', { name: 'Clear' }).last().click();
  await pg.getByRole('button', { name: 'Done' }).click();

  await pg.getByRole('button', { name: 'Table view' }).click();
  await pg.getByRole('button', { name: /^Columns/ }).click();
  await pg.getByRole('checkbox', { name: 'Cost (OMR)' }).check();
  await pg.keyboard.press('Escape');
  const header = pg.getByRole('columnheader', { name: /Cost \(OMR\)/ });
  check('a Cost (OMR) column', await header.isVisible());
  await header.getByRole('button').first().click().catch(() => header.click());
  const firstRow = await until(async () => {
    const cells = await pg.locator('tbody tr').allInnerTexts();
    return cells.length ? cells : null;
  });
  check('sorting by Cost puts the biggest first', /175\.500 OMR/.test(firstRow?.[0] ?? ''), (firstRow?.[0] ?? '').slice(0, 120));
  await shot(pg, '07-table');
});

await block('Search finds a task by its field values', async () => {
  const hits = async (q) => {
    const d = must(await api(admin, 'GET', `/search?q=${encodeURIComponent(q)}&type=task`), 'search');
    return (d.tasks ?? d.items ?? d ?? []).map?.((t) => t.id) ?? [];
  };
  const byPo = await until(async () => ((await hits(PO)).includes(taskId) ? true : null), { timeout: 20000 });
  check('by its PO number', !!byPo);
  check('by its amount as typed (175.5)', (await hits('175.5')).includes(taskId));
  await pg.goto(`${BASE}/search?q=${encodeURIComponent(PO)}`);
  const row = pg.getByText(`Fence repair ${stamp}`).first();
  await row.waitFor({ timeout: 15000 });
  check('the results page says where it matched (PO number)', await until(() => pg.getByText(/PO number:/).first().isVisible()));
  await shot(pg, '08-search');
});

await block('Excel export has one column per field', async () => {
  const r = await api(admin, 'GET', `/reports/export.xlsx?projectId=${MICO.id}&sections=tasks`, undefined, true);
  check('the export downloads', r.status === 200 && r.buf.length > 1000, String(r.status));
  const file = path.join(OUT, 'tasks.xlsx');
  fs.writeFileSync(file, r.buf);
  let strings = '';
  try {
    strings = execFileSync(TAR, ['-xOf', file, 'xl/sharedStrings.xml'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    strings = execFileSync(TAR, ['-xOf', file, 'xl/worksheets/sheet1.xml'], { encoding: 'utf8' });
  }
  const all = strings + execFileSync(TAR, ['-tf', file], { encoding: 'utf8' });
  let sheets = '';
  for (const name of all.split(/\r?\n/).filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x))) sheets += execFileSync(TAR, ['-xOf', file, name], { encoding: 'utf8' });
  const text = strings + sheets;
  check('headers Site, Cost (OMR), PO number', /Site/.test(text) && /Cost \(OMR\)/.test(text) && /PO number/.test(text));
  check('the values are there', text.includes(PO) && /175\.5/.test(text));
});

await block('Excel import fills fields by column name', async () => {
  const body = { fileName: 'fields.xlsx', headers: ['Title', 'Site', 'Cost (OMR)', 'PO number'], matches: ['title', null, null, null], rows: [{ rowNumber: 2, cells: [`Imported ${stamp}`, 'Rig 3', '1,250', 'PO-1'] }, { rowNumber: 3, cells: [`Bad ${stamp}`, 'Rig 3', 'lots', ''] }] };
  const preview = must(await api(admin, 'POST', `/projects/${MICO.id}/imports/tasks/preview`, body), 'preview');
  check('a bad amount is that row’s problem', preview.counts?.problems === 1 && preview.counts?.ready === 1, JSON.stringify(preview.counts));
  must(await api(admin, 'POST', `/projects/${MICO.id}/imports/tasks`, body), 'import');
  const list = must(await api(admin, 'GET', `/tasks?projectId=${MICO.id}`), 'tasks');
  const made = (Array.isArray(list) ? list : list.items ?? list.tasks ?? []).find((t) => t.title === `Imported ${stamp}`);
  const f = await fieldsOf(MICO.id);
  const t = await taskOf(made.id);
  check('Site, Cost and PO number filled', t.fields?.[f.find((x) => x.name === 'Site').id] === 'Rig 3' && t.fields?.[f.find((x) => x.name === 'Cost').id] === '1250.000' && t.fields?.[f.find((x) => x.name === 'PO number').id] === 'PO-1');
});

// ─────────────── Follow-ups (15 Dec 2026): templates, Duplicate, import matching, merge choices ───────────────
const listTasks = async (projectId) => {
  const list = must(await api(admin, 'GET', `/tasks?projectId=${projectId}`), 'tasks');
  return Array.isArray(list) ? list : list.items ?? list.tasks ?? [];
};
// A page of its own, in the list view (the page above remembers the Table view, where a title click edits it).
const listPage = async () => {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await c.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
  const p = await c.newPage();
  p.on('pageerror', (e) => pageErrors.push(String(e)));
  await signIn(p, 'admin');
  return p;
};
// The open task panel's More actions (lists have their own).
const drawerMore = (pg) => pg.locator('[data-task-fields-box]').locator('xpath=ancestor::*[.//button[@aria-label="More actions"]][1]').getByRole('button', { name: 'More actions' }).first();
const byFieldName = async (projectId, t) => Object.fromEntries((await fieldsOf(projectId)).map((f) => [f.name, t.fields?.[f.id]]));

await block('Project templates carry the task fields', async () => {
  const tpl = must(await api(admin, 'POST', `/templates/projects/from-project/${MICO.id}`, { name: `Fields template ${stamp}`, description: null }), 'save as template');
  check('“Save as template” keeps Site, Cost and PO number', JSON.stringify((tpl.taskFields ?? []).map((f) => f.name)) === JSON.stringify(['Site', 'Cost', 'PO number']), JSON.stringify(tpl.taskFields));
  const code = `TF${stamp}`.slice(0, 10);
  const made = must(await api(admin, 'POST', `/templates/projects/${tpl.id}/projects`, { code, name: `From template ${stamp}`, startDate: new Date().toISOString().slice(0, 10) }), 'project from template');
  const f = await fieldsOf(made.id ?? made.project?.id);
  check('a project made from it starts with them (Site a dropdown, Required, on cards; Cost in OMR)', JSON.stringify(f.map((x) => x.name)) === JSON.stringify(['Site', 'Cost', 'PO number']) && f[0].type === 'DROPDOWN' && f[0].required && f[0].showOnCard && f[1].currency === 'OMR', JSON.stringify(f.map((x) => [x.name, x.type, x.required, x.showOnCard, x.currency])));
});

await block('Duplicate copies the field values', async () => {
  const pg = await listPage();
  const pre = must(await api(admin, 'GET', `/tasks/${taskId}/duplicate`), 'duplicate prefill');
  const f = await fieldsOf(MICO.id);
  check('the review form gets the original’s values', pre.task.fields?.[f.find((x) => x.name === 'Site').id] === 'Yard' && pre.task.fields?.[f.find((x) => x.name === 'PO number').id] === PO, JSON.stringify(pre.task.fields));
  await pg.goto(`${BASE}/projects/${MICO.id}?tab=tasks`);
  await pg.getByText(`Fence repair ${stamp}`).first().click();
  await drawerMore(pg).click();
  await pg.getByRole('menuitem', { name: /Duplicate/ }).click();
  const form = pg.getByRole('dialog', { name: /duplicate|new task|copy/i }).last();
  await form.waitFor();
  const fields = form.locator('[data-task-fields]');
  await fields.waitFor();
  check('the form shows them filled in', await until(async () => (await fields.locator('[data-field-name="Site"] select').inputValue()) === 'Yard'));
  await fields.locator('[data-field-name="PO number"] input').fill(`${PO}-B`);
  await shot(pg, '11-duplicate-form');
  await form.getByRole('button', { name: /^Create|^Duplicate/ }).last().click();
  await form.waitFor({ state: 'hidden', timeout: 20000 });
  const copy = (await listTasks(MICO.id)).filter((t) => t.title === `Fence repair ${stamp}` && t.id !== taskId).at(-1);
  const v = copy ? await byFieldName(MICO.id, await taskOf(copy.id)) : {};
  check('the copy has Site, Cost and the changed PO number', v.Site === 'Yard' && v.Cost === '175.500' && v['PO number'] === `${PO}-B`, JSON.stringify(v));
});

await block('The import page shows field columns as matched', async () => {
  const file = path.join(OUT, 'fields-import.csv');
  fs.writeFileSync(file, `Title,Site,PO number\nMatched ${stamp},Rig 3,PO-2\n`);
  await pg.goto(`${BASE}/import?kind=tasks&project=${MICO.id}`);
  await pg.getByLabel('Choose a file').setInputFiles(file);
  const site = pg.getByRole('combobox', { name: 'Site imports as' });
  await site.waitFor();
  check('Site and PO number are matched to the task fields', await until(async () => (await site.inputValue()).startsWith('field:') && (await pg.getByRole('combobox', { name: 'PO number imports as' }).inputValue()).startsWith('field:')));
  check('the choice reads “Site (task field)”', (await site.locator('option:checked').innerText()) === 'Site (task field)');
  await shot(pg, '12-import-matched');
});

await block('Merge: different values are a choice, the chosen one kept', async () => {
  const f = await fieldsOf(MICO.id);
  const cost = f.find((x) => x.name === 'Cost').id;
  const site = f.find((x) => x.name === 'Site').id;
  const cols = must(await api(admin, 'GET', `/projects/${MICO.id}/columns`), 'columns');
  const make = async (title, value) => {
    const t = must(await api(admin, 'POST', '/tasks', { title, projectId: MICO.id, columnId: cols[0].id }), 'task');
    must(await api(admin, 'PUT', `/tasks/${t.id}/fields`, { values: { [site]: 'Yard', [cost]: value } }), 'fields');
    return t;
  };
  const a = await make(`Merge A ${stamp}`, '10');
  const b = await make(`Merge B ${stamp}`, '25.5');
  const pg = await listPage();
  const preview = must(await api(admin, 'POST', '/tasks/merge-preview', { taskIds: [a.id, b.id], mainTaskId: a.id }), 'merge preview');
  const diffs = preview.fieldDifferences ?? [];
  check('the preview lists Cost (10.000 OMR or 25.500 OMR) — not Site, which is the same', diffs.length === 1 && diffs[0].label === 'Cost' && diffs[0].options.map((o) => o.label).join('|') === '10.000 OMR|25.500 OMR', JSON.stringify(diffs));
  await pg.goto(`${BASE}/projects/${MICO.id}?tab=tasks`);
  await pg.getByText(`Merge A ${stamp}`).first().click();
  await drawerMore(pg).click();
  await pg.getByRole('menuitem', { name: /Merge/ }).click();
  const dlg = pg.getByRole('dialog', { name: 'Merge tasks' });
  await dlg.waitFor();
  await dlg.getByRole('combobox', { name: 'Add a task to merge' }).fill(`Merge B ${stamp}`);
  await pg.getByRole('option', { name: new RegExp(`Merge B ${stamp}`) }).click();
  const group = dlg.getByRole('group', { name: 'Cost' });
  await group.waitFor({ timeout: 15000 });
  check('the dialog asks which Cost to keep', (await group.getByRole('radio').count()) === 2);
  await group.getByRole('radio', { name: /25\.500 OMR/ }).check();
  await shot(pg, '13-merge-choice');
  await dlg.getByRole('button', { name: /^Merge 2 tasks$/ }).click();
  await dlg.waitFor({ state: 'hidden', timeout: 20000 });
  const v = await byFieldName(MICO.id, await taskOf(a.id));
  check('the main task keeps the Cost chosen (25.500)', v.Cost === '25.500' && v.Site === 'Yard', JSON.stringify(v));
});

await block('Client portal shows only “Clients can see” fields', async () => {
  must(await api(admin, 'PUT', `/tasks/${taskId}/client-visible`, { visible: true }), 'share');
  const view = must(await api(admin, 'POST', `/clients/preview/projects/${MICO.id}/tasks/${taskId}`, { firstName: 'Contoso', lastName: 'Client', projects: [{ projectId: MICO.id, role: 'VIEWER' }] }), 'preview');
  const names = (view.task.fields ?? []).map((x) => x.name);
  check('only PO number, with its value', JSON.stringify(names) === JSON.stringify(['PO number']) && view.task.fields[0].value === PO, JSON.stringify(view.task.fields));
});

await block('Move to a project without Cost: Site and PO kept, Cost left behind and named', async () => {
  const preview = must(await api(admin, 'POST', '/tasks/move-preview', { taskIds: [taskId], projectId: RIG.id }), 'move preview');
  check('the preview names Cost', JSON.stringify(preview.tasks[0].fieldsDropped) === JSON.stringify(['Cost']), JSON.stringify(preview.tasks[0]));
  const rigCols = must(await api(admin, 'GET', `/projects/${RIG.id}/columns`), 'columns');
  const moved = must(await api(admin, 'POST', '/tasks/move-to-project', { taskIds: [taskId], projectId: RIG.id, columnId: rigCols[0].id }), 'move');
  check('moved', moved.moved === 1, JSON.stringify(moved));
  const f = await fieldsOf(RIG.id);
  const t = await taskOf(taskId);
  check('Site and PO number kept under RIG’s fields', t.fields?.[f.find((x) => x.name === 'Site').id] === 'Yard' && t.fields?.[f.find((x) => x.name === 'PO number').id] === PO && Object.keys(t.fields ?? {}).length === 2, JSON.stringify(t.fields));
  const a = await activityOf(taskId);
  check('history: “removed Cost (the new project has no such field)”', a.some((x) => /removed Cost \(the new project has no such field\)/.test(x.meta?.text ?? '')));
});

await block('Phone-sized screen: the form and the panel fit', async () => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await phone.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
  const p = await phone.newPage();
  await signIn(p, 'admin');
  await p.goto(`${BASE}/projects/${RIG.id}?tab=tasks`);
  await p.getByText(`Fence repair ${stamp}`).first().click();
  const box = p.locator('[data-task-fields-box]');
  await box.waitFor({ timeout: 15000 });
  await box.scrollIntoViewIfNeeded();
  const wide = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('the panel’s Task fields show, nothing wider than the screen', (await box.isVisible()) && !wide);
  await p.screenshot({ path: path.join(OUT, '09-phone-panel.png') });
  await box.getByRole('button', { name: 'Edit task fields' }).click();
  const input = box.locator('[data-field-name="PO number"] input');
  const r = await input.boundingBox();
  check('an edit box fits the screen and is at least 44px tall', !!r && r.x >= 0 && r.x + r.width <= 390 && r.height >= 44, JSON.stringify(r));
  await p.screenshot({ path: path.join(OUT, '10-phone-edit.png') });
  await phone.close();
});

check('no script errors on the pages', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed (${n} checks)`);
process.exit(fail ? 1 : 0);
