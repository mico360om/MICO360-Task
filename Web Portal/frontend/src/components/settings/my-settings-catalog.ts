/**
 * The personal Settings page (/settings; owner, 14 Dec 2026: "update the employee and manager settings page"): every
 * card it can show, in its category, with the words the search box looks through. Who sees a card (a Manager's
 * two-step, the management summary, an administrator's Projects…) is decided by `mySettingsEntries`, from the same
 * rules the cards used before. SettingsPage.hub.test checks that nothing that was on the page is lost, for each role.
 */
import { matchesWords } from '../settings-hub/search';
import type { HubCategory } from '../settings-hub/SettingsCategoryNav';

export type MySettingsCategoryId = 'profile' | 'security' | 'notifications' | 'calendar' | 'display' | 'other';

export const MY_SETTINGS_CATEGORIES: readonly (HubCategory & { id: MySettingsCategoryId })[] = [
  { id: 'profile', label: 'Your profile' },
  { id: 'security', label: 'Sign-in & security' },
  { id: 'notifications', label: 'Notifications & emails' },
  { id: 'calendar', label: 'Calendar & time' },
  { id: 'display', label: 'App & display' },
  { id: 'other', label: 'Other' },
];

export type MySettingId =
  | 'profile'
  | 'session'
  | 'two-step'
  | 'devices'
  | 'notifications'
  | 'push'
  | 'sms'
  | 'daily-email'
  | 'weekly-summary'
  | 'dates'
  | 'calendar-feed'
  | 'appearance'
  | 'my-projects'
  | 'microsoft-teams';

export interface MySettingEntry {
  id: MySettingId;
  category: MySettingsCategoryId;
  /** The card's title (its h3). */
  title: string;
  /** What it is, in one plain line (searched). */
  description: string;
  /** Other words people may look for it by (searched, never shown). */
  keywords: readonly string[];
  /** Takes the whole row. */
  wide?: boolean;
}

