/* global process, console, fetch, document, window, navigator */
// Send reminder (owner, 20 Dec 2026) end to end: the API rules against a live server and a database, then the website
// in a real Chrome (390, 768 and 1440 px, English and Arabic), with the email test mailbox (EMAIL_OUTBOX_DIR) and a
// stand-in SMS gateway on this computer — never a real email, SMS, push, WhatsApp or AI service.
//
//   node "Web Portal/backend/e2e/remind-e2e.mjs" --base http://localhost:4700 --fake-port 4701 --outbox <dir> \
//        --db-cli <mysql or mariadb client> --db-port 3595 --db-name <database> [--skip-ssl] [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts, with
//   ADMIN_TWO_STEP=off and EMAIL_OUTBOX_DIR = --outbox (the test mailbox).
// - The world (all demo names): companies "Contoso <tag>" and "Fabrikam <tag>"; on Contoso's project: Cara (creates the
//   task), Amir, Uma (a UAE number), Rana (reads Arabic), Noel (no email address) assigned; Wes watches; Pam runs the
//   project; Vic is on the team only; Nia is in Contoso but not on the team; Mia is Contoso's Manager; Fred is in
//   Fabrikam only; Clio is a client account; a guest contact on the task.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: REMIND_E2E_OUT (default C:/mico-dev/tmp/remind/shots). Exit code 0 = all passed.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4700').replace(/\/+$/, '');
const API = `${BASE}/api/v1`;
const FAKE_PORT = Number(arg('fake-port', '4701'));
const OUTBOX = arg('outbox', process.env.EMAIL_OUTBOX_DIR ?? '');
const OUT = path.resolve(process.env.REMIND_E2E_OUT || 'C:/mico-dev/tmp/remind/shots');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const PASSWORD = 'Password1!';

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
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.stack?.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 1800) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v || Date.now() > end) return v;
    await sleep(200);
  }
}

async function call(token, method, p, body, headers = {}) {
  const r = await fetch(`${API}${p}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
}
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};
async function session(identifier) {
  const r = await call(null, 'POST', '/auth/login', { identifier, password: PASSWORD, acceptChallenge: true });
  if (!r.body?.data?.accessToken) throw new Error(`sign-in as ${identifier}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body.data;
}

// ── The stand-in SMS gateway (as sms-gateway-e2e.mjs): POST /3rdparty/v1/messages, GET /messages/:id, /devices, /webhooks ──
const received = [];
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.headers.authorization !== `Basic ${Buffer.from('GATE:PASS').toString('base64')}`) return send(401, { message: 'Unauthorized' });
    const p = (req.url ?? '').replace(/^\/3rdparty\/v1/, '');
    if (req.method === 'GET' && p === '/devices') return send(200, [{ id: 'gate-phone', name: 'GATE', lastSeen: new Date().toISOString() }]);
    if (req.method === 'POST' && p === '/messages') {
      const m = JSON.parse(raw);
      received.push(m);
      return send(202, { id: m.id, state: 'Pending', recipients: m.phoneNumbers.map((x) => ({ phoneNumber: x, state: 'Pending' })) });
    }
    if (req.method === 'GET' && /^\/messages\//.test(p)) return send(200, { id: 'x', state: 'Processed', recipients: [] });
    if (req.method === 'GET' && p === '/webhooks') return send(200, []);
    if (req.method === 'POST' && p === '/webhooks') return send(201, { id: 'wh1' });
    send(404, { message: 'no such path' });
  });
});
await new Promise((r) => fake.listen(FAKE_PORT, '127.0.0.1', r));
const textsTo = (phone) => received.filter((m) => (m.phoneNumbers ?? []).includes(phone)).map((m) => m.textMessage?.text ?? m.message ?? '');

/** Emails in the test mailbox to an address since a moment: { subject, text }. */
function mailTo(email, since = 0) {
  if (!OUTBOX || !fs.existsSync(OUTBOX)) return [];
  return fs
    .readdirSync(OUTBOX)
    .filter((f) => f.endsWith('.txt'))
    .map((f) => ({ f, at: fs.statSync(path.join(OUTBOX, f)).mtimeMs, body: fs.readFileSync(path.join(OUTBOX, f), 'utf8') }))
    .filter((m) => m.at >= since && m.body.startsWith(`To: ${email}`))
    .map((m) => ({ subject: /^Subject: (.*)$/m.exec(m.body)?.[1] ?? '', text: m.body }));
}

