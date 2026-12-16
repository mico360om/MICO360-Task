/* global process, console, fetch, setTimeout, document, localStorage, getComputedStyle */
// Automatic rules — the rule's reach and the message editor (owner, 17 Dec 2026), end to end in a real Chrome
// against a local server:
// - the reach numbers (POST/GET /automation-rules/reach) against data made here: a new company "Northwind reach …"
//   with two live projects and one archived project, open and done tasks, assignees, a watcher, and outside
//   contacts (one email twice in different cases, one without an email);
// - the editor's reach line by Save, the "Whole company" badge, and "Turn on for the whole company?" before saving a
//   company-wide rule that is on (Go back keeps the form; a project rule saves at once); the same question when a
//   company-wide rule is switched on from its card; each card's reach;
// - Insert field: at the cursor (mouse and keyboard); the preview with a real task of the rule's projects, and
//   "Without a due date"; the "How it's sent" lines for each kind of message; the SMS count as sent;
// - Arabic (right to left) and a phone-sized screen.
//
//   node "Web Portal/backend/e2e/rules-reach-e2e.mjs" --base http://localhost:4480 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts,
//   started with ADMIN_TWO_STEP=off. Nothing outside is called (no SMS or email service; texts stay off).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: REACH_E2E_OUT (default C:/mico-dev/tmp/rules3/e2e). Exit code 0 = all passed. It deletes its rules and
//   archives its company at the end.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4480').replace(/\/+$/, '');
const OUT = path.resolve(process.env.REACH_E2E_OUT || 'C:/mico-dev/tmp/rules3/e2e');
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
async function until(fn, { timeout = 15000, every = 250 } = {}) {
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
  return r.body?.data;
};

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
// A company of its own, so every number is known: projects A and B are live, C is archived.
//   A: task 1 (open, due tomorrow) — assignees Omar + Sara, watcher Mariam, contacts ext1@ and one without an email.
//   B: task 2 (open, no due date) — assignee Bilal, contacts EXT1@ (same as A's, other case) and ext2@.
//      task 3 (done) — assignee Zara: not counted (not open).
//   C: task 4 (open) — assignee Nadia: not counted (archived project).
// A notice to the assignees and watchers + Hana by name + email the outside contacts:
//   whole company → 2 projects, 5 people (Omar, Sara, Mariam, Bilal, Hana), 2 outside contacts;
//   only A        → 1 project, 4 people (Omar, Sara, Mariam, Hana), 1 outside contact.
const admin = await login('admin');
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const seedOptions = must(await api(admin, 'GET', '/automation-rules/options'), 'rule options');
const person = (first) => seedOptions.people.find((p) => p.name.startsWith(first));
const [omar, sara, mariam, bilal, zara, nadia, hana] = ['Omar', 'Sara', 'Mariam', 'Bilal', 'Zara', 'Nadia', 'Hana'].map(person);
if (![omar, sara, mariam, bilal, zara, nadia, hana].every(Boolean)) throw new Error('The seeded people are missing — seed the database with prisma/seed.ts.');
const companyName = `Northwind reach ${stamp}`;
const company = must(await api(admin, 'POST', '/companies', { name: companyName, code: `N${stamp}` }), 'company');
must(await api(admin, 'POST', `/companies/${company.id}/people`, { userIds: [omar.id, sara.id, mariam.id, bilal.id, zara.id, nadia.id, hana.id] }), 'company people');
const project = async (name, code, memberIds) => must(await api(admin, 'POST', '/projects', { name: `${name} ${stamp}`, code: `${code}${stamp}`, companyIds: [company.id], memberIds }), `project ${name}`);
const pA = await project('Contoso Tower', 'A', [omar.id, sara.id, mariam.id]);
const pB = await project('Fabrikam Yard', 'B', [bilal.id, zara.id]);
const pC = await project('Acme Depot', 'C', [nadia.id]);
const columnsOf = async (p) => must(await api(admin, 'GET', `/projects/${p.id}/columns`), 'columns');
const colA = await columnsOf(pA);
const colB = await columnsOf(pB);
const colC = await columnsOf(pC);
const todo = (cols) => cols.find((c) => c.category === 'TODO').id;
// Tomorrow in the company's time zone (the seed's Asia/Muscat), so {days} is 1.
const todayThere = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.COMPANY_TIMEZONE || 'Asia/Muscat' }).format(new Date());
const tomorrow = new Date(Date.parse(`${todayThere}T00:00:00Z`) + 24 * 3600 * 1000).toISOString().slice(0, 10);
const task = async (p, cols, title, extra) => must(await api(admin, 'POST', '/tasks', { title, projectId: p.id, columnId: todo(cols), ...extra }), `task ${title}`);
const t2 = await task(pB, colB, `Paint the fence ${stamp}`, { assigneeIds: [bilal.id] });
const t3 = await task(pB, colB, `Order gravel ${stamp}`, { assigneeIds: [zara.id] });
must(await api(admin, 'PATCH', `/tasks/${t3.id}/move`, { columnId: colB.find((c) => c.category === 'DONE').id }), 'task 3 done');
await task(pC, colC, `Count pallets ${stamp}`, { assigneeIds: [nadia.id] });
// Task 1 last: the most recently changed open task with a due date — the preview's sample.
const t1 = await task(pA, colA, `Pour slab level 3 ${stamp}`, { assigneeIds: [omar.id, sara.id], dueDate: tomorrow });
const mariamSession = await login('mariam');
must(await api(mariamSession, 'POST', `/tasks/${t1.id}/watch`), 'Mariam watches task 1');
const contact = async (t, c) => must(await api(admin, 'POST', `/tasks/${t.id}/external-contacts`, c), `contact on ${t.key}`);
await contact(t1, { name: 'Lena Ext', email: 'ext1@contoso.example' });
await contact(t1, { name: 'No Mail', phone: '9000 1111' });
await contact(t2, { name: 'Lena Ext again', email: 'EXT1@Contoso.example' });
await contact(t2, { name: 'Ravi Ext', email: 'ext2@fabrikam.example' });
must(await api(admin, 'POST', `/projects/${pC.id}/archive`), 'archive project C');