export const MY_SETTINGS: readonly MySettingEntry[] = [
  {
    id: 'profile', category: 'profile', title: 'Profile', wide: true,
    description: 'Your photo, name, email and role.',
    keywords: ['photo', 'picture', 'avatar', 'image', 'name', 'username', 'email', 'role', 'account'],
  },
  {
    id: 'session', category: 'security', title: 'Security & session',
    description: 'How long you stay signed in, changing your password, and signing out.',
    keywords: ['password', 'change password', 'sign out', 'log out', 'logout', 'session', 'keep me signed in', 'remember'],
  },
  {
    id: 'two-step', category: 'security', title: 'Two-step sign-in',
    description: 'A code when you sign in on a new browser, by email or SMS, and your trusted browsers.',
    keywords: ['two-step', '2fa', 'mfa', 'code', 'otp', 'verification', 'trusted browsers', 'sms', 'email'],
  },
  {
    id: 'devices', category: 'security', title: 'Your devices', wide: true,
    description: 'Where you are signed in, and signing other devices out.',
    keywords: ['devices', 'sessions', 'phone', 'computer', 'browser', 'sign out', 'log out', 'signed in'],
  },
  {
    id: 'notifications', category: 'notifications', title: 'Notifications', wide: true,
    description: 'What reaches you in the app, by phone push and by email; quiet hours, pause, and a reminder before due.',
    keywords: ['bell', 'alerts', 'push', 'email', 'quiet hours', 'pause', 'mute', 'reminder', 'due', 'mentions', 'channels', 'do not disturb'],
  },
  {
    id: 'push', category: 'notifications', title: 'Notices on this device',
    description: 'Phone notices on this browser or installed app, also when the site is closed.',
    keywords: ['push', 'phone', 'browser', 'device', 'installed app', 'notifications', 'alerts'],
  },
  {
    id: 'sms', category: 'notifications', title: 'SMS',
    description: 'Your mobile number, and the text messages you get, such as for Super Urgent tasks.',
    keywords: ['sms', 'text', 'messages', 'mobile', 'phone number', 'super urgent', 'meeting', 'approval', 'overdue'],
  },
  {
    id: 'daily-email', category: 'notifications', title: 'Daily email', wide: true,
    description: 'One email each morning with your day: what you choose to have in it, and when it comes.',
    keywords: ['email', 'morning', 'digest', 'summary', 'time', 'preview', 'test'],
  },
  {
    id: 'weekly-summary', category: 'notifications', title: 'Weekly management summary', wide: true,
    description: 'A short email each week about the projects you can see on the Management page.',
    keywords: ['weekly', 'management', 'summary', 'email', 'report', 'projects'],
  },
  {
    id: 'dates', category: 'calendar', title: 'Calendar & dates',
    description: 'The first day of your week, and your time zone.',
    keywords: ['week starts', 'week start', 'time zone', 'timezone', 'saturday', 'sunday', 'monday', 'dates', 'calendar'],
  },
  {
    id: 'calendar-feed', category: 'calendar', title: 'Calendar feed',
    description: 'A private link that puts your tasks and meetings in Outlook, Google Calendar or your phone’s calendar.',
    keywords: ['ical', 'ics', 'outlook', 'google calendar', 'subscribe', 'link', 'sync', 'phone'],
  },
  {
    id: 'appearance', category: 'display', title: 'Appearance', wide: true,
    description: 'Theme, row spacing, the side menu and the board’s column width.',
    keywords: ['theme', 'dark', 'light', 'mode', 'rows', 'density', 'compact', 'detailed', 'side menu', 'sidebar', 'columns', 'width', 'display', 'language', 'arabic', 'العربية'],
  },
  {
    id: 'my-projects', category: 'other', title: 'Projects',
    description: 'Show only the projects you own, manage or are on the team of.',
    keywords: ['my projects', 'only', 'filter', 'lists'],
  },
  {
    id: 'microsoft-teams', category: 'other', title: 'Microsoft Teams',
    description: 'Connect your Microsoft account so the meetings you organize can get a Teams link.',
    keywords: ['microsoft', 'teams', 'outlook', 'office', 'meeting link', 'connect', 'video call'],
  },
];

/** Who sees which card: the same rules as before the redesign. */
export interface MySettingsAccess {
  /** Administrators and company Managers take two-step sign-in. */
  twoStep: boolean;
  /** May see the Management page (an administrator, or someone who runs a project). */
  management: boolean;
  /** Administrators: "Show my projects only". */
  admin: boolean;
  /** Microsoft Teams links are set up on this site. */
  teams: boolean;
  /** "Sign in as": the person's own password, two-step, devices and calendar link are theirs alone. */
  impersonating: boolean;
}

/** The cards this person sees, with the ones left alone in their row made wide. */
export function mySettingsEntries(a: MySettingsAccess): MySettingEntry[] {
  const shown = MY_SETTINGS.filter((e) => {
    switch (e.id) {
      case 'two-step':
        return a.twoStep && !a.impersonating;
      case 'devices':
      case 'calendar-feed':
        return !a.impersonating;
      case 'weekly-summary':
        return a.management;
      case 'my-projects':
        return a.admin;
      case 'microsoft-teams':
        return a.teams;
      default:
        return true;
    }
  });
  // A card that would sit alone in its row of two takes the whole row.
  return shown.map((e) => {
    if (e.wide) return e;
    const halves = shown.filter((x) => x.category === e.category && !x.wide);
    return halves.length % 2 === 1 && halves[halves.length - 1] === e ? { ...e, wide: true } : e;
  });
}

/** Does this card match the search? Every word typed must start a word of its title, description, keywords or category. */
export function matchesMySetting(entry: MySettingEntry, query: string): boolean {
  const category = MY_SETTINGS_CATEGORIES.find((c) => c.id === entry.category)?.label ?? '';
  return matchesWords([entry.title, entry.description, entry.keywords.join(' '), category], query);
}
