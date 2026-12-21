/* global process, console, fetch, document, window, localStorage, setTimeout */
// Filling in a monthly report, every way in (owner, 21 Dec 2026: "Not able to fill the report there is no option",
// "Show the reports related to project on Projects profile also", "update the MICO AI also"), in a real Chrome against
// a local server started with its NORMAL 15-minute opening sweep — so a report that is there at once was opened by the
// saving itself. Every kind of person, wrong and double requests, every status, pausing, opening days still to come,
// the project's Reports tab, and MICO AI's answers through a stand-in AI started here (never a real provider).
//
//   node "Web Portal/backend/e2e/monthly-fill-e2e.mjs" --base http://localhost:4720 --db mysql://… --ai-port 4728
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4720').replace(/\/+$/, '');
const AI_PORT = Number(arg('ai-port', '4728'));
const OUT = path.resolve(process.env.FILL_E2E_OUT || 'C:/mico-dev/tmp/fill/screens');
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs').href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const db = await require('mysql2/promise').createConnection(arg('db'));
const q = async (sql, params = []) => (await db.query(sql, params))[0];

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${pass + fail}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 700)}` : ''}`);
};
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${String(e?.stack ?? e).slice(0, 700)}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await Promise.resolve(fn()).catch(() => undefined);
    if (v) return v;
    await sleep(250);
  }
  return v;
};

// ── the stand-in AI: asks for the planned lookup, then answers with that lookup's own rows ──
const PLAN = {};
const SEEN = {};
const PROMPTS = [];
const ai = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (body) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET') return send({ object: 'list', data: [{ id: 'fake-chat', object: 'model', owned_by: 'e2e' }] });
    const messages = JSON.parse(raw || '{}').messages ?? [];
    const user = messages.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n');
    PROMPTS.push(messages.map((m) => String(m.content)).join('\n'));
    const tag = /\[(F\d+)\]/.exec(/The user’s question:\n([^\n]*)/.exec(user)?.[1] ?? '')?.[1];
    let content = '{"summary":"Report questions."}';
    if (tag && PLAN[tag]) {
      const m = [...user.matchAll(/<data id="[^"]+" tool="([a-z_]+)">\n([\s\S]*?)\n<\/data>/g)].pop();
      if (!m) content = JSON.stringify({ action: 'tool', name: PLAN[tag].tool, args: PLAN[tag].args });
      else {
        const b = JSON.parse(m[2]);
        SEEN[tag] = b;
        const rows = (b.rows ?? []).map((r) => Object.values(r).filter((x) => typeof x === 'string').join(' · '));
        content = JSON.stringify({ action: 'answer', text: `[${tag}] ${b.error ?? (rows.join('\n') || JSON.stringify(b.details ?? 'none'))}`.slice(0, 1500), sources: (b.rows ?? []).map((r) => r.ref).filter(Boolean).slice(0, 4) });
      }
    }
    send({ id: 'e2e', object: 'chat.completion', model: 'fake-chat', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });
});
await new Promise((r) => ai.listen(AI_PORT, '127.0.0.1', r));

