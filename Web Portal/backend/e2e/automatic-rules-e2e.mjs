/* global process, console, fetch, setTimeout, document, getComputedStyle, Buffer */
// Automatic rules (15 Dec 2026) end to end, in a real Chrome against a local server: an administrator makes a rule on
// System Settings → Automatic rules ("when a task is marked Done, notify Omar and add a comment"), tests it on a task
// first (nothing changes), then a task is marked Done: Omar gets the notice, the task's history says
// "Automatic rule: <name>", the comment is the rule's, and the Run history shows the run. Also: an overdue rule acted
// on by the timed check (once only), no loops (a rule's own move never starts another rule), switching a rule off,
// an employee kept out (page and API), a company Manager (owner, 15 Dec 2026) managing their own company's rules
// and refused another company's (seed Manager hana; a second company made here and archived at the end), and a
// phone-sized screen.
// More options (16 Dec 2026): the rule form is a window (a bottom sheet on a phone) with WHEN / ONLY IF / DO blocks
// and the rule read back as a sentence; ready-made rules; Duplicate; the rules' order; 7/30-day counts; the run
// history's filters and Excel export; a delay (done, or cancelled when the task no longer matches); new "When"s
// (reopened, checklist finished, @mentioned, on a schedule) and "Do"s (due date, checklist items, follow-up task,
// round robin), and the "Only if" words / leave-out tags.
// Send SMS / WhatsApp (16 Dec 2026): with SMS switched on against a FAKE Android SMS Gateway this script starts itself
// (127.0.0.1:RULES_FAKE_SMS_PORT, default 4591 — never a real gateway; the server must reach it), a rule with the new
// action is refused while texts are off, offered and read back in the form once they are on, and a task marked Done
// puts a RULE row in the SMS log for its assignee (Omar); his own switch off → not queued, said in the run history.
// It puts the SMS switches, the "What sends an SMS" kinds and Omar's number back as they were at the end.
//
//   node "Web Portal/backend/e2e/automatic-rules-e2e.mjs" --base http://localhost:4857 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts
//   (admin, omar…, project MICO), started with ADMIN_TWO_STEP=off and RULES_SWEEP_EVERY_MS=15000 (the timed check
//   every 15 s instead of hourly; development only).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: RULES_E2E_OUT, default C:/mico-dev/tmp/rules/e2e. Exit code 0 = all passed. It deletes its rules at the end.
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4857').replace(/\/+$/, '');
const OUT = path.resolve(process.env.RULES_E2E_OUT || 'C:/mico-dev/tmp/rules/e2e');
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
async function until(fn, { timeout = 15000, every = 300 } = {}) {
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
const admin = await login('admin');
const omar = await login('omar');
const options = must(await api(admin, 'GET', '/automation-rules/options'), 'rule options');
const company = options.companies[0];
const mico = options.projects.find((p) => p.code === 'MICO');
const omarPerson = options.people.find((p) => p.name.startsWith('Omar'));
const columns = must(await api(admin, 'GET', `/projects/${mico.id}/columns`), 'columns');
const col = (cat) => columns.find((c) => c.category === cat);
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const newTask = async (title, extra = {}) => must(await api(admin, 'POST', '/tasks', { title: `${title} ${stamp}`, projectId: mico.id, columnId: col('TODO').id, ...extra }), `create ${title}`);
const moveTo = async (task, cat) => must(await api(admin, 'PATCH', `/tasks/${task.id}/move`, { columnId: col(cat).id }), `move to ${cat}`);
const omarNotices = async (taskId) => (must(await api(omar, 'GET', '/notifications?limit=100'), 'notices') ?? []).filter((x) => x.entityType === 'task' && x.entityId === taskId);
const activityOf = async (taskId) => {
  const d = must(await api(admin, 'GET', `/tasks/${taskId}/activity`), 'activity');
  return Array.isArray(d) ? d : (d?.items ?? d?.rows ?? []);
};
// The rule's reach (17 Dec 2026): saving a company-wide rule that is on asks “Turn on for the whole company?” first.
async function confirmWholeCompany(page) {
  const ask = page.locator('[role=alertdialog]').filter({ has: page.locator('[data-rule-confirm-whole-company]') });
  await ask.waitFor({ timeout: 10000 });
  await ask.locator('button').filter({ hasNotText: 'Go back' }).last().click();
}
const rulesNow = async () => must(await api(admin, 'GET', `/automation-rules?companyId=${company.id}`), 'rules');
const made = [];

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
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
const pg = await ctx.newPage();
await signIn(pg, 'admin');

const RULE = `Tell Omar when done ${stamp}`;
let doneRule;
let tested;
let doneTask;

await block('An employee is kept out', async () => {
  check('the API refuses an employee (403)', (await api(omar, 'GET', `/automation-rules?companyId=${company.id}`)).status === 403);
  check('…and refuses making a rule', (await api(omar, 'POST', '/automation-rules', { companyId: company.id, name: 'x', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] })).status === 403);
  check('signed out: 401', (await api(null, 'GET', '/automation-rules/options')).status === 401);
  const ectx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const ep = await ectx.newPage();
  await signIn(ep, 'omar');
  await ep.goto(`${BASE}/admin/settings/rules`);
  await sleep(1500);
  check('the page is not shown to an employee', (await ep.locator('[data-automatic-rules]').count()) === 0, ep.url());
  await ectx.close();
});


