#!/usr/bin/env node
/* global fetch, AbortSignal, URL */
/**
 * MICO360 Tasks — the site check (Site-down alert, Dec 2026).
 *
 * The app can't say it is down, so this small script does, run by the host's cron job every 5 minutes
 * (docs/SITE-ALERTS.md has the exact line):
 *
 *   1. it asks https://<site>/api/v1/health (WATCHDOG_SITE_URL, else APP_URL);
 *   2. after 2 failed checks in a row it texts the administrators through the SMS gateway(s) set in System Settings → SMS
 *      (administrators with System alerts on, as the app does) and emails them when Mailjet keys are set;
 *      while the site stays down, again at most every 30 minutes (4 alerts at most per outage);
 *   3. when it answers again, one "back" message (only after a "down" one);
 *   4. it writes its last check into the database (`site_watch`), which System Settings → Site alerts shows.
 *
 * Standalone on purpose: plain Node (20.19+), the `mariadb` database driver and fetch — nothing of the app's own code,
 * so it works while the app is stopped or crashing. While the database is down too it still alerts, from the copy of
 * the recipients and the (still sealed) gateway details it keeps in its state file from the last good run.
 *
 * It runs on the same host as the site: it notices the app stopping, crashing or its database going down — not the
 * whole host being down (an outside uptime monitor is needed for that).
 *
 * Settings come from the environment, or from a file given with --env-file=<path> (KEY=VALUE lines), or the backend's
 * .env: DATABASE_URL, APP_URL (or WATCHDOG_SITE_URL), JWT_ACCESS_SECRET and SECRETS_ENCRYPTION_KEY (to open the SMS
 * gateway's sealed password — the same values as the app), MAILJET_API_KEY / MAILJET_SECRET_KEY / MAIL_FROM (email),
 * COMPANY_TIMEZONE. WATCHDOG_STATE_FILE: where it keeps its state (default ~/.mico360-site-watchdog.json).
 *
 *   node scripts/site-watchdog.mjs                 one check (what cron runs)
 *   node scripts/site-watchdog.mjs --test          a test message to every administrator it would alert
 *   node scripts/site-watchdog.mjs --env-file=FILE settings from FILE
 *
 * It always exits 0 (a cron job's failure emails are no help here); each run prints one line.
 */
