/**
 * SMS alerts (11 Dec 2026) end to end, with a FAKE Android SMS Gateway. Runs against a LIVE server + database (seeded:
 * admin@mico360.test and omar, password Password1!) and starts the fake gateway itself:
 *   E2E_BASE=http://localhost:4000/api/v1 node e2e/sms-gateway-e2e.mjs
 * The fake listens on 127.0.0.1:FAKE_PORT (default 4590); the server must be able to reach it. Steps: save the gateway
 * details (with a signing key) → test SMS → switch SMS on → give omar a number → a Super Urgent task for omar → the fake
 * receives it → a signed "delivered" report → the SMS log says Delivered → complete the task → nothing more waits.
 * Allowed countries (owner): Oman alone by default; a test SMS to a UAE number is refused, never reaches the gateway and is
 * logged Not sent; a person's UAE number is saved with a note.
 * 12 Dec 2026: the phone status (GET /devices, Check now), the Usage card's numbers, What sends an SMS, the sign-in code
 * choice (shown only while a phone is online), and several gateways: three stand-ins on the same fake (GATE, BACK, THIRD
 * logins) — the Default offline → gateway 2 sends; gateway 2 offline too → gateway 3; the SMS log names each one.
 * Exit code 0 = all passed. It switches SMS off, deletes the added gateways and clears omar's number at the end.
 */
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const FAKE_PORT = Number(process.env.FAKE_PORT ?? 4590);
const SIGNING_KEY = 'e2e-signing-key';
/** Since 1.24 the administrator signs in with a code: the development server's EMAIL_OUTBOX_DIR holds the email. */
const OUTBOX = process.env.EMAIL_OUTBOX_DIR ?? '';
let pass = 0;
let fail = 0;
const ck = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name} ${extra}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── The fake gateway: POST /3rdparty/v1/messages, GET /messages/:id, GET/POST /webhooks (Basic GATE:PASS) ──
const received = [];
const hooks = [];
const states = new Map();
/** 12 Dec 2026: which login sent each message (GATE = Default, BACK, THIRD), and which logins answer 503. */
const via = new Map();
const downs = new Set();
const fake = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const who = ['GATE', 'BACK', 'THIRD'].find((u) => req.headers.authorization === `Basic ${Buffer.from(`${u}:PASS`).toString('base64')}`);
    const ok = Boolean(who);
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (!ok) return send(401, { message: 'Unauthorized' });
    const path = (req.url ?? '').replace(/^\/3rdparty\/v1/, '');
    if (downs.has(who)) return send(503, { message: 'Service unavailable' });
    if (req.method === 'GET' && path === '/devices') return send(200, [{ id: `${who}-phone`, name: who, lastSeen: new Date().toISOString() }]);
    if (req.method === 'POST' && path === '/messages') {
      const m = JSON.parse(body);
      received.push(m);
      via.set(m.id, who);
      states.set(m.id, 'Pending');
      return send(202, { id: m.id, state: 'Pending', recipients: m.phoneNumbers.map((p) => ({ phoneNumber: p, state: 'Pending' })) });
    }
    const one = /^\/messages\/([^/?]+)/.exec(path);
    if (req.method === 'GET' && one) {
      const s = states.get(decodeURIComponent(one[1]));
      return s ? send(200, { id: one[1], state: s, recipients: [{ phoneNumber: '+96890000000', state: s }] }) : send(404, { message: 'not found' });
    }
    if (req.method === 'GET' && path === '/webhooks') return send(200, hooks);
    if (req.method === 'POST' && path === '/webhooks') {
      const h = { id: `wh${hooks.length + 1}`, ...JSON.parse(body) };
      hooks.push(h);
      return send(201, h);
    }
    send(404, { message: 'no such path' });
  });
});

