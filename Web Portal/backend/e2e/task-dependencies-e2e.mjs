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
// Review (18 Dec 2026): Blocked counts as not started (into Blocked is no start; out of it is); Ready to start comes each
// time the task becomes ready (a new or reopened earlier task holds it back again; the archiver isn't told about their own
// change); a move to another project into a started column asks the same; MICO AI's change card says when a change would
// start a task that still waits (a stand-in AI on --ai-port, never a real one); axe: no nested-interactive on the board.
//
//   node "Web Portal/backend/e2e/task-dependencies-e2e.mjs" --base http://localhost:4590 [--ai-port 4591] [--headed]
//   (the server started with AI_ALLOW_PRIVATE_HOSTS=true: the stand-in AI is on this computer)
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: TASKDEPS_E2E_OUT, default C:/mico-dev/tmp/taskdeps/shots. Exit code 0 = all passed.
import fs from 'node:fs';
import http from 'node:http';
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
const AI_PORT = Number(arg('ai-port', '4591'));
const AXE = process.env.AXE_MODULE || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js';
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

// The stand-in AI (never a real provider): asked with [TDEP] in the question, it proposes AI_PLAN.changes.
const AI_PLAN = { changes: [] };
let aiCalls = 0;
const ai = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = (req.url || '').replace(/\?.*$/, '');
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && url.endsWith('/models')) return send(200, { object: 'list', data: [{ id: 'fake-chat', object: 'model', owned_by: 'e2e' }] });
    if (req.method !== 'POST' || !url.endsWith('/chat/completions')) return send(404, { error: 'not here' });
    aiCalls++;
    const body = JSON.parse(raw || '{}');
    const user = (body.messages ?? []).filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n');
    const q = /The user’s question:\n([^\n]*)/.exec(user)?.[1] ?? '';
    const content = q.includes('[TDEP]') ? JSON.stringify({ action: 'propose', text: 'Here is the change.', changes: AI_PLAN.changes }) : '{"summary":"Task dependencies."}';
    send(200, { id: `e2e-${aiCalls}`, object: 'chat.completion', model: 'fake-chat', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
  });
});
await new Promise((r) => ai.listen(AI_PORT, '127.0.0.1', r));
{
  const AI = `http://127.0.0.1:${AI_PORT}/v1`;
  let providerId = must(await api(admin, 'GET', '/ai/config'), 'AI config').providers.find((p) => p.name === 'E2E stand-in AI')?.id ?? null;
  if (!providerId) providerId = must(await api(admin, 'POST', '/ai/providers', { name: 'E2E stand-in AI', kind: 'custom', apiBaseUrl: AI, apiKey: 'e2e-not-a-real-key' }), 'add the stand-in AI').providers.find((p) => p.name === 'E2E stand-in AI').id;
  must(await api(admin, 'PUT', `/ai/providers/${providerId}`, { enabled: true }), 'turn the stand-in AI on');
  const cfg = must(await api(admin, 'GET', '/ai/config'), 'AI config');
  if (!cfg.models.find((m) => m.providerId === providerId && m.modelKey === 'fake-chat')) must(await api(admin, 'POST', '/ai/models', { providerId, modelKey: 'fake-chat', capabilities: ['chat'], enabled: true }), 'add the chat model');
}

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
// bypassCSP: only so the test can add axe to the page (the site's own CSP allows no inline script).
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', bypassCSP: true });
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
page.on('pageerror', (e) => errors.push(e.message));
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
const card = (key) => page.locator(`[data-card-key="${key}"]`);
const column = (name) => page.locator(`section[aria-label="${name}"]`);
const warning = (name = 'Earlier tasks aren’t finished yet') => page.getByRole('alertdialog', { name });
// The badge's visible words (inside a card it also carries its full words for screen readers, hidden from sight).
const badgeText = async (b) => (await b.locator(':scope > span[aria-hidden="true"]').innerText()).trim();
/** axe on the page, only these rules; the violations as "rule: target" lines. */
async function axe(rules) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ path: AXE });
  const r = await page.evaluate(async (only) => window.axe.run(document, { runOnly: { type: 'rule', values: only } }), rules);
  return r.violations.flatMap((v) => v.nodes.map((nd) => `${v.id}: ${nd.target.join(' ')}`));
}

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
  check('the card shows "Waiting on 2"', (await badgeText(badge)) === 'Waiting on 2', await badge.innerText());
  check('a card with no earlier tasks shows none', (await card(slab.key).getByTestId('waiting-badge').count()) === 0);
  await badge.hover();
  const list = page.locator('[data-testid="waiting-list"]:not([hidden])');
  await list.getByText(slab.title).waitFor({ timeout: 10000 });
  const text = await list.innerText();
  check('the list names the earlier task she can open (number, title, status, who)', text.includes(slab.key) && text.includes('Pour the slab') && text.includes(col('TODO').name) && text.includes('Omar'), text);
  check('the Fabrikam one is counted, never named', text.includes('1 more earlier task you can’t see isn’t finished either.') && !text.includes(steel.key) && !text.includes('Order the steel'), text);
  await shot('01-waiting-badge-and-list');
  await page.mouse.move(5, 5);
  // Review (18 Dec): no button inside the card's own button; the card is described by the badge and its list, and
  // focusing the card (the keyboard) shows the list.
  check('the badge is not a button inside the card', (await card(frame.key).locator('button, [role="button"]').count()) === 0);
  const describedBy = (await card(frame.key).getAttribute('aria-describedby')) ?? '';
  const badgeId = await badge.getAttribute('id');
  check('the card is described by the badge and its list', !!badgeId && describedBy.split(' ').includes(badgeId) && describedBy.split(' ').includes(`${badgeId}-list`), describedBy);
  await card(frame.key).focus();
  const keyed = page.locator(`[id="${badgeId}-list"]`);
  check('focusing the card shows the list (a tooltip, announced)', !!(await until(async () => (await keyed.isVisible()) && (await keyed.innerText()).includes(slab.key))) && (await keyed.getAttribute('role')) === 'tooltip' && (await keyed.getAttribute('aria-live')) === 'polite');
  const found = await axe(['nested-interactive', 'aria-valid-attr-value', 'aria-allowed-attr', 'aria-tooltip-name']);
  check('axe on the board: no nested-interactive, no broken aria references', found.length === 0, found.join(' | '));
  await page.keyboard.press('Escape');
  check('Escape hides the list', !!(await until(async () => !(await keyed.isVisible()))));
  await page.evaluate(() => document.activeElement?.blur());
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
  // Review (18 Dec): once per time it becomes ready — reopened, the slab holds them back again; finished again, told again.
  must(await api(admin, 'PATCH', `/tasks/${slab.id}/move`, { columnId: col('TODO').id }), 'reopen the slab');
  check('the slab reopened: the roof waits again', (await api(sara, 'GET', `/tasks?projectId=${mine.id}`)).body.data.find((t) => t.id === roof.id)?.waitingOn === 1);
  must(await api(admin, 'PATCH', `/tasks/${slab.id}/move`, { columnId: col('DONE').id }), 'finish it again');
  check('finished again after being reopened: told again, once each', !!(await until(async () => (await ready()).length === got.length * 2, 10000)), JSON.stringify((await ready()).map((x) => x.entityId)));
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