const made = [];
const ACTIONS = [
  { type: 'NOTIFY', groups: ['ASSIGNEES', 'WATCHERS'], userIds: [hana.id] },
  { type: 'EMAIL_CONTACTS' },
];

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
async function newContext(opts, lang = 'en') {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', ...opts });
  await ctx.addInitScript((l) => {
    localStorage.setItem('mico360.theme', 'light');
    if (l !== 'en') localStorage.setItem('mico360.lang', l);
  }, lang);
  return ctx;
}
/** The rules page on our company, and a blank New rule. */
async function openBlank(pg, newRule = 'New rule', blank = 'Blank rule') {
  await pg.goto(`${BASE}/admin/settings/rules`);
  await pg.locator('[data-automatic-rules]').waitFor({ timeout: 20000 });
  const picker = pg.locator('[data-automatic-rules] select').first();
  await picker.selectOption(company.id);
  await pg.getByRole('button', { name: newRule }).click();
  await pg.locator('[data-rule-templates]').getByRole('button', { name: blank }).click();
  const ed = pg.locator('[data-rule-editor]');
  await ed.waitFor();
  return ed;
}
/** The reach line once it says what is expected (it follows the form after a short pause); else its last words. */
async function reachText(loc, expected) {
  const el = loc.locator('[data-rule-reach]');
  let last = '';
  await until(async () => {
    last = (await el.textContent()) ?? '';
    return (await el.getAttribute('data-loading')) === null && expected.test(last);
  });
  return last;
}

