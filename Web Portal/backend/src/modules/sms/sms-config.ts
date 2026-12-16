import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ConflictError, ValidationError } from '../../lib/http-errors';
import type { KeyValue } from '../backups/drive-connection';
import type { SecretBox } from '../settings/secret-box';
import type { GatewayConfig } from './gateway-client';
import { DEFAULT_SMS_COUNTRIES, SMS_COUNTRIES } from './phone';
import { readKindSettings, smsKindSettingsSchema, type SmsKindSettings } from './sms-kinds';

/**
 * SMS alerts: System Settings → SMS. The gateway's address, username, password and (optional) webhook signing key are
 * kept in system_settings (`sms.gateway`, never shown by the settings API), the password and key sealed with the app's
 * secret box like the Google Drive backup connection. The browser never gets them back: it is told "Saved".
 *
 * Owner: "SMS on" can be switched on only after a successful test SMS with the current details; changing any detail
 * switches SMS off and asks for a new test. The test is tied to a random id the details get each time they change
 * (review #5: no hash of the password is kept — system_settings goes into backups).
 */

export const SMS_GATEWAY_KEY = 'sms.gateway';
/** 12 Dec 2026: the optional backup phone's details (the same shape, sealed the same way). */
export const SMS_BACKUP_GATEWAY_KEY = 'sms.gatewayBackup';
export const SMS_REMINDERS_KEY = 'sms.reminders';
/** Owner (11 Dec 2026): { countries: ISO codes } — SMS go only to numbers of these countries (Oman alone at first). */
export const SMS_COUNTRIES_KEY = 'sms.countries';
export const CLOUD_SERVER_URL = 'https://api.sms-gate.app/3rdparty/v1';

export interface SmsWebhookRecord {
  id: string;
  event: string;
  url: string;
  registeredAt: string;
}

interface Stored {
  serverUrl: string;
  username: string;
  /** Sealed. */
  password: string;
  /** Sealed, or null. */
  signingKey: string | null;
  enabled: boolean;
  /** Random, new each time any detail changes. */
  detailsId: string;
  /** The detailsId a test passed with. */
  testedDetailsId: string | null;
  testedAt: string | null;
  /** The masked number of the last successful test. */
  testedTo: string | null;
  webhooks: SmsWebhookRecord[];
  updatedAt: string;
  updatedById: string | null;
}

export interface SmsGatewayView {
  configured: boolean;
  serverUrl: string;
  username: string;
  passwordSaved: boolean;
  signingKeySaved: boolean;
  enabled: boolean;
  /** The current details passed a test. */
  tested: boolean;
  testedAt: string | null;
  testedTo: string | null;
  webhooks: SmsWebhookRecord[];
  /** The address to paste into the phone app (or registered with "Register delivery reports"). */
  webhookUrl: string;
  cloudServerUrl: string;
  updatedAt: string | null;
  /** Set when the saved password can't be read on this server. */
  problem: string | null;
}

export interface SmsReminderSettings {
  /** Minutes before the due moment, longest first. */
  beforeMinutes: number[];
  /** Overdue reminders' time of day (company time). */
  overdueAt: string;
  /** The most overdue reminders per task per person (per due date). */
  overdueMax: number;
}

export const DEFAULT_SMS_REMINDERS: SmsReminderSettings = { beforeMinutes: [1440, 120], overdueAt: '09:00', overdueMax: 7 };
export const SMS_BEFORE_MIN = 15;
export const SMS_BEFORE_MAX = 7 * 24 * 60;
export const SMS_BEFORE_MAX_TIMES = 6;

export const SMS_CONFIG_WORDS = {
  serverUrl: 'Enter the server address (it starts with https:// or http://).',
  liveServerUrl: 'On the live site the server address starts with https:// and isn’t a local or private network address.',
  username: 'Enter the username shown in the SMS Gateway app.',
  password: 'Enter the password shown in the SMS Gateway app.',
  notTested: 'Send a test SMS with these details first. SMS can be switched on once a test was accepted.',
  notConfigured: 'Save the gateway details first.',
  unreadable: 'The saved password can’t be read on this server (its secret key changed). Enter the password again.',
} as const;

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');
export const smsRemindersSchema = z
  .object({
    beforeMinutes: z.array(z.number().int().min(SMS_BEFORE_MIN).max(SMS_BEFORE_MAX)).max(SMS_BEFORE_MAX_TIMES),
    overdueAt: HHMM,
    overdueMax: z.number().int().min(1).max(30),
  })
  .strict()
  .transform((r) => ({ beforeMinutes: [...new Set(r.beforeMinutes)].sort((a, b) => b - a), overdueAt: r.overdueAt, overdueMax: r.overdueMax }));