async function api(method, path, token, body) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
}
async function login(identifier) {
  const r = await api('POST', '/auth/login', null, { identifier, password: 'Password1!', acceptChallenge: true });
  const ch = r.body?.data?.challenge;
  if (!ch) return r.body?.data?.accessToken;
  if (!OUTBOX) throw new Error('Set EMAIL_OUTBOX_DIR to the server\'s email outbox: the administrator signs in with a code.');
  const file = readdirSync(OUTBOX).filter((n) => n.endsWith('.txt')).sort().pop();
  const code = /\b(\d{6})\b/.exec(readFileSync(join(OUTBOX, file), 'utf8'))?.[1];
  const v = await api('POST', '/auth/challenge/verify', null, { challenge: ch.token, code });
  return v.body?.data?.accessToken;
}
/** Check now is limited to 5 a minute for each administrator: wait out a 429. */
async function checkNow(token) {
  for (let i = 0; i < 20; i++) {
    const r = await api('POST', '/sms/health/check', token);
    if (r.status !== 429) return r;
    await sleep(5000);
  }
  throw new Error('Check now stayed rate-limited');
}
async function waitFor(what, test, ms = 100_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await test();
    if (v) return v;
    await sleep(1000);
  }
  return null;
}

async function main() {
  await new Promise((r) => fake.listen(FAKE_PORT, '127.0.0.1', r));
  const admin = await login('admin@mico360.test');
  ck('admin signs in', Boolean(admin));
  const omarTok = await login('omar');
  const users = (await api('GET', '/users', admin)).body.data;
  const omar = users.find((u) => u.username === 'omar');
  ck('omar exists', Boolean(omar));

  console.log('\nSMS: System Settings');
  // A run before this one left the same details tested: other details first, so these count as changed.
  await api('PUT', '/sms/config', admin, { serverUrl: `http://127.0.0.1:${FAKE_PORT}/3rdparty/v1`, username: 'GATE', password: 'OLD-PASS' });
  const saved = await api('PUT', '/sms/config', admin, { serverUrl: `http://127.0.0.1:${FAKE_PORT}/3rdparty/v1`, username: 'GATE', password: 'PASS', signingKey: SIGNING_KEY });
  ck('save the gateway details (200), the password not answered', saved.status === 200 && !JSON.stringify(saved.body).includes('PASS"') && saved.body.data.passwordSaved === true, JSON.stringify(saved.body).slice(0, 200));
  const early = await api('PUT', '/sms/config/enabled', admin, { enabled: true });
  ck('switching on before a test is refused (409)', early.status === 409, `got ${early.status}`);
  const test = await api('POST', '/sms/config/test', admin, { phone: '9000 0001', dial: '968' });
  ck('a test SMS is accepted by the gateway', test.status === 200 && test.body.data.ok === true, JSON.stringify(test.body).slice(0, 200));
  ck('the fake received the test', received.some((m) => m.phoneNumbers[0] === '+96890000001' && /test message/.test(m.textMessage.text)));
  const on = await api('PUT', '/sms/config/enabled', admin, { enabled: true });
  ck('SMS switched on', on.status === 200 && on.body.data.enabled === true);
  const reg = await api('POST', '/sms/config/webhooks', admin);
  ck('delivery reports registered (sent, delivered, failed)', reg.status === 200 && reg.body.data.webhooks.length === 3 && hooks.length === 3);
  const emp = await api('GET', '/sms/config', omarTok);
  ck('an employee can’t read the SMS settings (403)', emp.status === 403, `got ${emp.status}`);

  console.log('\nSMS: allowed countries');
  const countries = await api('GET', '/sms/countries', admin);
  ck('allowed countries: Oman alone by default', countries.status === 200 && JSON.stringify(countries.body.data.countries) === '["OM"]', JSON.stringify(countries.body));
  const none = await api('PUT', '/sms/countries', admin, { countries: [] });
  ck('an empty list is refused (400, “Pick at least one country.”)', none.status === 400 && none.body?.error?.message === 'Pick at least one country.', `got ${none.status} ${JSON.stringify(none.body).slice(0, 160)}`);
  const before = received.length;
  const uaeTest = await api('POST', '/sms/config/test', admin, { phone: '50 123 4567', dial: '971' });
  ck('a test SMS to a UAE number is refused in plain words (400)', uaeTest.status === 400 && uaeTest.body?.error?.message === 'This number’s country isn’t allowed for SMS. Add it in Allowed countries first.', `got ${uaeTest.status} ${JSON.stringify(uaeTest.body).slice(0, 200)}`);
  ck('the gateway never got it', received.length === before && !received.some((m) => m.phoneNumbers[0] === '+971501234567'));
  const blockedLog = await api('GET', '/sms/log?status=BLOCKED&kind=TEST', admin);
  const blockedRow = blockedLog.body?.data?.[0];
  ck('the SMS log shows it Not sent, country not allowed, the number masked', blockedRow?.status === 'BLOCKED' && blockedRow.reason === 'Not sent: country not allowed (+971)' && blockedRow.phone === '+971 ••••4567' && !JSON.stringify(blockedLog.body).includes('501234567'), JSON.stringify(blockedRow));
  const uaeNumber = await api('PUT', `/sms/users/${omar.id}`, admin, { smsPhone: '50 123 4567', smsUrgent: true, dial: '971' });
  ck('a UAE number is still saved, with the note', uaeNumber.status === 200 && uaeNumber.body.data.smsPhone === '+971501234567' && uaeNumber.body.data.countryNote === 'SMS is only sent to numbers in: Oman. To text this person, add their country in System Settings → SMS → Allowed countries.', JSON.stringify(uaeNumber.body).slice(0, 200));

  console.log('\nSMS: a person’s number');
  const number = await api('PUT', `/sms/users/${omar.id}`, admin, { smsPhone: '9000 0002', smsUrgent: true, dial: '968' });
  ck('an administrator sets omar’s number (kept as +968…, no note)', number.status === 200 && number.body.data.smsPhone === '+96890000002' && number.body.data.countryNote === null);

  console.log('\nSMS: a Super Urgent task');
  const projects = (await api('GET', '/projects', admin)).body.data;
  let project = null;
  for (const p of projects) {
    const members = (await api('GET', `/projects/${p.id}/members`, admin)).body?.data ?? [];
    if (members.some((m) => (m.userId ?? m.id ?? m.user?.id) === omar.id)) {
      project = p;
      break;
    }
  }
  project ??= projects[0];
  await api('POST', `/projects/${project.id}/members`, admin, { userIds: [omar.id] });
  const columns = (await api('GET', `/projects/${project.id}/columns`, admin)).body.data.sort((a, b) => a.position - b.position);
  const todo = columns.find((c) => c.category === 'TODO') ?? columns[0];
  // An employee on a project they don't run (the demo data: any of these).
  let member = null;
  for (const name of ['sara', 'bilal', 'zara', 'hassan', 'nadia', 'yusuf', 'mariam', 'imran']) {
    const tok = await login(name);
    const theirs = tok ? ((await api('GET', '/projects', tok)).body?.data ?? []) : [];
    const p = theirs.find((x) => x.canManage === false);
    if (p) {
      member = { tok, p };
      break;
    }
  }
  if (member) {
    const cols = (await api('GET', `/projects/${member.p.id}/columns`, admin)).body.data.sort((a, b) => a.position - b.position);
    const refused = await api('POST', '/tasks', member.tok, { title: 'SMS e2e (employee)', projectId: member.p.id, columnId: cols[0].id, priority: 'SUPER_URGENT' });
    ck('an employee who doesn’t run the project can’t make it Super Urgent (403, plain words)', refused.status === 403 && /Only managers can set Super Urgent/.test(refused.body?.error?.message ?? ''), `got ${refused.status} ${JSON.stringify(refused.body).slice(0, 160)}`);
  } else ck('found an employee on a project they don’t run', false);
  const due = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  // Review #1: the sweep woken several times at once (each switch-on wakes it) still sends each message once.
  const [made] = await Promise.all([
    api('POST', '/tasks', admin, { title: 'SMS e2e pump check', projectId: project.id, columnId: todo.id, priority: 'SUPER_URGENT', dueDate: due, assigneeIds: [omar.id] }),
    ...Array.from({ length: 4 }, () => api('PUT', '/sms/config/enabled', admin, { enabled: true })),
  ]);
  ck('the administrator makes a Super Urgent task for omar (201)', made.status === 201 && made.body.data.priority === 'SUPER_URGENT', `got ${made.status} ${JSON.stringify(made.body).slice(0, 200)}`);
  const task = made.body.data;
  const sms = await waitFor('the SMS', () => received.find((m) => m.phoneNumbers[0] === '+96890000002' && m.textMessage.text.includes(task.key)));
  ck('omar’s phone gets the SMS (the sweep is woken at once)', Boolean(sms));
  await sleep(4000);
  const copies = received.filter((m) => m.phoneNumbers[0] === '+96890000002' && m.textMessage.text.includes(task.key)).length;
  ck('it is sent once, though the sweep was woken five times at once', copies === 1, `got ${copies}`);
  if (sms) {
    ck('it names the task, says Super Urgent and links to it', /^MICO360 SUPER URGENT: #/.test(sms.textMessage.text) && sms.textMessage.text.includes(`/tasks/${task.id}`), sms.textMessage.text);
    const payload = JSON.stringify({ id: 'evt1', webhookId: 'wh2', event: 'sms:delivered', deviceId: 'phone', payload: { messageId: sms.id, phoneNumber: '+96890000002', deliveredAt: new Date().toISOString() } });
    const forged = await fetch(`${BASE}/sms/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-timestamp': String(Math.floor(Date.now() / 1000)), 'x-signature': '0'.repeat(64) }, body: payload });
    ck('a delivery report with a wrong signature is refused (401)', forged.status === 401, `got ${forged.status}`);
    const ts = String(Math.floor(Date.now() / 1000));
    const signed = await fetch(`${BASE}/sms/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-signature': createHmac('sha256', SIGNING_KEY).update(payload + ts).digest('hex') }, body: payload });
    ck('a signed delivery report is taken (200)', signed.status === 200, `got ${signed.status}`);
    const log = await api('GET', `/sms/log?task=${encodeURIComponent(task.key)}`, admin);
    const row = log.body?.data?.find((r) => r.id === sms.id);
    ck('the SMS log says Delivered, the number masked', row?.status === 'DELIVERED' && row.phone === '+968 ••••0002' && !JSON.stringify(log.body).includes('90000002'), JSON.stringify(row));
  }

  console.log('\nSMS: completed');
  const done = columns.find((c) => c.category === 'DONE');
  if (done) {
    const mv = await api('PATCH', `/tasks/${task.id}/move`, admin, { columnId: done.id });
    ck('the task is completed', mv.status === 200, `got ${mv.status}`);
    await sleep(5000);
    const log = await api('GET', `/sms/log?task=${encodeURIComponent(task.key)}&status=WAITING,HELD`, admin);
    ck('nothing waits for it any more', log.status === 200 && log.body.meta.total === 0, JSON.stringify(log.body).slice(0, 200));
  }

  console.log('\nSMS: phone status (12 Dec 2026)');
  const checked = await api('POST', '/sms/health/check', admin);
  ck('Check now: the main phone is online (seen just now)', checked.status === 200 && checked.body.data.main.online === true && checked.body.data.main.lastSeen, JSON.stringify(checked.body).slice(0, 200));
  const health = await api('GET', '/sms/health', admin);
  ck('the phone status is kept (GET /sms/health)', health.status === 200 && health.body.data.main.online === true);
  ck('an employee can’t check the phone (403)', (await api('POST', '/sms/health/check', omarTok)).status === 403);

  console.log('\nSMS: usage (12 Dec 2026)');
  const usage = await api('GET', '/sms/usage', admin);
  const u = usage.body?.data;
  ck('usage: this month counts the messages given to the gateway, and the not-sent one', usage.status === 200 && u.totals.thisMonth.accepted >= 2 && u.totals.thisMonth.blocked >= 1 && u.totals.today.accepted >= 2, JSON.stringify(u?.totals));
  ck('usage: a day for each day of the month, and a Test messages line', u?.byDay?.length >= 28 && u.byPerson.some((l) => l.key === 'TEST' && l.name === 'Test messages'), JSON.stringify(u?.byPerson).slice(0, 200));
  ck('usage: a bad month is refused (400)', (await api('GET', '/sms/usage?month=2026-13', admin)).status === 400);

  console.log('\nSMS: What sends an SMS + the sign-in code choice (12 Dec 2026)');
  const kinds = await api('GET', '/sms/kinds', admin);
  ck('What sends an SMS: new kinds start off, the sign-in code on', kinds.status === 200 && kinds.body.data.signIn === true && kinds.body.data.meeting === false && kinds.body.data.system === false, JSON.stringify(kinds.body).slice(0, 200));
  ck('employees can’t read it (403)', (await api('GET', '/sms/kinds', omarTok)).status === 403);
  const putK = await api('PUT', '/sms/kinds', admin, { ...kinds.body.data, meeting: true, approval: true, urgentOverdue: true, system: true });
  ck('switching the other kinds on saves them', putK.status === 200 && putK.body.data.meeting === true && putK.body.data.system === true, JSON.stringify(putK.body).slice(0, 200));
  await api('PUT', '/sms/config/enabled', admin, { enabled: true });
  await checkNow(admin);
  const offerOn = (await api('GET', '/auth/two-step', admin)).body?.data?.codeBy;
  ck('the sign-in code choice shows while a phone is online', offerOn?.smsShown === true, JSON.stringify(offerOn));
  downs.add('GATE');
  await checkNow(admin);
  const offerOff = (await api('GET', '/auth/two-step', admin)).body?.data?.codeBy;
  ck('and hides when every phone is offline', offerOff?.smsShown === false, JSON.stringify(offerOff));
  downs.delete('GATE');
  await checkNow(admin);
  await api('PUT', '/sms/kinds', admin, kinds.body.data);

  console.log('\nSMS: several gateways (12 Dec 2026)');
  const url = `http://127.0.0.1:${FAKE_PORT}/3rdparty/v1`;
  const list0 = await api('GET', '/sms/gateways', admin);
  const def = list0.body?.data?.find((g) => g.isDefault);
  ck('the saved gateway is the Default, named “Main phone”', list0.status === 200 && def?.name === 'Main phone', JSON.stringify(list0.body).slice(0, 200));
  ck('employees can’t list gateways (403)', (await api('GET', '/sms/gateways', omarTok)).status === 403);
  const g2 = (await api('POST', '/sms/gateways', admin, { name: 'Northwind site phone', serverUrl: url, username: 'BACK', password: 'PASS' })).body?.data;
  const g3 = (await api('POST', '/sms/gateways', admin, { name: 'Fabrikam spare phone', serverUrl: url, username: 'THIRD', password: 'PASS' })).body?.data;
  ck('two more gateways added, untested, no password answered', g2?.tested === false && g3?.tested === false && !JSON.stringify([g2, g3]).includes('"PASS"'), JSON.stringify([g2, g3]).slice(0, 200));
  const t2r = await api('POST', `/sms/gateways/${g2.id}/test`, admin, { phone: '9000 0003', dial: '968' });
  const t2msg = received.find((m) => m.phoneNumbers[0] === '+96890000003');
  ck('gateway 2’s test goes through gateway 2', t2r.body?.data?.ok === true && t2msg && via.get(t2msg.id) === 'BACK', JSON.stringify(t2r.body).slice(0, 200));
  const t3r = await api('POST', `/sms/gateways/${g3.id}/test`, admin, { phone: '9000 0004', dial: '968' });
  const t3msg = received.find((m) => m.phoneNumbers[0] === '+96890000004');
  ck('gateway 3’s test goes through gateway 3', t3r.body?.data?.ok === true && t3msg && via.get(t3msg.id) === 'THIRD', JSON.stringify(t3r.body).slice(0, 200));
  const audits = (await api('GET', '/audit-logs?action=sms.gateway.add&limit=5', admin)).body;
  ck('adding is audit-logged without the password', !JSON.stringify(audits ?? '').includes('"PASS"'));

  downs.add('GATE');
  await checkNow(admin);
  const ta = (await api('POST', '/tasks', admin, { title: 'SMS e2e gateway two', projectId: project.id, columnId: todo.id, priority: 'SUPER_URGENT', dueDate: due, assigneeIds: [omar.id] })).body.data;
  const viaTwo = await waitFor('the gateway-2 SMS', () => received.find((m) => m.phoneNumbers[0] === '+96890000002' && m.textMessage.text.includes(ta.key)));
  ck('the Default offline: the Super Urgent SMS goes through gateway 2', viaTwo && via.get(viaTwo.id) === 'BACK', viaTwo ? via.get(viaTwo.id) : 'not received');
  const logA = (await api('GET', `/sms/log?task=${encodeURIComponent(ta.key)}`, admin)).body?.data?.[0];
  ck('the SMS log names gateway 2', logA?.gateway === g2.id && logA?.gatewayName === 'Northwind site phone', JSON.stringify(logA).slice(0, 200));
  const bells = (await api('GET', '/notifications?limit=20', admin)).body?.data ?? [];
  ck('administrators get the bell naming the offline gateway', bells.some((n) => n.type === 'SMS_PHONE' && n.title === "SMS phone 'Main phone' is offline"), JSON.stringify(bells.slice(0, 3)).slice(0, 240));

  downs.add('BACK');
  await checkNow(admin);
  const tb = (await api('POST', '/tasks', admin, { title: 'SMS e2e gateway three', projectId: project.id, columnId: todo.id, priority: 'SUPER_URGENT', dueDate: due, assigneeIds: [omar.id] })).body.data;
  const viaThree = await waitFor('the gateway-3 SMS', () => received.find((m) => m.phoneNumbers[0] === '+96890000002' && m.textMessage.text.includes(tb.key)));
  ck('gateway 2 offline too: it goes through gateway 3', viaThree && via.get(viaThree.id) === 'THIRD', viaThree ? via.get(viaThree.id) : 'not received');
  const logB = (await api('GET', `/sms/log?task=${encodeURIComponent(tb.key)}`, admin)).body?.data?.[0];
  ck('the SMS log names gateway 3', logB?.gateway === g3.id && logB?.gatewayName === 'Fabrikam spare phone', JSON.stringify(logB).slice(0, 200));
  const xlsx = await fetch(`${BASE}/sms/log/export.xlsx?task=${encodeURIComponent(tb.key)}`, { headers: { authorization: `Bearer ${admin}` } });
  ck('the Excel export downloads (200)', xlsx.status === 200);

  downs.add('THIRD');
  await checkNow(admin);
  const bells3 = (await api('GET', '/notifications?limit=20', admin)).body?.data ?? [];
  ck('all offline: one bell “All SMS phones are offline”', bells3.some((n) => n.type === 'SMS_PHONE' && n.title === 'All SMS phones are offline'), JSON.stringify(bells3.slice(0, 3)).slice(0, 240));
  downs.clear();
  await checkNow(admin);
  const bells4 = (await api('GET', '/notifications?limit=20', admin)).body?.data ?? [];
  ck('and “back online” when they answer again', bells4.some((n) => n.type === 'SMS_PHONE' && /back online/.test(n.title)), JSON.stringify(bells4.slice(0, 3)).slice(0, 240));
  ck('the Default can’t be deleted', (await api('DELETE', `/sms/gateways/${def.id}`, admin)).status >= 400);
  for (const t of [ta, tb]) if (done) await api('PATCH', `/tasks/${t.id}/move`, admin, { columnId: done.id });
  const del2 = await api('DELETE', `/sms/gateways/${g2.id}`, admin);
  const del3 = await api('DELETE', `/sms/gateways/${g3.id}`, admin);
  ck('the added gateways are deleted', del2.status === 200 && del3.status === 200 && del3.body.data.length === 1, JSON.stringify(del3.body).slice(0, 160));

  // Tidy up: SMS off, omar's number cleared.
  await api('PUT', '/sms/config/enabled', admin, { enabled: false });
  await api('PUT', `/sms/users/${omar.id}`, admin, { smsPhone: null, smsUrgent: false });
  fake.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  fake.close();
  process.exit(1);
});
