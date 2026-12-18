/* global process, console, fetch, document */
// Task dependencies (owner, 18 Dec 2026, warn only) end to end, in a real Chrome against a local server. Sara (an
// employee on the Contoso project, not on the Fabrikam one) sees "Waiting on 2" on a card whose earlier tasks aren't
// finished; hovering lists the one she can open and only counts the Fabrikam one. Dragging the card to In progress
// warns "Earlier tasks aren't finished yet": Cancel puts it back (nothing recorded), Start anyway starts it and the
// task's activity says "started this task before … were finished". When the admin finishes the last earlier task of
// another task, its assignee gets "Ready to start" once (not the task already started). The edit form warns when the
// Start date is before an unfinished earlier task's due day (the save still goes through). An old client (no check
// header) moves straight through and is recorded. Then the same in Arabic.
//
//   node "Web Portal/backend/e2e/task-dependencies-e2e.mjs" --base http://localhost:4590 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: TASKDEPS_E2E_OUT, default C:/mico-dev/tmp/taskdeps/shots. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4590').replace(/\/+$/, '');
const OUT = path.resolve(process.env.TASKDEPS_E2E_OUT || 'C:/mico-dev/tmp/taskdeps/shots');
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
async function until(fn, ms = 8000) {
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
const api = async (session, method, p, body, headers = {}) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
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
const sara = await login('sara');
const omar = await login('omar');
const config = (await (await fetch(`${BASE}/api/v1/config`)).json()).data;
const dayKey = (offset) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
};
const today = dayKey(0);
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const mine = must(await api(admin, 'POST', '/projects', { name: `Contoso warehouse fit-out ${stamp}`, code: `CW${stamp}`, color: '#1E5A8B', status: 'ACTIVE' }), 'project');
must(await api(admin, 'POST', `/projects/${mine.id}/members`, { userIds: [sara.user.id, omar.user.id] }), 'team');
// Fabrikam: Sara isn't on it — its tasks are counted for her, never named.
const theirs = must(await api(admin, 'POST', '/projects', { name: `Fabrikam supply ${stamp}`, code: `FS${stamp}`, color: '#7A5AA8', status: 'ACTIVE' }), 'other project');
const columnsOf = async (p) => must(await api(admin, 'GET', `/projects/${p.id}/columns`), 'columns').filter((c) => c.enabled !== false).sort((a, b) => a.position - b.position);
const cols = await columnsOf(mine);
const col = (cat) => cols.find((c) => c.category === cat);
const theirCols = await columnsOf(theirs);
const make = async (title, extra = {}, project = mine, columns = cols) =>
  must(await api(admin, 'POST', '/tasks', { title, projectId: project.id, columnId: columns.find((c) => c.category === 'TODO').id, ...extra }), `create ${title}`);
const link = async (taskId, dependsOnTaskId) => must(await api(admin, 'POST', `/tasks/${taskId}/dependencies`, { dependsOnTaskId }), 'link');
const activityOf = async (session, taskId) => {
  const d = must(await api(session, 'GET', `/tasks/${taskId}/activity`), 'activity');
  return Array.isArray(d) ? d : (d?.items ?? d?.rows ?? []);
};
const noticesOf = async (session) => must(await api(session, 'GET', '/notifications?limit=100'), 'notices') ?? [];
const taskOf = async (id) => must(await api(admin, 'GET', `/tasks/${id}`), 'task');

const slab = await make('Pour the slab', { assigneeIds: [omar.user.id], dueDate: dayKey(5) });
const steel = await make('Order the steel', {}, theirs, theirCols);
const frame = await make('Erect the steel frame', { assigneeIds: [sara.user.id] });
await link(frame.id, slab.id);
await link(frame.id, steel.id);
const roof = await make('Fit the roof sheets', { assigneeIds: [sara.user.id] });
await link(roof.id, slab.id);
const paint = await make('Paint the walls', { assigneeIds: [sara.user.id] });
await link(paint.id, slab.id);

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript((s) => {
  if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
  localStorage.setItem('mico360.theme', 'light');
  localStorage.setItem('mico360.accessToken', s.accessToken);
  localStorage.setItem('mico360.refreshToken', s.refreshToken);
  localStorage.setItem('mico360.user', JSON.stringify(s.user));
  sessionStorage.setItem('e2e.ready', '1');
}, sara);
const page = await ctx.newPage();
const errors = [];
const moves = [];
page.on('response', async (r) => {
  if (r.url().includes('/move') && r.request().method() === 'PATCH') moves.push(`${r.status()} ${await r.request().headerValue('x-start-check')}`);
});
page.on('pageerror', (e) => errors.push(e.message));
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
const card = (key) => page.locator(`[data-card-key="${key}"]`);
const column = (name) => page.locator(`section[aria-label="${name}"]`);
const warning = (name = 'Earlier tasks aren’t finished yet') => page.getByRole('alertdialog', { name });

