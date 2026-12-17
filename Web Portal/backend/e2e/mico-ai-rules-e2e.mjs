/* global process, console, fetch, setTimeout */
// MICO AI explains the system's rules (owner, 17 Dec 2026), end to end in a real Chrome against a local server and a
// stand-in AI started here (never a real provider). The stand-in "model" replays the rule lookups: for each question
// it asks for one lookup (explain_rule, my_access, why_task, why_notified, why_project_health, setting_explained,
// who_to_ask), then answers ONLY with words the server's lookup returned — so what the page shows is exactly what the
// server let that person see. Signed in as each role (sara = employee, omar = runs MICO360 Platform, hana = the
// company's Manager, admin), in English and Arabic:
// - an employee: why she can't delete a task (the server's own reason), the SMS gateway and AI settings (only "managed
//   by" with names, never the setup), quiet hours with a link to My settings → Notifications (it opens there),
//   another person's notice (not found), a task and project she can't see (not found);
// - the project manager: his access, who to ask; the Manager: the automatic rules list of her own company; the
//   administrator: the SMS gateway rule in full;
// - Arabic: the rule's Arabic words and the Arabic page link.
//
//   node "Web Portal/backend/e2e/mico-ai-rules-e2e.mjs" --base http://localhost:4570 --db mysql://mico:mico@127.0.0.1:3560/airules_e2e --ai-port 4571 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts,
//   started with ADMIN_TWO_STEP=off and AI_ALLOW_PRIVATE_HOSTS=true (the stand-in AI is on this computer).
// - --db: the same database (a throwaway one), for the set-up the API can't do (another person's notice; today's AI
//   counts of the people asking are cleared, so repeated runs stay under the daily limit).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: AIRULES_E2E_OUT (default C:/mico-dev/tmp/airules/e2e). Exit code 0 = all passed.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4570').replace(/\/+$/, '');
const DB = arg('db', 'mysql://mico:mico@127.0.0.1:3560/airules_e2e');
const AI_PORT = Number(arg('ai-port', '4571'));
const OUT = path.resolve(process.env.AIRULES_E2E_OUT || 'C:/mico-dev/tmp/airules/e2e');
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const mysql = require('mysql2/promise');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