// ── the API ──
const api = async (s, method, p, body, headers = {}) => {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { authorization: `Bearer ${s.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: r.status, body: json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
  return r.body?.data;
};
const S = {};
const ids = {};
for (const who of ['admin', 'hana', 'omar', 'sara', 'nadia', 'yusuf']) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: who, password: PASSWORD, acceptChallenge: true }) });
  S[who] = (await r.json()).data;
  ids[who] = (await q('SELECT id FROM users WHERE username = ?', [who]))[0].id;
  await api(S[who], 'POST', '/users/me/profile-setup/shown', {});
}
const today = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10); // the seed's company time (Asia/Muscat)
const M = today.slice(0, 7);
const nextM = (m) => (m.endsWith('-12') ? `${Number(m.slice(0, 4)) + 1}-01` : `${m.slice(0, 5)}${String(Number(m.slice(5)) + 1).padStart(2, '0')}`);
const prevM = (m) => (m.endsWith('-01') ? `${Number(m.slice(0, 4)) - 1}-12` : `${m.slice(0, 5)}${String(Number(m.slice(5)) - 1).padStart(2, '0')}`);
const lastDay = new Date(Date.UTC(Number(M.slice(0, 4)), Number(M.slice(5)), 0)).getUTCDate();
const project = (await q("SELECT id, name FROM projects WHERE code = 'MICO'"))[0];

must(await api(S.admin, 'POST', '/monthly-reports/templates/ready/import', { keys: ['management'], lang: 'en' }), 'import a template');
const template = must(await api(S.admin, 'GET', '/monthly-reports/templates'), 'templates').find((x) => x.lang === 'en');
const body = (over) => ({ templateId: template.id, targets: [{ kind: 'PROJECT', id: project.id }], submitterIds: [ids.nadia], reviewerIds: [ids.omar], reviewManagers: false, openDay: 1, dueDay: 5, startMonth: M, active: true, ...over });
const one = async (id) => must(await api(S.admin, 'GET', '/monthly-reports/assignments'), 'assignments').find((a) => a.id === id);
const list = async (s, query = '', headers) => must(await api(s, 'GET', `/monthly-reports${query}`, undefined, headers), 'list');

// ── the browser ──
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const open = async (who, { width = 1440, height = 900, lang = 'en', scheme = 'light' } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, reducedMotion: 'reduce', hasTouch: width < 1024, serviceWorkers: 'block', bypassCSP: true });
  await ctx.addInitScript(({ s, l, sc }) => {
    if (localStorage.getItem('mico360.accessToken')) return;
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify({ ...s.user, ...(l === 'ar' ? { language: 'ar' } : {}) }));
    localStorage.setItem('mico360.theme', sc);
    localStorage.setItem('mico360.lang', l);
  }, { s: S[who], l: lang, sc: scheme });
  const page = await ctx.newPage();
  page.bad = [];
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) page.bad.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  page.on('pageerror', (e) => page.bad.push(String(e).slice(0, 200)));
  return { ctx, page };
};
const look = async (page, name) => {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.addScriptTag({ content: AXE });
  const bad = await page.evaluate(async () => (await window.axe.run(document.querySelector('main'))).violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 160)}`));
  check(`${name}: nothing wider than the screen, no accessibility problems`, wide <= 0 && bad.length === 0, JSON.stringify({ wide, bad }));
};
const tabNames = (page) => page.getByRole('tablist', { name: 'Project dashboard' }).getByRole('tab').allTextContents();