// A column by its place on the board (its name is translated in Arabic).
// The board's labelled sections: the project details panel first, then one per column — found by place, so it works in any language.
const columnAt = (cat) => page.locator('section[aria-label]').nth(cols.findIndex((c) => c.category === cat) + 1);
async function drag(key, toName, toCat) {
  await card(key).scrollIntoViewIfNeeded();
  const from = await card(key).boundingBox();
  const to = await (toCat ? columnAt(toCat) : column(toName)).boundingBox();
  // From the card's title (top part), clear of the badge.
  const sx = from.x + from.width / 2;
  const sy = from.y + Math.min(30, from.height / 3);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 20, sy, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + Math.min(to.height - 40, 200), { steps: 14 });
  await page.mouse.up();
}

await block('The card says it is waiting; hovering lists what Sara can open and counts the rest', async () => {
  await page.goto(`${BASE}/board?project=${mine.id}`);
  await card(frame.key).waitFor({ timeout: 30000 });
  const badge = card(frame.key).getByTestId('waiting-badge');
  check('the card shows "Waiting on 2"', (await badge.innerText()).trim() === 'Waiting on 2', await badge.innerText());
  check('a card with no earlier tasks shows none', (await card(slab.key).getByTestId('waiting-badge').count()) === 0);
  await badge.hover();
  const list = page.getByTestId('waiting-list');
  await list.getByText(slab.title).waitFor({ timeout: 10000 });
  const text = await list.innerText();
  check('the list names the earlier task she can open (number, title, status, who)', text.includes(slab.key) && text.includes('Pour the slab') && text.includes(col('TODO').name) && text.includes('Omar'), text);
  check('the Fabrikam one is counted, never named', text.includes('1 more earlier task you can’t see isn’t finished either.') && !text.includes(steel.key) && !text.includes('Order the steel'), text);
  await shot('01-waiting-badge-and-list');
  await page.mouse.move(5, 5);
});

await block('Drag the waiting card to In progress: the warning; Cancel puts it back', async () => {
  await drag(frame.key, col('IN_PROGRESS').name);
  const w = warning();
  await w.waitFor({ timeout: 10000 });
  const text = await w.innerText();
  check('the warning: "Earlier tasks aren’t finished yet" with the list', text.includes(slab.key) && text.includes('Pour the slab'), text);
  check('…the hidden one counted, not named', text.includes('1 more earlier task you can’t see isn’t finished either.') && !text.includes(steel.key), text);
  check('…Start anyway and Cancel', (await w.getByRole('button', { name: 'Start anyway' }).count()) === 1 && (await w.getByRole('button', { name: 'Cancel' }).count()) === 1);
  await shot('02-start-warning');
  await sleep(300); // as a person would (the board ignores clicks for 50 ms after a drop)
  await w.getByRole('button', { name: 'Cancel' }).click();
  await until(async () => (await warning().count()) === 0);
  check('Cancel: the card is back in To do', !!(await until(async () => (await column(col('TODO').name).locator(`[data-card-key="${frame.key}"]`).count()) === 1)));
  check('…no error shown', (await page.getByText('wasn’t saved', { exact: false }).count()) === 0 && (await page.getByRole('alert').filter({ hasText: /couldn|wasn/i }).count()) === 0);
  check('…the task did not move', (await taskOf(frame.id)).columnId === col('TODO').id);
  check('…and nothing was recorded', !(await activityOf(admin, frame.id)).some((a) => a.action === 'STARTED_EARLY'));
});

