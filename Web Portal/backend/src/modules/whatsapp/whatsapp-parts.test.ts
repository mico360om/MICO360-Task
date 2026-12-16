import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSecretBox } from '../settings/secret-box';
import { createWhatsAppClient, WA_WORDS } from './whatsapp-client';
import { createWhatsAppConfig, WA_CONFIG_WORDS } from './whatsapp-config';
import { alertParams, cleanParam, DEFAULT_WA_TEMPLATES, waKindOf } from './whatsapp-text';
import { statusEvents, subscribeChallenge, verifyMetaSignature } from './whatsapp-webhook';

const TOKEN = 'EAAGtestTOKENabcdefghijklmnop1234567890';

function memoryKv() {
  let v: unknown = null;
  return { read: async () => v, write: async (x: unknown) => void (v = JSON.parse(JSON.stringify(x))), erase: async () => void (v = null), peek: () => v };
}
const box = () => createSecretBox([{ material: 'test-secret-material', info: 'wa-test' }]);

describe('WhatsApp text', () => {
  it('maps every alert kind to its template kind', () => {
    expect(['ASSIGNED', 'BECAME', 'BEFORE', 'OVERDUE'].map((k) => waKindOf(k as never))).toEqual(['superUrgent', 'superUrgent', 'superUrgent', 'superUrgent']);
    expect(waKindOf('MEETING')).toBe('meeting');
    expect(waKindOf('SIGNIN')).toBe('signIn');
    expect(waKindOf('RULE')).toBe('rule');
    expect(waKindOf('TEST')).toBeNull();
  });

  it('splits an SMS text into {{1}} the words and {{2}} the link', () => {
    expect(alertParams('MICO360 SUPER URGENT: #PMP-482 Pump check - due 15 Dec. https://task.example.com/tasks/t1', 'https://task.example.com')).toEqual([
      'SUPER URGENT: #PMP-482 Pump check - due 15 Dec.',
      'https://task.example.com/tasks/t1',
    ]);
    expect(alertParams('MICO360 alert: Last night’s backup failed. https://x.test/admin', 'https://x.test')).toEqual(['Last night’s backup failed.', 'https://x.test/admin']);
    expect(alertParams('MICO360: no link here', 'https://x.test')).toEqual(['no link here', 'https://x.test']);
  });

  it('cleans parameters Meta would refuse (new lines, tabs, long spaces)', () => {
    expect(cleanParam('a\nb\t\tc     d')).toBe('a b c d');
    expect(cleanParam('   ')).toBe('-');
  });
});

describe('WhatsApp client (Meta Cloud API)', () => {
  const fake = (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    return { calls, client: createWhatsAppClient({ graphUrl: 'http://meta.test/v21.0/', fetchFn }) };
  };

  it('sends a template message: the number without +, the token only in the header', async () => {
    const f = fake(200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.ABC' }] });
    const r = await f.client.sendTemplate({ phoneNumberId: '1234567', token: TOKEN }, { to: '+96891234567', name: 'mico360_super_urgent', language: 'en', body: ['one', 'two'] });
    expect(r).toEqual({ ok: true, id: 'wamid.ABC' });
    expect(f.calls[0]!.url).toBe('http://meta.test/v21.0/1234567/messages');
    expect((f.calls[0]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    const sent = JSON.parse(String(f.calls[0]!.init.body));
    expect(sent).toMatchObject({ messaging_product: 'whatsapp', to: '96891234567', type: 'template', template: { name: 'mico360_super_urgent', language: { code: 'en' } } });
    expect(sent.template.components).toEqual([{ type: 'body', parameters: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }] }]);
    expect(String(f.calls[0]!.init.body)).not.toContain(TOKEN);
  });

  it('the sign-in code also goes in the Copy code button', async () => {
    const f = fake(200, { messages: [{ id: 'wamid.X' }] });
    await f.client.sendTemplate({ phoneNumberId: '1234567', token: TOKEN }, { to: '+96891234567', name: 'auth', language: 'en', body: ['123456'], codeButton: '123456' });
    const sent = JSON.parse(String(f.calls[0]!.init.body));
    expect(sent.template.components[1]).toEqual({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '123456' }] });
  });

  it('says what went wrong in plain words; a number not on WhatsApp is the person’s problem, not the set-up’s', async () => {
    const cred = { phoneNumberId: '1234567', token: TOKEN };
    const msg = { to: '+96891234567', name: 'mico360_meeting_soon', language: 'en', body: [] };
    expect(await fake(401, { error: { code: 190, message: 'expired' } }).client.sendTemplate(cred, msg)).toEqual({ ok: false, reason: WA_WORDS.token, recipient: false, code: 190 });
    expect(await fake(400, { error: { code: 131026, message: 'undeliverable' } }).client.sendTemplate(cred, msg)).toMatchObject({ ok: false, reason: WA_WORDS.notOnWhatsApp, recipient: true });
    expect(await fake(404, { error: { code: 132001, message: 'no template' } }).client.sendTemplate(cred, msg)).toMatchObject({ reason: WA_WORDS.template('mico360_meeting_soon', 'en'), recipient: false });
    const down = createWhatsAppClient({ fetchFn: (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch });
    expect(await down.sendTemplate(cred, msg)).toMatchObject({ ok: false, reason: WA_WORDS.noAnswer });
    // A number in Meta's words is masked.
    expect(await fake(400, { error: { code: 9999, message: 'bad number +96891234567' } }).client.sendTemplate(cred, msg)).toMatchObject({ reason: 'WhatsApp refused it: bad number ••••' });
  });
});