// ─────────────────────────────────────────── the world ───────────────────────────────────────────
const tag = randomBytes(2).toString('hex');
const T = tag.toUpperCase();
const adminS = await session('admin@mico360.test');
const admin = adminS.accessToken;
const company = async (name, code) => must(await call(admin, 'POST', '/companies', { name: `${name} ${tag}`, code: `${code}${T}` }), `company ${name}`).id;
const CONTOSO = await company('Contoso', 'CT');
const FABRIKAM = await company('Fabrikam', 'FB');

async function account(first, opts = {}) {
  const temporary = `Temp-${tag}-5r`;
  const email = `${first.toLowerCase()}.${tag}@acme.test`;
  const r = opts.client
    ? await call(admin, 'POST', '/clients', { email, username: `${first.toLowerCase()}_${tag}`, password: temporary, firstName: first, lastName: `Acme ${tag}`, organisation: 'Northwind' })
    : await call(admin, 'POST', '/users', { email, username: `${first.toLowerCase()}_${tag}`, password: temporary, jobTitle: 'Site Engineer', firstName: first, lastName: `Acme ${tag}`, roleNames: opts.roles ?? ['EMPLOYEE'], companyIds: opts.companies ?? [CONTOSO] });
  const id = r.body?.data?.id;
  if (!id) throw new Error(`${first}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  await call(admin, 'POST', `/users/${id}/email-verified`, { reason: 'remind e2e test person' });
  const firstIn = await call(null, 'POST', '/auth/login', { identifier: email, password: temporary, acceptChallenge: true, acceptPasswordChange: true });
  const step = firstIn.body?.data?.changePassword;
  if (step) await call(null, 'POST', '/auth/password/first-change', { ticket: step.ticket, password: PASSWORD });
  else await call(admin, 'POST', `/users/${id}/password`, { password: PASSWORD });
  const s = await session(email);
  // The first-time tour (Learning Hub) would cover the page.
  if (!opts.client) await call(s.accessToken, 'PUT', '/training/tour', { done: true });
  // …and so would "Complete your profile", which opens by itself at a first sign-in.
  if (!opts.client) await call(s.accessToken, 'POST', '/users/me/profile-setup/shown');
  return { id, email, name: `${first} Acme ${tag}`, token: s.accessToken, s };
}
const P = {};
for (const name of ['Cara', 'Amir', 'Uma', 'Rana', 'Noel', 'Wes', 'Pam', 'Vic', 'Nia']) P[name.toLowerCase()] = await account(name);
P.mia = await account('Mia', { roles: ['MANAGER'] });
P.fred = await account('Fred', { companies: [FABRIKAM] });
P.clio = await account('Clio', { client: true });

const project = must(await call(admin, 'POST', '/projects', { code: `RM${T}`, name: `Contoso tower ${tag}`, status: 'ACTIVE', companyIds: [CONTOSO], memberIds: ['cara', 'amir', 'uma', 'rana', 'noel', 'wes', 'pam', 'vic'].map((k) => P[k].id) }), 'project');
must(await call(admin, 'PATCH', `/projects/${project.id}/members/${P.pam.id}`, { role: 'MANAGER' }), 'Pam runs the project');
const cols = must(await call(admin, 'GET', `/projects/${project.id}/columns`), 'columns').sort((a, b) => a.position - b.position);
const todo = cols.find((c) => c.category === 'TODO');
const dueDay = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
const assignees = ['amir', 'uma', 'rana', 'noel'].map((k) => P[k].id);
const makeTask = async (who, title, extra = {}) => must(await call(who, 'POST', '/tasks', { title, projectId: project.id, columnId: todo.id, dueDate: dueDay, assigneeIds: assignees, ...extra }), `task ${title}`);
const task = await makeTask(P.cara.token, 'Pour the slab');
must(await call(P.wes.token, 'POST', `/tasks/${task.id}/watch`), 'Wes watches');
// Rana reads Arabic; Noel has no email address (as a person whose details were removed: the stand-in address).
must(await call(P.rana.token, 'PUT', '/users/me/preferences', { locale: 'ar' }), 'Rana: Arabic');
const DB_CLI = arg('db-cli', '');
if (DB_CLI) execFileSync(DB_CLI, ['-umico', '-pmico', '--host=127.0.0.1', `--port=${arg('db-port', '3595')}`, ...(flag('skip-ssl') ? ['--skip-ssl'] : []), arg('db-name', ''), '-e', `UPDATE users SET email='noel.${tag}@removed.invalid' WHERE id='${P.noel.id}'`]);
const remind = (who, body, id = task.id) => call(who, 'POST', `/tasks/${id}/remind`, body);
const optionsOf = (who, id = task.id) => call(who, 'GET', `/tasks/${id}/remind`);

// ─────────────────────────────────────────── API ───────────────────────────────────────────
// A database used before: SMS starts switched off (it is site-wide).
await call(admin, 'PUT', '/sms/config/enabled', { enabled: false });
await block('SMS not set up yet: the SMS choice is greyed with the reason; sending by SMS is refused', async () => {
  const o = must(await optionsOf(P.cara.token), 'options');
  check('Email is available (the test mailbox)', o.channels.email.available === true, JSON.stringify(o.channels));
  check('SMS is unavailable, saying why', o.channels.sms.available === false && o.channels.sms.reason === 'SMS isn’t switched on for this site.', JSON.stringify(o.channels));
  check('choosing SMS anyway: 400', (await remind(P.cara.token, { channels: ['sms'], userIds: [P.amir.id] })).status === 400);
});

await block('Switch SMS on (stand-in gateway) and give people numbers', async () => {
  must(await call(admin, 'PUT', '/sms/config', { serverUrl: `http://127.0.0.1:${FAKE_PORT}/3rdparty/v1`, username: 'GATE', password: 'PASS' }), 'gateway');
  must(await call(admin, 'POST', '/sms/config/test', { phone: '9000 0001', dial: '968' }), 'a test SMS (to the stand-in gateway)');
  must(await call(admin, 'PUT', '/sms/config/enabled', { enabled: true }), 'SMS on');
  for (const [k, num, dial] of [['amir', '9100 0001', '968'], ['rana', '9100 0003', '968'], ['uma', '50 123 4567', '971'], ['noel', '9100 0004', '968']]) must(await call(admin, 'PUT', `/sms/users/${P[k].id}`, { smsPhone: num, smsUrgent: false, dial }), `${k}'s number`);
  const o = must(await optionsOf(P.cara.token), 'options');
  check('now SMS is available', o.channels.sms.available === true);
  const by = Object.fromEntries(o.recipients.map((r) => [r.id, r]));
  check('the dialog lists the four assignees, all with what they can get', o.recipients.length === 4 && by[P.uma.id].phoneAllowed === false && by[P.noel.id].hasEmail === false && by[P.amir.id].hasPhone === true, JSON.stringify(o.recipients));
});