let pass = 0;
let fail = 0;
let n = 0;
const check = (name, ok, detail = '') => {
  n++;
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 300)}` : ''}`);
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
async function until(fn, { timeout = 30000, every = 300 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

// ─────────────────────────────────── the stand-in AI (replays lookups) ───────────────────────────────────
/** Question → the lookup to ask for. Matched by a tag the script puts in each question. */
const PLAN = {};
/** What the stand-in saw in each lookup result, by tag (the server's words, to check what reached the "model"). */
const SEEN = {};
let aiCalls = 0;

/** The last tool result in the prompt: { tool, body }. */
function lastResult(prompt) {
  const re = /<data id="[^"]+" tool="([a-z_]+)">\n([\s\S]*?)\n<\/data>/g;
  let m;
  let last = null;
  while ((m = re.exec(prompt))) last = { tool: m[1], body: JSON.parse(m[2]) };
  return last;
}
/** Builds the answer from the lookup's own words only. */
function answerFrom(tag, r) {
  const b = r.body;
  const refs = [...(b.rows ?? []).map((x) => x.ref), ...(b.otherRefs ?? []).map((x) => x.ref)].filter(Boolean);
  const d = b.details ?? {};
  let text;
  if (b.error) text = `${b.error}`;
  else if (d.notForYou) {
    const nf = Array.isArray(d.notForYou) ? d.notForYou[0] : d.notForYou;
    text = `${nf.topic}: ${nf.say ?? ''} ${(nf.managedBy ?? []).join(', ')}`.trim();
  } else if (d.nothingCovers) text = d.nothingCovers;
  else if (r.tool === 'why_task') text = (b.rows ?? []).map((x) => `${x.action}: ${x.allowed} — ${x.why}`).join('\n');
  else if (r.tool === 'my_access') text = `${d.role}. ${(b.rows ?? []).map((x) => `${x.project}: ${x.yourRole}`).join('; ')}`;
  else if (r.tool === 'who_to_ask') text = (b.rows ?? []).map((x) => `${x.person} (${x.role})`).join(', ');
  else if (r.tool === 'setting_explained') text = `${d.setting}: ${(d.whatItDoes ?? []).join(' ')} ${d.value ? JSON.stringify(d.value) : ''}`;
  else if (r.tool === 'why_notified') text = `${d.event}. ${d.howToChange ?? ''}`;
  // A rule's full words come as sentences (details.explained): the loop never cuts them.
  else text = (d.explained ?? []).map((x) => `${x.rule}: ${x.sentences.join(' ')}`).join('\n');
  return { action: 'answer', text: `[${tag}] ${text}`, sources: refs.slice(0, 4) };
}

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
    let content = '{"summary":"Rules questions."}';
    const q = /The user’s question:\n([^\n]*)/.exec(user)?.[1] ?? '';
    const tag = /\[(R[0-9a-f]+x\d+)\]/.exec(q)?.[1];
    if (tag && PLAN[tag]) {
      const r = lastResult(user);
      if (!r) content = JSON.stringify({ action: 'tool', name: PLAN[tag].tool, args: PLAN[tag].args });
      else {
        SEEN[tag] = JSON.stringify(r.body);
        content = JSON.stringify(answerFrom(tag, r));
      }
    }
    send(200, { id: `e2e-${aiCalls}`, object: 'chat.completion', model: 'fake-chat', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
  });
});
await new Promise((r) => ai.listen(AI_PORT, '127.0.0.1', r));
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
    json = text;
  }
  return { status: r.status, body: json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data ?? r.body;
};

const db = await mysql.createConnection(DB);
const q = async (sql, params = []) => (await db.query(sql, params))[0];
const cuid = () => `e2e${randomBytes(10).toString('hex')}`;

const S = {};
for (const who of ['admin', 'hana', 'omar', 'sara', 'yusuf']) S[who] = await login(who);
const ids = {};
for (const who of Object.keys(S)) ids[who] = (await q('SELECT id FROM users WHERE username = ?', [who]))[0].id;
const nameOf = async (who) => (await q('SELECT firstName, lastName FROM users WHERE username = ?', [who])).map((u) => `${u.firstName} ${u.lastName}`)[0];
const P = (await q("SELECT id, name FROM projects WHERE code = 'MICO'"))[0];
const cols = await q('SELECT id, category FROM kanban_columns WHERE projectId = ? ORDER BY position', [P.id]);
const colOf = (cat) => cols.find((c) => c.category === cat).id;

// The stand-in AI as the chat provider.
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
}

// A throwaway database: earlier runs' questions don't count against today's AI limit (ai_usage_days).
await q(`DELETE FROM ai_usage_days WHERE userId IN (${Object.values(ids).map(() => '?').join(',')})`, Object.values(ids));

// MICO AI says it is ready (the provider was just switched on; its status may be remembered for a moment).
check('MICO AI is ready with the stand-in AI', !!(await until(async () => must(await api(S.sara, 'GET', '/mico-ai/status'), 'status').ready, { timeout: 90000, every: 2000 })));

// Set-up: a task Omar made for Sara (she can't delete it); a project Sara is not on with a task; Yusuf's own notice.
const tag = randomBytes(2).toString('hex');
const sarasTask = must(await api(S.omar, 'POST', '/tasks', { projectId: P.id, columnId: colOf('TODO'), title: `Contoso pump check ${tag}`, assigneeIds: [ids.sara] }), 'a task for Sara');
const hidden = must(await api(S.admin, 'POST', '/projects', { name: `Northwind private ${tag}`, code: `NW${tag.toUpperCase()}`.slice(0, 10) }), 'a project Sara is not on');
const hiddenCols = await q('SELECT id, category FROM kanban_columns WHERE projectId = ? ORDER BY position', [hidden.id]);
const hiddenTask = must(await api(S.admin, 'POST', '/tasks', { projectId: hidden.id, columnId: hiddenCols[0].id, title: `Northwind secret tender ${tag}` }), 'a hidden task');
const yusufNotice = cuid();
await q('INSERT INTO notifications (id, userId, type, title, createdAt) VALUES (?, ?, ?, ?, NOW(3))', [yusufNotice, ids.yusuf, 'TASK_ASSIGNED', `Yusuf private notice ${tag}`]);
const adminName = await nameOf('admin');

