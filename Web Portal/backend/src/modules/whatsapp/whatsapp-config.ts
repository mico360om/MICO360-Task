import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ConflictError, ValidationError } from '../../lib/http-errors';
import type { KeyValue } from '../backups/drive-connection';
import type { SecretBox } from '../settings/secret-box';
import type { WaCheckResult, WaCredentials, WaMetaTemplate } from './whatsapp-client';
import { DEFAULT_WA_KINDS, DEFAULT_WA_TEMPLATES, LATER_WA_KINDS, WA_KINDS, WA_TEMPLATE_KEYS, type WaKind, type WaKindSwitches, type WaTemplate, type WaTemplates } from './whatsapp-text';

/**
 * WhatsApp notifications (owner, 15 Dec 2026): System Settings → WhatsApp. The phone number ID, business account ID,
 * access token and (optional) app secret are kept in system_settings (`whatsapp.config`, never shown by the settings
 * API); the token and app secret sealed with the app's secret box like the SMS gateway password. The browser never gets
 * them back: it is told "Saved".
 *
 * As for SMS: WhatsApp can be switched on only after a successful test with the current details; changing a detail
 * switches it off and asks for a new test. The status chip: Not set up · Off · Working · Last error (a system error —
 * a refused token, a missing template, Meta not answering — newer than the last message that went).
 */

export const WHATSAPP_CONFIG_KEY = 'whatsapp.config';

export type WaStatus = 'NOT_SET_UP' | 'OFF' | 'WORKING' | 'ERROR';

interface Stored {
  phoneNumberId: string;
  businessAccountId: string;
  /** Sealed. */
  token: string;
  /** Sealed, or null. */
  appSecret: string | null;
  /** Meta's webhook subscribe check (random; shown to the administrator to paste at Meta). */
  verifyToken: string;
  enabled: boolean;
  detailsId: string;
  testedDetailsId: string | null;
  testedAt: string | null;
  testedTo: string | null;
  templates: WaTemplates;
  kinds: WaKindSwitches;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  /** 16 Dec 2026: the last Check connection and the last test, each for the details it was made with. */
  lastCheck: (WaCheckView & { detailsId: string }) | null;
  lastTest: (WaTestView & { detailsId: string }) | null;
  updatedAt: string;
  updatedById: string | null;
}

/** Check connection's answer as the page shows it (no token, ever). */
export interface WaCheckView {
  ok: boolean;
  at: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  templates: WaMetaTemplate[] | null;
  templatesReason: string | null;
  reason: string | null;
}

/** The last test message (passed or not), for the current details. */
export interface WaTestView {
  ok: boolean;
  at: string;
  to: string | null;
  reason: string | null;
}

export interface WhatsAppView {
  configured: boolean;
  phoneNumberId: string;
  businessAccountId: string;
  tokenSaved: boolean;
  appSecretSaved: boolean;
  verifyToken: string | null;
  webhookUrl: string;
  enabled: boolean;
  tested: boolean;
  testedAt: string | null;
  testedTo: string | null;
  templates: WaTemplates;
  kinds: WaKindSwitches;
  status: WaStatus;
  lastOkAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  /** Set when the saved token can't be read on this server. */
  problem: string | null;
  /** The last Check connection with the current details, or null. */
  check: WaCheckView | null;
  /** The last test with the current details (also a failed one), or null. */
  lastTest: WaTestView | null;
}

export interface WaDetailsInput {
  phoneNumberId: string;
  businessAccountId: string;
  /** Left out: keep the saved one. */
  token?: string;
  /** Left out: keep; null: remove. */
  appSecret?: string | null;
}

export const WA_CONFIG_WORDS = {
  phoneNumberId: 'Enter the Phone number ID from Meta (only digits).',
  businessAccountId: 'Enter the WhatsApp Business account ID from Meta (only digits).',
  token: 'Enter the access token from Meta.',
  appSecret: 'Enter the app secret, or remove it.',
  notTested: 'Send a test message with these details first. WhatsApp can be switched on once a test went.',
  notConfigured: 'Save the WhatsApp details first.',
  unreadable: 'The saved access token can’t be read on this server (its secret key changed). Enter the token again.',
  templates: 'Check the templates: names use small letters, numbers and _ ; languages look like en or en_US.',
  kinds: 'Check the WhatsApp kinds.',
} as const;

