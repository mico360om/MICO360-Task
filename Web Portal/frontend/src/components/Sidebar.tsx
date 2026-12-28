import { useContext, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { QueryClientContext } from '@tanstack/react-query';
import { everythingFilters, isSavedSearch, savedAddress } from '../lib/search-everything';
import { countLabel, useSavedCounts, useSavedSearches } from '../lib/useSavedSearches';
import { chatBadgeText, chatNavLabel } from '../lib/chat-badge';
import { RUNNING_BUILD } from '../lib/release';
import { BrandLogo } from './ui/BrandLogo';
import { Logo } from './ui/Logo';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useSetAppearance, useSidebarCollapsed } from '../lib/appearance';
import { MenuDrawer } from './MenuDrawer';
import { OVERDUE_CLASS } from '../lib/colour-classes';
import { kpiMenuOrigin } from '../lib/kpi-from';
import { msg, plural, t as tx } from '../lib/i18n';
import { useGoToKeys } from './shortcuts/ShortcutProvider';
import { NO_MONTHLY_MENU, type MonthlyMenu } from '../lib/monthly-reports-access';

interface NavItem {
  /** A way into a page another menu item stands for (Learning Hub tracking): that item is the one marked as the page. */
  shortcut?: true;
  label: string;
  to: string;
  icon: ReactNode;
  /** Only shown to admins (the page's API is admin-only). */
  adminOnly?: boolean;
  /** Only shown to admins and the people who run a project (the Management page). */
  leadsOnly?: boolean;
  /** Manager role (10 Dec 2026): shown to admins and company Managers (Reports: their companies' only). */
  companyLeads?: boolean;
  /** Manager role: shown to company Managers only (Room approvals — an administrator has it in the Admin group). */
  managersOnly?: boolean;
  /** Training Center: the first-time tour points at it (`data-tour`). */
  tour?: string;
  /** Dec 2026: a Meeting rooms page — hidden for everyone while an administrator has turned rooms off. */
  rooms?: boolean;
  /** Monthly reports (20 Dec 2026): shown when the server says this person has that page (/monthly-reports/access). */
  monthly?: keyof MonthlyMenu;
  /** Owner, 13 Nov: a sub-menu (Third Party): an item that opens to show these links (it has no page of its own). */
  children?: NavItem[];
  /** 21 Dec 2026: a small group that is open to begin with (Manage's Reporting: its pages were one click away before). */
  startOpen?: boolean;
  /** Employee Appreciation: shown to the people who manage appreciations. */
  appreciations?: boolean;
  /**
   * 1.24.5: highlighted on its own address only, not on the addresses under it (My performance: another person's KPIs,
   * /performance/<id>, aren't yours — no menu item is that page).
   */
  end?: boolean;
}

// Compact 24x24 stroke icons (no external dependency). Every item has its own: on the tablet rail
// the icon is all there is to tell them apart (My Action Items and AI Management used to borrow
// My Tasks' tick box and MICO AI's sparkle; Meetings and Templates looked like Calendar and Board).
const I = {
  chat: (
    <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
  ),
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  tasks: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2.5" />
      <path d="M8 12l2.5 2.5L16 9" />
    </>
  ),
  board: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2.5" />
      <path d="M9 3v18M15 3v18" />
    </>
  ),
  projects: <path d="M3 7a2 2 0 0 1 2-2h3.5l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  calendar: (
    <>
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
    </>
  ),
  timeline: (
    <>
      <path d="M3 4v16" />
      <rect x="6" y="5" width="9" height="3.5" rx="1.2" />
      <rect x="9" y="10.25" width="11" height="3.5" rx="1.2" />
      <rect x="6" y="15.5" width="6" height="3.5" rx="1.2" />
    </>
  ),
  workload: (
    <>
      <circle cx="8" cy="7" r="2.6" />
      <path d="M3.5 16a4.5 4.5 0 0 1 9 0" />
      <path d="M15 20v-4M18 20v-7M21 20v-10" />
    </>
  ),
  reports: (
    <>
      <path d="M3 21h18" />
      <path d="M6 21v-6M11 21V8M16 21v-9" />
    </>
  ),
  management: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 12l4.5-4.5" />
      <path d="M12 3.5V6M20.5 12H18M3.5 12H6" />
    </>
  ),
  notifications: (
    <>
      <path d="M18 8.5a6 6 0 1 0-12 0c0 6.5-2.5 7.5-2.5 7.5h17S18 15 18 8.5" />
      <path d="M10.3 20a2 2 0 0 0 3.4 0" />
    </>
  ),
  activity: <path d="M3 12h4l2.5 7 5-14 2.5 7H21" />,
  // Two people at a table.
  meetings: (
    <>
      <circle cx="8" cy="6.5" r="2.4" />
      <circle cx="16" cy="6.5" r="2.4" />
      <path d="M4 13.5a4 4 0 0 1 8 0M12 13.5a4 4 0 0 1 8 0" />
      <path d="M2.5 15.5h19M5 15.5V21M19 15.5V21" />
    </>
  ),
  // A checklist.
  actionItems: (
    <>
      <path d="M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17" />
      <path d="M11 6.5h9.5M11 12.5h9.5M11 18.5h9.5" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
      <circle cx="9" cy="7" r="2" />
      <circle cx="15" cy="12" r="2" />
      <circle cx="8" cy="17" r="2" />
    </>
  ),
  users: (
    <>
      <circle cx="10" cy="8" r="3.2" />
      <path d="M4 20a6 6 0 0 1 12 0" />
      <circle cx="18.5" cy="15.5" r="2.2" />
    </>
  ),
  // A visitor's pass: the client accounts (people outside the company).
  clients: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <circle cx="9" cy="11" r="2.2" />
      <path d="M5.8 16.5a3.4 3.4 0 0 1 6.4 0M14.5 10h4M14.5 13.5h3" />
    </>
  ),
  // Two buildings: the companies on the site.
  companies: (
    <>
      <path d="M3 21h18" />
      <path d="M5 21V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v16" />
      <path d="M14 10h4a1 1 0 0 1 1 1v10" />
      <path d="M8 8h2M8 12h2M8 16h2" />
    </>
  ),
  sliders: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M20 12h-3M7 12H4M17.7 6.3l-2 2M8.3 15.7l-2 2M17.7 17.7l-2-2M8.3 8.3l-2-2" />
    </>
  ),
  audit: (
    <>
      <path d="M12 3l7 3v5c0 5-3 8-7 9.5C8 19 5 16 5 11V6z" />
      <path d="M9 11.5l2 2 4-4" />
    </>
  ),
  // A copy of a page, from the one behind it.
  templates: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M4 16V6a2 2 0 0 1 2-2h10" />
      <path d="M11.5 12.5h6M11.5 16.5h3.5" />
    </>
  ),
  ai: (
    <>
      <path d="M12 3l1.6 4.2L18 8.8l-4.4 1.6L12 15l-1.6-4.6L6 8.8l4.4-1.6z" />
      <path d="M18 14l.7 1.9L21 16.6l-2.3.7L18 20l-.7-2.3-2.3-.8 2.3-.9z" />
    </>
  ),
  // A chip with a spark: the AI service's settings.
  aiManagement: (
    <>
      <rect x="5.5" y="5.5" width="13" height="13" rx="2.5" />
      <path d="M9 2.5v3M15 2.5v3M9 18.5v3M15 18.5v3M2.5 9h3M2.5 15h3M18.5 9h3M18.5 15h3" />
      <path d="M12 8.6l.9 2.5 2.5.9-2.5.9-.9 2.5-.9-2.5-2.5-.9 2.5-.9z" />
    </>
  ),
};

/** The menu's icons for other parts of the site (the Learning Hub's module icons): the same object, never a copy. */
export const NAV_ICONS = I;

/**
 * Project KPIs and User KPIs: a gauge — My performance. Kept out of `I`, the icon set the Android app copies
 * (its menu has no such page).
 */
const PERFORMANCE_ICON = (
  <>
    <path d="M4 17a8 8 0 1 1 16 0" />
    <path d="M12 17l4-5" />
    <path d="M7 17h.01M17 17h.01M12 9.5V9" />
  </>
);

/**
 * Training Center: a graduation cap — My training. Kept out of `I`, the icon set the Android app copies (its menu
 * has no such page).
 */
