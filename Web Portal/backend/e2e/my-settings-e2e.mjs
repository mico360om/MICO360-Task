/* global process, console, fetch, setTimeout, document, window, localStorage, sessionStorage */
// My settings v2 (Dec 2026) end to end, in a real Chrome against a local server: the personal Settings page for an
// Employee (omar), a company Manager (hana) and an administrator, on a computer and a phone, light and dark — the
// categories each one gets, the profile header (edit the name), presets with Undo, the test notice, quiet hours
// saving without a Save button, deep links (old ones too), search, the phone's list → category → back (button and
// Esc), Ctrl+S and /, no sideways scrolling, and an accessibility check (axe) of every category.
//
//   node "Web Portal/backend/e2e/my-settings-e2e.mjs" --web http://localhost:5282 --api http://localhost:4882 [--headed]
//
// - The server: the API on --api (a database seeded with prisma/seed.ts), started with ADMIN_TWO_STEP=off; the
//   website on --web (Vite, VITE_API_URL pointing at --api).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one; axe-core from the audit tools.
// - Screens: MYSET_E2E_OUT, default C:/mico-dev/tmp/mysettings2/e2e. Exit code 0 = all passed. It puts back what it changed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const WEB = arg('web', 'http://localhost:5282').replace(/\/+$/, '');
const API = `${arg('api', WEB).replace(/\/+$/, '')}/api/v1`;
const OUT = path.resolve(process.env.MYSET_E2E_OUT || 'C:/mico-dev/tmp/mysettings2/e2e');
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
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${detail}` : ''}`);
  return ok;
};
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.split('\n')[0]?.slice(0, 300) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 10000, every = 200 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

async function login(identifier) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${API} running with ADMIN_TWO_STEP=off?`);
  return (await r.json()).data;
}
const call = async (session, method, p, body) => {
  const r = await fetch(`${API}${p}`, { method, headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
};

// omar runs projects (escalation rows apply to him); mariam is a plain employee.
const people = { omar: await login('omar'), mariam: await login('mariam'), hana: await login('hana'), admin: await login('admin') };
// What this run changes, to put back at the end.
const omarMe = (await call(people.omar, 'GET', '/users/me')).body.data;
const omarPrefs = (await call(people.omar, 'GET', '/notifications/preferences')).body.data;
const themes = {};
for (const [who, s] of Object.entries(people)) themes[who] = (await call(s, 'GET', '/users/me/preferences')).body.data?.theme ?? null;

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function open(who, { phone = false, scheme = 'light', hash = '' } = {}) {
  const s = people[who];
  await call(s, 'PUT', '/users/me/preferences', { theme: scheme });
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: phone, isMobile: phone, colorScheme: scheme, reducedMotion: 'reduce' });
  await context.addInitScript(
    ({ s, scheme }) => {
      if (sessionStorage.getItem('myset-e2e-init')) return;
      sessionStorage.setItem('myset-e2e-init', '1');
      localStorage.setItem('mico360.accessToken', s.accessToken);
      localStorage.setItem('mico360.refreshToken', s.refreshToken);
      localStorage.setItem('mico360.user', JSON.stringify(s.user));
      localStorage.setItem('mico360.theme', scheme);
    },
    { s, scheme },
  );
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  await page.goto(`${WEB}/settings${hash}`);
  await page.waitForSelector('main#main-content', { timeout: 60000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  return { page, context };
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const categories = (page) => page.$$eval('nav[aria-label="Setting categories"] a', (as) => as.map((a) => a.getAttribute('href')));
async function axe(page, label) {
  // Evaluated, not an inline <script>: the built site served by the server (WEB_ROOT) has a Content Security Policy.
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document.querySelector('main#main-content'), { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], rules: { 'region': { enabled: false } } })).violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes[0]?.target}`));
  check(`${label} passes axe (serious/critical)`, v.length === 0, v.join(' | '));
}

const EMPLOYEE_CATS = ['#account', '#security', '#notifications', '#emails', '#calendar', '#display'];

await block('Each role gets the categories that apply to it (computer)', async () => {
  for (const [who, must, mustNot] of [
    ['mariam', EMPLOYEE_CATS, ['#other']],
    ['omar', EMPLOYEE_CATS, []],
    ['hana', EMPLOYEE_CATS, []],
    ['admin', [...EMPLOYEE_CATS, '#other'], []],
  ]) {
    const { page, context } = await open(who);
    const cats = await until(async () => ((await categories(page)).length ? categories(page) : null));
    check(`${who}: ${must.join(' ')}`, must.every((c) => cats.includes(c)) && mustNot.every((c) => !cats.includes(c)), cats.join(' '));
    await context.close();
  }
});

