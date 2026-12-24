/* global process, console, fetch, document, window, setTimeout */
// Better AI (owner, 24 Dec 2026), in a real Chrome on a local server with a stand-in AI started here (never a real one):
// a model for each job, the quality check, "Ask MICO AI" on a task, project and meeting, rating an answer, the usage and
// feedback pages; English and Arabic, light and dark, 390/768/1440, axe.
//   node "Web Portal/backend/e2e/ai-better-e2e.mjs" --base http://localhost:4700 --db mysql://… --ai-port 4711
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, f) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : f);
const BASE = arg('base', 'http://localhost:4700');
const AI_PORT = Number(arg('ai-port', '4711'));
const OUT = 'C:/mico-dev/tmp/aib-screens';
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs').href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const mysql = createRequire(import.meta.url)('mysql2/promise');
const db = await mysql.createConnection(arg('db'));
const q = async (sql, p = []) => (await db.query(sql, p))[0];
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${pass + fail}. ${name}${!ok ? ` — ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; let v; while (Date.now() < end && !(v = await fn().catch(() => null))) await sleep(300); return v; };

// The stand-in AI: every model answers the same; which model was asked is kept.
const asked = [];
const ai = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (s, b) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (req.method === 'GET') return send(200, { object: 'list', data: ['contoso-fast', 'contoso-strong'].map((id) => ({ id, object: 'model', owned_by: 'e2e' })) });
    const body = JSON.parse(raw || '{}');
    const all = (body.messages ?? []).map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
    asked.push({ model: body.model, all });
    const content = /The user’s question:/.test(all) || /"action"/.test(all) ? JSON.stringify({ action: 'answer', text: 'Stand-in answer: CWH-1, FPS-1, FPS-2 and NOM-4 are overdue.', sources: [] }) : 'OK';
    setTimeout(() => send(200, { id: 'x', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), 40);
  });
});
await new Promise((r) => ai.listen(AI_PORT, '127.0.0.1', r));

const call = async (s, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { ...(s ? { authorization: `Bearer ${s.accessToken}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await r.json().catch(() => null);
  return { status: r.status, data: json?.data, error: json?.error };
};
const login = async (identifier) => { const s = (await call(null, 'POST', '/auth/login', { identifier, password: PASSWORD, acceptTerms: true })).data; await call(s, 'POST', '/users/me/profile-setup/shown'); return s; };
const admin = await login('admin');
const sara = await login('sara');
for (const p of (await call(admin, 'GET', '/ai/config')).data.providers) await call(admin, 'DELETE', `/ai/providers/${p.id}`);
await call(admin, 'POST', '/ai/providers', { name: 'Contoso AI', kind: 'custom', preset: 'custom', apiBaseUrl: `http://127.0.0.1:${AI_PORT}/v1`, apiKey: 'e2e-not-a-real-key' });
let cfg = (await call(admin, 'GET', '/ai/config')).data;
for (const m of cfg.models) await call(admin, 'PUT', `/ai/models/${m.id}`, { enabled: true, capabilities: ['chat'] });
cfg = (await call(admin, 'GET', '/ai/config')).data;
const fast = cfg.models.find((m) => m.modelKey === 'contoso-fast');
const strong = cfg.models.find((m) => m.modelKey === 'contoso-strong');
check('two chat models are on', !!fast?.enabled && !!strong?.enabled, cfg.models);
await call(admin, 'PUT', '/ai/defaults/chat', { modelId: fast.id });
for (const table of ['ai_usage_days', 'ai_quality_runs', 'ai_feedback', 'ai_feature_days']) await q(`DELETE FROM ${table}`);
await until(async () => (await call(sara, 'GET', '/mico-ai/status')).data.ready, 90000);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
// One sign-in at a time: the server lets one password try per account through at once.
let turn = Promise.resolve();
const open = (...a) => (turn = turn.then(() => openNow(...a)));
const openNow = async (session, who, opts = {}, lang = 'en', theme = 'light') => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', ...opts });
  await ctx.addInitScript(([l, th]) => { if (window.origin === 'null') return; localStorage.setItem('mico360.theme', th); localStorage.setItem('mico360.lang', l); }, [lang, theme]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/login`);
  await page.fill('#identifier', who);
  await page.fill('#password', PASSWORD);
  const terms = page.locator('form input[type=checkbox][required], form input[name=acceptTerms]');
  if (await terms.count()) await terms.first().check();
  await page.locator('form button[type=submit]').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000, waitUntil: 'commit' }).catch(async (e) => { await page.screenshot({ path: `${OUT}/zz-sign-in.png` }); throw e; });
  return page;
};
const look = async (page, name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  await page.evaluate(AXE);
  const v = await page.evaluate(() => window.axe.run(document.querySelector('main') ?? document, { runOnly: ['wcag2a', 'wcag2aa'] }).then((r) => r.violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.html.slice(0, 160)).slice(0, 3).join(' | ')}`)));
  check(`${name}: no accessibility problems`, v.length === 0, v);
  check(`${name}: nothing wider than the screen`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
};