// ─────────────────────────────────────────── the numbers ───────────────────────────────────────────
await block('The reach, worked out on the server (POST /automation-rules/reach)', async () => {
  const whole = must(await api(admin, 'POST', '/automation-rules/reach', { companyId: company.id, projectIds: null, actions: ACTIONS }), 'reach');
  check('whole company: the 2 live projects (not the archived one)', whole.projects === 2 && whole.companyWide === true, JSON.stringify(whole));
  check('…may notify 5 people: open tasks’ assignees and watchers + Hana (a done task’s assignee and the archived project’s left out)', whole.people === 5, JSON.stringify(whole));
  check('…and 2 outside contacts (one email counted once, a contact without email left out)', whole.contacts === 2 && whole.emails === true, JSON.stringify(whole));
  check('…with a real sample: the open task with a due date, due in 1 day', whole.sample?.key === t1.key && whole.sample?.hasDue === true && whole.sample?.days === 1 && whole.sample?.project === pA.name, JSON.stringify(whole.sample));
  const onlyA = must(await api(admin, 'POST', '/automation-rules/reach', { companyId: company.id, projectIds: [pA.id], actions: ACTIONS }), 'reach A');
  check('only project A: 1 project, 4 people, 1 outside contact', onlyA.projects === 1 && !onlyA.companyWide && onlyA.people === 4 && onlyA.contacts === 1, JSON.stringify(onlyA));
  const onlyB = must(await api(admin, 'POST', '/automation-rules/reach', { companyId: company.id, projectIds: [pB.id], actions: [{ type: 'NOTIFY', groups: ['ASSIGNEES'], userIds: [] }] }), 'reach B');
  check('only project B, its assignees: 1 person (Bilal; Zara’s task is done)', onlyB.projects === 1 && onlyB.people === 1 && onlyB.contacts === 0 && onlyB.sample?.key === t2.key && onlyB.sample?.hasDue === false, JSON.stringify(onlyB));
  const text = must(await api(admin, 'POST', '/automation-rules/reach', { companyId: company.id, projectIds: null, actions: [{ type: 'SEND_TEXT', assignees: false, userIds: [hana.id, omar.id] }] }), 'reach text');
  check('a text to two named people: 2 people', text.people === 2, JSON.stringify(text));
  const quiet = must(await api(admin, 'POST', '/automation-rules/reach', { companyId: company.id, projectIds: null, actions: [{ type: 'SET_PRIORITY' }] }), 'reach quiet');
  check('a rule that only changes the task tells no one', quiet.people === 0 && quiet.tells === false, JSON.stringify(quiet));
  const none = must(await api(admin, 'POST', '/automation-rules/reach', { companyId: company.id, projectIds: [], actions: ACTIONS }), 'reach none');
  check('no project chosen: 0 projects, 0 people', none.projects === 0 && none.people === 0, JSON.stringify(none));
  const omarSession = await login('omar');
  check('an employee is refused (403)', (await api(omarSession, 'POST', '/automation-rules/reach', { companyId: company.id, actions: ACTIONS })).status === 403);
  check('signed out: 401', (await api(null, 'POST', '/automation-rules/reach', { companyId: company.id, actions: ACTIONS })).status === 401);
});

await block('Each saved rule’s reach (GET /automation-rules/reach)', async () => {
  const a = must(await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: `Whole ${stamp}`, enabled: false, trigger: { type: 'TASK_DONE' }, actions: [{ ...ACTIONS[0], message: null }, { type: 'EMAIL_CONTACTS', subject: null, message: 'Done: {task}' }] }), 'rule whole');
  const b = must(await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: `Tower ${stamp}`, enabled: false, projectIds: [pA.id], trigger: { type: 'TASK_DONE' }, actions: [{ ...ACTIONS[0], message: null }] }), 'rule A');
  made.push(a.id, b.id);
  const all = must(await api(admin, 'GET', `/automation-rules/reach?companyId=${company.id}`), 'list reach');
  check('the whole-company rule: 2 projects, 5 people, 2 contacts', all[a.id]?.projects === 2 && all[a.id]?.companyWide && all[a.id]?.people === 5 && all[a.id]?.contacts === 2, JSON.stringify(all[a.id]));
  check('the project A rule: 1 project, 4 people', all[b.id]?.projects === 1 && !all[b.id]?.companyWide && all[b.id]?.people === 4 && all[b.id]?.contacts === 0, JSON.stringify(all[b.id]));
  check('no company: refused in plain words (400)', (await api(admin, 'GET', '/automation-rules/reach')).status === 400);
});

// ─────────────────────────────────────────── the page ───────────────────────────────────────────
const ctx = await newContext();
const pg = await ctx.newPage();
await signIn(pg, 'admin');

