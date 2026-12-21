import type { ApiClient } from '../lib/api-client';

/** SMS alerts for Super Urgent tasks (11 Dec 2026), through Android SMS Gateway. */
export interface SmsWebhook {
  id: string;
  event: string;
  url: string;
  registeredAt: string;
}

/** System Settings → SMS: the gateway details as the server shows them (never the password or signing key). */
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
  webhooks: SmsWebhook[];
  webhookUrl: string;
  cloudServerUrl: string;
  updatedAt: string | null;
  problem: string | null;
}

export interface SmsDetailsInput {
  serverUrl: string;
  username: string;
  /** Left out: keep the saved one. */
  password?: string;
  /** Left out: keep; null: remove. */
  signingKey?: string | null;
}

export interface SmsReminderSettings {
  /** Minutes before the due moment, longest first. */
  beforeMinutes: number[];
  /** HH:MM, company time. */
  overdueAt: string;
  overdueMax: number;
}

/** BLOCKED: not sent — the number's country isn't in Allowed countries. */
export type SmsStatus = 'WAITING' | 'HELD' | 'SENDING' | 'SENT' | 'DELIVERED' | 'FAILED' | 'CANCELLED' | 'BLOCKED';
export type SmsKind = 'ASSIGNED' | 'BECAME' | 'BEFORE' | 'OVERDUE' | 'TEST' | 'MEETING' | 'SIGNIN' | 'APPROVAL' | 'URGENT_OVERDUE' | 'SYSTEM' | 'RULE' | 'REMIND';

/** More SMS (owner, 12 Dec 2026): System Settings → SMS → "What sends an SMS". */
export interface SmsKindSettings {
  meeting: boolean;
  signIn: boolean;
  approval: boolean;
  urgentOverdue: boolean;
  system: boolean;
  /** Automatic rules (16 Dec 2026): texts sent by a rule's "Send SMS / WhatsApp" action. */
  rule: boolean;
  approvalHours: 4 | 8 | 24 | 48;
}

/** A person's own switch per new kind (on unless they turn it off; system alerts: administrators only). */
export interface SmsPersonKinds {
  smsMeeting: boolean;
  smsApproval: boolean;
  smsUrgentOverdue: boolean;
  smsSystem: boolean;
  /** Texts from automatic rules (16 Dec 2026). */
  smsRule: boolean;
}

/** WhatsApp notifications (15 Dec 2026): one outbox; null = not sent yet (the person's choice decides when it goes). */
export type SmsChannel = 'SMS' | 'WHATSAPP';

export interface SmsLogRow {
  id: string;
  kind: SmsKind;
  /** How it went: by SMS or WhatsApp; null while not sent yet. Older servers leave it out. */
  channel?: SmsChannel | null;
  beforeMinutes: number | null;
  dueDay: string | null;
  /** Masked: "+968 ••••4567". */
  phone: string;
  userId: string | null;
  userName: string | null;
  taskId: string | null;
  taskKey: string | null;
  taskTitle: string | null;
  /** The exact text sent (kept forever, owner 12 Dec 2026). */
  text: string;
  status: SmsStatus;
  reason: string | null;
  attempts: number;
  createdAt: string;
  nextAttemptAt: string | null;
  acceptedAt: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
  cancelledAt: string | null;
  /** The gateway that sent it (its id) and its name when it sent it (several gateways, 12 Dec 2026). */
  gateway?: string | null;
  gatewayName?: string | null;
  /** 12 Dec 2026: not delivered — when the managers were told, how many, and when the person was emailed. */
  notDeliveredAt?: string | null;
  managersTold?: number | null;
  emailSentAt?: string | null;
}

/** Is a gateway phone online? (12 Dec 2026) online null: not checked yet. */
export interface SmsGatewayHealth {
  online: boolean | null;
  since: string | null;
  lastSeen: string | null;
  reason: string | null;
  checkedAt: string | null;
}

/** One gateway's status (several gateways, 12 Dec 2026). */
export interface SmsGatewayHealthItem extends SmsGatewayHealth {
  id: string;
  name: string;
  isDefault: boolean;
  usable: boolean;
}

/** System Settings → SMS → Gateways: one gateway (never its password or signing key). */
export interface SmsGatewayItem extends SmsGatewayView {
  id: string;
  name: string;
  order: number;
  isDefault: boolean;
  active: boolean;
  health: SmsGatewayHealthItem | null;
}