describe('WhatsApp webhook', () => {
  it('checks X-Hub-Signature-256 with the app secret', () => {
    const body = '{"entry":[]}';
    const sig = `sha256=${createHmac('sha256', 'appsecret123').update(body).digest('hex')}`;
    expect(verifyMetaSignature('appsecret123', body, sig)).toBe('ok');
    expect(verifyMetaSignature('appsecret123', `${body} `, sig)).toBe('bad');
    expect(verifyMetaSignature('other', body, sig)).toBe('bad');
    expect(verifyMetaSignature('appsecret123', body, undefined)).toBe('missing');
  });

  it('answers Meta’s subscribe check only with the right verify token', () => {
    expect(subscribeChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '42' }, 'vt')).toBe('42');
    expect(subscribeChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'no', 'hub.challenge': '42' }, 'vt')).toBeNull();
    expect(subscribeChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '42' }, null)).toBeNull();
  });

  it('reads the status updates and ignores the rest', () => {
    const body = {
      entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'delivered' }, { id: 'wamid.2', status: 'failed', errors: [{ code: 131026, title: 'Undeliverable' }] }, { id: 'wamid.3', status: 'weird' }], messages: [{ id: 'in' }] } }] }],
    };
    expect(statusEvents(body)).toEqual([
      { id: 'wamid.1', status: 'delivered', errorCode: null, error: null },
      { id: 'wamid.2', status: 'failed', errorCode: 131026, error: 'Undeliverable' },
    ]);
    expect(statusEvents('nonsense')).toEqual([]);
  });
});

