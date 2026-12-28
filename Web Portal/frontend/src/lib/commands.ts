import { t } from './i18n';
import { taskNumberKeys } from './task-number';

/** A navigable destination the command palette can jump to. */
export interface NavCommand {
  id: string;
  label: string;
  to: string;
  keywords: string[];
  admin?: boolean;
  /** Only for administrators and the people who run a project (the Management page). */
  leads?: boolean;
  /** Manager role (10 Dec 2026): an admin page a company Manager has too (Reports: their companies'). */
  managers?: boolean;
  /** Monthly reports (20 Dec 2026): only for the people the menu shows that page to (lib/monthly-reports-access). */
  monthly?: 'reports' | 'management';
  /** Meeting rooms: not offered while an administrator has turned rooms off. */
  rooms?: boolean;
  /** Also the Appreciation managers' page (the server's answer, as in the menu). */
  appreciations?: boolean;
}

/** What the caller knows of the person, beyond their roles: decides the pages the menu hides from them. */
export interface NavAccess {
  /** An administrator with Manager View off: the Admin pages. */
  settingsAdmin: boolean;
  companyManager: boolean;
  roomsEnabled: boolean;
  appreciations: boolean;
}

/**
 * May this person open the page a command goes to? The menu's own rules (21 Dec 2026: the search offered an
 * administrator's pages by their address alone, so a company Manager was never offered Birthdays).
 */
export function canOpenNav(to: string, access: NavAccess): boolean {
  const c = NAV_COMMANDS.find((x) => x.to === to);
  if (c?.rooms && !access.roomsEnabled) return false;
  if (c?.appreciations) return access.appreciations;
  return access.settingsAdmin || !to.startsWith('/admin/') || (c?.managers === true && access.companyManager);
}

/** Which monthly-report pages the person has (none unless the caller says: the server decides, lib/monthly-reports-access). */
export interface MonthlyPages {
  reports: boolean;
  management: boolean;
}
const NO_MONTHLY: MonthlyPages = { reports: false, management: false };