await block('A company Manager manages their own company’s rules, and only those (owner, 15 Dec 2026)', async () => {
  const hana = await login('hana');
  const other = must(await api(admin, 'POST', '/companies', { name: `Fabrikam rules ${stamp}`, code: `R${stamp}` }), 'second company');
  const theirs = must(await api(admin, 'POST', '/automation-rules', { companyId: other.id, name: `Fabrikam rule ${stamp}`, enabled: false, trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] }), 'other company rule');
  made.push(theirs.id);
  const opts = must(await api(hana, 'GET', '/automation-rules/options'), 'Manager options');
  check('the form offers the Manager only their company', opts.companies.length === 1 && opts.companies[0].id === company.id, JSON.stringify(opts.companies));
  const mine = await api(hana, 'POST', '/automation-rules', { companyId: company.id, name: `Hana rule ${stamp}`, enabled: false, trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] });
  check('a Manager adds a rule for their company (201)', mine.status === 201, JSON.stringify(mine.body).slice(0, 200));
  const id = mine.body?.data?.id;
  if (id) made.push(id);
  const list = must(await api(hana, 'GET', '/automation-rules'), 'Manager list');
  check('…sees it, and not the other company’s rule', list.some((r) => r.id === id) && !list.some((r) => r.id === theirs.id));
  check('…changes it', (await api(hana, 'PATCH', `/automation-rules/${id}`, { name: `Hana rule renamed ${stamp}` })).body?.data?.name === `Hana rule renamed ${stamp}`);
  check('…reads its run history', (await api(hana, 'GET', `/automation-rules/${id}/runs`)).status === 200);
  const blocked = [
    await api(hana, 'GET', `/automation-rules?companyId=${other.id}`),
    await api(hana, 'POST', '/automation-rules', { companyId: other.id, name: 'x', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] }),
    await api(hana, 'PATCH', `/automation-rules/${theirs.id}`, { enabled: true }),
    await api(hana, 'DELETE', `/automation-rules/${theirs.id}`),
    await api(hana, 'GET', `/automation-rules/${theirs.id}/runs`),
  ];
  check('another company: list, add, change, delete and history are refused (403)', blocked.every((r) => r.status === 403), blocked.map((r) => r.status).join(','));
  check('…and the other company’s rule is unchanged', must(await api(admin, 'GET', `/automation-rules?companyId=${other.id}`), 'admin list').find((r) => r.id === theirs.id)?.enabled === false);

  const mctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const mp = await mctx.newPage();
  await signIn(mp, 'hana');
  const link = mp.getByRole('link', { name: 'Automatic rules' }).first();
  check('the Manager’s menu has Automatic rules', await link.waitFor({ timeout: 15000 }).then(() => true, () => false));
  await link.click();
  await mp.locator('[data-automatic-rules]').waitFor({ timeout: 20000 });
  await mp.getByText(`Hana rule renamed ${stamp}`).first().waitFor({ timeout: 15000 });
  const text = await mp.locator('[data-automatic-rules]').innerText();
  check('the page opens with their rule, without the other company', text.includes(`Hana rule renamed ${stamp}`) && !text.includes(`Fabrikam rule ${stamp}`) && !text.includes(`Fabrikam rules ${stamp}`));
  await shot(mp, '00-manager');
  await mctx.close();
  check('a Manager deletes their own rule (204)', (await api(hana, 'DELETE', `/automation-rules/${id}`)).status === 204);
  // The second company goes now (archived, with its rule deleted), so the administrator's page below starts on the seed's company.
  must(await api(admin, 'DELETE', `/automation-rules/${theirs.id}`), 'delete the other company’s rule');
  check('the second company is archived', (await api(admin, 'POST', `/companies/${other.id}/archive`)).status < 300);
});

await block('System Settings → Automatic rules', async () => {
  await pg.goto(`${BASE}/admin/settings`);
  const link = pg.getByRole('link', { name: /Open Automatic rules/ });
  await link.waitFor({ timeout: 20000 });
  check('System Settings has the Automatic rules card', true);
  await link.click();
  await pg.waitForURL(/\/admin\/settings\/rules$/);
  await pg.getByRole('heading', { name: 'Automatic rules', level: 1 }).waitFor();
  check('the page opens with its title', (await pg.title()).includes('Automatic rules'), await pg.title());
  await pg.getByText('No automatic rules yet.').waitFor({ timeout: 15000 }).catch(() => {});
  check('no rules yet: the empty note with an example', await pg.getByText('No automatic rules yet.').isVisible());
  check('…and the ready-made rules to start from', (await pg.locator('[data-rules-empty] [data-rule-template]').count()) >= 5);
  await shot(pg, '01-empty');
});