const ID = /^\d{5,30}$/;
const templateSchema = z.object({ name: z.string().max(512).regex(/^[a-z0-9_]*$/), language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/) }).strict();
const templatesSchema = z.object(Object.fromEntries(WA_TEMPLATE_KEYS.map((k) => [k, templateSchema])) as Record<string, typeof templateSchema>).strict();
const kindsSchema = z.object(Object.fromEntries(WA_KINDS.map((k) => [k, z.boolean()])) as Record<string, z.ZodBoolean>).strict();

function readJson(raw: unknown): unknown {
  // MariaDB keeps JSON as text: it may come back as a string.
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function readTemplates(raw: unknown): WaTemplates {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_WA_TEMPLATES };
  for (const k of WA_TEMPLATE_KEYS) {
    const p = templateSchema.safeParse(o[k]);
    if (p.success) out[k] = p.data;
  }
  return out;
}

/** A kept check or test without its details id (the page doesn't need it). */
function stripId<T extends { detailsId: string }>(x: T): Omit<T, 'detailsId'> {
  const { detailsId: _id, ...rest } = x;
  void _id;
  return rest;
}

function readKinds(raw: unknown): WaKindSwitches {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(WA_KINDS.map((k) => [k, typeof o[k] === 'boolean' ? o[k] : DEFAULT_WA_KINDS[k]])) as WaKindSwitches;
}

export interface WhatsAppConfigDeps {
  kv: KeyValue;
  box: SecretBox;
  /** API_BASE_URL/api/v1/whatsapp/webhook */
  webhookUrl: string;
  now?: () => Date;
}