export const NAV_COMMANDS: NavCommand[] = [
  { id: 'dashboard', label: 'Dashboard', to: '/dashboard', keywords: ['home', 'overview'] },
  { id: 'my-tasks', label: 'My Tasks', to: '/my-tasks', keywords: ['tasks', 'mine', 'todo'] },
  { id: 'my-action-items', label: 'My Action Items', to: '/my-action-items', keywords: ['action items', 'actions'] },
  { id: 'bookmarks', label: 'Bookmarks', to: '/bookmarks', keywords: ['bookmark', 'saved tasks'] },
  { id: 'starred', label: 'Starred', to: '/starred', keywords: ['stars', 'favourites', 'favorites'] },
  { id: 'board', label: 'Kanban Board', to: '/board', keywords: ['kanban', 'board'] },
  { id: 'projects', label: 'Projects', to: '/projects', keywords: ['project'] },
  { id: 'departments', label: 'Departments', to: '/departments', keywords: ['department', 'dept', 'teams', 'heads'] },
  { id: 'calendar', label: 'Calendar', to: '/calendar', keywords: ['schedule', 'due dates'] },
  { id: 'timeline', label: 'Timeline', to: '/timeline', keywords: ['gantt', 'roadmap', 'milestones', 'targets', 'late projects'] },
  { id: 'workload', label: 'Workload', to: '/workload', keywords: ['capacity', 'load', 'busy', 'daily limit', 'rebalance'] },
  { id: 'templates', label: 'Templates', to: '/templates', keywords: ['template', 'standard tasks', 'project template', 'task template'] },
  { id: 'meetings', label: 'Meetings', to: '/meetings', keywords: ['meeting', 'minutes', 'mom'] },
  { id: 'decisions', label: 'Decisions', to: '/decisions', keywords: ['decision', 'decided by', 'what was decided'] },
  { id: 'rooms', label: 'Rooms', to: '/rooms', keywords: ['room', 'book a room', 'meeting room'], rooms: true },
  { id: 'performance', label: 'My performance', to: '/performance', keywords: ['kpi', 'kpis', 'performance'] },
  { id: 'training', label: 'Learning Hub', to: '/training', keywords: ['learning', 'training', 'courses', 'certificates'] },
  { id: 'chat', label: 'Chat', to: '/chat', keywords: ['messages', 'talk'] },
  { id: 'mico-ai', label: 'MICO AI', to: '/mico-ai', keywords: ['ai', 'ask', 'assistant', 'question', 'chatbot'] },
  { id: 'activity', label: 'Activity', to: '/activity', keywords: ['feed', 'history'] },
  { id: 'notifications', label: 'Notifications', to: '/notifications', keywords: ['alerts', 'bell'] },
  // Birthdays (20 Dec 2026): today's birthdays (everyone) and the Birthdays page (administrators, company Managers).
  { id: 'birthdays-today', label: 'Today’s birthdays', to: '/birthdays', keywords: ['birthday', 'birthdays', 'celebrate', 'cake'] },
  // Monthly reports (20 Dec 2026): the reports this person writes or reviews, and the administrators' setup.
  { id: 'monthly-reports', label: 'Monthly reports', to: '/monthly-reports', keywords: ['monthly report', 'monthly reports', 'report to fill in', 'report to review', 'submit report'], monthly: 'reports' },
  // Management reports (20 Dec 2026): only for administrators and the people on a distribution list (the menu's rule).
  { id: 'management-reports', label: 'Management reports', to: '/management-reports', keywords: ['management report', 'management reports', 'consolidated report', 'monthly management report'], monthly: 'management' },
  { id: 'admin-monthly-reports', label: 'Monthly reports setup', to: '/admin/monthly-reports', keywords: ['monthly report', 'monthly reports', 'report template', 'assignments', 'distribution', 'management report'], admin: true },
  { id: 'admin-birthdays', label: 'Birthdays', to: '/admin/birthdays', keywords: ['birthday', 'birthdays', 'upcoming', 'missing', 'date of birth'], admin: true, managers: true },
  { id: 'room-approvals', label: 'Room approvals', to: '/admin/room-approvals', keywords: ['room approval', 'approve bookings'], admin: true, managers: true, rooms: true },
  { id: 'automatic-rules', label: 'Automatic rules', to: '/admin/settings/rules', keywords: ['automation', 'automatic rule'], admin: true, managers: true },
  { id: 'management', label: 'Management', to: '/management', keywords: ['health', 'red amber green', 'leadership', 'overview', 'inspections', 'overloaded'], leads: true },
  { id: 'reports', label: 'Reports', to: '/reports', keywords: ['analytics', 'stats', 'charts', 'trends'], admin: true, managers: true },
  { id: 'settings', label: 'Settings', to: '/settings', keywords: ['preferences'] },
  { id: 'profile', label: 'Profile', to: '/profile', keywords: ['account', 'me'] },
  { id: 'my-appreciations', label: 'My appreciations', to: '/appreciations/mine', keywords: ['appreciation', 'thank a colleague', 'give appreciation'] },
  { id: 'recycle-bin', label: 'Recycle Bin', to: '/recycle-bin', keywords: ['deleted', 'trash', 'restore'], leads: true },
  { id: 'about', label: 'About and version history', to: '/about', keywords: ['version', 'release', 'changelog', 'what’s new', 'whats new', 'updates'] },
  { id: 'admin-users', label: 'User Management', to: '/admin/users', keywords: ['users', 'people', 'team', 'admin'], admin: true },
  { id: 'admin-companies', label: 'Companies', to: '/admin/companies', keywords: ['company', 'companies', 'logo', 'admin'], admin: true },
  { id: 'admin-clients', label: 'Clients', to: '/admin/clients', keywords: ['client', 'client accounts', 'third party'], admin: true },
  { id: 'admin-guests', label: 'Guest contacts', to: '/admin/guests', keywords: ['guest', 'guests', 'third party'], admin: true },
  { id: 'admin-appreciations', label: 'Appreciations', to: '/admin/appreciations', keywords: ['appreciation', 'thank'], appreciations: true },
  { id: 'admin-rooms', label: 'Manage rooms', to: '/admin/rooms', keywords: ['buildings', 'door screens'], admin: true, rooms: true },
  { id: 'admin-ai', label: 'AI Management', to: '/admin/ai', keywords: ['ai', 'models', 'providers', 'admin'], admin: true },
  { id: 'admin-settings', label: 'System Settings', to: '/admin/settings', keywords: ['system', 'admin', 'config'], admin: true },
  { id: 'admin-notifications', label: 'Notification & Scheduling', to: '/admin/settings/notifications', keywords: ['reminders', 'holidays', 'working days', 'working hours', 'quiet hours', 'escalation', 'schedule', 'admin'], admin: true },
  { id: 'admin-learning-tracking', label: 'Learning Hub tracking', to: '/training/manage?tab=reports', keywords: ['learning', 'training', 'courses', 'completion', 'overdue', 'reminder', 'progress'], admin: true },
  { id: 'admin-system-usage', label: 'System Usage', to: '/admin/system-usage', keywords: ['storage', 'disk', 'space', 'hosting', 'usage'], admin: true },
  { id: 'admin-backups', label: 'Backups', to: '/admin/backups', keywords: ['backup', 'restore', 'copy', 'recovery', 'google drive'], admin: true },
  { id: 'admin-error-log', label: 'Error Log', to: '/admin/error-log', keywords: ['errors', 'logs'], admin: true },
  { id: 'admin-audit', label: 'Audit Logs', to: '/admin/audit', keywords: ['audit', 'logs', 'admin'], admin: true },
];