let mine; // the owner's own case: the administrator writes AND reviews
const extra = {};
await block('The owner’s own case: one person writes and reviews, saved in the browser', async () => {
  mine = must(await api(S.admin, 'POST', '/monthly-reports/assignments', body({ submitterIds: [ids.admin], reviewerIds: [ids.admin], active: false })), 'paused assignment');
  check('a paused assignment opens nothing', (await list(S.admin)).length === 0);
  const { ctx, page } = await open('admin');
  await page.goto(`${BASE}/admin/monthly-reports?tab=assignments`);
  await page.getByRole('button', { name: /^Edit/ }).first().waitFor({ timeout: 20000 });
  check('paused: no Fill in button, no promise of an opening day', (await page.locator('[data-assignment-reports]').count()) === 0);
  await page.getByRole('button', { name: /^Edit/ }).first().click();
  const dialog = page.getByRole('dialog');
  check('the form says someone else must approve', !!(await until(async () => (await dialog.getByText('The same person writes and reviews this report.').count()) > 0)));
  await dialog.getByRole('switch', { name: 'Active' }).click();
  await page.screenshot({ path: path.join(OUT, 'dialog-same-person.png') });
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const fill = page.locator('[data-assignment-reports]').getByRole('link', { name: /^Fill in/ });
  check('saving opens the report at once: a Fill in button, without a reload', !!(await until(async () => (await fill.count()) === 1, 10000)));
  check('the card says to add another reviewer', (await page.getByText('Add another reviewer').count()) === 1);
  await look(page, 'setup-fill-in-1440');
  await fill.click();
  await page.locator('[data-monthly-report-page]').waitFor({ timeout: 20000 });
  check('…and it opens the report', /\/monthly-reports\/[^/]+$/.test(page.url()), page.url());
  const id = page.url().split('/').pop();
  mine.reportId = id;
  const editor = page.locator('[contenteditable="true"]').first();
  await editor.waitFor({ timeout: 20000 });
  await editor.click();
  await page.keyboard.type('Contoso Tower: level 3 finished.');
  check('what is written saves by itself', !!(await until(async () => (await page.locator('[data-save-state="saved"]').count()) > 0, 20000)));
  check('the setup shows it as a Draft now', (await one(mine.id)).targets[0].report.status === 'DRAFT', JSON.stringify((await one(mine.id)).targets));
  await q("UPDATE monthly_reports SET status = 'SUBMITTED', submittedById = ?, submittedAt = NOW(3) WHERE id = ?", [ids.admin, id]);
  const version = must(await api(S.admin, 'GET', `/monthly-reports/${id}`), 'report').report.version;
  const own = await api(S.admin, 'POST', `/monthly-reports/${id}/approve`, { version });
  check('approving one’s own report is refused in plain words', own.status === 403 && /submitted this report/.test(JSON.stringify(own.body)), JSON.stringify(own));
  await page.goto(`${BASE}/admin/monthly-reports?tab=assignments`);
  const card = page.locator('[data-assignment-reports]').first();
  await card.waitFor();
  check('once submitted the card says Submitted and offers Open, not Fill in', /Submitted/i.test(await card.innerText()) && (await card.getByRole('link', { name: /^Open/ }).count()) === 1 && (await card.getByRole('link', { name: /^Fill in/ }).count()) === 0, await card.innerText());
  await q("UPDATE monthly_reports SET status = 'RETURNED' WHERE id = ?", [id]);
  await page.reload();
  check('returned for changes: Fill in is back', !!(await until(async () => (await page.locator('[data-assignment-reports]').getByRole('link', { name: /^Fill in/ }).count()) === 1)));
  await q("UPDATE monthly_reports SET status = 'APPROVED', approvedAt = NOW(3) WHERE id = ?", [id]);
  await page.reload();
  check('approved: Open only', !!(await until(async () => /Approved[\s\S]*Open/i.test(await page.locator('[data-assignment-reports]').first().innerText()))));
  await q("UPDATE monthly_reports SET status = 'DRAFT', submittedById = NULL, submittedAt = NULL, approvedAt = NULL WHERE id = ?", [id]);
  check('nothing failed on the way', page.bad.length === 0, page.bad.join(' | '));
  await ctx.close();
});