await block('Make a rule on the page, test it on a task, save it', async () => {
  doneTask = await newTask('Pump check');
  await pg.getByRole('button', { name: 'New rule' }).click();
  const gallery = pg.locator('[data-rule-templates]');
  await gallery.waitFor();
  check('New rule offers ready-made rules or a blank one', (await gallery.locator('[data-rule-template]').count()) >= 5);
  await gallery.getByRole('button', { name: 'Blank rule' }).click();
  const ed = pg.locator('[data-rule-editor]');
  await ed.waitFor();
  check('the form is a window with WHEN, ONLY IF and DO blocks', (await ed.getAttribute('role')) === 'dialog' && (await ed.locator('[data-rule-when]').count()) === 1 && (await ed.locator('[data-rule-only-if]').count()) === 1 && (await ed.locator('[data-rule-do]').count()) === 1);
  await ed.getByRole('button', { name: 'Add rule' }).click();
  check('it says what is missing first (plain words)', (await ed.locator('[data-rule-problem]').textContent())?.includes('Give the rule a name.'));
  await ed.getByLabel('Name').fill(RULE);
  check('"A task is marked Done" is the starting trigger', (await ed.getByLabel('This happens').inputValue()) === 'TASK_DONE');
  // Action 1: notify Omar (not the project managers).
  await ed.getByLabel('Project managers').uncheck();
  await ed.getByLabel('Also these people').selectOption(omarPerson.id);
  await ed.getByLabel('Message (optional)').fill('{task} is done in {project}');
  // Action 2: a comment.
  await ed.getByRole('button', { name: 'Add another action' }).click();
  await ed.getByLabel('Action 2', { exact: true }).selectOption('ADD_COMMENT');
  await ed.getByLabel('Comment', { exact: true }).fill('Closed by {rule}. Thanks!');
  const sentence = (await ed.locator('[data-rule-sentence]').textContent()) ?? '';
  check('the rule reads back as one sentence while it is typed', sentence.startsWith('When a task is marked Done in any ') && sentence.includes('notify Omar') && sentence.endsWith('and add a comment.'), sentence);
  await shot(pg, '02-editor');
  // Test on a task (nothing changes). A number that isn't a task first.
  await ed.getByLabel('Test on a task').fill('MICO-99999');
  await ed.getByRole('button', { name: 'Test', exact: true }).click();
  const result = ed.locator('[data-rule-test-result]');
  tested = await until(async () => {
    const t = await result.textContent();
    return t && t.trim() ? t : null;
  });
  check('Test: a number that is no task says so in words', /No task with that number/.test(tested ?? ''), tested);
  await moveTo(doneTask, 'IN_PROGRESS');
  const doneTwo = await newTask('Valve swap');
  await moveTo(doneTwo, 'DONE');
  await ed.getByLabel('Test on a task').fill(doneTwo.key);
  await ed.getByRole('button', { name: 'Test', exact: true }).click();
  tested = await until(async () => {
    const t = await result.textContent();
    return t?.includes('it would') ? t : null;
  });
  check('Test on a done task: what it would do, in words', /Would notify Omar/.test(tested ?? '') && /Would add the comment/i.test(tested ?? ''), tested);
  check('…and nothing changed: no notice, no comment', (await omarNotices(doneTwo.id)).filter((x) => x.type === 'TASK_RULE').length === 0 && must(await api(admin, 'GET', `/tasks/${doneTwo.id}/comments`), 'comments').length === 0);
  await shot(pg, '03-tested');
  await ed.getByRole('button', { name: 'Add rule' }).click();
  await confirmWholeCompany(pg);
  await pg.locator('[data-rule-editor]').waitFor({ state: 'detached', timeout: 15000 });
  const card = pg.locator('[data-rule]').filter({ hasText: RULE });
  await card.waitFor();
  check('the rule shows as a sentence', /When a task is marked Done/.test((await card.locator('[data-rule-summary]').textContent()) ?? ''), await card.locator('[data-rule-summary]').textContent());
  check('…switched on, not run yet', (await card.getByRole('switch').getAttribute('aria-checked')) === 'true' && (await card.textContent()).includes('Hasn’t run yet'));
  doneRule = (await rulesNow()).find((r) => r.name === RULE);
  made.push(doneRule.id);
  check('saved with the company and both actions in order', doneRule?.companyId === company.id && doneRule.actions.map((a) => a.type).join() === 'NOTIFY,ADD_COMMENT');
});

await block('A task is marked Done → the rule runs', async () => {
  await moveTo(doneTask, 'DONE');
  const notice = await until(async () => (await omarNotices(doneTask.id)).find((x) => x.type === 'TASK_RULE'));
  check('Omar gets the notice, with the message filled in', !!notice && notice.title?.includes(doneTask.key) && notice.title?.includes('MICO360 Platform'), JSON.stringify(notice));
  const comments = await until(async () => {
    const c = must(await api(admin, 'GET', `/tasks/${doneTask.id}/comments`), 'comments');
    return c.length ? c : null;
  });
  check('the comment is the rule’s, placeholders filled', comments?.[0]?.byRule === RULE && comments[0].body === `Closed by ${RULE}. Thanks!`, JSON.stringify(comments?.[0]));
  const acts = await activityOf(doneTask.id);
  const ran = acts.find((a) => a.action === 'RULE_RAN');
  check('the task’s history: "Automatic rule: <name>" with what it did', ran?.actor?.name === `Automatic rule: ${RULE}` && JSON.stringify(ran.meta?.did ?? '').includes('Omar'), JSON.stringify(ran));
  // In the browser: the task's details show the rule as the comment's author and in the history.
  await pg.goto(`${BASE}/projects/${mico.id}?task=${doneTask.id}`);
  const drawer = pg.getByRole('dialog').first();
  await drawer.waitFor({ timeout: 20000 });
  const sawComment = await until(async () => ((await drawer.textContent()) ?? '').includes(`Automatic rule: ${RULE}`), { timeout: 20000 });
  check('the task panel names the rule', !!sawComment);
  await shot(pg, '04-task-panel');
  // The run history on the page.
  await pg.goto(`${BASE}/admin/settings/rules`);
  const card = pg.locator('[data-rule]').filter({ hasText: RULE });
  await card.waitFor();
  check('the card: 1 run in the last 7 days', /1 run in the last 7 days · 1 in 30 days/.test((await card.textContent()) ?? ''), await card.textContent());
  await card.getByRole('button', { name: 'Run history' }).click();
  const runs = card.locator('[data-rule-runs]');
  await runs.waitFor();
  const rt = (await until(async () => {
    const x = (await runs.textContent()) ?? '';
    return x.includes(doneTask.key) ? x : null;
  })) ?? (await runs.textContent()) ?? '';
  check('Run history: the task, Done, what it did', rt.includes(doneTask.key) && rt.includes('Done') && rt.includes('Omar'), rt);
  await shot(pg, '05-run-history');
});