import { createDecipheriv, hkdfSync, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FAILS_BEFORE_ALERT = 2;
export const DOWN_ALERT_EVERY_MS = 30 * 60 * 1000;
export const MAX_DOWN_ALERTS = 4;
export const HEALTH_TIMEOUT_MS = 25_000;
export const SEND_TIMEOUT_MS = 15_000;
export const SITE_WATCH_ID = 'main';
/** The SMS log keeps a message's delivery checks going from this long after it was sent (sms-service CHECK_AFTER_MS). */
const CHECK_AFTER_MS = 60_000;

// ---- settings -------------------------------------------------------------------------------------------------------

/** KEY=VALUE lines (# comments, optional quotes, `export `), as .env files have them. */
export function parseEnvFile(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.replace(/^export\s+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

/** The environment, with a settings file's values for what the environment doesn't set. */
export function loadSettings(argv, env, backendDir) {
  const flag = argv.find((a) => a.startsWith('--env-file='));
  const file = flag ? flag.slice('--env-file='.length) : env.WATCHDOG_ENV_FILE || path.join(backendDir, '.env');
  const fromFile = file && existsSync(file) ? parseEnvFile(readFileSync(file, 'utf8')) : {};
  if (flag && !existsSync(file)) throw new Error(`The settings file ${file} doesn't exist.`);
  return { ...fromFile, ...Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== '')) };
}

// ---- the app's sealed secrets (modules/settings/secret-box.ts: AES-256-GCM, key by HKDF-SHA256) ---------------------

const SECRET_PREFIX = 'enc:v1:';
const SECRET_SALT = 'mico360-secrets';

/** Open a value the app sealed (or pass plain text through), with the same keys as the app. */
export function openSecret(value, env) {
  if (typeof value !== 'string' || !value.startsWith(SECRET_PREFIX)) return value;
  const keys = [];
  const explicit = (env.SECRETS_ENCRYPTION_KEY || '').trim();
  if (explicit) keys.push({ material: explicit, info: 'mico360/secrets/v1' });
  if (env.JWT_ACCESS_SECRET) keys.push({ material: env.JWT_ACCESS_SECRET, info: 'mico360/secrets/v1/jwt-derived' });
  const [iv, tag, ct] = value.slice(SECRET_PREFIX.length).split('.');
  if (!iv || !tag || ct === undefined) throw new Error('A sealed setting is malformed.');
  for (const k of keys) {
    try {
      const key = Buffer.from(hkdfSync('sha256', k.material, SECRET_SALT, k.info, 32));
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
      d.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
    } catch {
      // wrong key — try the next one
    }
  }
  throw new Error('The SMS gateway password can’t be opened: JWT_ACCESS_SECRET / SECRETS_ENCRYPTION_KEY differ from the app’s.');
}

// ---- who gets alerts, and through which gateways (the app's rules: modules/sms) --------------------------------------

/** Calling codes of the SMS countries (modules/sms/phone.ts SMS_COUNTRIES; a test keeps the two the same). */
export const SMS_DIALS = {
  OM: '968', AE: '971', SA: '966', QA: '974', KW: '965', BH: '973', IN: '91', PK: '92', BD: '880', LK: '94', NP: '977', PH: '63', EG: '20', JO: '962', LB: '961',
  SD: '249', YE: '967', IR: '98', TR: '90', GB: '44', US: '1', DE: '49', FR: '33', NL: '31', IT: '39', ZA: '27', AU: '61', MY: '60', ID: '62', CN: '86',
};

/** The country of a +E.164 number: the longest calling code that starts it. */
export function countryOf(e164) {
  const digits = String(e164 ?? '').replace(/^\+/, '');
  if (!/^\d{8,15}$/.test(digits)) return null;
  const hit = Object.entries(SMS_DIALS)
    .sort((a, b) => b[1].length - a[1].length)
    .find(([, dial]) => digits.startsWith(dial));
  return hit ? hit[0] : null;
}

const json = (v) => {
  if (typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
const tested = (d) => !!d && typeof d === 'object' && !!d.detailsId && d.testedDetailsId === d.detailsId;
const hasDetails = (d) => !!d && typeof d === 'object' && typeof d.serverUrl === 'string' && typeof d.username === 'string' && typeof d.password === 'string';

/**
 * From system_settings (sms.gateways — or the older sms.gateway / sms.gatewayBackup —, sms.kinds, sms.countries): is SMS
 * on for System alerts, the gateways to send through in order (passwords still sealed), and the allowed countries.
 */
export function smsSetupFrom(settings) {
  let list = json(settings['sms.gateways']);
  let gateways = list && Array.isArray(list.gateways) ? [...list.gateways].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) : null;
  if (!gateways) {
    const main = json(settings['sms.gateway']);
    const backup = json(settings['sms.gatewayBackup']);
    gateways = [];
    if (hasDetails(main)) gateways.push({ id: 'main', name: 'Main phone', isDefault: true, active: true, details: main });
    if (hasDetails(backup)) gateways.push({ id: 'backup', name: 'Backup phone', isDefault: !hasDetails(main), active: true, details: hasDetails(main) ? { ...backup, enabled: false } : backup });
  }
  const def = gateways.find((g) => g.isDefault && hasDetails(g.details));
  const smsOn = !!def && tested(def.details) && def.details.enabled === true;
  const kinds = json(settings['sms.kinds']);
  const systemOn = !!kinds && typeof kinds === 'object' && kinds.system === true;
  const countriesRaw = json(settings['sms.countries']);
  const countries = countriesRaw && Array.isArray(countriesRaw.countries) ? countriesRaw.countries.filter((c) => typeof c === 'string' && SMS_DIALS[c]) : [];
  const route = [];
  if (def) route.push(def);
  for (const g of gateways) if (g !== def && g.active && hasDetails(g.details) && tested(g.details)) route.push(g);
  return {
    on: smsOn && systemOn,
    gateways: route.map((g) => ({ id: String(g.id), name: String(g.name ?? ''), serverUrl: g.details.serverUrl, username: g.details.username, password: g.details.password })),
    countries: countries.length ? countries : ['OM'],
  };
}

/** Active staff administrators: everyone with an email gets the email; those whose own SMS + System alerts are on and whose number is allowed get the SMS. */
export function recipientsFrom(rows, sms) {
  return rows.map((r) => {
    const phone = typeof r.smsPhone === 'string' && /^\+\d{8,15}$/.test(r.smsPhone) ? r.smsPhone : null;
    const country = phone ? countryOf(phone) : null;
    const smsOk = sms.on && !!phone && !!Number(r.smsUrgent) && !!Number(r.smsSystem) && !!country && sms.countries.includes(country);
    return { id: String(r.id), email: typeof r.email === 'string' && r.email.includes('@') ? r.email : null, phone: smsOk ? phone : null };
  });
}

// ---- the check and what it means -----------------------------------------------------------------------------------

/** GET /api/v1/health: ok when it answers 200 with status "ok" (a busy database is still ok). */
export async function checkHealth(siteUrl, fetchImpl = fetch, timeoutMs = HEALTH_TIMEOUT_MS) {
  const url = `${siteUrl.replace(/\/+$/, '')}/api/v1/health`;
  try {
    const res = await fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': 'MICO360-site-watchdog' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    let body = null;
    try {
      body = await res.json();
    } catch {
      // not JSON: the status decides
    }
    const status = body?.data?.status;
    if (res.status === 503 && body?.data?.database === 'down') return { ok: false, short: 'database down', detail: 'The site answers but its database doesn’t.' };
    if (!res.ok) return { ok: false, short: `error ${res.status}`, detail: `The site answered ${res.status}.` };
    if (status !== 'ok') return { ok: false, short: 'not ok', detail: 'The site’s health check didn’t say ok.' };
    return { ok: true, short: 'ok', detail: null };
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return { ok: false, short: 'no answer', detail: `No answer within ${Math.round(timeoutMs / 1000)} seconds.` };
    const code = err?.cause?.code ?? err?.code ?? 'network error';
    return { ok: false, short: "can't connect", detail: `Couldn’t connect to the site (${code}).` };
  }
}

export const EMPTY_STATE = { v: 1, fails: 0, downSince: null, lastDownAlertAt: null, downAlerts: 0, told: false, setup: null, lastAlertAt: null, lastAlert: null };

/** After a check: the next state, and what to send (null, 'down', 'still' or 'back'). */
export function decide(prev, check, now) {
  const s = { ...EMPTY_STATE, ...prev };
  if (check.ok) {
    const send = s.told ? 'back' : null;
    return { state: { ...s, fails: 0, downSince: null, downAlerts: 0, told: false }, send, downSince: s.downSince };
  }
  const fails = s.fails + 1;
  const downSince = s.downSince ?? now.toISOString();
  const last = s.lastDownAlertAt ? Date.parse(s.lastDownAlertAt) : NaN;
  const due = fails >= FAILS_BEFORE_ALERT && s.downAlerts < MAX_DOWN_ALERTS && !(Number.isFinite(last) && now.getTime() - last < DOWN_ALERT_EVERY_MS);
  if (!due) return { state: { ...s, fails, downSince }, send: null, downSince };
  return { state: { ...s, fails, downSince, lastDownAlertAt: now.toISOString(), downAlerts: s.downAlerts + 1, told: true }, send: s.told ? 'still' : 'down', downSince };
}

const hostOf = (siteUrl) => {
  try {
    return new URL(siteUrl).host;
  } catch {
    return 'The site';
  }
};
const clock = (iso, tz) => {
  try {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz || 'Asia/Muscat' }).format(new Date(iso));
  } catch {
    return new Date(iso).toISOString().slice(11, 16) + ' UTC';
  }
};
export const duration = (ms) => {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return min === 1 ? '1 minute' : `${min} minutes`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} min` : ''}`;
};