await block('Who may send: anyone on the task', async () => {
  for (const [who, label] of [['cara', 'the creator'], ['amir', 'an assignee'], ['wes', 'a watcher'], ['pam', 'whoever runs the project'], ['mia', 'the company’s Manager']]) {
    const r = await remind(P[who].token, { channels: ['email'], userIds: [who === 'amir' ? P.uma.id : P.amir.id] });
    check(`${label} may send (200)`, r.status === 200, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  }
  const a = await remind(admin, { channels: ['email'], userIds: [P.amir.id] });
  check('an administrator may send (200)', a.status === 200, JSON.stringify(a.body).slice(0, 200));
});

await block('Who may not', async () => {
  const vic = await remind(P.vic.token, { channels: ['email'], userIds: [P.amir.id] });
  check('on the team but not on the task: 403, saying so', vic.status === 403 && vic.body?.error?.message === 'Only people on this task can send a reminder.', JSON.stringify(vic.body));
  check('…and the dialog says so too', (await optionsOf(P.vic.token)).body?.data?.canSend === false);
  const nia = await remind(P.nia.token, { channels: ['email'], userIds: [P.amir.id] });
  check('in the company but not on the project: refused (can’t open it)', nia.status === 404 || nia.status === 403, String(nia.status));
  check('another company: 404', (await remind(P.fred.token, { channels: ['email'], userIds: [P.amir.id] })).status === 404);
  check('a client account: 403', (await remind(P.clio.token, { channels: ['email'], userIds: [P.amir.id] })).status === 403);
  check('…and its dialog choices too: 403', (await optionsOf(P.clio.token)).status === 403);
  const guest = must(await call(P.cara.token, 'POST', `/projects/${project.id}/guests`, { name: `Gina Northwind ${tag}`, company: 'Northwind', designation: null, email: null, phone: null, confirmNew: true }), 'guest');
  must(await call(P.cara.token, 'POST', `/tasks/${task.id}/guests`, { guestId: guest.id }), 'guest on the task');
  const g = await remind(P.cara.token, { channels: ['email'], userIds: [guest.id] });
  check('a guest is never reminded (not an assignee): 400', g.status === 400, JSON.stringify(g.body));
  check('the guest is not offered in the dialog', !(await optionsOf(P.cara.token)).body.data.recipients.some((r) => r.id === guest.id));
  check('nobody signed in: 401', (await call(null, 'POST', `/tasks/${task.id}/remind`, { channels: ['email'], userIds: [P.amir.id] })).status === 401);
});

await block('Archived and Recycle Bin tasks, archived project', async () => {
  const archived = await makeTask(P.cara.token, 'Archived one');
  must(await call(admin, 'POST', `/tasks/${archived.id}/archive`), 'archive');
  const r = await remind(P.cara.token, { channels: ['email'], userIds: [P.amir.id] }, archived.id);
  check('an archived task: 409', r.status === 409, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  const binned = await makeTask(admin, 'Binned one');
  must(await call(admin, 'DELETE', `/tasks/${binned.id}`), 'delete (by its creator)');
  check('a task in the Recycle Bin: 404', (await remind(P.cara.token, { channels: ['email'], userIds: [P.amir.id] }, binned.id)).status === 404);
  const other = must(await call(admin, 'POST', '/projects', { code: `RA${T}`, name: `Contoso archive ${tag}`, status: 'ACTIVE', companyIds: [CONTOSO], memberIds: [P.cara.id, P.amir.id] }), 'project 2');
  const oc = must(await call(admin, 'GET', `/projects/${other.id}/columns`), 'columns 2');
  const old = must(await call(P.cara.token, 'POST', '/tasks', { title: 'Old one', projectId: other.id, columnId: oc.find((c) => c.category === 'TODO').id, assigneeIds: [P.amir.id] }), 'task 2');
  must(await call(admin, 'PUT', `/projects/${other.id}`, { status: 'ARCHIVED' }), 'archive project');
  const ap = await remind(P.cara.token, { channels: ['email'], userIds: [P.amir.id] }, old.id);
  check('a task of an archived project: 409 PROJECT_ARCHIVED', ap.status === 409 && ap.body?.error?.code === 'PROJECT_ARCHIVED', `${ap.status} ${JSON.stringify(ap.body).slice(0, 200)}`);
});

let firstSent = 0;
await block('Each person gets what they can — quiet hours and switched-off messages don’t stop it', async () => {
  // Amir: quiet hours all day, a Pause, email and SMS of everything off — a reminder sent by hand still goes.
  must(await call(P.amir.token, 'PUT', '/notifications/preferences', { quietHours: { mode: 'custom', start: '00:00', end: '23:59', daysOff: false }, pauseUntil: new Date(Date.now() + 3 * 86_400_000).toISOString() }), 'Amir: quiet hours + pause');
  must(await call(admin, 'PUT', `/sms/users/${P.amir.id}`, { smsPhone: '9100 0001', smsUrgent: false, dial: '968' }), 'Amir: Super Urgent SMS off');
  const since = Date.now() - 1000;
  firstSent = since;
  const before = received.length;
  const r = await remind(P.cara.token, { channels: ['email', 'sms'], userIds: assignees, note: 'Please send the photos before noon.' });
  const res = must(r, 'send');
  const by = Object.fromEntries(res.results.map((x) => [x.userId, x]));
  check('Amir: email sent and SMS sent (quiet hours, Pause and his switches ignored)', by[P.amir.id]?.email?.status === 'sent' && by[P.amir.id]?.sms?.status === 'sent', JSON.stringify(by[P.amir.id]));
  check('Uma: email sent; SMS "Number not in allowed countries"', by[P.uma.id]?.email?.status === 'sent' && by[P.uma.id]?.sms?.status === 'country' && by[P.uma.id]?.sms?.text === 'Number not in allowed countries', JSON.stringify(by[P.uma.id]));
  check('Noel: "No email address"; SMS sent', by[P.noel.id]?.email?.status === 'noEmail' && by[P.noel.id]?.email?.text === 'No email address' && by[P.noel.id]?.sms?.status === 'sent', JSON.stringify(by[P.noel.id]));
  check('Rana: both sent', by[P.rana.id]?.email?.status === 'sent' && by[P.rana.id]?.sms?.status === 'sent', JSON.stringify(by[P.rana.id]));
  check('the stand-in gateway got three texts (never Uma’s UAE number)', received.length - before === 3 && textsTo('+971501234567').length === 0, String(received.length - before));
  const amirText = textsTo('+96891000001').pop() ?? '';
  check('the SMS: sender, task, due day, note, link', amirText.startsWith(`MICO360 reminder from Cara Acme ${tag}: #${task.key} Pour the slab - due `) && amirText.includes('Please send the photos before noon.') && amirText.includes(`/tasks/${task.id}`), amirText);
  const ranaText = textsTo('+96891000003').pop() ?? '';
  check('Rana’s SMS is in Arabic', /تذكير MICO360 من/.test(ranaText), ranaText);
  const amirMail = await until(async () => mailTo(P.amir.email, since).find((m) => m.subject.startsWith('Reminder from') && m.text.includes('photos')));
  check('Amir’s email: "Reminder from Cara…: Pour the slab", with the note and link', !!amirMail && amirMail.subject === `Reminder from Cara Acme ${tag}: Pour the slab` && amirMail.text.includes('Please send the photos before noon.') && amirMail.text.includes(`/tasks/${task.id}`), JSON.stringify(amirMail)?.slice(0, 300));
  const ranaMail = await until(async () => mailTo(P.rana.email, since).find((m) => m.subject.includes('تذكير من')));
  check('Rana’s email is in Arabic', !!ranaMail, JSON.stringify(mailTo(P.rana.email, since).map((m) => m.subject)));
  check('nothing was emailed to Noel', mailTo(`noel.${tag}@removed.invalid`, since).length === 0);
});

await block('SMS limit, the sender never included, a double click', async () => {
  const again = must(await remind(P.cara.token, { channels: ['sms'], userIds: [P.amir.id] }), 'again by SMS');
  check('a second SMS to Amir within the hour: "SMS limit reached"', again.results[0]?.sms?.status === 'limit' && again.results[0]?.sms?.text === 'SMS limit reached (one SMS per task per person per hour)', JSON.stringify(again.results));
  const o = must(await optionsOf(P.amir.token), 'Amir’s options');
  check('the sender is never offered (Amir, an assignee, sees the other three)', o.recipients.length === 3 && !o.recipients.some((r) => r.id === P.amir.id));
  const self = await remind(P.amir.token, { channels: ['email'], userIds: [P.amir.id] });
  check('reminding yourself: 400', self.status === 400 && self.body?.error?.message === 'You can’t send a reminder to yourself.', JSON.stringify(self.body));
  await sleep(10_500); // Pam's reminder earlier (who may send) is more than 10 seconds old
  const both = await Promise.all([remind(P.pam.token, { channels: ['email'], userIds: [P.rana.id] }), remind(P.pam.token, { channels: ['email'], userIds: [P.rana.id] })]);
  const codes = both.map((r) => r.status).sort();
  check('a double click: one goes, the other is 409 REMINDER_JUST_SENT', codes[0] === 200 && codes[1] === 409 && both.find((r) => r.status === 409).body?.error?.code === 'REMINDER_JUST_SENT', JSON.stringify(codes));
  const third = await remind(P.pam.token, { channels: ['email'], userIds: [P.rana.id] });
  check('…still 409 within the 10 seconds', third.status === 409);
  await sleep(10_500);
  check('…and it goes again after 10 seconds (no other limit)', (await remind(P.pam.token, { channels: ['email'], userIds: [P.rana.id] })).status === 200);
  check('a note over 300 characters: 400', (await remind(P.cara.token, { channels: ['email'], userIds: [P.amir.id], note: 'x'.repeat(301) })).status === 400);
});

await block('What is recorded', async () => {
  const act = must(await call(P.cara.token, 'GET', `/tasks/${task.id}/activity`), 'activity');
  const rows = Array.isArray(act) ? act : (act?.items ?? act?.rows ?? []);
  const line = rows.find((a) => a.action === 'REMINDER_SENT' && Array.isArray(a.meta?.channels) && a.meta.channels.length === 2);
  check('the activity: REMINDER_SENT by Cara, by email and SMS, naming the four', !!line && line.meta.recipients.length === 4 && line.meta.note === 'Please send the photos before noon.', JSON.stringify(line)?.slice(0, 300));
  const log = must(await call(admin, 'GET', `/sms/log?kind=REMIND&task=${encodeURIComponent(task.key)}`), 'SMS log');
  const logRows = Array.isArray(log) ? log : (log?.rows ?? log?.items ?? []);
  check('the SMS log lists them as REMIND (sent, not sent, the limit)', logRows.length >= 4 && logRows.every((r) => r.kind === 'REMIND'), JSON.stringify(logRows.map((r) => `${r.kind}/${r.status}`)));
  const bell = must(await call(P.amir.token, 'GET', '/notifications?limit=100'), 'Amir’s notices');
  const list = Array.isArray(bell) ? bell : (bell?.items ?? bell?.rows ?? bell?.notifications ?? []);
  const notice = list.find((x) => x.type === 'TASK_REMINDER_MANUAL' && x.title.includes('Cara') && /photos/.test(x.body ?? ''));
  check('Amir’s bell: "Reminder from Cara…: KEY Pour the slab" (in quiet hours too)', !!notice && notice.title === `Reminder from Cara Acme ${tag}: ${task.key} Pour the slab` && /Note: Please send the photos before noon\./.test(notice.body ?? ''), JSON.stringify(notice ?? list.slice(0, 2)).slice(0, 300));
  const rb = must(await call(P.rana.token, 'GET', '/notifications?limit=100'), 'Rana’s notices');
  const rl = Array.isArray(rb) ? rb : (rb?.items ?? rb?.rows ?? rb?.notifications ?? []);
  const rn = rl.find((x) => x.type === 'TASK_REMINDER_MANUAL' && /photos/.test(x.body ?? ''));
  check('Rana’s bell is in Arabic', !!rn && rn.title.startsWith('تذكير من'), JSON.stringify(rn)?.slice(0, 200));
  check('Cara (the sender) got no bell notice of her own reminder', !(must(await call(P.cara.token, 'GET', '/notifications?limit=100'), 'Cara').items ?? []).some?.((x) => x.type === 'TASK_REMINDER_MANUAL'));
});

// ─────────────────────────────────────────── the website ───────────────────────────────────────────
const { chromium } = await import(pathToFileURL(PW).href);
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function pageFor(who, viewport, opts = {}) {
  const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce', ...(viewport.width < 768 ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(
    ([s, installed]) => {
      if (window !== window.top) return;
      if (installed) {
        const real = window.matchMedia.bind(window);
        window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false } : real(q));
      }
      if (sessionStorage.getItem('e2e.ready')) return;
      localStorage.setItem('mico360.theme', 'light');
      localStorage.setItem('mico360.accessToken', s.accessToken);
      localStorage.setItem('mico360.refreshToken', s.refreshToken);
      localStorage.setItem('mico360.user', JSON.stringify(s.user));
      sessionStorage.setItem('e2e.ready', '1');
    },
    [who, !!opts.installed],
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page };
}
const caraS = await session(P.cara.email);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
const panelOf = (page) => page.getByRole('dialog').filter({ hasText: task.key }).first();
const dialogOf = (page) => page.locator('[data-send-reminder]');

