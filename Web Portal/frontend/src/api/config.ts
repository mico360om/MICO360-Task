import type { ApiClient } from '../lib/api-client';

export interface AppConfig {
  /** Company IANA time zone — the single source of truth for date/time display. */
  timeZone: string;
  productName: string;
  companyName: string;
  /** Server clock at the time of the response (ISO) — used to anchor the client clock. */
  serverTime: string;
  /** False when outbound email isn't configured — email sign-in codes and reset emails can't be sent. */
  emailEnabled?: boolean;
  /** Configured "Download for Android" link, or null (see lib/android-app-link). */
  androidAppUrl?: string | null;
  /** The company's week start (0 Sunday, 1 Monday, 6 Saturday): everyone's until they choose their own. */
  weekStart?: 0 | 1 | 6;
  /** The weekly management summary is on for the company (an administrator can turn it off for everyone). */
  weeklySummaryEnabled?: boolean;
  /** 1.23: automatic Teams links are set up on this server (Settings → Microsoft Teams and the meeting form's tick). */
  microsoftTeams?: boolean;
  /** Dec 2026: System Settings → Meeting rooms on/off (false: Rooms is hidden everywhere). Absent (an older server): on. */
  roomsEnabled?: boolean;
  /** Offline app (Dec 2026): may the installed app keep an offline copy, and for how many days (0 = no limit). Absent (an older server): on, 7 days. */
  offline?: { enabled: boolean; maxDays: number };
  /**
   * Room Display 1.3.0 (Dec 2026): the door tablet app this site hosts (its address and the version inside the file),
   * or null when the site has none. Absent (an older server): none.
   */
  roomDisplayApp?: { url: string; version: string | null } | null;
}

export function configApi(client: ApiClient) {
  return {
    get: () => client.get<{ data: AppConfig }>('/config').then((r) => r.data),
  };
}
