/* global process, console, fetch, document, window */
// Birthdays (owner, 20 Dec 2026) end to end, in a real Chrome against local servers that serve the built website, with
// the birthday clock moved (BIRTHDAY_CLOCK_OFFSET_MS, a TEST server only) and the email test mailbox — never a real
// email, push or SMS. The script starts and restarts the server itself (bday-srv.sh) on one database:
//
//   A. 07:00 company time: Edit user (an administrator sets Omar's birthday to today), My settings (Sara sets her own,
//      with a year), the share switch (Hana keeps hers private), Import "Fill in missing details" (Bilal: tomorrow;
//      Omar's is never overwritten). Nothing is sent before 08:00.
//   B. 09:00 (restart, the check every 3 s): each person greeted once (bell + email); every colleague gets ONE notice
//      naming Omar and Sara (never Hana); a birthday entered late (Yusuf) is told by itself; nothing ever twice.
//   C. Restart again: nothing sent again. Then the pages — Dashboard (greeting and Birthdays today), Today's birthdays,
//      the Birthdays page (administrator; company Manager; an employee refused), the person card (no year for
//      colleagues) — in English and Arabic at 390, 768 and 1440 px (no sideways scrolling, axe), with screenshots.
//
//   node "Web Portal/backend/e2e/birthdays-e2e.mjs" [--headed]
//
// Env: BDAY_SRV (default C:/mico-dev/db/bday-srv.sh), BDAY_KILL, BDAY_DB_PORT (3598), BDAY_E2E_OUT (screens).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const flag = (name) => process.argv.includes(`--${name}`);
const PORT = Number(process.env.BDAY_HP || 4740);
const BASE = `http://localhost:${PORT}`;
const DBP = process.env.BDAY_DB_PORT || '3598';
const SRV = process.env.BDAY_SRV || 'C:/mico-dev/db/bday-srv.sh';
const KILL = process.env.BDAY_KILL || 'C:/mico-dev/db/bday-kill.sh';
const NAME = 'e2e';
const MAIL = `C:/mico-dev/tmp/bday/srv-${NAME}/mail`;
const OUT = path.resolve(process.env.BDAY_E2E_OUT || 'C:/mico-dev/tmp/bday/screens');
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
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 400) ?? e}`);
    if (current) await current.screenshot({ path: path.join(OUT, `fail-${title.replace(/[^A-Za-z0-9]+/g, '-')}.png`), fullPage: true }).catch(() => {});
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

// ── the company's clock: Asia/Muscat (UTC+4, no summer time) ──
const MUSCAT = 4 * 3600_000;
const muscatNow = new Date(Date.now() + MUSCAT);
const TODAY = muscatNow.toISOString().slice(0, 10);
const [TY, TM, TD] = TODAY.split('-').map(Number);
const tomorrow = new Date(Date.UTC(TY, TM - 1, TD + 1));
/** The offset that makes the birthday clock read hh:mm today in Muscat. */
const offsetTo = (hh, mm = 0) => Date.UTC(TY, TM - 1, TD, hh, mm) - MUSCAT - Date.now();

function startServer(hh, { keep, sweepMs = 3000 } = {}) {
  try {
    execFileSync('bash', [KILL, String(PORT)], { stdio: 'ignore' });
  } catch {
    /* nothing to stop */
  }
  const env = { ...process.env, BDAY_HP: String(PORT), ...(keep ? { BDAY_KEEP_DB: '1' } : {}) };
  const extra = [`BIRTHDAY_CLOCK_OFFSET_MS=${offsetTo(hh)}`, `BIRTHDAY_SWEEP_MS=${sweepMs}`, 'BIRTHDAY_SPREAD_MS=0', 'ADMIN_TWO_STEP=off'];
  // The mail folder survives a restart (bday-srv.sh clears it): keep a copy of what was sent.
  const saved = keep && fs.existsSync(MAIL) ? fs.readdirSync(MAIL).map((f) => [f, fs.readFileSync(path.join(MAIL, f))]) : [];
  console.log(execFileSync('bash', [SRV, NAME, DBP, ...extra], { env, encoding: 'utf8', timeout: 400_000 }).trim());
  fs.mkdirSync(MAIL, { recursive: true });
  for (const [f, b] of saved) fs.writeFileSync(path.join(MAIL, f), b);
}

async function login(identifier, tries = 5) {
  // After a restart the old server's kept-alive socket can be reset once: try again.
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ identifier, password: PASSWORD, acceptChallenge: true }) }).catch(async (e) => {
    if (tries <= 1) throw e;
    await sleep(1000);
    return null;
  });
  if (!r) return login(identifier, tries - 1);
  return loginBody(r, identifier);
}
async function loginBody(r, identifier) {
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in as ${identifier} failed (${r.status})`);
  return body.data;
}
const api = async (session, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = r.headers.get('content-type') ?? '';
  if (!type.includes('json')) return { status: r.status, type, size: (await r.arrayBuffer()).byteLength };
  const text = await r.text();
  return { status: r.status, type, body: text ? JSON.parse(text) : null };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};