const TRAINING_ICON = (
  <>
    <path d="M22 10 12 5 2 10l10 5 10-5z" />
    <path d="M6 12v5c3 2 9 2 12 0v-5" />
    <path d="M22 10v5" />
  </>
);

/** The Learning Hub's menu icon, for its module icons (training: the Learning Hub). */
export const LEARNING_HUB_ICON = TRAINING_ICON;

/** 1.25.0: a bookmark ribbon — the Bookmarks page. Kept out of `I`, the icon set the Android app copies. */
/** 1.28 Manage rooms (Admin): a building. */
const ROOMS_ADMIN_ICON = (
  <>
    <path d="M3 21h18M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16" />
    <path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4" />
  </>
);

/** 1.28 stage 1b Room approvals: a door with a tick. */
/** Birthdays (20 Dec 2026): a cake — kept out of `I`, the icon set the Android app copies (its menu has no such page). */
const BIRTHDAYS_ICON = (
  <>
    <path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8" />
    <path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1" />
    <path d="M2 21h20M7 8v3M12 8v3M17 8v3" />
  </>
);

const ROOM_APPROVALS_ICON = (
  <>
    <path d="M4 21h9M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v8" />
    <path d="M14 18.5l2 2 4-4.5" />
  </>
);

/** Automatic rules: a lightning bolt (as on its System Settings card). */
const AUTOMATIC_RULES_ICON = <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" />;

/** 1.28 Meeting rooms: a door. */
export const ROOMS_ICON = (
  <>
    <path d="M4 21h16M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17" />
    <circle cx="14.5" cy="12" r="1" />
  </>
);

const BOOKMARK_ICON = <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z" />;
/** Decisions list (27 Dec 2026): a list with a tick. Kept out of `I`, as above. */
const DECISIONS_ICON = <path d="M4 6h16M4 12h7M4 18h7M14 16l2.5 2.5L21 13.5" />;
/** Starred items (21 Dec 2026): a star. Kept out of `I`, as above. */
const STARRED_ICON = <path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z" />;

/** Department Management (20 Dec 2026): a building — kept out of `I`, the icon set the Android app copies. */
const DEPARTMENTS_ICON = <path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6M9 10h.01M15 10h.01" />;

/**
 * Monthly reports (20 Dec 2026) — kept out of `I`, the icon set the Android app copies (its menu has no such pages):
 * a page with lines (my reports), a board with bars (the consolidated reports) and a page with a pencil (setup).
 */
const MONTHLY_REPORTS_ICON = (
  <>
    <path d="M6 3h9l4 4v14H6z" />
    <path d="M9 11h7M9 15h7M9 7h3" />
  </>
);
const MANAGEMENT_REPORTS_ICON = (
  <>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M8 17v-4M12 17V8M16 17v-6" />
  </>
);
const MONTHLY_SETUP_ICON = (
  <>
    <path d="M13 3H6v18h12v-7" />
    <path d="M17.5 3.5a2.1 2.1 0 0 1 3 3L13 14l-4 1 1-4z" />
  </>
);

/**
 * Owner, 21 Dec 2026 ("Short sections"): the menu in short sections — Workspace (the person's own work), Projects,
 * Meetings, People, Communication — then Manage (the tools of a company Manager, a project runner, or someone with a
 * monthly report) and Admin. The same pages as before, each once; names and addresses unchanged.
 */
const WORKSPACE: NavItem[] = [
  { label: msg('Dashboard'), to: '/dashboard', icon: I.dashboard },
  { label: msg('My Tasks'), to: '/my-tasks', icon: I.tasks, tour: 'my-tasks' },
  { label: msg('My Action Items'), to: '/my-action-items', icon: I.actionItems },
  // 1.25.0: the person's own bookmarked tasks and comments.
  { label: msg('Bookmarks'), to: '/bookmarks', icon: BOOKMARK_ICON },
  // Starred items: the person's own starred projects and tasks.
  { label: msg('Starred'), to: '/starred', icon: STARRED_ICON },
];
const PROJECTS: NavItem[] = [
  { label: msg('Projects'), to: '/projects', icon: I.projects },
  { label: msg('Kanban Board'), to: '/board', icon: I.board, tour: 'board' },
  { label: msg('Calendar'), to: '/calendar', icon: I.calendar },
  { label: msg('Timeline'), to: '/timeline', icon: I.timeline },
  { label: msg('Workload'), to: '/workload', icon: I.workload },
  { label: msg('Templates'), to: '/templates', icon: I.templates },
];
const MEETINGS: NavItem[] = [
  { label: msg('Meetings'), to: '/meetings', icon: I.meetings },
  // Decisions list (27 Dec 2026).
  { label: msg('Decisions'), to: '/decisions', icon: DECISIONS_ICON },
  // 1.28: find and book a meeting room.
  { label: msg('Rooms'), to: '/rooms', icon: ROOMS_ICON, rooms: true },
];
const PEOPLE: NavItem[] = [
  { label: msg('Departments'), to: '/departments', icon: DEPARTMENTS_ICON },
  { label: msg('My performance'), to: '/performance', icon: PERFORMANCE_ICON, end: true },
  // The Learning Hub (the owner's name for the Training Center, 11 Nov).
  { label: msg('Learning Hub'), to: '/training', icon: TRAINING_ICON, tour: 'training' },
];
const COMMUNICATION: NavItem[] = [
  { label: msg('Chat'), to: '/chat', icon: I.chat },
  { label: msg('MICO AI'), to: '/mico-ai', icon: I.ai },
  { label: msg('Notifications'), to: '/notifications', icon: I.notifications },
  { label: msg('Activity'), to: '/activity', icon: I.activity },
];
/**
 * 1.24: an address card with a person on it — Guest contacts, each company's list of people outside it
 * named on tasks. Kept out of `I`, the icon set the Android app copies (its menu has no such page).
 */
const GUEST_CONTACTS_ICON = (
  <>
    <rect x="5" y="3" width="15" height="18" rx="2.5" />
    <circle cx="12.5" cy="10" r="2.6" />
    <path d="M8.6 17a3.9 3.9 0 0 1 7.8 0M3 7.5h3.5M3 12h3.5M3 16.5h3.5" />
  </>
);

/**
 * Owner, 13 Nov: Third Party — the people outside the company (Clients, Guest contacts): a person with an
 * arrow leading out. Kept out of `I`, the icon set the Android app copies (its menu has no such page).
 */
/** System Usage & Storage (23 Dec 2026): a storage drum with a level mark. */
/** A clock with an arrow going back round it: bring a copy back. */
const BACKUPS_ICON = (
  <>
    <path d="M3 12a9 9 0 1 0 3-6.7" />
    <path d="M3 4v4h4" />
    <path d="M12 8v4l3 2" />
  </>
);
const SYSTEM_USAGE_ICON = (
  <>
    <ellipse cx="12" cy="6" rx="7" ry="3" />
    <path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6" />
    <path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" />
  </>
);
const THIRD_PARTY_ICON = (
  <>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3 20a6 6 0 0 1 12 0" />
    <path d="M15.5 4.5H20V9M20 4.5l-5 5" />
  </>
);

/** 1.24.0 Employee Appreciation: a ribbon medal — kept out of `I`, the icon set the Android app copies (its menu has no such page). */
const APPRECIATIONS_ICON = (
  <>
    <path d="M8 3l2.5 6M16 3l-2.5 6" />
    <circle cx="12" cy="14.5" r="5.5" />
    <path d="M12 12l.9 1.8 2 .3-1.4 1.4.3 2-1.8-.9-1.8.9.3-2-1.4-1.4 2-.3z" />
  </>
);
export const APPRECIATIONS_PAGE: NavItem = { label: msg('Appreciations'), to: '/admin/appreciations', icon: APPRECIATIONS_ICON };

/** Owner, 21 Dec 2026: the Admin group's small groups — a party popper, a pie chart, and a table with chairs. */
const CELEBRATIONS_ICON = (
  <>
    <path d="M4 20l4.2-11.2 7 7z" />
    <path d="M13 7c.2-1.6 1.2-2.6 2.8-3M17 11c1.4-.8 2.8-.6 4 .4M15.5 8.5L19 5" />
  </>
);
const REPORTING_ICON = (
  <>
    <path d="M11 4a8.5 8.5 0 1 0 9 9h-9z" />
    <path d="M15 3.2A7 7 0 0 1 20.8 9H15z" />
  </>
);
const MEETING_ROOMS_ICON = (
  <>
    <rect x="7" y="8" width="10" height="8" rx="2" />
    <path d="M9.5 4.5h5M9.5 19.5h5M3.5 10v4M20.5 10v4" />
  </>
);

