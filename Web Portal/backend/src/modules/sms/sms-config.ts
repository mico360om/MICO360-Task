import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ConflictError, ValidationError } from '../../lib/http-errors';
import type { KeyValue } from '../backups/drive-connection';
import type { SecretBox } from '../settings/secret-box';
import type { GatewayConfig } from './gateway-client';

/**
 * SMS alerts: System Settings → SMS. The gateway's address, username, password and (optional) webhook signing key are
 * kept in system_settings (`sms.gateway`, never shown by the settings API), the password and key sealed with the app's
 * secret box like the Google Drive backup connection. The browser never gets them back: it is told "Saved".
 *
 * Owner: "SMS on" can be switched on only after a successful test SMS with the current details; changing any detail
 * switches SMS off and asks for a new test. The test is tied to a fingerprint of the details.
 */

export const SMS_GATEWAY_KEY = 'sms.gateway';
export const SMS_REMINDERS_KEY = 'sms.reminders';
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
  testedFingerprint: string | null;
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

export interface SmsDetailsInput {
  serverUrl: string;
  username: string;
  /** Left out: keep the saved one. */
  password?: string;
  /** Left out: keep; null: remove. */
  signingKey?: string | null;
}

const cleanUrl = (u: string) => u.trim().replace(/\/+$/, '');

function validUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function fingerprint(d: { serverUrl: string; username: string; password: string; signingKey: string | null }): string {
  return createHash('sha256').update(JSON.stringify([cleanUrl(d.serverUrl), d.username, d.password, d.signingKey ?? ''])).digest('hex');
}

export interface SmsConfigDeps {
  gateway: KeyValue;
  reminders: KeyValue;
  box: SecretBox;
  /** API_BASE_URL/api/v1/sms/webhook. */
  webhookUrl: string;
  now?: () => Date;
}

export function createSmsConfig(deps: SmsConfigDeps) {
  const now = deps.now ?? (() => new Date());

  async function stored(): Promise<Stored | null> {
    const raw = (await deps.gateway.read()) as Stored | null | undefined;
    return raw && typeof raw === 'object' && typeof raw.serverUrl === 'string' ? { ...raw, webhooks: raw.webhooks ?? [] } : null;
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

  const fpOf = (o: { s: Stored; password: string; signingKey: string | null }) => fingerprint({ serverUrl: o.s.serverUrl, username: o.s.username, password: o.password, signingKey: o.signingKey });

  async function view(): Promise<SmsGatewayView> {
    const o = await opened();
    const base = { webhookUrl: deps.webhookUrl, cloudServerUrl: CLOUD_SERVER_URL };
    if (!o) {
      return { ...base, configured: false, serverUrl: CLOUD_SERVER_URL, username: '', passwordSaved: false, signingKeySaved: false, enabled: false, tested: false, testedAt: null, testedTo: null, webhooks: [], updatedAt: null, problem: null };
    }
    const unreadable = 'unreadable' in o;
    const tested = !unreadable && o.s.testedFingerprint === fpOf(o);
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

    const before = readable ? fpOf(readable) : null;
    const after = fingerprint({ serverUrl, username, password, signingKey });
    const same = before === after;
    const wasOn = !!readable && readable.s.enabled && readable.s.testedFingerprint === before;
    const next: Stored = {
      serverUrl,
      username,
      password: deps.box.encrypt(password),
      signingKey: signingKey ? deps.box.encrypt(signingKey) : null,
      enabled: same ? (o?.s.enabled ?? false) : false,
      testedFingerprint: same ? (o?.s.testedFingerprint ?? null) : null,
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

  async function recordTest(ok: boolean, maskedTo: string): Promise<void> {
    const o = await opened();
    if (!o || 'unreadable' in o || !ok) return;
    await deps.gateway.write({ ...o.s, testedFingerprint: fpOf(o), testedAt: now().toISOString(), testedTo: maskedTo });
  }

  async function setEnabled(on: boolean): Promise<SmsGatewayView> {
    const o = await opened();
    if (on) {
      if (!o || 'unreadable' in o) throw new ConflictError(SMS_CONFIG_WORDS.notConfigured, 'SMS_NOT_CONFIGURED');
      if (o.s.testedFingerprint !== fpOf(o)) throw new ConflictError(SMS_CONFIG_WORDS.notTested, 'SMS_NOT_TESTED');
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

  return { view, save, recordTest, setEnabled, setWebhooks, gatewayConfig, signingKey, isOn, reminders, saveReminders };
}

export type SmsConfig = ReturnType<typeof createSmsConfig>;
