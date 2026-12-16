/* global process, console, fetch, document */
// A repeating task moved to Done (owner, 16 Dec 2026) end to end, in a real Chrome against a local server: a weekly
// repeating task (assigned to Omar) is dragged to Done on the Kanban board → the notice "This task repeats, so the next
// one was created: KEY · title, due …" shows at the foot of the window, its Open shows the new task in the task panel,
// the new task is on the board at once (live, no reload), the move's answer carries nextOccurrence, the timelines name
// each other, and the bell: Omar (on the new task) "A recurring task is ready", the admin who finished it "Next repeat
// created: …". Then the task panel's status, a bulk Done of two (one notice with the count), and no second copy when
// the finished task is moved again.
//
//   node "Web Portal/backend/e2e/recurring-done-e2e.mjs" --base http://localhost:3620 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: RECUR_E2E_OUT, default C:/mico-dev/tmp/recur/shots. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:3620').replace(/\/+$/, '');
const OUT = path.resolve(process.env.RECUR_E2E_OUT || 'C:/mico-dev/tmp/recur/shots');
fs.rmSync(OUT, { recursive: true, force: true });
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
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 400) ?? e}`);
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
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
const admin = await login('admin');
const omar = await login('omar');
const config = (await (await fetch(`${BASE}/api/v1/config`)).json()).data;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const project = must(await api(admin, 'POST', '/projects', { name: `Contoso plant rounds ${stamp}`, code: `RC${stamp}`, color: '#1E5A8B', status: 'ACTIVE' }), 'project');
must(await api(admin, 'POST', `/projects/${project.id}/members`, { userIds: [omar.user.id] }), 'add Omar to the team');
const columns = must(await api(admin, 'GET', `/projects/${project.id}/columns`), 'columns').filter((c) => c.enabled !== false).sort((a, b) => a.position - b.position);
const col = (cat) => columns.find((c) => c.category === cat);
const WEEKLY = { freq: 'WEEKLY', interval: 1 };
const make = async (title, extra = {}) =>
  must(await api(admin, 'POST', '/tasks', { title, projectId: project.id, columnId: col('TODO').id, dueDate: today, boardDate: today, recurrenceRule: WEEKLY, assigneeIds: [omar.user.id], ...extra }), `create ${title}`);
const copyOf = async (task) => {
  const all = must(await api(admin, 'GET', `/tasks?projectId=${project.id}`), 'tasks');
  return all.filter((t) => t.id !== task.id && t.title === task.title && t.recurrenceParentId === (task.recurrenceParentId ?? task.id));
};
const activityOf = async (taskId) => {
  const d = must(await api(admin, 'GET', `/tasks/${taskId}/activity`), 'activity');
  return Array.isArray(d) ? d : (d?.items ?? d?.rows ?? []);
};
const noticesOf = async (session) => must(await api(session, 'GET', '/notifications?limit=100'), 'notices') ?? [];
const nextWeek = (() => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
})();
const dayWords = (key) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}T12:00:00Z`));

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript((s) => {
  if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
  localStorage.setItem('mico360.theme', 'light');
  localStorage.setItem('mico360.accessToken', s.accessToken);
  localStorage.setItem('mico360.refreshToken', s.refreshToken);
  localStorage.setItem('mico360.user', JSON.stringify(s.user));
  sessionStorage.setItem('e2e.ready', '1');
}, admin);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
const card = (key) => page.locator(`[data-card-key="${key}"]`);
const notice = () => page.getByRole('status').filter({ hasText: /repeat/ });

let rig;
let copy;
await block('Drag a weekly repeating task to Done on the board', async () => {
  rig = await make('Weekly pump room check');
  await page.goto(`${BASE}/board?project=${project.id}`);
  await card(rig.key).waitFor({ timeout: 30000 });
  await shot('01-board-before');
  const moveAnswer = page.waitForResponse((r) => r.url().includes(`/tasks/${rig.id}/move`) && r.request().method() === 'PATCH', { timeout: 15000 });
  const from = await card(rig.key).boundingBox();
  const to = await page.locator(`section[aria-label="${col('DONE').name}"]`).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + Math.min(to.height - 40, 200), { steps: 14 });
  await page.mouse.up();
  const answer = await (await moveAnswer).json();
  check('the move’s answer carries the new task (nextOccurrence)', answer.nextOccurrence && answer.nextOccurrence.title === rig.title && answer.data?.id === rig.id, JSON.stringify(answer.nextOccurrence));
  copy = answer.nextOccurrence;
  check('…due a week later (the schedule)', copy?.dueDate?.slice(0, 10) === nextWeek, copy?.dueDate);
  await notice().waitFor({ timeout: 10000 });
  const text = (await notice().textContent()) ?? '';
  check('the notice says it, with the number, title and due day', text.includes(`This task repeats, so the next one was created: ${copy.key} · ${rig.title}, due ${dayWords(nextWeek)}.`), text);
  check('…and an Open button', (await notice().getByRole('button', { name: `Open ${copy.key}` }).count()) === 1);
  await card(copy.key).waitFor({ timeout: 10000 });
  check('the new task is on the board at once (no reload)', (await card(copy.key).count()) === 1);
  check('…in the board’s first column, as a new task', (await page.locator(`section[aria-label="${columns[0].name}"] [data-card-key="${copy.key}"]`).count()) === 1);
  await shot('02-board-notice-and-new-card');
});