await block('Employee: only what applies', async () => {
  const { page, context } = await open('mariam', { hash: '#notifications' });
  await page.getByRole('switch', { name: 'Assigned to me: in the app' }).waitFor();
  for (const name of ['Escalations (projects I run): in the app', 'Escalations to admins: in the app', 'Approvals waiting too long: in the app']) check(`no “${name}” for an employee`, (await page.getByRole('switch', { name, exact: true }).count()) === 0);
  await page.goto(`${WEB}/settings#security`);
  await page.getByRole('heading', { name: 'Your devices' }).waitFor();
  check('no two-step card for an employee', (await page.getByRole('heading', { name: 'Two-step sign-in' }).count()) === 0);
  await page.goto(`${WEB}/settings#emails`);
  await page.getByRole('switch', { name: 'Send me the daily email' }).waitFor();
  check('no weekly management summary for an employee', (await page.getByRole('heading', { name: 'Weekly management summary' }).count()) === 0);
  await context.close();
});

await block('Manager and admin keep their extras', async () => {
  let { page, context } = await open('hana', { hash: '#notifications' });
  check('Manager: escalation row for projects they run', await page.getByRole('switch', { name: 'Escalations (projects I run): in the app' }).waitFor().then(() => true));
  check('Manager: no escalations-to-admins row', (await page.getByRole('switch', { name: 'Escalations to admins: in the app' }).count()) === 0);
  await page.goto(`${WEB}/settings#security`);
  check('Manager: two-step sign-in card', await page.getByRole('heading', { name: 'Two-step sign-in' }).waitFor().then(() => true));
  await page.goto(`${WEB}/settings#emails`);
  check('Manager: weekly summary', await page.getByRole('switch', { name: 'Weekly management summary email' }).waitFor().then(() => true));
  await context.close();
  ({ page, context } = await open('admin', { hash: '#other' }));
  check('Admin: Show my projects only', await page.getByRole('switch', { name: 'Show my projects only' }).waitFor().then(() => true));
  await page.goto(`${WEB}/settings#notifications`);
  check('Admin: escalations to admins row', await page.getByRole('switch', { name: 'Escalations to admins: in the app' }).waitFor().then(() => true));
  await context.close();
});

