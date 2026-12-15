/* global process, console, fetch, setTimeout */
// AI for meetings (16 Dec 2026) end to end, in a real Chrome against a local server and a stand-in AI that this script
// starts itself (never a real provider): action items from notes (rule suggestions at once, the AI's from a background
// job, Create makes the action item and a board task linked to the meeting, never twice); the prep brief (open items
// of the previous meeting, overdue tasks, the AI summary in the reader's language — Arabic for an Arabic-language
// person — and "my briefs" for the Morning brief); smart scheduling (a typed request → 3 times with a room that has a
// screen; one click fills the New meeting form); switched off in System Settings; someone outside the project kept
// out; the meeting page on a phone in dark mode.
//
//   node "Web Portal/backend/e2e/ai-meetings-e2e.mjs" --base http://localhost:4896 --ai-port 4897 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts
//   (admin; omar manages MICO360 Platform with sara and bilal on its team; yusuf is not), started with
//   ADMIN_TWO_STEP=off and AI_ALLOW_PRIVATE_HOSTS=true (the stand-in AI is on this computer). Use a throwaway
//   database: the run adds meetings, notes, a building and a room.
// - Screens: AIC_E2E_OUT, default C:/mico-dev/tmp/ai-c. Exit code 0 = all passed.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4896').replace(/\/+$/, '');
const AI_PORT = Number(arg('ai-port', '4897'));
const OUT = path.resolve(process.env.AIC_E2E_OUT || 'C:/mico-dev/tmp/ai-c');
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
async function until(fn, { timeout = 30000, every = 400 } = {}) {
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
const aiCalls = { actions: 0, brief: 0, schedule: 0, other: 0, arabic: 0 };
const aiServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = (req.url || '').replace(/\?.*$/, '');
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && url.endsWith('/models')) return send(200, { object: 'list', data: [{ id: 'fake-chat', object: 'model', owned_by: 'e2e' }] });
    if (req.method !== 'POST' || !url.endsWith('/chat/completions')) return send(404, { error: { message: 'not here' } });
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      /* empty */
    }
    const msgs = body.messages ?? [];
    const system = msgs.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
    const user = msgs.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n');
    let content = '{"ok":true}';
    if (system.includes('You find the action items')) {
      aiCalls.actions++;
      const bilal = /^(\S+) \| Bilal/m.exec(user)?.[1] ?? null;
      const day = /Meeting day: (\d{4}-\d{2}-\d{2})/.exec(user)?.[1];
      const due = day ? new Date(Date.parse(`${day}T12:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10) : null;
      content = JSON.stringify({ items: [{ text: 'Order the glass panels', ownerId: bilal, due, noteNumber: 3 }, { text: 'Invent a person', ownerId: 'not-a-real-id', due: '2026-02-31', noteNumber: 99 }] });
    } else if (system.includes('short prep brief')) {
      aiCalls.brief++;
      const ar = /Modern Standard Arabic/.test(system);
      if (ar) aiCalls.arabic++;
      content = JSON.stringify({ summary: ar ? 'الذكاء التجريبي: بند واحد ما زال مفتوحاً من الاجتماع السابق.' : 'Stand-in AI: one item is still open from the last meeting.' });
    } else if (system.includes('You read a request to find a meeting time')) {
      aiCalls.schedule++;
      const said = ['Sara', 'Bilal', 'Omar'].filter((name) => user.includes(name));
      content = JSON.stringify({ people: said, minutes: 45, fromDay: null, toDay: null, earliest: null, latest: null, weekdays: null, room: true, equipment: ['screen'], seats: null });
    } else aiCalls.other++;
    send(200, { id: `fake-${Date.now()}`, object: 'chat.completion', model: body.model ?? 'fake-chat', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
  });
});
await new Promise((r) => aiServer.listen(AI_PORT, '127.0.0.1', r));
const AI = `http://127.0.0.1:${AI_PORT}/v1`;

// ─────────────────────────────────────────── the API ───────────────────────────────────────────
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${BASE} running with ADMIN_TWO_STEP=off?`);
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
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: r.status, json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.json)?.slice(0, 300)}`);
  return r.json?.data ?? r.json;
};
// Days on the company calendar (Asia/Muscat, UTC+4 all year).
const dayKey = (days) => new Date(Date.now() + 4 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
const at = (days, hour) => new Date(`${dayKey(days)}T${String(hour).padStart(2, '0')}:00:00+04:00`).toISOString();

const S = {};
for (const who of ['admin', 'omar', 'sara', 'bilal', 'yusuf']) S[who] = await login(who);
const ids = {};
for (const who of Object.keys(S)) ids[who] = S[who].user.id;
const projects = must(await api(S.omar, 'GET', '/projects'), 'projects');
const P = (Array.isArray(projects) ? projects : projects.items ?? []).find((p) => p.code === 'MICO');
if (!P) throw new Error('No MICO project in the seed.');

// The stand-in AI as the chat provider (once), and every meeting AI switch on.
let providerId = must(await api(S.admin, 'GET', '/ai/config'), 'AI config').providers.find((p) => p.name === 'E2E stand-in AI')?.id ?? null;
if (!providerId) {
  const cfg = must(await api(S.admin, 'POST', '/ai/providers', { name: 'E2E stand-in AI', kind: 'custom', apiBaseUrl: AI, apiKey: 'e2e-not-a-real-key' }), 'add the stand-in AI');
  providerId = cfg.providers.find((p) => p.name === 'E2E stand-in AI').id;
}
must(await api(S.admin, 'PUT', `/ai/providers/${providerId}`, { enabled: true }), 'turn the stand-in AI on');
{
  const cfg = must(await api(S.admin, 'GET', '/ai/config'), 'AI config');
  const model = cfg.models.find((m) => m.providerId === providerId && m.modelKey === 'fake-chat');
  if (!model) must(await api(S.admin, 'POST', '/ai/models', { providerId, modelKey: 'fake-chat', capabilities: ['chat'], enabled: true }), 'add the chat model');
  else if (!model.enabled) must(await api(S.admin, 'PATCH', `/ai/models/${model.id}/enabled`, { enabled: true }), 'enable the model');
}
const ALL_ON = { actionItems: true, prepBrief: true, smartScheduling: true, prepBriefOffCompanies: [] };
must(await api(S.admin, 'PUT', '/system-settings/meetings.ai', { value: ALL_ON }), 'meeting AI on');

// Last week's meeting (open action item for Sara) and today's, with notes typed during it.
const tag = Math.random().toString(36).slice(2, 6);
const prev = must(await api(S.omar, 'POST', '/meetings', { title: `Fabrikam fit-out sync ${tag}`, projectId: P.id, status: 'SCHEDULED', startAt: at(-7, 10), endAt: at(-7, 11), attendees: [{ userId: ids.sara }, { userId: ids.bilal }] }), 'last meeting');
must(await api(S.omar, 'POST', `/meetings/${prev.id}/action-items`, { description: 'Send the revised layout', assigneeId: ids.sara, dueDate: `${dayKey(-2)}T00:00:00.000Z` }), 'an open action item');
must(await api(S.omar, 'POST', `/meetings/${prev.id}/notes`, { body: 'Use the north gate for deliveries', type: 'DECISION' }), 'a decision');
// A named series of its own, so an earlier run's meetings are never this one's previous meeting.
const series = must(await api(S.omar, 'POST', '/meeting-series', { name: `Fabrikam fit-out ${tag}`, meetingId: prev.id }), 'a series');
const today = must(await api(S.omar, 'POST', '/meetings', { title: `Fabrikam fit-out sync ${tag}`, projectId: P.id, seriesId: series.id, status: 'SCHEDULED', startAt: at(0, 15), endAt: at(0, 16), attendees: [{ userId: ids.sara }, { userId: ids.bilal }] }), 'today’s meeting');
for (const body of ['Sara – send the drawings – Thursday', 'Action: book the crane for next week', 'Glass panels are late; Bilal will chase the supplier']) {
  must(await api(S.omar, 'POST', `/meetings/${today.id}/notes`, { body }), 'a note');
}

await block('Action items from notes (API)', async () => {
  const s = must(await api(S.omar, 'GET', `/meetings/${today.id}/action-suggestions`), 'suggestions');
  const drawings = s.rules.find((r) => /send the drawings/i.test(r.text));
  check('rule suggestion: “send the drawings”, owner Sara, due a Thursday', !!drawings && drawings.ownerId === ids.sara && new Date(`${drawings.due}T12:00:00Z`).getUTCDay() === 4, JSON.stringify(s.rules));
  check('rule suggestion from “Action:”', s.rules.some((r) => /book the crane/i.test(r.text)));
  check('the project’s meeting can make tasks', s.canMakeTasks === true);
  check('nothing was made by asking', must(await api(S.omar, 'GET', `/meetings/${today.id}/action-items`), 'items').length === 0);
  const job = must(await api(S.omar, 'POST', `/meetings/${today.id}/action-suggestions/ai`), 'ask AI');
  check('the AI runs as a background job (202)', !!job.id);
  const done = await until(async () => {
    const r = must(await api(S.omar, 'GET', `/meetings/${today.id}/action-suggestions/ai`), 'ai');
    return r.job?.status === 'DONE' || r.job?.status === 'FAILED' ? r : undefined;
  });
  check('the AI job finished', done?.job?.status === 'DONE', JSON.stringify(done?.job));
  const glass = done?.items.find((i) => i.text === 'Order the glass panels');
  check('AI suggestion: owner Bilal (from the meeting’s people)', glass?.ownerId === ids.bilal);
  check('an AI item with an unknown person and a false date is cleaned (no owner, no date)', !done?.items.some((i) => i.ownerId === 'not-a-real-id' || i.due === '2026-02-31'));
  const made = must(await api(S.omar, 'POST', `/meetings/${today.id}/action-suggestions/create`, { text: drawings.text, ownerId: drawings.ownerId, due: drawings.due, noteId: drawings.noteId }), 'create');
  check('Create made the action item and a task', !!made.actionItem.id && !!made.task?.key);
  const task = must(await api(S.omar, 'GET', `/tasks/${made.task.id}`), 'task');
  check('the task is linked to the meeting', (task.meetingId ?? task.meeting?.id) === today.id, JSON.stringify(task.meeting ?? task.meetingId));
  const items = must(await api(S.omar, 'GET', `/meetings/${today.id}/action-items`), 'items');
  check('the action item is linked to the task and owned by Sara', items.some((i) => i.taskId === made.task.id && i.assigneeId === ids.sara));
  check('the same words again are refused (409)', (await api(S.omar, 'POST', `/meetings/${today.id}/action-suggestions/create`, { text: drawings.text })).status === 409);
  const again = must(await api(S.omar, 'GET', `/meetings/${today.id}/action-suggestions`), 'again');
  check('a created suggestion is no longer suggested', !again.rules.some((r) => r.text === drawings.text));
  check('someone outside the project can’t ask (404)', (await api(S.yusuf, 'GET', `/meetings/${today.id}/action-suggestions`)).status === 404);
});

await block('Prep brief (API)', async () => {
  const b = must(await api(S.omar, 'GET', `/meetings/${today.id}/prep-brief`), 'brief');
  check('the previous meeting is last week’s', b.facts.previous?.title === prev.title);
  check('its open action item, Sara’s and overdue', b.facts.openActions.some((a) => a.text === 'Send the revised layout' && a.overdue));
  check('its decision', b.facts.decisions.includes('Use the north gate for deliveries'));
  check('the project’s overdue tasks are counted', b.facts.overdueTasks.length + b.facts.moreTasks > 0);
  check('a rule-written text without AI', /open action item/.test(b.text) && b.summary === null);
  must(await api(S.omar, 'POST', `/meetings/${today.id}/prep-brief/ai`), 'summarize');
  const sum = await until(async () => must(await api(S.omar, 'GET', `/meetings/${today.id}/prep-brief`), 'brief').summary || undefined);
  check('the AI summary (English for Omar)', sum === 'Stand-in AI: one item is still open from the last meeting.', String(sum));
  const calls = aiCalls.brief;
  must(await api(S.omar, 'POST', `/meetings/${today.id}/prep-brief/ai`), 'again');
  check('asking again uses the cached summary (no new AI call)', aiCalls.brief === calls);
  must(await api(S.sara, 'PUT', '/users/me/preferences', { locale: 'ar' }), 'Sara reads Arabic');
  const ar = must(await api(S.sara, 'GET', `/meetings/${today.id}/prep-brief`), 'sara brief');
  check('Sara’s brief is in Arabic', ar.locale === 'ar' && /الاجتماع السابق/.test(ar.text));
  must(await api(S.sara, 'POST', `/meetings/${today.id}/prep-brief/ai`), 'sara summary');
  const arSum = await until(async () => must(await api(S.sara, 'GET', `/meetings/${today.id}/prep-brief`), 'brief').summary || undefined);
  check('Sara’s AI summary is in Modern Standard Arabic', aiCalls.arabic >= 1 && /الذكاء التجريبي/.test(String(arSum)));
  const mine = must(await api(S.bilal, 'GET', `/me/prep-briefs?date=${dayKey(0)}`), 'bilal briefs');
  check('Bilal’s briefs for today (the Morning brief) include the meeting', mine.some((x) => x.meetingId === today.id));
  check('Yusuf has none of it', !must(await api(S.yusuf, 'GET', `/me/prep-briefs?date=${dayKey(0)}`), 'yusuf').some((x) => x.meetingId === today.id));
  must(await api(S.sara, 'PUT', '/users/me/preferences', { locale: 'en' }), 'Sara back to English');
});

let roomId = null;
await block('Smart scheduling (API)', async () => {
  const companies = must(await api(S.admin, 'GET', '/companies'), 'companies');
  const building = must(await api(S.admin, 'POST', '/admin/buildings', { companyId: companies[0].id, name: `Contoso tower ${tag}`, timeZone: 'Asia/Muscat' }), 'building');
  const room = must(await api(S.admin, 'POST', '/admin/rooms', { buildingId: building.id, name: `Screen room ${tag}`, capacity: 6, equipment: ['Screen', 'Whiteboard'] }), 'room');
  must(await api(S.admin, 'POST', '/admin/rooms', { buildingId: building.id, name: `Quiet room ${tag}`, capacity: 4, equipment: [] }), 'room 2');
  roomId = room.id;
  const r = must(await api(S.omar, 'POST', '/meetings/schedule-suggest', { text: 'Find a time next week for Sara with a room that has a screen', peopleIds: [ids.bilal], projectId: P.id }), 'suggest');
  check('read by the AI', r.parsedBy === 'ai');
  check('people: Omar, Bilal (form) and Sara (read)', [ids.omar, ids.bilal, ids.sara].every((id) => r.people.some((p) => p.id === id)));
  check('3 options', r.options.length === 3, JSON.stringify(r));
  check('each with the room that has a screen', r.options.every((o) => o.room?.equipment.includes('Screen')));
  check('45 minutes, as asked', r.options.every((o) => Date.parse(o.endAt) - Date.parse(o.startAt) === 45 * 60_000));
  check('no option falls on a meeting of theirs', r.options.every((o) => !(Date.parse(o.startAt) < Date.parse(at(0, 16)) && Date.parse(o.endAt) > Date.parse(at(0, 15)))));
  must(await api(S.admin, 'PUT', `/ai/providers/${providerId}`, { enabled: false }), 'AI off');
  const rules = must(await api(S.omar, 'POST', '/meetings/schedule-suggest', { text: 'next week with Sara, a room with a screen, 30 min', peopleIds: [], projectId: P.id }), 'rules');
  check('AI off → the rule reader answers, still with the room', rules.parsedBy === 'rules' && rules.options.length > 0 && rules.options[0].room?.equipment.includes('Screen') && rules.minutes === 30, JSON.stringify(rules).slice(0, 300));
  must(await api(S.admin, 'PUT', `/ai/providers/${providerId}`, { enabled: true }), 'AI on');
});

await block('Switches (System Settings → AI)', async () => {
  must(await api(S.admin, 'PUT', '/system-settings/meetings.ai', { value: { ...ALL_ON, actionItems: false, smartScheduling: false } }), 'off');
  check('action items off → refused (403)', (await api(S.omar, 'GET', `/meetings/${today.id}/action-suggestions`)).status === 403);
  check('smart scheduling off → refused (403)', (await api(S.omar, 'POST', '/meetings/schedule-suggest', { text: 'tomorrow', peopleIds: [] })).status === 403);
  const f = must(await api(S.omar, 'GET', '/meetings/ai-features'), 'features');
  check('the features say so', f.actionItems === false && f.smartScheduling === false && f.prepBrief === true);
  check('an employee can’t change them (403)', (await api(S.omar, 'PUT', '/system-settings/meetings.ai', { value: ALL_ON })).status === 403);
  must(await api(S.admin, 'PUT', '/system-settings/meetings.ai', { value: ALL_ON }), 'on again');
});

// ─────────────────────────────────────────── in Chrome ───────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
async function signIn(pg, who) {
  await pg.goto(`${BASE}/login`);
  await pg.fill('#identifier', who);
  await pg.fill('#password', PASSWORD);
  await pg.keyboard.press('Enter');
  await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
}
const shot = (pg, name) => pg.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
  const pg = await ctx.newPage();
  await signIn(pg, 'omar');

  await block('Meeting page: suggestions and the prep brief', async () => {
    await pg.goto(`${BASE}/meetings/${today.id}`);
    await pg.getByRole('button', { name: 'Suggest action items from notes' }).click();
    const panel = pg.getByTestId('action-suggestions');
    await panel.getByText(/book the crane/i).first().waitFor({ timeout: 20000 });
    check('the panel shows the crane suggestion', true);
    await panel.getByRole('button', { name: 'Ask the AI' }).click().catch(() => panel.getByRole('button', { name: 'Ask the AI again' }).click());
    await panel.getByText('Order the glass panels').waitFor({ timeout: 30000 });
    check('the AI’s suggestion appears', true);
    await shot(pg, '01-suggestions');
    await panel.getByRole('button', { name: /^Create.*: Order the glass panels$/ }).click();
    await panel.getByText(/Added, with task/).waitFor({ timeout: 15000 }).catch(async (e) => {
      await shot(pg, '01-create-failed');
      throw new Error(`${e.message} — panel: ${(await panel.innerText()).slice(0, 400)}`);
    });
    check('Create on the page made a task', true);
    const items = must(await api(S.omar, 'GET', `/meetings/${today.id}/action-items`), 'items');
    check('…and Bilal’s action item', items.some((i) => i.description === 'Order the glass panels' && i.assigneeId === ids.bilal));
    const brief = pg.getByTestId('prep-brief');
    await brief.getByRole('button', { name: 'Prep brief' }).click();
    await brief.getByText('Send the revised layout', { exact: false }).waitFor({ timeout: 15000 });
    check('the prep brief card shows the open item', true);
    check('…and the cached AI summary', await brief.getByText('Stand-in AI: one item is still open from the last meeting.').isVisible());
    await brief.scrollIntoViewIfNeeded();
    await shot(pg, '02-prep-brief');
  });

  await block('New meeting: Find a time fills the form', async () => {
    await pg.goto(`${BASE}/meetings`);
    await pg.getByRole('button', { name: /new meeting/i }).first().click();
    const finder = pg.getByTestId('schedule-finder');
    await finder.waitFor({ timeout: 20000 });
    await finder.getByRole('textbox', { name: 'Find a time' }).fill('next week with Sara and Bilal, a room with a screen');
    await finder.getByRole('textbox', { name: 'Find a time' }).press('Enter');
    const options = finder.getByRole('list', { name: 'Suggested times' }).getByRole('button');
    await options.first().waitFor({ timeout: 30000 });
    check('Enter searches (the meeting form stays open)', await finder.isVisible());
    check('3 times offered', (await options.count()) === 3);
    check('each names the screen room', (await finder.getByText('Screen room', { exact: false }).count()) >= 3);
    await options.first().click();
    await finder.getByText('Filled in. Check the details and save the meeting.').waitFor();
    const dialog = pg.getByRole('dialog').first();
    check('Sara and Bilal were added to People', (await dialog.getByText('Sara Ahmed').count()) > 0 && (await dialog.getByText('Bilal Ahmed').count()) > 0);
    await shot(pg, '03-find-a-time');
    await pg.keyboard.press('Escape');
  });
  await ctx.close();

  await block('Admin: AI Management → AI features → Meetings', async () => {
    const actx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const ap = await actx.newPage();
    await signIn(ap, 'admin');
    await ap.goto(`${BASE}/admin/ai#ai-features`);
    const card = ap.getByTestId('meeting-ai-settings');
    await card.waitFor({ timeout: 20000 });
    check('the card has the three switches', (await card.getByRole('switch').count()) === 3);
    await card.scrollIntoViewIfNeeded();
    await ap.screenshot({ path: path.join(OUT, '04-settings.png') });
    await actx.close();
  });

  await block('Phone, dark mode', async () => {
    const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    await pctx.addInitScript(() => localStorage.setItem('mico360.theme', 'dark'));
    const pp = await pctx.newPage();
    await signIn(pp, 'omar');
    await pp.goto(`${BASE}/meetings/${today.id}`);
    const btn = pp.getByRole('button', { name: 'Suggest action items from notes' });
    await btn.scrollIntoViewIfNeeded();
    await btn.click();
    await pp.getByTestId('action-suggestions').getByText(/book the crane/i).first().waitFor({ timeout: 20000 });
    const wide = await pp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    check('no sideways scrolling on a phone', wide);
    const box = await pp.getByTestId('action-suggestions').getByRole('button', { name: /^Create/ }).first().boundingBox();
    check('buttons are finger-sized (≥ 36 px)', !!box && box.height >= 36, JSON.stringify(box));
    await pp.screenshot({ path: path.join(OUT, '05-phone-dark.png') });
    await pctx.close();
  });
} finally {
  await browser.close();
  aiServer.close();
}

console.log(`\n${pass} passed, ${fail} failed (stand-in AI calls: ${JSON.stringify(aiCalls)})`);
process.exit(fail ? 1 : 0);