/**
 * Owner, 13 Nov: the Admin group. Companies is inside System Settings now; Error Log and Audit Logs are in the
 * account menu (ProfileMenu), with the same people (the Admin group's rules, Manager View included); Clients
 * and Guest contacts are together under Third Party. Their routes and page titles are unchanged.
 *
 * Owner, 21 Dec 2026 ("keep it inside, no need on the main menu"): an administrator's Birthdays, Reports, Management
 * and monthly reports are here too, in small groups that open and close. Everyone without the Admin group (a company
 * Manager, a project runner, an administrator in Manager View) has theirs in Manage.
 */
const ADMIN: NavItem[] = [
  { label: msg('User Management'), to: '/admin/users', icon: I.users },
  {
    label: msg('Third Party'),
    to: '/admin/third-party',
    icon: THIRD_PARTY_ICON,
    children: [
      { label: msg('Clients'), to: '/admin/clients', icon: I.clients },
      { label: msg('Guest contacts'), to: '/admin/guests', icon: GUEST_CONTACTS_ICON },
    ],
  },
  {
    label: msg('Celebrations'),
    to: 'group:celebrations',
    icon: CELEBRATIONS_ICON,
    children: [{ label: msg('Birthdays'), to: '/admin/birthdays', icon: BIRTHDAYS_ICON }, { ...APPRECIATIONS_PAGE, appreciations: true }],
  },
  {
    label: msg('Reporting'),
    to: 'group:reporting',
    icon: REPORTING_ICON,
    children: [
      { label: msg('Management'), to: '/management', icon: I.management },
      { label: msg('Reports'), to: '/reports', icon: I.reports },
      { label: msg('Monthly reports'), to: '/monthly-reports', icon: MONTHLY_REPORTS_ICON, monthly: 'reports' },
      { label: msg('Management reports'), to: '/management-reports', icon: MANAGEMENT_REPORTS_ICON, monthly: 'management' },
      // Monthly reports (20 Dec 2026): templates, assignments, settings and distribution.
      { label: msg('Monthly reports setup'), to: '/admin/monthly-reports', icon: MONTHLY_SETUP_ICON },
      // 28 Dec 2026: who has done which course, and reminders (the Learning Hub's Reports tab).
      { label: msg('Learning Hub tracking'), to: '/training/manage?tab=reports', icon: TRAINING_ICON, shortcut: true },
    ],
  },
  {
    label: msg('Meeting rooms'),
    to: 'group:rooms',
    icon: MEETING_ROOMS_ICON,
    rooms: true,
    children: [
      // 1.28: the buildings and meeting rooms.
      { label: msg('Manage rooms'), to: '/admin/rooms', icon: ROOMS_ADMIN_ICON },
      // 1.28 stage 1b: bookings of rooms that need an administrator's approval.
      { label: msg('Room approvals'), to: '/admin/room-approvals', icon: ROOM_APPROVALS_ICON },
    ],
  },
  { label: msg('AI Management'), to: '/admin/ai', icon: I.aiManagement },
  { label: msg('System Usage'), to: '/admin/system-usage', icon: SYSTEM_USAGE_ICON },
  // Backup and recovery (23 Dec 2026): the copies, their settings, Check this copy and Restore.
  { label: msg('Backups'), to: '/admin/backups', icon: BACKUPS_ICON },
  { label: msg('System Settings'), to: '/admin/settings', icon: I.sliders },
];

/**
 * Owner, 21 Dec 2026: Manage — for people without the Admin group: a company Manager (Reporting, Room approvals,
 * Automatic rules, Birthdays: their companies'), someone who runs a project (Management), a report's writer, reviewer
 * or reader (Monthly reports, Management reports), an Appreciation manager (Appreciations), and an administrator in
 * Manager View (Management and Reports: the pages it leaves open). Not on screen for anyone with none of these.
 */
const MANAGE: NavItem[] = [
  {
    label: msg('Reporting'),
    to: 'group:reporting',
    icon: REPORTING_ICON,
    startOpen: true,
    children: [
      { label: msg('Management'), to: '/management', icon: I.management, leadsOnly: true },
      { label: msg('Reports'), to: '/reports', icon: I.reports, companyLeads: true },
      { label: msg('Monthly reports'), to: '/monthly-reports', icon: MONTHLY_REPORTS_ICON, monthly: 'reports' },
      { label: msg('Management reports'), to: '/management-reports', icon: MANAGEMENT_REPORTS_ICON, monthly: 'management' },
    ],
  },
  // Manager role (owner, 10 Dec 2026): a company Manager decides their companies' room bookings.
  { label: msg('Room approvals'), to: '/admin/room-approvals', icon: ROOM_APPROVALS_ICON, rooms: true, managersOnly: true },
  // Owner, 15 Dec 2026: a company Manager manages their companies' automatic rules (administrators: System Settings).
  { label: msg('Automatic rules'), to: '/admin/settings/rules', icon: AUTOMATIC_RULES_ICON, managersOnly: true },
  // Birthdays (20 Dec 2026): their companies'. Not for an administrator in Manager View, which closes the page.
  { label: msg('Birthdays'), to: '/admin/birthdays', icon: BIRTHDAYS_ICON, managersOnly: true },
  { ...APPRECIATIONS_PAGE, appreciations: true },
];

/** Who the menu is for: what each item's own rule asks. */
interface MenuPerson {
  isAdmin: boolean;
  canLead: boolean;
  companyManager: boolean;
  roomsEnabled: boolean;
  monthlyMenu: MonthlyMenu;
  appreciations: boolean;
}

/** Is this item this person's? (The server decides again on the page itself.) */
const isTheirs = (p: MenuPerson) => (i: NavItem): boolean =>
  (p.companyManager || !i.managersOnly) &&
  (p.isAdmin || p.companyManager || !i.companyLeads) &&
  (p.isAdmin || p.companyManager || p.canLead || !i.leadsOnly) &&
  (p.roomsEnabled || !i.rooms) &&
  (!i.monthly || p.monthlyMenu[i.monthly]) &&
  (p.appreciations || !i.appreciations);

/** The Admin group's items for this person: no rooms while rooms are off, and only the pages the server says are theirs. */
function adminItems(p: MenuPerson): NavItem[] {
  return ADMIN.filter(isTheirs(p)).map((i) => (i.children ? { ...i, children: i.children.filter(isTheirs(p)) } : i));
}

/** Manage's items for this person; a small group with one page left in it is that page itself (never a menu of one). */
function manageItems(p: MenuPerson): NavItem[] {
  return MANAGE.filter(isTheirs(p)).flatMap((i) => {
    if (!i.children) return [i];
    const children = i.children.filter(isTheirs(p));
    return children.length > 1 ? [{ ...i, children }] : children;
  });
}

/** Recycle Bin: a bin — kept out of `I`, the icon set the Android app copies (its menu has no such page). */
const RECYCLE_BIN_ICON = (
  <>
    <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M6 6v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V6" />
    <path d="M10 11v6M14 11v6" />
  </>
);
/**
 * 1.22.4: a warning triangle — the Error log, a website-only admin page. Kept out of `I`, the icon set
 * the Android app copies (its menu has no such page).
 */
const ERROR_LOG_ICON = (
  <>
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    <path d="M12 9v4M12 17h.01" />
  </>
);

/**
 * Owner, 13 Nov: pages that left the left menu, with their names and addresses unchanged — the Recycle Bin, Error
 * Log and Audit Logs are in the account menu (ProfileMenu draws them from here: the Recycle Bin for the people who
 * run a project and administrators, the other two with the Admin group's rules); Companies is inside System Settings.
 * The Android app's menu still lists Companies and Audit Logs; its drift test holds them to these rows.
 */
export const ACCOUNT_MENU_PAGES = {
  recycleBin: { label: msg('Recycle Bin'), to: '/recycle-bin', icon: RECYCLE_BIN_ICON, leadsOnly: true },
  errorLog: { label: msg('Error Log'), to: '/admin/error-log', icon: ERROR_LOG_ICON, adminOnly: true },
  auditLogs: { label: msg('Audit Logs'), to: '/admin/audit', icon: I.audit, adminOnly: true },
} satisfies Record<string, NavItem>;
export const COMPANIES_PAGE: NavItem = { label: msg('Companies'), to: '/admin/companies', icon: I.companies };

