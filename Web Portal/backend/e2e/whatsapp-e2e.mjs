/**
 * WhatsApp notifications (15 Dec 2026) end to end, with a FAKE Meta WhatsApp Cloud API and a FAKE Android SMS Gateway —
 * never Meta itself, never a real message. Runs against a LIVE server + database (seeded: admin@mico360.test and omar,
 * password Password1!) started with WHATSAPP_GRAPH_URL pointing at the fake:
 *   WHATSAPP_GRAPH_URL=http://127.0.0.1:4593/v21.0 (server)
 *   E2E_BASE=http://localhost:4862/api/v1 EMAIL_OUTBOX_DIR=<server outbox> node e2e/whatsapp-e2e.mjs
 * FAKE_META_PORT (default 4593) and FAKE_SMS_PORT (default 4594). Steps: SMS set up → System Settings → WhatsApp (token
 * never answered back, switch-on only after a test to the admin's own number) → omar chooses WhatsApp → a Super Urgent
 * task reaches the fake Meta as the template with its two parameters → signed delivery report → Delivered → WhatsApp
 * refuses (not on WhatsApp) → the SMS fallback → "both" → a failure reported later by the webhook → fallback again →
 * the status chip (Last error / Working) → usage → the sign-in code choice. Tidies up at the end. Exit 0 = all passed.
 * 16 Dec 2026 (the page made easy to set up): Check connection (the fake Meta answers the phone number's name and
 * quality and the templates with their approval; a wrong token in plain words), the last test kept (also a failed one),
 * recent messages (masked, no text) with each template's last send, and usage for the last 30 days with SMS fallbacks.
 */
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.E2E_BASE ?? 'http://localhost:4862/api/v1';
const META_PORT = Number(process.env.FAKE_META_PORT ?? 4593);
const SMS_PORT = Number(process.env.FAKE_SMS_PORT ?? 4594);
const OUTBOX = process.env.EMAIL_OUTBOX_DIR ?? '';
const TOKEN = 'EAAGe2eFAKEtokenNotARealOne0123456789';
const APP_SECRET = 'e2eappsecret0123';
const PHONE_ID = '1098765432';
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
const readBody = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });

// ── Fake Meta: POST /v21.0/{phone-number-id}/messages (Bearer TOKEN) ──
const metaGot = [];
/** Check connection's reads (never a message). */
const metaReads = [];
/** The next answers (an error code), else success. */
const metaNext = [];
let metaSeq = 0;
/** Meta's message ids differ from run to run (the outbox keeps the old ones: a re-run on the same database). */
const RUN = Date.now().toString(36);
const meta = createServer(async (req, res) => {
  const body = await readBody(req);
  const send = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: { code: 190, message: 'Invalid OAuth access token.' } });
  // Check connection (16 Dec 2026): the phone number and the business account's templates.
  if (req.method === 'GET' && req.url === `/v21.0/${PHONE_ID}?fields=display_phone_number,verified_name,quality_rating`) {
    metaReads.push(req.url);
    return send(200, { id: PHONE_ID, display_phone_number: '+968 9000 0009', verified_name: 'Contoso Projects', quality_rating: 'GREEN' });
  }
  if (req.method === 'GET' && req.url === '/v21.0/2098765432/message_templates?fields=name,language,status,category&limit=200') {
    metaReads.push(req.url);
    return send(200, { data: [{ name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY' }, { name: 'mico360_super_urgent', language: 'en', status: 'APPROVED', category: 'UTILITY' }, { name: 'mico360_meeting_soon', language: 'en', status: 'PENDING', category: 'UTILITY' }] });
  }
  if (req.method !== 'POST' || req.url !== `/v21.0/${PHONE_ID}/messages`) return send(404, { error: { code: 100, message: 'Unknown path' } });
  const m = JSON.parse(body);
  metaGot.push(m);
  const code = metaNext.shift();
  if (code) return send(400, { error: { code, message: `fake error ${code}` } });
  send(200, { messaging_product: 'whatsapp', contacts: [{ input: m.to, wa_id: m.to }], messages: [{ id: `wamid.E2E${RUN}_${++metaSeq}` }] });
});

// ── Fake SMS gateway (only what the sweep uses) ──
const smsGot = [];
const sms = createServer(async (req, res) => {
  const body = await readBody(req);
  const send = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (req.headers.authorization !== `Basic ${Buffer.from('GATE:PASS').toString('base64')}`) return send(401, { message: 'Unauthorized' });
  const path = (req.url ?? '').replace(/^\/3rdparty\/v1/, '');
  if (req.method === 'GET' && path === '/devices') return send(200, [{ id: 'p', name: 'GATE', lastSeen: new Date().toISOString() }]);
  if (req.method === 'POST' && path === '/messages') {
    const m = JSON.parse(body);
    smsGot.push(m);
    return send(202, { id: m.id, state: 'Pending', recipients: [] });
  }
  if (req.method === 'GET' && /^\/messages\//.test(path)) return send(200, { state: 'Processed', recipients: [] });
  if (path === '/webhooks') return send(200, []);
  send(404, {});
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
  return { status: r.status, body: json, text };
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
async function waitFor(test, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await test();
    if (v) return v;
    await sleep(1000);
  }
  return null;
}
const signed = (body) => ({ 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}` });
const report = (id, status, errors) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '2098765432', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', statuses: [{ id, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '96890000002', ...(errors ? { errors } : {}) }] } }] }] });

async function main() {
  await new Promise((r) => meta.listen(META_PORT, '127.0.0.1', r));
  await new Promise((r) => sms.listen(SMS_PORT, '127.0.0.1', r));
  const admin = await login('admin@mico360.test');
  ck('admin signs in', Boolean(admin));
  const omarTok = await login('omar');
  ck('omar signs in', Boolean(omarTok));
  const omar = (await api('GET', '/users', admin)).body.data.find((u) => u.username === 'omar');

  console.log('\nSMS set up (for the fallback)');
  await api('PUT', '/sms/config', admin, { serverUrl: `http://127.0.0.1:${SMS_PORT}/3rdparty/v1`, username: 'GATE', password: 'OLD-PASS' });
  await api('PUT', '/sms/config', admin, { serverUrl: `http://127.0.0.1:${SMS_PORT}/3rdparty/v1`, username: 'GATE', password: 'PASS' });
  ck('the admin saves their own number', (await api('PUT', '/sms/me', admin, { smsPhone: '9000 0001', dial: '968', smsUrgent: false })).status === 200);
  ck('a test SMS goes', (await api('POST', '/sms/config/test', admin, { phone: '9000 0001', dial: '968' })).body?.data?.ok === true);
  ck('SMS switched on', (await api('PUT', '/sms/config/enabled', admin, { enabled: true })).body?.data?.enabled === true);

  console.log('\nSystem Settings → WhatsApp');
  ck('an employee can’t open it (403)', (await api('GET', '/whatsapp/config', omarTok)).status === 403);
  const empty = await api('GET', '/whatsapp/config', admin);
  ck('starts Not set up', empty.body?.data?.status === 'NOT_SET_UP' || empty.body?.data?.status === 'OFF', JSON.stringify(empty.body).slice(0, 160));
  const meOff = await api('GET', '/sms/me', omarTok);
  ck('while WhatsApp is off people aren’t offered it', meOff.body?.data?.whatsappAvailable === false);
  await api('PUT', '/whatsapp/config', admin, { phoneNumberId: PHONE_ID, businessAccountId: '2098765432', token: 'EAAGanOLDtokenThatIsLongEnough000', appSecret: null });
  const badCheck = await api('POST', '/whatsapp/config/check', admin, {});
  ck('Check connection with a wrong token: Meta’s refusal in plain words', badCheck.status === 200 && badCheck.body?.data?.check?.ok === false && /access token/.test(badCheck.body.data.check.reason ?? ''), JSON.stringify(badCheck.body).slice(0, 200));
  ck('… and the page keeps it', (await api('GET', '/whatsapp/config', admin)).body?.data?.check?.ok === false);
  const saved = await api('PUT', '/whatsapp/config', admin, { phoneNumberId: PHONE_ID, businessAccountId: '2098765432', token: TOKEN, appSecret: APP_SECRET });
  ck('details saved; the token and app secret never come back', saved.status === 200 && !saved.text.includes(TOKEN) && !saved.text.includes(APP_SECRET) && saved.body.data.tokenSaved && saved.body.data.appSecretSaved, saved.text.slice(0, 200));
  ck('the verify token and webhook address are shown', /^[\w-]{20,}$/.test(saved.body.data.verifyToken ?? '') && /\/api\/v1\/whatsapp\/webhook$/.test(saved.body.data.webhookUrl));
  ck('a new token forgets the old check', saved.body.data.check === null);
  ck('an employee can’t check the connection (403)', (await api('POST', '/whatsapp/config/check', omarTok, {})).status === 403);
  const sentBefore = metaGot.length;
  const check = await api('POST', '/whatsapp/config/check', admin, {});
  const c = check.body?.data?.check;
  ck('Check connection: the business name, number and quality from Meta', c?.ok === true && c.verifiedName === 'Contoso Projects' && c.displayPhoneNumber === '+968 9000 0009' && c.qualityRating === 'GREEN', JSON.stringify(check.body).slice(0, 300));
  ck('… with the templates and their approval', c?.templates?.length === 3 && c.templates.find((t) => t.name === 'mico360_meeting_soon')?.status === 'PENDING');
  ck('… the token never in the answer, nothing sent to anyone', !check.text.includes(TOKEN) && metaGot.length === sentBefore && metaReads.length === 2);
  ck('… kept on the page', check.body?.data?.view?.check?.verifiedName === 'Contoso Projects');
  ck('switching on before a test is refused (409)', (await api('PUT', '/whatsapp/config/enabled', admin, { enabled: true })).status === 409);
  const test = await api('POST', '/whatsapp/config/test', admin, {});
  ck('the test goes to the admin’s own number (masked)', test.body?.data?.ok === true && test.body.data.to === '+968 ••••0001', JSON.stringify(test.body).slice(0, 200));
  const t0 = metaGot.at(-1);
  ck('Meta got hello_world to 96890000001 (no +)', t0?.to === '96890000001' && t0.template?.name === 'hello_world' && t0.template.language.code === 'en_US', JSON.stringify(t0));
  const on = await api('PUT', '/whatsapp/config/enabled', admin, { enabled: true });
  ck('switched on: Working', on.body?.data?.enabled === true && on.body.data.status === 'WORKING', JSON.stringify(on.body).slice(0, 200));
  const challenge = await fetch(`${BASE}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(saved.body.data.verifyToken)}&hub.challenge=1158201444`);
  ck('Meta’s subscribe check gets its challenge back', challenge.status === 200 && (await challenge.text()) === '1158201444');
  ck('a wrong verify token is refused (403)', (await fetch(`${BASE}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status === 403);

  console.log('\nomar chooses WhatsApp');
  const me = await api('GET', '/sms/me', omarTok);
  ck('now offered', me.body?.data?.whatsappAvailable === true && me.body.data.urgentChannel === 'SMS', JSON.stringify(me.body).slice(0, 200));
  const chose = await api('PUT', '/sms/me', omarTok, { smsPhone: '9000 0002', dial: '968', smsUrgent: true, urgentChannel: 'WHATSAPP', whatsappFallback: true });
  ck('saved: WhatsApp, SMS if it fails', chose.body?.data?.urgentChannel === 'WHATSAPP' && chose.body.data.whatsappFallback === true);

  const projects = (await api('GET', '/projects', admin)).body.data;
  const project = projects[0];
  await api('POST', `/projects/${project.id}/members`, admin, { userIds: [omar.id] });
  const columns = (await api('GET', `/projects/${project.id}/columns`, admin)).body.data.sort((a, b) => a.position - b.position);
  const todo = columns.find((c) => c.category === 'TODO') ?? columns[0];
  const done = columns.find((c) => c.category === 'DONE');
  const due = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const made = [];
  const superUrgent = async (title) => {
    const r = await api('POST', '/tasks', admin, { title, projectId: project.id, columnId: todo.id, priority: 'SUPER_URGENT', dueDate: due, assigneeIds: [omar.id] });
    if (r.body?.data) made.push(r.body.data);
    return r.body?.data;
  };
  const logOf = async (task) => (await api('GET', `/sms/log?task=${encodeURIComponent(task.key)}`, admin)).body?.data ?? [];
  const metaFor = (task) => metaGot.find((m) => m.to === '96890000002' && JSON.stringify(m).includes(`/tasks/${task.id}`));
  const smsFor = (task) => smsGot.find((m) => m.phoneNumbers?.[0] === '+96890000002' && m.textMessage?.text?.includes(task.key));

  console.log('\nA Super Urgent task by WhatsApp');
  const t1 = await superUrgent('WhatsApp e2e pump check');
  const m1 = await waitFor(() => metaFor(t1));
  ck('Meta gets the Super Urgent template for omar', m1?.template?.name === 'mico360_super_urgent' && m1.template.language.code === 'en', JSON.stringify(m1));
  const params = m1?.template?.components?.[0]?.parameters?.map((p) => p.text) ?? [];
  ck('{{1}} is the alert, {{2}} the link', params.length === 2 && params[0].startsWith(`SUPER URGENT: #${t1.key}`) && params[1].endsWith(`/tasks/${t1.id}`), JSON.stringify(params));
  await sleep(3000);
  ck('no SMS for it (WhatsApp only)', !smsFor(t1));
  const row1 = (await logOf(t1))[0];
  ck('the log: channel WhatsApp, Sent, the number masked', row1?.channel === 'WHATSAPP' && row1.status === 'SENT' && row1.phone === '+968 ••••0002', JSON.stringify(row1));
  const wamid1 = `wamid.E2E${RUN}_${metaSeq}`;
  const delivered = report(wamid1, 'delivered');
  ck('an unsigned report is refused (401)', (await fetch(`${BASE}/whatsapp/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: delivered })).status === 401);
  ck('a signed report is taken (200)', (await fetch(`${BASE}/whatsapp/webhook`, { method: 'POST', headers: signed(delivered), body: delivered })).status === 200);
  ck('the log says Delivered', (await logOf(t1))[0]?.status === 'DELIVERED');
  const waLog = await api('GET', '/sms/log?channel=WHATSAPP', admin);
  ck('the log filters by channel', waLog.body?.data?.length > 0 && waLog.body.data.every((r) => r.channel === 'WHATSAPP'));

  console.log('\nWhatsApp refuses → SMS instead');
  metaNext.push(131026);
  const t2 = await superUrgent('WhatsApp e2e not on WhatsApp');
  const s2 = await waitFor(() => smsFor(t2));
  ck('the SMS fallback reaches omar', Boolean(s2) && Boolean(metaFor(t2)));
  const log2 = await logOf(t2);
  const wa2 = log2.find((r) => r.channel === 'WHATSAPP');
  ck('the WhatsApp row is Failed with the reason; the SMS row Sent', wa2?.status === 'FAILED' && /sent by SMS instead/.test(wa2.reason ?? '') && log2.some((r) => r.channel === 'SMS' && r.status === 'SENT'), JSON.stringify(log2).slice(0, 300));

  console.log('\nBoth');
  await api('PUT', '/sms/me', omarTok, { smsPhone: '+96890000002', smsUrgent: true, urgentChannel: 'BOTH' });
  const t3 = await superUrgent('WhatsApp e2e both');
  ck('WhatsApp and SMS both arrive', Boolean(await waitFor(() => metaFor(t3) && smsFor(t3))));

  console.log('\nA failure Meta reports later');
  await api('PUT', '/sms/me', omarTok, { smsPhone: '+96890000002', smsUrgent: true, urgentChannel: 'WHATSAPP', whatsappFallback: true });
  const t4 = await superUrgent('WhatsApp e2e late failure');
  ck('sent by WhatsApp first', Boolean(await waitFor(() => metaFor(t4))));
  const failed = report(`wamid.E2E${RUN}_${metaSeq}`, 'failed', [{ code: 131026, title: 'Message undeliverable' }]);
  await fetch(`${BASE}/whatsapp/webhook`, { method: 'POST', headers: signed(failed), body: failed });
  await fetch(`${BASE}/whatsapp/webhook`, { method: 'POST', headers: signed(failed), body: failed });
  ck('then the SMS fallback (once)', Boolean(await waitFor(() => smsFor(t4), 15_000)) && smsGot.filter((m) => m.textMessage?.text?.includes(t4.key)).length === 1);

  console.log('\nStatus, usage, sign-in code');
  metaNext.push(190);
  const badTest = await api('POST', '/whatsapp/config/test', admin, {});
  ck('a refused token: the test says so in plain words', badTest.body?.data?.ok === false && /access token/.test(badTest.body.data.message ?? ''), JSON.stringify(badTest.body).slice(0, 200));
  const afterBad = (await api('GET', '/whatsapp/config', admin)).body?.data;
  ck('the failed test is kept for the page (lastTest), still allowed on (an earlier test passed)', afterBad?.lastTest?.ok === false && /access token/.test(afterBad.lastTest.reason ?? '') && afterBad.tested === true, JSON.stringify(afterBad?.lastTest));
  ck('the chip: Last error', (await api('GET', '/whatsapp/config', admin)).body?.data?.status === 'ERROR');
  await sleep(1100);
  await api('POST', '/whatsapp/config/test', admin, {});
  ck('a good message: Working again', (await api('GET', '/whatsapp/config', admin)).body?.data?.status === 'WORKING');
  const usage = await api('GET', '/whatsapp/usage', admin);
  ck('usage counts WhatsApp messages', usage.body?.data?.today?.accepted >= 5 && usage.body.data.today.failed >= 2, JSON.stringify(usage.body));
  const l30 = usage.body?.data?.last30Days;
  ck('usage: the last 30 days with failures and SMS fallbacks', l30?.accepted >= 5 && l30.failed >= 2 && l30.fallback >= 2, JSON.stringify(l30));
  const recent = await api('GET', '/whatsapp/recent', admin);
  const msgs = recent.body?.data?.messages ?? [];
  ck('recent: the last WhatsApp messages, newest first, numbers masked, no text', msgs.length >= 5 && msgs.length <= 10 && msgs.every((m) => /••••/.test(m.phone)) && !recent.text.includes('96890000002') && !recent.text.includes('pump check'), recent.text.slice(0, 300));
  ck('… with the person’s name', msgs.some((m) => m.userId === omar.id && typeof m.userName === 'string' && m.userName.length > 0));
  const lastSend = recent.body?.data?.templates ?? {};
  ck('each template’s last send: Super Urgent failed (went by SMS), the test went, Meeting never', lastSend.superUrgent?.ok === false && /sent by SMS instead/.test(lastSend.superUrgent.reason ?? '') && lastSend.test?.ok === true && lastSend.meeting === null, JSON.stringify(lastSend));
  ck('an employee can’t read recent messages (403)', (await api('GET', '/whatsapp/recent', omarTok)).status === 403);
  const view = (await api('GET', '/whatsapp/config', admin)).body.data;
  const tpl = await api('PUT', '/whatsapp/templates', admin, { ...view.templates, signIn: { name: 'mico360_sign_in_code', language: 'en' } });
  ck('the sign-in template is saved', tpl.body?.data?.templates?.signIn?.name === 'mico360_sign_in_code');
  const twoStep = await api('GET', '/auth/two-step', admin);
  ck('Settings → Security offers WhatsApp for the code', twoStep.body?.data?.codeBy?.whatsappShown === true, JSON.stringify(twoStep.body?.data?.codeBy));

  // Tidy up.
  for (const t of made) if (done) await api('PATCH', `/tasks/${t.id}/move`, admin, { columnId: done.id });
  await api('PUT', '/whatsapp/templates', admin, { ...view.templates, signIn: { name: '', language: 'en' } });
  await api('PUT', '/whatsapp/config/enabled', admin, { enabled: false });
  await api('PUT', '/sms/config/enabled', admin, { enabled: false });
  await api('PUT', '/sms/me', omarTok, { smsPhone: null, smsUrgent: false, urgentChannel: 'SMS', whatsappFallback: true });
  meta.close();
  sms.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  meta.close();
  sms.close();
  process.exit(1);
});