async function setLang(page, lang) {
  const name = lang === 'ar' ? 'العربية' : 'English';
  const button = page.getByRole('button', { name: /^(Language|اللغة): / }).first();
  if (await button.isVisible().catch(() => false)) {
    await button.click();
    await page.getByRole('menuitemradio', { name }).click();
  } else {
    // A phone: Language is in the More sheet.
    await page.getByRole('button', { name: /^(More|المزيد)$/ }).last().click();
    const sheet = page.locator('[data-sheet-switches]');
    await sheet.waitFor();
    await sheet.getByRole('group', { name: /^(Language|اللغة)$/ }).getByRole('button', { name }).click();
    await page.keyboard.press('Escape');
  }
  await until(async () => (await page.evaluate(() => document.documentElement.dir)) === (lang === 'ar' ? 'rtl' : 'ltr'));
}

for (const [label, viewport] of [['phone', { width: 390, height: 844 }], ['tablet', { width: 768, height: 1024 }], ['desktop', { width: 1440, height: 900 }]]) {
  for (const lang of ['en', 'ar']) {
    await block(`The task panel → Send reminder (${label}, ${lang === 'ar' ? 'Arabic' : 'English'})`, async () => {
      const { ctx, page } = await pageFor(caraS, viewport);
      await page.goto(`${BASE}/board?project=${project.id}&task=${task.id}`);
      const panel = panelOf(page);
      await panel.waitFor({ timeout: 30000 });
      if (lang === 'ar') {
        await page.keyboard.press('Escape');
        await setLang(page, 'ar');
        await page.goto(`${BASE}/board?project=${project.id}&task=${task.id}`);
        await panel.waitFor({ timeout: 30000 });
      }
      const button = panel.locator('[data-send-reminder-button]');
      await button.scrollIntoViewIfNeeded();
      check('the "Send reminder" button is beside Assigned', (await button.innerText()).trim() === (lang === 'ar' ? 'إرسال تذكير' : 'Send reminder'), await button.innerText());
      const box = await button.boundingBox();
      check('…a comfortable target on this screen', !!box && box.height >= (viewport.width < 768 ? 32 : 28), JSON.stringify(box));
      await button.click();
      const d = dialogOf(page);
      await d.waitFor({ timeout: 15000 });
      await d.locator('[data-recipient]').first().waitFor({ timeout: 15000 });
      const dBox = await d.boundingBox();
      check('the dialog fits the screen', !!dBox && dBox.x >= -1 && dBox.x + dBox.width <= viewport.width + 1, JSON.stringify(dBox));
      check('four people offered, all ticked', (await d.locator('[data-recipient] input:checked').count()) === 4);
      check('both channels ticked (both set up)', (await d.locator('[data-channel] input:checked').count()) === 2);
      const uma = d.locator(`[data-recipient="${P.uma.id}"]`);
      check('Uma: "Number not in allowed countries" beside her name', ((await uma.textContent()) ?? '').includes(lang === 'ar' ? 'الرقم ليس من الدول المسموح بها' : 'Number not in allowed countries'), await uma.textContent());
      if (lang === 'ar') check('the dialog reads right to left', (await page.evaluate(() => document.documentElement.dir)) === 'rtl');
      // Only Rana, by email (no SMS: Amir's hourly limit and the like aren't touched here).
      for (const k of ['amir', 'uma', 'noel']) await d.locator(`[data-recipient="${P[k].id}"] input`).uncheck();
      await d.locator('[data-channel="sms"] input').uncheck();
      await d.locator('textarea').fill(lang === 'ar' ? 'أرسل الصور من فضلك' : 'Please bring the drawings.');
      await shot(page, `${label}-${lang}-1-dialog`);
      // A fresh sender each time: different channels avoid the 10-second double-click answer across screens.
      await sleep(10_500);
      await d.getByRole('button', { name: lang === 'ar' ? 'إرسال تذكير' : 'Send reminder' }).click();
      const results = d.locator('[data-remind-results]');
      await results.waitFor({ timeout: 15000 });
      const text = await results.innerText();
      check('the results: Rana — email sent', text.includes(P.rana.name) && text.includes(lang === 'ar' ? 'أُرسل بريد إلكتروني' : 'Email sent'), text);
      await shot(page, `${label}-${lang}-2-results`);
      await d.locator('[data-remind-done]').click();
      const act = panel.getByText(lang === 'ar' ? `أرسل تذكيرًا عبر البريد الإلكتروني إلى ${P.rana.name}` : `sent a reminder by email to ${P.rana.name}`, { exact: false }).first();
      check('the activity shows the reminder', !!(await until(async () => (await act.count()) > 0, 15000)));
      await act.scrollIntoViewIfNeeded().catch(() => {});
      await shot(page, `${label}-${lang}-3-activity`);
      if (lang === 'ar') {
        await page.keyboard.press('Escape');
        await setLang(page, 'en');
      }
      await ctx.close();
    });
  }
}