const BDAY_TYPES = ['BIRTHDAY_GREETING', 'BIRTHDAYS', 'BIRTHDAYS_TEAM'];
const notices = async (s) => (must(await api(s, 'GET', '/notifications?limit=100'), 'notices') ?? []).filter((x) => BDAY_TYPES.includes(x.type));
const mails = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL).filter((f) => f.endsWith('.txt')).map((f) => fs.readFileSync(path.join(MAIL, f), 'utf8')) : []);
// The greeting's subject rotates ("Happy birthday, …", "Many happy returns, …"): match every variant.
const birthdayMails = () => mails().filter((m) => /birthday|happy returns/i.test(/^Subject: (.*)$/m.exec(m)?.[1] ?? ''));

// ─────────────────────────────────────────── A. 07:00 ───────────────────────────────────────────
startServer(7);
let admin = await login('admin');
const people = must(await api(admin, 'GET', '/users'), 'users');
const idOf = (u) => people.find((p) => p.username === u)?.id;
const ids = Object.fromEntries(['omar', 'sara', 'bilal', 'zara', 'hassan', 'nadia', 'yusuf', 'mariam', 'imran', 'hana'].map((u) => [u, idOf(u)]));
let sara = await login('sara');
let hana = await login('hana');

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function contextFor(session, { width = 1440, height = 900, lang = 'en', phone = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', bypassCSP: true, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(({ s, l }) => {
    if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
    localStorage.setItem('mico360.theme', 'light');
    localStorage.setItem('mico360.lang', l);
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
    sessionStorage.setItem('e2e.ready', '1');
  }, { s: session, l: lang });
  const page = await ctx.newPage();
  current = page;
  page.on('pageerror', (e) => errors.push(`${width}/${lang}: ${e.message}`));
  return { ctx, page };
}
const setLocale = async (session, locale) => must(await api(session, 'PUT', '/users/me/preferences', { locale }), `locale ${locale}`);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
async function axeCheck(page, name, selector) {
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async (sel) => {
    const r = await window.axe.run(sel ? document.querySelector(sel) : document, { resultTypes: ['violations'] });
    return r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((nn) => nn.target).join(' ; ')}`);
  }, selector ?? null);
  check(`${name}: no serious or critical accessibility problems (axe)`, v.length === 0, v.join(' | '));
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

await block('A. Edit user: an administrator sets Omar’s birthday (day and month)', async () => {
  const { ctx, page } = await contextFor(admin);
  await page.goto(`${BASE}/admin/users`);
  const edit = page.getByRole('button', { name: /^Edit omar$/ });
  await edit.first().waitFor({ timeout: 20000 });
  await edit.first().click();
  const box = page.locator('[data-person-birthday]');
  await box.waitFor({ timeout: 15000 });
  await box.scrollIntoViewIfNeeded();
  await shot(page, 'A1-edit-user-before');
  await box.locator('select[id$="-month"]').selectOption(String(TM));
  await box.locator('select[id$="-day"]').selectOption(String(TD));
  await box.getByRole('button', { name: 'Save birthday' }).click();
  check('Edit user saves it', !!(await until(async () => must(await api(admin, 'GET', `/users/${ids.omar}/birthday`), 'omar').day === TD)));
  check('…and says Saved', !!(await until(async () => (await box.getByText('Saved').count()) > 0)));
  await shot(page, 'A2-edit-user-saved');
  await axeCheck(page, 'Edit user with Birthday', '[role="dialog"]');
  const bad = await api(admin, 'PUT', `/users/${ids.omar}/birthday`, { month: 4, day: 31 });
  check('31 April is refused in words', bad.status === 400 && /April has only 30 days/.test(JSON.stringify(bad.body)), JSON.stringify(bad.body));
  check('an employee can’t set someone else’s', (await api(sara, 'PUT', `/users/${ids.omar}/birthday`, { month: 1, day: 1 })).status === 403);
  await ctx.close();
});

await block('A. My settings: Sara sets her own birthday (with a year) and keeps it shared', async () => {
  const { ctx, page } = await contextFor(sara);
  await page.goto(`${BASE}/settings#birthday`);
  const card = page.locator('[data-birthday-settings]');
  await card.waitFor({ timeout: 20000 });
  await card.locator('select[id$="-month"]').selectOption(String(TM));
  await card.locator('select[id$="-day"]').selectOption(String(TD));
  await card.getByLabel('Year (optional)').fill('1990');
  check('the hint shows what colleagues see (no year)', /Colleagues see “\d+ [A-Z][a-z]+”/.test(await card.innerText()), await card.innerText());
  await card.getByRole('button', { name: 'Save birthday' }).click();
  check('My settings saves it (year kept for her)', !!(await until(async () => {
    const b = must(await api(sara, 'GET', '/users/me/birthday'), 'mine');
    return b.day === TD && b.year === 1990 && b.shared === true;
  })));
  check('the share switch is on by default', (await card.getByRole('switch', { name: 'Let colleagues know about my birthday' }).getAttribute('aria-checked')) === 'true');
  await shot(page, 'A3-my-settings-1440-en');
  await axeCheck(page, 'My settings Birthday', '[data-birthday-settings]');
  await ctx.close();
  // Hana keeps hers private: greeted, but in nobody's list.
  must(await api(hana, 'PUT', '/users/me/birthday', { month: TM, day: TD, shared: false }), 'hana private');
  // Omar keeps the company's quiet hours: his greeting EMAIL goes at the run anyway (owner, 20 Dec 2026), whatever
  // the real hour this test runs at.
});

