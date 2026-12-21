/* global process, console, fetch, document, window, navigator */
// Complete your profile (owner, 21 Dec 2026) end to end, in a real Chrome against a local server that serves the built
// website, with the reminder clock moved (PROFILE_CLOCK_OFFSET_MS, a TEST server only) and the email test mailbox —
// never a real email, SMS or push. The script starts and restarts the server itself (profile-srv.sh) on one database:
//
//   A. A new person's first sign-in: the tour, then the window by itself, once; Later; not again. Each step saving
//      itself; a bad number; a refused save; the finish; everything gone when complete. "I'd rather not say".
//   B. Existing staff (signed in before the update): no window by itself; the Dashboard notice, Hide for today, the
//      account menu's dot, Settings; a designation once set is the administrators'. Every main page opens normally with
//      an empty profile. Clients and "signed in as" see none of it.
//   C. User Management: what is missing, the filter, no private values; a new user needs a designation, an old one can
//      still be saved without; the users import warns.
//   D. Reminders with the clock moved: none on the day of the update or before 3 days, none on a day off; one each on
//      the next working day; none again before a week; then the second; it opens the window; no email.
//   E. English and Arabic at 390, 768 and 1440 px: no sideways scrolling, axe, screenshots.
//
//   node "Web Portal/backend/e2e/profile-setup-e2e.mjs" [--headed]
//
// Env: PROFILE_SRV, PROFILE_KILL, PROFILE_DB_PORT (3596), PROFILE_HP (4730), PROFILE_E2E_OUT (screens).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const flag = (name) => process.argv.includes(`--${name}`);
const PORT = Number(process.env.PROFILE_HP || 4730);
const BASE = `http://localhost:${PORT}`;
const DBP = process.env.PROFILE_DB_PORT || '3596';
const SRV = process.env.PROFILE_SRV || 'C:/mico-dev/db/profile-srv.sh';
const KILL = process.env.PROFILE_KILL || 'C:/mico-dev/db/profile-kill.sh';
const NAME = 'e2e';
const MAIL = `C:/mico-dev/tmp/profile/srv-${NAME}/mail`;
const OUT = path.resolve(process.env.PROFILE_E2E_OUT || 'C:/mico-dev/tmp/profile/screens');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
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
let current = null;
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 600) ?? e}`);
    if (current) await current.screenshot({ path: path.join(OUT, `fail-${title.replace(/[^A-Za-z0-9]+/g, '-')}.png`) }).catch(() => {});
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v || Date.now() > end) return v;
    await sleep(300);
  }
}

// ── the company's clock: Asia/Muscat (UTC+4, no summer time); the week is Sunday to Thursday ──
const MUSCAT = 4 * 3600_000;
const DAY = 24 * 3600_000;
const START = new Date(Date.now() + MUSCAT);
const startDay = Date.UTC(START.getUTCFullYear(), START.getUTCMonth(), START.getUTCDate());
/** The offset that makes the reminder clock read 11:00 in Muscat, `days` after today. */
const offsetTo = (days) => startDay + days * DAY + 11 * 3600_000 - MUSCAT - Date.now();
const weekday = (days) => new Date(startDay + days * DAY).getUTCDay();
const isOff = (days) => weekday(days) === 5 || weekday(days) === 6;

function startServer(days, { keep } = {}) {
  try {
    execFileSync('bash', [KILL, String(PORT)], { stdio: 'ignore' });
  } catch {
    /* nothing to stop */
  }
  const env = { ...process.env, PROFILE_HP: String(PORT), ...(keep ? { PROFILE_KEEP_DB: '1' } : {}) };
  const extra = [`PROFILE_CLOCK_OFFSET_MS=${offsetTo(days)}`, 'PROFILE_SWEEP_MS=3000', 'ADMIN_TWO_STEP=off'];
  // The mail folder is cleared at each start: keep a copy of what was sent.
  const saved = keep && fs.existsSync(MAIL) ? fs.readdirSync(MAIL).map((f) => [f, fs.readFileSync(path.join(MAIL, f))]) : [];
  console.log(execFileSync('bash', [SRV, NAME, DBP, ...extra], { env, encoding: 'utf8', timeout: 400_000 }).trim());
  fs.mkdirSync(MAIL, { recursive: true });
  for (const [f, b] of saved) fs.writeFileSync(path.join(MAIL, f), b);
}

async function login(identifier, password = PASSWORD, tries = 5) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ identifier, password, acceptChallenge: true, acceptPasswordChange: true }) }).catch(async (e) => {
    if (tries <= 1) throw e;
    await sleep(1000);
    return null;
  });
  if (!r) return login(identifier, password, tries - 1);
  const body = await r.json();
  if (!body?.data?.accessToken && !body?.data?.changePassword) throw new Error(`API sign-in as ${identifier} failed (${r.status})`);
  return body.data;
}
const api = async (session, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { ...(session ? { authorization: `Bearer ${session.accessToken}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: r.status, body: parsed };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};
const reminders = async (s) => (must(await api(s, 'GET', '/notifications?limit=100'), 'notices') ?? []).filter((x) => x.type === 'PROFILE_REMINDER');
const mails = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL).filter((f) => f.endsWith('.txt')).map((f) => fs.readFileSync(path.join(MAIL, f), 'utf8')) : []);
const profileOf = async (s) => must(await api(s, 'GET', '/users/me'), 'me').profile;