// ── AI Management: a model for each job, the quality check ──
const page = await open(admin, 'admin');
await page.goto(`${BASE}/admin/ai#ai-defaults`);
const job = page.locator('#ai-default-job-assistant');
await job.waitFor();
check('each job starts on the Chat model', (await job.inputValue()) === '' && /Same as Chat — /.test(await job.locator('option').first().innerText()));
await job.selectOption(strong.id);
await until(async () => /Uses contoso-strong now|Uses Contoso Strong now/i.test(await page.locator('[data-ai-job="assistant"]').innerText()));
check('MICO AI gets its own model', (await call(admin, 'GET', '/ai/config')).data.jobs.assistant === strong.id);
await page.getByRole('tab', { name: 'Quality check' }).click();
await page.getByText('No quality check yet').waitFor();
const boxes = page.locator('#ai-panel-quality input[type=checkbox], [role=tabpanel]:not([hidden]) input[type=checkbox]');
for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check();
await page.locator('[data-quality-start]').click();
await page.getByRole('button', { name: 'Stop the check' }).waitFor();
check('the check runs, with its progress and Stop', await page.locator('progress').isVisible());
await page.locator('[data-quality-start]').waitFor({ timeout: 120000 });
const run = (await call(admin, 'GET', '/ai/quality/runs')).data.runs[0];
check('30 questions to each of two models', run.status === 'DONE' && run.models.length === 2 && run.models.every((m) => m.answered === 30), run);
check('some right, some wrong (the stand-in always says the same)', run.models[0].right > 0 && run.models[0].wrong > 0, run.models[0]);
check('two models side by side', (await page.locator('[data-quality-model]').count()) === 2);
const problems = await page.locator('[data-quality-question]').count();
await page.getByRole('button', { name: 'All', exact: true }).click();
check('only problems first, then all 30', problems > 0 && problems < 30 && (await page.locator('[data-quality-question]').count()) === 30, problems);
const words = asked.map((a) => a.all).join('\n');
const secret = (await q("SELECT title FROM tasks WHERE deletedAt IS NULL LIMIT 20")).map((x) => x.title).filter((x) => words.includes(x));
check('no task of the site was sent to the AI', secret.length === 0, secret);
asked.length = 0;

// ── Ask MICO AI on a task ──
const sid = (await q('SELECT id FROM users WHERE username = ?', ['sara']))[0].id;
const task = (await q('SELECT t.id, t.title FROM tasks t JOIN task_assignees a ON a.taskId = t.id WHERE a.userId = ? AND t.deletedAt IS NULL LIMIT 1', [sid]))[0];
const project = (await call(sara, 'GET', '/projects')).data[0];
const s = await open(sara, 'sara');
await s.goto(`${BASE}/my-tasks?task=${task.id}`);
await s.locator('[data-ask-mico-ai="task"]').first().waitFor();
await s.waitForTimeout(500);
await s.screenshot({ path: `${OUT}/task-button.png` });
await s.locator('[data-ask-mico-ai="task"]').first().click();
await s.locator('[data-mico-about="task"]').waitFor();
check('the chat says which task it is about', (await s.locator('[data-mico-about]').innerText()).includes(task.title));
await look(s, 'mico-ai-about-task');
await s.getByRole('region', { name: 'Messages' }).getByRole('button', { name: 'What is holding this task up?' }).click();
await s.locator('[data-mico-message="assistant"]').getByText('Stand-in answer').first().waitFor({ timeout: 45000 });
const sent = asked.find((a) => a.all.includes('What is holding this task up?'));
check('the AI was told the task, and the MICO AI model was used', !!sent && sent.all.includes(task.title) && sent.model === 'contoso-strong', sent?.model);
await s.getByRole('button', { name: 'Not helpful' }).click();
await s.getByRole('form', { name: 'What was wrong?' }).waitFor();
await s.getByRole('button', { name: 'It’s wrong' }).click();
await s.locator('[data-ai-feedback] form').getByRole('textbox').fill('Two days off');
await s.locator('[data-ai-feedback] form').getByRole('checkbox').check();
await look(s, 'rating-form');
await s.locator('[data-ai-feedback] form').getByRole('button', { name: 'Send' }).click();
await s.getByText(/An administrator can see this/).waitFor();
await s.reload();
check('the rating is still there after a reload', !!(await until(async () => (await s.getByRole('button', { name: 'Not helpful' }).getAttribute('aria-pressed')) === 'true')));
check('…and so is what the chat is about', await s.locator('[data-mico-about="task"]').isVisible());
await s.getByRole('button', { name: 'Ask about everything instead' }).click();
asked.length = 0;
await s.getByRole('textbox', { name: 'Ask MICO AI' }).fill('And a general question?');
await s.keyboard.press('Enter');
await until(async () => asked.some((a) => a.all.includes('And a general question?')));
const general = asked.find((a) => a.all.includes('And a general question?'));
check('taken off, the next question is not about the task', !!general && !/opened from|asked from/i.test(general.all.split('The user’s question:')[0].slice(-600)), general?.all.slice(-500));
await s.goto(`${BASE}/projects/${project.id}`);
await s.locator('[data-ask-mico-ai="project"]').click();
check('from a project', (await s.locator('[data-mico-about="project"]').innerText()).includes(project.name));
const made = (await call(admin, 'POST', '/meetings', { title: 'Contoso weekly', type: 'INTERNAL', projectId: project.id, startAt: new Date(Date.now() + 86400000).toISOString(), endAt: new Date(Date.now() + 90000000).toISOString(), attendees: [{ userId: sid }] }));
if (!made.data) console.log(JSON.stringify(made));
const meeting = made.data;
if (meeting?.id) {
  await s.goto(`${BASE}/meetings/${meeting.id}`);
  await s.locator('[data-ask-mico-ai="meeting"]').first().click();
  check('from a meeting', (await s.locator('[data-mico-about="meeting"]').innerText()).includes('Contoso weekly'));
} else check('from a meeting', false, 'the meeting was not made');