// ───────────────────── review, 18 Dec 2026: Blocked, ready again, archive, project moves, MICO AI ─────────────────────
let nw;
let nwCols = [];
const nwCol = (cat) => nwCols.find((c) => c.category === cat);
const readyFor = async (who, id) => (await noticesOf(who)).filter((x) => x.type === 'TASK_READY' && x.entityId === id);
const waitingOf = async (projectId, id) => (await api(sara, 'GET', `/tasks?projectId=${projectId}`)).body.data.find((t) => t.id === id)?.waitingOn ?? 0;

await block('Blocked counts as not started (owner): into Blocked is no start, out of it is; parked there, it is told', async () => {
  nw = must(await api(admin, 'POST', '/projects', { name: `Northwind depot ${stamp}`, code: `NW${stamp}`, color: '#2E7D5B', status: 'ACTIVE' }), 'Northwind');
  must(await api(admin, 'POST', `/projects/${nw.id}/members`, { userIds: [sara.user.id, omar.user.id] }), 'team');
  if (!(await columnsOf(nw)).some((c) => c.category === 'BLOCKED')) must(await api(admin, 'POST', `/projects/${nw.id}/columns`, { name: 'Blocked', category: 'BLOCKED' }), 'a Blocked column');
  nwCols = await columnsOf(nw);
  const cable = await make('Pull the cables', {}, nw, nwCols);
  const parked = await make('Connect the panel', { assigneeIds: [sara.user.id, admin.user.id] }, nw, nwCols);
  await link(parked.id, cable.id);
  const into = await api(sara, 'PATCH', `/tasks/${parked.id}/move`, { columnId: nwCol('BLOCKED').id }, { 'x-start-check': 'ask' });
  check('into Blocked: no warning (not a start)', into.status === 200, JSON.stringify(into.body).slice(0, 200));
  const out = await api(sara, 'PATCH', `/tasks/${parked.id}/move`, { columnId: nwCol('IN_PROGRESS').id }, { 'x-start-check': 'ask' });
  check('Blocked → In progress is a start: the warning names the earlier task', out.status === 409 && out.body.error.details.tasks.some((t) => t.key === cable.key), JSON.stringify(out.body).slice(0, 300));
  check('…nothing recorded, still in Blocked', !(await activityOf(admin, parked.id)).some((a) => a.action === 'STARTED_EARLY') && (await taskOf(parked.id)).columnId === nwCol('BLOCKED').id);
  must(await api(admin, 'PATCH', `/tasks/${cable.id}/move`, { columnId: nwCol('DONE').id }), 'finish the cables');
  check('parked in Blocked, it is told "Ready to start"', !!(await until(async () => (await readyFor(sara, parked.id)).length === 1, 10000)));
  check('…not the admin who finished the earlier task', (await readyFor(admin, parked.id)).length === 0);
  nw.parked = parked;
});