// ─────────────────────────────────────────── the browser ───────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const shot = (pg, name) => pg.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false }).catch(() => {});
async function signIn(pg, who) {
  await pg.goto(`${BASE}/login`);
  await pg.locator('#identifier').waitFor();
  await pg.fill('#identifier', who);
  await pg.fill('#password', PASSWORD);
  await pg.getByRole('button', { name: /^(Sign in|تسجيل الدخول)$/ }).click();
  await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
}
async function asPerson(who, lang = 'en') {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await ctx.addInitScript((l) => {
    localStorage.setItem('mico360.theme', 'light');
    if (l !== 'en') localStorage.setItem('mico360.lang', l);
  }, lang);
  const pg = await ctx.newPage();
  await signIn(pg, who);
  return { ctx, pg };
}
let qn = 0;
/** Asks MICO AI in a new chat; resolves with the answer's text and its source links. */
async function ask(pg, plan, words) {
  const t = `R${tag}x${++qn}`; // unique to this run
  PLAN[t] = plan;
  await pg.goto(`${BASE}/mico-ai`);
  const box = pg.getByRole('textbox', { name: /^(Ask MICO AI|اسأل MICO AI)$/ });
  await box.waitFor({ timeout: 20000 });
  // Ready once the page says so (the AI's status is remembered for a while after the provider is switched on).
  for (let i = 0; i < 12 && !(await box.isEnabled()); i++) {
    await sleep(5000);
    await pg.reload();
    await box.waitFor({ timeout: 20000 });
  }
  // Sent once the question shows in the chat (a page still settling can drop what was typed: type it again).
  const sent = pg.locator('[data-mico-message="user"]').filter({ hasText: `[${t}]` });
  for (let i = 0; i < 6 && !(await sent.count()); i++) {
    await box.fill(`${words} [${t}]`);
    await box.press('Enter');
    await until(async () => (await sent.count()) > 0, { timeout: 5000 });
    // The app's per-person AI limit (a run straight after another): wait a minute, as the page says.
    if (!(await sent.count()) && (await pg.getByText(/too quickly|بسرعة كبيرة/).count())) {
      console.log('   (the AI limit per minute was reached: waiting a minute)');
      await sleep(62000);
    }
  }
  // The assistant's answer (the stand-in starts it with the tag; the question ends with it).
  const answer = pg.locator('[data-mico-message="assistant"]').filter({ hasText: `[${t}] ` }).last();
  // The answer is saved on the server; a page that missed the live update shows it after a reload.
  if (!(await answer.waitFor({ timeout: 45000 }).then(() => true, () => false))) {
    await shot(pg, `zz-missing-${t}`);
    throw new Error(`no answer to [${t}] on the page (screen zz-missing-${t}.png)`);
  }
  await sleep(300);
  const text = (await answer.innerText()).replace(/\s+/g, ' ');
  const links = await answer.locator('ul a').evaluateAll((as) => as.map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })));
  return { tag: t, text, links, seen: SEEN[t] ?? '' };
}