await block('The form: the reach by Save, and a company-wide rule marked plainly', async () => {
  const ed = await openBlank(pg);
  await ed.getByLabel('Name').fill(`Tell the crew ${stamp}`);
  // Who: the assignees and watchers + Hana, then email the outside contacts.
  await ed.getByLabel('Project managers').uncheck();
  await ed.getByLabel('Assignees', { exact: true }).check();
  await ed.getByLabel('Watchers', { exact: true }).check();
  await ed.getByLabel('Also these people').selectOption(hana.id);
  await ed.getByRole('button', { name: 'Add another action' }).click();
  await ed.getByLabel('Action 2', { exact: true }).selectOption('EMAIL_CONTACTS');
  await ed.getByLabel('Message', { exact: true }).fill('{task} is done.');
  const line = await reachText(ed, /^Applies to 2 projects and may notify 5 people/);
  check('the line by Save: “Applies to 2 projects and may notify 5 people and email 2 outside contacts.”', line.startsWith('Applies to 2 projects and may notify 5 people and email 2 outside contacts.'), line);
  check('…it says “may” and why', line.includes('it depends on which tasks match'), line);
  const banner = (await ed.locator('[data-rule-whole-company]').first().textContent()) ?? '';
  check('the Projects block: “Whole company — all 2 projects, including new ones”', /Whole company — all 2 projects, including new ones/.test(banner) && banner.includes(companyName), banner);
  check('…and the chip by Save', (await ed.locator('[data-rule-whole-company]').count()) === 2);
  await shot(pg, '01-reach-whole-company');
  // Only project A: no whole-company mark, the numbers follow.
  await ed.getByLabel('Only the projects I choose').check();
  const none = await reachText(ed, /^Pick at least/);
  check('nothing chosen yet: “Pick at least one project…”', none.startsWith('Pick at least one project to see who it reaches.'), none);
  await ed.getByLabel(pA.name).check();
  const one = await reachText(ed, /^Applies to 1 project /);
  check('only project A: “Applies to 1 project and may notify 4 people and email 1 outside contact.”', (one ?? '').startsWith('Applies to 1 project and may notify 4 people and email 1 outside contact.'), one);
  check('…no whole-company mark', (await ed.locator('[data-rule-whole-company]').count()) === 0);
  await shot(pg, '02-reach-one-project');
  await ed.getByRole('button', { name: 'Cancel' }).click().catch(() => pg.keyboard.press('Escape'));
});

await block('“Turn on for the whole company?” before saving one that is on; a project rule saves at once', async () => {
  let ed = await openBlank(pg);
  const name = `Whole on ${stamp}`;
  await ed.getByLabel('Name').fill(name);
  check('a new rule starts switched on (unchanged)', await ed.getByLabel('On', { exact: true }).isChecked());
  await ed.getByRole('button', { name: 'Add rule' }).click();
  const ask = pg.getByRole('alertdialog', { name: 'Turn on for the whole company?' });
  await ask.waitFor({ timeout: 10000 });
  const reach = await until(async () => {
    const t = (await ask.locator('[data-rule-confirm-reach]').textContent()) ?? '';
    return t.startsWith('Applies to') ? t : null;
  });
  check('the question names the company and says the reach', (await ask.textContent()).includes(`covers every project of ${companyName}`) && /^Applies to 2 projects/.test(reach ?? ''), reach);
  await shot(pg, '03-confirm-whole-company');
  await ask.getByRole('button', { name: 'Go back' }).click();
  check('Go back: the form stays open, nothing saved', (await ed.isVisible()) && !(await rulesOf()).some((r) => r.name === name));
  await ed.getByRole('button', { name: 'Add rule' }).click();
  await ask.getByRole('button', { name: 'Add and turn it on' }).click();
  await ed.waitFor({ state: 'detached', timeout: 15000 });
  const saved = (await rulesOf()).find((r) => r.name === name);
  if (saved) made.push(saved.id);
  check('confirmed: saved on, for the whole company', saved?.enabled === true && saved?.projectIds === null, JSON.stringify(saved));

  ed = await openBlank(pg);
  const scoped = `Tower on ${stamp}`;
  await ed.getByLabel('Name').fill(scoped);
  await ed.getByLabel('Only the projects I choose').check();
  await ed.getByLabel(pA.name).check();
  await ed.getByRole('button', { name: 'Add rule' }).click();
  await ed.waitFor({ state: 'detached', timeout: 15000 });
  const s = (await rulesOf()).find((r) => r.name === scoped);
  if (s) made.push(s.id);
  check('a project rule: saved at once, without the question', s?.enabled === true && s?.projectIds?.[0] === pA.id);
});

