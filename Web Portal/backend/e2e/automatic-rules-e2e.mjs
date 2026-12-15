/* global process, console, fetch, setTimeout, document, getComputedStyle */
// Automatic rules (15 Dec 2026) end to end, in a real Chrome against a local server: an administrator makes a rule on
// System Settings → Automatic rules ("when a task is marked Done, notify Omar and add a comment"), tests it on a task
// first (nothing changes), then a task is marked Done: Omar gets the notice, the task's history says
// "Automatic rule: <name>", the comment is the rule's, and the Run history shows the run. Also: an overdue rule acted
// on by the timed check (once only), no loops (a rule's own move never starts another rule), switching a rule off,
// an employee kept out (page and API), a company Manager (owner, 15 Dec 2026) managing their own company's rules
// and refused another company's (seed Manager hana; a second company made here and archived at the end), and a
// phone-sized screen.
//
//   node "Web Portal/backend/e2e/automatic-rules-e2e.mjs" --base http://localhost:4857 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts
//   (admin, omar…, project MICO), started with ADMIN_TWO_STEP=off and RULES_SWEEP_EVERY_MS=15000 (the timed check
//   every 15 s instead of hourly; development only).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: RULES_E2E_OUT, default C:/mico-dev/tmp/rules/e2e. Exit code 0 = all passed. It deletes its rules at the end.
import fs from 'node:fs';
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
  await shot(pg, '01-empty');
});

await block('Make a rule on the page, test it on a task, save it', async () => {
  doneTask = await newTask('Pump check');
  await pg.getByRole('button', { name: 'New rule' }).click();
  const ed = pg.locator('[data-rule-editor]');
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
  check('the card: last ran, ran once', /ran 1 time(?!s)/.test((await card.textContent()) ?? ''), await card.textContent());
  await card.getByRole('button', { name: 'Run history' }).click();
  const runs = card.locator('[data-rule-runs]');
  await runs.waitFor();
  const rt = (await runs.textContent()) ?? '';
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

await block('Switch a rule off', async () => {
  await pg.goto(`${BASE}/admin/settings/rules`);
  const card = pg.locator('[data-rule]').filter({ hasText: RULE });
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
  const ed = pp.locator('[data-rule-editor]');
  await ed.waitFor();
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