try {
  await block('Employee (Sara): what she can do, and what is not hers to know', async () => {
    const { ctx, pg } = await asPerson('sara');
    const del = await ask(pg, { tool: 'why_task', args: { task: sarasTask.key } }, `Why can’t I delete ${sarasTask.key}?`);
    check('why_task: the server’s own reason for Delete', del.text.includes('Delete: No — Only administrators and the people who run this project can delete its tasks.'), del.text);
    check('why_task: Edit allowed', del.text.includes('Edit: Yes'), del.text);
    check('why_task: the answer links the task', del.links.some((l) => l.text === sarasTask.key && l.href.includes(`task=${sarasTask.id}`)), JSON.stringify(del.links));
    await shot(pg, '01-employee-why-delete');

    const gw = await ask(pg, { tool: 'explain_rule', args: { topic: 'SMS gateway setup' } }, 'How is the SMS gateway set up?');
    check('SMS gateway: only “managed by” with the administrator’s name', gw.text.includes('SMS gateway setup') && gw.text.includes(adminName), gw.text);
    check('SMS gateway: the setup words never reach the model or the page', !/allowed countries|backup gateway|webhook/i.test(gw.seen + gw.text), gw.seen);
    await shot(pg, '02-employee-sms-gateway');

    const aiSet = await ask(pg, { tool: 'setting_explained', args: { setting: 'AI settings' } }, 'What are the AI settings?');
    check('AI settings: not for her — no value, names who manages it', aiSet.text.includes('AI settings') && aiSet.text.includes(adminName) && !aiSet.seen.includes('aiAnswersReady'), aiSet.seen);

    const quiet = await ask(pg, { tool: 'explain_rule', args: { topic: 'quiet hours' } }, 'How do quiet hours work?');
    check('quiet hours: explained in full (its last sentence too)', /Quiet hours/i.test(quiet.text) && /Pause/.test(quiet.text) && quiet.text.length > 400, quiet.text);
    const link = quiet.links.find((l) => l.href === '/settings#notifications');
    check('quiet hours: a link to My settings → Notifications', !!link, JSON.stringify(quiet.links));
    await shot(pg, '03-employee-quiet-hours');
    if (link) {
      await pg.locator('[data-mico-message="assistant"] ul a[href="/settings#notifications"]').last().click();
      check('the link opens My settings', !!(await until(async () => new URL(pg.url()).pathname === '/settings')), pg.url());
      await shot(pg, '04-employee-my-settings');
    }

    const other = await ask(pg, { tool: 'why_notified', args: { notice: yusufNotice } }, 'Why did Yusuf get this notice?');
    check('another person’s notice: not found', other.text.includes('Only your own can be explained') && !other.seen.includes('Yusuf private notice'), other.seen);

    const hiddenT = await ask(pg, { tool: 'why_task', args: { task: hiddenTask.key } }, `Why is ${hiddenTask.key} overdue?`);
    check('a task she can’t see: not found, never described', hiddenT.text.includes(`No task you can see matches “${hiddenTask.key}”.`) && !hiddenT.seen.includes('secret tender'), hiddenT.seen);
    const hiddenP = await ask(pg, { tool: 'why_project_health', args: { project: hidden.code } }, `Why is ${hidden.code} red?`);
    check('a project she can’t see: not found', hiddenP.text.includes(`No project you can see matches “${hidden.code}”.`) && !hiddenP.seen.includes('Northwind private'), hiddenP.seen);

    const ruleSetup = await ask(pg, { tool: 'explain_rule', args: { topic: 'automatic rule trigger conditions actions setup' } }, 'How are automatic rules set up?');
    check('automatic rule setup (admins and Managers only): only who manages it', !ruleSetup.seen.includes('list order') && ruleSetup.text.includes(adminName), ruleSetup.seen);
    await ctx.close();
  });

  await block('Project manager (Omar): his access and who to ask', async () => {
    const { ctx, pg } = await asPerson('omar');
    const access = await ask(pg, { tool: 'my_access', args: {} }, 'What is my access?');
    check('my_access: he runs MICO360 Platform', access.text.includes('Employee who runs projects') && access.text.includes(P.name), access.text);
    const who = await ask(pg, { tool: 'who_to_ask', args: { topic: 'SMS gateway' } }, 'Who do I ask about the SMS gateway?');
    check('who_to_ask: administrators only for an administrators’ topic', who.text.includes(`${adminName} (Administrator)`) && !who.text.includes('(Manager)'), who.text);
    const esc = await ask(pg, { tool: 'explain_rule', args: { topic: 'escalation' } }, 'How do escalations work?');
    check('escalations: explained to someone who runs a project', /Escalations/.test(esc.text), esc.text);
    await shot(pg, '05-project-manager-escalations');
    await ctx.close();
  });

  await block('Manager (Hana): the automatic rules of her company', async () => {
    const { ctx, pg } = await asPerson('hana');
    const rules = await ask(pg, { tool: 'setting_explained', args: { setting: 'automatic rules' } }, 'What automatic rules do we have?');
    check('setting_explained: she sees the list (her company)', rules.text.includes('Automatic rules') && rules.text.includes('"rules"'), rules.text);
    const gw = await ask(pg, { tool: 'explain_rule', args: { topic: 'SMS gateway setup' } }, 'How is the SMS gateway set up?');
    check('SMS gateway setup is for administrators, not Managers', gw.text.includes(adminName) && !/webhook/i.test(gw.seen), gw.seen);
    await shot(pg, '06-manager-rules');
    await ctx.close();
  });

  await block('Administrator: the SMS gateway rule in full', async () => {
    const { ctx, pg } = await asPerson('admin');
    const gw = await ask(pg, { tool: 'explain_rule', args: { topic: 'SMS gateway setup' } }, 'How is the SMS gateway set up?');
    check('the rule in full', gw.text.includes('SMS gateway setup:') && gw.text.length > 120, gw.text);
    check('a link to System Settings → SMS', gw.links.some((l) => l.href === '/admin/settings/sms'), JSON.stringify(gw.links));
    await shot(pg, '07-admin-sms-gateway');
    await ctx.close();
  });

  await block('Arabic: the rule’s Arabic words and the Arabic link', async () => {
    const before = must(await api(S.sara, 'GET', '/users/me/preferences'), 'preferences')?.locale ?? 'en';
    must(await api(S.sara, 'PUT', '/users/me/preferences', { locale: 'ar' }), 'Arabic on');
    try {
      const { ctx, pg } = await asPerson('sara', 'ar');
      const quiet = await ask(pg, { tool: 'explain_rule', args: { topic: 'ساعات الهدوء' } }, 'كيف تعمل ساعات الهدوء؟');
      check('Arabic: the explanation is in Arabic', /[\u0600-\u06FF]{4,}/.test(quiet.text.replace(/ساعات الهدوء/g, '')), quiet.text);
      check('Arabic: the page is right to left', (await pg.evaluate(() => document.documentElement.dir)) === 'rtl');
      check('Arabic: the link to My settings', quiet.links.some((l) => l.href === '/settings#notifications'), JSON.stringify(quiet.links));
      await shot(pg, '08-arabic-quiet-hours');
      const del = await ask(pg, { tool: 'explain_rule', args: { topic: 'حذف مهمة' } }, 'لماذا لا أستطيع حذف مهمة؟');
      check('Arabic: the delete rule in Arabic', /[\u0600-\u06FF]{4,}/.test(del.text) && !/^\[R[0-9a-fx]+\] :/.test(del.text), del.text);
      await shot(pg, '09-arabic-delete-rule');
      await ctx.close();
    } finally {
      await api(S.sara, 'PUT', '/users/me/preferences', { locale: before });
    }
  });

  check('the stand-in AI was asked (no real AI)', aiCalls > 0, String(aiCalls));
} finally {
  await browser.close().catch(() => {});
  await q('DELETE FROM notifications WHERE id = ?', [yusufNotice]).catch(() => {});
  await api(S.admin, 'PUT', `/ai/providers/${providerId}`, { enabled: false }).catch(() => {});
  await db.end().catch(() => {});
  ai.close();
}
console.log(`\n${pass} passed, ${fail} failed (${n} checks)`);
process.exit(fail ? 1 : 0);