for (const lang of ['en', 'ar']) {
  await block(`Everyone, by email and SMS: each person's own result (desktop, ${lang === 'ar' ? 'Arabic' : 'English'})`, async () => {
    const pamS = await session(P.pam.email);
    const { ctx, page } = await pageFor(pamS, { width: 1440, height: 900 });
    await page.goto(`${BASE}/board?project=${project.id}&task=${task.id}`);
    const panel = panelOf(page);
    await panel.waitFor({ timeout: 30000 });
    if (lang === 'ar') {
      await page.keyboard.press('Escape');
      await setLang(page, 'ar');
      await page.goto(`${BASE}/board?project=${project.id}&task=${task.id}`);
      await panel.waitFor({ timeout: 30000 });
    }
    await panel.locator('[data-send-reminder-button]').click();
    const d = dialogOf(page);
    await d.locator('[data-recipient]').first().waitFor({ timeout: 15000 });
    await sleep(10_500);
    await d.getByRole('button', { name: lang === 'ar' ? 'إرسال تذكير' : 'Send reminder' }).click();
    const results = d.locator('[data-remind-results]');
    await results.waitFor({ timeout: 20000 });
    const text = await results.innerText();
    const words = lang === 'ar' ? ['لا يوجد بريد إلكتروني', 'الرقم ليس من الدول المسموح بها'] : ['No email address', 'Number not in allowed countries', 'SMS limit reached'];
    check('the results list each person with what happened', words.every((w) => text.includes(w)) && [P.amir, P.uma, P.rana, P.noel].every((p) => text.includes(p.name)), text);
    await shot(page, `desktop-${lang}-6-everyone-results`);
    if (lang === 'ar') {
      await d.locator('[data-remind-done]').click();
      await page.keyboard.press('Escape');
      await setLang(page, 'en');
    }
    await ctx.close();
  });
}

