import { describe, it, expect } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DOWN_ALERT_EVERY_MS,
  EMPTY_STATE,
  MAX_DOWN_ALERTS,
  SMS_DIALS,
  checkHealth,
  countryOf,
  decide,
  loadSettings,
  messages,
  openSecret,
  parseEnvFile,
  readState,
  recipientsFrom,
  runOnce,
  sendSms,
  smsSetupFrom,
  type WatchState,
} from '../../scripts/site-watchdog.mjs';
import { createSecretBox, secretBoxFromEnv } from '../../src/modules/settings/secret-box';
import { SMS_COUNTRIES } from '../../src/modules/sms/phone';

// Site-down alert (Dec 2026): the standalone site check (scripts/site-watchdog.mjs) — plain Node, no app code — keeps
// copies of a few app rules; these tests keep them the same as the app's and walk it through outages.

const ENV = { JWT_ACCESS_SECRET: 'watchdog-test-jwt-secret-0123456789', APP_URL: 'https://tasks.contoso.example' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const NOW = new Date('2026-12-15T10:00:00Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

function gatewayDetails(password: string, over: Record<string, unknown> = {}) {
  return { serverUrl: 'https://sms.fabrikam.example/3rdparty/v1', username: 'gw-user', password: secretBoxFromEnv({ JWT_ACCESS_SECRET: ENV.JWT_ACCESS_SECRET }).encrypt(password), signingKey: null, enabled: true, detailsId: 'd1', testedDetailsId: 'd1', ...over };
}

describe('copies of the app’s rules stay the same', () => {
  it('opens what the app sealed, with SECRETS_ENCRYPTION_KEY or the key made from JWT_ACCESS_SECRET', () => {
    const jwtOnly = secretBoxFromEnv({ JWT_ACCESS_SECRET: ENV.JWT_ACCESS_SECRET });
    expect(openSecret(jwtOnly.encrypt('pa55'), ENV)).toBe('pa55');
    const both = secretBoxFromEnv({ JWT_ACCESS_SECRET: ENV.JWT_ACCESS_SECRET, SECRETS_ENCRYPTION_KEY: 'explicit-key-explicit-key-explicit-key' });
    expect(openSecret(both.encrypt('pa55'), { ...ENV, SECRETS_ENCRYPTION_KEY: 'explicit-key-explicit-key-explicit-key' })).toBe('pa55');
    expect(openSecret('plain', ENV)).toBe('plain');
    const other = createSecretBox([{ material: 'another-secret', info: 'mico360/secrets/v1/jwt-derived' }]);
    expect(() => openSecret(other.encrypt('x'), ENV)).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('knows the same SMS countries and calling codes', () => {
    expect(SMS_DIALS).toEqual(Object.fromEntries(SMS_COUNTRIES.map((c) => [c.code, c.dial])));
    expect(countryOf('+96891234567')).toBe('OM');
    expect(countryOf('+919812345678')).toBe('IN');
    expect(countryOf('+15551234567')).toBe('US');
    expect(countryOf('12')).toBeNull();
  });
});

describe('settings', () => {
  it('reads KEY=VALUE files (quotes, comments, export)', () => {
    expect(parseEnvFile('# x\nA=1\nexport B="two words"\nC=\'3\'\nD=four # note\n\nbad line')).toEqual({ A: '1', B: 'two words', C: '3', D: 'four' });
  });

  it('the environment wins over the file; a missing --env-file is an error', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wd-env-'));
    const file = path.join(dir, 'w.env');
    writeFileSync(file, 'APP_URL=https://from-file.example\nDATABASE_URL=mysql://a:b@h/d\n');
    const s = loadSettings([`--env-file=${file}`], { APP_URL: 'https://from-env.example', EMPTY: '' }, dir);
    expect(s.APP_URL).toBe('https://from-env.example');
    expect(s.DATABASE_URL).toBe('mysql://a:b@h/d');
    expect(() => loadSettings([`--env-file=${path.join(dir, 'nope.env')}`], {}, dir)).toThrow(/doesn't exist/);
  });
});

describe('the SMS set-up, as the app keeps it', () => {
  it('on only when the Default gateway is tested and switched on AND System alerts are on', () => {
    const base = { 'sms.gateways': { gateways: [{ id: 'g1', name: 'Office phone', order: 0, isDefault: true, active: true, details: gatewayDetails('p1') }] }, 'sms.kinds': { system: true } };
    expect(smsSetupFrom(base).on).toBe(true);
    expect(smsSetupFrom({ ...base, 'sms.kinds': { system: false } }).on).toBe(false);
    expect(smsSetupFrom({ ...base, 'sms.kinds': undefined }).on).toBe(false);
    expect(smsSetupFrom({ ...base, 'sms.gateways': { gateways: [{ ...base['sms.gateways'].gateways[0], details: gatewayDetails('p1', { testedDetailsId: 'old' }) }] } }).on).toBe(false);
    expect(smsSetupFrom({ ...base, 'sms.gateways': { gateways: [{ ...base['sms.gateways'].gateways[0], details: gatewayDetails('p1', { enabled: false }) }] } }).on).toBe(false);
  });

  it('sends through the Default first, then switched-on tested backups in order (MariaDB’s text JSON too)', () => {
    const s = smsSetupFrom({
      'sms.gateways': JSON.stringify({
        gateways: [
          { id: 'b2', name: 'Spare', order: 2, isDefault: false, active: true, details: gatewayDetails('p3') },
          { id: 'off', name: 'Off', order: 1, isDefault: false, active: false, details: gatewayDetails('p2') },
          { id: 'g1', name: 'Office', order: 0, isDefault: true, active: true, details: gatewayDetails('p1') },
          { id: 'untested', name: 'New', order: 3, isDefault: false, active: true, details: gatewayDetails('p4', { testedDetailsId: null }) },
        ],
      }),
      'sms.kinds': JSON.stringify({ system: true }),
      'sms.countries': JSON.stringify({ countries: ['OM', 'IN', 'XX'] }),
    });
    expect(s.gateways.map((g) => g.id)).toEqual(['g1', 'b2']);
    expect(s.countries).toEqual(['OM', 'IN']);
  });

  it('the older single gateway (before the list was made) still works; Oman alone when no countries are saved', () => {
    const s = smsSetupFrom({ 'sms.gateway': gatewayDetails('p1'), 'sms.kinds': { system: true } });
    expect(s.on).toBe(true);
    expect(s.gateways.map((g) => g.id)).toEqual(['main']);
    expect(s.countries).toEqual(['OM']);
  });

  it('SMS to an administrator with a valid number of an allowed country, their SMS and System alerts on; email to all with an address', () => {
    const sms = { on: true, gateways: [], countries: ['OM'] };
    const people = recipientsFrom(
      [
        { id: 'a', email: 'ada@contoso.example', smsPhone: '+96891234567', smsUrgent: 1, smsSystem: 1 },
        { id: 'b', email: 'bo@contoso.example', smsPhone: '+96891234567', smsUrgent: 0, smsSystem: 1 },
        { id: 'c', email: null, smsPhone: '+96891234567', smsUrgent: true, smsSystem: false },
        { id: 'd', email: 'di@contoso.example', smsPhone: '+919812345678', smsUrgent: 1, smsSystem: 1 },
      ],
      sms,
    );
    expect(people).toEqual([
      { id: 'a', email: 'ada@contoso.example', phone: '+96891234567' },
      { id: 'b', email: 'bo@contoso.example', phone: null },
      { id: 'c', email: null, phone: null },
      { id: 'd', email: 'di@contoso.example', phone: null },
    ]);
    expect(recipientsFrom([{ id: 'a', email: 'x@y.z', smsPhone: '+96891234567', smsUrgent: 1, smsSystem: 1 }], { ...sms, on: false })[0]!.phone).toBeNull();
  });
});

describe('the health check', () => {
  it('ok, a busy database ok; database down, an error, no answer, no connection: not ok', async () => {
    expect(await checkHealth('https://x.example/', async (url) => (url === 'https://x.example/api/v1/health' ? json({ data: { status: 'ok', database: 'busy' } }) : json({}, 404)))).toMatchObject({ ok: true });
    expect(await checkHealth('https://x.example', async () => json({ data: { status: 'down', database: 'down' } }, 503))).toMatchObject({ ok: false, short: 'database down' });
    expect(await checkHealth('https://x.example', async () => new Response('Bad gateway', { status: 502 }))).toMatchObject({ ok: false, short: 'error 502', detail: 'The site answered 502.' });
    const slow = await checkHealth('https://x.example', (_u, init) => new Promise((_res, rej) => init!.signal!.addEventListener('abort', () => rej(Object.assign(new Error('t'), { name: 'TimeoutError' })))), 50);
    expect(slow).toMatchObject({ ok: false, short: 'no answer' });
    expect(await checkHealth('https://x.example', async () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })))).toMatchObject({ ok: false, detail: 'Couldn’t connect to the site (ECONNREFUSED).' });
  });
});

describe('an outage, check by check', () => {
  const up = { ok: true };
  const down = { ok: false };

  it('the first failure is quiet; the second tells; then at most every 30 minutes, 4 at most; back once', () => {
    let s: Partial<WatchState> = EMPTY_STATE;
    let d = decide(s, down, minutes(0));
    expect(d.send).toBeNull();
    s = d.state;
    d = decide(s, down, minutes(5));
    expect(d.send).toBe('down');
    expect(d.state.downSince).toBe(minutes(0).toISOString());
    s = d.state;
    for (let m = 10; m < 35; m += 5) {
      d = decide(s, down, minutes(m));
      expect(d.send, `minute ${m}`).toBeNull();
      s = d.state;
    }
    d = decide(s, down, minutes(35));
    expect(d.send).toBe('still');
    s = d.state;
    let sent = 2;
    for (let m = 40; m <= 600; m += 5) {
      d = decide(s, down, minutes(m));
      if (d.send) sent++;
      s = d.state;
    }
    expect(sent).toBe(MAX_DOWN_ALERTS);
    d = decide(s, up, minutes(605));
    expect(d.send).toBe('back');
    expect(d.downSince).toBe(minutes(0).toISOString());
    expect(d.state).toMatchObject({ fails: 0, downSince: null, told: false, downAlerts: 0 });
    expect(decide(d.state, up, minutes(610)).send).toBeNull();
  });

  it('one failure then ok: nobody hears anything', () => {
    const a = decide(EMPTY_STATE, down, minutes(0));
    expect(decide(a.state, up, minutes(5)).send).toBeNull();
  });

  it('flapping (down, up, down again within 30 minutes): no second "down" until 30 minutes after the first', () => {
    let s = decide(decide(EMPTY_STATE, down, minutes(0)).state, down, minutes(5)).state;
    s = decide(s, up, minutes(10)).state;
    s = decide(s, down, minutes(15)).state;
    expect(decide(s, down, minutes(20)).send).toBeNull();
    s = decide(s, down, minutes(20)).state;
    expect(decide(s, down, new Date(minutes(5).getTime() + DOWN_ALERT_EVERY_MS)).send).toBe('down');
  });

  it('every SMS is one plain GSM message', () => {
    for (const kind of ['down', 'still', 'back', 'test'] as const) {
      const m = messages(kind, { siteUrl: 'https://tasks.northwind-traders-company.example', tz: 'Asia/Muscat', now: minutes(65), downSince: minutes(0).toISOString(), short: 'database down', detail: 'x' });
      expect(m.sms.length, kind).toBeLessThanOrEqual(160);
      expect(m.sms, kind).toMatch(/^[\x20-\x7e]+$/);
    }
    expect(messages('down', { siteUrl: 'https://tasks.contoso.example', tz: 'Asia/Muscat', now: minutes(5), downSince: minutes(0).toISOString(), short: 'error 502', detail: null }).sms).toBe(
      'MICO360 alert: tasks.contoso.example is not answering since 14:00 (error 502). You will get a message when it is back.',
    );
    expect(messages('back', { siteUrl: 'https://tasks.contoso.example', now: minutes(65), downSince: minutes(0).toISOString(), short: 'ok', detail: null }).sms).toBe('MICO360: tasks.contoso.example is answering again (it was down 1 hour 5 min).');
  });
});

describe('sending', () => {
  it('an SMS goes through the next gateway when one fails; the password is opened only to send', async () => {
    const calls: { url: string; auth: string; body: unknown }[] = [];
    const fake = async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: String((init!.headers as Record<string, string>).authorization), body: JSON.parse(String(init!.body)) });
      return url.startsWith('https://one.') ? new Response('', { status: 500 }) : json({ id: 'm1', state: 'Pending' }, 202);
    };
    const box = secretBoxFromEnv({ JWT_ACCESS_SECRET: ENV.JWT_ACCESS_SECRET });
    const gws = [
      { id: 'g1', name: 'One', serverUrl: 'https://one.example/3rdparty/v1/', username: 'u1', password: box.encrypt('p1') },
      { id: 'g2', name: 'Two', serverUrl: 'https://two.example/3rdparty/v1', username: 'u2', password: box.encrypt('p2') },
    ];
    const r = await sendSms(gws, ENV, { id: 'm1', phone: '+96891234567', text: 'hello' }, fake);
    expect(r).toMatchObject({ ok: true, state: 'Pending' });
    expect(calls.map((c) => c.url)).toEqual(['https://one.example/3rdparty/v1/messages', 'https://two.example/3rdparty/v1/messages']);
    expect(calls[1]!.auth).toBe(`Basic ${Buffer.from('u2:p2').toString('base64')}`);
    expect(calls[1]!.body).toEqual({ id: 'm1', phoneNumbers: ['+96891234567'], textMessage: { text: 'hello' }, withDeliveryReport: true, ttl: 3600 });
    expect(await sendSms([], ENV, { id: 'x', phone: '+96891234567', text: 'x' }, fake)).toEqual({ ok: false, reason: 'No SMS gateway is set up.' });
  });
});