await block('Ready to start each time it becomes ready: a new earlier task, archived, unarchived, archived again', async () => {
  const parked = nw.parked;
  const sockets = await make('Fix the sockets', {}, nw, nwCols);
  await link(parked.id, sockets.id);
  check('a new unfinished earlier task: waiting again', (await waitingOf(nw.id, parked.id)) === 1);
  must(await api(admin, 'POST', `/tasks/${sockets.id}/archive`), 'archive the sockets');
  check('archived: ready again — Sara told a second time', !!(await until(async () => (await readyFor(sara, parked.id)).length === 2, 10000)), String((await readyFor(sara, parked.id)).length));
  check('…the admin who archived it (assigned to the task too) isn’t told about their own change', (await readyFor(admin, parked.id)).length === 0);
  must(await api(admin, 'POST', `/tasks/${sockets.id}/unarchive`), 'unarchive the sockets');
  check('unarchived: waiting again', !!(await until(async () => (await waitingOf(nw.id, parked.id)) === 1)));
  must(await api(admin, 'POST', `/tasks/${sockets.id}/archive`), 'archive it again');
  check('archived again: told a third time', !!(await until(async () => (await readyFor(sara, parked.id)).length === 3, 10000)), String((await readyFor(sara, parked.id)).length));
  await sleep(1000);
  check('…and only once', (await readyFor(sara, parked.id)).length === 3);
});

await block('Release test: archiving an earlier task that was already finished tells no one (no burst on clean-ups)', async () => {
  const old = await make('Survey the site', {}, nw, nwCols);
  must(await api(admin, 'PATCH', `/tasks/${old.id}/move`, { columnId: nwCol('DONE').id }), 'finish the survey');
  const crew = await make('Set out the grid', { assigneeIds: [sara.user.id, omar.user.id] }, nw, nwCols);
  await link(crew.id, old.id);
  check('linked to a task already Done: not waiting, and no notice', (await waitingOf(nw.id, crew.id)) === 0 && (await readyFor(sara, crew.id)).length === 0);
  must(await api(admin, 'POST', `/tasks/${old.id}/archive`), 'archive the finished survey');
  await sleep(2000);
  check('the finished task archived: no "Ready to start" for anyone', (await readyFor(sara, crew.id)).length === 0 && (await readyFor(omar, crew.id)).length === 0, `${(await readyFor(sara, crew.id)).length} / ${(await readyFor(omar, crew.id)).length}`);
  must(await api(admin, 'POST', `/tasks/${old.id}/unarchive`), 'unarchive it');
  check('unarchived (still Done): still not waiting', (await waitingOf(nw.id, crew.id)) === 0);
});