// ─────────────────────────────────── the server on the "day of the update" ───────────────────────────────────
startServer(0);
let admin = await login('admin');
const companyId = must(await api(admin, 'GET', '/me/companies'), 'companies').companies[0].id;
/** Someone who has signed in for the first time and chosen their own password: their window is still to open. */
async function newcomer(username, firstName, lastName) {
  const temporary = 'Kite-Mango-Fern-Ripple-472';
  const own = 'Opal-Rain-Cedar-Bolt-118';
  must(await api(admin, 'POST', '/users', { firstName, lastName, username, email: `${username}@contoso.test`, password: temporary, jobTitle: 'Planner', roleNames: ['EMPLOYEE'], companyIds: [companyId], primaryCompanyId: companyId }), `create ${username}`);
  const id = must(await api(admin, 'GET', '/users'), 'users').find((u) => u.username === username).id;
  // As a person made before the update: no designation yet.
  must(await api(admin, 'PUT', `/users/${id}`, { jobTitle: null }), `${username} without a designation`);
  must(await api(admin, 'POST', `/users/${id}/email-verified`, { reason: 'profile e2e test person' }), 'verified');
  const step = (await login(username, temporary)).changePassword;
  if (step) must(await api(null, 'POST', '/auth/password/first-change', { ticket: step.ticket, password: own }), 'first password');
  const session = await login(username, step ? own : temporary);
  return { id, session, username, own: step ? own : temporary };
}

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function contextFor(session, { width = 1440, height = 900, lang = 'en', phone = width < 768 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', bypassCSP: true, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(({ s, l }) => {
    if (window !== window.top || localStorage.getItem('e2e.ready')) return;
    localStorage.setItem('mico360.theme', 'light');
    localStorage.setItem('mico360.lang', l);
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
    localStorage.setItem('e2e.ready', '1');
  }, { s: session, l: lang });
  const page = await ctx.newPage();
  current = page;
  page.on('pageerror', (e) => errors.push(`${width}/${lang}: ${e.message}`));
  return { ctx, page };
}
const setLocale = async (session, locale) => must(await api(session, 'PUT', '/users/me/preferences', { locale }), `locale ${locale}`);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
async function axeCheck(page, name, selector) {
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async (sel) => {
    const r = await window.axe.run(sel ? document.querySelector(sel) : document, { resultTypes: ['violations'] });
    return r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((nn) => nn.target).join(' ; ')}`);
  }, selector ?? null);
  check(`${name}: no serious or critical accessibility problems (axe)`, v.length === 0, v.join(' | '));
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const guide = (page) => page.locator('[data-profile-guide]');
const step = (page, d) => page.locator(`[data-step-panel="${d}"]`);
const next = (page) => page.locator('[data-guide-next]').click();
const notice = (page) => page.locator('[data-profile-notice]');
/** Signed in, tour done, window already offered. */
async function settled(person) {
  must(await api(person.session, 'PUT', '/training/tour', { done: true }), 'tour');
  must(await api(person.session, 'POST', '/users/me/profile-setup/shown'), 'shown');
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9QzzCKRxWOKhxVCAA7mAoHkGhNYgAAAABJRU5ErkJggg==', 'base64');

let nora;
await block('A. First sign-in: the tour, then the window by itself, once', async () => {
  // The tour is for accounts made after the Learning Hub first started (about 20 s after the server).
  await until(async () => (must(await api(admin, 'GET', '/training/catalogue'), 'catalogue')?.courses ?? must(await api(admin, 'GET', '/training/catalogue'), 'catalogue')).length > 0, 90_000);
  await sleep(1500);
  nora = await newcomer('nora.contoso', 'Nora', 'Contoso');
  check('the account has not been offered it yet', (await profileOf(nora.session)).guideDue === true);
  const { ctx, page } = await contextFor(nora.session);
  await page.goto(`${BASE}/dashboard`);
  const tour = page.locator('[data-tour-card]');
  await tour.waitFor({ timeout: 25000 });
  await sleep(2500);
  check('the window waits while the tour is open', (await guide(page).count()) === 0);
  await page.keyboard.press('Escape');
  check('it opens by itself after the tour', !!(await until(async () => (await guide(page).count()) === 1, 10000)));
  await step(page, 'designation').waitFor({ timeout: 10000 });
  check('it starts at the first missing detail, 1 of 5 done', (await guide(page).locator('[data-profile-progress]').getAttribute('data-profile-progress')) === '1');
  check('focus is inside the window', await page.evaluate(() => !!document.activeElement?.closest('[data-profile-guide]')));
  await shot(page, 'A1-guide-first-1440-en');
  await axeCheck(page, 'the window', '[data-profile-guide]');
  await page.locator('[data-guide-later]').click();
  check('Later closes it', !!(await until(async () => (await guide(page).count()) === 0, 5000)));
  check('the page is usable: the notice is there', !!(await until(async () => (await notice(page).count()) === 1)));
  await page.reload();
  await notice(page).waitFor({ timeout: 20000 });
  await sleep(3500);
  check('it never opens by itself again', (await guide(page).count()) === 0);
  await ctx.close();
});

await block('A. Each step saves itself', async () => {
  const { ctx, page } = await contextFor(nora.session);
  await page.goto(`${BASE}/dashboard`);
  await notice(page).waitFor({ timeout: 20000 });
  await shot(page, 'A2-dashboard-notice-1440-en');
  await axeCheck(page, 'the Dashboard notice', '[data-profile-notice]');
  await notice(page).locator('[data-profile-missing="designation"]').click();
  const field = step(page, 'designation').locator('input');
  await field.waitFor({ timeout: 10000 });
  await field.fill('S');
  await next(page);
  check('a designation of one letter is refused in words', (await step(page, 'designation').innerText()).includes('at least 2 characters'));
  await field.fill('  Site   Engineer ');
  await sleep(1500);
  check('it is not saved while typing', must(await api(nora.session, 'GET', '/users/me'), 'me').jobTitle === null);
  await next(page);
  await step(page, 'phone').waitFor({ timeout: 10000 });
  check('Next saves it, tidied', must(await api(nora.session, 'GET', '/users/me'), 'me').jobTitle === 'Site Engineer');
  const again = await api(nora.session, 'PUT', '/users/me/profile-setup/designation', { designation: 'Director' });
  check('once set, the person can’t change it', again.status === 409, JSON.stringify(again));

  const tel = step(page, 'phone').locator('input[type=tel]');
  await tel.fill('12');
  await next(page);
  check('a bad number says why and stays in the box', (await tel.getAttribute('aria-invalid')) === 'true' && (await tel.inputValue()) === '12');
  await shot(page, 'A3-guide-bad-number');
  // A save that can't reach the server: the text stays, with the reason and Try again.
  await page.route('**/sms/me/phone', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"X","message":""}}' }));
  await tel.fill('9123 4567');
  const line = step(page, 'phone').locator('[data-save]');
  check('a failed save says so', !!(await until(async () => (await line.getAttribute('data-save')) === 'error', 8000)));
  check('…and keeps the number', (await tel.inputValue()) === '9123 4567');
  await page.unroute('**/sms/me/phone');
  await line.getByRole('button', { name: 'Try again' }).click();
  check('Try again saves it', !!(await until(async () => (await line.getAttribute('data-save')) === 'saved', 8000)));
  const sms = must(await api(nora.session, 'GET', '/sms/me'), 'sms');
  check('the number is saved and no message switch was turned on', sms.smsPhone === '+96891234567' && !sms.smsUrgent, JSON.stringify(sms));
  await tel.fill('9123 4568');
  await tel.fill('9123 4569');
  await next(page);
  await step(page, 'photo').waitFor({ timeout: 10000 });
  check('two quick changes: the last one is what is saved', !!(await until(async () => must(await api(nora.session, 'GET', '/sms/me'), 'sms').smsPhone === '+96891234569')));

  await page.locator('[data-guide-photo]').setInputFiles({ name: 'nora.png', mimeType: 'image/png', buffer: PNG });
  check('the photo is saved as soon as it is chosen', !!(await until(async () => !(await profileOf(nora.session)).missing.includes('photo'), 15000)), JSON.stringify(await profileOf(nora.session)));
  await shot(page, 'A4-guide-photo');
  await next(page);
  await step(page, 'birthday').waitFor({ timeout: 10000 });
  await step(page, 'birthday').locator('select[id$="-day"]').selectOption('4');
  await step(page, 'birthday').locator('select[id$="-month"]').selectOption('3');
  check('the birthday saves itself', !!(await until(async () => (await profileOf(nora.session)).missing.length === 0)));
  await shot(page, 'A5-guide-birthday');
  await next(page);
  check('the last page says it is complete', !!(await until(async () => (await page.locator('[data-guide-end="complete"]').count()) === 1)));
  await shot(page, 'A6-guide-complete-1440-en');
  await next(page);
  check('everything is gone from the page at once', !!(await until(async () => (await guide(page).count()) === 0 && (await notice(page).count()) === 0 && (await page.locator('[data-profile-dot]').count()) === 0)));
  await ctx.close();
});

let omar;
let sara;
await block('B. Existing staff: nothing opens by itself; the notice, the account menu and Settings', async () => {
  omar = { session: await login('omar') };
  sara = { session: await login('sara') };
  for (const p of [omar, sara]) await settled(p);
  const people = must(await api(admin, 'GET', '/users'), 'users');
  for (const [p, u] of [[omar, 'omar'], [sara, 'sara']]) {
    p.id = people.find((x) => x.username === u).id;
    must(await api(admin, 'PUT', `/users/${p.id}`, { jobTitle: null }), `${u} empty`);
  }
  const { ctx, page } = await contextFor(omar.session);
  await page.goto(`${BASE}/dashboard`);
  await notice(page).waitFor({ timeout: 20000 });
  await sleep(3500);
  check('no window by itself', (await guide(page).count()) === 0);
  check('the account button has the dot', (await page.locator('[data-profile-dot]').count()) === 1);
  await page.getByRole('button', { name: 'Account menu' }).click();
  const item = page.locator('[data-menu-complete-profile]');
  await item.waitFor({ timeout: 5000 });
  await shot(page, 'B1-account-menu');
  await item.click();
  await guide(page).waitFor({ timeout: 10000 });
  check('the account menu opens the window', true);
  await page.keyboard.press('Escape');
  check('Escape closes it and the keyboard goes back to the page', !!(await until(async () => (await guide(page).count()) === 0)));
  await notice(page).getByRole('button', { name: 'Hide for today' }).click();
  check('Hide for today hides the notice', !!(await until(async () => (await notice(page).count()) === 0)));
  await page.reload();
  await page.locator('[data-profile-dot]').waitFor({ timeout: 20000 });
  await sleep(1000);
  check('…also after a reload', (await notice(page).count()) === 0);

  await page.goto(`${BASE}/settings#profile`);
  const list = page.locator('[data-profile-missing-list]');
  await list.waitFor({ timeout: 20000 });
  await shot(page, 'B2-settings-1440-en');
  await axeCheck(page, 'Settings profile', '[data-profile-missing-list]');
  await page.getByRole('button', { name: 'Add designation' }).click();
  await step(page, 'designation').locator('input').fill('Planner');
  await next(page);
  await step(page, 'phone').waitFor({ timeout: 10000 });
  await page.locator('[data-guide-skip]').click();
  await step(page, 'photo').waitFor({ timeout: 10000 });
  await page.locator('[data-guide-skip]').click();
  await page.locator('[data-birthday-declined]').check();
  check('“I’d rather not say” counts', !!(await until(async () => !(await profileOf(omar.session)).missing.includes('birthday'))));
  await next(page);
  check('the last page names what is left', !!(await until(async () => (await page.locator('[data-guide-end="missing"]').count()) === 1)));
  await shot(page, 'B3-guide-almost');
  await next(page);
  check('Settings shows the designation, for an administrator to change', !!(await until(async () => (await page.getByText('Ask an administrator to change it.').count()) >= 1)));
  await ctx.close();
});