/** The SMS and the email for each message (GSM characters only in the SMS, one SMS long). */
export function messages(kind, ctx) {
  const host = hostOf(ctx.siteUrl);
  const since = ctx.downSince ? clock(ctx.downSince, ctx.tz) : null;
  const down = ctx.downSince ? duration(ctx.now.getTime() - Date.parse(ctx.downSince)) : null;
  switch (kind) {
    case 'down':
      return {
        sms: `MICO360 alert: ${host} is not answering since ${since} (${ctx.short}). You will get a message when it is back.`,
        subject: `Alert: ${host} is not answering`,
        text: `${host} has not answered since ${since} (${ctx.detail ?? ctx.short}). The site check tried twice, 5 minutes apart. You will get another message when it is back.`,
      };
    case 'still':
      return {
        sms: `MICO360 alert: ${host} is still not answering (down ${down}, ${ctx.short}).`,
        subject: `Alert: ${host} is still not answering`,
        text: `${host} is still not answering: down ${down}, since ${since} (${ctx.detail ?? ctx.short}).`,
      };
    case 'back':
      return {
        sms: `MICO360: ${host} is answering again (it was down ${down}).`,
        subject: `${host} is answering again`,
        text: `${host} is answering again. It was down ${down}, from ${since}.`,
      };
    default:
      return {
        sms: 'MICO360 test: the site check works and can text this phone. Nothing is wrong.',
        subject: 'Test: the site check works',
        text: `This is a test from the site check (scripts/site-watchdog.mjs) for ${host}. It texts and emails administrators when the site stops answering. Nothing is wrong.`,
      };
  }
}