/** The page reads right to left (Arabic): the rail is on the right, and what opens beside it opens to its left. */
const rtlPage = () => typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
/** A spot `x` px from the rail's side of the window: `left` normally, `right` on a right-to-left page. */
const fromSide = (x: number) => (rtlPage() ? { right: x } : { left: x });
/** How far an element's far edge (from the rail's side) is from that side of the window. */
const farEdge = (r: DOMRect | undefined, fallback: number) => (r ? (rtlPage() ? window.innerWidth - r.left : r.right) : fallback);

/** Is the page you are on this link's (or inside it)? */
const isHere = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

/** A chevron: down beside a sub-menu that opens below, right beside one that opens to the side. */
const CHEVRON_DOWN = <path d="M6 9l6 6 6-6" />;
const CHEVRON_RIGHT = <path d="M9 6l6 6-6 6" />;
function SmallChevron({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      {children}
    </svg>
  );
}

export interface SidebarProps {
  isAdmin: boolean;
  /**
   * The Admin group (User Management … Audit Logs): an administrator's — unless Manager View is on (owner,
   * 10 Nov), which hides it. Default: `isAdmin`.
   */
  adminMenu?: boolean;
  /** Runs a project (or is an admin): the Management page is theirs to see. */
  canLead?: boolean;
  /** Manager role (10 Dec 2026): a company Manager (not an administrator) — Reports, Room approvals and their other tools in Manage. */
  companyManager?: boolean;
  /** Unread chat messages, shown on the Chat icon (none at 0). */
  chatUnread?: number;
  /** Training Center: courses past their due day, a red count on Training (none at 0). */
  trainingOverdue?: number;
  /**
   * 1.24.0 Employee Appreciation: may manage appreciations (administrators outside Manager View and Appreciation
   * managers — the server's answer). Adds Appreciations to the Admin group; an Appreciation manager without
   * that group has it in Manage.
   */
  appreciations?: boolean;
  /** Dec 2026 System Settings → Meeting rooms on/off: false hides Rooms, Manage rooms and Room approvals. Default: on. */
  roomsEnabled?: boolean;
  /** Monthly reports (20 Dec 2026): the server's answer for Monthly reports and Management reports. Default: neither. */
  monthlyMenu?: MonthlyMenu;
}

/** `mirror`: a direction icon (« / ») — flipped when the page reads right to left. */
function NavIcon({ children, mirror = false }: { children: ReactNode; mirror?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={mirror ? 'shrink-0 rtl:-scale-x-100' : 'shrink-0'}
    >
      {children}
    </svg>
  );
}

// One crisp signal for the active route: a filled brand pill. No extra bar/shadow stack.
// `rail`: on a tablet (768–1023px), and on a desktop when the person folded it (1.23.8), the menu is a
// 64px rail — the icon centred, its words kept for screen readers (sr-only) and shown beside it as a
// tooltip (RailTooltip). The `rail:` variant (tailwind.config.js) is both cases.
const linkClass =
  (rail: boolean, inner = false) =>
  ({ isActive }: { isActive: boolean }) =>
    [
      `group flex items-center rounded-lg ${inner ? 'gap-2 px-2' : 'gap-3 px-3'} py-1.5 text-sm font-medium transition-colors duration-150 rail:py-2 touch-wide:min-h-11`,
      rail ? 'rail:justify-center rail:gap-0 rail:px-0' : '',
      isActive ? 'bg-brand-gradient text-white shadow-sm' : 'text-ink-2 hover:bg-ground hover:text-ink',
    ].join(' ');

/** A link's words: beside the icon, or (on the rail) for screen readers only. */
const labelClass = (rail: boolean) => (rail ? 'truncate rail:sr-only' : 'truncate');

function SectionLabel({ children, rail }: { children: ReactNode; rail: boolean }) {
  return <div className={`px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-ink-3 ${rail ? 'rail:sr-only' : ''}`}>{children}</div>;
}

/**
 * The unread count on the Chat icon: a small pill over its top corner, in the notification bell's
 * style — brand red on a plain row, white on the highlighted one, so it reads on both. The number is
 * said through the link's name.
 */
function ChatBadge({ count, active }: { count: number; active: boolean }) {
  const text = chatBadgeText(count);
  if (!text) return null;
  return (
    <span
      data-chat-badge
      aria-hidden="true"
      className={`pointer-events-none absolute -end-2 -top-2 grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full px-1 text-[10px] font-semibold leading-none tabular-nums ring-2 ${
        active ? 'bg-white text-brand-ink ring-brand' : 'bg-brand text-white ring-surface'
      }`}
    >
      {text}
    </span>
  );
}

/** 21 Dec 2026: Manage's icon on the rail — a briefcase (kept out of `I`, as below). */
const MANAGE_GROUP_ICON = (
  <>
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12.5h18M12 11.5v2" />
  </>
);

/** 1.23.8 The Admin group's icon on the rail (kept out of `I`, the icon set the Android app copies). */
const ADMIN_GROUP_ICON = (
  <>
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M8.5 7V5.5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2V7M3 12.5h18M10.5 12.5v2h3v-2" />
  </>
);
const SAVED_ICON = <path d="M6.5 4h11v16l-5.5-3.8L6.5 20z" />;

interface FlyoutItem {
  key: string;
  to: string;
  label: string;
  /** Said in full (a saved search's count). */
  name?: string;
  /** Marked as the page you are on (a saved search; plain links say it themselves). */
  current?: boolean;
  icon: ReactNode;
  /** Owner, 13 Nov: a sub-menu (Third Party) — its links open in a small list beside this one. */
  children?: FlyoutItem[];
}

const itemHere = (pathname: string, i: FlyoutItem): boolean => Boolean(i.current) || isHere(pathname, i.to) || (i.children ?? []).some((c) => itemHere(pathname, c));

/**
 * 1.23.8 A group on the rail (the menu folded, or a tablet): one icon that opens a small list beside it — by hover,
 * a click, or Enter / Space / Down arrow — so every item stays one step away while the rail stays short (owner, 10
 * Nov: the Admin items; the pinned searches, which share one icon). The arrow keys move through it, Home and End
 * go to its ends, Escape (or Tab, or a click elsewhere) closes it and gives focus back to the icon; choosing an
 * item goes there and closes it. Drawn in <body> (the rail's list scrolls and would cut it off).
 *
 * Owner, 13 Nov: an item with links of its own (Third Party) opens a second small list beside the first — by
 * hover, a click, Enter, Space or the Right arrow; the Left arrow or Escape closes it and gives focus back to its
 * item (a second Escape closes the whole list); a click elsewhere closes both.
 */
