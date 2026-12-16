import type { ApiClient } from '../lib/api-client';

/**
 * WhatsApp notifications (owner, 15 Dec 2026: "Urgent alerts by WhatsApp as well as SMS"), through Meta's official
 * WhatsApp Business Cloud API with approved message templates. System Settings → WhatsApp (administrators).
 */

/** The message groups, the same as SMS's. */
export type WaKind = 'superUrgent' | 'meeting' | 'approval' | 'urgentOverdue' | 'system' | 'signIn' | 'rule';
/** Templates also name the test message (`hello_world` until changed). */
export type WaTemplateKey = WaKind | 'test';

/** Not set up (no details) · Off · Working (on, last send fine) · Last error (on, a system-level error is the newest). */
export type WaStatus = 'NOT_SET_UP' | 'OFF' | 'WORKING' | 'ERROR';

export interface WaTemplate {
  name: string;
  language: string;
}

export type WaTemplates = Record<WaTemplateKey, WaTemplate>;
export type WaKinds = Record<WaKind, boolean>;

/** System Settings → WhatsApp as the server shows it (never the access token or the app secret: only "Saved"). */
export interface WhatsAppView {
  configured: boolean;
  phoneNumberId: string;
  businessAccountId: string;
  tokenSaved: boolean;
  appSecretSaved: boolean;
  /** Random, made on the first save: Meta's webhook "Verify token". */
  verifyToken: string | null;
  /** Meta's webhook "Callback URL": API_BASE_URL/api/v1/whatsapp/webhook. */
  webhookUrl: string;
  enabled: boolean;
  /** The current details passed a test. */
  tested: boolean;
  testedAt: string | null;
  testedTo: string | null;
  templates: WaTemplates;
  kinds: WaKinds;
  status: WaStatus;
  lastOkAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  problem: string | null;
  /** 16 Dec 2026: the last Check connection with the current details (null: not checked since they changed). */
  check: WaCheck | null;
  /** The last test with the current details, passed or not (null: none yet). */
  lastTest: WaLastTest | null;
}

/** A template as Meta lists it. */
export interface WaMetaTemplate {
  name: string;
  language: string;
  /** Meta's words: APPROVED, PENDING, REJECTED, PAUSED, DISABLED… */
  status: string;
  category: string;
}

/** Check connection: what Meta said about the phone number and the templates (never the token). */
export interface WaCheck {
  ok: boolean;
  at: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  /** GREEN · YELLOW · RED · UNKNOWN */
  qualityRating: string | null;
  /** null: couldn't be read (templatesReason says why). */
  templates: WaMetaTemplate[] | null;
  templatesReason: string | null;
  /** Why the check failed. */
  reason: string | null;
}

export interface WaLastTest {
  ok: boolean;
  at: string;
  to: string | null;
  reason: string | null;
}

/** A template's last real send (a message that went, or failed). */
export interface WaLastSend {
  ok: boolean;
  at: string;
  reason: string | null;
}

export interface WaRecentMessage {
  id: string;
  kind: string;
  template: WaTemplateKey | null;
  status: string;
  reason: string | null;
  /** Masked. */
  phone: string;
  userId: string | null;
  userName: string | null;
  taskId: string | null;
  at: string;
}

export interface WhatsAppRecent {
  messages: WaRecentMessage[];
  templates: Record<WaTemplateKey, WaLastSend | null>;
}

export interface WhatsAppDetailsInput {
  phoneNumberId: string;
  businessAccountId: string;
  /** Left out: keep the saved one. */
  token?: string;
  /** Left out: keep; null: remove. */
  appSecret?: string | null;
}

export interface WhatsAppTestResult {
  ok: boolean;
  reason: string | null;
  to: string | null;
  message: string | null;
  view: WhatsAppView;
}

export interface WaUsageCounts {
  accepted: number;
  delivered: number;
  failed: number;
  blocked: number;
}

export interface WhatsAppUsage {
  today: WaUsageCounts;
  thisMonth: WaUsageCounts;
  lastMonth: WaUsageCounts;
  /** 16 Dec 2026: the last 30 days; `fallback`: failed WhatsApp messages that went by SMS instead. */
  last30Days?: WaUsageCounts & { fallback: number };
}

export function whatsappApi(client: ApiClient) {
  return {
    config: () => client.get<{ data: WhatsAppView }>('/whatsapp/config').then((r) => r.data),
    saveConfig: (input: WhatsAppDetailsInput) => client.put<{ data: WhatsAppView; meta: { changed: string[]; turnedOff: boolean } }>('/whatsapp/config', input),
    setEnabled: (enabled: boolean) => client.put<{ data: WhatsAppView }>('/whatsapp/config/enabled', { enabled }).then((r) => r.data),
    saveTemplates: (templates: WaTemplates) => client.put<{ data: WhatsAppView }>('/whatsapp/templates', templates).then((r) => r.data),
    saveKinds: (kinds: WaKinds) => client.put<{ data: WhatsAppView }>('/whatsapp/kinds', kinds).then((r) => r.data),
    /** The test template to the administrator's own mobile number (Settings → Notifications). */
    test: () => client.post<{ data: WhatsAppTestResult }>('/whatsapp/config/test', {}).then((r) => r.data),
    /** Check connection: Meta reads back the phone number and the templates (nothing is sent). */
    check: () => client.post<{ data: { check: WaCheck | null; view: WhatsAppView } }>('/whatsapp/config/check', {}).then((r) => r.data),
    recent: () => client.get<{ data: WhatsAppRecent }>('/whatsapp/recent').then((r) => r.data),
    usage: () => client.get<{ data: WhatsAppUsage }>('/whatsapp/usage').then((r) => r.data),
  };
}