await block('B. Nothing waits for it: every main page opens normally with an empty profile', async () => {
  const { ctx, page } = await contextFor(sara.session);
  for (const p of ['/dashboard', '/my-tasks', '/projects', '/calendar', '/meetings', '/chat', '/notifications', '/reports', '/bookmarks', '/settings', '/my-training', '/birthdays', '/kanban']) {
    await page.goto(`${BASE}${p}`);
    await page.locator('main').first().waitFor({ timeout: 20000 });
    await sleep(700);
    const at = new URL(page.url()).pathname;
    check(`${p} opens (no window, no redirect to a profile page)`, (await guide(page).count()) === 0 && !/profile|setup/.test(at), at);
  }
  const project = must(await api(sara.session, 'GET', '/projects'), 'projects')[0];
  const columns = must(await api(sara.session, 'GET', `/projects/${project.id}/columns`), 'columns');
  const made = await api(sara.session, 'POST', '/tasks', { projectId: project.id, columnId: columns[0].id, title: 'Order steel' });
  check('…and work goes on: a task is made', made.status < 300, JSON.stringify(made.body).slice(0, 200));
  // The check failing: nothing shown, the page as usual.
  await page.route('**/api/v1/users/me', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
  await page.goto(`${BASE}/dashboard`);
  await page.locator('main').first().waitFor({ timeout: 20000 });
  await sleep(1500);
  check('when the check fails, nothing is shown and the Dashboard opens', (await notice(page).count()) === 0 && (await guide(page).count()) === 0);
  await ctx.close();
});

await block('C. User Management', async () => {
  const { ctx, page } = await contextFor(admin);
  await page.goto(`${BASE}/admin/users`);
  const lines = page.locator('[data-profile-line]');
  check('says what is missing, or that it is complete', !!(await until(async () => (await lines.count()) > 3, 20000)));
  const raw = must(await api(admin, 'GET', '/users'), 'users');
  check('no phone or birthday value in the list', !/91234569|birthMonth|birthDay|smsPhone/.test(JSON.stringify(raw)));
  await page.locator('#users-profile').selectOption('complete');
  check('the filter: Profile complete', !!(await until(async () => (await page.locator('[data-profile-line="complete"]').count()) >= 1 && (await page.locator('[data-profile-line="missing"]').count()) === 0)));
  await page.locator('#users-profile').selectOption('designation');
  check('the filter: missing a designation', !!(await until(async () => {
    const t = await lines.allInnerTexts();
    return t.length > 0 && t.every((x) => x.includes('Designation'));
  })));
  await shot(page, 'C1-users-1440-en');
  await axeCheck(page, 'User Management');
  await page.locator('#users-profile').selectOption('');

  await page.getByRole('button', { name: /New user/ }).first().click();
  const form = page.getByRole('dialog');
  await form.locator('#nu-designation').waitFor({ timeout: 10000 });
  await form.getByLabel(/^First name/).fill('Lena');
  await form.getByLabel(/^Last name/).fill('Fabrikam');
  await form.locator('#nu-username, input[id*="username"]').first().fill('lena.fabrikam');
  await form.getByRole('textbox', { name: /^Email/ }).fill('lena.fabrikam@fabrikam.test');
  await form.getByRole('button', { name: /^Create user/ }).click();
  check('New user: a missing designation is said next to the field', !!(await until(async () => (await form.locator('#nu-designation-error').innerText()).includes('Enter a designation'), 5000)));
  await shot(page, 'C2-new-user-designation');
  check('…suggesting the ones already used', (await form.locator('datalist option').count()) > 0);
  await page.keyboard.press('Escape');
  const refused = await api(admin, 'POST', '/users', { firstName: 'Lena', lastName: 'Fabrikam', username: 'lena.f', email: 'lena.f@fabrikam.test', password: 'Kite-Mango-Fern-Ripple-472', roleNames: ['EMPLOYEE'], companyIds: [companyId], primaryCompanyId: companyId });
  check('the server refuses a staff account without one, in words', refused.status === 400 && /designation/i.test(JSON.stringify(refused.body)), JSON.stringify(refused.body));
  await page.goto(`${BASE}/admin/users`);
  await page.getByRole('button', { name: /^Edit sara$/ }).first().click();
  const edit = page.getByRole('dialog');
  await edit.locator('[data-designation-missing]').waitFor({ timeout: 15000 });
  await edit.locator('[data-designation-missing]').scrollIntoViewIfNeeded();
  await shot(page, 'C3-edit-user-designation');
  const saved = await api(admin, 'PUT', `/users/${sara.id}`, { lastName: 'Ahmed' });
  check('an existing person without one can still be saved', saved.status === 200, JSON.stringify(saved.body));
  await ctx.close();

  const client = raw.find((u) => u.roles?.includes('CLIENT'));
  check('clients are never asked', !client || client.profileMissing === null, JSON.stringify(client?.profileMissing));
});

await block('C. Signed in as someone: nothing is shown or saved', async () => {
  const r = await api(admin, 'POST', `/admin/users/${sara.id}/impersonate`, { refreshToken: admin.refreshToken, acceptChallenge: true });
  const s = r.body?.data;
  if (r.status >= 300 || !s?.accessToken) {
    check('(signing in as someone from the API)', false, JSON.stringify(r.body));
    return;
  }
  const me = must(await api(s, 'GET', '/users/me'), 'me');
  check('GET /users/me says nothing about the profile', !me.profile, JSON.stringify(me.profile));
  const put = await api(s, 'PUT', '/users/me/profile-setup/designation', { designation: 'Director' });
  const shown = await api(s, 'POST', '/users/me/profile-setup/shown');
  check('saving and opening are refused', put.status === 403 && shown.status === 403, `${put.status} ${shown.status}`);
  check('…and nothing changed', !must(await api(admin, 'GET', '/users'), 'users').find((u) => u.id === sara.id).jobTitle);
});

await block('E. English and Arabic at 390, 768 and 1440 px', async () => {
  for (const lang of ['en', 'ar']) {
    for (const s of [sara.session, admin]) await setLocale(s, lang);
    for (const width of [390, 768, 1440]) {
      const tag = `${width}-${lang}`;
      const { ctx, page } = await contextFor(sara.session, { width, lang });
      await page.goto(`${BASE}/dashboard`);
      await notice(page).waitFor({ timeout: 20000 });
      check(`the Dashboard fits at ${tag}`, await noSideways(page));
      check(`the page reads ${lang === 'ar' ? 'right to left' : 'left to right'} at ${tag}`, (await page.evaluate(() => document.documentElement.dir || 'ltr')) === (lang === 'ar' ? 'rtl' : 'ltr'));
      await shot(page, `E-dashboard-${tag}`);
      await axeCheck(page, `Dashboard notice ${tag}`, '[data-profile-notice]');
      await notice(page).locator('[data-profile-missing]').first().click();
      for (const d of ['designation', 'phone', 'photo', 'birthday']) {
        await step(page, d).waitFor({ timeout: 10000 });
        await sleep(400);
        const box = await page.locator('[data-profile-guide] [role="dialog"]').boundingBox();
        check(`the ${d} step fits the screen at ${tag}`, box.x >= -1 && box.x + box.width <= width + 1 && box.y >= -1 && box.y + box.height <= 901, JSON.stringify(box));
        const cut = await page.evaluate(() => [...document.querySelectorAll('[data-profile-guide] footer button, [data-profile-guide] nav button')].filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().height < 43.5).map((b) => b.textContent));
        check(`its buttons are whole and 44 px tall at ${tag}`, cut.length === 0, cut.join(' | '));
        await shot(page, `E-guide-${d}-${tag}`);
        await axeCheck(page, `${d} step ${tag}`, '[data-profile-guide]');
        await page.locator('[data-guide-skip]').click();
      }
      await page.locator('[data-guide-end="missing"]').waitFor({ timeout: 5000 });
      await shot(page, `E-guide-end-${tag}`);
      await next(page);
      await page.goto(`${BASE}/settings#profile`);
      await page.locator('[data-profile-missing-list]').first().waitFor({ timeout: 20000 });
      check(`Settings fits at ${tag}`, await noSideways(page));
      await shot(page, `E-settings-${tag}`);
      await ctx.close();
      const a = await contextFor(admin, { width, lang });
      await a.page.goto(`${BASE}/admin/users`);
      await a.page.locator('[data-profile-line]').first().waitFor({ timeout: 20000 });
      check(`User Management fits at ${tag}`, await noSideways(a.page));
      await shot(a.page, `E-users-${tag}`);
      await a.ctx.close();
    }
  }
  for (const s of [sara.session, admin]) await setLocale(s, 'en');
});