await block('A. Import: “Fill in missing details” fills only an empty birthday', async () => {
  const req = { fileName: 'people.csv', headers: ['Email', 'First name', 'Last name', 'Birthday'], matches: ['email', 'firstName', 'lastName', 'birthday'], rows: [{ rowNumber: 2, cells: ['bilal@mico360.test', 'Bilal', 'Ahmed', `${tomorrow.getUTCDate()}/${tomorrow.getUTCMonth() + 1}`] }, { rowNumber: 3, cells: ['omar@mico360.test', 'Omar', 'Ahmed', '1/1'] }], fillMissing: true };
  const pre = must(await api(admin, 'POST', '/imports/users/preview', req), 'preview');
  check('Bilal (none) will be filled; Omar (has one) is skipped', pre.rows[0].status === 'ready' && /Birthday/.test(pre.rows[0].reason ?? '') && pre.rows[1].status === 'skipped', JSON.stringify(pre.rows));
  const run = must(await api(admin, 'POST', '/imports/users', req), 'run');
  check('the import fills it in', run.counts.filled === 1, JSON.stringify(run.counts));
  const b = must(await api(admin, 'GET', `/users/${ids.bilal}/birthday`), 'bilal');
  const o = must(await api(admin, 'GET', `/users/${ids.omar}/birthday`), 'omar');
  check('Bilal’s is tomorrow; Omar’s unchanged', b.month === tomorrow.getUTCMonth() + 1 && b.day === tomorrow.getUTCDate() && o.day === TD && o.month === TM, `${JSON.stringify(b)} ${JSON.stringify(o)}`);
  const xlsx = await api(admin, 'GET', '/birthdays/manage/missing.xlsx');
  check('the “no birthday yet” Excel downloads', xlsx.status === 200 && xlsx.size > 1000, `${xlsx.status} ${xlsx.size}`);
});

