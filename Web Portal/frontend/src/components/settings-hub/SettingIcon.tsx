import type { ReactNode } from 'react';
import { ACCOUNT_MENU_PAGES, APPRECIATIONS_PAGE, LEARNING_HUB_ICON, NAV_ICONS, ROOMS_ICON } from '../Sidebar';

/** The settings hubs' icon names (System Settings and the personal Settings page). */
export type SettingIconName =
  | 'companies' | 'users' | 'invite' | 'import' | 'carry' | 'week' | 'kpi' | 'appreciation' | 'rooms' | 'door' | 'clock' | 'bell'
  | 'schedule' | 'sms' | 'mail' | 'lock' | 'ai' | 'backup' | 'phone' | 'keep' | 'list' | 'error' | 'audit' | 'learn'
  | 'user' | 'key' | 'devices' | 'link' | 'palette' | 'projects' | 'video' | 'rules' | 'pulse' | 'whatsapp' | 'language' | 'weather' | 'cake';
type IconName = SettingIconName;

/**
 * The settings hubs' card icons: the menu's own 24 × 24 stroke icons where there is one, and a few more drawn the
 * same way (envelope, lock, phone, database, clock, arrows) for settings the menu has no page for.
 */
const PATHS: Record<IconName, ReactNode> = {
  companies: NAV_ICONS.companies,
  users: NAV_ICONS.users,
  invite: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" />
    </>
  ),
  import: <path d="M12 3v12M7 10l5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />,
  carry: <path d="M4 12h13M13 7l5 5-5 5M4 5v14" />,
  week: NAV_ICONS.calendar,
  kpi: NAV_ICONS.reports,
  appreciation: APPRECIATIONS_PAGE.icon,
  rooms: ROOMS_ICON,
  door: (
    <>
      <rect x="6" y="3" width="12" height="18" rx="1.5" />
      <path d="M14.5 12h.01M3 21h18" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  bell: NAV_ICONS.notifications,
  schedule: NAV_ICONS.sliders,
  sms: NAV_ICONS.chat,
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M3.5 7l8.5 6 8.5-6" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2" />
    </>
  ),
  ai: NAV_ICONS.aiManagement,
  backup: (
    <>
      <ellipse cx="12" cy="5.5" rx="7.5" ry="2.5" />
      <path d="M4.5 5.5v6c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-6M4.5 11.5v6c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-6" />
    </>
  ),
  phone: (
    <>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </>
  ),
  keep: (
    <>
      <rect x="3" y="4" width="18" height="5" rx="1.5" />
      <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" />
    </>
  ),
  list: <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />,
  error: ACCOUNT_MENU_PAGES.errorLog.icon,
  audit: NAV_ICONS.audit,
  // Site alerts: a heartbeat line.
  pulse: <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />,
  learn: LEARNING_HUB_ICON,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M10.8 12.2 20 3M16 7l3 3M14 9l2 2" />
    </>
  ),
  devices: (
    <>
      <rect x="2.5" y="4" width="14" height="10" rx="1.5" />
      <path d="M6 18h7M9.5 14v4" />
      <rect x="17" y="9" width="4.5" height="11" rx="1" />
    </>
  ),
  link: <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />,
  palette: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2 0-1.4-1.2-1.6-1.2-3 0-1 .8-2 2-2H17a4 4 0 0 0 4-4c0-3.9-4-7-9-7z" />
      <path d="M7.5 11.5h.01M10 7.5h.01M15 7.5h.01" />
    </>
  ),
  projects: NAV_ICONS.projects,
  // Automatic rules: a lightning bolt.
  rules: <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" />,
  // Arabic version (Dec 2026): a globe — the website's language.
  language: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>
  ),
  video: (
    <>
      <rect x="2.5" y="6" width="13" height="12" rx="2" />
      <path d="m15.5 10.5 6-3.5v10l-6-3.5" />
    </>
  ),
  // Weather (16 Dec 2026): a sun behind a cloud.
  weather: (
    <>
      <path d="M8.5 3.5v1M3.8 8.5h1M5.2 5.2l.7.7M11.8 5.2l-.7.7" />
      <path d="M5.6 11.3A3.5 3.5 0 1 1 11.6 7.9" />
      <path d="M9 20h8.5a3.5 3.5 0 0 0 .4-6.98A5.2 5.2 0 0 0 8.2 14a3.1 3.1 0 0 0 .8 6z" />
    </>
  ),
  // Birthdays (20 Dec 2026): a cake with three candles.
  cake: (
    <>
      <path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8" />
      <path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1" />
      <path d="M2 21h20M7 8v3M12 8v3M17 8v3" />
      <path d="M7 4h.01M12 4h.01M17 4h.01" />
    </>
  ),
  // A round chat bubble with a tail (WhatsApp messages; no brand logo).
  whatsapp: (
    <>
      <path d="M12 3.5a8.5 8.5 0 0 0-7.4 12.7L3.5 20.5l4.4-1.1A8.5 8.5 0 1 0 12 3.5z" />
      <path d="M8.5 10.5h7M8.5 13.5h4.5" />
    </>
  ),
};

/** The icon in its soft brand tile (decorative: the card's title says what it is). */
export function SettingIcon({ name, size = 'md' }: { name: IconName; size?: 'sm' | 'md' }) {
  const small = size === 'sm';
  return (
    <span aria-hidden="true" className={`grid flex-none place-items-center rounded-lg bg-brand/10 text-brand ${small ? 'h-7 w-7' : 'h-9 w-9'}`}>
      <svg viewBox="0 0 24 24" width={small ? 15 : 18} height={small ? 15 : 18} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {PATHS[name]}
      </svg>
    </span>
  );
}