await block('The board card ⋯ menu offers "Send reminder…"', async () => {
  const { ctx, page } = await pageFor(caraS, { width: 1440, height: 900 });
  await page.goto(`${BASE}/board?project=${project.id}`);
  const card = page.locator(`[data-card-key="${task.key}"]`);
  await card.waitFor({ timeout: 30000 });
  await card.hover();
  const menuButton = page.getByRole('button', { name: new RegExp(`More actions.*${task.key}|${task.key}.*More actions|More actions`) }).filter({ has: page.locator('svg') });
  const own = card.locator('xpath=..').getByRole('button', { name: /More actions|More/ }).first();
  await (await own.count() ? own : menuButton.first()).click();
  const item = page.getByRole('menuitem', { name: 'Send reminder…' });
  check('the card menu has "Send reminder…"', !!(await until(async () => (await item.count()) > 0, 8000)));
  await item.first().click();
  await dialogOf(page).locator('[data-recipient]').first().waitFor({ timeout: 15000 });
  check('…and it opens the dialog', (await dialogOf(page).locator('[data-recipient]').count()) === 4);
  await shot(page, 'desktop-en-4-board-menu');
  await ctx.close();
});

await block('Offline (the installed app): the button is shown, unavailable, "Needs internet"', async () => {
  const { ctx, page } = await pageFor(caraS, { width: 1440, height: 900 }, { installed: true });
  await page.goto(`${BASE}/board?project=${project.id}&task=${task.id}`);
  const panel = panelOf(page);
  await panel.waitFor({ timeout: 30000 });
  await ctx.setOffline(true);
  const button = panel.locator('[data-send-reminder-button]');
  check('the button says it needs internet', !!(await until(async () => (await button.getAttribute('aria-disabled')) === 'true' && (await button.getAttribute('title')) === 'Needs internet', 10000)), `${await button.getAttribute('aria-disabled')} ${await button.getAttribute('title')}`);
  await button.click().catch(() => {});
  await sleep(500);
  check('…and opens nothing (never queued)', (await dialogOf(page).count()) === 0);
  await shot(page, 'desktop-en-5-offline');
  await ctx.setOffline(false);
  await ctx.close();
});