await block('No loops: a rule’s own change never starts another rule', async () => {
  const loopRule = must(
    await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: `Finish blocked work ${stamp}`, projectIds: [mico.id], trigger: { type: 'STATUS_CHANGED', status: 'BLOCKED' }, actions: [{ type: 'MOVE_TO_STATUS', status: 'DONE' }] }),
    'loop rule',
  );
  made.push(loopRule.id);
  const before = (await rulesNow()).find((r) => r.id === doneRule.id).runCount;
  const t = await newTask('Loop probe');
  await moveTo(t, 'BLOCKED');
  const moved = await until(async () => {
    const acts = await activityOf(t.id);
    return acts.find((a) => ['MOVED', 'COMPLETED'].includes(a.action) && a.actor?.name === `Automatic rule: ${loopRule.name}`) ?? null;
  });
  check('the first rule moved the task to Done (its history names the rule)', !!moved);
  await sleep(2500);
  const after = (await rulesNow()).find((r) => r.id === doneRule.id).runCount;
  check('…and the "marked Done" rule did not run from it', after === before, `${before} → ${after}`);
  check('…so Omar got no notice for it', (await omarNotices(t.id)).filter((x) => x.type === 'TASK_RULE').length === 0);
});

await block('Overdue by N days: the timed check acts once', async () => {
  const late = must(
    await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: `Raise late work ${stamp}`, trigger: { type: 'OVERDUE', days: 3 }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }, { type: 'ADD_TAG', tag: 'Late' }] }),
    'overdue rule',
  );
  made.push(late.id);
  const due = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
  const t = await newTask('Late survey', { dueDate: due, priority: 'NORMAL' });
  const t2 = await newTask('Not late yet', { dueDate: new Date(Date.now() - 1 * 86400000).toISOString().slice(0, 10), priority: 'NORMAL' });
  // Wait for the run to be recorded (both steps done), then read the task.
  await until(async () => must(await api(admin, 'GET', `/automation-rules/${late.id}/runs`), 'runs').some((r) => r.taskId === t.id), { timeout: 60000, every: 1000 });
  const raised = must(await api(admin, 'GET', `/tasks/${t.id}`), 'task');
  if (raised.priority !== 'URGENT') raised.priority = `not raised (${raised.priority})`;
  check('5 days late: the priority is raised to Urgent', raised.priority === 'URGENT', raised.priority);
  check('…and tagged Late', JSON.stringify(raised?.tags ?? '').includes('Late'), JSON.stringify(raised?.tags));
  const acts = await activityOf(t.id);
  check('…the history names the rule', acts.some((a) => a.actor?.name === `Automatic rule: ${late.name}`));
  // Put the priority back: the next checks must not raise it again (once per task for this due date).
  must(await api(admin, 'PUT', `/tasks/${t.id}`, { priority: 'NORMAL' }), 'priority back');
  await sleep(35000);
  const again = must(await api(admin, 'GET', `/tasks/${t.id}`), 'task');
  check('two more checks later it is not raised again', again.priority === 'NORMAL', again.priority);
  check('1 day late is left alone', must(await api(admin, 'GET', `/tasks/${t2.id}`), 'task').priority === 'NORMAL');
  const runs = must(await api(admin, 'GET', `/automation-rules/${late.id}/runs`), 'runs');
  check('one run in its history for that task', runs.filter((r) => r.taskId === t.id).length === 1, JSON.stringify(runs.map((r) => r.taskKey)));
});

await block('More "When"s: reopened, checklist finished, @mentioned', async () => {
  const words = `probe-${stamp.toLowerCase()}`;
  const mk = async (name, trigger, tag) => {
    const r = must(await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: `${name} ${stamp}`, trigger, conditions: { text: words }, actions: [{ type: 'ADD_TAG', tag }] }), name);
    made.push(r.id);
    return r;
  };
  await mk('Reopened', { type: 'REOPENED' }, 'Reopened');
  await mk('Checklist done', { type: 'CHECKLIST_DONE' }, 'Checked');
  await mk('Mentioned', { type: 'MENTIONED' }, 'Mentioned');
  const tagsOf = async (id) => JSON.stringify(must(await api(admin, 'GET', `/tasks/${id}`), 'task')?.tags ?? '');
  const t = await newTask(`Gate ${words}`);
  await moveTo(t, 'DONE');
  await moveTo(t, 'TODO');
  check('a done task reopened → its rule ran', !!(await until(async () => (await tagsOf(t.id)).includes('Reopened'))));
  const i1 = must(await api(admin, 'POST', `/tasks/${t.id}/checklist`, { text: 'Lock' }), 'item 1');
  const i2 = must(await api(admin, 'POST', `/tasks/${t.id}/checklist`, { text: 'Sign' }), 'item 2');
  must(await api(admin, 'PUT', `/checklist/${i1.id}`, { done: true }), 'tick 1');
  await sleep(1500);
  check('…one item ticked of two: not yet', !(await tagsOf(t.id)).includes('Checked'));
  must(await api(admin, 'PUT', `/checklist/${i2.id}`, { done: true }), 'tick 2');
  check('every checklist item ticked → its rule ran', !!(await until(async () => (await tagsOf(t.id)).includes('Checked'))));
  must(await api(admin, 'POST', `/tasks/${t.id}/comments`, { body: 'Please look, @omar' }), 'mention');
  check('someone @mentioned → its rule ran', !!(await until(async () => (await tagsOf(t.id)).includes('Mentioned'))));
  const other = await newTask('Unrelated gate');
  await moveTo(other, 'DONE');
  await moveTo(other, 'TODO');
  await sleep(2000);
  check('…“Only if the title has words” leaves other tasks alone', !(await tagsOf(other.id)).includes('Reopened'));
});

