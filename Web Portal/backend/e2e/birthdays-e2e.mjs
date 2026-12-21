/* global process, console, fetch, document, window */
// Birthdays (owner, 20 Dec 2026) end to end, in a real Chrome against local servers that serve the built website, with
// the birthday clock moved (BIRTHDAY_CLOCK_OFFSET_MS, a TEST server only) and the email test mailbox — never a real
// email, push or SMS. The script starts and restarts the server itself (bday-srv.sh) on one database:
//
// 21 Dec 2026 (improvements): who is told (close circle only, the whole company, a department's own choice), a company's
// own greetings in both languages with the card, "Ask for it", "Prefers not to say", Add beside a name, the history with
// every recipient, Activity, filters, search and pages of 25, company Managers reading only.
//
//   A. 07:00 company time: Edit user (an administrator sets Omar's birthday to today), My settings (Sara sets her own,
//      with a year), the share switch (Hana keeps hers private), Import "Fill in missing details" (Bilal: tomorrow;
//      Omar's is never overwritten). Nothing is sent before 08:00.
//   B. 09:00 (restart, the check every 3 s): each person greeted once (bell + email); their close circle gets ONE
//      notice naming Omar and Sara (never Hana), others none until the company chooses everyone; a birthday entered late (Yusuf) is told by itself; nothing ever twice.
//   C. Restart again: nothing sent again. Then the pages — Dashboard (greeting and Birthdays today), Today's birthdays,
//      the Birthdays page (administrator; company Manager; an employee refused), the person card (no year for
//      colleagues) — in English and Arabic at 390, 768 and 1440 px (no sideways scrolling, axe), with screenshots.
//
//   node "Web Portal/backend/e2e/birthdays-e2e.mjs" [--headed]
//
// Env: BDAY_SRV (default C:/mico-dev/db/bday2-srv.sh), BDAY_KILL, BDAY_DB_PORT (3598), BDAY_E2E_OUT (screens).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const flag = (name) => process.argv.includes(`--${name}`);
const PORT = Number(process.env.BDAY_HP || 4740);
const BASE = `http://localhost:${PORT}`;
const DBP = process.env.BDAY_DB_PORT || '3598';
const SRV = process.env.BDAY_SRV || 'C:/mico-dev/db/bday2-srv.sh';
const KILL = process.env.BDAY_KILL || 'C:/mico-dev/db/bday2-kill.sh';
const NAME = 'e2e';
const MAIL = `${process.env.BDAY_TMP || 'C:/mico-dev/tmp/bday2'}/srv-${NAME}/mail`;
const OUT = path.resolve(process.env.BDAY_E2E_OUT || 'C:/mico-dev/tmp/bday2/screens');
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
  const extra = [`BIRTHDAY_CLOCK_OFFSET_MS=${offsetTo(hh)}`, `BIRTHDAY_SWEEP_MS=${sweepMs}`, 'BIRTHDAY_SPREAD_MS=0', 'ADMIN_TWO_STEP=off', 'TRAINING_TOUR_AUTO=off'] /* no first-sign-in windows over the pages */;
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
const askNotices = async (s) => (must(await api(s, 'GET', '/notifications?limit=100'), 'notices') ?? []).filter((x) => x.type === 'BIRTHDAY_ASK');
const BDAY_TYPES = ['BIRTHDAY_GREETING', 'BIRTHDAYS', 'BIRTHDAYS_TEAM'];
const notices = async (s) => (must(await api(s, 'GET', '/notifications?limit=100'), 'notices') ?? []).filter((x) => BDAY_TYPES.includes(x.type));
const mails = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL).filter((f) => f.endsWith('.txt')).map((f) => fs.readFileSync(path.join(MAIL, f), 'utf8')) : []);
// The greeting's subject rotates ("Happy birthday, …", "Many happy returns, …"): match every variant.
const birthdayMails = () => mails().filter((m) => /birthday|happy returns|A great day|يومك سعيد/i.test(/^Subject: (.*)$/m.exec(m)?.[1] ?? ''));