// ── what administrators see ──
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const tabs = async (p, label, list) => {
  for (const part of list) {
    await p.goto('about:blank');
    await p.goto(`${BASE}/admin/ai#ai-${part}`);
    await p.locator(`#ai-${part}-h`).waitFor();
    await until(async () => (await p.locator('[role=tabpanel]:not([hidden]) .skeleton').count()) === 0, 15000);
    await look(p, `${part}-${label}`);
  }
};
await page.goto('about:blank');
await page.goto(`${BASE}/admin/ai#ai-feedback`);
await page.getByText('Two days off').waitFor();
const shown = await page.locator('main').innerText();
const [sn] = await q('SELECT firstName, lastName FROM users WHERE id = ?', [sid]);
check('the rating shows its reason and no name', /It’s wrong/.test(shown) && !shown.includes(sn.lastName), shown.slice(0, 200));
await page.getByText('See the shared answer').click();
check('the shared words open', await page.getByText('What is holding this task up?').isVisible());
// The usage counters are written a moment later.
await until(async () => (await call(admin, 'GET', '/ai/usage?days=7')).data.rows.some((r) => r.feature === 'MICO AI' && r.model === 'contoso-strong'), 90000);
await page.goto('about:blank');
await page.goto(`${BASE}/admin/ai#ai-usage`);
await page.locator('[data-usage-row="MICO AI"]').waitFor();
check('usage lists MICO AI and the quality check', await page.locator('[data-usage-row="quality check"]').isVisible());
check('an employee can open none of it', (await Promise.all(['/ai/usage', '/ai/feedback', '/ai/quality/runs'].map((x) => call(sara, 'GET', x)))).every((r) => r.status === 403));
const PARTS = ['defaults', 'usage', 'feedback', 'quality'];
await Promise.all([
  tabs(page, 'en-1440', PARTS),
  open(admin, 'admin', phone).then((p) => tabs(p, 'en-390', PARTS)),
  open(admin, 'admin', { viewport: { width: 768, height: 1024 } }, 'en', 'dark').then((p) => tabs(p, 'dark-768', PARTS)),
]);
await call(admin, 'PUT', '/users/me/preferences', { locale: 'ar' });
await Promise.all([
  open(admin, 'admin', {}, 'ar').then((p) => tabs(p, 'ar-1440', PARTS)),
  open(admin, 'admin', phone, 'ar', 'dark').then((p) => tabs(p, 'ar-dark-390', PARTS)),
]);
await call(admin, 'PUT', '/users/me/preferences', { locale: 'en' });
const sp = await open(sara, 'sara', phone);
await sp.goto(`${BASE}/projects/${project.id}`);
await sp.locator('[data-ask-mico-ai="project"]').waitFor();
await look(sp, 'project-390');
if (meeting?.id) { await sp.goto(`${BASE}/meetings/${meeting.id}`); await sp.locator('[data-ask-mico-ai="meeting"]').first().waitFor(); await look(sp, 'meeting-390'); }
await sp.locator('[data-ask-mico-ai]').first().click();
await sp.locator('[data-mico-about]').waitFor();
await look(sp, 'mico-ai-390');
check('no errors in the pages', errors.length === 0, errors);
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
await db.end();
ai.close();
process.exit(fail ? 1 : 0);