function FlyoutGroup({ label, icon, items, onNavigate }: { label: string; icon: ReactNode; items: FlyoutItem[]; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  /** The item whose own list is open beside the list, and where. */
  const [sub, setSub] = useState<{ key: string; top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const subMenu = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const focusSubFirst = useRef(false);
  const subRef = useRef(sub);
  subRef.current = sub;
  /** Opened by the pointer resting on the icon (a click then keeps it open and moves into it). */
  const byHover = useRef(false);
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Review: the pointer crossing another item on its way to the inner list closes it only after a moment. */
  const subLeave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const subId = useId();
  const current = items.some((i) => itemHere(pathname, i));
  const inside = (node: Node | null) => !!node && (!!menu.current?.contains(node) || !!subMenu.current?.contains(node));

  /** Beside the icon, inside the window. */
  const measure = () => {
    const r = button.current?.getBoundingClientRect();
    const height = 48 + items.length * 40;
    const top = Math.max(8, Math.min(r?.top ?? 0, window.innerHeight - height - 8));
    setPlace({ top, left: farEdge(r, 64) + 6 });
  };
  const show = (withFocus: boolean) => {
    if (leave.current) clearTimeout(leave.current);
    byHover.current = !withFocus;
    // Already drawn (read from the page, not from this render: a click right after the hover that opened it).
    if (menu.current) {
      if (withFocus) menu.current.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      return;
    }
    measure();
    focusFirst.current = withFocus;
    setOpen(true);
  };
  const hide = (refocus: boolean) => {
    setOpen(false);
    setSub(null);
    if (refocus) button.current?.focus();
  };
  const parentItem = (key: string) => menu.current?.querySelector<HTMLElement>(`[data-submenu="${CSS.escape(key)}"]`) ?? null;
  /** Open an item's own list beside it (and move into it from the keyboard or a click). */
  /** Beside the list, level with its item, inside the window. */
  const subPlace = (key: string) => {
    const r = parentItem(key)?.getBoundingClientRect();
    const m = menu.current?.getBoundingClientRect();
    const count = items.find((i) => i.key === key)?.children?.length ?? 1;
    const top = Math.max(8, Math.min((r?.top ?? 0) - 4, window.innerHeight - (16 + count * 40) - 8));
    return { key, top, left: farEdge(m ?? r, 0) + 4 };
  };
  const placeSub = (key: string) => {
    if (subRef.current?.key === key) setSub(subPlace(key));
  };
  const showSub = (key: string, withFocus: boolean) => {
    if (leave.current) clearTimeout(leave.current);
    if (subLeave.current) clearTimeout(subLeave.current);
    if (subRef.current?.key === key) {
      if (withFocus) subMenu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      return;
    }
    focusSubFirst.current = withFocus;
    setSub(subPlace(key));
  };
  const hideSub = (refocus: boolean) => {
    const key = subRef.current?.key;
    if (subLeave.current) clearTimeout(subLeave.current);
    setSub(null);
    if (refocus && key) parentItem(key)?.focus();
  };
  /** Close the inner list — focus inside it goes back to its item, never to the page. */
  const closeSub = () => hideSub(!!subMenu.current?.contains(document.activeElement));
  /** The pointer on another item of the list: the inner list closes after a moment (time to reach it diagonally). */
  const leaveSubSoon = () => {
    if (!subRef.current) return;
    if (subLeave.current) clearTimeout(subLeave.current);
    subLeave.current = setTimeout(closeSub, 250);
  };
  // Hover: closes a moment after the pointer leaves the icon and both lists (time to cross the gap).
  const pointerLeft = () => {
    if (leave.current) clearTimeout(leave.current);
    leave.current = setTimeout(() => {
      if (!inside(document.activeElement)) hide(false);
    }, 180);
  };

  useEffect(() => {
    if (!open) return;
    if (focusFirst.current) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (!inside(t) && !button.current?.contains(t)) hide(false);
    };
    // The menu (or the page) scrolled: the list follows its icon, and goes once the icon is out of sight.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && inside(e.target)) return;
      const r = button.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight || r.width === 0) {
        closeSub();
        setOpen(false);
        return;
      }
      measure();
      // The inner list follows its item (a scroll elsewhere on the page never closes it under the keyboard).
      const open = subRef.current;
      if (open) requestAnimationFrame(() => placeSub(open.key));
    };
    // Escape closes the inner list first (back on its item), then the list — wherever the focus is (a list
    // opened by hover has none of it).
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (subRef.current) {
        hideSub(!!subMenu.current?.contains(document.activeElement));
        return;
      }
      const within = inside(document.activeElement);
      hide(false);
      if (within) button.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onEscape);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onEscape);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);
  useEffect(() => {
    if (!sub || !focusSubFirst.current) return;
    // Once, as it opens (moving it beside its item again later never takes the focus back to its first link).
    focusSubFirst.current = false;
    subMenu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [sub]);
  useEffect(() => () => {
    if (leave.current) clearTimeout(leave.current);
    if (subLeave.current) clearTimeout(subLeave.current);
  }, []);

  /** The arrow keys, Home and End move through a list's items. */
  const move = (list: HTMLElement | null, key: string) => {
    const all = Array.from(list?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (key === 'ArrowDown') all[(at + 1) % all.length]?.focus();
    else if (key === 'ArrowUp') all[(at - 1 + all.length) % all.length]?.focus();
    else if (key === 'Home') all[0]?.focus();
    else if (key === 'End') all[all.length - 1]?.focus();
  };
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      // The inner list first (one opened by hover while focus is on its item), then the list.
      if (subRef.current) hideSub(false);
      else hide(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      hideSub(false);
      move(menu.current, e.key);
    } else if (e.key === 'Tab') {
      // Back on the icon first (the list is at the end of the page): Tab then moves on from there.
      button.current?.focus();
      hide(false);
    }
  };
  const onSubKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || e.key === (rtlPage() ? 'ArrowRight' : 'ArrowLeft')) {
      e.preventDefault();
      e.stopPropagation();
      hideSub(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      move(subMenu.current, e.key);
    } else if (e.key === 'Tab') {
      button.current?.focus();
      hide(false);
    }
  };

  const look = (on: boolean) =>
    `flex w-full items-center gap-2.5 px-3 py-2 text-start text-sm outline-none transition-colors touch-wide:min-h-11 ${on ? 'bg-brand/10 font-semibold text-brand' : 'text-ink hover:bg-ground focus-visible:bg-ground'}`;
  const pick = () => {
    hide(false);
    onNavigate?.();
  };
  const inner = (item: FlyoutItem) => (
    <>
      <NavIcon>{item.icon}</NavIcon>
      <span dir="auto" className="min-w-0 truncate">{item.label}</span>
    </>
  );
  /** A link in a list: a saved search says itself whether it is the one shown; a page link lets NavLink mark it. */
  const linkOf = (item: FlyoutItem, onEnter?: () => void) =>
    item.current !== undefined ? (
      <Link key={item.key} to={item.to} role="menuitem" aria-label={item.name} aria-current={item.current ? 'page' : undefined} onClick={pick} onPointerEnter={onEnter} className={look(item.current)}>
        {inner(item)}
      </Link>
    ) : (
      <NavLink key={item.key} to={item.to} role="menuitem" aria-label={item.name} onClick={pick} onPointerEnter={onEnter} className={({ isActive }) => look(isActive)}>
        {inner(item)}
      </NavLink>
    );
  const openSubItem = sub ? items.find((i) => i.key === sub.key) : undefined;

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={label}
        data-rail-label={label}
        data-flyout
        data-current={current ? 'true' : undefined}
        onClick={() => (open && !byHover.current ? hide(false) : show(true))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === (rtlPage() ? 'ArrowLeft' : 'ArrowRight')) {
            e.preventDefault();
            show(true);
          }
        }}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') show(false);
        }}
        onPointerLeave={pointerLeft}
        className={`${linkClass(true)({ isActive: current })} w-full`}
      >
        <NavIcon>{icon}</NavIcon>
        <span className={labelClass(true)}>{label}</span>
      </button>
      {open && place
        ? createPortal(
            <>
              <div
                ref={menu}
                id={id}
                role="menu"
                aria-label={label}
                // The inner list is drawn beside this one (in <body>): owned by it for screen readers.
                aria-owns={sub ? subId : undefined}
                onKeyDown={onMenuKey}
                onPointerEnter={() => leave.current && clearTimeout(leave.current)}
                onPointerLeave={pointerLeft}
                style={{ top: place.top, ...fromSide(place.left) }}
                className="fixed z-[60] w-60 max-w-[calc(100vw-5rem)] overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lift animate-scale-in"
              >
                <p aria-hidden="true" className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-3">
                  {label}
                </p>
                {items.map((item) =>
                  item.children?.length ? (
                    <button
                      key={item.key}
                      type="button"
                      role="menuitem"
                      aria-haspopup="menu"
                      aria-expanded={sub?.key === item.key}
                      aria-controls={sub?.key === item.key ? subId : undefined}
                      data-submenu={item.key}
                      data-current={itemHere(pathname, item) ? 'true' : undefined}
                      onClick={() => showSub(item.key, true)}
                      onKeyDown={(e) => {
                        if (e.key === (rtlPage() ? 'ArrowLeft' : 'ArrowRight') || e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          showSub(item.key, true);
                        }
                      }}
                      onPointerEnter={(e) => {
                        if (e.pointerType !== 'touch') showSub(item.key, false);
                      }}
                      className={look(itemHere(pathname, item))}
                    >
                      {inner(item)}
                      <SmallChevron className="ms-auto rtl:-scale-x-100">{CHEVRON_RIGHT}</SmallChevron>
                    </button>
                  ) : (
                    linkOf(item, leaveSubSoon)
                  ),
                )}
              </div>
              {sub && openSubItem ? (
                <div
                  ref={subMenu}
                  id={subId}
                  role="menu"
                  aria-label={openSubItem.label}
                  onKeyDown={onSubKey}
                  onPointerEnter={() => {
                    if (leave.current) clearTimeout(leave.current);
                    if (subLeave.current) clearTimeout(subLeave.current);
                  }}
                  onPointerLeave={pointerLeft}
                  style={{ top: sub.top, ...fromSide(sub.left) }}
                  className="fixed z-[61] w-56 max-w-[calc(100vw-5rem)] overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lift animate-scale-in"
                >
                  {(openSubItem.children ?? []).map((child) => linkOf(child))}
                </div>
              ) : null}
            </>,
            document.body,
          )
        : null}
    </>
  );
}