// ─────────────────────────────────────────── A. 07:00 ───────────────────────────────────────────
startServer(7);
let admin = await login('admin');
const people = must(await api(admin, 'GET', '/users'), 'users');
const CO = must(await api(admin, 'GET', '/me/companies'), 'companies').companies[0].id;
const idOf = (u) => people.find((p) => p.username === u)?.id;
const ids = Object.fromEntries(['omar', 'sara', 'bilal', 'zara', 'hassan', 'nadia', 'yusuf', 'mariam', 'imran', 'hana'].map((u) => [u, idOf(u)]));
must(await api(admin, 'PUT', `/companies/${CO}`, { name: 'Contoso' }), 'the test company’s name');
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

await block('A. Birthdays page: who is missing — Add, Ask for it, Prefers not to say', async () => {
  const { ctx, page } = await contextFor(admin);
  await page.goto(`${BASE}/admin/birthdays`);
  const guide = page.locator('[data-birthday-guide]');
  await guide.waitFor({ timeout: 20000 });
  check('the guide says how many birthdays are added', /\d+ of \d+ birthdays added/.test(await guide.innerText()), await guide.innerText());
  await shot(page, 'A4-guide-1440');
  await guide.getByRole('button', { name: 'Add or ask for birthdays' }).click();
  const list = page.locator('[data-birthday-missing]');
  await list.waitFor();
  // Add: Imran, in 5 days.
  const in5 = new Date(Date.UTC(TY, TM - 1, TD + 5));
  await page.getByRole('button', { name: 'Add the birthday of Imran Ahmed' }).click();
  const dialog = page.getByRole('dialog', { name: 'Birthday of Imran Ahmed' });
  await dialog.locator('select[id$="-month"]').selectOption(String(in5.getUTCMonth() + 1));
  await dialog.locator('select[id$="-day"]').selectOption(String(in5.getUTCDate()));
  await dialog.getByLabel('Year (optional)').fill('1996');
  await axeCheck(page, 'Add a birthday', '[data-birthday-add-dialog]');
  await shot(page, 'A5-add-dialog');
  await dialog.getByRole('button', { name: 'Save birthday' }).click();
  check('Add saves it and Imran leaves the list', !!(await until(async () => (await page.getByText('Birthday of Imran Ahmed saved.').count()) > 0 && (await list.locator('[data-birthday-row="Imran Ahmed"]').count()) === 0)));
  // Ask: only after confirming, once in 7 days, the bell only.
  await page.getByRole('button', { name: 'Ask Nadia Ahmed for their birthday' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Ask Nadia Ahmed for their birthday?' });
  await confirm.waitFor();
  const nadia = await login('nadia');
  check('nothing goes before the confirmation', (await askNotices(nadia)).length === 0);
  await axeCheck(page, 'Ask for it (confirmation)', '[role="alertdialog"]');
  await confirm.getByRole('button', { name: 'Send the notice' }).click();
  check('…then Nadia has one notice in the bell', !!(await until(async () => (await askNotices(nadia)).length === 1)));
  check('the page says one person was asked, and shows the day', !!(await until(async () => (await page.getByText('1 person was asked.').count()) > 0 && /Asked on/.test(await list.locator('[data-birthday-row="Nadia Ahmed"]').innerText()))));
  const again = must(await api(admin, 'POST', '/birthdays/ask', { userIds: [ids.nadia] }), 'again');
  check('asking again within 7 days sends nothing', again.asked === 0 && again.skipped[0].reason === 'recent' && (await askNotices(nadia)).length === 1, JSON.stringify(again));
  check('no email went for it', !mails().some((m) => m.startsWith('To: nadia@mico360.test')));
  // Prefers not to say: Hassan, then undone, then marked again.
  await page.getByRole('button', { name: 'Hassan Ahmed prefers not to say' }).click();
  await page.getByRole('button', { name: 'Take off the list' }).click();
  check('Hassan leaves the list', !!(await until(async () => (await list.locator('[data-birthday-row="Hassan Ahmed"]').count()) === 0)));
  const no = must(await api(admin, 'POST', '/birthdays/ask', { userIds: [ids.hassan, ids.omar] }), 'declined');
  check('he is never asked, nor someone who has a birthday', no.asked === 0 && no.skipped.map((x) => x.reason).sort().join() === 'declined,has', JSON.stringify(no));
  await page.locator('[data-birthday-declined] summary').click();
  await page.getByRole('button', { name: 'Put Hassan Ahmed back on the list' }).click();
  check('Undo puts him back', !!(await until(async () => (await list.locator('[data-birthday-row="Hassan Ahmed"]').count()) === 1)));
  await shot(page, 'A6-missing-1440');
  await ctx.close();
  // The notice opens the person's own birthday setting.
  const { ctx: c2, page: p2 } = await contextFor(nadia);
  await p2.goto(`${BASE}/notifications`);
  await p2.getByText('Please add your birthday').first().click();
  check('the notice opens My settings → Birthday', !!(await until(async () => /\/settings#birthday$/.test(p2.url()) && (await p2.locator('[data-birthday-settings]').count()) > 0)), p2.url());
  await c2.close();
  for (const who of [sara, hana]) check('only administrators ask', (await api(who, 'POST', '/birthdays/ask', { userIds: [ids.zara] })).status === 403);
});

await block('A. Settings: the greeting in both languages, the card, a department’s own choice', async () => {
  const dept = must(await api(admin, 'POST', '/departments', { name: 'Contoso Yard', companyId: CO }), 'department');
  must(await api(admin, 'PUT', `/users/${ids.yusuf}`, { departmentId: dept.id }), 'yusuf’s department');
  const { ctx, page } = await contextFor(admin);
  await page.goto(`${BASE}/admin/birthdays?tab=settings`);
  const who = page.locator('[data-birthday-section="who"]');
  await who.waitFor({ timeout: 20000 });
  check('“Close circle only” is chosen (the value from before)', await who.getByRole('radio', { name: /Close circle only/ }).isChecked());
  check('an example says who would be told', /Example: .+ (close colleague|told)/.test(await page.locator('[data-birthday-example]').innerText()), await page.locator('[data-birthday-example]').innerText());
  check('the built-in greetings show until one is written', (await page.locator('[data-birthday-wordings="built-in"] li').count()) === 4);
  // Contoso Yard: the whole company.
  await who.getByText('A different choice for a department').click();
  await who.getByRole('button', { name: /Who is told for Contoso Yard/ }).or(who.getByRole('combobox', { name: /Who is told for Contoso Yard/ })).first().click();
  await page.getByRole('option', { name: /The whole company/ }).click();
  check('Contoso Yard tells the whole company', !!(await until(async () => must(await api(admin, 'GET', '/birthdays/settings'), 'settings').departments.find((d) => d.id === dept.id)?.circle === false)));
  // A greeting of our own: an unknown {word} is refused in words, then saved in both languages.
  await page.getByRole('button', { name: 'Write your own greeting' }).click();
  const form = page.locator('[data-birthday-wording-form]');
  const [titleEn, titleAr] = [form.getByLabel(/^Title/).nth(0), form.getByLabel(/^Title/).nth(1)];
  const [bodyEn, bodyAr] = [form.getByLabel(/^Message/).nth(0), form.getByLabel(/^Message/).nth(1)];
  await titleEn.fill('A great day, {nickname}!');
  await bodyEn.fill('<b>All of us</b> at {company} are proud of you.');
  await form.getByRole('button', { name: 'Save greeting' }).click();
  check('an unknown {word} is refused in plain words', !!(await until(async () => /“\{nickname\}” can’t be filled in\. Use only \{name\} and \{company\}/.test(await form.innerText()))), await form.innerText());
  await titleEn.fill('A great day, ');
  await form.getByRole('button', { name: '+ Name' }).first().click();
  await titleEn.press('End');
  await titleEn.type('!');
  await titleAr.fill('يومك سعيد يا {name}!');
  await bodyAr.fill('كلنا في {company} فخورون بك.');
  const preview = page.locator('[data-birthday-preview="en"]');
  check('the preview follows what is typed, as plain text', !!(await until(async () => /A great day, Sara!/.test(await preview.innerText()) && /<b>All of us<\/b> at/.test(await preview.innerText()))), await preview.innerText().catch(() => ''));
  check('…in the email too, escaped', !!(await until(async () => /&lt;b&gt;All of us&lt;\/b&gt;/.test(await preview.locator('iframe').getAttribute('srcdoc')))));
  await page.locator('[data-birthday-section="preview"]').getByRole('button', { name: 'Arabic' }).click();
  check('…and in Arabic', !!(await until(async () => /يومك سعيد يا سارة/.test(await page.locator('[data-birthday-preview="ar"]').innerText()))));
  await shot(page, 'A7-settings-editing-1440');
  await form.getByRole('button', { name: 'Save greeting' }).click();
  check('it is saved', !!(await until(async () => (await page.locator('[data-birthday-wordings="own"] li').count()) === 1)));
  // The card (off at the start).
  const card = page.locator('[data-birthday-delivery="card"] [role="switch"]');
  check('the birthday card is off at the start', (await card.getAttribute('aria-checked')) === 'false');
  await card.click();
  check('…and switched on', !!(await until(async () => must(await api(admin, 'GET', '/birthdays/settings'), 'settings').companies[0].card === true)));
  check('Activity lists the changes', !!(await until(async () => /Contoso Yard/.test(await page.locator('[data-birthday-activity]').innerText()) && /Birthday card: On/.test(await page.locator('[data-birthday-activity]').innerText()))));
  await axeCheck(page, 'Birthdays settings');
  await ctx.close();
  check('a company Manager can’t open the settings or change them', (await api(hana, 'GET', '/birthdays/settings')).status === 403 && (await api(hana, 'PUT', `/birthdays/companies/${CO}`, { circlePush: false })).status === 403);
  await setLocale(hana, 'ar'); // greeted in Arabic at 09:00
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
const imran = await login('imran');
const mariam = await login('mariam');

await block('B. 09:00: greeted once each; one combined notice per colleague', async () => {
  check('Omar gets his greeting', !!(await until(async () => (await notices(omar)).some((x) => x.type === 'BIRTHDAY_GREETING'), 30000)));
  await sleep(4000);
  const o = await notices(omar);
  check('…once, worded for him', o.filter((x) => x.type === 'BIRTHDAY_GREETING').length === 1 && /Omar/.test(o.find((x) => x.type === 'BIRTHDAY_GREETING').title), JSON.stringify(o));
  check('Sara and Hana (private) are greeted too', (await notices(sara)).filter((x) => x.type === 'BIRTHDAY_GREETING').length === 1 && (await notices(hana)).filter((x) => x.type === 'BIRTHDAY_GREETING').length === 1);
  const z = await notices(zara);
  const g = o.find((x) => x.type === 'BIRTHDAY_GREETING');
  check('…in the company’s own words', g.title === 'A great day, Omar!' && /<b>All of us<\/b> at/.test(g.body), JSON.stringify(g));
  check('Hana’s is the company’s Arabic greeting', (await notices(hana)).some((x) => /^يومك سعيد يا Hana!$/.test(x.title)), JSON.stringify(await notices(hana)));
  check('close circle only: Imran and Mariam (no manager, department or project in common) are told nothing', (await notices(imran)).length === 0 && (await notices(mariam)).length === 0, JSON.stringify([await notices(imran), await notices(mariam)]));
  check('Zara gets ONE notice naming Omar and Sara, not Hana', z.length === 1 && /Omar Ahmed/.test(z[0].body) && /Sara Ahmed/.test(z[0].body) && !/Hana/.test(`${z[0].title} ${z[0].body}`), JSON.stringify(z));
  check('…titled “2 birthdays today”', /2/.test(z[0].title), z[0]?.title);
  check('Omar is told about Sara (not himself)', o.filter((x) => x.type !== 'BIRTHDAY_GREETING').length === 1 && !/Omar/.test(o.find((x) => x.type !== 'BIRTHDAY_GREETING').body));
  const greetMails = birthdayMails();
  check('a greeting email to Omar in the test mailbox', greetMails.some((m) => m.startsWith('To: omar@mico360.test')), greetMails.length);
  const mail = greetMails.find((m) => m.startsWith('To: omar@mico360.test')) ?? '';
  check('…with the company’s words, escaped in its card', /A great day, Omar!/.test(mail) && !/<b>All of us<\/b>/.test(mail.split(/<html/i)[1] ?? ''), mail.slice(0, 300));
  check('no email for the daily list', !mails().some((m) => m.startsWith('To: zara@mico360.test') && /birthday/i.test(m)));
});

await block('B. A birthday entered late is told by itself', async () => {
  must(await api(admin, 'PUT', `/users/${ids.yusuf}/birthday`, { month: TM, day: TD }), 'yusuf');
  check('Yusuf is greeted at the next check', !!(await until(async () => (await notices(yusuf)).some((x) => x.type === 'BIRTHDAY_GREETING'), 20000)));
  await sleep(4000);
  const z = await notices(zara);
  const latest = z.find((x) => /Yusuf/.test(x.body));
  check('Zara gets a second notice with only Yusuf', z.length === 2 && latest && !/Omar|Sara/.test(latest.body), JSON.stringify(z.map((x) => x.body)));
  const i = await notices(imran);
  check('Yusuf’s department tells the whole company: Imran hears of him only, by the quiet kind', i.length === 1 && i[0].type === 'BIRTHDAYS' && /Yusuf/.test(i[0].body) && !/Omar|Sara/.test(i[0].body), JSON.stringify(i));
});

await block('B. The company chooses everyone: only those not told yet hear, once', async () => {
  must(await api(admin, 'PUT', `/birthdays/companies/${CO}`, { circlePush: false }), 'whole company');
  check('Imran now hears of Omar and Sara, in one notice', !!(await until(async () => (await notices(imran)).length === 2, 20000)));
  await sleep(4000);
  const i = await notices(imran);
  const latest = i.find((x) => /Omar/.test(x.body));
  check('…once, by the quiet kind, never Yusuf again', i.length === 2 && latest?.type === 'BIRTHDAYS' && /Sara/.test(latest.body) && !/Yusuf|Hana/.test(latest.body), JSON.stringify(i));
  check('Zara, told already, hears nothing more', (await notices(zara)).length === 2);
  must(await api(admin, 'PUT', `/birthdays/companies/${CO}`, { circlePush: true }), 'close circle again');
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
  check('administrators see the age Sara turns; nobody else’s without a year', page.upcoming.find((x) => x.name === 'Sara Ahmed').turns === TY - 1990 && page.upcoming.find((x) => x.name === 'Omar Ahmed').turns === undefined && !JSON.stringify(page.upcoming).includes('1990'), JSON.stringify(page.upcoming));
  check('…and private birthdays by name', page.private.map((x) => x.name).join() === 'Hana Ahmed');
  check('this year’s greetings: 4, with how many were told', page.sent.length === 4 && page.sent.find((s) => s.name === 'Omar Ahmed')?.toldCount >= 9, JSON.stringify(page.sent));
  const mgr = await api(hana, 'GET', '/birthdays/manage');
  const mt = JSON.stringify(mgr.body);
  check('the company Manager has the Birthdays page: no age, no private name, only the number', mgr.status === 200 && !/"turns"|"askedAt"|"private":\[|"declined":\[|circlePush/.test(mt) && mgr.body.data.counts.private === 1 && !mgr.body.data.sent.some((x) => x.name === 'Hana Ahmed'), mt.slice(0, 400));
  const mh = await api(hana, 'GET', '/birthdays/history');
  check('…and the history without the private greeting', mh.status === 200 && !mh.body.data.rows.some((x) => x.name === 'Hana Ahmed') && mh.body.data.rows.length === 3, JSON.stringify(mh.body?.data?.rows?.map((x) => x.name)));
  check('an employee has no history, settings or activity', (await Promise.all(['/birthdays/history', `/birthdays/history/${ids.omar}/${TY}`, '/birthdays/settings', '/birthdays/activity'].map((p) => api(sara, 'GET', p)))).every((x) => x.status === 403));
  const told = must(await api(admin, 'GET', `/birthdays/history/${ids.omar}/${TY}`), 'recipients').recipients;
  const zr = told.find((x) => x.name === 'Zara Ahmed');
  const ir = told.find((x) => x.name === 'Imran Ahmed');
  check('the history lists each person told, how they know him and each channel', zr?.mark === 'team' && zr.bell === 'SENT' && ir?.mark === null && ir.bell === 'SENT' && new Set(told.map((x) => x.id)).size === told.length, JSON.stringify(told));
  check('an employee is refused it', (await api(sara, 'GET', '/birthdays/manage')).status === 403);
  const card = must(await api(omar2, 'GET', `/people/${ids.sara}/card`), 'card');
  check('a colleague’s card shows day and month, never the year', card.extra?.birthday?.day === TD && card.extra.birthday.year === undefined, JSON.stringify(card.extra));
  const hcard = must(await api(omar2, 'GET', `/people/${ids.hana}/card`), 'hana card');
  check('a private birthday is not on the card', !hcard.extra?.birthday, JSON.stringify(hcard.extra));
  const today = must(await api(zara2, 'GET', '/birthdays/today'), 'today');
  check('Today’s birthdays for Zara: Omar, Sara, Yusuf', today.people.length === 3, JSON.stringify(today.people.map((x) => x.name)));
  const companyId = must(await api(admin, 'GET', '/me/companies'), 'companies').companies[0].id;
  check('“Close circle only” is back on', page.companies?.find((x) => x.id === companyId)?.circlePush === true, JSON.stringify(page.companies));
  check('an employee can’t change it', (await api(sara, 'PUT', `/birthdays/companies/${companyId}`, { circlePush: false })).status === 403);
  const me = must(await api(omar2, 'GET', '/users/me'), 'me');
  check('GET /users/me says it’s Omar’s birthday', me.birthdayToday === true);
});

await block('C. Search, filters, sorting and pages of 25', async () => {
  // 32 more people with no birthday (an import; made-up names).
  const rows = Array.from({ length: 32 }, (_, i) => ({ rowNumber: i + 2, cells: [`yard${i + 1}@contoso.test`, 'Yard', `Worker ${String(i + 1).padStart(2, '0')}`] }));
  const run = must(await api(admin, 'POST', '/imports/users', { fileName: 'yard.csv', headers: ['Email', 'First name', 'Last name'], matches: ['email', 'firstName', 'lastName'], rows }), 'import');
  const { ctx, page } = await contextFor(admin);
  await page.goto(`${BASE}/admin/birthdays?tab=missing`);
  const items = page.locator('[data-birthday-missing] > li');
  await items.first().waitFor({ timeout: 20000 });
  check('25 people to a page', (await items.count()) === 25, `${await items.count()} ${JSON.stringify(run.counts)}`);
  await page.locator('[data-birthday-pager]').getByRole('button', { name: 'Next' }).click();
  check('the next page has the rest', /^26–\d+ of \d+$/.test((await page.locator('[data-birthday-pager] [role="status"]').innerText()).trim()), await page.locator('[data-birthday-pager]').innerText());
  await page.getByRole('searchbox', { name: /Find a person/ }).fill('worker 07');
  check('search finds one of them', !!(await until(async () => (await items.count()) === 1 && /Worker 07/.test(await items.first().innerText()))));
  check('…and the button asks only those shown', (await page.locator('[data-birthday-ask-all]').innerText()).trim() === 'Ask 1 person', await page.locator('[data-birthday-ask-all]').innerText());
  await page.getByRole('searchbox', { name: /Find a person/ }).fill('');
  const pick = async (label, option) => {
    await page.locator('[data-birthday-tools]').getByRole('combobox', { name: label }).or(page.locator('[data-birthday-tools]').getByRole('button', { name: label })).first().click();
    await page.getByRole('option', { name: option }).first().click();
  };
  await pick(/^Department/, /^Finance/);
  check('the department filter', !!(await until(async () => (await items.count()) > 0 && (await items.allInnerTexts()).every((x) => /Finance/.test(x)))), (await items.allInnerTexts()).join('|').slice(0, 200));
  await page.goto(`${BASE}/admin/birthdays`);
  const up = page.locator('[data-birthday-upcoming] > li');
  await up.first().waitFor();
  const names = async () => (await up.evaluateAll((els) => els.map((x) => x.getAttribute('data-birthday-row')))).join();
  await pick(/^Sort by/, /Name: Z to A/);
  check('sorting by name', !!(await until(async () => (await names()) === (await names()).split(',').sort().reverse().join())), await names());
  await page.getByRole('group', { name: 'How far ahead' }).getByRole('button', { name: 'Today' }).click();
  check('“Today” shows only today’s three', !!(await until(async () => (await up.count()) === 3)), await names());
  await pick(/^Month/, new RegExp(`^${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][TM % 12]}`));
  check('the month filter (next month: nobody today)', !!(await until(async () => (await page.getByText('Nobody matches').count()) > 0)));
  await ctx.close();
});

await block('C. The pages in English and Arabic at 390, 768 and 1440 px (the Birthdays page at 1920 too)', async () => {
  for (const lang of ['en', 'ar']) {
    for (const s of [admin, omar2, zara2, sara]) await setLocale(s, lang);
    for (const width of [390, 768, 1440, 1920]) {
      const tag = `${width}-${lang}`;
      const phone = width < 768;
      // Omar's Dashboard: the greeting (the company's card) and the cake on the top bar.
      if (width < 1920) {
        const { ctx, page } = await contextFor(omar2, { width, lang, phone });
        await page.goto(`${BASE}/dashboard`);
        const greet = page.locator('[data-birthday-greeting]');
        check(`Omar’s Dashboard greets him at ${tag}`, !!(await until(async () => (await greet.count()) > 0, 20000)));
        const cardBox = page.locator('[data-birthday-greeting="card"]');
        check(`…with the company’s card, in ${lang === 'ar' ? 'Arabic' : 'English'}, at ${tag}`, !!(await until(async () => (lang === 'ar' ? /يومك سعيد يا Omar/ : /A great day, Omar!/).test(await cardBox.innerText()), 10000)), await cardBox.innerText().catch(() => 'no card'));
        check(`the top bar has the cake chip at ${tag}`, !!(await until(async () => (await page.locator('[data-birthday-chip]').count()) > 0, 10000)));
        check(`the Dashboard fits at ${tag}`, await noSideways(page));
        await shot(page, `C-dashboard-omar-${tag}`);
        await cardBox.screenshot({ path: path.join(OUT, `D-card-${tag}.png`) }).catch(() => {});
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
        const see = async (tab, wait, name) => {
          await page.goto(`${BASE}/admin/birthdays${tab ? `?tab=${tab}` : ''}`);
          await page.locator(wait).first().waitFor({ timeout: 20000 });
          await sleep(300);
          if (tab === 'settings') {
            // The browser draws the email's frame only once it has been on screen.
            await page.locator('[data-birthday-preview] iframe').scrollIntoViewIfNeeded();
            await sleep(900);
            check(`the email preview is drawn at ${tag}`, (await page.frameLocator('[data-birthday-preview] iframe').locator('body').innerText()).includes('Contoso'));
            const seen = await page.frameLocator('[data-birthday-preview] iframe').locator('h1, h2').first().evaluate((el) => {
              const r = el.getBoundingClientRect();
              return { left: r.left, right: r.right, top: r.top, w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth };
            });
            check(`…and in view at ${tag}`, seen.left >= 0 && seen.right <= seen.w && seen.top < seen.h && seen.sw <= seen.w, JSON.stringify(seen));
            await page.screenshot({ path: path.join(OUT, `D-email-preview-${tag}.png`) });
            await page.evaluate(() => window.scrollTo(0, 0));
            await sleep(200);
          }
          check(`${name} fits at ${tag}`, await noSideways(page));
          await shot(page, `C-admin-${tab || 'upcoming'}-${tag}`);
          if (width === 1440 || width === 390) await axeCheck(page, `${name} ${tag}`);
        };
        await see('', '[data-birthday-upcoming]', 'Upcoming');
        if (width >= 1440) {
          const box = await page.locator('[data-birthdays-admin-page]').boundingBox();
          check(`the page uses the full width at ${tag}`, box.width > width * 0.7, box.width);
        }
        await see('missing', '[data-birthday-missing]', 'No birthday yet');
        await see('private', '[data-birthday-private-tab] li', 'Private');
        await see('greeted', '[data-birthday-sent]', 'Greeted');
        await page.locator('[data-birthday-sent] [data-birthday-row="Omar Ahmed"]').getByRole('button').click();
        await page.locator('[data-birthday-recipient]').first().waitFor({ timeout: 10000 });
        await sleep(300);
        await page.screenshot({ path: path.join(OUT, `C-admin-recipients-${tag}.png`) });
        if (width === 1440) await axeCheck(page, `Who was told ${tag}`, '[data-birthday-recipients]');
        await see('settings', '[data-birthday-preview] iframe', 'Settings');
        await ctx.close();
      }
      if (width === 1920) continue;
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