await block('Start anyway: it starts, and the activity says so', async () => {
  await drag(frame.key, col('IN_PROGRESS').name);
  await warning().waitFor({ timeout: 10000 });
  const moved = page.waitForResponse((r) => r.url().includes(`/tasks/${frame.id}/move`) && r.request().method() === 'PATCH' && r.status() !== 409, { timeout: 15000 });
  await sleep(300); // as a person would (the board ignores clicks for 50 ms after a drop)
  await warning().getByRole('button', { name: 'Start anyway' }).click();
  const answer = await moved;
  check('sent again, confirmed — and saved', answer.status() === 200 && (await answer.request().headerValue('x-start-check')) === 'confirmed', `${answer.status()} ${await answer.request().headerValue('x-start-check')}`);
  check('the card is in In progress', !!(await until(async () => (await column(col('IN_PROGRESS').name).locator(`[data-card-key="${frame.key}"]`).count()) === 1)));
  check('…its badge stays (its earlier tasks still aren’t finished)', (await card(frame.key).getByTestId('waiting-badge').count()) === 1);
  const forSara = (await activityOf(sara, frame.id)).find((a) => a.action === 'STARTED_EARLY');
  check('activity (for Sara): the one she can open named, the other counted', forSara && forSara.meta?.earlier?.map((e) => e.key).join() === slab.key && forSara.meta?.hidden === 1, JSON.stringify(forSara?.meta));
  const forAdmin = (await activityOf(admin, frame.id)).find((a) => a.action === 'STARTED_EARLY');
  check('activity (for the admin): both named', forAdmin && forAdmin.meta?.earlier?.map((e) => e.key).sort().join() === [slab.key, steel.key].sort().join() && !forAdmin.meta?.hidden, JSON.stringify(forAdmin?.meta));
  await page.goto(`${BASE}/board?project=${mine.id}&task=${frame.id}`);
  const panel = page.getByRole('dialog').filter({ hasText: frame.key }).first();
  await panel.waitFor({ timeout: 20000 });
  const line = panel.getByText(`started this task before ${slab.key} and 1 earlier task you can’t see were finished`, { exact: false });
  await line.first().scrollIntoViewIfNeeded().catch(() => {});
  check('the task panel’s activity: "started this task before … and 1 earlier task you can’t see were finished"', !!(await until(async () => (await line.count()) > 0, 10000)));
  await shot('03-activity-started-early');
  await page.keyboard.press('Escape');
});

await block('Ready to start: when the last earlier task is finished, once', async () => {
  // The frame (already started) and the roof and paint (not started) wait on the slab; finishing it tells Sara about the
  // roof and the paint only — the frame still waits on the Fabrikam task anyway, and it started.
  must(await api(admin, 'PATCH', `/tasks/${slab.id}/move`, { columnId: col('DONE').id }), 'finish the slab');
  const ready = async () => (await noticesOf(sara)).filter((x) => x.type === 'TASK_READY');
  await until(async () => (await ready()).length >= 2, 10000);
  const got = await ready();
  check('Sara is told for the roof and the paint', [roof.id, paint.id].every((id) => got.some((x) => x.entityId === id)), JSON.stringify(got.map((x) => x.entityId)));
  check('…in the words "Ready to start: its earlier tasks are finished"', got.every((x) => x.title === 'Ready to start: its earlier tasks are finished'), JSON.stringify(got.map((x) => x.title)));
  check('…not for the frame (started, and still waiting on the Fabrikam task)', !got.some((x) => x.entityId === frame.id));
  must(await api(admin, 'PATCH', `/tasks/${slab.id}/move`, { columnId: col('TODO').id }), 'reopen the slab');
  must(await api(admin, 'PATCH', `/tasks/${slab.id}/move`, { columnId: col('DONE').id }), 'finish it again');
  await sleep(1500);
  check('finished again: no second notice', (await ready()).length === got.length, JSON.stringify((await ready()).map((x) => x.entityId)));
  check('the roof’s badge is gone (nothing unfinished)', !(await api(sara, 'GET', `/tasks?projectId=${mine.id}`)).body.data.find((t) => t.id === roof.id)?.waitingOn);
  await page.goto(`${BASE}/board?project=${mine.id}`);
  await card(roof.key).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: /Notifications/ }).first().click();
  await page.getByText('Ready to start: its earlier tasks are finished').first().waitFor({ timeout: 10000 }).catch(() => {});
  await sleep(600);
  await shot('04-ready-to-start-bell');
  await page.keyboard.press('Escape');
});

let fence;
await block('The edit form: a Start date before an unfinished earlier task’s due day is warned about, and saves', async () => {
  const survey = await make('Survey the site', { assigneeIds: [omar.user.id], dueDate: dayKey(6) });
  fence = await make('Put up the fence', { assigneeIds: [sara.user.id] });
  await link(fence.id, survey.id);
  await page.goto(`${BASE}/board?project=${mine.id}&task=${fence.id}`);
  const panel = page.getByRole('dialog').filter({ hasText: fence.key }).first();
  await panel.waitFor({ timeout: 20000 });
  await panel.getByRole('button', { name: 'Edit task' }).first().click();
  const form = page.getByRole('dialog').filter({ has: page.getByLabel('Start date') }).last();
  await form.getByLabel('Start date').waitFor({ timeout: 10000 });
  await form.getByLabel('Start date').fill(dayKey(1));
  const warn = page.getByTestId('start-before-earlier');
  check('the warning under Start date names the earlier task and its due day', !!(await until(async () => /It starts before .* is due \(.*\), and .* isn’t finished yet\./.test(await warn.innerText()) && (await warn.innerText()).includes(survey.key))), await warn.innerText().catch(() => ''));
  await shot('05-date-warning');
  const saved = page.waitForResponse((r) => r.url().endsWith(`/tasks/${fence.id}`) && r.request().method() === 'PUT', { timeout: 15000 });
  await form.getByRole('button', { name: /^Save/ }).first().click();
  check('…and it still saves', (await saved).status() === 200);
  check('the Start date is kept', !!(await until(async () => (await taskOf(fence.id)).startDate?.slice(0, 10) === dayKey(1))));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
});