await block('The cards: each rule’s reach; switching a company-wide rule on asks first', async () => {
  await pg.reload();
  await pg.locator('[data-automatic-rules] select').first().selectOption(company.id);
  const card = (name) => pg.locator('[data-rule]').filter({ has: pg.getByRole('heading', { name, exact: true }) });
  await card(`Whole ${stamp}`).waitFor({ timeout: 15000 });
  const whole = await until(async () => (await card(`Whole ${stamp}`).locator('[data-rule-card-reach]').textContent()) || null);
  check('the whole-company card: “Applies to 2 projects and may notify 5 people and email 2 outside contacts.”', whole === 'Applies to 2 projects and may notify 5 people and email 2 outside contacts.', whole);
  check('…marked “Whole company”', (await card(`Whole ${stamp}`).locator('[data-rule-whole-company]').count()) === 1);
  const tower = await until(async () => (await card(`Tower ${stamp}`).locator('[data-rule-card-reach]').textContent()) || null);
  check('the project card: “Applies to 1 project and may notify 4 people.”', tower === 'Applies to 1 project and may notify 4 people.', tower);
  check('…not marked', (await card(`Tower ${stamp}`).locator('[data-rule-whole-company]').count()) === 0);
  await shot(pg, '04-cards');
  await card(`Whole ${stamp}`).getByRole('switch').click();
  const ask = pg.getByRole('alertdialog', { name: 'Turn on for the whole company?' });
  await ask.waitFor({ timeout: 10000 });
  check('switching it on asks first, with the reach', ((await ask.textContent()) ?? '').includes('Applies to 2 projects and may notify 5 people and email 2 outside contacts.'));
  await ask.getByRole('button', { name: 'Go back' }).click();
  check('Go back: still off', (await card(`Whole ${stamp}`).getByRole('switch').getAttribute('aria-checked')) === 'false');
  await card(`Whole ${stamp}`).getByRole('switch').click();
  await ask.getByRole('button', { name: 'Turn it on' }).click();
  await until(async () => (await card(`Whole ${stamp}`).getByRole('switch').getAttribute('aria-checked')) === 'true');
  check('Turn it on: on', (await rulesOf()).find((r) => r.name === `Whole ${stamp}`)?.enabled === true);
  await card(`Tower ${stamp}`).getByRole('switch').click();
  await until(async () => (await card(`Tower ${stamp}`).getByRole('switch').getAttribute('aria-checked')) === 'true');
  check('a project rule switches on at once', (await pg.getByRole('alertdialog').count()) === 0 && (await rulesOf()).find((r) => r.name === `Tower ${stamp}`)?.enabled === true);
});

