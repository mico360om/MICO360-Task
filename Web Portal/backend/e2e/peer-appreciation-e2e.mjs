/* global process, console, fetch, setTimeout, document, window */
// Colleague appreciations (owner, 15 Dec 2026) end to end, in a real Chrome against a local server: Omar (an employee)
// opens My appreciations → Give appreciation, picks Sara, writes a thank-you and sends it; Sara gets the bell notice,
// her special day and the record "From a colleague". The limits: one a day to the same colleague, five in seven days
// (the sixth refused with its plain words, and the window says so). Refused: themselves, another company's person, a
// client — and a client's own session. An administrator sees it in Appreciations → Scheduled & history (Sent by:
// Colleagues, the Colleague badge) and withdraws it (gone from Sara's day, its bell notice removed); an Appreciation
// manager of the company sees it too, an employee can't. Finally the window on a phone-sized screen (a bottom sheet).
// 16 Dec 2026 (owner: "This is not complete"): the window has the Send form's fields (title, message with a counter,
// icon, colour theme — a custom colour too — animation; a template fills them, all editable), the real popup as its
// live preview (Sara's popup is checked against it: colours, words, sender, icon), Play preview (off with less
// motion), whole rows in the colleague list, picked colleagues as chips, Send's reason when greyed, Ctrl+Enter, and up
// to five colleagues at once (each counted; partly sent reported per person). The phone check runs in the dark look.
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
const OUT = path.resolve(process.env.APPREC_E2E_OUT || 'C:/mico-dev/tmp/apprec2/e2e');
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
// The visible screen (a full-page capture resizes the window, which replays the window's opening animation).
const shot = (pg, name) => sleep(400).then(() => pg.screenshot({ path: path.join(OUT, `${name}.png`) })).catch(() => {});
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
  // What the preview showed (to hold the real popup to it).
  let shown = null;
  const looks = (loc) =>
    loc.evaluate((el) => {
      const band = el.querySelector('[data-popup-band]');
      const cs = band ? getComputedStyle(band) : null;
      const txt = (s) => (el.querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim();
      return { background: cs?.backgroundImage ?? '', ink: cs?.color ?? '', title: txt('[data-popup-band] > p[dir], [data-popup-band] h2'), message: txt('[data-popup-body] > p'), from: txt('[data-popup-body] > p + p'), icon: band?.querySelector('.ap-chip svg')?.innerHTML ?? '', company: txt('[data-popup-band] p.uppercase') };
    });

  await block('Omar gives Sara an appreciation with every field, and the preview is the real popup', async () => {
    const pg = await newPage('omar');
    await pg.goto(`${BASE}/appreciations/mine`);
    await pg.getByRole('button', { name: 'Give appreciation' }).click();
    const dlg = pg.getByRole('dialog', { name: 'Give an appreciation' });
    await dlg.waitFor();
    check('the window says five are left this week', /You can send 5 more this week/.test(await dlg.locator('[data-give-left]').innerText()));
    await dlg.locator('[data-colleague]').first().waitFor();
    const list = (await dlg.locator('[data-give-colleagues]').innerText()).replace(/\s+/g, ' ');
    check('the colleague list has Sara, not Omar himself', list.includes(fullName('sara')) && !list.includes(fullName('omar')), list.slice(0, 200));
    check('…nor Layla (another company) nor Imran (a client)', !list.includes(fullName('layla')) && !list.includes(fullName('imran')));
    // The list shows whole rows: exactly four, the next one starting at its foot (none cut in half).
    const geo = await dlg.locator('[data-give-colleagues]').evaluate((el) => {
      const rows = [...el.querySelectorAll('[data-colleague]')].map((r) => r.offsetHeight); // (not the rect: the window may still be scaling in)
      return { inner: el.clientHeight, rows, scrolls: el.scrollHeight > el.clientHeight };
    });
    check('the list is exactly four whole rows tall, and scrolls for more', geo.rows.length > 4 && Math.abs(geo.inner - geo.rows.slice(0, 4).reduce((a, b) => a + b, 0)) <= 1 && geo.scrolls, JSON.stringify(geo));
    check('…and says so under it', /scroll the list to see them all/.test(await dlg.locator('[data-give-list-note]').innerText()));
    for (const f of [/^Title/, 'Animation', 'Start from']) check(`the field “${f}” is there`, (await dlg.getByLabel(f).count()) === 1);
    check('the icon and colour theme pickers are there', (await dlg.getByRole('group', { name: 'Icon' }).count()) === 1 && (await dlg.getByRole('group', { name: 'Colour theme' }).count()) === 1);
    const send = dlg.locator('[data-give-send]');
    check('Send is greyed with its reason: pick a colleague', (await send.getAttribute('aria-disabled')) === 'true' && (await dlg.locator('[data-give-reason]').innerText()) === 'Pick at least one colleague.');
    await dlg.getByPlaceholder('Search by name').fill('Sara');
    await until(async () => (await dlg.locator('[data-colleague]').count()) === 1);
    await dlg.getByRole('checkbox', { name: new RegExp(fullName('sara')) }).check();
    check('the colleague is shown as a chip with Remove', (await dlg.getByRole('button', { name: `Remove ${fullName('sara')}` }).count()) === 1);
    check('…and the reason moves on: write a message', (await dlg.locator('[data-give-reason]').innerText()) === 'Write a message.');
    const message = dlg.locator('[data-give-form] textarea').first();
    check('the message box has no placeholder text, and counts 0', (await message.getAttribute('placeholder')) === null && (await dlg.locator('[data-message-count]').innerText()) === '0 of 1000');
    const words = 'Thank you, {name}, for covering the Contoso site visit this morning!';
    await message.fill(words);
    check('the counter counts what is typed', (await dlg.locator('[data-message-count]').innerText()) === `${words.length} of 1000`);
    await dlg.getByLabel(/^Title/).fill('Site visit hero');
    await dlg.locator('label[title="Rocket"]').click();
    await dlg.locator('[data-theme-picker] label', { hasText: 'Custom' }).click();
    await dlg.getByLabel('Or type a colour code').fill('#1E6091');
    await dlg.getByLabel('Animation').selectOption('confetti');
    check('Send is ready (no reason shown)', (await send.getAttribute('aria-disabled')) === null);
    const preview = dlg.getByRole('group', { name: 'Preview of the popup' });
    const p = (await preview.innerText()).replace(/\s+/g, ' ');
    check('the preview: title, the message with Sara’s name, from Omar', p.includes('Site visit hero') && p.includes(`Thank you, ${fullName('sara')}, for covering`) && p.includes('From Omar Ahmed'), p.slice(0, 300));
    check('…in the custom colour', /rgb\(30, 96, 145\)|#1e6091/i.test(await preview.locator('[data-popup-band]').evaluate((el) => el.getAttribute('style') + getComputedStyle(el).backgroundImage)));
    await dlg.getByRole('button', { name: 'Play preview' }).click();
    check('Play preview plays the confetti again', (await preview.locator('[data-confetti]').count()) === 1);
    shown = await looks(preview);
    await shot(pg, '01-give-window');
    // Ctrl+Enter sends (the window is a form).
    await message.focus();
    await pg.keyboard.press('Control+Enter');
    await dlg.locator('[data-give-sent]').waitFor({ timeout: 15000 });
    const sent = await dlg.locator('[data-give-sent]').innerText();
    check('Ctrl+Enter sent it: “Sent to Sara Ahmed”, four more this week', sent.includes(`Sent to ${fullName('sara')}`) && sent.includes('You can send 4 more this week.'), sent);
    await shot(pg, '02-sent');
    await dlg.getByRole('button', { name: 'Done' }).click();
    await pg.context().close();
    const row = await one('SELECT id, title, message, theme, icon, animation, peerKey FROM appreciations WHERE senderId = ? AND recipientId = ?', [people.omar.id, people.sara.id]);
    peerId = row?.id;
    check('saved with every field: title, words, #1e6091, rocket, confetti', !!row && row.title === 'Site visit hero' && row.message === words && row.theme === '#1e6091' && row.icon === 'rocket' && row.animation === 'confetti' && !!row.peerKey, JSON.stringify(row));
    const audit = await one("SELECT action, userId FROM audit_logs WHERE entityId = ? AND action = 'APPRECIATION_GIVEN'", [peerId]);
    check('audited as APPRECIATION_GIVEN by Omar', audit?.userId === people.omar.id);
  });

  await block('Sara gets it straight away, looking exactly like the preview', async () => {
    const notes = must(await api(sara, 'GET', '/notifications?limit=50'), 'notices');
    const list = Array.isArray(notes) ? notes : (notes?.items ?? notes?.rows ?? []);
    const note = list.find((x) => x.entityId === peerId);
    check('a bell notice “You’ve been appreciated: Site visit hero”, from Omar', !!note && note.title === "You've been appreciated: Site visit hero" && /From Omar Ahmed/.test(note.body ?? ''), JSON.stringify(note));
    const me = must(await api(sara, 'GET', '/appreciations/me'), 'me');
    const mine = me.live.find((v) => v.id === peerId);
    check('her day: live now, marked colleague, with the look Omar chose', !!mine && mine.colleague === true && mine.theme === '#1e6091' && mine.icon === 'rocket' && mine.animation === 'confetti');
    const pg = await newPage('sara');
    await pg.goto(`${BASE}/dashboard`);
    const popup = pg.locator(`[data-appreciation-popup="${peerId}"]`);
    await popup.waitFor({ timeout: 20000 });
    const real = await looks(popup);
    check('the popup is what the preview showed: colours, company and day, title, words, sender, icon', !!shown && real.background === shown.background && real.ink === shown.ink && real.title === shown.title && real.message === shown.message && real.from === shown.from && !!real.icon && real.icon === shown.icon && !!real.company && real.company === shown.company, JSON.stringify({ real, shown }).slice(0, 600));
    await shot(pg, '03-sara-popup');
    await popup.getByRole('button', { name: 'Close' }).click();
    await pg.goto(`${BASE}/appreciations/mine`);
    const card = pg.locator(`[data-my-appreciation="${peerId}"]`);
    await card.waitFor();
    const text = await card.innerText();
    check('My appreciations: “From a colleague”, from Omar, its title', text.includes('From a colleague') && text.includes('Omar Ahmed') && text.includes('Site visit hero'), text);
    await shot(pg, '04-sara-my-appreciations');
    await pg.context().close();
    check('the same Accept works', must(await api(sara, 'POST', `/appreciations/me/${peerId}/accept`, { note: 'Any time, Omar!' }), 'accept').already === false);
  });

  await block('several colleagues at once, and the limits', async () => {
    const pg = await newPage('omar');
    await pg.goto(`${BASE}/appreciations/mine?give=1`);
    const dlg = pg.getByRole('dialog', { name: 'Give an appreciation' });
    await dlg.locator('[data-colleague]').first().waitFor();
    check('Sara is greyed as “Thanked today”', await dlg.locator(`[data-colleague="${people.sara.id}"] input`).isDisabled() && (await dlg.locator(`[data-colleague="${people.sara.id}"]`).innerText()).includes('Thanked today'));
    for (const u of ['bilal', 'zara', 'hassan']) await dlg.locator(`[data-colleague="${people[u].id}"] input`).check();
    check('three picked; one left this week after these', /3 of 4 picked · 1 left this week after these/.test(await dlg.locator('[data-give-picked]').innerText()), await dlg.locator('[data-give-picked]').innerText());
    await dlg.locator('[data-give-form] select').first().selectOption({ label: 'Template: Helping Hand' });
    check('a template fills the title (still editable)', (await dlg.getByLabel(/^Title/).inputValue()) === 'Helping Hand');
    await dlg.getByLabel(/^Title/).fill('Helping hands, all three');
    check('the button says how many', (await dlg.locator('[data-give-send]').innerText()).trim() === 'Send to 3 colleagues');
    await dlg.locator('[data-give-send]').click();
    await dlg.locator('[data-give-sent]').waitFor({ timeout: 15000 });
    const sent = (await dlg.locator('[data-give-sent]').innerText()).replace(/\s+/g, ' ');
    check('“Sent to 3 colleagues”, each listed as sent, one more this week', sent.includes('Sent to 3 colleagues') && (await dlg.locator('[data-give-result][data-ok="true"]').count()) === 3 && sent.includes('You can send 1 more this week.'), sent);
    await shot(pg, '05-sent-three');
    await pg.context().close();
    const three = (await db.query('SELECT recipientId, title, templateId FROM appreciations WHERE senderId = ? AND recipientId IN (?, ?, ?)', [people.omar.id, people.bilal.id, people.zara.id, people.hassan.id]))[0];
    check('three saved, one each, the edited title on all', three.length === 3 && three.every((r) => r.title === 'Helping hands, all three' && r.templateId));
    // Partly sent: Nadia (the fifth this week), Sara (thanked today), Yusuf (the week is then full).
    const part = await api(omar, 'POST', '/appreciations/give', { recipientIds: [people.nadia.id, people.sara.id, people.yusuf.id], title: 'Thanks', message: 'Thank you!' });
    const r = part.body?.data;
    const by = Object.fromEntries((r?.results ?? []).map((x) => [x.recipientId, x]));
    check('partly sent (201): Nadia sent; Sara “already thanked today”; Yusuf “5 appreciations in the last 7 days”', part.status === 201 && r.sent === 1 && by[people.nadia.id]?.ok && by[people.sara.id]?.code === 'APPRECIATION_SAME_DAY' && /already thanked/.test(by[people.sara.id]?.error) && by[people.yusuf.id]?.code === 'APPRECIATION_WEEK_LIMIT' && /5 appreciations in the last 7 days/.test(by[people.yusuf.id]?.error), JSON.stringify(part.body).slice(0, 400));
    const six = await api(omar, 'POST', '/appreciations/give', { recipientIds: ['a', 'b', 'c', 'd', 'e', 'f'], message: 'Hi' });
    check('more than five at once: 400 in plain words', six.status === 400 && /at most 5 colleagues/.test(JSON.stringify(six.body)), JSON.stringify(six.body).slice(0, 300));
    const badLook = await api(omar, 'POST', '/appreciations/give', { recipientIds: [people.yusuf.id], message: 'Hi', theme: 'url(javascript:x)' });
    check('a colour that isn’t a theme or #rrggbb: 400', badLook.status === 400);
    const sixth = await api(omar, 'POST', '/appreciations/give', { recipientId: people.yusuf.id, message: 'Thanks' });
    check('one colleague the old way, at the limit: 409 with when the next one frees up', sixth.status === 409 && codeOf(sixth) === 'APPRECIATION_WEEK_LIMIT' && /You can send another on \d{1,2} \w{3} \d{4}\./.test(messageOf(sixth)), messageOf(sixth));
    const status = must(await api(omar, 'GET', '/appreciations/give'), 'status');
    check('give status: none left, five thanked today', status.leftThisWeek === 0 && status.thankedToday.length === 5);
    const pg2 = await newPage('omar');
    await pg2.goto(`${BASE}/appreciations/mine?give=1`);
    const dlg2 = pg2.getByRole('dialog', { name: 'Give an appreciation' });
    await dlg2.locator('[data-give-left]').waitFor();
    check('the window says the week is used up', /the most for a week/.test(await dlg2.locator('[data-give-left]').innerText()));
    await dlg2.locator('[data-colleague]').first().waitFor();
    check('…nobody can be picked, and Send says why', (await dlg2.locator('[data-colleague] input:not([disabled])').count()) === 0 && /used this week/.test(await dlg2.locator('[data-give-reason]').innerText()));
    await shot(pg2, '06-week-used');
    await pg2.context().close();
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

  await block('on a phone, in the dark look: a bottom sheet', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'dark', reducedMotion: 'reduce' });
    const pg = await ctx.newPage();
    await signIn(pg, 'mariam');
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
    const ground = await dlg.evaluate((el) => getComputedStyle(el).backgroundColor);
    const lum = (ground.match(/\d+/g) ?? [255, 255, 255]).slice(0, 3).reduce((a, b) => a + Number(b), 0) / 3;
    check('the dark look (a dark window)', lum < 80, ground);
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check('no sideways scrolling', !overflow);
    await dlg.locator('[data-colleague]').first().waitFor();
    const send = dlg.locator('[data-give-send]');
    check('Send is a 44px target and on screen', (await tapHeight(send)) >= 44 && ((await send.boundingBox())?.y ?? 9999) + ((await send.boundingBox())?.height ?? 0) <= 844, String(await tapHeight(send)));
    await dlg.locator(`[data-colleague="${people.omar.id}"] input`).check();
    await dlg.locator('[data-give-form] select').first().selectOption({ label: 'Template: Helping Hand' });
    check('a template shows its words with Omar’s name', (await dlg.getByRole('group', { name: 'Preview of the popup' }).innerText()).includes(`Thank you, ${fullName('omar')}`));
    check('less motion asked for: Play preview is off and says why', (await dlg.getByRole('button', { name: 'Play preview' }).isDisabled()) && /asks for less motion/.test(await dlg.locator('[data-give-preview]').innerText()));
    await shot(pg, '07-phone-dark-sheet');
    await send.click();
    await dlg.locator('[data-give-sent]').waitFor({ timeout: 15000 });
    check('sent from a phone with a template', (await dlg.locator('[data-give-sent]').innerText()).includes(`Sent to ${fullName('omar')}`));
    await ctx.close();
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