await block('More "Do"s on a new task: due date, checklist items, follow-up task, round robin', async () => {
  const people = ['admin', 'bilal'].map((u) => options.people.find((p) => p.name.toLowerCase().startsWith(u === 'admin' ? 'aisha' : u))).filter(Boolean);
  const words = `setup-${stamp.toLowerCase()}`;
  const r = must(
    await api(admin, 'POST', '/automation-rules', {
      companyId: company.id,
      name: `Set up new work ${stamp}`,
      trigger: { type: 'TASK_CREATED' },
      conditions: { text: words, excludeTags: ['Skip'] },
      actions: [
        { type: 'SET_DUE_DATE', from: 'TODAY', days: 5, workingDays: false },
        { type: 'ADD_CHECKLIST', list: 'Start-up', items: ['Read the drawings', 'Book the crane'] },
        { type: 'ROUND_ROBIN', userIds: people.map((p) => p.id) },
        { type: 'CREATE_TASK', title: 'Inspect {task}', projectId: null, assign: 'NONE', dueDays: 2 },
      ],
    }),
    'do rule',
  );
  made.push(r.id);
  const a = await newTask(`Pump ${words}`);
  const run = await until(async () => must(await api(admin, 'GET', `/automation-rules/${r.id}/runs?q=${a.key}`), 'runs')[0], { timeout: 20000 });
  check('the run is recorded (filtered by the task number)', run?.taskKey === a.key, JSON.stringify(run));
  const task = must(await api(admin, 'GET', `/tasks/${a.id}`), 'task');
  const in5 = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  check('due date set 5 days from today', String(task.dueDate ?? '').slice(0, 10) === in5 || Math.abs(new Date(task.dueDate) - new Date(in5)) <= 86400000, String(task.dueDate));
  const cl = must(await api(admin, 'GET', `/tasks/${a.id}/checklist`), 'checklist');
  check('checklist items added to a "Start-up" checklist', JSON.stringify(cl).includes('Book the crane') && JSON.stringify(cl).includes('Start-up'));
  const assignees = async (id) => JSON.stringify(must(await api(admin, 'GET', `/tasks/${id}/assignees`), 'assignees'));
  check('assigned to the first person in turn', (await assignees(a.id)).includes(people[0].id), await assignees(a.id));
  check('a follow-up task was made ("Inspect <task>")', /Created the follow-up task/.test(run?.summary ?? ''), run?.summary);
  const b = await newTask(`Valve ${words}`);
  await until(async () => must(await api(admin, 'GET', `/automation-rules/${r.id}/runs?q=${b.key}`), 'runs')[0], { timeout: 20000 });
  check('the next task goes to the next person in turn', (await assignees(b.id)).includes(people[1].id), await assignees(b.id));
  const c = await newTask(`Skip ${words}`, { tags: ['Skip'] });
  await sleep(2500);
  check('a task with a left-out tag is left alone', must(await api(admin, 'GET', `/automation-rules/${r.id}/runs?q=${c.key}`), 'runs').length === 0);
  const failed = must(await api(admin, 'GET', `/automation-rules/${r.id}/runs?result=FAILED`), 'failed runs');
  check('the run history filters by result', Array.isArray(failed) && failed.every((x) => x.result === 'FAILED'));
  const x = await fetch(`${BASE}/api/v1/automation-rules/${r.id}/runs/export.xlsx`, { headers: { authorization: `Bearer ${admin.accessToken}` } });
  const bytes = Buffer.from(await x.arrayBuffer());
  check('Export to Excel: an .xlsx file named after the rule', x.status === 200 && bytes.subarray(0, 2).toString() === 'PK' && /Rule runs Set up new work/.test(x.headers.get('content-disposition') ?? ''), x.headers.get('content-disposition'));
});

await block('A delay: done later, or cancelled when the task no longer matches', async () => {
  const words = `later-${stamp.toLowerCase()}`;
  const r = must(
    await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: `Chase high work ${stamp}`, trigger: { type: 'TASK_CREATED' }, conditions: { text: words, priorities: ['HIGH'] }, actions: [{ type: 'ADD_TAG', tag: 'Chased' }], delayMinutes: 1 }),
    'delay rule',
  );
  made.push(r.id);
  check('the rule’s sentence says it waits', /wait 1 minute, then add the tag/.test(r.summary), r.summary);
  check('a delay with a time "When" is refused in words', (await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: 'x', trigger: { type: 'OVERDUE', days: 1 }, actions: [{ type: 'ADD_TAG', tag: 'x' }], delayMinutes: 5 })).status === 400);
  const keep = await newTask(`Keep ${words}`, { priority: 'HIGH' });
  const drop = await newTask(`Drop ${words}`, { priority: 'HIGH' });
  await sleep(1500);
  check('nothing happens at once', !JSON.stringify(must(await api(admin, 'GET', `/tasks/${keep.id}`), 'task').tags ?? '').includes('Chased'));
  must(await api(admin, 'PUT', `/tasks/${drop.id}`, { priority: 'LOW' }), 'priority down');
  const runs = await until(async () => {
    const rr = must(await api(admin, 'GET', `/automation-rules/${r.id}/runs`), 'runs');
    return rr.length >= 2 ? rr : null;
  }, { timeout: 150000, every: 3000 });
  check('after the wait it acted on the task that still matches', JSON.stringify(must(await api(admin, 'GET', `/tasks/${keep.id}`), 'task').tags ?? '').includes('Chased'));
  const dropped = runs?.find((x) => x.taskId === drop.id);
  check('…and the other was cancelled, saying why', dropped?.result === 'NOTHING' && /Cancelled after waiting 1 minute/.test(dropped.summary), JSON.stringify(dropped));
});

