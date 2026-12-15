/* global process, console, fetch, setTimeout, document, window */
// Colleague appreciations (owner, 15 Dec 2026) end to end, in a real Chrome against a local server: Omar (an employee)
// opens My appreciations → Give appreciation, picks Sara, writes a thank-you and sends it; Sara gets the bell notice,
// her special day and the record "From a colleague". The limits: one a day to the same colleague, five in seven days
// (the sixth refused with its plain words, and the window says so). Refused: themselves, another company's person, a
// client — and a client's own session. An administrator sees it in Appreciations → Scheduled & history (Sent by:
// Colleagues, the Colleague badge) and withdraws it (gone from Sara's day, its bell notice removed); an Appreciation
// manager of the company sees it too, an employee can't. Finally the window on a phone-sized screen (a bottom sheet).
//
//   node "Web Portal/backend/e2e/peer-appreciation-e2e.mjs" --base http://localhost:4875 --db mysql://mico:mico@127.0.0.1:3475/apprec_e2e [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts
//   (admin, hana, omar, sara, …), started with ADMIN_TWO_STEP=off.
// - --db: the same database, for the set-up the API can't do in a few calls (a second company for Layla, Imran made a
//   client for the run); all of it is put back at the end. It clears colleague appreciations first (a re-run starts clean).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: APPREC_E2E_OUT, default C:/mico-dev/tmp/apprec/e2e. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4875').replace(/\/+$/, '');
const DB = arg('db', 'mysql://mico:mico@127.0.0.1:3475/apprec_e2e');
const OUT = path.resolve(process.env.APPREC_E2E_OUT || 'C:/mico-dev/tmp/apprec/e2e');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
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
const messageOf = (r) => r.body?.error?.message ?? r.body?.message ?? '';
const codeOf = (r) => r.body?.error?.code ?? r.body?.code ?? '';

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
const db = await mysql.createConnection(DB);
const one = async (sql, args = []) => (await db.query(sql, args))[0][0];
const idOf = async (username) => (await one('SELECT id, firstName, lastName FROM users WHERE username = ?', [username]));
const people = Object.fromEntries(await Promise.all(['admin', 'hana', 'omar', 'sara', 'bilal', 'zara', 'hassan', 'nadia', 'yusuf', 'layla', 'imran', 'mariam'].map(async (u) => [u, await idOf(u)])));
const fullName = (u) => `${people[u].firstName} ${people[u].lastName}`;
await db.query('DELETE FROM notifications WHERE type = ? AND entityId IN (SELECT id FROM appreciations WHERE peerKey IS NOT NULL)', ['APPRECIATION']);
await db.query('DELETE FROM appreciations WHERE peerKey IS NOT NULL');
const mainCompany = await one('SELECT companyId FROM company_members WHERE userId = ?', [people.omar.id]);
// Layla moves to a second company for the run; Imran becomes a client for the run (both put back at the end).
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const otherCompanyId = `e2e-apprec-${stamp.toLowerCase()}`;
await db.query("INSERT INTO companies (id, name, code, status, createdAt, updatedAt) VALUES (?, ?, ?, 'ACTIVE', NOW(3), NOW(3))", [otherCompanyId, `Fabrikam ${stamp}`, `F${stamp}`]);
const laylaBefore = await one('SELECT primaryCompanyId FROM users WHERE id = ?', [people.layla.id]);
await db.query('UPDATE company_members SET companyId = ? WHERE userId = ? AND companyId = ?', [otherCompanyId, people.layla.id, mainCompany.companyId]);
await db.query('UPDATE users SET primaryCompanyId = ? WHERE id = ?', [otherCompanyId, people.layla.id]);
const imranRoles = (await db.query('SELECT roleId FROM user_roles WHERE userId = ?', [people.imran.id]))[0].map((r) => r.roleId);
const clientRole = await one("SELECT id FROM roles WHERE name = 'CLIENT'");
await db.query('DELETE FROM user_roles WHERE userId = ?', [people.imran.id]);
await db.query('INSERT INTO user_roles (userId, roleId) VALUES (?, ?)', [people.imran.id, clientRole.id]);

async function putBack() {
  await db.query('UPDATE company_members SET companyId = ? WHERE userId = ? AND companyId = ?', [mainCompany.companyId, people.layla.id, otherCompanyId]);
  await db.query('UPDATE users SET primaryCompanyId = ? WHERE id = ?', [laylaBefore.primaryCompanyId, people.layla.id]);
  await db.query('DELETE FROM user_roles WHERE userId = ?', [people.imran.id]);
  for (const roleId of imranRoles) await db.query('INSERT INTO user_roles (userId, roleId) VALUES (?, ?)', [people.imran.id, roleId]);
  await db.query('DELETE FROM companies WHERE id = ?', [otherCompanyId]);
  await db.query('UPDATE users SET appreciationManager = 0 WHERE id = ?', [people.hana.id]);
}