// Send reminder now (owner, 20 Dec 2026): the Reminders box offers sending one straight away — the same dialog.
for (const [lang, viewport, label] of [
  ['en', { width: 1440, height: 900 }, 'desktop'],
  ['en', { width: 390, height: 844 }, 'phone'],
  ['ar', { width: 390, height: 844 }, 'phone'],
]) {
  await block(`Reminders box: "Send reminder now" (${label}, ${lang === 'ar' ? 'Arabic' : 'English'})`, async () => {
    const { ctx, page } = await pageFor(caraS, viewport);
    if (lang === 'ar') {
      await page.goto(`${BASE}/board?project=${project.id}`);
      await setLang(page, 'ar');
    }
    await page.goto(`${BASE}/board?project=${project.id}&task=${task.id}`);
    const panel = panelOf(page);
    await panel.waitFor({ timeout: 30000 });
    await panel.locator('#task-reminders-heading button').click();
    const now = panel.locator('[data-send-reminder-now]');
    check('the Reminders box has "Send reminder now"', !!(await until(async () => (await now.count()) === 1, 10000)));
    check('…with its words', (await panel.locator('[data-remind-now]').innerText()).includes(lang === 'ar' ? 'إرسال تذكير الآن' : 'Send reminder now'));
    await now.scrollIntoViewIfNeeded();
    await shot(page, `${label}-${lang}-7-reminders-box`);
    await now.click();
    await dialogOf(page).locator('[data-recipient]').first().waitFor({ timeout: 15000 });
    check('…and it opens the Send reminder dialog with the people assigned', (await dialogOf(page).locator('[data-recipient]').count()) === 4);
    await shot(page, `${label}-${lang}-8-reminders-box-dialog`);
    if (lang === 'ar') {
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await setLang(page, 'en');
    }
    await ctx.close();
  });
}

await block('Reminders box: someone not on the task gets no "Send reminder now"', async () => {
  // Vic is in the project but not on the task (no creator, assignee or watcher, doesn't run it).
  const vicS = await session(P.vic.email);
  const { ctx, page } = await pageFor(vicS, { width: 1440, height: 900 });
  await page.goto(`${BASE}/board?project=${project.id}&task=${task.id}`);
  const panel = panelOf(page);
  await panel.waitFor({ timeout: 30000 });
  await panel.locator('#task-reminders-heading button').click();
  await panel.getByRole('button', { name: 'Add reminder' }).or(panel.getByText('No one to remind')).first().waitFor({ timeout: 10000 }).catch(() => {});
  await sleep(800);
  check('no "Send reminder now" in the box', (await panel.locator('[data-send-reminder-now]').count()) === 0);
  check('…and no Send reminder button in the panel either', (await panel.locator('[data-send-reminder-button]').count()) === 0);
  await ctx.close();
});

check('no errors on the pages', errors.length === 0, errors.join(' | '));
await browser.close();
fake.close();
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