await block('On a schedule: every day at a time, for each matching open task', async () => {
  const words = `daily-${stamp.toLowerCase()}`;
  const t = await newTask(`Survey ${words}`);
  const r = must(
    await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: `Daily nudge ${stamp}`, trigger: { type: 'SCHEDULE', every: 'DAY', time: '00:00' }, conditions: { text: words }, actions: [{ type: 'ADD_TAG', tag: 'Nudged' }] }),
    'schedule rule',
  );
  made.push(r.id);
  check('its sentence: "Every day at 00:00, for each open task"', r.summary.startsWith('Every day at 00:00, for each open task'), r.summary);
  const ran = await until(async () => must(await api(admin, 'GET', `/automation-rules/${r.id}/runs`), 'runs').find((x) => x.taskId === t.id), { timeout: 60000, every: 2000 });
  check('the timed check ran it on the matching task', !!ran && JSON.stringify(must(await api(admin, 'GET', `/tasks/${t.id}`), 'task').tags ?? '').includes('Nudged'));
  await sleep(20000);
  check('…once for today', must(await api(admin, 'GET', `/automation-rules/${r.id}/runs`), 'runs').filter((x) => x.taskId === t.id).length === 1);
});

await block('Duplicate, order and a ready-made rule on the page', async () => {
  await pg.goto(`${BASE}/admin/settings/rules`);
  const card = pg.locator('[data-rule]').filter({ hasText: RULE });
  await card.waitFor();
  await card.locator('[data-rule-duplicate]').click();
  const ed = pg.locator('[data-rule-editor]');
  await ed.waitFor();
  check('Duplicate opens a copy named “(copy)”, switched off', (await ed.getByLabel('Name').inputValue()) === `${RULE} (copy)` && !(await ed.getByLabel('On', { exact: true }).isChecked()));
  await ed.getByRole('button', { name: 'Add rule' }).click();
  await ed.waitFor({ state: 'detached', timeout: 15000 });
  const copy = (await rulesNow()).find((r) => r.name === `${RULE} (copy)`);
  if (copy) made.push(copy.id);
  check('…saved as a new rule, off, last in the list', !!copy && copy.enabled === false && (await rulesNow()).at(-1)?.id === copy.id);
  const copyCard = pg.locator('[data-rule]').filter({ hasText: `${RULE} (copy)` });
  await copyCard.waitFor();
  await copyCard.locator('[data-rule-up]').click();
  const moved = await until(async () => {
    const list = await rulesNow();
    return list.at(-1)?.id !== copy.id ? list : null;
  });
  check('↑ moves a rule up the order (saved)', !!moved && moved.at(-2)?.id === copy.id);
  // A ready-made rule from the gallery.
  await pg.getByRole('button', { name: 'New rule' }).click();
  await pg.locator('[data-rule-template="stale-remind"]').click();
  await ed.waitFor();
  check('a ready-made rule opens filled in', (await ed.getByLabel('Name').inputValue()) === 'Remind about quiet tasks' && (await ed.getByLabel('This happens').inputValue()) === 'STALE');
  await ed.getByLabel('Name').fill(`Remind about quiet tasks ${stamp}`);
  await shot(pg, '05b-template');
  await pg.keyboard.press('Control+s');
  await confirmWholeCompany(pg);
  await ed.waitFor({ state: 'detached', timeout: 15000 });
  const tpl = (await rulesNow()).find((r) => r.name === `Remind about quiet tasks ${stamp}`);
  if (tpl) made.push(tpl.id);
  check('Ctrl+S saves the rule', !!tpl && tpl.trigger.type === 'STALE' && tpl.trigger.days === 7);
  await shot(pg, '05c-list');
});