export interface SmsHealthView {
  /** Every switched-on saved gateway, the Default first. */
  gateways: SmsGatewayHealthItem[];
  /** The Default's. */
  main: SmsGatewayHealth;
  /** Messages accepted but not sent by the phone for over 15 minutes. */
  stuck: number;
  checkedAt: string | null;
}

/** SMS usage (12 Dec 2026): given to the gateway (accepted) and, beside it, delivered, failed and not sent. */
export interface SmsUsageCounts {
  accepted: number;
  delivered: number;
  failed: number;
  blocked: number;
}
export interface SmsUsageLine extends SmsUsageCounts {
  key: string;
  name: string;
}
export interface SmsUsage {
  totals: { today: SmsUsageCounts; thisMonth: SmsUsageCounts; lastMonth: SmsUsageCounts };
  month: string;
  byDay: (SmsUsageCounts & { day: string })[];
  byPerson: SmsUsageLine[];
  byProject: SmsUsageLine[];
}

export interface SmsLogQuery {
  status?: SmsStatus[];
  kind?: SmsKind[];
  from?: string;
  to?: string;
  userId?: string;
  task?: string;
  /** WhatsApp notifications (15 Dec 2026): only SMS or only WhatsApp messages. */
  channel?: SmsChannel;
  page?: number;
}

export interface SmsPersonSettings {
  smsPhone: string | null;
  smsUrgent: boolean;
  /** Set when SMS can't go to the saved number's country ("SMS is only sent to numbers in: Oman. …"). */
  countryNote?: string | null;
  kinds?: SmsPersonKinds;
  /** WhatsApp (15 Dec 2026): how urgent alerts go — SMS, WhatsApp or both (smsUrgent false = off). */
  urgentChannel?: UrgentChannel;
  /** WhatsApp chosen: if WhatsApp doesn't work, send an SMS instead. */
  whatsappFallback?: boolean;
  /** WhatsApp alerts are on: the person may choose it (their own page only). */
  whatsappAvailable?: boolean;
  /** My settings v2 (Dec 2026): SMS go out on this site (their own page only). */
  smsAvailable?: boolean;
  /** …and the extra kinds the administrator turned on (their own page only). */
  kindsOn?: { meeting: boolean; approval: boolean; urgentOverdue: boolean; rule?: boolean };
}

/** WhatsApp notifications (15 Dec 2026): the channel a person's urgent alerts go by. */
export type UrgentChannel = 'SMS' | 'WHATSAPP' | 'BOTH';

export interface SmsPersonInput {
  smsPhone: string | null;
  smsUrgent: boolean;
  /** The country's dialling code the number was typed for ("968"); a number starting with + or 00 says its own. */
  dial?: string;
  /** Their own page only: the switch per new kind. */
  kinds?: SmsPersonKinds;
  /** Their own page, while WhatsApp is on: SMS, WhatsApp or both. */
  urgentChannel?: UrgentChannel;
  whatsappFallback?: boolean;
}

function smsLogParams(q: SmsLogQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.status?.length) p.set('status', q.status.join(','));
  if (q.kind?.length) p.set('kind', q.kind.join(','));
  if (q.from) p.set('from', q.from);
  if (q.to) p.set('to', q.to);
  if (q.userId) p.set('userId', q.userId);
  if (q.task?.trim()) p.set('task', q.task.trim());
  if (q.channel) p.set('channel', q.channel);
  if (q.page && q.page > 1) p.set('page', String(q.page));
  return p;
}

export function smsLogPath(q: SmsLogQuery): string {
  const s = smsLogParams(q).toString();
  return s ? `/sms/log?${s}` : '/sms/log';
}

/** Export to Excel: the log with the same filters (every page). */
export function smsLogExportPath(q: SmsLogQuery): string {
  const s = smsLogParams({ ...q, page: undefined }).toString();
  return s ? `/sms/log/export.xlsx?${s}` : '/sms/log/export.xlsx';
}