export const SMS_COUNTRY_WORDS = {
  empty: 'Pick at least one country.',
  unknown: 'That country isn’t on the list.',
} as const;

const KNOWN_CODES = new Set(SMS_COUNTRIES.map((c) => c.code));
/** Once each, in SMS_COUNTRIES' order (Oman first). */
const inListOrder = (codes: readonly string[]) => SMS_COUNTRIES.filter((c) => codes.includes(c.code)).map((c) => c.code);
const smsCountriesSchema = z
  .object({ countries: z.array(z.string().max(4), { error: SMS_COUNTRY_WORDS.empty }).min(1, SMS_COUNTRY_WORDS.empty).max(SMS_COUNTRIES.length * 2) })
  .strict();

export interface SmsDetailsInput {
  serverUrl: string;
  username: string;
  /** Left out: keep the saved one. */
  password?: string;
  /** Left out: keep; null: remove. */
  signingKey?: string | null;
}

const cleanUrl = (u: string) => u.trim().replace(/\/+$/, '');

/** A local, private or link-local address (by name or IP literal): not for the live site (review: SSRF). */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (h.includes(':')) {
    if (h === '::' || h === '::1') return true;
    const mapped = /^::ffff:(.+)$/.exec(h);
    if (mapped) return mapped[1]!.includes('.') ? isPrivateHost(mapped[1]!) : true;
    return /^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h);
  }
  return false;
}

function validUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export interface SmsConfigDeps {
  gateway: KeyValue;
  reminders: KeyValue;
  /** The allowed countries (SMS_COUNTRIES_KEY). */
  countries: KeyValue;
  /** More SMS (12 Dec 2026): "What sends an SMS" (SMS_KINDS_KEY); left out: the defaults. */
  kinds?: KeyValue;
  box: SecretBox;
  /** API_BASE_URL/api/v1/sms/webhook. */
  webhookUrl: string;
  now?: () => Date;
  /** The live site: the server address must be https and not a local or private address. */
  production?: boolean;
}