await block('Send SMS / WhatsApp: texts through the SMS outbox (16 Dec 2026)', async () => {
  // The fake gateway: accepts every message (Basic RULES:PASS) and remembers it.
  const FAKE_PORT = Number(process.env.RULES_FAKE_SMS_PORT || 4591);
  const received = [];
  const fake = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const reply = (status, data) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      if (req.headers.authorization !== `Basic ${Buffer.from('RULES:PASS').toString('base64')}`) return reply(401, { message: 'Unauthorized' });
      const p = (req.url ?? '').replace(/^\/3rdparty\/v1/, '');
      if (req.method === 'GET' && p === '/devices') return reply(200, [{ id: 'rules-phone', name: 'RULES', lastSeen: new Date().toISOString() }]);
      if (req.method === 'POST' && p === '/messages') {
        const m = JSON.parse(body);
        received.push(m);
        return reply(202, { id: m.id, state: 'Pending', recipients: m.phoneNumbers.map((n) => ({ phoneNumber: n, state: 'Pending' })) });
      }
      const one = /^\/messages\/([^/?]+)/.exec(p);
      if (req.method === 'GET' && one) return reply(200, { id: one[1], state: 'Processed', recipients: [] });
      if (p === '/webhooks') return reply(req.method === 'POST' ? 201 : 200, req.method === 'POST' ? { id: 'wh', ...JSON.parse(body || '{}') } : []);
      reply(404, { message: 'no such path' });
    });
  });
  await new Promise((r) => fake.listen(FAKE_PORT, '127.0.0.1', r));
  const before = {
    enabled: must(await api(admin, 'GET', '/sms/config'), 'SMS settings')?.enabled === true,
    kinds: must(await api(admin, 'GET', '/sms/kinds'), 'SMS kinds'),
    omar: must(await api(admin, 'GET', `/sms/users/${omarPerson.id}`), 'Omar’s SMS'),
  };
  const textRule = `Text the assignee ${stamp}`;
  const action = { type: 'SEND_TEXT', assignees: true, userIds: [], message: '{task} is done. Thanks!' };
  try {
    // Texts off: the form doesn't offer the action and the server refuses it.
    await api(admin, 'PUT', '/sms/config/enabled', { enabled: false });
    check('texts off: the form’s options say so', must(await api(admin, 'GET', '/automation-rules/options'), 'options').textsOn === false);
    const refused = await api(admin, 'POST', '/automation-rules', { companyId: company.id, name: textRule, trigger: { type: 'TASK_DONE' }, actions: [action] });
    check('texts off: a rule that sends a text is refused in plain words (400)', refused.status === 400 && /Texts are off on this site/.test(refused.body?.error?.message ?? ''), `${refused.status} ${JSON.stringify(refused.body).slice(0, 200)}`);

    // SMS on (the fake gateway), "Automatic rules" on under What sends an SMS, Omar's number.
    must(await api(admin, 'PUT', '/sms/config', { serverUrl: `http://127.0.0.1:${FAKE_PORT}/3rdparty/v1`, username: 'RULES', password: 'PASS' }), 'gateway details');
    must(await api(admin, 'POST', '/sms/config/test', { phone: '9000 0001', dial: '968' }), 'test SMS');
    must(await api(admin, 'PUT', '/sms/config/enabled', { enabled: true }), 'SMS on');
    must(await api(admin, 'PUT', '/sms/kinds', { ...before.kinds, rule: true }), 'rule texts on');
    must(await api(admin, 'PUT', `/sms/users/${omarPerson.id}`, { smsPhone: '9000 0002', smsUrgent: true, dial: '968' }), 'Omar’s number');
    check('texts on: the form’s options say so', must(await api(admin, 'GET', '/automation-rules/options'), 'options').textsOn === true);
    const omarMe = must(await api(omar, 'GET', '/sms/me'), 'Omar’s own SMS');
    check('Omar’s own page has the switch, on by default', omarMe.kinds?.smsRule === true && omarMe.kindsOn?.rule === true, JSON.stringify(omarMe.kinds));

    // The form: offered now, read back in plain English, saved.
    await pg.goto(`${BASE}/admin/settings/rules`);
    await pg.locator('[data-automatic-rules]').waitFor({ timeout: 20000 });
    await pg.getByRole('button', { name: 'New rule' }).click();
    await pg.locator('[data-rule-templates]').getByRole('button', { name: 'Blank rule' }).click();
    const ed = pg.locator('[data-rule-editor]');
    await ed.waitFor();
    await ed.getByLabel('Name').fill(textRule);
    await ed.getByLabel('Action 1', { exact: true }).selectOption('SEND_TEXT');
    check('the action is offered and starts with the assignees', await ed.getByLabel('The task’s assignees').isChecked());
    await ed.getByLabel('Text message').fill(action.message);
    const count = (await ed.locator('[data-rule-text-count]').textContent()) ?? '';
    check('a live character count', count.startsWith(`${action.message.length} of 300 characters`), count);
    const preview = (await ed.locator('[data-rule-text-preview]').textContent()) ?? '';
    check('the plain-English preview', preview === 'This will send a text (SMS or WhatsApp) to the assignees.', preview);
    const sentence = (await ed.locator('[data-rule-sentence]').textContent()) ?? '';
    check('…and the rule’s sentence', sentence.startsWith('When a task is marked Done') && sentence.endsWith('send a text (SMS or WhatsApp) to the assignees.'), sentence);
    await shot(pg, '07-text-rule');
    await ed.getByRole('button', { name: 'Add rule' }).click();
    await confirmWholeCompany(pg);
    await ed.waitFor({ state: 'detached', timeout: 15000 });
    const rule = (await rulesNow()).find((r) => r.name === textRule);
    if (rule) made.push(rule.id);
    check('saved with the action', rule?.actions?.[0]?.type === 'SEND_TEXT' && rule.actions[0].message === action.message, JSON.stringify(rule?.actions));

    // A task of Omar's marked Done: a RULE row in the SMS log for him, the run history says it was queued.
    const t = await newTask('Text check', { assigneeIds: [omarPerson.id] });
    await moveTo(t, 'DONE');
    const row = await until(async () => (must(await api(admin, 'GET', `/sms/log?task=${encodeURIComponent(t.key)}&kind=RULE`), 'SMS log') ?? []).find((r) => r.userId === omarPerson.id), { timeout: 20000 });
    check('the SMS log has the rule’s text for the assignee', !!row && row.kind === 'RULE' && row.text.startsWith(`MICO360: #${t.key} `) && row.text.includes('is done. Thanks!') && row.text.includes(`/tasks/${t.id}`), JSON.stringify(row));
    check('…by SMS (or held for quiet hours), never failed', !!row && ['WAITING', 'HELD', 'SENDING', 'SENT', 'DELIVERED'].includes(row.status), row?.status);
    if (row && ['SENT', 'DELIVERED'].includes(row.status)) check('…and the fake gateway got it', received.some((m) => m.phoneNumbers[0] === '+96890000002' && m.textMessage.text.includes(t.key)));
    const run = await until(async () => (must(await api(admin, 'GET', `/automation-rules/${rule.id}/runs`), 'runs') ?? []).find((r) => r.taskId === t.id));
    check('the run history says the text was queued', run?.summary?.includes('Text queued for 1 person.'), run?.summary);

    // Omar turns texts from rules off: not queued, and the run history says why.
    must(await api(omar, 'PUT', '/sms/me', { smsPhone: '9000 0002', dial: '968', smsUrgent: true, kinds: { ...omarMe.kinds, smsRule: false } }), 'Omar’s switch off');
    const t2 = await newTask('Text check off', { assigneeIds: [omarPerson.id] });
    await moveTo(t2, 'DONE');
    const run2 = await until(async () => (must(await api(admin, 'GET', `/automation-rules/${rule.id}/runs`), 'runs') ?? []).find((r) => r.taskId === t2.id));
    check('his switch off: not queued, the reason in the run history', /No text queued\. Not queued for Omar/.test(run2?.summary ?? ''), run2?.summary);
    check('…and nothing in the SMS log', (must(await api(admin, 'GET', `/sms/log?task=${encodeURIComponent(t2.key)}&kind=RULE`), 'SMS log') ?? []).length === 0);
    must(await api(omar, 'PUT', '/sms/me', { smsPhone: '9000 0002', dial: '968', smsUrgent: true, kinds: { ...omarMe.kinds, smsRule: true } }), 'Omar’s switch back on');

    // Texts switched off later: the rule runs and says it skipped the text (not a failure).
    await api(admin, 'PUT', '/sms/config/enabled', { enabled: false });
    const t3 = await newTask('Text check site off', { assigneeIds: [omarPerson.id] });
    await moveTo(t3, 'DONE');
    const run3 = await until(async () => (must(await api(admin, 'GET', `/automation-rules/${rule.id}/runs`), 'runs') ?? []).find((r) => r.taskId === t3.id));
    check('texts off later: the run says “Skipped: texts are off”', run3?.result !== 'FAILED' && /Skipped: texts are off/.test(run3?.summary ?? ''), JSON.stringify(run3));
    check('…and the rule can still be switched off', (await api(admin, 'PATCH', `/automation-rules/${rule.id}`, { enabled: false })).status === 200);
  } finally {
    await api(admin, 'PUT', '/sms/kinds', before.kinds);
    await api(admin, 'PUT', `/sms/users/${omarPerson.id}`, { smsPhone: before.omar?.smsPhone ?? null, smsUrgent: before.omar?.smsUrgent ?? false });
    await api(admin, 'PUT', '/sms/config/enabled', { enabled: before.enabled });
    await new Promise((r) => fake.close(r));
  }
});

