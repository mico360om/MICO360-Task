import type { ReactNode } from 'react';
import { ACCOUNT_MENU_PAGES, APPRECIATIONS_PAGE, LEARNING_HUB_ICON, NAV_ICONS, ROOMS_ICON } from '../../Sidebar';
import type { SettingIcon as IconName } from './catalog';

/**
 * The System Settings cards' icons: the menu's own 24 × 24 stroke icons where there is one, and a few more drawn the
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
  learn: LEARNING_HUB_ICON,
};

/** The icon in its soft brand tile (decorative: the card's title says what it is). */
export function SettingIcon({ name }: { name: IconName }) {
  return (
    <span aria-hidden="true" className="grid h-9 w-9 flex-none place-items-center rounded-lg bg-brand/10 text-brand">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {PATHS[name]}
      </svg>
    </span>
  );
}