await block('Saving again, twice at once, pausing, and opening days', async () => {
  const input = body({ submitterIds: [ids.admin], reviewerIds: [ids.admin] });
  const both = await Promise.all([1, 2, 3].map(() => api(S.admin, 'PUT', `/monthly-reports/assignments/${mine.id}`, input)));
  const now = await list(S.admin);
  check('three savings at the same moment: accepted or politely refused, still one report', both.every((r) => [200, 409].includes(r.status)) && both.some((r) => r.status === 200) && now.length === 1, JSON.stringify(both.map((r) => r.status)));
  check('…and what was written is still there', now[0].id === mine.reportId && now[0].status === 'DRAFT');
  must(await api(S.admin, 'PUT', `/monthly-reports/assignments/${mine.id}`, { ...input, active: false }), 'pause');
  const paused = await one(mine.id);
  check('pausing keeps the open report, with no next opening day', paused.targets[0].report?.id === mine.reportId && paused.opensOn === undefined, JSON.stringify(paused));
  must(await api(S.admin, 'PUT', `/monthly-reports/assignments/${mine.id}`, input), 'resume');
  check('switched on again: still the one report; the next opens next month', (await list(S.admin)).length === 1 && (await one(mine.id)).opensOn === `${nextM(M)}-01`, (await one(mine.id)).opensOn);
  const p2 = must(await api(S.admin, 'POST', '/projects', { name: 'Northwind Fit-out', code: 'NWFIT', color: '#7A3E9D', status: 'ACTIVE' }), 'second project');
  extra.later = p2.id;
  const targets = [{ kind: 'PROJECT', id: p2.id }];
  const later = must(await api(S.admin, 'POST', '/monthly-reports/assignments', body({ targets, startMonth: nextM(M) })), 'from next month');
  const none = async () => !(await list(S.admin)).some((r) => r.name === 'Northwind Fit-out');
  check('a first month still to come opens nothing yet, and says when it will', (await none()) && (await one(later.id)).opensOn === `${nextM(M)}-01`, JSON.stringify(await one(later.id)));
  if (Number(today.slice(8)) < lastDay) {
    must(await api(S.admin, 'PUT', `/monthly-reports/assignments/${later.id}`, body({ targets, openDay: 31 })), 'opens on the 31st');
    const view = await one(later.id);
    check('an opening day later this month: nothing yet, and it names that day', (await none()) && view.opensOn === `${M}-${lastDay}`, JSON.stringify(view));
  }
  const dept = must(await api(S.admin, 'POST', '/departments', { name: 'Contoso Engineering', companyId: null }), 'department');
  must(await api(S.admin, 'POST', '/monthly-reports/assignments', body({ targets: [{ kind: 'DEPARTMENT', id: dept.id }], submitterIds: [ids.nadia, ids.sara] })), 'department assignment');
  check('a department’s report opens at once too, for both its writers', (await list(S.nadia, '?scope=mine')).length === 1 && (await list(S.sara, '?scope=mine')).length === 1);
  const bad = await api(S.admin, 'POST', '/monthly-reports/assignments', body({ submitterIds: [] }));
  check('no writer: refused, nothing opened', bad.status === 400 && (await list(S.admin)).length === 2, JSON.stringify(bad));
  check('only administrators may save or list them', (await api(S.omar, 'POST', '/monthly-reports/assignments', body({}))).status === 403 && (await api(S.hana, 'GET', '/monthly-reports/assignments')).status === 403);
});

await block('Who sees a project’s reports', async () => {
  const where = `?projectId=${project.id}`;
  check('the administrator: the project’s one only, never the department’s', (await list(S.admin, where)).map((r) => r.id).join() === mine.reportId);
  for (const who of ['omar', 'sara', 'nadia', 'yusuf', 'hana']) check(`${who}, no part in it: none`, (await list(S[who], where)).length === 0);
  check('its address answers “not found” to them', (await api(S.omar, 'GET', `/monthly-reports/${mine.reportId}`)).status === 404);
  check('an unknown project: an empty list, no error', (await list(S.admin, '?projectId=nope')).length === 0);
  check('an empty or far too long project: refused', (await api(S.admin, 'GET', '/monthly-reports?projectId=')).status === 400 && (await api(S.admin, 'GET', `/monthly-reports?projectId=${'x'.repeat(300)}`)).status === 400);
  const other = must(await api(S.admin, 'POST', '/companies', { name: 'Fabrikam', code: 'FABR' }), 'another company');
  check('another company picked at the top: the project’s own page still lists its reports', (await list(S.admin, where, { 'x-company-id': other.id })).length === 1);
  check('…while the general list follows the pick', !(await list(S.admin, '', { 'x-company-id': other.id })).some((r) => r.id === mine.reportId));
  must(await api(S.admin, 'PUT', `/monthly-reports/assignments/${mine.id}`, body({ reviewManagers: true })), 'hand it over');
  check('handed to another writer: she sees it at once, the same report', (await list(S.nadia, where)).map((r) => r.id).join() === mine.reportId);
  check('its reviewer and the company’s Manager see it too', (await list(S.omar, where)).length === 1 && (await list(S.hana, where)).length === 1);
});