export function createWhatsAppConfig(deps: WhatsAppConfigDeps) {
  const now = deps.now ?? (() => new Date());

  async function stored(): Promise<Stored | null> {
    const raw = readJson(await deps.kv.read()) as Partial<Stored> | null | undefined;
    if (!raw || typeof raw !== 'object' || typeof raw.phoneNumberId !== 'string' || typeof raw.token !== 'string') return null;
    return {
      phoneNumberId: raw.phoneNumberId,
      businessAccountId: raw.businessAccountId ?? '',
      token: raw.token,
      appSecret: raw.appSecret ?? null,
      verifyToken: raw.verifyToken ?? '',
      enabled: raw.enabled === true,
      detailsId: raw.detailsId ?? '',
      testedDetailsId: raw.testedDetailsId ?? null,
      testedAt: raw.testedAt ?? null,
      testedTo: raw.testedTo ?? null,
      templates: readTemplates(raw.templates),
      kinds: readKinds(raw.kinds),
      lastOkAt: raw.lastOkAt ?? null,
      lastErrorAt: raw.lastErrorAt ?? null,
      lastError: raw.lastError ?? null,
      lastCheck: raw.lastCheck && typeof raw.lastCheck === 'object' ? raw.lastCheck : null,
      lastTest: raw.lastTest && typeof raw.lastTest === 'object' ? raw.lastTest : null,
      updatedAt: raw.updatedAt ?? now().toISOString(),
      updatedById: raw.updatedById ?? null,
    };
  }

  async function opened(): Promise<{ s: Stored; token: string; appSecret: string | null } | { s: Stored; unreadable: true } | null> {
    const s = await stored();
    if (!s) return null;
    try {
      return { s, token: deps.box.decrypt(s.token), appSecret: s.appSecret ? deps.box.decrypt(s.appSecret) : null };
    } catch {
      return { s, unreadable: true };
    }
  }

  const testedNow = (s: Stored) => !!s.detailsId && s.testedDetailsId === s.detailsId;

  function statusOf(s: Stored, on: boolean): WaStatus {
    if (!on) return 'OFF';
    if (s.lastErrorAt && (!s.lastOkAt || Date.parse(s.lastErrorAt) > Date.parse(s.lastOkAt))) return 'ERROR';
    return 'WORKING';
  }

  async function view(): Promise<WhatsAppView> {
    const o = await opened();
    if (!o) {
      return {
        configured: false, phoneNumberId: '', businessAccountId: '', tokenSaved: false, appSecretSaved: false, verifyToken: null, webhookUrl: deps.webhookUrl,
        enabled: false, tested: false, testedAt: null, testedTo: null, templates: { ...DEFAULT_WA_TEMPLATES }, kinds: { ...DEFAULT_WA_KINDS },
        status: 'NOT_SET_UP', lastOkAt: null, lastError: null, lastErrorAt: null, problem: null, check: null, lastTest: null,
      };
    }
    const unreadable = 'unreadable' in o;
    const tested = !unreadable && testedNow(o.s);
    const enabled = !unreadable && tested && o.s.enabled;
    return {
      configured: !unreadable,
      phoneNumberId: o.s.phoneNumberId,
      businessAccountId: o.s.businessAccountId,
      tokenSaved: !unreadable,
      appSecretSaved: !unreadable && !!o.s.appSecret,
      verifyToken: o.s.verifyToken || null,
      webhookUrl: deps.webhookUrl,
      enabled,
      tested,
      testedAt: tested ? o.s.testedAt : null,
      testedTo: tested ? o.s.testedTo : null,
      templates: o.s.templates,
      kinds: o.s.kinds,
      status: unreadable ? 'NOT_SET_UP' : statusOf(o.s, enabled),
      lastOkAt: o.s.lastOkAt,
      lastError: o.s.lastError,
      lastErrorAt: o.s.lastErrorAt,
      problem: unreadable ? WA_CONFIG_WORDS.unreadable : null,
      check: !unreadable && o.s.lastCheck && o.s.lastCheck.detailsId === o.s.detailsId ? stripId(o.s.lastCheck) : null,
      lastTest: !unreadable && o.s.lastTest && o.s.lastTest.detailsId === o.s.detailsId ? stripId(o.s.lastTest) : null,
    };
  }

  /** Save the details; any change switches WhatsApp off and clears the test. `changed`: the fields that changed (no values). */
  async function save(input: WaDetailsInput, actorId: string | null): Promise<{ view: WhatsAppView; changed: string[]; turnedOff: boolean }> {
    const phoneNumberId = (input.phoneNumberId ?? '').trim();
    if (!ID.test(phoneNumberId)) throw new ValidationError(WA_CONFIG_WORDS.phoneNumberId);
    const businessAccountId = (input.businessAccountId ?? '').trim();
    if (!ID.test(businessAccountId)) throw new ValidationError(WA_CONFIG_WORDS.businessAccountId);
    if (input.token !== undefined && (input.token.trim().length < 20 || input.token.length > 2000 || /\s/.test(input.token.trim()))) throw new ValidationError(WA_CONFIG_WORDS.token);
    if (input.appSecret !== undefined && input.appSecret !== null && (!/^[A-Za-z0-9]{8,200}$/.test(input.appSecret.trim()))) throw new ValidationError(WA_CONFIG_WORDS.appSecret);

    const o = await opened();
    const readable = o && !('unreadable' in o) ? o : null;
    const token = input.token?.trim() ?? readable?.token;
    if (!token) throw new ValidationError(WA_CONFIG_WORDS.token);
    const appSecret = input.appSecret !== undefined ? (input.appSecret === null ? null : input.appSecret.trim()) : (readable?.appSecret ?? null);

    const changed: string[] = [];
    if (!readable || readable.s.phoneNumberId !== phoneNumberId) changed.push('phoneNumberId');
    if (!readable || readable.s.businessAccountId !== businessAccountId) changed.push('businessAccountId');
    if (!readable || readable.token !== token) changed.push('token');
    if ((readable?.appSecret ?? null) !== appSecret) changed.push('appSecret');
    // The app secret only checks delivery reports: changing it needs no new test.
    const sending = changed.filter((c) => c !== 'appSecret');
    const same = !!readable && sending.length === 0;
    const wasOn = !!readable && readable.s.enabled && testedNow(readable.s);
    const prev = o?.s;
    const next: Stored = {
      phoneNumberId,
      businessAccountId,
      token: deps.box.encrypt(token),
      appSecret: appSecret ? deps.box.encrypt(appSecret) : null,
      verifyToken: prev?.verifyToken || randomBytes(18).toString('base64url'),
      enabled: same ? (prev?.enabled ?? false) : false,
      detailsId: same && prev?.detailsId ? prev.detailsId : randomUUID(),
      testedDetailsId: same ? (prev?.testedDetailsId ?? null) : null,
      testedAt: same ? (prev?.testedAt ?? null) : null,
      testedTo: same ? (prev?.testedTo ?? null) : null,
      templates: prev?.templates ?? { ...DEFAULT_WA_TEMPLATES },
      kinds: prev?.kinds ?? { ...DEFAULT_WA_KINDS },
      lastOkAt: same ? (prev?.lastOkAt ?? null) : null,
      lastErrorAt: same ? (prev?.lastErrorAt ?? null) : null,
      lastError: same ? (prev?.lastError ?? null) : null,
      lastCheck: same ? (prev?.lastCheck ?? null) : null,
      lastTest: same ? (prev?.lastTest ?? null) : null,
      updatedAt: now().toISOString(),
      updatedById: actorId,
    };
    await deps.kv.write(next);
    return { view: await view(), changed, turnedOff: wasOn && !same };
  }

  async function detailsId(): Promise<string | null> {
    return (await stored())?.detailsId || null;
  }

  /** A test's result, for the details it was sent with: a passed one allows switching on; a failed one is shown. */
  async function recordTest(ok: boolean, maskedTo: string, forDetailsId: string | null, reason: string | null = null): Promise<void> {
    const s = await stored();
    if (!s || !s.detailsId || forDetailsId !== s.detailsId) return;
    const at = now().toISOString();
    const lastTest = { ok, at, to: maskedTo, reason: ok ? null : (reason ?? 'unknown error').slice(0, 300), detailsId: s.detailsId };
    await deps.kv.write(ok ? { ...s, testedDetailsId: s.detailsId, testedAt: at, testedTo: maskedTo, lastTest } : { ...s, lastTest });
  }

  /** Check connection's answer, for the details it was made with (dropped when they changed meanwhile). */
  async function recordCheck(r: WaCheckResult, forDetailsId: string | null): Promise<WaCheckView | null> {
    const s = await stored();
    if (!s || !s.detailsId || forDetailsId !== s.detailsId) return null;
    const check: WaCheckView = r.ok
      ? { ok: true, at: now().toISOString(), displayPhoneNumber: r.displayPhoneNumber, verifiedName: r.verifiedName, qualityRating: r.qualityRating, templates: r.templates, templatesReason: r.templatesReason, reason: null }
      : { ok: false, at: now().toISOString(), displayPhoneNumber: null, verifiedName: null, qualityRating: null, templates: null, templatesReason: null, reason: r.reason.slice(0, 300) };
    await deps.kv.write({ ...s, lastCheck: { ...check, detailsId: s.detailsId } });
    return check;
  }

  /**
   * How the last message went (the status chip): a success, or a system error. A person's number not being on WhatsApp
   * isn't recorded. Written only when the state changes (not on every message).
   */
  async function recordResult(r: { ok: true } | { ok: false; reason: string }): Promise<void> {
    const s = await stored();
    if (!s) return;
    const at = now().toISOString();
    if (r.ok) {
      const erroring = !!s.lastErrorAt && (!s.lastOkAt || Date.parse(s.lastErrorAt) > Date.parse(s.lastOkAt));
      // A success is written once an hour at most while things work.
      if (!erroring && s.lastOkAt && now().getTime() - Date.parse(s.lastOkAt) < 3_600_000) return;
      await deps.kv.write({ ...s, lastOkAt: at });
      return;
    }
    if (s.lastError === r.reason && s.lastErrorAt && (!s.lastOkAt || Date.parse(s.lastErrorAt) > Date.parse(s.lastOkAt))) return;
    await deps.kv.write({ ...s, lastErrorAt: at, lastError: r.reason.slice(0, 300) });
  }

  async function setEnabled(on: boolean): Promise<WhatsAppView> {
    const o = await opened();
    if (on) {
      if (!o || 'unreadable' in o) throw new ConflictError(WA_CONFIG_WORDS.notConfigured, 'WHATSAPP_NOT_CONFIGURED');
      if (!testedNow(o.s)) throw new ConflictError(WA_CONFIG_WORDS.notTested, 'WHATSAPP_NOT_TESTED');
    }
    if (o) await deps.kv.write({ ...o.s, enabled: on });
    return view();
  }

  /** A page from before a later kind existed leaves it out: it keeps its saved value. */
  function withLater<T>(value: unknown, saved: Partial<Record<string, T>> | undefined, defaults: Record<string, T>): unknown {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const o = { ...(value as Record<string, unknown>) };
    for (const k of LATER_WA_KINDS) if (o[k] === undefined) o[k] = saved?.[k] ?? defaults[k];
    return o;
  }

  async function saveTemplates(value: unknown): Promise<WhatsAppView> {
    const p = templatesSchema.safeParse(withLater(value, (await stored())?.templates, DEFAULT_WA_TEMPLATES));
    if (!p.success) throw new ValidationError(WA_CONFIG_WORDS.templates);
    const t = p.data as WaTemplates;
    // Only the sign-in code may have no template (then codes never go by WhatsApp).
    if (WA_TEMPLATE_KEYS.some((k) => k !== 'signIn' && !t[k].name)) throw new ValidationError(WA_CONFIG_WORDS.templates);
    const s = await stored();
    if (!s) throw new ConflictError(WA_CONFIG_WORDS.notConfigured, 'WHATSAPP_NOT_CONFIGURED');
    await deps.kv.write({ ...s, templates: t });
    return view();
  }

  async function saveKinds(value: unknown): Promise<WhatsAppView> {
    const p = kindsSchema.safeParse(withLater(value, (await stored())?.kinds, DEFAULT_WA_KINDS));
    if (!p.success) throw new ValidationError(WA_CONFIG_WORDS.kinds);
    const s = await stored();
    if (!s) throw new ConflictError(WA_CONFIG_WORDS.notConfigured, 'WHATSAPP_NOT_CONFIGURED');
    await deps.kv.write({ ...s, kinds: p.data as WaKindSwitches });
    return view();
  }

  /** The credentials, or null (not saved, or unreadable). */
  async function credentials(): Promise<WaCredentials | null> {
    const o = await opened();
    return o && !('unreadable' in o) ? { phoneNumberId: o.s.phoneNumberId, token: o.token } : null;
  }

  /** The credentials and business account ID (Check connection), or null. */
  async function checkCredentials(): Promise<(WaCredentials & { businessAccountId: string }) | null> {
    const o = await opened();
    return o && !('unreadable' in o) ? { phoneNumberId: o.s.phoneNumberId, businessAccountId: o.s.businessAccountId, token: o.token } : null;
  }

  async function appSecret(): Promise<string | null> {
    const o = await opened();
    return o && !('unreadable' in o) ? o.appSecret : null;
  }

  async function verifyToken(): Promise<string | null> {
    return (await stored())?.verifyToken || null;
  }

  /** WhatsApp messages go out: saved, tested with these details and switched on. */
  async function isOn(): Promise<boolean> {
    return (await view()).enabled;
  }

  /** The template for this kind, while WhatsApp is on, the kind is switched on and its template is named (else null). */
  async function templateFor(kind: WaKind): Promise<WaTemplate | null> {
    const v = await view();
    if (!v.enabled || !v.kinds[kind] || !v.templates[kind].name) return null;
    return v.templates[kind];
  }

  /** The administrator's WhatsApp switch for a kind (planning: a kind is planned while SMS or WhatsApp wants it). */
  async function kindOn(kind: WaKind): Promise<boolean> {
    return (await templateFor(kind)) !== null;
  }

  async function testTemplate(): Promise<WaTemplate> {
    return (await stored())?.templates.test ?? DEFAULT_WA_TEMPLATES.test;
  }

  return { view, save, detailsId, recordTest, recordCheck, checkCredentials, recordResult, setEnabled, saveTemplates, saveKinds, credentials, appSecret, verifyToken, isOn, templateFor, kindOn, testTemplate };
}

export type WhatsAppConfig = ReturnType<typeof createWhatsAppConfig>;