export function smsApi(client: ApiClient) {
  return {
    config: () => client.get<{ data: SmsGatewayView }>('/sms/config').then((r) => r.data),
    saveConfig: (input: SmsDetailsInput) => client.put<{ data: SmsGatewayView; meta: { changed: string[]; turnedOff: boolean } }>('/sms/config', input),
    test: (phone: string, dial?: string) =>
      client.post<{ data: { ok: boolean; reason: string | null; to: string; id: string; ownNumber?: boolean; message?: string | null; view: SmsGatewayView } }>('/sms/config/test', dial ? { phone, dial } : { phone }).then((r) => r.data),
    setEnabled: (enabled: boolean) => client.put<{ data: SmsGatewayView }>('/sms/config/enabled', { enabled }).then((r) => r.data),
    registerWebhooks: () => client.post<{ data: SmsGatewayView }>('/sms/config/webhooks').then((r) => r.data),
    // Several gateways (owner, 12 Dec 2026): up to 5, one Default, the rest backups in order.
    gateways: () => client.get<{ data: SmsGatewayItem[] }>('/sms/gateways').then((r) => r.data),
    addGateway: (input: SmsDetailsInput & { name: string }) => client.post<{ data: SmsGatewayItem }>('/sms/gateways', input).then((r) => r.data),
    editGateway: (id: string, input: Partial<SmsDetailsInput> & { name?: string }) =>
      client.put<{ data: SmsGatewayItem; meta: { changed: string[]; turnedOff: boolean } }>(`/sms/gateways/${encodeURIComponent(id)}`, input),
    setGatewayActive: (id: string, active: boolean) => client.put<{ data: SmsGatewayItem[] }>(`/sms/gateways/${encodeURIComponent(id)}/active`, { active }).then((r) => r.data),
    makeDefault: (id: string) => client.post<{ data: SmsGatewayItem[]; meta: { turnedOff: boolean } }>(`/sms/gateways/${encodeURIComponent(id)}/default`),
    moveGateway: (id: string, direction: 'up' | 'down') => client.post<{ data: SmsGatewayItem[] }>(`/sms/gateways/${encodeURIComponent(id)}/move`, { direction }).then((r) => r.data),
    removeGateway: (id: string) => client.del<{ data: SmsGatewayItem[] }>(`/sms/gateways/${encodeURIComponent(id)}`).then((r) => r.data),
    testGateway: (id: string, phone: string, dial?: string) =>
      client.post<{ data: { ok: boolean; reason: string | null; to: string; id: string; ownNumber?: boolean; message?: string | null; gateways: SmsGatewayItem[] } }>(`/sms/gateways/${encodeURIComponent(id)}/test`, dial ? { phone, dial } : { phone }).then((r) => r.data),
    registerGatewayWebhooks: (id: string) => client.post<{ data: SmsGatewayItem[] }>(`/sms/gateways/${encodeURIComponent(id)}/webhooks`).then((r) => r.data),
    reminders: () => client.get<{ data: SmsReminderSettings }>('/sms/reminders').then((r) => r.data),
    saveReminders: (value: SmsReminderSettings) => client.put<{ data: SmsReminderSettings }>('/sms/reminders', value).then((r) => r.data),
    kinds: () => client.get<{ data: SmsKindSettings }>('/sms/kinds').then((r) => r.data),
    saveKinds: (value: SmsKindSettings) => client.put<{ data: SmsKindSettings }>('/sms/kinds', value).then((r) => r.data),
    countries: () => client.get<{ data: { countries: string[] } }>('/sms/countries').then((r) => r.data.countries),
    saveCountries: (countries: string[]) => client.put<{ data: { countries: string[] } }>('/sms/countries', { countries }).then((r) => r.data.countries),
    log: (q: SmsLogQuery) => client.get<{ data: SmsLogRow[]; meta: { total: number; page: number; pageSize: number } }>(smsLogPath(q)),
    exportLog: (q: SmsLogQuery) => client.getBlob(smsLogExportPath(q)),
    usage: (month?: string) => client.get<{ data: SmsUsage }>(month ? `/sms/usage?month=${encodeURIComponent(month)}` : '/sms/usage').then((r) => r.data),
    health: () => client.get<{ data: SmsHealthView }>('/sms/health').then((r) => r.data),
    checkHealth: () => client.post<{ data: SmsHealthView }>('/sms/health/check').then((r) => r.data),
    me: () => client.get<{ data: SmsPersonSettings }>('/sms/me').then((r) => r.data),
    saveMe: (input: SmsPersonInput) => client.put<{ data: SmsPersonSettings }>('/sms/me', input).then((r) => r.data),
    /** Complete your profile: the number alone (no switch or channel changes). */
    savePhone: (phone: string, dial?: string) => client.put<{ data: SmsPersonSettings }>('/sms/me/phone', { phone, ...(dial ? { dial } : {}) }).then((r) => r.data),
    person: (userId: string) => client.get<{ data: SmsPersonSettings }>(`/sms/users/${encodeURIComponent(userId)}`).then((r) => r.data),
    savePerson: (userId: string, input: SmsPersonInput) => client.put<{ data: SmsPersonSettings }>(`/sms/users/${encodeURIComponent(userId)}`, input).then((r) => r.data),
  };
}
