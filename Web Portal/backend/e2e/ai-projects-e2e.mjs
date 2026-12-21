/* global process, console, fetch, setTimeout, navigator */
// AI for projects (Dec 2026) end to end, in a real Chrome against a local server and a stand-in AI (fake-ai-server.mjs,
// never a real provider): the Team update (generate, the AI's wording replacing the plain one, copy, PDF; Arabic for an
// Arabic-language person); Early warnings (Sara's slipping tasks → ask for an update, set a review meeting, both
// confirmed first); Workload suggestions (approve one move, decline another; someone away); Plan with AI on the
// Projects page (sentence → review → edit → a new project with its milestones and tasks); AI off → the plain versions;
// a feature switched off; and who may use what (an employee: the update only; a stranger: nothing; the company Manager
// and the project manager: everything). Finally the project page on a phone, in dark mode.
//
//   node "Web Portal/backend/e2e/fake-ai-server.mjs" --port 4895 &
//   node "Web Portal/backend/e2e/ai-projects-e2e.mjs" --base http://localhost:4894 --db mysql://mico:mico@127.0.0.1:3494/aib_e2e --ai http://127.0.0.1:4895/v1 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts
//   (admin, hana = the company's Manager, omar runs MICO360 Platform, sara is on its team, yusuf is not), started with
//   ADMIN_TWO_STEP=off and AI_ALLOW_PRIVATE_HOSTS=true (the stand-in AI is on this computer).
// - --db: the same database, for the set-up the API can't do (slipped due dates in the task history, a quiet task, a
//   person's language). Use a throwaway database: the run adds tasks, a meeting and a project.
//   Re-seed it before each run (earlier runs leave slipping tasks that change the warnings).
// - Screens: AIB_E2E_OUT, default C:/mico-dev/tmp/ai-b. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4894').replace(/\/+$/, '');
const DB = arg('db', 'mysql://mico:mico@127.0.0.1:3494/aib_e2e');
const AI = arg('ai', 'http://127.0.0.1:4895/v1');
const OUT = path.resolve(process.env.AIB_E2E_OUT || 'C:/mico-dev/tmp/ai-b');
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png') || f.endsWith('.pdf')) fs.rmSync(path.join(OUT, f));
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
async function until(fn, { timeout = 20000, every = 300 } = {}) {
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
const waitJob = (s, jobId) => until(async () => {
  const j = must(await api(s, 'GET', `/ai-projects/jobs/${jobId}`), 'job');
  return j.status === 'DONE' || j.status === 'FAILED' ? j : undefined;
}, { timeout: 60000, every: 500 });

const db = await mysql.createConnection(DB);
const q = async (sql, params = []) => (await db.query(sql, params))[0];
const cuid = () => `e2e${randomBytes(10).toString('hex')}`;
const dayKey = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const S = {};
for (const who of ['admin', 'hana', 'omar', 'sara', 'yusuf', 'bilal']) S[who] = await login(who);
const ids = {};
for (const who of Object.keys(S)) ids[who] = (await q('SELECT id FROM users WHERE username = ?', [who]))[0].id;
const fullName = async (who) => (await q('SELECT firstName, lastName FROM users WHERE username = ?', [who])).map((u) => `${u.firstName} ${u.lastName}`)[0];
const P = (await q("SELECT id, name FROM projects WHERE code = 'MICO'"))[0];
const cols = await q('SELECT id, category FROM kanban_columns WHERE projectId = ? ORDER BY position', [P.id]);
const colOf = (cat) => cols.find((c) => c.category === cat).id;

// The stand-in AI as the chat provider (once).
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
  else if (!model.enabled || !model.capabilities.includes('chat')) {
    must(await api(S.admin, 'PUT', `/ai/models/${model.id}`, { capabilities: [...new Set([...model.capabilities, 'chat'])] }), 'chat capability');
    must(await api(S.admin, 'PATCH', `/ai/models/${model.id}/enabled`, { enabled: true }), 'enable the model');
  }
}
for (const k of ['status', 'warnings', 'workload', 'plan']) must(await api(S.admin, 'PUT', `/system-settings/aiProjects.${k}`, { value: true }), `switch ${k} on`);