await block('Phones (390px, touch): a tap on "Waiting on" shows the list — board, project Tasks tab, My Tasks — and it stays inside the screen', async () => {
  const pre = await make('Clear the access road', { assigneeIds: [omar.user.id] });
  const job = await make('Deliver the cabins', { assigneeIds: [sara.user.id], dueDate: today });
  await link(job.id, pre.id);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await phone.addInitScript((s) => {
    if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
    localStorage.setItem('mico360.theme', 'light');
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
    sessionStorage.setItem('e2e.ready', '1');
  }, sara);
  const p = await phone.newPage();
  p.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  const openList = p.locator('[data-testid="waiting-list"]:not([hidden])');
  // A real finger tap at the badge's centre (what the phone's hit test decides — not Playwright's own aim).
  async function tapBadge(badge, where) {
    await badge.scrollIntoViewIfNeeded();
    const b = await badge.boundingBox();
    await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    const ok = !!(await until(async () => (await openList.isVisible()) && (await openList.innerText()).includes(pre.key), 8000));
    check(`${where}: the tap shows the list (naming the earlier task)`, ok);
    const box = await openList.boundingBox().catch(() => null);
    check(`${where}: the list is inside the screen`, !!box && box.y >= 0 && box.y + box.height <= 844 + 0.5 && box.x >= 0 && box.x + box.width <= 390 + 0.5, JSON.stringify(box));
    check(`${where}: …and the task didn't open`, !new URL(p.url()).searchParams.get('task') && (await p.getByRole('dialog').count()) === 0, p.url());
    await p.keyboard.press('Escape');
    await until(async () => !(await openList.isVisible()));
  }
  try {
    await p.goto(`${BASE}/board?project=${mine.id}`);
    const c = p.locator(`[data-card-key="${job.key}"]`);
    await c.waitFor({ timeout: 30000 });
    await tapBadge(c.getByTestId('waiting-badge'), 'board card');
    await p.screenshot({ path: path.join(OUT, '09-phone-board-list.png') });

    await p.goto(`${BASE}/projects/${mine.id}`);
    await p.getByRole('tab', { name: /^Tasks/ }).first().click();
    const row = p.locator('button', { hasText: job.key }).filter({ has: p.getByTestId('waiting-badge') }).first();
    await row.waitFor({ timeout: 20000 });
    await tapBadge(row.getByTestId('waiting-badge'), 'project Tasks tab');

    await p.goto(`${BASE}/my-tasks`);
    await p.getByText(job.title).first().waitFor({ timeout: 20000 });
    const rowBadge = p.locator(`[data-task-key="${job.key}"]:visible`).getByTestId('waiting-badge').first();
    await tapBadge(rowBadge, 'My Tasks');
    // Near the screen's bottom edge: the list opens above the badge instead of being cut off.
    const nb = rowBadge;
    // (a short page can't scroll the badge down there, so the screen is made shorter instead: the badge ends 60px above its edge)
    await nb.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - (window.innerHeight - 70)));
    const before = await nb.boundingBox();
    const vh = Math.round(before.y + before.height + 60);
    if (vh < 844) await p.setViewportSize({ width: 390, height: vh });
    const b = await nb.boundingBox();
    if (b && b.y + b.height > (p.viewportSize().height - 100)) {
      await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await until(async () => (await openList.isVisible()) && (await openList.innerText()).includes(pre.key));
      const box = await openList.boundingBox();
      check('near the bottom edge: the list opens above the badge, inside the screen', !!box && box.y >= 0 && box.y + box.height <= b.y + 0.5, JSON.stringify({ box, b, vh: p.viewportSize().height }));
      await p.screenshot({ path: path.join(OUT, '10-phone-my-tasks-list-above.png') });
    } else check('near the bottom edge: the list opens above the badge, inside the screen', false, `the badge couldn't be brought near the bottom (${JSON.stringify(b)})`);
  } finally {
    await phone.close();
  }
});