await block('The message: Insert field at the cursor, the preview, and how it is sent', async () => {
  const ed = await openBlank(pg);
  await ed.getByLabel('Name').fill(`Message ${stamp}`);
  const msg = ed.locator('[data-rule-message]').first();
  const box = msg.getByLabel('Message (optional)');
  await box.fill('Late:  now');
  await box.evaluate((el) => {
    el.focus();
    el.setSelectionRange(6, 6);
  });
  await msg.locator('[data-rule-insert-field]').click();
  const menu = msg.getByRole('menu', { name: 'Fields to insert' });
  check('Insert field lists {task}, {project}, {days}, {rule} with plain words', (await menu.locator('[data-rule-field]').evaluateAll((els) => els.map((e) => e.getAttribute('data-rule-field')).join(','))) === 'task,project,days,rule');
  await shot(pg, '05-insert-field');
  await menu.locator('[data-rule-field="task"]').click();
  check('the mouse: {task} goes in at the cursor', (await box.inputValue()) === 'Late: {task} now', await box.inputValue());
  check('…and the cursor is after it', (await box.evaluate((el) => el.selectionStart)) === 12);
  // The keyboard: ArrowDown opens it on the first field, Down twice to {days}, Enter.
  await msg.locator('[data-rule-insert-field]').focus();
  await pg.keyboard.press('ArrowDown');
  await until(async () => (await pg.evaluate(() => document.activeElement?.getAttribute('data-rule-field'))) === 'task');
  await pg.keyboard.press('ArrowDown');
  await pg.keyboard.press('ArrowDown');
  await pg.keyboard.press('Enter');
  check('the keyboard: {days} goes in at the cursor', (await box.inputValue()) === 'Late: {task}{days} now', await box.inputValue());
  await msg.locator('[data-rule-insert-field]').focus();
  await pg.keyboard.press('ArrowDown');
  await pg.keyboard.press('Escape');
  check('Escape closes the menu only (the form stays)', (await msg.getByRole('menu').count()) === 0 && (await ed.isVisible()));

  await box.fill('{task} in {project} is due in {days} days');
  const preview = msg.locator('[data-rule-preview-text]');
  const real = await until(async () => {
    const t = (await preview.textContent()) ?? '';
    return t.includes(t1.key) ? t : null;
  });
  check('the preview uses a real open task of the rule’s projects', real === `${t1.key} · ${t1.title} in ${pA.name} is due in 1 day`, real);
  check('…and says which', ((await msg.locator('[data-rule-preview]').textContent()) ?? '').includes(`Preview with ${t1.key}`));
  await msg.locator('[data-rule-no-due]').check();
  const noDue = (await preview.textContent()) ?? '';
  check('“Without a due date”: {days} becomes “no due date”', noDue === `${t1.key} · ${t1.title} in ${pA.name} is due in no due date`, noDue);
  await shot(pg, '06-preview-no-due');
  await msg.locator('[data-rule-no-due]').uncheck();
  const missing = (await ed.locator('[data-rule-missing-values]').textContent()) ?? '';
  check('the missing-values note says what a task with no due date gets', missing.includes('a task with no due date gets “no due date” instead'), missing);
  const how = async () => ((await ed.locator('[data-rule-how-sent]').first().textContent()) ?? '').replace(/\s+/g, ' ');
  check('how a notice is sent: the bell, plus push/email by each person’s settings', /How it’s sent: a notice in each person’s bell, plus a phone or website push and an email/.test(await how()), await how());
  await ed.getByLabel('Action 1', { exact: true }).selectOption('ADD_COMMENT');
  check('a comment: on the task, marked as this rule’s', /How it’s sent: a comment on the task, marked as written by this automatic rule/.test(await how()), await how());
  await ed.getByLabel('Action 1', { exact: true }).selectOption('EMAIL_CONTACTS');
  check('email: to outside contacts with an email address, no link', /How it’s sent: an email to each of the task’s outside contacts that has an email address.*They don’t get a link/.test(await how()), await how());
  await ed.getByLabel('Action 1', { exact: true }).selectOption('CREATE_TASK');
  check('a follow-up: the new task’s title', /How it’s sent: this becomes the new task’s title/.test(await how()), await how());
  await shot(pg, '07-how-sent-followup');
  // A "When" with its own days: {days} is always filled, no "Without a due date" box.
  await ed.getByLabel('Action 1', { exact: true }).selectOption('NOTIFY');
  await ed.getByLabel('This happens').selectOption('OVERDUE');
  const box2 = ed.locator('[data-rule-message]').first().getByLabel('Message (optional)');
  await box2.fill('{task} is {days} days late');
  check('an overdue rule: {days} is its own days, always filled', ((await ed.locator('[data-rule-preview-text]').first().textContent()) ?? '').endsWith('is 3 days late') && (await ed.locator('[data-rule-no-due]').count()) === 0);
  await ed.getByRole('button', { name: 'Cancel' }).click().catch(() => pg.keyboard.press('Escape'));
});