await block('Profile header and Edit profile', async () => {
  const { page, context } = await open('omar');
  const header = page.getByRole('region', { name: 'Your profile' });
  await header.getByRole('button', { name: 'Edit profile' }).waitFor();
  check('header shows the full name, not the username', await until(async () => (await header.textContent()).includes(`${omarMe.firstName} ${omarMe.lastName}`)), await header.textContent());
  check('header asks for a photo', !!(await until(async () => (await header.getByText('Add your photo').count()) === 1)));
  await header.getByRole('button', { name: 'Edit profile' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit profile' });
  await dialog.waitFor();
  await dialog.getByRole('textbox', { name: 'Last name' }).fill('Ahmed-Test');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await dialog.waitFor({ state: 'detached' });
  check('the new name shows at once', await until(async () => (await header.textContent()).includes(`${omarMe.firstName} Ahmed-Test`)));
  const after = (await call(people.omar, 'GET', '/users/me')).body.data;
  check('…and is saved on the server', after.lastName === 'Ahmed-Test');
  await page.screenshot({ path: path.join(OUT, 'omar-profile.png') });
  await call(people.omar, 'PATCH', '/users/me', { firstName: omarMe.firstName, lastName: omarMe.lastName });
  const sneaky = await call(people.omar, 'PATCH', '/users/me', { firstName: omarMe.firstName, companyIds: ['x'], primaryCompanyId: 'x', roleNames: ['ADMIN'] });
  const meAfter = (await call(people.omar, 'GET', '/users/me')).body.data;
  check('the profile route refuses company, primary company and role changes', sneaky.status === 400 && JSON.stringify(meAfter.roles) === JSON.stringify(omarMe.roles) && meAfter.companyName === omarMe.companyName);
  await context.close();
});

await block('Notifications: presets, Undo, Saved, quiet hours, test notice', async () => {
  const { page, context } = await open('omar', { hash: '#notifications' });
  const push = page.getByRole('switch', { name: 'Assigned to me: phone push' });
  await push.waitFor();
  const before = await push.getAttribute('aria-checked');
  const stored = async () => JSON.stringify((await call(people.omar, 'GET', '/notifications/preferences')).body.data.channels ?? {});
  const storedBefore = await stored();
  await page.getByRole('button', { name: 'Quiet', exact: true }).click();
  check('Quiet turns phone push off', await until(async () => (await push.getAttribute('aria-checked')) === 'false'));
  check('…and says Saved', await until(async () => (await page.getByText('Saved', { exact: true }).count()) > 0));
  check('the Quiet preset is marked as chosen', await until(async () => (await page.getByRole('button', { name: 'Quiet', exact: true }).getAttribute('aria-pressed')) === 'true'));
  await page.getByRole('button', { name: 'Undo' }).click();
  check('Undo puts it back', await until(async () => (await push.getAttribute('aria-checked')) === before));
  check('…exactly as stored before (company defaults stay defaults)', await until(async () => (await stored()) === storedBefore), storedBefore);
  check('no “Save quiet hours” button', (await page.getByRole('button', { name: 'Save quiet hours' }).count()) === 0);
  await page.getByRole('radio', { name: 'My own hours (in my time zone)' }).click();
  await page.getByLabel('Quiet from').waitFor();
  await page.getByLabel('Quiet from').fill('21:30');
  check('own quiet hours save as they change', await until(async () => (await call(people.omar, 'GET', '/notifications/preferences')).body.data.quietHours?.start === '21:30'));
  await page.getByRole('button', { name: 'Send me a test notice' }).click();
  check('the test notice says where it went', await until(async () => /Sent/.test((await page.locator('[data-test-notice-result]').textContent()) ?? '')));
  const bell = (await call(people.omar, 'GET', '/notifications?limit=5')).body.data;
  const list = Array.isArray(bell) ? bell : (bell?.items ?? []);
  check('…and is in the bell', list.some((x) => x.type === 'TEST_NOTICE'));
  await page.screenshot({ path: path.join(OUT, 'omar-notifications.png'), fullPage: true });
  await context.close();
  // Put the person's notification settings back as they were.
  await call(people.omar, 'PUT', '/notifications/preferences', { quietHours: omarPrefs.quietHours ?? null });
});

await block('Links, search and the keyboard (computer)', async () => {
  const { page, context } = await open('omar', { hash: '#sms' });
  check('old #sms opens Notifications', await page.getByRole('heading', { level: 2, name: 'Notifications' }).waitFor().then(() => true));
  await page.goto(`${WEB}/settings#time-zone`);
  check('#time-zone opens Calendar & time', await page.getByRole('heading', { level: 2, name: 'Calendar & time' }).waitFor().then(() => true));
  await page.goto(`${WEB}/settings#daily-email`);
  check('#daily-email opens Emails', await page.getByRole('heading', { level: 2, name: 'Emails' }).waitFor().then(() => true));
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('/');
  check('/ goes to the settings search', await until(() => page.evaluate(() => document.activeElement?.getAttribute('placeholder')?.startsWith('Find a setting'))));
  await page.keyboard.type('quiet');
  check('search finds quiet hours', await page.getByRole('heading', { name: 'What reaches you' }).waitFor().then(() => true));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+s');
  check('Ctrl+S says everything is saved', await until(async () => (await page.getByText('Everything is saved — changes save as you make them.').count()) > 0));
  await context.close();
});

await block('Phone: list → category → back', async () => {
  const { page, context } = await open('omar', { phone: true });
  const link = page.getByRole('link', { name: /^Notifications/ });
  await link.waitFor();
  check('the phone opens on the list (no switches yet)', (await page.getByRole('switch', { name: 'Assigned to me: in the app' }).count()) === 0);
  await link.click();
  check('a category opens on its own page', await page.getByRole('heading', { level: 1, name: 'Notifications' }).waitFor().then(() => true));
  await page.getByRole('button', { name: /Settings/ }).first().click();
  check('the back button returns to the list', await link.waitFor().then(() => true));
  await link.click();
  await page.getByRole('heading', { level: 1, name: 'Notifications' }).waitFor();
  await page.locator('h1').click();
  await page.keyboard.press('Escape');
  check('Esc returns to the list too', await link.waitFor({ timeout: 5000 }).then(() => true));
  await context.close();
});

await block('Every category: no sideways scrolling, axe, light and dark, computer and phone', async () => {
  for (const who of ['mariam', 'omar', 'hana', 'admin']) {
    for (const phone of [false, true]) {
      for (const scheme of ['light', 'dark']) {
        const { page, context } = await open(who, { phone, scheme });
        const cats = phone ? await page.$$eval('[data-my-settings="list"] nav a', (as) => as.map((a) => a.getAttribute('href'))) : await until(async () => ((await categories(page)).length ? categories(page) : null));
        for (const c of cats) {
          await page.goto(`${WEB}/settings${c}`);
          await page.waitForLoadState('networkidle').catch(() => {});
          await sleep(300);
          const label = `${who} ${phone ? 'phone' : 'computer'} ${scheme} ${c}`;
          if (!(await noSideways(page))) check(`${label}: no sideways scrolling`, false);
          if (scheme === 'light' || c === '#notifications') await axe(page, label);
          if (c === '#notifications' || c === '#profile') await page.screenshot({ path: path.join(OUT, `${who}-${phone ? 'phone' : 'desktop'}-${scheme}-${c.slice(1)}.png`), fullPage: true });
        }
        check(`${who} ${phone ? 'phone' : 'computer'} ${scheme}: ${cats.length} categories, none scrolls sideways`, cats.length >= 6);
        await context.close();
      }
    }
  }
});

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
for (const [who, s] of Object.entries(people)) await call(s, 'PUT', '/users/me/preferences', { theme: themes[who] });
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