// ---- sending ---------------------------------------------------------------------------------------------------------

/** One SMS through the gateways in order (the next one when one fails); the gateway's own API (docs.sms-gate.app). */
export async function sendSms(gateways, env, msg, fetchImpl = fetch) {
  let last = 'No SMS gateway is set up.';
  for (const g of gateways) {
    let password;
    try {
      password = openSecret(g.password, env);
    } catch (err) {
      last = err.message;
      continue;
    }
    try {
      const res = await fetchImpl(`${g.serverUrl.trim().replace(/\/+$/, '')}/messages`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`${g.username}:${password}`).toString('base64')}`, accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ id: msg.id, phoneNumbers: [msg.phone], textMessage: { text: msg.text }, withDeliveryReport: true, ttl: 3600 }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        redirect: 'error',
      });
      if (res.ok || res.status === 409) {
        let state = 'Pending';
        try {
          const b = await res.json();
          if (typeof b?.state === 'string') state = b.state;
        } catch {
          // no body
        }
        return { ok: true, gateway: g, state };
      }
      last = res.status === 401 || res.status === 403 ? 'The gateway refused the username or password.' : `The gateway answered ${res.status}.`;
    } catch (err) {
      last = err?.name === 'TimeoutError' ? 'The gateway didn’t answer in time.' : `Couldn’t reach the gateway (${err?.cause?.code ?? err?.code ?? 'network error'}).`;
    }
  }
  return { ok: false, reason: last };
}

/** An email: Mailjet (keys set), or the local test mailbox (EMAIL_OUTBOX_DIR, never in production), or nothing. */
export async function sendEmail(env, to, subject, text, fetchImpl = fetch, now = new Date()) {
  const outbox = env.NODE_ENV !== 'production' && env.EMAIL_OUTBOX_DIR;
  if (outbox) {
    mkdirSync(outbox, { recursive: true });
    const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '').slice(0, 18);
    const slug = to.toLowerCase().replace(/[^a-z0-9.]+/g, '-');
    writeFileSync(path.join(outbox, `${stamp}-${randomUUID().slice(0, 8)}-${slug}.txt`), `To: ${to}\nSubject: ${subject}\n\n${text}\n`, 'utf8');
    return 'sent';
  }
  if (!env.MAILJET_API_KEY || !env.MAILJET_SECRET_KEY) return 'off';
  const from = String(env.MAIL_FROM || 'MICO360 Tasks <no-reply@mico360.example>');
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  const From = m ? { Email: m[2].trim(), ...(m[1].trim() ? { Name: m[1].trim() } : {}) } : { Email: from.trim() };
  try {
    const res = await fetchImpl('https://api.mailjet.com/v3.1/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${env.MAILJET_API_KEY}:${env.MAILJET_SECRET_KEY}`).toString('base64')}` },
      body: JSON.stringify({ Messages: [{ From, To: [{ Email: to }], Subject: subject, TextPart: text }] }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

// ---- the database (the `mariadb` driver; the app's DATABASE_URL) ------------------------------------------------------

/** The driver's settings for a DATABASE_URL (as the app's lib/prisma-adapter.ts reads it). */
export function dbConfig(url) {
  const u = new URL(url);
  if (u.protocol !== 'mysql:' && u.protocol !== 'mariadb:') throw new Error('DATABASE_URL must start with mysql://');
  const q = u.searchParams;
  const socket = q.get('socket');
  const ssl = (q.get('sslaccept') ?? q.get('sslmode') ?? '').toLowerCase();
  return {
    ...(socket ? { socketPath: socket } : { host: decodeURIComponent(u.hostname) || 'localhost', port: u.port ? Number(u.port) : 3306 }),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')) || undefined,
    connectTimeout: 5000,
    // Times are read and written as text, in UTC (as Prisma keeps them).
    dateStrings: true,
    ...(ssl && ssl !== 'disable' && ssl !== 'disabled' ? { ssl: { rejectUnauthorized: ssl === 'strict' || ssl.startsWith('verify') } } : {}),
    ...(q.get('allowPublicKeyRetrieval') === 'true' ? { allowPublicKeyRetrieval: true } : {}),
  };
}

const sqlTime = (d) => d.toISOString().replace('T', ' ').replace('Z', '');

export async function openDb(url) {
  const { createConnection } = await import('mariadb');
  return createConnection(dbConfig(url));
}

const SETTING_KEYS = ['sms.gateways', 'sms.gateway', 'sms.gatewayBackup', 'sms.kinds', 'sms.countries'];

/** The gateways and the administrators, read now (null when the database can't be read). */
export async function readSetup(db) {
  const rows = await db.query(`SELECT \`key\`, \`value\` FROM system_settings WHERE \`key\` IN (${SETTING_KEYS.map(() => '?').join(', ')})`, SETTING_KEYS);
  const settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const sms = smsSetupFrom(settings);
  const admins = await db.query(
    `SELECT u.id, u.email, u.smsPhone, u.smsUrgent, u.smsSystem FROM users u
      WHERE u.status = 'ACTIVE' AND u.deletedAt IS NULL
        AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.roleId WHERE ur.userId = u.id AND r.name = 'ADMIN')
        AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.roleId WHERE ur.userId = u.id AND r.name = 'CLIENT')`,
  );
  return { sms, people: recipientsFrom(admins, sms) };
}