await block('Arabic, right to left', async () => {
  // The account's language wins over this device's: Arabic on the account for this block, English again after.
  const before = must(await api(admin, 'GET', '/users/me/preferences'), 'preferences')?.locale ?? 'en';
  must(await api(admin, 'PUT', '/users/me/preferences', { locale: 'ar' }), 'Arabic on');
  try {
    const actx = await newContext({}, 'ar');
    const ap = await actx.newPage();
    await signIn(ap, 'admin');
    const ed = await openBlank(ap, 'قاعدة جديدة', 'قاعدة فارغة');
    check('the page is right to left', (await ap.evaluate(() => document.documentElement.dir)) === 'rtl');
    await ed.getByLabel('الاسم', { exact: true }).fill(`عربي ${stamp}`);
    const line = await reachText(ed, /تنطبق على/);
    check('the reach line in Arabic', /تنطبق على مشروعين/.test(line) && !/Applies to/.test(line), line);
    check('the whole-company mark in Arabic', ((await ed.locator('[data-rule-whole-company]').first().textContent()) ?? '').includes('الشركة بأكملها'));
    check('Insert field in Arabic', ((await ed.locator('[data-rule-insert-field]').first().textContent()) ?? '').includes('إدراج حقل'));
    check('how it is sent, in Arabic', ((await ed.locator('[data-rule-how-sent]').first().textContent()) ?? '').includes('طريقة الإرسال'));
    const msgBox = ed.locator('[data-rule-message]').first().locator('input, textarea').first();
    await msgBox.fill('{task} متأخرة {days} أيام');
    await ed.locator('[data-rule-message]').first().locator('[data-rule-no-due]').check();
    const p = (await ed.locator('[data-rule-preview-text]').first().textContent()) ?? '';
    check('an Arabic message without a due date gets the Arabic words (and no unit word after them)', p.trim().endsWith('متأخرة بلا تاريخ استحقاق'), p);
    const overflow = await ap.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('no sideways scrolling', overflow <= 1, `${overflow}px`);
    await shot(ap, '08-arabic-editor');
    await ed.locator('[data-rule-message]').first().locator('[data-rule-insert-field]').click();
    await shot(ap, '09-arabic-insert-field');
    await ap.keyboard.press('Escape');
    await ed.getByRole('button', { name: 'إضافة القاعدة' }).click();
    const ask = ap.getByRole('alertdialog');
    if (await ask.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
      check('the question in Arabic', ((await ask.textContent()) ?? '').includes('تشغيلها للشركة بأكملها؟'));
      await shot(ap, '10-arabic-confirm');
      await ask.getByRole('button', { name: 'رجوع' }).click();
    } else check('the question in Arabic', false, 'no question shown');
    await actx.close();
  } finally {
    await api(admin, 'PUT', '/users/me/preferences', { locale: before });
  }
});

await block('A phone-sized screen', async () => {
  const phone = await newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pp = await phone.newPage();
  await signIn(pp, 'admin');
  const ed = await openBlank(pp);
  await ed.getByLabel('Name').fill(`Phone ${stamp}`);
  const line = await reachText(ed, /^Applies to 2 projects/);
  check('the reach line on a phone', line.startsWith('Applies to 2 projects'), line);
  const msg = ed.locator('[data-rule-message]').first();
  await msg.getByLabel('Message (optional)').fill('{task} needs you');
  await msg.locator('[data-rule-insert-field]').click();
  const overflow = await pp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('no sideways scrolling', overflow <= 1, `${overflow}px`);
  const small = await ed.evaluate((root) =>
    [...root.querySelectorAll('[data-rule-insert-field], [data-rule-field], [data-rule-no-due]')]
      .filter((el) => el.offsetParent)
      .map((el) => [el.getAttribute('data-rule-field') || el.textContent?.trim() || el.tagName, Math.round(Math.max(el.getBoundingClientRect().height, parseFloat(getComputedStyle(el, '::after').height) || 0))])
      .filter(([, h]) => h < 24),
  );
  check('Insert field and its fields are easy to tap', small.length === 0, JSON.stringify(small));
  await shot(pp, '11-phone-insert-field');
  await pp.keyboard.press('Escape');
  await ed.locator('[data-rule-reach]').scrollIntoViewIfNeeded();
  await shot(pp, '12-phone-reach');
  await phone.close();
});

async function rulesOf() {
  return must(await api(admin, 'GET', `/automation-rules?companyId=${company.id}`), 'rules') ?? [];
}

await block('Clean up', async () => {
  for (const r of await rulesOf()) await api(admin, 'DELETE', `/automation-rules/${r.id}`);
  check('the rules made here are deleted', (await rulesOf()).length === 0);
  check('the company made here is archived', (await api(admin, 'POST', `/companies/${company.id}/archive`)).status < 300);
});

await browser.close();
console.log(`\n${pass} passed, ${fail} failed. Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