describe('runs, with the database down too (the copy in the state file)', () => {
  it('alerts by SMS and email from the last good copy, then says when it is back', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wd-run-'));
    const stateFile = path.join(dir, 'state.json');
    const outbox = path.join(dir, 'outbox');
    const box = secretBoxFromEnv({ JWT_ACCESS_SECRET: ENV.JWT_ACCESS_SECRET });
    writeFileSync(
      stateFile,
      JSON.stringify({
        ...EMPTY_STATE,
        setup: {
          sms: { on: true, countries: ['OM'], gateways: [{ id: 'g1', name: 'Office', serverUrl: 'https://sms.fabrikam.example/3rdparty/v1', username: 'u', password: box.encrypt('p') }] },
          people: [{ id: 'a1', email: 'ada@contoso.example', phone: '+96891234567' }, { id: 'a2', email: 'bo@contoso.example', phone: null }],
        },
      }),
    );
    let siteUp = false;
    const texts: string[] = [];
    const fake = async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/v1/health')) return siteUp ? json({ data: { status: 'ok', database: 'ok' } }) : new Response('', { status: 503 });
      if (url.endsWith('/messages')) {
        texts.push(JSON.parse(String(init!.body)).textMessage.text);
        return json({ state: 'Pending' }, 202);
      }
      throw new Error(`unexpected ${url}`);
    };
    const env = { ...ENV, DATABASE_URL: 'mysql://mico:mico@127.0.0.1:1/none', EMAIL_OUTBOX_DIR: outbox, COMPANY_TIMEZONE: 'Asia/Muscat' };
    const connect = async () => Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
    const logs: string[] = [];
    const run = (at: Date) => runOnce({ env, stateFile, now: at, fetchImpl: fake, connect, log: (m) => logs.push(m) });

    expect(await run(minutes(0))).toMatchObject({ ok: false, send: null, sms: 0, email: 0 });
    expect(await run(minutes(5))).toMatchObject({ ok: false, send: 'down', sms: 1, email: 2 });
    expect(texts[0]).toBe('MICO360 alert: tasks.contoso.example is not answering since 14:00 (error 503). You will get a message when it is back.');
    expect(logs[0]).toMatch(/database not reachable: ECONNREFUSED/);
    siteUp = true;
    expect(await run(minutes(10))).toMatchObject({ ok: true, send: 'back', sms: 1, email: 2 });
    expect(texts[1]).toBe('MICO360: tasks.contoso.example is answering again (it was down 10 minutes).');
    expect(readdirSync(outbox)).toHaveLength(4);
    expect(readState(stateFile)).toMatchObject({ fails: 0, told: false, lastAlert: 'BACK', lastOk: true });
    expect(JSON.stringify(readState(stateFile))).not.toContain('"p"');
    const mail = readdirSync(outbox).map((f) => readFileSync(path.join(outbox, f), 'utf8'));
    expect(mail.some((m) => m.includes('Subject: Alert: tasks.contoso.example is not answering'))).toBe(true);
  });

  it('--test: one test message to each administrator, nothing else changes', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wd-test-'));
    const stateFile = path.join(dir, 'state.json');
    writeFileSync(stateFile, JSON.stringify({ ...EMPTY_STATE, fails: 1, setup: { sms: { on: false, countries: ['OM'], gateways: [] }, people: [{ id: 'a1', email: 'ada@contoso.example', phone: '+96891234567' }] } }));
    const r = await runOnce({ env: { ...ENV, EMAIL_OUTBOX_DIR: path.join(dir, 'mail') }, stateFile, now: NOW, test: true, fetchImpl: async () => json({}) });
    expect(r).toMatchObject({ send: 'test', sms: 0, email: 1 });
    expect(readState(stateFile).fails).toBe(1);
  });
});
