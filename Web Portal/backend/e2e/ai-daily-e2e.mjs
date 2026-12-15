/* global process, console, fetch, setTimeout, Buffer */
// AI for the working day (Dec 2026) end to end, against a local server and a stand-in AI (never a real provider):
// the Morning brief ("Your day" card: facts at once, the AI sentence when the slow AI is done; switched off: facts
// only), Inbox to tasks (proposals only among the projects and people the person may assign, invented numbers
// flagged, the AI down → each line a task, switched off → 403, created tasks audited), Smart reply (answers in the
// comment's language, never sent by itself) and Catch me up (an answer naming a number that isn't on the task falls
// back to the plain facts). Permissions: Omar is only on MICO — nothing from RIG/FIN/SUP/MOB ever reaches his brief,
// his proposals or the AI's prompts. Screens of the website in Chrome (desktop, phone, dark).
//
//   node "Web Portal/backend/e2e/ai-daily-e2e.mjs" --base http://localhost:4892 [--ai-port 4893] [--headed]
//
// - The server: a FRESH database seeded with prisma/seed.ts (a second run within the day finds today's brief already
//   written and the per-minute AI limit used), ADMIN_TWO_STEP=off, AI_ALLOW_PRIVATE_HOSTS=true, WEB_ROOT = the built site.
// - The stand-in AI listens on --ai-port (127.0.0.1) while this runs.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one.
// - Screens: AI_DAILY_E2E_OUT, default C:/mico-dev/tmp/ai-a. Exit code 0 = all passed.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4892').replace(/\/+$/, '');
const AI_PORT = Number(arg('ai-port', '4893'));
const OUT = path.resolve(process.env.AI_DAILY_E2E_OUT || 'C:/mico-dev/tmp/ai-a');
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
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
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.stack?.slice(0, 800) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 20000, every = 400 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

// ─────────────────────────────────────── the stand-in AI ───────────────────────────────────────
const ai = { prompts: [], briefDelay: 0, down: false, catchUp: 'ok', people: {} };
const read = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });
const aiServer = http.createServer(async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.headers.authorization !== 'Bearer sk-stand-in') return send(401, { error: { message: 'bad key' } });
  if (req.method === 'GET' && req.url === '/v1/models') return send(200, { data: [{ id: 'gpt-4o-mini', created: 1721260800 }] });
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return send(404, { error: { message: 'not found' } });
  const body = JSON.parse(await read(req));
  const system = String(body.messages[0]?.content ?? '');
  const user = String(body.messages.at(-1)?.content ?? '');
  ai.prompts.push({ system, user });
  if (ai.down) return send(500, { error: { message: 'stand-in is down' } });
  let answer;
  if (/"Your day" summary/.test(system)) {
    if (ai.briefDelay) await sleep(ai.briefDelay);
    const key = /\b[A-Z]{2,5}-\d+\b/.exec(user)?.[0];
    answer = { sentence: key ? `Start with ${key} — it is the most urgent today.` : 'A quiet day: nothing urgent.' };
  } else if (/Turn the message/.test(system)) {
    answer = {
      tasks: [
        { title: 'Send the drawings to Sara', description: null, assigneeIds: [ai.people.sara], dueDate: null, priority: 'HIGH', project: 'MICO', fields: [] },
        { title: 'Order 70 helmets', description: null, assigneeIds: [ai.people.hassan], dueDate: null, priority: null, project: 'RIG', fields: [] },
      ],
    };
  } else if (/suggest a reply/.test(system)) {
    answer = { reply: /[\u0600-\u06FF]/.test(user) ? 'سأرسل الرسومات اليوم.' : 'I will send the drawings today.' };
  } else if (/Catch a colleague up/.test(system)) {
    answer = ai.catchUp === 'invent' ? { where: 'We still need 999 bolts.', next: ['Order them'], risks: [] } : { where: 'It is under way.', next: ['Finish the draft'], risks: [] };
  } else answer = { text: 'OK' };
  send(200, { choices: [{ message: { role: 'assistant', content: JSON.stringify(answer) } }] });
});
await new Promise((r) => aiServer.listen(AI_PORT, '127.0.0.1', r));

