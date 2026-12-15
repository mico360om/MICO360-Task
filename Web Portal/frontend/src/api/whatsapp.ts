import type { ApiClient } from '../lib/api-client';

/**
 * WhatsApp notifications (owner, 15 Dec 2026: "Urgent alerts by WhatsApp as well as SMS"), through Meta's official
 * WhatsApp Business Cloud API with approved message templates. System Settings → WhatsApp (administrators).
 */

/** The message groups, the same as SMS's. */
export type WaKind = 'superUrgent' | 'meeting' | 'approval' | 'urgentOverdue' | 'system' | 'signIn';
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
    usage: () => client.get<{ data: WhatsAppUsage }>('/whatsapp/usage').then((r) => r.data),
  };
}