export function createSmsConfig(deps: SmsConfigDeps) {
  const now = deps.now ?? (() => new Date());

  async function stored(): Promise<Stored | null> {
    const raw = (await deps.gateway.read()) as Stored | null | undefined;
    return raw && typeof raw === 'object' && typeof raw.serverUrl === 'string' ? { ...raw, detailsId: raw.detailsId ?? '', testedDetailsId: raw.testedDetailsId ?? null, webhooks: raw.webhooks ?? [] } : null;
  }

  /** The details with the secrets opened; `unreadable` when the box can't open them. */
  async function opened(): Promise<{ s: Stored; password: string; signingKey: string | null } | { s: Stored; unreadable: true } | null> {
    const s = await stored();
    if (!s) return null;
    try {
      return { s, password: deps.box.decrypt(s.password), signingKey: s.signingKey ? deps.box.decrypt(s.signingKey) : null };
    } catch {
      return { s, unreadable: true };
    }
  }

  const testedNow = (s: Stored) => !!s.detailsId && s.testedDetailsId === s.detailsId;

  async function view(): Promise<SmsGatewayView> {
    const o = await opened();
    const base = { webhookUrl: deps.webhookUrl, cloudServerUrl: CLOUD_SERVER_URL };
    if (!o) {
      return { ...base, configured: false, serverUrl: CLOUD_SERVER_URL, username: '', passwordSaved: false, signingKeySaved: false, enabled: false, tested: false, testedAt: null, testedTo: null, webhooks: [], updatedAt: null, problem: null };
    }
    const unreadable = 'unreadable' in o;
    const tested = !unreadable && testedNow(o.s);
    return {
      ...base,
      configured: !unreadable,
      serverUrl: o.s.serverUrl,
      username: o.s.username,
      passwordSaved: !unreadable,
      signingKeySaved: !unreadable && !!o.s.signingKey,
      enabled: !unreadable && tested && o.s.enabled,
      tested,
      testedAt: tested ? o.s.testedAt : null,
      testedTo: tested ? o.s.testedTo : null,
      webhooks: o.s.webhooks ?? [],
      updatedAt: o.s.updatedAt,
      problem: unreadable ? SMS_CONFIG_WORDS.unreadable : null,
    };
  }

  /** Save the details; any change switches SMS off and clears the test. `changed`: the fields that changed (no values). */
  async function save(input: SmsDetailsInput, actorId: string | null): Promise<{ view: SmsGatewayView; changed: string[]; turnedOff: boolean }> {
    const serverUrl = cleanUrl(input.serverUrl ?? '');
    if (!validUrl(serverUrl)) throw new ValidationError(SMS_CONFIG_WORDS.serverUrl);
    if (deps.production) {
      const url = new URL(serverUrl);
      if (url.protocol !== 'https:' || isPrivateHost(url.hostname)) throw new ValidationError(SMS_CONFIG_WORDS.liveServerUrl);
    }
    const username = (input.username ?? '').trim();
    if (!username || username.length > 200) throw new ValidationError(SMS_CONFIG_WORDS.username);
    if (input.password !== undefined && (!input.password || input.password.length > 200)) throw new ValidationError(SMS_CONFIG_WORDS.password);
    if (input.signingKey !== undefined && input.signingKey !== null && (!input.signingKey.trim() || input.signingKey.length > 200)) throw new ValidationError('Enter the signing key, or remove it.');

    const o = await opened();
    const readable = o && !('unreadable' in o) ? o : null;
    const password = input.password ?? readable?.password;
    if (!password) throw new ValidationError(SMS_CONFIG_WORDS.password);
    const signingKey = input.signingKey !== undefined ? (input.signingKey === null ? null : input.signingKey.trim()) : (readable?.signingKey ?? null);

    const changed: string[] = [];
    if (!readable || cleanUrl(readable.s.serverUrl) !== serverUrl) changed.push('serverUrl');
    if (!readable || readable.s.username !== username) changed.push('username');
    if (!readable || readable.password !== password) changed.push('password');
    if ((readable?.signingKey ?? null) !== signingKey) changed.push('signingKey');

    const same = !!readable && changed.length === 0;
    const wasOn = !!readable && readable.s.enabled && testedNow(readable.s);
    const next: Stored = {
      serverUrl,
      username,
      password: deps.box.encrypt(password),
      signingKey: signingKey ? deps.box.encrypt(signingKey) : null,
      enabled: same ? (o?.s.enabled ?? false) : false,
      detailsId: same && o?.s.detailsId ? o.s.detailsId : randomUUID(),
      testedDetailsId: same ? (o?.s.testedDetailsId ?? null) : null,
      testedAt: same ? (o?.s.testedAt ?? null) : null,
      testedTo: same ? (o?.s.testedTo ?? null) : null,
      // Another server (or account) has other webhooks.
      webhooks: same || !changed.some((c) => c === 'serverUrl' || c === 'username') ? (o?.s.webhooks ?? []) : [],
      updatedAt: now().toISOString(),
      updatedById: actorId,
    };
    await deps.gateway.write(next);
    return { view: await view(), changed, turnedOff: wasOn && !same };
  }

  /** The current details' id (null: none saved) — read before a test is sent, handed to recordTest after it. */
  async function detailsId(): Promise<string | null> {
    return (await stored())?.detailsId || null;
  }

  /** A passed test, for the details it was sent with (`forDetailsId`; left out: the current ones). */
  async function recordTest(ok: boolean, maskedTo: string, forDetailsId?: string | null): Promise<void> {
    const o = await opened();
    if (!o || 'unreadable' in o || !ok || !o.s.detailsId) return;
    if (forDetailsId !== undefined && forDetailsId !== o.s.detailsId) return; // the details changed while it was sent
    await deps.gateway.write({ ...o.s, testedDetailsId: o.s.detailsId, testedAt: now().toISOString(), testedTo: maskedTo });
  }

  async function setEnabled(on: boolean): Promise<SmsGatewayView> {
    const o = await opened();
    if (on) {
      if (!o || 'unreadable' in o) throw new ConflictError(SMS_CONFIG_WORDS.notConfigured, 'SMS_NOT_CONFIGURED');
      if (!testedNow(o.s)) throw new ConflictError(SMS_CONFIG_WORDS.notTested, 'SMS_NOT_TESTED');
    }
    if (o) await deps.gateway.write({ ...o.s, enabled: on });
    return view();
  }

  async function setWebhooks(list: { id: string; event: string; url: string; registeredAt?: string }[]): Promise<void> {
    const s = await stored();
    if (!s) return;
    const at = now().toISOString();
    await deps.gateway.write({ ...s, webhooks: list.map((w) => ({ id: w.id, event: w.event, url: w.url, registeredAt: w.registeredAt ?? at })) });
  }

  /** The gateway's sign-in, or null (not saved, or unreadable). */
  async function gatewayConfig(): Promise<GatewayConfig | null> {
    const o = await opened();
    if (!o || 'unreadable' in o) return null;
    return { serverUrl: o.s.serverUrl, username: o.s.username, password: o.password };
  }

  async function signingKey(): Promise<string | null> {
    const o = await opened();
    return o && !('unreadable' in o) ? o.signingKey : null;
  }

  /** The details passed a test with what is saved now (the backup phone is used only then). */
  async function usable(): Promise<boolean> {
    return (await view()).tested;
  }

  /** Remove the saved details (the backup phone, 12 Dec 2026). */
  async function clear(): Promise<void> {
    await deps.gateway.erase();
  }

  /** SMS go out: configured, tested with these details and switched on. */
  async function isOn(): Promise<boolean> {
    return (await view()).enabled;
  }

  async function reminders(): Promise<SmsReminderSettings> {
    const parsed = smsRemindersSchema.safeParse(await deps.reminders.read());
    return parsed.success ? parsed.data : { ...DEFAULT_SMS_REMINDERS, beforeMinutes: [...DEFAULT_SMS_REMINDERS.beforeMinutes] };
  }

  async function saveReminders(value: unknown): Promise<SmsReminderSettings> {
    const parsed = smsRemindersSchema.safeParse(value);
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ? `Reminder times: ${parsed.error.issues[0].message}` : 'Check the reminder times.');
    await deps.reminders.write(parsed.data);
    return parsed.data;
  }

  /** The countries SMS may go to (ISO codes, list order); Oman alone when nothing (or nothing usable) is saved. */
  async function allowedCountries(): Promise<string[]> {
    let raw = await deps.countries.read();
    // MariaDB keeps JSON as text: it may come back as a string.
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = null;
      }
    }
    const list = raw && typeof raw === 'object' && Array.isArray((raw as { countries?: unknown }).countries) ? ((raw as { countries: unknown[] }).countries.filter((c) => typeof c === 'string' && KNOWN_CODES.has(c)) as string[]) : [];
    return list.length ? inListOrder(list) : [...DEFAULT_SMS_COUNTRIES];
  }

  /** Save the allowed countries: at least one, each on the list. */
  async function saveAllowedCountries(value: unknown): Promise<string[]> {
    const parsed = smsCountriesSchema.safeParse(value);
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message === SMS_COUNTRY_WORDS.empty ? SMS_COUNTRY_WORDS.empty : 'Check the countries.');
    if (parsed.data.countries.some((c) => !KNOWN_CODES.has(c))) throw new ValidationError(SMS_COUNTRY_WORDS.unknown);
    const countries = inListOrder(parsed.data.countries);
    await deps.countries.write({ countries });
    return countries;
  }

  /** More SMS: "What sends an SMS" — one switch per kind and the approval reminder's hours. */
  async function kinds(): Promise<SmsKindSettings> {
    return readKindSettings(deps.kinds ? await deps.kinds.read() : null);
  }

  async function saveKinds(value: unknown): Promise<SmsKindSettings> {
    const parsed = smsKindSettingsSchema.safeParse(value);
    if (!parsed.success) throw new ValidationError('Check the SMS kinds.');
    if (!deps.kinds) throw new ValidationError('Check the SMS kinds.');
    // A page from before rule texts (16 Dec 2026) leaves "rule" out: it stays as it was.
    const saved: SmsKindSettings = { ...parsed.data, rule: parsed.data.rule ?? (await kinds()).rule };
    await deps.kinds.write(saved);
    return saved;
  }

  return { view, save, detailsId, recordTest, setEnabled, setWebhooks, gatewayConfig, signingKey, usable, clear, isOn, reminders, saveReminders, allowedCountries, saveAllowedCountries, kinds, saveKinds };
}

export type SmsConfig = ReturnType<typeof createSmsConfig>;