describe('WhatsApp settings', () => {
  const make = () => {
    let at = new Date('2026-12-15T08:00:00Z');
    const kv = memoryKv();
    const cfg = createWhatsAppConfig({ kv, box: box(), webhookUrl: 'https://api.example.com/api/v1/whatsapp/webhook', now: () => at });
    return { kv, cfg, tick: (ms: number) => (at = new Date(at.getTime() + ms)) };
  };
  const details = { phoneNumberId: '1098765432', businessAccountId: '2098765432', token: TOKEN, appSecret: 'abcdef123456' };

  it('starts Not set up; saving keeps the token sealed and never shows it back', async () => {
    const { kv, cfg } = make();
    expect((await cfg.view()).status).toBe('NOT_SET_UP');
    const r = await cfg.save(details, 'admin');
    expect(r.view).toMatchObject({ configured: true, tokenSaved: true, appSecretSaved: true, enabled: false, status: 'OFF', templates: DEFAULT_WA_TEMPLATES });
    expect(JSON.stringify(r.view)).not.toContain(TOKEN);
    expect(JSON.stringify(kv.peek())).not.toContain(TOKEN);
    expect(JSON.stringify(kv.peek())).not.toContain('abcdef123456');
    expect(r.view.verifyToken).toMatch(/^[\w-]{20,}$/);
    expect(await cfg.credentials()).toEqual({ phoneNumberId: '1098765432', token: TOKEN });
  });

  it('switches on only after a test with the current details; a changed detail switches it off', async () => {
    const { cfg } = make();
    await cfg.save(details, 'admin');
    await expect(cfg.setEnabled(true)).rejects.toThrow(WA_CONFIG_WORDS.notTested);
    await cfg.recordTest(true, '+968 ••••4567', await cfg.detailsId());
    expect((await cfg.setEnabled(true)).status).toBe('WORKING');
    // The app secret only checks reports: no new test.
    expect((await cfg.save({ ...details, token: undefined, appSecret: null }, 'admin')).view.enabled).toBe(true);
    const changed = await cfg.save({ ...details, token: undefined, appSecret: undefined, phoneNumberId: '1098765433' }, 'admin');
    expect(changed).toMatchObject({ turnedOff: true, changed: ['phoneNumberId'] });
    expect(changed.view.enabled).toBe(false);
  });

  it('refuses odd details and templates', async () => {
    const { cfg } = make();
    await expect(cfg.save({ ...details, phoneNumberId: 'abc' }, null)).rejects.toThrow(WA_CONFIG_WORDS.phoneNumberId);
    await expect(cfg.save({ ...details, token: 'short' }, null)).rejects.toThrow(WA_CONFIG_WORDS.token);
    await cfg.save(details, null);
    await expect(cfg.saveTemplates({ ...DEFAULT_WA_TEMPLATES, meeting: { name: 'Bad Name', language: 'en' } })).rejects.toThrow(WA_CONFIG_WORDS.templates);
    await expect(cfg.saveTemplates({ ...DEFAULT_WA_TEMPLATES, meeting: { name: '', language: 'en' } })).rejects.toThrow(WA_CONFIG_WORDS.templates);
    expect((await cfg.saveTemplates({ ...DEFAULT_WA_TEMPLATES, signIn: { name: 'mico360_sign_in_code', language: 'en' } })).templates.signIn.name).toBe('mico360_sign_in_code');
  });

  it('a kind is usable while on, switched on and its template is named', async () => {
    const { cfg } = make();
    await cfg.save(details, null);
    await cfg.recordTest(true, 'x', await cfg.detailsId());
    expect(await cfg.templateFor('superUrgent')).toBeNull(); // off
    await cfg.setEnabled(true);
    expect(await cfg.templateFor('superUrgent')).toEqual(DEFAULT_WA_TEMPLATES.superUrgent);
    expect(await cfg.templateFor('meeting')).toBeNull(); // kind off by default
    expect(await cfg.templateFor('signIn')).toBeNull(); // no sign-in template
    await cfg.saveKinds({ superUrgent: true, meeting: true, approval: false, urgentOverdue: false, system: false, signIn: true });
    expect(await cfg.kindOn('meeting')).toBe(true);
    // Automatic rules' texts (16 Dec 2026): off by default; a page from before them leaves the switch as it was.
    expect(await cfg.kindOn('rule')).toBe(false);
    await cfg.saveKinds({ superUrgent: true, meeting: true, approval: false, urgentOverdue: false, system: false, signIn: true, rule: true });
    expect(await cfg.templateFor('rule')).toEqual(DEFAULT_WA_TEMPLATES.rule);
    await cfg.saveKinds({ superUrgent: true, meeting: false, approval: false, urgentOverdue: false, system: false, signIn: true });
    expect(await cfg.kindOn('rule')).toBe(true);
    await cfg.saveTemplates({ ...DEFAULT_WA_TEMPLATES, rule: undefined });
    expect(await cfg.templateFor('rule')).toEqual(DEFAULT_WA_TEMPLATES.rule);
  });

  it('the chip shows Last error after a system error, Working again after a success', async () => {
    const { cfg, tick } = make();
    await cfg.save(details, null);
    await cfg.recordTest(true, 'x', await cfg.detailsId());
    await cfg.setEnabled(true);
    await cfg.recordResult({ ok: false, reason: WA_WORDS.token });
    expect(await cfg.view()).toMatchObject({ status: 'ERROR', lastError: WA_WORDS.token });
    tick(60_000);
    await cfg.recordResult({ ok: true });
    expect((await cfg.view()).status).toBe('WORKING');
  });

  it('a token sealed with another key is unreadable: it asks for it again', async () => {
    const { kv, cfg } = make();
    await cfg.save(details, null);
    const other = createWhatsAppConfig({ kv, box: createSecretBox([{ material: 'another-key', info: 'wa-test' }]), webhookUrl: 'x' });
    expect(await other.view()).toMatchObject({ configured: false, problem: WA_CONFIG_WORDS.unreadable });
    expect(await other.credentials()).toBeNull();
  });
});