await block('Open shows the new task in the task panel', async () => {
  await notice().getByRole('button', { name: `Open ${copy.key}` }).click();
  await page.waitForURL((u) => u.searchParams.get('task') === copy.id, { timeout: 10000 });
  await page.getByRole('dialog').filter({ hasText: copy.key }).first().waitFor({ timeout: 10000 });
  check('the panel shows the new task', (await page.getByRole('dialog').filter({ hasText: copy.key }).count()) > 0);
  check('the notice went away', (await notice().count()) === 0);
  await sleep(800);
  await shot('03-open-new-task-panel');
  await page.keyboard.press('Escape');
});

await block('Timelines and bell', async () => {
  const src = await activityOf(rig.id);
  check('finished task: "created the next repeat"', src.some((a) => a.action === 'NEXT_REPEAT_CREATED' && a.meta?.key === copy.key), JSON.stringify(src.map((a) => a.action)));
  const made = await activityOf(copy.id);
  check('new task: created because the old one repeats', made.some((a) => a.action === 'CREATED' && a.meta?.sourceKey === rig.key));
  const omarN = (await noticesOf(omar)).filter((x) => x.entityId === copy.id);
  check('Omar (on the new task): "A recurring task is ready"', omarN.length === 1 && omarN[0].title === 'A recurring task is ready', JSON.stringify(omarN.map((x) => x.title)));
  const adminN = (await noticesOf(admin)).filter((x) => x.entityId === copy.id);
  check('the admin who finished it: "Next repeat created: …" (once)', adminN.length === 1 && adminN[0].title === `Next repeat created: ${copy.key} · ${rig.title} (due ${dayWords(nextWeek)})`, JSON.stringify(adminN.map((x) => x.title)));
  await page.reload();
  await card(copy.key).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: /Notifications/ }).first().click();
  await sleep(1200);
  await shot('04-bell');
  await page.keyboard.press('Escape');
});

await block('No second copy: moved to Done again, or between columns', async () => {
  const again = must(await api(admin, 'PATCH', `/tasks/${rig.id}/move`, { columnId: col('TODO').id }), 'reopen');
  check('reopened', again.columnId === col('TODO').id);
  const r = await api(admin, 'PATCH', `/tasks/${rig.id}/move`, { columnId: col('DONE').id });
  check('done again: nextOccurrence null', r.status === 200 && r.body.nextOccurrence === null, JSON.stringify(r.body.nextOccurrence));
  check('still one copy', (await copyOf(rig)).length === 1);
});

await block('The task panel’s status (an edit) says it too', async () => {
  const t = await make('Weekly fire door walk');
  await page.goto(`${BASE}/board?project=${project.id}&task=${t.id}`);
  const dialog = page.getByRole('dialog').filter({ hasText: t.key }).first();
  await dialog.waitFor({ timeout: 20000 });
  await dialog.getByLabel('Status', { exact: true }).selectOption(col('DONE').id);
  await notice().waitFor({ timeout: 10000 });
  check('the panel’s Done shows the notice', ((await notice().textContent()) ?? '').includes('This task repeats, so the next one was created:'));
  await shot('05-task-panel-done');
  await page.keyboard.press('Escape');
});

await block('A bulk Done: one notice with the count', async () => {
  const a = await make('Weekly forklift check');
  const b = await make('Weekly eyewash check');
  const r = must(await api(admin, 'POST', '/tasks/bulk', { taskIds: [a.id, b.id], action: { type: 'status', status: 'DONE' } }), 'bulk');
  check('the bulk answer lists both new tasks', (r.nextOccurrences ?? []).length === 2, JSON.stringify(r.nextOccurrences));
  // On the website: select both cards and use the bulk bar.
  const c = await make('Weekly ladder check');
  const d = await make('Weekly first aid kit check');
  await page.goto(`${BASE}/board?project=${project.id}`);
  await card(c.key).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: `Select ${c.key} ${c.title}` }).check();
  await page.getByRole('checkbox', { name: `Select ${d.key} ${d.title}` }).check();
  const bar = page.getByRole('region', { name: 'Bulk actions' });
  const statusBtn = bar.getByRole('button', { name: /status/i }).first();
  if (await statusBtn.count()) await statusBtn.click();
  else {
    await bar.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: /status/i }).first().click();
  }
  await shot('06-bulk-status');
  const dlg = page.getByRole('dialog').last();
  await dlg.getByRole('group', { name: 'Status' }).getByRole('button', { name: 'Done', exact: true }).click();
  await dlg.getByRole('button', { name: 'Apply', exact: true }).click();
  await notice().waitFor({ timeout: 15000 });
  const text = (await notice().textContent()) ?? '';
  check('the bulk notice: "2 repeating tasks finished — their next ones were created."', text.includes('2 repeating tasks finished — their next ones were created.'), text);
  await shot('07-bulk-notice');
});

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed — screens in ${OUT}`);
process.exit(fail ? 1 : 0);