/** The SMS log row for a message this script sent (the app's sweep then follows its delivery). */
async function logSms(db, row) {
  await db.query(
    `INSERT INTO sms_messages (id, dedupeKey, taskId, userId, kind, beforeMinutes, dueDay, phone, text, status, reason, attempts, nextAttemptAt, acceptedAt, failedAt, checkAfter, gatewayState, gateway, gatewayName, refId, createdAt, updatedAt)
     VALUES (?, ?, NULL, ?, ?, NULL, NULL, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.dedupeKey, row.userId, row.kind, row.phone, row.text, row.status, row.reason, sqlTime(row.at), row.acceptedAt ? sqlTime(row.acceptedAt) : null, row.failedAt ? sqlTime(row.failedAt) : null, row.checkAfter ? sqlTime(row.checkAfter) : null, row.gatewayState, row.gateway, row.gatewayName, 'system:site', sqlTime(row.at), sqlTime(row.at)],
  );
}

/** The heartbeat System Settings → Site alerts reads. */
export async function writeHeartbeat(db, hb) {
  const t = (d) => (d ? sqlTime(new Date(d)) : null);
  await db.query(
    `INSERT INTO site_watch (id, checkedAt, ok, detail, failsInARow, downSince, lastAlertAt, lastAlert, siteUrl, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE checkedAt = VALUES(checkedAt), ok = VALUES(ok), detail = VALUES(detail), failsInARow = VALUES(failsInARow), downSince = VALUES(downSince),
       lastAlertAt = VALUES(lastAlertAt), lastAlert = VALUES(lastAlert), siteUrl = VALUES(siteUrl), updatedAt = VALUES(updatedAt)`,
    [SITE_WATCH_ID, t(hb.checkedAt), hb.ok ? 1 : 0, hb.detail ? String(hb.detail).slice(0, 300) : null, hb.fails, t(hb.downSince), t(hb.lastAlertAt), hb.lastAlert, String(hb.siteUrl).slice(0, 300), t(hb.checkedAt)],
  );
}

// ---- state file ------------------------------------------------------------------------------------------------------

export function readState(file) {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'));
    return s && typeof s === 'object' ? { ...EMPTY_STATE, ...s } : { ...EMPTY_STATE };
  } catch {
    return { ...EMPTY_STATE };
  }
}

export function writeState(file, state) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, file);
}

// ---- one run ---------------------------------------------------------------------------------------------------------

/**
 * One check (or, with test: true, one test message). Everything outside is passed in, so tests run it with a fake site,
 * a fake SMS gateway and their own database. Returns what it did.
 */
export async function runOnce({ env, stateFile, now = new Date(), fetchImpl = fetch, connect = openDb, test = false, log = () => undefined }) {
  const siteUrl = env.WATCHDOG_SITE_URL || env.APP_URL;
  if (!siteUrl) throw new Error('Set APP_URL (or WATCHDOG_SITE_URL): the site address to check.');
  const prev = readState(stateFile);

  let db = null;
  if (env.DATABASE_URL) {
    try {
      db = await connect(env.DATABASE_URL);
    } catch (err) {
      log(`database not reachable: ${err?.code ?? err?.message ?? err}`);
    }
  }
  try {
    // Who to tell: read now, or the copy from the last run that could read it (the database may be the problem).
    let setup = prev.setup;
    if (db) {
      try {
        setup = { ...(await readSetup(db)), at: now.toISOString() };
      } catch (err) {
        log(`couldn't read the SMS settings: ${err?.message ?? err}`);
      }
    }

    const check = test ? { ok: true, short: 'ok', detail: null } : await checkHealth(siteUrl, fetchImpl);
    const d = test ? { state: prev, send: 'test', downSince: null } : decide(prev, check, now);
    const result = { ok: check.ok, detail: check.detail, send: d.send, sms: 0, smsFailed: 0, email: 0, emailFailed: 0 };

    if (d.send) {
      const m = messages(d.send, { siteUrl, tz: env.COMPANY_TIMEZONE, now, downSince: d.downSince ?? d.state.downSince, short: check.short, detail: check.detail });
      const people = setup?.people ?? [];
      const sms = setup?.sms ?? { on: false, gateways: [] };
      const episode = d.state.downSince ?? prev.downSince ?? now.toISOString();
      for (const p of people) {
        if (p.phone && sms.on) {
          const id = randomUUID();
          const r = await sendSms(sms.gateways, env, { id, phone: p.phone, text: m.sms }, fetchImpl);
          if (r.ok) result.sms++;
          else result.smsFailed++;
          if (db) {
            await logSms(db, {
              id,
              dedupeKey: `sys:site:${d.send}:${Date.parse(episode)}:${now.getTime()}:${p.id}`.slice(0, 191),
              userId: p.id,
              kind: d.send === 'test' ? 'TEST' : 'SYSTEM',
              phone: p.phone,
              text: m.sms,
              status: r.ok ? 'SENT' : 'FAILED',
              reason: r.ok ? null : String(r.reason).slice(0, 300),
              at: now,
              acceptedAt: r.ok ? now : null,
              failedAt: r.ok ? null : now,
              checkAfter: r.ok ? new Date(now.getTime() + CHECK_AFTER_MS) : null,
              gatewayState: r.ok ? String(r.state).slice(0, 16) : null,
              gateway: r.ok ? r.gateway.id : null,
              gatewayName: r.ok ? r.gateway.name.slice(0, 60) : null,
            }).catch((err) => log(`couldn't add the SMS to the SMS log: ${err?.message ?? err}`));
          }
        }
        if (p.email) {
          const e = await sendEmail(env, p.email, m.subject, m.text, fetchImpl, now);
          if (e === 'sent') result.email++;
          else if (e === 'failed') result.emailFailed++;
        }
      }
    }

    if (test) return result;
    const alerted = d.send === 'down' || d.send === 'still' ? 'DOWN' : d.send === 'back' ? 'BACK' : null;
    const next = {
      ...d.state,
      setup: setup ?? null,
      lastCheckAt: now.toISOString(),
      lastOk: check.ok,
      lastAlertAt: alerted ? now.toISOString() : (prev.lastAlertAt ?? null),
      lastAlert: alerted ?? prev.lastAlert ?? null,
    };
    writeState(stateFile, next);
    if (db) {
      await writeHeartbeat(db, { checkedAt: now, ok: check.ok, detail: check.detail, fails: next.fails, downSince: next.downSince, lastAlertAt: next.lastAlertAt, lastAlert: next.lastAlert, siteUrl }).catch((err) =>
        log(`couldn't write the heartbeat: ${err?.message ?? err}`),
      );
    }
    return result;
  } finally {
    if (db) await db.end().catch(() => undefined);
  }
}

async function main() {
  const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const argv = process.argv.slice(2);
  const at = new Date().toISOString();
  try {
    const env = loadSettings(argv, process.env, backendDir);
    const stateFile = env.WATCHDOG_STATE_FILE || path.join(os.homedir(), '.mico360-site-watchdog.json');
    const r = await runOnce({ env, stateFile, test: argv.includes('--test'), log: (m) => console.log(`${at} site-watchdog: ${m}`) });
    const what = r.send ? ` — ${r.send} message: ${r.sms} SMS${r.smsFailed ? ` (${r.smsFailed} failed)` : ''}, ${r.email} email${r.emailFailed ? ` (${r.emailFailed} failed)` : ''}` : '';
    console.log(`${at} site-watchdog: ${r.ok ? 'site ok' : `site NOT answering: ${r.detail}`}${what}`);
  } catch (err) {
    console.log(`${at} site-watchdog: could not run: ${err?.message ?? err}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