/**
 * A task number as people type it (1.22.3, lib/task-number) — MICO-142, mico 142, MICO142, MICO_142,
 * #MICO-142 — in a command whose spaces are collapsed; `commandKey` then reads it (or turns it down).
 */
const TASK_KEY = /#? ?[A-Za-z][A-Za-z0-9]*(?: ?[-_‐-―−] ?| )?\d+/.source;
/**
 * A number with its hyphen, as numbers were always written ("MICO-7", any code; a dash a phone types,
 * or spaces around it, too): a command straight away. 1.22.3 review: complete, assign and move read
 * only this form, as on 1.22.2 — "close door 3" or "done step 1" is an ordinary search.
 */
const HYPHENATED = /^([A-Za-z][A-Za-z0-9]*) ?[-‐-―−] ?(\d+)$/;

export type ParsedCommand =
  | { type: 'assign'; taskKey: string; assignee: string }
  | { type: 'complete'; taskKey: string }
  | { type: 'move'; taskKey: string; status: string }
  /**
   * `onlyIfFound`: a number typed loosely, alone ("mico 142", "MICO142") or after "open" ("open mico
   * 142") — offered only once the search finds a task with that number, so a plain search such as
   * "phase 2" or "open phase 2" still opens its first result.
   */
  | { type: 'open'; taskKey: string; onlyIfFound?: true }
  | { type: 'navigate'; to: string; label: string };

/**
 * The task number a command names, as the palette shows it: "MICO-142" for one number however it
 * was typed; what was typed for a run-together one that may be several ("HR214": HR-214, HR2-14 or
 * HR21-4 — commandTaskKeys); null when it isn't a task number.
 */