await block('D. Reminders', async () => {
  const count = async () => ({ sara: (await reminders(sara.session)).length, omar: (await reminders(omar.session)).length, nora: (await reminders(nora.session)).length });
  const again = async () => {
    admin = await login('admin');
    for (const [p, u, pw] of [[sara, 'sara'], [omar, 'omar'], [nora, nora.username, nora.own]]) p.session = await login(u, pw);
  };
  await sleep(4000);
  check('none on the day of the update', Object.values(await count()).every((c) => c === 0));
  const early = isOff(2) ? 1 : 2;
  startServer(early, { keep: true });
  await again();
  await sleep(9000);
  check(`none after ${early} day(s)`, Object.values(await count()).every((c) => c === 0), JSON.stringify(await count()));
  let off = 3;
  while (!isOff(off)) off++;
  startServer(off, { keep: true });
  await again();
  await sleep(9000);
  check(`none on a day off (${off} days on)`, Object.values(await count()).every((c) => c === 0), JSON.stringify(await count()));
  let on = off;
  while (isOff(on)) on++;
  startServer(on, { keep: true });
  await again();
  const first = await until(async () => {
    const c = await count();
    return c.sara === 1 && c.omar === 1 && c;
  }, 20000);
  check('the next working day: one each for people with something missing', !!first, JSON.stringify(await count()));
  await sleep(7000);
  const c1 = await count();
  check('…still one after more checks; none for a complete profile', c1.sara === 1 && c1.omar === 1 && c1.nora === 0, JSON.stringify(c1));
  const text = (await reminders(sara.session))[0];
  check('it names what is missing', /designation/i.test(`${text.title} ${text.body}`) && /photo/i.test(`${text.title} ${text.body}`), JSON.stringify(text));
  console.log(`  text: ${text.title} — ${text.body}`);
  startServer(on, { keep: true });
  await again();
  await sleep(8000);
  check('a restart sends nothing again', (await count()).sara === 1);
  // Read, so that the next one is a new notice (an unread one is reworded and moved to the top instead).
  must(await api(sara.session, 'POST', '/notifications/read-all'), 'read');
  let week = on + 7;
  startServer(week - 1 - (isOff(week - 1) ? 2 : 0), { keep: true });
  await again();
  await sleep(8000);
  check('none before a week has passed', (await count()).sara === 1);
  while (isOff(week)) week++;
  startServer(week, { keep: true });
  await again();
  check('a week later: the second', !!(await until(async () => (await count()).sara === 2, 20000)), JSON.stringify(await count()));
  // The notice opens the window.
  const { ctx, page } = await contextFor(sara.session);
  await page.goto(`${BASE}/notifications`);
  const row = page.getByText(text.title, { exact: true }).first();
  await row.waitFor({ timeout: 20000 });
  await shot(page, 'D1-notifications');
  await row.click();
  check('clicking it opens the window', !!(await until(async () => (await guide(page).count()) === 1, 10000)), page.url());
  check('…and the address is tidy', !page.url().includes('complete-profile'), page.url());
  await ctx.close();
  // Switched off by the person: nothing more.
  check('no email was sent about a profile', !mails().some((m) => /profile/i.test(/^Subject: (.*)$/m.exec(m)?.[1] ?? '')));
});

check('no page errors in the browser', errors.length === 0, errors.join(' | '));
await browser.close();
try {
  execFileSync('bash', [KILL, String(PORT)], { stdio: 'ignore' });
} catch {
  /* stopped */
}
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