await block('Moving a task to another project into a started column asks the same', async () => {
  const conduit = await make('Run the conduit', { assigneeIds: [omar.user.id] });
  const lights = await make('Mount the lights', { assigneeIds: [sara.user.id] });
  await link(lights.id, conduit.id);
  await link(lights.id, steel.id);
  const asked = await api(admin, 'POST', `/tasks/${lights.id}/move-to-project`, { projectId: nw.id, columnId: nwCol('IN_PROGRESS').id }, { 'x-start-check': 'ask' });
  check('asked: 409 with the unfinished earlier tasks', asked.status === 409 && asked.body.error.code === 'EARLIER_TASKS_NOT_FINISHED' && asked.body.error.details.tasks.some((t) => t.key === conduit.key), JSON.stringify(asked.body).slice(0, 300));
  check('…and it didn’t move', (await taskOf(lights.id)).projectId === mine.id);
  const asSara = await api(sara, 'POST', `/tasks/${lights.id}/move-to-project`, { projectId: nw.id, columnId: nwCol('IN_PROGRESS').id }, { 'x-start-check': 'ask' });
  check('(Sara can’t move tasks between projects: refused before anything is said about earlier tasks)', asSara.status === 403 || asSara.status === 404, String(asSara.status));
  const confirmed = await api(admin, 'POST', `/tasks/${lights.id}/move-to-project`, { projectId: nw.id, columnId: nwCol('IN_PROGRESS').id }, { 'x-start-check': 'confirmed' });
  check('confirmed: moved into In progress', confirmed.status === 200 && confirmed.body.data.task.columnId === nwCol('IN_PROGRESS').id, JSON.stringify(confirmed.body).slice(0, 300));
  check('…and the early start is recorded', (await activityOf(admin, lights.id)).some((a) => a.action === 'STARTED_EARLY'));
  const quiet = await make('Label the breakers', {});
  await link(quiet.id, conduit.id);
  const old = await api(admin, 'POST', `/tasks/${quiet.id}/move-to-project`, { projectId: nw.id, columnId: nwCol('REVIEW')?.id ?? nwCol('IN_PROGRESS').id });
  check('no header (other apps): moves, recorded', old.status === 200 && (await activityOf(admin, quiet.id)).some((a) => a.action === 'STARTED_EARLY'), JSON.stringify(old.body).slice(0, 200));
  const toTodo = await make('Order the bulbs', {});
  await link(toTodo.id, conduit.id);
  const calm = await api(admin, 'POST', `/tasks/${toTodo.id}/move-to-project`, { projectId: nw.id, columnId: nwCol('TODO').id }, { 'x-start-check': 'ask' });
  check('into To do: not a start, no warning, nothing recorded', calm.status === 200 && !(await activityOf(admin, toTodo.id)).some((a) => a.action === 'STARTED_EARLY'));
});

await block('MICO AI: a change that would start a waiting task says so on the card (a stand-in AI)', async () => {
  const screed = await make('Lay the screed', { assigneeIds: [omar.user.id] });
  const tiles = await make('Tile the floor', { assigneeIds: [sara.user.id] });
  await link(tiles.id, screed.id);
  await link(tiles.id, steel.id);
  AI_PLAN.changes = [{ type: 'update_task', task: tiles.key, status: 'in progress' }];
  check('MICO AI is ready with the stand-in AI', !!(await until(async () => must(await api(sara, 'GET', '/mico-ai/status'), 'status').ready, 90000)));
  await page.goto(`${BASE}/mico-ai`);
  const box = page.getByRole('textbox', { name: /^(Ask MICO AI|اسأل MICO AI)$/ });
  await box.waitFor({ timeout: 20000 });
  for (let i = 0; i < 12 && !(await box.isEnabled()); i++) {
    await sleep(5000);
    await page.reload();
    await box.waitFor({ timeout: 20000 });
  }
  await box.fill(`Start ${tiles.key} now [TDEP]`);
  await box.press('Enter');
  const w = page.getByTestId('waits-warning');
  await w.waitFor({ timeout: 60000 });
  const text = (await w.innerText()).trim();
  check('the card: "still waits on 2 earlier tasks", the one Sara can open named, the other counted', text === `This task still waits on 2 earlier tasks that aren’t finished: ${screed.key} and 1 you can’t open. Confirm starts it anyway, and its activity says so.` && !text.includes(steel.key), text);
  await w.scrollIntoViewIfNeeded();
  await shot('08-mico-ai-card-warning');
  await page.getByRole('button', { name: /^Confirm/ }).first().click();
  check('Confirm still starts it (warn only)', !!(await until(async () => (await taskOf(tiles.id)).columnId === col('IN_PROGRESS').id, 20000)));
  check('…and its activity records the early start', !!(await until(async () => (await activityOf(admin, tiles.id)).some((a) => a.action === 'STARTED_EARLY'))));
  check('the stand-in AI was asked (no real AI)', aiCalls > 0, String(aiCalls));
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
  check('the badge in Arabic: "بانتظار 1"', !!(await until(async () => (await badgeText(badge)) === 'بانتظار 1')), await badge.innerText().catch(() => ''));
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
ai.close();
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