await block('Switch a rule off', async () => {
  await pg.goto(`${BASE}/admin/settings/rules`);
  const card = pg.locator('[data-rule]').filter({ has: pg.getByRole('heading', { name: RULE, exact: true }) });
  await card.waitFor();
  await card.getByRole('switch').click();
  await until(async () => (await card.getByRole('switch').getAttribute('aria-checked')) === 'false');
  check('the switch shows Off', (await card.getByRole('switch').getAttribute('aria-checked')) === 'false');
  const t = await newTask('After switch-off');
  await moveTo(t, 'DONE');
  await sleep(2500);
  check('a rule that is off does nothing', (await omarNotices(t.id)).filter((x) => x.type === 'TASK_RULE').length === 0);
  const audit = must(await api(admin, 'GET', '/audit-logs?module=automation&limit=20'), 'audit');
  const rows = Array.isArray(audit) ? audit : (audit?.items ?? audit?.rows ?? []);
  check('the Audit log has the rule switched off', JSON.stringify(rows).includes('automation.rule.off'), JSON.stringify(rows).slice(0, 300));
});

await block('Phone-sized screen', async () => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await phone.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
  const pp = await phone.newPage();
  await signIn(pp, 'admin');
  await pp.goto(`${BASE}/admin/settings/rules`);
  await pp.locator('[data-rule]').first().waitFor({ timeout: 20000 });
  const overflow = await pp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('no sideways scrolling', overflow <= 1, `${overflow}px`);
  await pp.getByRole('button', { name: 'New rule' }).click();
  await pp.locator('[data-rule-templates]').getByRole('button', { name: 'Blank rule' }).click();
  const ed = pp.locator('[data-rule-editor]');
  await ed.waitFor();
  const box = await ed.boundingBox();
  check('on a phone the form is a bottom sheet (full width, at the foot)', !!box && box.width >= 385 && Math.abs(box.y + box.height - 844) <= 2, JSON.stringify(box));
  const overflow2 = await pp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('the form fits too', overflow2 <= 1, `${overflow2}px`);
  const small = await ed.evaluate((root) =>
    [...root.querySelectorAll('button, select, input:not([type=checkbox]):not([type=radio])')]
      .filter((el) => el.offsetParent)
      .map((el) => [el.getAttribute('aria-label') || el.textContent?.trim() || el.getAttribute('name') || el.tagName, Math.round(Math.max(el.getBoundingClientRect().height, parseFloat(getComputedStyle(el, '::after').height) || 0))])
      .filter(([, h]) => h < 44),
  );
  // Phone app (15 Dec 2026): a phone draws a control at its own size; its tap target (a ::after box) is 44px.
  check('touch targets are at least 44px tall', small.length === 0, JSON.stringify(small));
  await shot(pp, '06-phone');
  await phone.close();
});

await block('Clean up', async () => {
  for (const id of made) await api(admin, 'DELETE', `/automation-rules/${id}`);
  check('the rules made here are deleted', (await rulesNow()).filter((r) => made.includes(r.id)).length === 0);
});

await browser.close();
console.log(`\n${pass} passed, ${fail} failed. Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