// Sara: three open tasks that keep slipping (due dates moved later twice each, last 60 days), one quiet for 12 days.
const tag = randomBytes(2).toString('hex');
const slipping = [];
for (let i = 0; i < 3; i++) {
  const t = must(await api(S.omar, 'POST', '/tasks', { projectId: P.id, columnId: colOf('TODO'), title: `Contoso glazing order ${tag}-${i + 1}`, dueDate: dayKey(3 + i), assigneeIds: [ids.sara] }), 'a slipping task');
  slipping.push(t.id);
  for (const [from, to, ago] of [[-6, -2, 20], [-2, 3 + i, 5]]) {
    await q('INSERT INTO task_activity (id, taskId, projectId, userId, action, meta, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      cuid(), t.id, P.id, ids.omar, 'UPDATED', JSON.stringify({ changes: [{ field: 'dueDate', from: dayKey(from), to: dayKey(to) }] }), new Date(Date.now() - ago * 86_400_000),
    ]);
  }
}
const quiet = must(await api(S.omar, 'POST', '/tasks', { projectId: P.id, columnId: colOf('IN_PROGRESS'), title: `Fabrikam cabling ${tag}`, dueDate: dayKey(6), assigneeIds: [ids.sara] }), 'a quiet task');
await q('UPDATE tasks SET updatedAt = ? WHERE id = ?', [new Date(Date.now() - 12 * 86_400_000), quiet.id]);
await q("UPDATE task_activity SET createdAt = ? WHERE taskId = ? AND action <> 'UPDATED'", [new Date(Date.now() - 12 * 86_400_000), quiet.id]);
await q("UPDATE users SET locale = 'ar' WHERE id = ?", [ids.bilal]);
await q("UPDATE users SET locale = 'en' WHERE id IN (?, ?)", [ids.sara, ids.omar]);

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
const newPage = async (who, opts = {}) => {
  const viewport = opts.viewport ?? { width: 1366, height: 900 };
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, colorScheme: opts.dark ? 'dark' : 'light', ...(viewport.width < 640 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const pg = await ctx.newPage();
  await signIn(pg, who);
  return pg;
};
const openProject = async (pg) => {
  await pg.goto(`${BASE}/projects/${P.id}`);
  await pg.locator('[data-project-ai]').waitFor({ timeout: 30000 });
};

try {
  await block('who may use what (the server decides)', async () => {
    const sara = must(await api(S.sara, 'GET', `/projects/${P.id}/ai/abilities`), 'sara abilities');
    check('a team member (employee) gets the Team update only', sara.status && !sara.warnings && !sara.workload && !sara.plan, JSON.stringify(sara));
    check('an employee is refused early warnings (403)', (await api(S.sara, 'GET', `/projects/${P.id}/ai/warnings`)).status === 403);
    check('an employee is refused workload suggestions (403)', (await api(S.sara, 'GET', `/projects/${P.id}/ai/workload`)).status === 403);
    check('an employee who runs no project may not plan with AI (403)', (await api(S.yusuf, 'POST', '/ai-projects/plan', { text: 'Fit-out, 2 weeks' })).status === 403);
    check('…nor plan into a project they only work on (403)', (await api(S.sara, 'POST', '/ai-projects/plan/save', { projectId: P.id, items: [{ kind: 'task', title: 'X' }] })).status === 403);
    check('someone outside the project gets nothing (404)', (await api(S.yusuf, 'POST', `/projects/${P.id}/ai/status`)).status === 404);
    check('…not even its abilities (404)', (await api(S.yusuf, 'GET', `/projects/${P.id}/ai/abilities`)).status === 404);
    const omar = must(await api(S.omar, 'GET', `/projects/${P.id}/ai/abilities`), 'omar');
    check('the project manager gets everything', omar.status && omar.warnings && omar.workload && omar.plan, JSON.stringify(omar));
    check('the company Manager (not on the team) sees the warnings', (await api(S.hana, 'GET', `/projects/${P.id}/ai/warnings`)).status === 200);
    check('an administrator sees the workload', (await api(S.admin, 'GET', `/projects/${P.id}/ai/workload`)).status === 200);
  });

  await block('Team update: generate, the AI’s wording, copy, PDF', async () => {
    const pg = await newPage('sara');
    await openProject(pg);
    const card = pg.locator('[data-ai-team-update]');
    check('Sara (employee) sees the Team update card', await card.isVisible());
    check('…marked for the team, not for clients', (await card.innerText()).includes('For the team — not for clients'));
    check('…and no early warnings or workload cards', (await pg.locator('[data-ai-warnings], [data-ai-workload]').count()) === 0);
    await card.locator('[data-generate-update]').click();
    await card.locator('[data-update-headline]').waitFor();
    const done = await until(async () => (await card.locator('[data-ai-state="done"]').count()) > 0, { timeout: 60000 });
    check('the AI’s wording replaces the plain one', !!done && (await card.locator('[data-update-headline]').innerText()).startsWith('Fake AI'));
    await shot(pg, '01-team-update');
    await card.getByRole('button', { name: 'Copy' }).click();
    const copied = await pg.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    check('Copy puts the update on the clipboard', copied.includes('Fake AI: the project is moving') && copied.includes('Next steps'), copied.slice(0, 120));
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 30000 }), card.getByRole('button', { name: 'Download PDF' }).click()]);
    const file = path.join(OUT, '02-team-update.pdf');
    await dl.saveAs(file);
    const head = fs.readFileSync(file).subarray(0, 5).toString();
    check('Download PDF gives a PDF named for the project', head === '%PDF-' && /Team update/i.test(dl.suggestedFilename()), dl.suggestedFilename());
    await pg.context().close();
  });

  await block('Team update in the viewer’s language', async () => {
    const a = must(await api(S.bilal, 'POST', `/projects/${P.id}/ai/status`), 'bilal status');
    check('an Arabic-language person gets lang ar', a.lang === 'ar');
    const j = await waitJob(S.bilal, a.jobId);
    check('…and the AI writes in Arabic (Modern Standard Arabic asked)', j?.status === 'DONE' && /[\u0600-\u06FF]/.test(j.report.headline), JSON.stringify(j?.report?.headline));
    const pdf = await fetch(`${BASE}/api/v1/projects/${P.id}/ai/status.pdf`, { method: 'POST', headers: { authorization: `Bearer ${S.bilal.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ report: j.report, ai: true }) });
    check('the Arabic PDF is made', pdf.status === 200 && (await pdf.arrayBuffer()).byteLength > 1000);
  });

  await block('Early warnings → ask for an update, set a review meeting (each confirmed)', async () => {
    const pg = await newPage('omar');
    await openProject(pg);
    const card = pg.locator('[data-ai-warnings]');
    await card.locator('[data-warning]').first().waitFor({ timeout: 30000 });
    const person = card.locator('[data-warning="SLIPPING_PERSON"]');
    check('Sara’s slipping tasks are spotted', (await person.count()) === 1 && (await person.innerText()).includes(await fullName('sara')), await card.innerText().catch(() => ''));
    check('the quiet task is spotted', (await card.locator('[data-warning="STALE"]').count()) >= 1);
    await shot(pg, '03-early-warnings');
    await person.locator('[data-warning-action="nudge"]').click();
    const dlg = pg.getByRole('alertdialog', { name: 'Ask for an update?' });
    await dlg.waitFor();
    check('asking for an update is confirmed first', (await dlg.innerText()).includes(await fullName('sara')));
    await dlg.getByRole('button', { name: 'Send the request' }).click();
    await card.getByText('Asked for an update.').waitFor();
    const notes = await q("SELECT title FROM notifications WHERE userId = ? AND type = 'PROJECT_UPDATE_REQUEST' ORDER BY createdAt DESC LIMIT 1", [ids.sara]);
    check('Sara gets the request as a notice', notes.length === 1 && notes[0].title.includes(P.name), JSON.stringify(notes));
    check('…and it is in the audit log', (await q("SELECT id FROM audit_logs WHERE module = 'ai-projects' AND action = 'warning.nudge' AND userId = ?", [ids.omar])).length >= 1);

    await person.locator('[data-warning-action="meeting"]').click();
    const mdlg = pg.getByRole('alertdialog', { name: 'Set a review meeting?' });
    await mdlg.waitFor();
    await mdlg.getByLabel('Title').fill(`Review: Contoso glazing ${tag}`);
    await shot(pg, '04-review-meeting-confirm');
    await mdlg.getByRole('button', { name: 'Set the meeting' }).click();
    await card.getByText('Review meeting set.').waitFor();
    const m = await q('SELECT id FROM meetings WHERE title = ? AND projectId = ?', [`Review: Contoso glazing ${tag}`, P.id]);
    check('the review meeting is created on the project', m.length === 1);
    check('…with Sara invited', m.length === 1 && (await q('SELECT userId FROM meeting_attendees WHERE meetingId = ? AND userId = ?', [m[0].id, ids.sara])).length === 1);

    await person.locator('[data-warning-action="handover"]').click();
    const wl = pg.locator('[data-ai-workload]');
    await wl.locator('[data-suggestion], p').first().waitFor();
    const sugg = wl.locator('[data-suggestion]');
    await until(async () => (await sugg.count()) > 0, { timeout: 15000 });
    check('a handover shows who could take Sara’s slipping tasks', (await sugg.count()) >= 1, await wl.innerText());
    await shot(pg, '05-workload-suggestions');

    // Approve the first (confirmed), decline the next.
    const first = sugg.first();
    const key = (await first.getAttribute('data-suggestion')) ?? '';
    const taskId = (await q('SELECT id FROM tasks WHERE `key` = ?', [key]))[0]?.id;
    await first.locator('[data-approve]').click();
    const adlg = pg.getByRole('alertdialog');
    await adlg.waitFor();
    check('approving a move is confirmed first', (await adlg.innerText()).includes('Move'));
    await adlg.getByRole('button', { name: 'Move it' }).click();
    await wl.getByText(`${key} moved from`).waitFor();
    const now = (await q('SELECT userId FROM task_assignees WHERE taskId = ?', [taskId])).map((r) => r.userId);
    check('the task moved off Sara to a teammate', !now.includes(ids.sara) && now.length >= 1, JSON.stringify(now));
    check('…audited as “Moved after a workload suggestion”', (await q("SELECT newValue FROM audit_logs WHERE action = 'workload.moved' AND entityId = ?", [taskId])).some((r) => JSON.stringify(r.newValue).includes('Moved after a workload suggestion')));
    if ((await sugg.count()) > 0) {
      const second = sugg.first();
      const k2 = await second.getAttribute('data-suggestion');
      const t2 = (await q('SELECT id FROM tasks WHERE `key` = ?', [k2]))[0]?.id;
      await second.locator('[data-decline]').click();
      await wl.getByText(`Kept ${k2} with`).waitFor();
      check('declining keeps the task where it is', (await q('SELECT userId FROM task_assignees WHERE taskId = ? AND userId = ?', [t2, ids.sara])).length === 1);
      check('…and is audited', !!(await until(async () => (await q("SELECT id FROM audit_logs WHERE action = 'workload.declined' AND entityId = ?", [t2])).length > 0)));
    } else check('a second suggestion to decline', false, 'only one suggestion');
    await pg.context().close();
  });

  await block('Workload: someone away', async () => {
    const r = must(await api(S.omar, 'GET', `/projects/${P.id}/ai/workload?away=${ids.sara}&until=${dayKey(10)}`), 'away');
    check('Sara away: her remaining work due before she’s back is offered to others', r.suggestions.length >= 1 && r.suggestions.every((s) => s.from.id === ids.sara && s.to.id !== ids.sara), JSON.stringify(r.suggestions.map((s) => [s.key, s.to.name])));
    const stale = await api(S.omar, 'POST', `/projects/${P.id}/ai/workload/apply`, { taskId: r.suggestions[0].taskId, from: ids.yusuf, to: r.suggestions[0].to.id });
    check('a move that no longer fits is refused (409), nothing changes', stale.status === 409);
  });

  await block('Plan with AI: sentence → review → save into a new project', async () => {
    const pg = await newPage('omar');
    await pg.goto(`${BASE}/projects`);
    await pg.locator('[data-plan-new]').click();
    const dlg = pg.locator('[data-plan-dialog]');
    await dlg.waitFor();
    await dlg.locator('[data-plan-sentence]').fill(`Northwind office fit-out ${tag}, 6 weeks, start 4 Jan 2027`);
    await dlg.getByRole('button', { name: 'Draft the plan' }).click();
    await dlg.locator('[data-plan-table]').waitFor();
    check('the draft is dated on working days from the sentence', /2027-01-04 → .* · 30 working days/.test(await dlg.locator('[data-plan-frame]').innerText()), await dlg.locator('[data-plan-frame]').innerText());
    const used = await until(async () => (await dlg.locator('[data-plan-ai="used"]').count()) > 0, { timeout: 60000 });
    check('the AI’s draft replaces the plain one', !!used && (await dlg.getByLabel('Title').first().inputValue()) === 'Site survey');
    const titles = dlg.getByLabel('Title');
    await titles.first().fill('Site survey and measurements');
    await dlg.getByRole('checkbox').nth(1).uncheck();
    check('the name and a code are filled in', (await dlg.locator('[data-plan-name]').inputValue()).startsWith('Northwind office fit-out') && (await dlg.locator('[data-plan-code]').inputValue()).length > 0);
    await dlg.locator('[data-plan-code]').fill(`NW${tag}`.toUpperCase().slice(0, 8));
    const rows = await dlg.locator('[data-plan-table] tbody tr').count();
    await shot(pg, '06-plan-review');
    await dlg.locator('[data-plan-save]').click();
    await dlg.locator('[data-plan-saved]').waitFor({ timeout: 30000 });
    const proj = (await q('SELECT id FROM projects WHERE code = ?', [`NW${tag}`.toUpperCase().slice(0, 8)]))[0];
    check('a new project is created', !!proj);
    const made = proj ? await q('SELECT title, isMilestone, startDate, dueDate FROM tasks WHERE projectId = ? AND deletedAt IS NULL', [proj.id]) : [];
    check('…with every kept row (one was left out)', made.length === rows - 1, `${made.length} of ${rows}`);
    check('…the edited title saved', made.some((t) => t.title === 'Site survey and measurements'));
    check('…milestones among them', made.some((t) => t.isMilestone));
    check('…audited as “Planned with AI”', proj && (await q("SELECT newValue FROM audit_logs WHERE action = 'plan.saved' AND entityId = ?", [proj.id])).some((r) => JSON.stringify(r.newValue).includes('Planned with AI')));
    await shot(pg, '07-plan-saved');
    await dlg.getByRole('button', { name: 'Open the project' }).click();
    await pg.waitForURL((u) => u.pathname === `/projects/${proj.id}`);
    check('Open the project goes to it', true);
    await pg.context().close();
  });

  await block('AI off: the plain versions', async () => {
    must(await api(S.admin, 'PUT', `/ai/providers/${providerId}`, { enabled: false }), 'stand-in AI off');
    const s = must(await api(S.sara, 'POST', `/projects/${P.id}/ai/status`), 'status with AI off');
    check('the Team update still comes, plain, with no job', s.ai === 'off' && !s.jobId && s.report.headline.includes(P.name), JSON.stringify({ ai: s.ai, h: s.report.headline }));
    const p = must(await api(S.omar, 'POST', '/ai-projects/plan', { text: 'Racking install, 10 working days' }), 'plan with AI off');
    check('a plan from a sentence still comes, plain', p.ai === 'off' && p.draft.workingDays === 10 && p.draft.items.length > 0);
    const ar = must(await api(S.bilal, 'POST', `/projects/${P.id}/ai/status`), 'Arabic status with AI off');
    check('an Arabic-language person gets the plain update in Arabic (Western digits)', ar.ai === 'off' && ar.lang === 'ar' && /[\u0600-\u06FF]/.test(ar.report.headline) && /\d+%/.test(ar.report.headline) && !/[\u0660-\u0669]/.test(ar.text), ar.report.headline);
    const arPlan = must(await api(S.omar, 'POST', '/ai-projects/plan', { text: 'Racking install, 10 working days' }), 'plan');
    check('…and an English one stays English', arPlan.lang === 'en' && /[A-Za-z]/.test(arPlan.draft.items[0].title));
    const pg = await newPage('sara');
    await openProject(pg);
    const card = pg.locator('[data-ai-team-update]');
    await card.locator('[data-generate-update]').click();
    await card.locator('[data-update-headline]').waitFor();
    check('the page says AI is not set up and shows the plain update', (await card.innerText()).includes('AI is not set up'));
    await shot(pg, '08-ai-off');
    await pg.context().close();
    must(await api(S.admin, 'PUT', `/ai/providers/${providerId}`, { enabled: true }), 'stand-in AI on again');
  });

  await block('a feature switched off in AI Management → AI features → Projects', async () => {
    const pg = await newPage('admin');
    await pg.goto(`${BASE}/admin/ai#ai-features`);
    const section = pg.locator('[data-ai-projects-switches]');
    await section.waitFor({ timeout: 30000 });
    await shot(pg, '09-ai-settings');
    await section.getByRole('switch', { name: 'Early warnings' }).click();
    await until(async () => (await section.getByRole('switch', { name: 'Early warnings' }).getAttribute('aria-checked')) === 'false');
    check('turned off, early warnings are refused (403)', (await api(S.omar, 'GET', `/projects/${P.id}/ai/warnings`)).status === 403);
    check('…and gone from the abilities', must(await api(S.omar, 'GET', `/projects/${P.id}/ai/abilities`), 'abilities').warnings === false);
    await section.getByRole('switch', { name: 'Early warnings' }).click();
    await until(async () => (await section.getByRole('switch', { name: 'Early warnings' }).getAttribute('aria-checked')) === 'true');
    check('turned back on, they’re back', (await api(S.omar, 'GET', `/projects/${P.id}/ai/warnings`)).status === 200);
    await pg.context().close();
  });

  await block('on a phone, in dark mode', async () => {
    const pg = await newPage('omar', { viewport: { width: 390, height: 844 }, dark: true });
    await openProject(pg);
    const card = pg.locator('[data-ai-team-update]');
    const box = await card.boundingBox();
    check('the Team update fits the phone’s width', !!box && box.width <= 390);
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('no sideways scrolling on the page', overflow <= 1, String(overflow));
    await card.locator('[data-generate-update]').click();
    await card.locator('[data-update-headline]').waitFor();
    await pg.locator('[data-ai-warnings]').scrollIntoViewIfNeeded();
    await shot(pg, '10-phone-dark');
    await pg.context().close();
  });
} finally {
  await browser.close();
  await db.end();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