function commandKey(typed: string): { key: string; hyphenated: boolean } | null {
  const text = typed.trim().replace(/^# ?/, '');
  const apart = HYPHENATED.exec(text);
  if (apart) return { key: `${apart[1]}-${apart[2]}`.toUpperCase(), hyphenated: true };
  const keys = taskNumberKeys(text);
  if (keys.length === 0) return null;
  return { key: keys.length === 1 ? keys[0]! : text.toUpperCase(), hyphenated: false };
}

/** The numbers a command's task may have: what it says, then every split of a run-together one ("HR214" → HR-214, HR2-14, HR21-4). */
export function commandTaskKeys(taskKey: string): string[] {
  return [...new Set([taskKey.toUpperCase(), ...taskNumberKeys(taskKey)])];
}

/** Find a single nav destination whose label/keywords match the query, best-effort. */
export function findNav(query: string, isAdmin: boolean, leads = isAdmin, companyManager = false, monthly: MonthlyPages = NO_MONTHLY): NavCommand | undefined {
  return matchNavCommands(query, isAdmin, leads, companyManager, monthly)[0];
}

/**
 * Filter nav destinations by a free-text query (matches the label or any keyword). An empty
 * query returns them all. Admin-only destinations are hidden unless `isAdmin`; the Management page
 * unless `leads` (an administrator, or someone who runs a project).
 */
export function matchNavCommands(query: string, isAdmin: boolean, leads = isAdmin, companyManager = false, monthly: MonthlyPages = NO_MONTHLY): NavCommand[] {
  const q = query.trim().toLowerCase();
  const visible = NAV_COMMANDS.filter((c) => !(c.admin && !isAdmin && !(c.managers && companyManager)) && !(c.leads && !leads && !companyManager) && !(c.monthly && !monthly[c.monthly]));
  if (!q) return visible;
  // Rank by match quality so e.g. "board" prefers "Kanban Board" over "Dashboard" (contains "board").
  const score = (c: NavCommand): number => {
    const label = c.label.toLowerCase();
    // The page's name as the person reads it too (Arabic).
    const shown = t(c.label).toLowerCase();
    if (label === q || shown === q || c.keywords.includes(q)) return 0;
    if (label.startsWith(q) || shown.startsWith(q) || c.keywords.some((k) => k.startsWith(q))) return 1;
    if (label.includes(q) || shown.includes(q) || c.keywords.some((k) => k.includes(q))) return 2;
    return 99;
  };
  return visible
    .map((c) => ({ c, s: score(c) }))
    .filter((x) => x.s < 99)
    .sort((a, b) => a.s - b.s)
    .map((x) => x.c);
}

/**
 * Parse an imperative command string into an executable action. Returns null when the input is
 * plain search text. Recognises: assign/move/complete/open <KEY>, a bare task key, and "go to <page>".
 */
export function parseCommand(input: string, isAdmin = true, leads = isAdmin, companyManager = false, monthly: MonthlyPages = NO_MONTHLY): ParsedCommand | null {
  const text = input.trim().replace(/\s+/g, ' ');
  if (!text) return null;

  // Changing a task takes its number with the hyphen (1.22.3 review): "close door 3" stays a search,
  // and a run-together "complete hr214" never picks HR-214 or HR2-14 by itself.
  let m = new RegExp(`^assign\\s+(${TASK_KEY})\\s+to\\s+(.+)$`, 'i').exec(text);
  let key = m ? commandKey(m[1]!) : null;
  if (m && key?.hyphenated) return { type: 'assign', taskKey: key.key, assignee: m[2]!.trim() };

  m = new RegExp(`^move\\s+(${TASK_KEY})\\s+to\\s+(.+)$`, 'i').exec(text);
  key = m ? commandKey(m[1]!) : null;
  if (m && key?.hyphenated) return { type: 'move', taskKey: key.key, status: m[2]!.trim() };

  m = new RegExp(`^(?:complete|done|finish|close)\\s+(${TASK_KEY})$`, 'i').exec(text);
  key = m ? commandKey(m[1]!) : null;
  if (key?.hyphenated) return { type: 'complete', taskKey: key.key };

  // Opening one, or just a number: the hyphenated one is a command straight away; a loosely typed
  // one ("open mico 142", "mico142", "open phase 2") once the search finds that task.
  m = new RegExp(`^(?:open\\s+)?(${TASK_KEY})$`, 'i').exec(text);
  key = m ? commandKey(m[1]!) : null;
  if (key) return key.hyphenated ? { type: 'open', taskKey: key.key } : { type: 'open', taskKey: key.key, onlyIfFound: true };

  m = /^(?:go ?to|open|navigate to)\s+(.+)$/i.exec(text);
  if (m) {
    const nav = findNav(m[1]!.trim(), isAdmin, leads, companyManager, monthly);
    return nav ? { type: 'navigate', to: nav.to, label: nav.label } : null;
  }

  return null;
}