await block('A. Before 08:00 nothing is sent', async () => {
  await sleep(8000);
  check('no birthday notices at 07:00', (await notices(admin)).length === 0 && (await notices(sara)).length === 0);
  check('no birthday email at 07:00', birthdayMails().length === 0);
});

// ─────────────────────────────────────────── B. 09:00 ───────────────────────────────────────────
startServer(9, { keep: true });
admin = await login('admin');
sara = await login('sara');
hana = await login('hana');
const omar = await login('omar');
const zara = await login('zara');
const yusuf = await login('yusuf');

await block('B. 09:00: greeted once each; one combined notice per colleague', async () => {
  check('Omar gets his greeting', !!(await until(async () => (await notices(omar)).some((x) => x.type === 'BIRTHDAY_GREETING'), 30000)));
  await sleep(4000);
  const o = await notices(omar);
  check('…once, worded for him', o.filter((x) => x.type === 'BIRTHDAY_GREETING').length === 1 && /Omar/.test(o.find((x) => x.type === 'BIRTHDAY_GREETING').title), JSON.stringify(o));
  check('Sara and Hana (private) are greeted too', (await notices(sara)).filter((x) => x.type === 'BIRTHDAY_GREETING').length === 1 && (await notices(hana)).filter((x) => x.type === 'BIRTHDAY_GREETING').length === 1);
  const z = await notices(zara);
  check('Zara gets ONE notice naming Omar and Sara, not Hana', z.length === 1 && /Omar Ahmed/.test(z[0].body) && /Sara Ahmed/.test(z[0].body) && !/Hana/.test(`${z[0].title} ${z[0].body}`), JSON.stringify(z));
  check('…titled “2 birthdays today”', /2/.test(z[0].title), z[0]?.title);
  check('Omar is told about Sara (not himself)', o.filter((x) => x.type !== 'BIRTHDAY_GREETING').length === 1 && !/Omar/.test(o.find((x) => x.type !== 'BIRTHDAY_GREETING').body));
  const greetMails = birthdayMails();
  check('a greeting email to Omar in the test mailbox', greetMails.some((m) => m.startsWith('To: omar@mico360.test')), greetMails.length);
  check('no email for the daily list', !mails().some((m) => m.startsWith('To: zara@mico360.test') && /birthday/i.test(m)));
});

await block('B. A birthday entered late is told by itself', async () => {
  must(await api(admin, 'PUT', `/users/${ids.yusuf}/birthday`, { month: TM, day: TD }), 'yusuf');
  check('Yusuf is greeted at the next check', !!(await until(async () => (await notices(yusuf)).some((x) => x.type === 'BIRTHDAY_GREETING'), 20000)));
  await sleep(4000);
  const z = await notices(zara);
  const latest = z.find((x) => /Yusuf/.test(x.body));
  check('Zara gets a second notice with only Yusuf', z.length === 2 && latest && !/Omar|Sara/.test(latest.body), JSON.stringify(z.map((x) => x.body)));
});

// ─────────────────────────────────────────── C. restart ───────────────────────────────────────────
const before = { zara: (await notices(zara)).length, omar: (await notices(omar)).length, mails: birthdayMails().length };
startServer(10, { keep: true });
admin = await login('admin');
sara = await login('sara');
hana = await login('hana');
const omar2 = await login('omar');
const zara2 = await login('zara');