/** Training Center: how many courses are overdue, a red pill on the Training icon (said through the link's name). */
function TrainingBadge({ count, active }: { count: number; active: boolean }) {
  if (count <= 0) return null;
  return (
    <span
      data-training-badge
      aria-hidden="true"
      className={`pointer-events-none absolute -end-2 -top-2 grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full px-1 text-[10px] font-semibold leading-none tabular-nums ring-2 ${
        active ? `bg-white ${OVERDUE_CLASS.text} ring-brand` : `${OVERDUE_CLASS.dot} text-white ring-surface`
      }`}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** A menu item as the rail's fly-out list draws it (a sub-menu's links with it). */
const flyoutOf = (i: NavItem): FlyoutItem => ({ key: i.to, to: i.to, label: tx(i.label), icon: i.icon, ...(i.shortcut ? { current: false } : {}), ...(i.children ? { children: i.children.map(flyoutOf) } : {}) });

/**
 * Owner, 13 Nov: a sub-menu in the open menu (Third Party): a button that opens and closes its links below it,
 * indented (aria-expanded, a chevron). Open while you are on one of its pages, that link marked as the page.
 */
function NavSubGroup({ item, rail, onNavigate }: { item: NavItem; rail: boolean; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const { state } = useLocation();
  const cameFrom = kpiMenuOrigin(pathname, state);
  const here = (item.children ?? []).some((c) => isHere(pathname, c.to) || cameFrom === c.to);
  const [open, setOpen] = useState(here || item.startOpen === true);
  useEffect(() => {
    if (here) setOpen(true);
  }, [here]);
  const id = useId();
  return (
    <div data-subgroup={item.label}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        data-rail-label={tx(item.label)}
        className={`${linkClass(rail)({ isActive: false })} w-full`}
      >
        <NavIcon>{item.icon}</NavIcon>
        <span className={`${labelClass(rail)} min-w-0 flex-1 text-start`}>{tx(item.label)}</span>
        <SmallChevron className={`transition-transform duration-150 ${open ? 'rotate-180' : ''} ${rail ? 'rail:hidden' : ''}`}>{CHEVRON_DOWN}</SmallChevron>
      </button>
      {/* Drawn only while open: a closed sub-menu's links are not on the page (nor in a list of its links). */}
      {open ? (
        <div id={id} className="ms-5 mt-0.5 flex flex-col gap-0.5 border-s border-line ps-1">
          {(item.children ?? []).map((c) => c.shortcut ? (
            <Link key={c.to} to={c.to} className={linkClass(rail, true)({ isActive: false })} onClick={onNavigate} data-rail-label={tx(c.label)}>
              <NavIcon>{c.icon}</NavIcon>
              <span className={labelClass(rail)}>{tx(c.label)}</span>
            </Link>
          ) : (
            <NavLink
              key={c.to}
              to={c.to}
              className={({ isActive }) => linkClass(rail, true)({ isActive: isActive || cameFrom === c.to })}
              onClick={onNavigate}
              data-rail-label={tx(c.label)}
              data-came-from={cameFrom === c.to ? 'true' : undefined}
            >
              <NavIcon>{c.icon}</NavIcon>
              <span className={labelClass(rail)}>{tx(c.label)}</span>
            </NavLink>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function NavGroup({ label, items, onNavigate, chatUnread = 0, trainingOverdue = 0, rail, first = false, flyout }: { label: string; items: NavItem[]; onNavigate?: () => void; chatUnread?: number; trainingOverdue?: number; rail: boolean; first?: boolean; /** 1.23.8: on the rail, one icon with a fly-out list (the Admin group). */ flyout?: ReactNode }) {
  const onRail = useOnRail();
  const goKeys = useGoToKeys();
  // "Dashboard (G then D)": the page's Go to keys in its tooltip (on the rail, its own label says them).
  const goTitle = (to: string, text: string) => {
    const keys = goKeys(to);
    return keys && !onRail ? `${text} (${keys})` : undefined;
  };
  const location = useLocation();
  const cameFrom = kpiMenuOrigin(location.pathname, location.state);
  if (rail && flyout && onRail) {
    return (
      <>
        <div data-rail-divider aria-hidden="true" className="mx-1.5 my-2 hidden border-t border-line rail:block" />
        <SectionLabel rail={rail}>{label}</SectionLabel>
        <FlyoutGroup label={label} icon={flyout} items={items.map(flyoutOf)} onNavigate={onNavigate} />
      </>
    );
  }
  return (
    <>
      {/* On the rail the group names give way to a thin line between the groups. */}
      {rail && !first ? <div data-rail-divider aria-hidden="true" className="mx-1.5 my-2 hidden border-t border-line rail:block" /> : null}
      <SectionLabel rail={rail}>{label}</SectionLabel>
      <div className="flex flex-col gap-0.5">
        {items.map((item) =>
          item.to === '/chat' ? (
            <NavLink key={item.to} to={item.to} className={linkClass(rail)} onClick={onNavigate} aria-label={chatNavLabel(chatUnread)} title={goTitle(item.to, tx(item.label))} data-rail-label={tx(item.label)} data-rail-keys={goKeys(item.to)}>
              {({ isActive }) => (
                <>
                  <span className="relative flex shrink-0">
                    <NavIcon>{item.icon}</NavIcon>
                    <ChatBadge count={chatUnread} active={isActive} />
                  </span>
                  <span className={labelClass(rail)}>{tx(item.label)}</span>
                </>
              )}
            </NavLink>
          ) : item.to === '/training' ? (
            <NavLink
              key={item.to}
              to={item.to}
              className={linkClass(rail)}
              onClick={onNavigate}
              aria-label={trainingOverdue > 0 ? tx('{label}, {count} overdue', { label: tx(item.label), count: trainingOverdue }) : undefined}
              data-rail-label={tx(item.label)}
              data-tour={item.tour}
            >
              {({ isActive }) => (
                <>
                  <span className="relative flex shrink-0">
                    <NavIcon>{item.icon}</NavIcon>
                    <TrainingBadge count={trainingOverdue} active={isActive} />
                  </span>
                  <span className={labelClass(rail)}>{tx(item.label)}</span>
                </>
              )}
            </NavLink>
          ) : item.children?.length ? (
            <NavSubGroup key={item.to} item={item} rail={rail} onNavigate={onNavigate} />
          ) : (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => linkClass(rail)({ isActive: isActive || cameFrom === item.to })}
              onClick={onNavigate}
              title={goTitle(item.to, tx(item.label))}
              data-rail-label={tx(item.label)}
              data-rail-keys={goKeys(item.to)}
              data-tour={item.tour}
              data-came-from={cameFrom === item.to ? 'true' : undefined}
            >
              <NavIcon>{item.icon}</NavIcon>
              <span className={labelClass(rail)}>{tx(item.label)}</span>
            </NavLink>
          ),
        )}
      </div>
    </>
  );
}

/**
 * 1.23.6 "Saved": the searches the person pinned (up to 5, their own or shared with them), each with how
 * many items it finds now — asked for again every minute. The one shown on the Search page is marked.
 */
/** A pinned search's name with how many items it finds ("Open tasks, 3 results"; the count may be "99+"). */
const savedName = (name: string, count: string) => {
  const n = Number(count);
  return plural(Number.isFinite(n) ? n : 100, { one: '{name}, {count} result', other: '{name}, {count} results' }, { name, count });
};

function SavedNav({ onNavigate, rail }: { onNavigate?: () => void; rail: boolean }) {
  const { pinned } = useSavedSearches();
  const counts = useSavedCounts(pinned.map((s) => s.id));
  const { pathname, search } = useLocation();
  const onRail = useOnRail();
  if (pinned.length === 0) return null;
  const here = pathname === '/search' ? everythingFilters(new URLSearchParams(search)) : null;
  // 1.23.8: on the rail the pinned searches (one icon for all) are one Saved icon with a fly-out list.
  if (rail && onRail) {
    return (
      <>
        <div data-rail-divider aria-hidden="true" className="mx-1.5 my-2 hidden border-t border-line rail:block" />
        <SectionLabel rail={rail}>{tx('Saved')}</SectionLabel>
        <FlyoutGroup
          label={tx('Saved')}
          icon={SAVED_ICON}
          onNavigate={onNavigate}
          items={pinned.map((s) => {
            const count = countLabel(counts.data?.[s.id]);
            return {
              key: s.id,
              to: `/search?${savedAddress(s)}`,
              label: count ? `${s.name} · ${count}` : s.name,
              name: count ? savedName(s.name, count) : s.name,
              current: here ? isSavedSearch(here, s) : false,
              icon: SAVED_ICON,
            };
          })}
        />
      </>
    );
  }
  return (
    <>
      {rail ? <div data-rail-divider aria-hidden="true" className="mx-1.5 my-2 hidden border-t border-line rail:block" /> : null}
      <SectionLabel rail={rail}>{tx('Saved')}</SectionLabel>
      <div className="flex flex-col gap-0.5" data-saved-nav>
        {pinned.map((s) => {
          const active = here ? isSavedSearch(here, s) : false;
          const count = countLabel(counts.data?.[s.id]);
          return (
            <Link
              key={s.id}
              to={`/search?${savedAddress(s)}`}
              className={linkClass(rail)({ isActive: active })}
              aria-current={active ? 'page' : undefined}
              aria-label={count ? savedName(s.name, count) : s.name}
              onClick={onNavigate}
              data-rail-label={s.name}
            >
              <NavIcon>
                <path d="M6.5 4h11v16l-5.5-3.8L6.5 20z" />
              </NavIcon>
              <span dir="auto" className={`${labelClass(rail)} min-w-0 flex-1`}>
                {s.name}
              </span>
              {count ? (
                <span aria-hidden="true" className={`flex-none rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${active ? 'bg-black/20 text-white' : 'bg-ground text-ink-2'} ${rail ? 'rail:hidden' : ''}`}>
                  {count}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </>
  );
}

/** The window width at which the menu is always the slim rail (a tablet), and from which it can be folded. */
const RAIL_WIDTHS = '(min-width: 48em) and (max-width: 63.99em)';
const DESKTOP = '(min-width: 64em)';

/** True while the menu beside the page is the icon rail: a tablet, or a desktop with the menu folded. */
function useOnRail(): boolean {
  const tablet = useMediaQuery(RAIL_WIDTHS);
  const desktop = useMediaQuery(DESKTOP);
  const folded = useSidebarCollapsed();
  return tablet || (desktop && folded);
}

/**
 * The name of the rail link under the pointer or the keyboard focus, beside its icon. One floating
 * label for the whole rail, in <body> (the rail's list scrolls, which would cut off a label inside
 * it). It repeats the link's own name, so it is hidden from screen readers. Escape puts it away;
 * the pointer can move onto it without losing it.
 */
function RailTooltip({ root }: { root: RefObject<HTMLElement> }) {
  const onRail = useOnRail();
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const nav = root.current;
    setTip(null);
    if (!nav || !onRail) return;
    const linkOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-rail-label]') : null);
    const onTip = (target: EventTarget | null) => target instanceof Node && Boolean(tipRef.current?.contains(target));
    const show = (link: HTMLElement | null) => {
      if (!link || !nav.contains(link)) return;
      const box = link.getBoundingClientRect();
      // A page with "Go to" keys says them too: "Dashboard · G then D".
      const keys = link.dataset.railKeys;
      setTip({ label: `${link.dataset.railLabel ?? ''}${keys ? ` · ${keys}` : ''}`, top: box.top + box.height / 2, left: farEdge(box, 0) });
    };
    const over = (e: PointerEvent) => {
      const link = linkOf(e.target);
      // A group's icon opens its fly-out list on hover instead (it says the group's name).
      if (e.pointerType !== 'touch' && !link?.hasAttribute('data-flyout')) show(link);
    };
    const out = (e: PointerEvent) => {
      if (!linkOf(e.relatedTarget) && !onTip(e.relatedTarget)) setTip(null);
    };
    const focus = (e: FocusEvent) => show(linkOf(e.target));
    const blur = (e: FocusEvent) => {
      if (!linkOf(e.relatedTarget)) setTip(null);
    };
    const hide = () => setTip(null);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTip(null);
    };
    nav.addEventListener('pointerover', over);
    nav.addEventListener('pointerout', out);
    nav.addEventListener('focusin', focus);
    nav.addEventListener('focusout', blur);
    nav.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    document.addEventListener('keydown', key);
    return () => {
      nav.removeEventListener('pointerover', over);
      nav.removeEventListener('pointerout', out);
      nav.removeEventListener('focusin', focus);
      nav.removeEventListener('focusout', blur);
      nav.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      document.removeEventListener('keydown', key);
    };
  }, [root, onRail]);
  if (!tip) return null;
  return createPortal(
    <div
      ref={tipRef}
      data-rail-tooltip
      aria-hidden="true"
      onPointerLeave={(e) => {
        if (!(e.relatedTarget instanceof Element && e.relatedTarget.closest('[data-rail-label]'))) setTip(null);
      }}
      className="fixed z-[60] flex -translate-y-1/2 items-center ps-3"
      style={{ top: tip.top, ...fromSide(tip.left) }}
    >
      <span className="whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs font-medium text-surface shadow-lift">{tip.label}</span>
    </div>,
    document.body,
  );
}

/**
 * 1.23.8 "Collapse the menu" («) / "Expand the menu" (») at the foot of the desktop menu: folds it to the
 * icon rail and back, saved on the person's account. Desktop only — a tablet always has the rail. On the
 * rail it names itself beside it like the links (data-rail-label).
 */
function FoldButton({ onTabletOpen, tabletOpen = false }: { onTabletOpen?: () => void; tabletOpen?: boolean }) {
  const folded = useSidebarCollapsed();
  const { change, failed } = useSetAppearance();
  // A tablet (owner, 10 Nov): folded by default; unfolding opens the whole menu over the page (not saved).
  const tablet = useMediaQuery(RAIL_WIDTHS);
  const label = tablet || folded ? tx('Expand the menu') : tx('Collapse the menu');
  const toggle = () => {
    if (tablet) return onTabletOpen?.();
    change({ sidebarCollapsed: !folded });
    // Once the menu has its new width (200 ms), the page measures again: the board, Timeline and Calendar
    // fit the room they now have.
    setTimeout(() => window.dispatchEvent(new Event('resize')), 220);
  };
  return (
    <>
    <button
      type="button"
      onClick={toggle}
      aria-expanded={tablet ? tabletOpen : !folded}
      aria-controls={tablet ? undefined : 'main-menu'}
      aria-haspopup={tablet ? 'dialog' : undefined}
      data-rail-label={label}
      className={`${linkClass(true)({ isActive: false })} hidden w-full md:flex`}
    >
      <NavIcon mirror>{tablet || folded ? <path d="M6 7l5 5-5 5M13 7l5 5-5 5" /> : <path d="M18 7l-5 5 5 5M11 7l-5 5 5 5" />}</NavIcon>
      <span className={labelClass(true)}>{label}</span>
    </button>
    {/* The menu narrows back when the fold can't be saved — and says why (the menu itself is too narrow to). */}
    {failed
      ? createPortal(
          <p role="alert" className="fixed bottom-4 start-4 z-[60] max-w-xs rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-medium text-danger shadow-lift">
            {tx('Couldn’t save the menu’s fold. Please try again.')}
          </p>,
          document.body,
        )
      : null}
    </>
  );
}

/**
 * The menu beside the page: from 1024px the full 240px menu, which the person may fold to the icon rail
 * (1.23.8, the « button, saved on their account); on a tablet (768–1023px) always a 64px rail of icons,
 * each with its name for screen readers and as a tooltip; on a phone it folds away behind the ☰ button
 * (MobileMenu in AppShell).
 */
export function Sidebar({ isAdmin, adminMenu = isAdmin, chatUnread = 0, canLead = false, companyManager = false, trainingOverdue = 0, appreciations = false, roomsEnabled = true, monthlyMenu = NO_MONTHLY_MENU }: SidebarProps) {
  const nav = useRef<HTMLElement>(null);
  // 1.23.8 A tablet's unfolded menu: over the page, until a page is chosen, a tap outside or Escape.
  const tablet = useMediaQuery(RAIL_WIDTHS);
  const [overlay, setOverlay] = useState(false);
  useEffect(() => {
    if (!tablet) setOverlay(false);
  }, [tablet]);
  return (
    <>
    <nav
      ref={nav}
      id="main-menu"
      data-tour="menu"
      aria-label={tx('Main')}
      className="sticky top-0 hidden h-screen w-16 flex-none flex-col overflow-hidden border-e border-line bg-surface/95 transition-[width] duration-200 ease-out md:flex lg:w-60 rail:w-16 supports-[height:100dvh]:h-dvh"
    >
      <SidebarBody isAdmin={isAdmin} adminMenu={adminMenu} chatUnread={chatUnread} canLead={canLead} companyManager={companyManager} trainingOverdue={trainingOverdue} appreciations={appreciations} roomsEnabled={roomsEnabled} monthlyMenu={monthlyMenu} rail onTabletOpen={() => setOverlay(true)} tabletOpen={overlay} />
      <RailTooltip root={nav} />
    </nav>
    {overlay ? (
      <MenuDrawer className="hidden md:block lg:hidden" onClose={() => setOverlay(false)}>
        {(close) => (
          <nav aria-label={tx('Main')} className="flex min-h-0 flex-1 flex-col">
            <SidebarBody isAdmin={isAdmin} adminMenu={adminMenu} chatUnread={chatUnread} canLead={canLead} companyManager={companyManager} trainingOverdue={trainingOverdue} appreciations={appreciations} roomsEnabled={roomsEnabled} monthlyMenu={monthlyMenu} onNavigate={close} onCollapse={close} />
          </nav>
        )}
      </MenuDrawer>
    ) : null}
    </>
  );
}

/**
 * The sidebar's inner content — reused by the desktop menu and the phone's menu. `rail`: may become
 * the tablet rail (the desktop menu only; the phone's menu never does).
 */
export function SidebarBody({
  isAdmin,
  adminMenu = isAdmin,
  onNavigate,
  chatUnread = 0,
  canLead = false,
  companyManager = false,
  trainingOverdue = 0,
  appreciations = false,
  roomsEnabled = true,
  monthlyMenu = NO_MONTHLY_MENU,
  rail = false,
  onTabletOpen,
  tabletOpen,
  onCollapse,
  sheet = false,
}: SidebarProps & {
  onNavigate?: () => void;
  /** Phone app (15 Dec 2026): inside the More sheet, which has its own title — no logo row. */
  sheet?: boolean;
  rail?: boolean;
  /** 1.23.8: a tablet's rail opens the whole menu over the page. */
  onTabletOpen?: () => void;
  tabletOpen?: boolean;
  /** 1.23.8: the menu over the page (a tablet) closes with its own "Collapse the menu". */
  onCollapse?: () => void;
}) {
  const person: MenuPerson = { isAdmin, canLead, companyManager, roomsEnabled, monthlyMenu, appreciations };
  // Manage is for people without the Admin group, whose pages are all in there.
  const manage = adminMenu ? [] : manageItems(person);
  // The Settings link's "Go to" keys (G then S), in its tooltip off the rail and in its rail label.
  const settingsKeys = useGoToKeys()('/settings');
  const settingsOnRail = useOnRail();
  const { pathname } = useLocation();
  const list = useRef<HTMLDivElement>(null);
  // 1.23.6: the pinned saved searches need the app's data layer (absent in a bare test render).
  const withData = useContext(QueryClientContext) !== undefined;
  // On a short window the list scrolls: never leave the link of the current page below the fold.
  // The list is scrolled directly — scrollIntoView() also moves the point Tab starts from in
  // Chrome, which made the first Tab skip "Skip to content".
  useEffect(() => {
    const box = list.current;
    const link = box?.querySelector('[aria-current="page"]');
    if (!box || !link) return;
    const view = box.getBoundingClientRect();
    const at = link.getBoundingClientRect();
    const margin = 8;
    if (at.bottom > view.bottom) box.scrollTop += at.bottom - view.bottom + margin;
    else if (at.top < view.top) box.scrollTop -= view.top - at.top + margin;
    // Again when links come or go above it (Management appears once access is known).
  }, [pathname, isAdmin, adminMenu, canLead]);

  return (
    <>
      {/* As tall as the top bar (h-14), so their bottom lines meet as one. The logo: one per theme,
          lazy — the hidden one is never downloaded. */}
      {sheet ? null : (
      <div data-sidebar-brand className={`flex h-14 flex-none items-center justify-center border-b border-line px-5 ${rail ? 'rail:justify-center rail:px-0' : ''}`}>
        <span data-rail-wordmark className={`flex ${rail ? 'rail:hidden' : ''}`}>
          <BrandLogo lazy className="h-9" />
        </span>
        {/* The rail is too narrow for the wordmark: the app's tile mark instead. */}
        {rail ? (
          <span data-rail-mark className="hidden rail:block">
            <Logo size={34} title={tx('MICO360 Tasks')} />
          </span>
        ) : null}
      </div>
      )}

      {/* The rail hides its scrollbar (it would take a sixth of 64px); the edge shadows still say
          there is more, and the current page's link is scrolled into view (above). */}
      {/* Design pass (10 Dec 2026): 8px sides on the rail, so its links are a full 44px wide (they were 43). */}
      <div ref={list} className={`scroll-shadows flex-1 overflow-y-auto px-3 py-3 ${rail ? 'rail:px-2 rail:[scrollbar-width:none] rail:[&::-webkit-scrollbar]:hidden' : ''}`}>
        <NavGroup label={tx('Workspace')} items={WORKSPACE} onNavigate={onNavigate} rail={rail} first />
        <NavGroup label={tx('Projects')} items={PROJECTS} onNavigate={onNavigate} rail={rail} />
        <NavGroup label={tx('Meetings')} items={MEETINGS.filter(isTheirs(person))} onNavigate={onNavigate} rail={rail} />
        <NavGroup label={tx('People')} items={PEOPLE} onNavigate={onNavigate} trainingOverdue={trainingOverdue} rail={rail} />
        {withData ? <SavedNav onNavigate={onNavigate} rail={rail} /> : null}
        <NavGroup label={tx('Communication')} items={COMMUNICATION} onNavigate={onNavigate} chatUnread={chatUnread} rail={rail} />
        {manage.length ? <NavGroup label={tx('Manage')} items={manage} onNavigate={onNavigate} rail={rail} flyout={manage.length > 1 ? MANAGE_GROUP_ICON : undefined} /> : null}
        {adminMenu ? <NavGroup label={tx('Admin')} items={adminItems(person)} onNavigate={onNavigate} rail={rail} flyout={ADMIN_GROUP_ICON} /> : null}
      </div>

      <div className={`border-t border-line px-3 py-2 ${rail ? 'rail:px-2' : ''}`}>
        <NavLink to="/settings" className={linkClass(rail)} onClick={onNavigate} title={settingsKeys && !settingsOnRail ? `${tx('Settings')} (${settingsKeys})` : undefined} data-rail-label={tx('Settings')} data-rail-keys={settingsKeys}>
          <NavIcon>{I.settings}</NavIcon>
          <span className={labelClass(rail)}>{tx('Settings')}</span>
        </NavLink>
        {rail && withData ? <FoldButton onTabletOpen={onTabletOpen} tabletOpen={tabletOpen} /> : null}
        {onCollapse ? (
          <button type="button" onClick={onCollapse} className={`${linkClass(false)({ isActive: false })} w-full`}>
            <NavIcon mirror>
              <path d="M18 7l-5 5 5 5M11 7l-5 5 5 5" />
            </NavIcon>
            <span className={labelClass(false)}>{tx('Collapse the menu')}</span>
          </button>
        ) : null}
        <div className={`px-3 pt-2 text-[11px] text-ink-3 ${rail ? 'rail:px-0 rail:text-center' : ''}`}>
          <span data-rail-version-brand className={rail ? 'rail:hidden' : ''}>
            <span className="gradient-text font-semibold">{tx('MICO360')}</span> ·{' '}
          </span>
          v{RUNNING_BUILD.version}
        </div>
      </div>
    </>
  );
}
