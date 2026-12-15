import type { ApiClient } from '../lib/api-client';

/** System Settings → Site alerts (Site-down alert, Dec 2026). */
export interface SiteAlertSettings {
  on: boolean;
  serverErrors: number;
  anyErrors: number;
  newErrorRepeats: number;
}

export interface SiteAlertsView {
  settings: SiteAlertSettings;
  /** The site check (the host's cron job): never ran, its last answer, or none for 15 minutes (stale). */
  watchdog: {
    state: 'never' | 'ok' | 'down' | 'stale';
    checkedAt: string | null;
    detail: string | null;
    downSince: string | null;
    lastAlertAt: string | null;
    lastAlert: string | null;
    warning: string | null;
  };
  lastAlerts: Partial<Record<'new' | 'server' | 'any', string>>;
  channels: { sms: boolean; email: boolean };
}

export interface SiteAlertTestResult {
  sms: 'sent' | 'failed' | 'blocked' | 'off' | 'no-number';
  email: 'sent' | 'failed' | 'off' | 'no-email';
  summary: string;
}

export const SITE_ALERTS_KEY = ['site-alerts'] as const;

export function siteAlertsApi(client: ApiClient) {
  return {
    get: () => client.get<{ data: SiteAlertsView }>('/admin/site-alerts').then((r) => r.data),
    save: (settings: SiteAlertSettings) => client.put<{ data: SiteAlertsView }>('/admin/site-alerts', settings).then((r) => r.data),
    test: () => client.post<{ data: SiteAlertTestResult }>('/admin/site-alerts/test', {}).then((r) => r.data),
  };
}