await block('The project’s Reports tab, person by person', async () => {
  const at = `${BASE}/projects/${project.id}`;
  must(await api(S.admin, 'POST', `/projects/${project.id}/members`, { userIds: [ids.nadia, ids.sara] }), 'project members');
  {
    const { ctx, page } = await open('nadia');
    await page.goto(at);
    await page.getByRole('tab', { name: /^Reports/ }).waitFor({ timeout: 20000 });
    const names = await tabNames(page);
    check('the writer: a Reports tab after KPIs, with 1 waiting', names.map((x) => x.replace(/\d+$/, '')).join(' ').includes('KPIs Reports Team') && names.includes('Reports1'), JSON.stringify(names));
    await page.getByRole('tab', { name: /^Reports/ }).click();
    check('…kept in the address', !!(await until(() => /tab=reports/.test(page.url()))));
    const link = page.locator('[data-project-reports] a').filter({ hasText: 'Fill in' });
    await link.waitFor();
    check('no setup link for a writer', (await page.locator('[data-project-reports] a[href^="/admin"]').count()) === 0);
    await link.click();
    // The administrator still holds it (their page was open a moment ago): said so, with Take over.
    const take = page.getByRole('button', { name: 'Take over' });
    check('someone else had it open a moment ago: it says so and offers Take over', !!(await until(async () => (await take.count()) === 1)));
    await take.click();
    check('Fill in opens her report, ready to write', !!(await until(async () => (await page.locator('[data-monthly-report-page] [contenteditable="true"]').count()) > 0)));
    await page.goBack();
    check('Back returns to the project’s Reports tab', !!(await until(async () => (await page.locator('[data-project-reports]').count()) === 1)));
    await page.goto(`${BASE}/monthly-reports`);
    check('the menu and My reports offer it too', !!(await until(async () => (await page.locator(`[data-report="${mine.reportId}"]`).filter({ hasText: 'Fill in' }).count()) === 1)) && (await page.locator('#main-menu a[href="/monthly-reports"]').count()) === 1);
    check('nothing failed for the writer', page.bad.length === 0, page.bad.join(' | '));
    await ctx.close();
  }
  {
    await q("UPDATE monthly_reports SET status = 'SUBMITTED', submittedById = ?, submittedAt = NOW(3) WHERE id = ?", [ids.nadia, mine.reportId]);
    const { ctx, page } = await open('omar');
    await page.goto(`${at}?tab=reports`);
    const link = page.locator('[data-project-reports] a').filter({ hasText: 'Review report' });
    check('the reviewer: Review report once it is submitted', !!(await until(async () => (await link.count()) === 1)));
    await ctx.close();
    await q("UPDATE monthly_reports SET status = 'DRAFT', submittedById = NULL, submittedAt = NULL WHERE id = ?", [mine.reportId]);
  }
  {
    const { ctx, page } = await open('sara');
    await page.goto(at);
    await page.getByRole('tab', { name: /^Tasks/ }).waitFor({ timeout: 20000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    check('a project member with no part in it: no Reports tab', !(await tabNames(page)).some((x) => x.startsWith('Reports')), JSON.stringify(await tabNames(page)));
    await page.goto(`${at}?tab=reports`);
    check('…its address shows a quiet empty list, nothing of the report', !!(await until(async () => (await page.getByText('No monthly reports yet.').count()) === 1)) && (await page.locator('[data-report]').count()) === 0);
    check('nothing refused for the member', page.bad.length === 0, page.bad.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, page } = await open('admin');
    await page.goto(`${BASE}/projects/${extra.later}?tab=reports`);
    check('the administrator, none open yet: when it opens, and the setup', !!(await until(async () => (await page.getByText('The next report opens on').count()) === 1)) && (await page.getByRole('link', { name: 'Report setup' }).count()) === 1);
    const p3 = must(await api(S.admin, 'POST', '/projects', { name: 'Acme Depot', code: 'ACDEP', color: '#7A3E9D', status: 'ACTIVE' }), 'a third project');
    await page.goto(`${BASE}/projects/${p3.id}?tab=reports`);
    const set = page.getByRole('link', { name: 'Set up a monthly report' });
    check('…with none set up: the way to set one up', !!(await until(async () => (await set.count()) === 1)));
    await look(page, 'project-reports-none');
    await set.click();
    check('…which opens the assignments', !!(await until(() => /\/admin\/monthly-reports\?tab=assignments/.test(page.url()))));
    await ctx.close();
  }
  // Earlier months: copies of this month's report, approved.
  const cols = (await q("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monthly_reports' AND EXTRA NOT LIKE '%GENERATED%'")).map((x) => x.c);
  const other = cols.filter((c) => !['id', 'month', 'status'].includes(c)).map((c) => `\`${c}\``).join(', ');
  for (const [i, m] of [prevM(M), prevM(prevM(M))].entries()) await q(`INSERT INTO monthly_reports (id, month, status, ${other}) SELECT ?, ?, 'APPROVED', ${other} FROM monthly_reports WHERE id = ?`, [`e2efillold${i}`, m, mine.reportId]);
  const looks = [
    ['project-reports-1440', 'nadia', {}],
    ['project-reports-768', 'nadia', { width: 768, height: 1024 }],
    ['project-reports-390', 'nadia', { width: 390, height: 844 }],
    ['project-reports-1440-dark', 'nadia', { scheme: 'dark' }],
    ['project-reports-390-ar', 'nadia', { width: 390, height: 844, lang: 'ar' }],
    ['setup-768', 'admin', { width: 768, height: 1024 }],
    ['setup-390', 'admin', { width: 390, height: 844 }],
    ['setup-390-ar-dark', 'admin', { width: 390, height: 844, lang: 'ar', scheme: 'dark' }],
  ];
  for (const [name, who, o] of looks) {
    await q('UPDATE users SET locale = ? WHERE id = ?', [o.lang ?? 'en', ids[who]]); // the account's language wins over the browser's
    const { ctx, page } = await open(who, o);
    await page.goto(who === 'admin' ? `${BASE}/admin/monthly-reports?tab=assignments` : `${at}?tab=reports`);
    await page.locator(who === 'admin' ? '[data-assignment-reports]' : '[data-project-reports] [data-report]').first().waitFor({ timeout: 20000 });
    if (name === 'project-reports-1440') check('this month first, then the earlier months, newest first', (await page.locator('[data-project-reports] [data-report]').evaluateAll((e) => e.map((x) => x.getAttribute('data-report')))).join() === [mine.reportId, 'e2efillold0', 'e2efillold1'].join());
    if (name === 'project-reports-390-ar') check('Arabic: right to left, “تعبئة”', (await page.evaluate(() => document.documentElement.dir)) === 'rtl' && (await page.locator('[data-project-reports]').innerText()).includes('تعبئة'));
    if (o.lang === 'ar') check(`${name}: right to left`, (await page.evaluate(() => document.documentElement.dir)) === 'rtl');
    if (who === 'nadia') {
      const seen = await until(() => page.getByRole('tab', { selected: true }).first().evaluate((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= window.innerWidth; }), 5000);
      check(`${name}: the chosen tab is in sight`, !!seen);
    }
    await look(page, name);
    await ctx.close();
  }
  await q("UPDATE users SET locale = 'en' WHERE id IN (?, ?)", [ids.nadia, ids.admin]);
});

await block('MICO AI: reports, departments and the new rules, only what each person may see', async () => {
  const cfg = must(await api(S.admin, 'POST', '/ai/providers', { name: 'E2E stand-in AI', kind: 'custom', apiBaseUrl: `http://127.0.0.1:${AI_PORT}/v1`, apiKey: 'e2e-not-a-real-key' }), 'the stand-in AI');
  const pid = cfg.providers.find((p) => p.name === 'E2E stand-in AI').id;
  must(await api(S.admin, 'PUT', `/ai/providers/${pid}`, { enabled: true }), 'on');
  if (!must(await api(S.admin, 'GET', '/ai/config'), 'config').models.some((m) => m.providerId === pid && m.modelKey === 'fake-chat')) must(await api(S.admin, 'POST', '/ai/models', { providerId: pid, modelKey: 'fake-chat', capabilities: ['chat'], enabled: true }), 'model');
  await until(async () => must(await api(S.nadia, 'GET', '/mico-ai/status'), 'status').ready, 90000);
  let n = 0;
  const ask = async (page, plan, words) => {
    const tag = `F${++n}`;
    PLAN[tag] = plan;
    await page.goto(`${BASE}/mico-ai`);
    const box = page.getByRole('textbox', { name: /^(Ask MICO AI|اسأل MICO AI)$/ });
    await box.waitFor({ timeout: 20000 });
    for (let i = 0; i < 12 && !(await box.isEnabled()); i++) {
      await sleep(4000);
      await page.reload();
      await box.waitFor({ timeout: 20000 });
    }
    const sent = page.locator('[data-mico-message="user"]').filter({ hasText: `[${tag}]` });
    for (let i = 0; i < 5 && !(await sent.count()); i++) {
      await box.fill(`${words} [${tag}]`);
      await box.press('Enter');
      await until(async () => (await sent.count()) > 0, 5000);
    }
    const answer = page.locator('[data-mico-message="assistant"]').filter({ hasText: `[${tag}] ` }).last();
    await answer.waitFor({ timeout: 45000 });
    await sleep(300);
    return { text: await answer.innerText(), links: await answer.locator('a').evaluateAll((a) => a.map((x) => x.getAttribute('href'))), seen: SEEN[tag] };
  };
  const w = await open('nadia');
  const mineQ = await ask(w.page, { tool: 'monthly_reports', args: { show: 'to_fill' } }, 'Which monthly reports do I still have to fill in?');
  check('the writer: her two reports to fill in, linked', mineQ.seen.rows.length === 2 && mineQ.links.includes(`/monthly-reports/${mine.reportId}`), JSON.stringify(mineQ));
  await w.page.screenshot({ path: path.join(OUT, 'mico-ai-reports.png') });
  const how = await ask(w.page, { tool: 'explain_rule', args: { topic: 'monthly reports' } }, 'How do I fill in a monthly report?');
  check('…how to fill one in: the rule, with where to find it', /To fill in/.test(JSON.stringify(how.seen)), JSON.stringify(how.seen).slice(0, 600));
  const setup = await ask(w.page, { tool: 'explain_rule', args: { topic: 'monthly reports setup' } }, 'How are report templates assigned?');
  check('…the setup is an administrator’s: not explained to her', !/ready-made one|makes a new version/.test(JSON.stringify(setup.seen)), JSON.stringify(setup.seen).slice(0, 600));
  await w.ctx.close();
  const o = await open('yusuf');
  const none = await ask(o.page, { tool: 'monthly_reports', args: {} }, 'Show all monthly reports.');
  check('someone with no part in any: none, and the AI is told not to say none exist', !(none.seen.rows ?? []).length && /Never say that no others exist/.test(JSON.stringify(none.seen)) && !JSON.stringify(none.seen).includes('Contoso Engineering'), JSON.stringify(none.seen));
  const deps = await ask(o.page, { tool: 'departments', args: {} }, 'Which departments do we have?');
  check('departments: found, linked to the page', JSON.stringify(deps.seen).includes('Contoso Engineering') && deps.links.some((l) => l?.startsWith('/departments/')), JSON.stringify(deps));
  await o.ctx.close();
  await q("UPDATE users SET locale = 'ar' WHERE id = ?", [ids.admin]);
  await sleep(16000); // a person's language is remembered for 15 seconds
  const a = await open('admin', { lang: 'ar' });
  const adm = await ask(a.page, { tool: 'explain_rule', args: { topic: 'monthly reports setup' } }, 'كيف أعد التقارير الشهرية؟');
  check('the administrator, asking in Arabic: the setup, in Arabic', /القالب/.test(JSON.stringify(adm.seen)), JSON.stringify(adm.seen).slice(0, 600));
  const arList = await ask(a.page, { tool: 'monthly_reports', args: { project: 'MICO' } }, 'ما تقارير مشروع MICO؟');
  check('…and a project’s reports: its three months', arList.seen.rows?.length === 3, JSON.stringify(arList.seen).slice(0, 600));
  await a.page.screenshot({ path: path.join(OUT, 'mico-ai-ar.png') });
  check('the list of lookups the model sees names both new ones', PROMPTS.some((p) => p.includes('monthly_reports') && p.includes('departments')));
  await a.ctx.close();
});

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
await db.end();
ai.close();
process.exit(fail ? 1 : 0);