const admin = await login('admin');
const omar = await login('omar');
const sara = await login('sara');
const bilal = await login('bilal');
let peerId = null;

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
// Phone app (15 Dec 2026): on a phone a control keeps its drawn size; its tap target (a ::after box) is 44px.
const tapHeight = (loc) => loc.evaluate((el) => Math.max(el.getBoundingClientRect().height, parseFloat(getComputedStyle(el, '::after').height) || 0));
const newPage = async (who, viewport = { width: 1366, height: 900 }) => {
  const ctx = await browser.newContext({ viewport, ...(viewport.width < 640 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const pg = await ctx.newPage();
  await signIn(pg, who);
  return pg;
};

try {
  await block('Omar gives Sara an appreciation from My appreciations', async () => {
    const pg = await newPage('omar');
    await pg.goto(`${BASE}/appreciations/mine`);
    await pg.getByRole('button', { name: 'Give appreciation' }).click();
    const dlg = pg.getByRole('dialog', { name: 'Give an appreciation' });
    await dlg.waitFor();
    check('the window says five are left this week', /You can send 5 more this week/.test(await dlg.locator('[data-give-left]').innerText()));
    const list = (await dlg.locator('[data-give-colleagues]').innerText()).replace(/\s+/g, ' ');
    check('the colleague list has Sara, not Omar himself', list.includes(fullName('sara')) && !list.includes(fullName('omar')), list.slice(0, 200));
    check('…nor Layla (another company) nor Imran (a client)', !list.includes(fullName('layla')) && !list.includes(fullName('imran')));
    await dlg.getByPlaceholder('Search by name').fill('Sara');
    await until(async () => (await dlg.locator('[data-colleague]').count()) === 1);
    await dlg.getByRole('radio', { name: new RegExp(fullName('sara')) }).check();
    check('Send is off until there is a message', await dlg.getByRole('button', { name: 'Send appreciation' }).isDisabled());
    await dlg.getByLabel(/Your message/).fill('Thank you for covering the Contoso site visit this morning!');
    check('the preview shows the words and who it is from', /Contoso site visit.*From Omar Ahmed/s.test(await dlg.locator('[data-give-preview]').innerText()));
    await shot(pg, '01-give-window');
    await dlg.getByRole('button', { name: 'Send appreciation' }).click();
    await dlg.locator('[data-give-sent]').waitFor({ timeout: 15000 });
    const sent = await dlg.locator('[data-give-sent]').innerText();
    check('“Sent to Sara Ahmed”, four more this week', sent.includes(`Sent to ${fullName('sara')}`) && sent.includes('You can send 4 more this week.'), sent);
    await shot(pg, '02-sent');
    await dlg.getByRole('button', { name: 'Done' }).click();
    await pg.context().close();
    const row = await one('SELECT id, senderId, recipientId, title, message, peerKey FROM appreciations WHERE senderId = ? AND recipientId = ?', [people.omar.id, people.sara.id]);
    peerId = row?.id;
    check('saved: from Omar to Sara, today, own message, colleague key', !!row && row.title === 'Thank you' && row.message.startsWith('Thank you for covering') && !!row.peerKey);
    const audit = await one("SELECT action, userId FROM audit_logs WHERE entityId = ? AND action = 'APPRECIATION_GIVEN'", [peerId]);
    check('audited as APPRECIATION_GIVEN by Omar', audit?.userId === people.omar.id);
  });

  await block('Sara gets it straight away', async () => {
    const notes = must(await api(sara, 'GET', '/notifications?limit=50'), 'notices');
    const list = Array.isArray(notes) ? notes : (notes?.items ?? notes?.rows ?? []);
    const note = list.find((x) => x.entityId === peerId);
    check('a bell notice “You’ve been appreciated: Thank you”, from Omar', !!note && note.title === "You've been appreciated: Thank you" && /From Omar Ahmed/.test(note.body ?? ''), JSON.stringify(note));
    const me = must(await api(sara, 'GET', '/appreciations/me'), 'me');
    check('her day: live now, marked colleague', me.live.some((v) => v.id === peerId && v.colleague === true));
    const pg = await newPage('sara');
    await pg.goto(`${BASE}/appreciations/mine`);
    const card = pg.locator(`[data-my-appreciation="${peerId}"]`);
    await card.waitFor();
    const text = await card.innerText();
    check('My appreciations: “From a colleague”, from Omar', text.includes('From a colleague') && text.includes('Omar Ahmed'), text);
    await shot(pg, '03-sara-my-appreciations');
    await pg.context().close();
    check('the same Accept works', must(await api(sara, 'POST', `/appreciations/me/${peerId}/accept`, { note: 'Any time, Omar!' }), 'accept').already === false);
  });

  await block('limits', async () => {
    const again = await api(omar, 'POST', '/appreciations/give', { recipientId: people.sara.id, message: 'Thanks again' });
    check('a second one to Sara today: 409 with plain words', again.status === 409 && codeOf(again) === 'APPRECIATION_SAME_DAY' && messageOf(again).includes(`already thanked ${fullName('sara')} today`), `${again.status} ${messageOf(again)}`);
    for (const u of ['bilal', 'zara', 'hassan', 'nadia']) must(await api(omar, 'POST', '/appreciations/give', { recipientId: people[u].id, message: `Thanks, ${people[u].firstName}` }), `give ${u}`);
    const sixth = await api(omar, 'POST', '/appreciations/give', { recipientId: people.yusuf.id, message: 'Thanks' });
    check('the sixth in seven days: 409 with when the next one frees up', sixth.status === 409 && codeOf(sixth) === 'APPRECIATION_WEEK_LIMIT' && /5 appreciations in the last 7 days.*You can send another on \d{1,2} \w{3} \d{4}\./.test(messageOf(sixth)), messageOf(sixth));
    const status = must(await api(omar, 'GET', '/appreciations/give'), 'status');
    check('give status: none left, five thanked today', status.leftThisWeek === 0 && status.thankedToday.length === 5);
    const pg = await newPage('omar');
    await pg.goto(`${BASE}/appreciations/mine?give=1`);
    const dlg = pg.getByRole('dialog', { name: 'Give an appreciation' });
    await dlg.locator('[data-give-left]').waitFor();
    check('the window says the week is used up', /the most for a week/.test(await dlg.locator('[data-give-left]').innerText()));
    await dlg.locator('[data-colleague]').first().waitFor();
    check('Sara is greyed as “Thanked today”', await dlg.locator(`[data-colleague="${people.sara.id}"] input`).isDisabled() && (await dlg.locator(`[data-colleague="${people.sara.id}"]`).innerText()).includes('Thanked today'));
    await shot(pg, '04-week-used');
    await pg.context().close();
  });

  await block('who can’t be thanked, and who can’t give', async () => {
    const self = await api(bilal, 'POST', '/appreciations/give', { recipientId: people.bilal.id, message: 'Me' });
    check('themselves: 400', self.status === 400 && /yourself/.test(messageOf(self)), messageOf(self));
    const other = await api(bilal, 'POST', '/appreciations/give', { recipientId: people.layla.id, message: 'Hi' });
    check('another company’s person: 400', other.status === 400 && /your own company/.test(messageOf(other)), messageOf(other));
    const client = await api(bilal, 'POST', '/appreciations/give', { recipientId: people.imran.id, message: 'Hi' });
    check('a client: 400', client.status === 400);
    const list = must(await api(bilal, 'GET', '/appreciations/give/colleagues'), 'colleagues').map((p) => p.id);
    check('the colleague list leaves out Layla, Imran and Bilal', !list.includes(people.layla.id) && !list.includes(people.imran.id) && !list.includes(people.bilal.id) && list.includes(people.sara.id));
    const imran = await login('imran');
    const r1 = await api(imran, 'GET', '/appreciations/give/colleagues');
    const r2 = await api(imran, 'POST', '/appreciations/give', { recipientId: people.sara.id, message: 'Hi' });
    check('a client’s own session is refused (403)', r1.status === 403 && r2.status === 403, `${r1.status} ${r2.status}`);
    const none = await one('SELECT COUNT(*) AS c FROM appreciations WHERE senderId IN (?, ?) AND peerKey IS NOT NULL', [people.bilal.id, people.imran.id]);
    check('nothing was made', Number(none.c) === 0);
  });

  await block('managers see and withdraw it', async () => {
    must(await api(admin, 'PUT', `/users/${people.hana.id}`, { appreciationManager: true }), 'hana appreciation manager');
    const hana = await login('hana');
    const seen = must(await api(hana, 'GET', '/appreciations/manage?kind=colleague'), 'hana list');
    check('an Appreciation manager of the company sees the colleague ones', seen.rows.some((r) => r.id === peerId && r.colleague === true) && seen.rows.every((r) => r.colleague));
    const emp = await api(bilal, 'GET', '/appreciations/manage?kind=colleague');
    check('an employee can’t see the history (403)', emp.status === 403);
    const pg = await newPage('admin');
    await pg.goto(`${BASE}/admin/appreciations?tab=history`);
    await pg.getByLabel('Sent by').selectOption('colleague');
    const row = pg.locator(`[data-row="${peerId}"]`);
    await row.waitFor();
    check('the row is marked Colleague', (await row.innerText()).includes('Colleague'));
    await shot(pg, '05-history-colleague');
    await row.getByRole('button', { name: `Withdraw the appreciation for ${fullName('sara')}` }).click();
    const confirm = pg.getByRole('alertdialog', { name: 'Withdraw this appreciation?' });
    await confirm.waitFor();
    check('the question says Sara isn’t told', (await confirm.innerText()).includes('They aren’t told'));
    await confirm.getByRole('button', { name: 'Withdraw appreciation' }).click();
    await until(async () => (await row.getAttribute('data-status')) === 'CANCELLED');
    check('withdrawn: the row says Cancelled', (await row.getAttribute('data-status')) === 'CANCELLED');
    await pg.context().close();
    const me = must(await api(sara, 'GET', '/appreciations/me'), 'me');
    const mine = must(await api(sara, 'GET', '/appreciations/me/history'), 'mine');
    check('gone from Sara’s day and her list', !me.live.some((v) => v.id === peerId) && !mine.some((v) => v.id === peerId));
    const left = await one("SELECT COUNT(*) AS c FROM notifications WHERE userId = ? AND entityType = 'appreciation' AND entityId = ?", [people.sara.id, peerId]);
    check('her bell notice for it is removed', Number(left.c) === 0);
    const told = await one("SELECT COUNT(*) AS c FROM notifications WHERE userId = ? AND createdAt > NOW() - INTERVAL 5 MINUTE AND (title LIKE '%withdrawn%' OR title LIKE '%cancel%')", [people.sara.id]);
    check('…and she isn’t sent a “withdrawn” notice (as before)', Number(told.c) === 0);
    const audit = await one("SELECT userId FROM audit_logs WHERE entityId = ? AND action = 'APPRECIATION_CANCELLED'", [peerId]);
    check('audited as APPRECIATION_CANCELLED by the administrator', audit?.userId === people.admin.id);
  });

  await block('on a phone: a bottom sheet', async () => {
    const pg = await newPage('mariam', { width: 390, height: 844 });
    await pg.goto(`${BASE}/appreciations/mine`);
    const open = pg.getByRole('button', { name: 'Give appreciation' });
    await open.waitFor();
    check('the Give button is a 44px target', (await tapHeight(open)) >= 44, String(await tapHeight(open)));
    await open.click();
    const dlg = pg.getByRole('dialog', { name: 'Give an appreciation' });
    await dlg.waitFor();
    await sleep(600); // the sheet's rise
    const box = await dlg.boundingBox();
    check('full width and at the foot of the screen', !!box && Math.abs(box.width - 390) <= 1 && Math.abs(box.y + box.height - 844) <= 2, JSON.stringify(box));
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check('no sideways scrolling', !overflow);
    await dlg.locator('[data-colleague]').first().waitFor();
    const send = dlg.getByRole('button', { name: 'Send appreciation' });
    check('Send is a 44px target and on screen', (await tapHeight(send)) >= 44 && ((await send.boundingBox())?.y ?? 9999) + ((await send.boundingBox())?.height ?? 0) <= 844, String(await tapHeight(send)));
    await dlg.getByRole('radio', { name: new RegExp(fullName('omar')) }).check();
    await dlg.getByLabel('Message', { exact: true }).selectOption({ label: 'Template: Helping Hand' });
    check('a template shows its words with Omar’s name', (await dlg.locator('[data-give-preview]').innerText()).includes(`Thank you, ${fullName('omar')}`));
    await shot(pg, '06-phone-sheet');
    await send.click();
    await dlg.locator('[data-give-sent]').waitFor({ timeout: 15000 });
    check('sent from a phone with a template', (await dlg.locator('[data-give-sent]').innerText()).includes(`Sent to ${fullName('omar')}`));
    await pg.context().close();
  });

  await block('the account menu opens it', async () => {
    // Yusuf: not appreciated today (Zara's Dashboard would open her appreciation's popup first).
    const pg = await newPage('yusuf');
    await pg.goto(`${BASE}/profile`);
    await pg.getByRole('button', { name: 'Account menu' }).click();
    await pg.getByRole('menuitem', { name: 'Give appreciation' }).click();
    await pg.getByRole('dialog', { name: 'Give an appreciation' }).waitFor();
    check('Give appreciation in the account menu opens the window', new URL(pg.url()).search.includes('give=1'));
    await pg.context().close();
  });
} finally {
  await browser.close();
  await putBack().catch((e) => console.log(`put back failed: ${e.message}`));
  await db.end();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