// ─────────────────────────────────────────── the API ───────────────────────────────────────────
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`sign-in as ${identifier} failed (${r.status})`);
  return (await r.json()).data;
}
const api = async (session, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { ...(session ? { authorization: `Bearer ${session.accessToken}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, body: json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};
const sw = (admin, key, on) => api(admin, 'PUT', `/system-settings/aiFeatures.${key}`, { value: on });

const admin = await login('admin');
const omar = await login('omar');
const users = must(await api(admin, 'GET', '/users'), 'users');
const list = Array.isArray(users) ? users : (users.items ?? users.rows ?? []);
for (const u of list) ai.people[u.username] = u.id;
const projects = must(await api(admin, 'GET', '/projects'), 'projects');
const MICO = projects.find((p) => p.code === 'MICO');
const HIDDEN = ['RIG', 'FIN', 'SUP', 'MOB'];
const hiddenRe = new RegExp(`\\b(${HIDDEN.join('|')})-\\d+|Rig Inspection|Finance Automation|Support Desk|Mobile App`, 'i');

await block('setup: the stand-in AI, every helper switched on', async () => {
  for (const p of must(await api(admin, 'GET', '/ai/config'), 'config').providers) if (p.name === 'Stand-in AI') await api(admin, 'DELETE', `/ai/providers/${p.id}`);
  const r = await api(admin, 'POST', '/ai/providers', { name: 'Stand-in AI', kind: 'custom', preset: 'custom', apiBaseUrl: `http://127.0.0.1:${AI_PORT}/v1`, apiKey: 'sk-stand-in' });
  check('the stand-in AI is connected with its model on', r.status === 200 && r.body.data.models.some((m) => m.enabled), JSON.stringify(r.body).slice(0, 300));
  for (const k of ['morningBrief', 'inboxToTasks', 'smartReply', 'catchUp']) check(`switch ${k} on (admin)`, (await sw(admin, k, true)).status === 200);
  check('an employee can’t change a switch', (await sw(omar, 'catchUp', false)).status === 403);
  const s = must(await api(omar, 'GET', '/ai/daily/status'), 'status');
  check('status: all on, AI ready', s.morningBrief && s.inboxToTasks && s.smartReply && s.catchUp && s.aiReady, JSON.stringify(s));
  // Omar's day: one task late and one due today, both on MICO, and a RIG task "assigned" to him that he can't see.
  const cols = must(await api(admin, 'GET', `/projects/${MICO.id}/columns`), 'columns');
  const todo = (Array.isArray(cols) ? cols : cols.columns).find((c) => c.category === 'TODO');
  const today = new Date().toISOString().slice(0, 10);
  const mk = async (title, dueDate) => must(await api(admin, 'POST', '/tasks', { title, projectId: MICO.id, columnId: todo.id, dueDate, assigneeIds: [ai.people.omar] }), title);
  ai.late = await mk('Fix the crane schedule', new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10));
  ai.today = await mk('Call Contoso about the permit', today);
  check('setup: Omar’s tasks made', !!ai.late?.id && !!ai.today?.id);
});

await block('Morning brief: facts straight away, the slow AI’s sentence after; nothing from projects he isn’t on', async () => {
  ai.briefDelay = 6000;
  const t0 = Date.now();
  const first = must(await api(omar, 'GET', '/ai/brief?refresh=1'), 'brief');
  check('the facts come at once (under 3 s) while the AI writes', Date.now() - t0 < 3000 && ['working', 'ready'].includes(first.state), `${Date.now() - t0} ms ${first.state}`);
  const keys = [...first.facts.overdue, ...first.facts.dueToday].map((t) => t.key);
  check('his late and due-today tasks are listed', keys.includes(ai.late.key) && keys.includes(ai.today.key), keys.join(','));
  check('nothing from RIG/FIN/SUP/MOB in his facts', !hiddenRe.test(JSON.stringify(first.facts)));
  const done = await until(async () => { const s = must(await api(omar, 'GET', '/ai/brief/sentence'), 's'); return s.state === 'ready' && s.sentence ? s : null; }, { timeout: 60000, every: 1000 });
  check('the AI sentence arrives when the slow AI is done', !!done?.sentence, JSON.stringify(done));
  const briefPrompts = ai.prompts.filter((p) => /"Your day" summary/.test(p.system));
  check('the AI was given only his facts', briefPrompts.length > 0 && briefPrompts.every((p) => !hiddenRe.test(p.user)));
  check('the AI is told to write in English (his language)', briefPrompts.at(-1)?.system.includes('Write in English.'));
  ai.briefDelay = 0;
});

await block('Morning brief switched off: facts only, no AI', async () => {
  await sw(admin, 'morningBrief', false);
  const before = ai.prompts.length;
  const b = must(await api(omar, 'GET', '/ai/brief?refresh=1'), 'brief');
  check('state off, facts still there, no sentence', b.state === 'off' && b.sentence === null && b.facts.overdue.length > 0, b.state);
  check('the AI was not asked', ai.prompts.length === before);
  await sw(admin, 'morningBrief', true);
});

await block('Inbox to tasks: only his projects and people; invented numbers flagged; created as him and audited', async () => {
  const text = 'Hi team,\nPlease send the drawings to Sara by Thursday.\nAlso order helmets for the site.\nThanks';
  const p = must(await api(omar, 'POST', '/ai/inbox/propose', { text }), 'propose');
  check('AI proposals', p.source === 'ai' && p.tasks.length === 2, JSON.stringify(p).slice(0, 300));
  check('only MICO is offered (his only project)', p.projects.map((x) => x.code).join() === 'MICO', p.projects.map((x) => x.code).join());
  check('Hassan (not on MICO) is not among the people', !p.people.some((x) => x.id === ai.people.hassan));
  check('the first task keeps MICO and Sara', p.tasks[0].projectId === MICO.id && p.tasks[0].assigneeIds.join() === ai.people.sara);
  check('the RIG guess is dropped (no project) and Hassan is not assigned', p.tasks[1].projectId === null && p.tasks[1].assigneeIds.length === 0);
  check('“70” isn’t in the message: flagged', p.tasks[1].warnings.some((w) => /70/.test(w)), JSON.stringify(p.tasks[1].warnings));
  const inboxPrompt = ai.prompts.filter((x) => /Turn the message/.test(x.system)).at(-1);
  check('the AI saw no project or person he can’t assign', inboxPrompt && !hiddenRe.test(inboxPrompt.system + inboxPrompt.user) && !inboxPrompt.system.includes(ai.people.hassan));
  const c = await api(omar, 'POST', '/ai/inbox/create', { source: 'text', tasks: [{ title: p.tasks[0].title, projectId: MICO.id, assigneeIds: p.tasks[0].assigneeIds, priority: 'HIGH' }] });
  check('Create makes the ticked task (201)', c.status === 201 && c.body.data.created.length === 1, JSON.stringify(c.body).slice(0, 300));
  ai.created = c.body.data.created[0];
  const leak = await api(omar, 'POST', '/ai/inbox/create', { source: 'text', tasks: [{ title: 'Sneak in', projectId: projects.find((x) => x.code === 'RIG').id, assigneeIds: [] }] });
  check('a project he isn’t on is refused (nothing made)', leak.body?.data?.created?.length === 0 || leak.status >= 400, JSON.stringify(leak.body).slice(0, 300));
  const audit = must(await api(admin, 'GET', '/audit-logs?module=ai&pageSize=20'), 'audit');
  const rows = Array.isArray(audit) ? audit : (audit.items ?? audit.rows ?? []);
  check('the audit log says “Created from pasted text with AI”', JSON.stringify(rows).includes('Created from pasted text with AI'), JSON.stringify(rows).slice(0, 300));
});

await block('Inbox to tasks: the AI down → each line a task; switched off → 403', async () => {
  ai.down = true;
  const p = must(await api(omar, 'POST', '/ai/inbox/propose', { text: 'Send the drawings\nBook the crane' }), 'propose');
  check('plain fallback with a note', p.source === 'plain' && p.tasks.map((t) => t.title).join('|') === 'Send the drawings|Book the crane' && !!p.note, JSON.stringify(p).slice(0, 300));
  ai.down = false;
  await sw(admin, 'inboxToTasks', false);
  const off = await api(omar, 'POST', '/ai/inbox/propose', { text: 'x' });
  check('switched off: 403 with a plain message', off.status === 403 && /switched off/.test(off.body?.error?.message ?? ''), JSON.stringify(off.body));
  await sw(admin, 'inboxToTasks', true);
});

await block('Smart reply: the comment’s language; Catch me up: invented numbers fall back to the facts; no access → 404', async () => {
  const c1 = must(await api(admin, 'POST', `/tasks/${ai.late.id}/comments`, { body: 'متى ستصل الرسومات؟' }), 'comment');
  const r = must(await api(omar, 'POST', `/tasks/${ai.late.id}/ai/reply`, { commentId: c1.id }), 'reply');
  check('Arabic comment → Arabic suggestion', r.source === 'ai' && /[\u0600-\u06FF]/.test(r.text ?? ''), JSON.stringify(r));
  const comments = must(await api(omar, 'GET', `/tasks/${ai.late.id}/comments`), 'comments');
  check('nothing was sent by itself', (Array.isArray(comments) ? comments : comments.items ?? []).length === 1);
  const u = must(await api(omar, 'POST', `/tasks/${ai.late.id}/ai/catch-up`), 'catch up');
  check('Catch me up (AI)', u.source === 'ai' && u.where === 'It is under way.', JSON.stringify(u).slice(0, 200));
  ai.catchUp = 'invent';
  const f = must(await api(omar, 'POST', `/tasks/${ai.late.id}/ai/catch-up`), 'catch up');
  check('an invented number → the plain facts', f.source === 'facts' && !/999/.test(JSON.stringify(f)), JSON.stringify(f).slice(0, 300));
  ai.catchUp = 'ok';
  const rigTasks = must(await api(admin, 'GET', `/tasks?projectId=${projects.find((x) => x.code === 'RIG').id}`), 'rig tasks');
  const rig = (Array.isArray(rigTasks) ? rigTasks : rigTasks.items ?? [])[0];
  check('a RIG task: 404 for Omar (catch up and reply)', (await api(omar, 'POST', `/tasks/${rig.id}/ai/catch-up`)).status === 404 && (await api(omar, 'POST', `/tasks/${rig.id}/ai/reply`, { commentId: 'x' })).status === 404);
});

// ─────────────────────────────────────────── the website ───────────────────────────────────────────
await block('the website: Your day, the inbox sheet, Catch me up and Suggest a reply (desktop, phone, dark)', async () => {
  const { chromium } = await import(pathToFileURL(PW).href);
  const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
  const errors = [];
  const open = async (viewport, theme) => {
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce', colorScheme: theme });
    await ctx.addInitScript((t) => localStorage.setItem('mico360.theme', t), theme);
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errors.push(String(e)));
    await pg.goto(`${BASE}/login`);
    await pg.locator('#identifier').waitFor();
    await pg.fill('#identifier', 'omar');
    await pg.fill('#password', PASSWORD);
    await pg.getByRole('button', { name: 'Sign in', exact: true }).click();
    await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
    return { ctx, pg };
  };
  const shot = (pg, name) => pg.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false }).catch(() => {});

  const { ctx, pg } = await open({ width: 1440, height: 900 }, 'light');
  await pg.goto(`${BASE}/dashboard`);
  const card = pg.getByTestId('your-day');
  await card.waitFor({ timeout: 30000 });
  await card.getByText(ai.late.title).waitFor();
  check('Your day shows his late task', await card.getByText(ai.late.title).isVisible());
  await until(async () => (await card.getByTestId('your-day-sentence').count()) > 0, { timeout: 30000 });
  check('… and the AI sentence', (await card.getByTestId('your-day-sentence').count()) === 1);
  check('… and nothing from projects he isn’t on', !hiddenRe.test(await card.innerText()));
  await card.scrollIntoViewIfNeeded();
  await shot(pg, 'your-day-desktop');

  await pg.getByRole('button', { name: /New Task/ }).first().click();
  await pg.getByTestId('open-inbox').click();
  const sheet = pg.getByTestId('inbox-sheet');
  await sheet.getByLabel('Message').fill('Please send the drawings to Sara by Thursday.\nAlso order helmets for the site.');
  await shot(pg, 'inbox-paste');
  await pg.keyboard.press('Control+Enter');
  await sheet.getByTestId('inbox-row').first().waitFor({ timeout: 30000 });
  check('the review list shows the proposals', (await sheet.getByTestId('inbox-row').count()) === 2);
  await shot(pg, 'inbox-review-desktop');
  await sheet.getByLabel('Create task 2').uncheck();
  await sheet.getByRole('button', { name: 'Create 1 task' }).click();
  await sheet.getByText('1 task created.').waitFor();
  check('Create 1 task → created', true);
  await shot(pg, 'inbox-done');
  await sheet.getByRole('button', { name: 'Close' }).click();

  await pg.goto(`${BASE}/my-tasks?task=${ai.late.id}`);
  const catchUp = pg.getByRole('button', { name: 'Catch me up' });
  await catchUp.waitFor({ timeout: 30000 });
  await catchUp.click();
  await pg.getByText('It is under way.').waitFor();
  check('Catch me up shows where we are', true);
  await shot(pg, 'catch-up');
  await pg.getByRole('button', { name: /^Reply to / }).first().click();
  await pg.getByRole('button', { name: 'Suggest a reply' }).click();
  await until(async () => /[\u0600-\u06FF]/.test(await pg.getByRole('textbox', { name: /^Reply to / }).inputValue()));
  check('Suggest a reply fills the box (Arabic) — not sent', /[\u0600-\u06FF]/.test(await pg.getByRole('textbox', { name: /^Reply to / }).inputValue()));
  await shot(pg, 'smart-reply');
  await ctx.close();

  const phone = await open({ width: 390, height: 844 }, 'light');
  await phone.pg.goto(`${BASE}/dashboard`);
  await phone.pg.getByTestId('your-day').waitFor({ timeout: 30000 });
  await shot(phone.pg, 'your-day-phone');
  const fit = await phone.pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check('the phone dashboard fits (no sideways scroll)', fit);
  await phone.pg.getByRole('button', { name: /New Task/ }).first().click();
  await phone.pg.getByTestId('open-inbox').click();
  await phone.pg.getByTestId('inbox-sheet').getByLabel('Message').fill('Send the drawings\nBook the crane');
  await phone.pg.getByRole('button', { name: 'Find tasks' }).click();
  await phone.pg.getByTestId('inbox-row').first().waitFor({ timeout: 30000 });
  await shot(phone.pg, 'inbox-review-phone');
  const box = await phone.pg.getByTestId('inbox-sheet').boundingBox();
  check('the inbox is a bottom sheet on a phone', !!box && Math.round(box.y + box.height) >= 830 && box.width >= 385, JSON.stringify(box));
  await phone.ctx.close();

  const dark = await open({ width: 1280, height: 860 }, 'dark');
  // The account's own choice wins over the browser's: follow the device (dark) for this screen.
  await api(omar, 'PUT', '/users/me/preferences', { theme: 'system' }).catch(() => {});
  await dark.pg.reload();
  await dark.pg.goto(`${BASE}/dashboard`);
  await dark.pg.getByTestId('your-day').waitFor({ timeout: 30000 });
  await shot(dark.pg, 'your-day-dark');
  await dark.ctx.close();
  await browser.close();
  check('no page errors', errors.length === 0, errors.join(' | '));
});

aiServer.close();
console.log(`\n${pass} passed, ${fail} failed (${n} checks)`);
process.exit(fail ? 1 : 0);