await block('An old client (no check asked for) moves straight through, and it is recorded', async () => {
  const r = await api(omar, 'PATCH', `/tasks/${fence.id}/move`, { columnId: col('IN_PROGRESS').id });
  check('moved (200), no warning', r.status === 200 && r.body.data.columnId === col('IN_PROGRESS').id, JSON.stringify(r.body).slice(0, 200));
  check('…recorded in its activity', (await activityOf(admin, fence.id)).some((a) => a.action === 'STARTED_EARLY'));
  const asked = await api(omar, 'PATCH', `/tasks/${paint.id}/move`, { columnId: col('IN_PROGRESS').id }, { 'x-start-check': 'ask' });
  check('a task whose earlier tasks are finished: no warning even when asked', asked.status === 200);
  const steelTask = await make('Weld the brackets', { assigneeIds: [sara.user.id] });
  await link(steelTask.id, steel.id);
  const blocked = await api(sara, 'PATCH', `/tasks/${steelTask.id}/move`, { columnId: col('IN_PROGRESS').id }, { 'x-start-check': 'ask' });
  check('asked, the 409 names nothing Sara can’t open (counted only)', blocked.status === 409 && blocked.body.error.code === 'EARLIER_TASKS_NOT_FINISHED' && blocked.body.error.details.tasks.length === 0 && blocked.body.error.details.hidden === 1 && !JSON.stringify(blocked.body).includes(steel.key), JSON.stringify(blocked.body));
  const toBlocked = await api(sara, 'PATCH', `/tasks/${steelTask.id}/move`, { columnId: col('BLOCKED')?.id ?? col('TODO').id }, { 'x-start-check': 'ask' });
  check('moving it to Blocked is not a start', !col('BLOCKED') || toBlocked.status === 200, JSON.stringify(toBlocked.body).slice(0, 200));
});

await block('Arabic: the badge and the warning', async () => {
  const gate = await make('Hang the gate', { assigneeIds: [sara.user.id] });
  const posts = await make('Set the gate posts', { dueDate: dayKey(4) });
  await link(gate.id, posts.id);
  await page.goto(`${BASE}/board?project=${mine.id}`);
  await card(gate.key).waitFor({ timeout: 20000 });
  const lb = page.getByRole('button', { name: /^(Language|اللغة): / }).first();
  await lb.click();
  await page.getByRole('menuitemradio', { name: 'العربية' }).click();
  check('the page turns right to left', !!(await until(async () => (await page.evaluate(() => document.documentElement.dir)) === 'rtl')));
  const badge = card(gate.key).getByTestId('waiting-badge');
  check('the badge in Arabic: "بانتظار 1"', !!(await until(async () => (await badge.innerText()).trim() === 'بانتظار 1')), await badge.innerText().catch(() => ''));
  await drag(gate.key, null, 'IN_PROGRESS');
  const w = warning('المهام السابقة لم تنتهِ بعد');
  await w.waitFor({ timeout: 10000 });
  const text = await w.innerText();
  check('the warning in Arabic, with the earlier task', text.includes('هذه المهمة بانتظار مهام سابقة لم تنتهِ') && text.includes(posts.key) && (await w.getByRole('button', { name: 'ابدأ على أي حال' }).count()) === 1, text);
  await shot('06-arabic-warning');
  await sleep(300);
  await w.getByRole('button', { name: 'ابدأ على أي حال' }).click();
  check('Start anyway (Arabic): it starts', !!(await until(async () => (await taskOf(gate.id)).columnId === col('IN_PROGRESS').id)));
  await page.goto(`${BASE}/board?project=${mine.id}&task=${gate.id}`);
  const panel = page.getByRole('dialog').filter({ hasText: gate.key }).first();
  await panel.waitFor({ timeout: 20000 });
  const line = panel.getByText(`بدأ هذه المهمة قبل انتهاء ${posts.key}`, { exact: false });
  await line.first().scrollIntoViewIfNeeded().catch(() => {});
  check('the activity line in Arabic', !!(await until(async () => (await line.count()) > 0, 10000)));
  await shot('07-arabic-activity');
  // Back to English for whoever signs in as Sara next.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^(Language|اللغة): / }).first().click();
  await page.getByRole('menuitemradio', { name: 'English' }).click();
  await until(async () => (await page.evaluate(() => document.documentElement.dir)) !== 'rtl');
});

check('no errors on the page', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