await block('C. A restart sends nothing again', async () => {
  await sleep(9000);
  check('no new notices after a restart (and the checks since)', (await notices(zara2)).length === before.zara && (await notices(omar2)).length === before.omar, `${(await notices(zara2)).length} ${before.zara}`);
  check('no new greeting email', birthdayMails().length === before.mails);
});

await block('C. Who sees what', async () => {
  const page = must(await api(admin, 'GET', '/birthdays/manage'), 'manage');
  const up = page.upcoming.map((x) => x.name);
  check('the Birthdays page: today Omar, Sara, Yusuf; tomorrow Bilal; never Hana (private)', ['Omar Ahmed', 'Sara Ahmed', 'Yusuf Ahmed', 'Bilal Ahmed'].every((x) => up.includes(x)) && !up.includes('Hana Ahmed'), up.join(', '));
  check('…no year anywhere on the page', !JSON.stringify(page.upcoming).includes('1990'));
  check('this year’s greetings: 4, with how many were told', page.sent.length === 4 && page.sent.find((s) => s.name === 'Omar Ahmed')?.toldCount >= 9, JSON.stringify(page.sent));
  check('the company Manager has the Birthdays page', (await api(hana, 'GET', '/birthdays/manage')).status === 200);
  check('an employee is refused it', (await api(sara, 'GET', '/birthdays/manage')).status === 403);
  const card = must(await api(omar2, 'GET', `/people/${ids.sara}/card`), 'card');
  check('a colleague’s card shows day and month, never the year', card.extra?.birthday?.day === TD && card.extra.birthday.year === undefined, JSON.stringify(card.extra));
  const hcard = must(await api(omar2, 'GET', `/people/${ids.hana}/card`), 'hana card');
  check('a private birthday is not on the card', !hcard.extra?.birthday, JSON.stringify(hcard.extra));
  const today = must(await api(zara2, 'GET', '/birthdays/today'), 'today');
  check('Today’s birthdays for Zara: Omar, Sara, Yusuf', today.people.length === 3, JSON.stringify(today.people.map((x) => x.name)));
  const companyId = must(await api(admin, 'GET', '/me/companies'), 'companies').companies[0].id;
  check('“Phone alert to the close circle” is on by default', page.companies?.find((x) => x.id === companyId)?.circlePush === true, JSON.stringify(page.companies));
  check('an employee can’t change it', (await api(sara, 'PUT', `/birthdays/companies/${companyId}`, { circlePush: false })).status === 403);
  const hanaOff = await api(hana, 'PUT', `/birthdays/companies/${companyId}`, { circlePush: false });
  check('the company Manager switches it off', hanaOff.status === 200 && hanaOff.body?.data?.circlePush === false, JSON.stringify(hanaOff.body));
  must(await api(admin, 'PUT', `/birthdays/companies/${companyId}`, { circlePush: true }), 'back on');
  const me = must(await api(omar2, 'GET', '/users/me'), 'me');
  check('GET /users/me says it’s Omar’s birthday', me.birthdayToday === true);
});

await block('C. The pages in English and Arabic at 390, 768 and 1440 px', async () => {
  for (const lang of ['en', 'ar']) {
    for (const s of [admin, omar2, zara2, sara]) await setLocale(s, lang);
    for (const width of [390, 768, 1440]) {
      const tag = `${width}-${lang}`;
      const phone = width < 768;
      // Omar's Dashboard: the greeting and the cake on the top bar.
      {
        const { ctx, page } = await contextFor(omar2, { width, lang, phone });
        await page.goto(`${BASE}/dashboard`);
        const greet = page.locator('[data-birthday-greeting]');
        check(`Omar’s Dashboard greets him at ${tag}`, !!(await until(async () => (await greet.count()) > 0, 20000)));
        check(`the top bar has the cake chip at ${tag}`, !!(await until(async () => (await page.locator('[data-birthday-chip]').count()) > 0, 10000)));
        check(`the Dashboard fits at ${tag}`, await noSideways(page));
        await shot(page, `C-dashboard-omar-${tag}`);
        if (width === 1440) await axeCheck(page, `Dashboard on a birthday ${tag}`, '[data-birthday-dashboard]');
        await ctx.close();
      }
      // Zara: the Dashboard card and Today's birthdays.
      {
        const { ctx, page } = await contextFor(zara2, { width, lang, phone });
        await page.goto(`${BASE}/birthdays`);
        const list = page.locator('[data-birthdays-list] li');
        check(`Today’s birthdays lists 3 at ${tag}`, !!(await until(async () => (await list.count()) === 3, 20000)));
        check(`Today’s birthdays fits at ${tag}`, await noSideways(page));
        await shot(page, `C-today-${tag}`);
        if (width === 1440) await axeCheck(page, `Today’s birthdays ${tag}`);
        await page.goto(`${BASE}/dashboard`);
        check(`Zara’s Dashboard shows Birthdays today at ${tag}`, !!(await until(async () => (await page.locator('[data-birthday-today-card]').count()) > 0, 20000)));
        await shot(page, `C-dashboard-zara-${tag}`);
        await ctx.close();
      }
      // The administrator's Birthdays page (each tab).
      {
        const { ctx, page } = await contextFor(admin, { width, lang, phone });
        await page.goto(`${BASE}/admin/birthdays`);
        await page.locator('[data-birthday-upcoming]').waitFor({ timeout: 20000 });
        if (width === 1440 && lang === 'en') {
          const sw = page.locator('[data-birthday-alerts] [role="switch"]').first();
          check('the Birthdays page shows the company’s phone-alert switch, on', (await sw.getAttribute('aria-checked')) === 'true');
          await sw.click();
          check('…a click turns it off (saved)', !!(await until(async () => must(await api(admin, 'GET', '/birthdays/manage'), 'manage').companies.every((x) => x.circlePush === false))));
          await shot(page, 'C-admin-alert-off');
          await sw.click();
          check('…and on again', !!(await until(async () => must(await api(admin, 'GET', '/birthdays/manage'), 'manage').companies.every((x) => x.circlePush === true))));
        }
        check(`the Birthdays page fits at ${tag}`, await noSideways(page));
        await shot(page, `C-admin-upcoming-${tag}`);
        if (width === 1440) await axeCheck(page, `Birthdays page ${tag}`);
        await page.getByRole('tab').nth(1).click();
        await page.locator('[data-birthday-sent]').waitFor({ timeout: 10000 });
        check(`Greeted this year fits at ${tag}`, await noSideways(page));
        await shot(page, `C-admin-sent-${tag}`);
        await page.getByRole('tab').nth(2).click();
        await page.locator('[data-birthday-missing]').waitFor({ timeout: 10000 });
        await shot(page, `C-admin-missing-${tag}`);
        await ctx.close();
      }
      // Sara's My settings card.
      {
        const { ctx, page } = await contextFor(sara, { width, lang, phone });
        await page.goto(`${BASE}/settings#birthday`);
        await page.locator('[data-birthday-settings]').waitFor({ timeout: 20000 });
        const tops = await page.locator('[data-birthday-settings]').locator('select, input[inputmode=numeric]').evaluateAll((els) => els.map((x) => Math.round(x.getBoundingClientRect().top)));
        check(`Day, Month and Year are on one line at ${tag}`, tops.length === 3 && Math.max(...tops) - Math.min(...tops) <= 2, tops.join());
        await page.locator('#birthday').scrollIntoViewIfNeeded();
        await page.locator('#birthday').screenshot({ path: path.join(OUT, `D-birthday-card-${tag}.png`) });
        check(`My settings Birthday fits at ${tag}`, await noSideways(page));
        await shot(page, `C-settings-${tag}`);
        await ctx.close();
      }
    }
  }
  for (const s of [admin, omar2, zara2, sara]) await setLocale(s, 'en');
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
