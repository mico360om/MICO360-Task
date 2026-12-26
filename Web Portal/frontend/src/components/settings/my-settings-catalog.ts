/**
 * The personal Settings page (/settings). My settings v2 (owner, 16 Dec 2026: "improve the complete employees setting
 * page"): a short profile header, then one category at a time — a menu on the left on a computer, a list that opens
 * each category on a phone (like a phone's own settings). Every card the page can show sits in a category, with the
 * words the search looks through. Who sees a card is decided by `mySettingsEntries`; deep links (#notifications,
 * #daily-email, #time-zone…) by `resolveSettingsHash`.
 */
import { msg } from '../../lib/i18n';
import { matchesWords } from '../settings-hub/search';
import type { SettingIconName } from '../settings-hub/SettingIcon';

export type MySettingsCategoryId = 'account' | 'security' | 'notifications' | 'emails' | 'calendar' | 'display' | 'other';

export interface MySettingsCategory {
  id: MySettingsCategoryId;
  label: string;
  /** One plain line: what is in it (the phone's list, the category's heading). */
  hint: string;
  icon: SettingIconName;
}

export const MY_SETTINGS_CATEGORIES: readonly MySettingsCategory[] = [
  { id: 'account', label: msg('Profile'), hint: msg('Your name, designation, photo, mobile number and birthday'), icon: 'user' },
  { id: 'security', label: msg('Sign-in & security'), hint: msg('Password, devices and signing out'), icon: 'key' },
  { id: 'notifications', label: msg('Notifications'), hint: msg('What reaches you, and how'), icon: 'bell' },
  { id: 'emails', label: msg('Emails'), hint: msg('Your daily and weekly emails'), icon: 'mail' },
  { id: 'calendar', label: msg('Calendar & time'), hint: msg('Week start, time zone and calendar link'), icon: 'week' },
  { id: 'display', label: msg('Look & language'), hint: msg('Theme, language, layout and shortcuts'), icon: 'palette' },
  { id: 'other', label: msg('Projects & apps'), hint: msg('Your project list and Microsoft Teams'), icon: 'projects' },
];

export type MySettingId =
  | 'profile'
  | 'birthday'
  | 'session'
  | 'two-step'
  | 'devices'
  | 'notifications'
  | 'push'
  | 'learning-reminders'
  | 'daily-email'
  | 'weekly-summary'
  | 'dates'
  | 'calendar-feed'
  | 'calendar-links'
  | 'appearance'
  | 'layout'
  | 'shortcuts'
  | 'weather'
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
}

export const MY_SETTINGS: readonly MySettingEntry[] = [
  {
    id: 'profile', category: 'account', title: 'Your details',
    description: 'Your name, designation, photo, mobile number, email and role.',
    keywords: ['photo', 'picture', 'avatar', 'image', 'name', 'username', 'email', 'role', 'account', 'phone', 'mobile', 'number', 'designation', 'job title', 'company', 'department', 'profile'],
  },
  {
    // Birthdays (20 Dec 2026): day and month (the year optional) and whether colleagues are told.
    id: 'birthday', category: 'account', title: 'Birthday',
    description: 'Your birthday (day and month), and whether colleagues are told on the day.',
    keywords: ['birthday', 'date of birth', 'dob', 'born', 'celebrate', 'cake', 'privacy', 'share', 'colleagues'],
  },
  {
    id: 'session', category: 'security', title: 'Password & signing out',
    description: 'How long you stay signed in, changing your password, and signing out.',
    keywords: ['password', 'change password', 'sign out', 'log out', 'logout', 'session', 'keep me signed in', 'remember', 'security'],
  },
  {
    id: 'two-step', category: 'security', title: 'Two-step sign-in',
    description: 'A code when you sign in on a new browser, and your trusted browsers.',
    keywords: ['two-step', '2fa', 'mfa', 'code', 'otp', 'verification', 'trusted browsers', 'sms', 'email', 'whatsapp'],
  },
  {
    id: 'devices', category: 'security', title: 'Your devices',
    description: 'Where you are signed in, and signing other devices out.',
    keywords: ['devices', 'sessions', 'phone', 'computer', 'browser', 'sign out', 'log out', 'signed in'],
  },
  {
    id: 'notifications', category: 'notifications', title: 'What reaches you',
    description: 'Each kind of notice in the app, on your phone, by email and by text; quiet hours, pause and a test.',
    keywords: ['notifications', 'bell', 'alerts', 'push', 'email', 'sms', 'text', 'whatsapp', 'super urgent', 'urgent', 'quiet hours', 'pause', 'mute', 'reminder', 'due', 'mentions', 'channels', 'do not disturb', 'preset', 'test', 'automatic rules'],
  },
  {
    id: 'push', category: 'notifications', title: 'Notices on this device',
    description: 'Phone notices on this browser or installed app, also when the site is closed.',
    keywords: ['push', 'phone', 'browser', 'device', 'installed app', 'notifications', 'alerts'],
  },
  {
    id: 'learning-reminders', category: 'notifications', title: 'Learning reminders',
    description: 'Your daily learning goal, and how often you are reminded to finish your courses.',
    keywords: ['learning', 'training', 'course', 'courses', 'goal', 'minutes', 'streak', 'reminder', 'reminders', 'well done', 'learning hub'],
  },
  {
    id: 'daily-email', category: 'emails', title: 'Daily email',
    description: 'One email each morning with your day: what is in it, and when it comes.',
    keywords: ['email', 'morning', 'digest', 'summary', 'time', 'preview', 'test'],
  },
  {
    id: 'weekly-summary', category: 'emails', title: 'Weekly management summary',
    description: 'A short email each week about the projects you can see on the Management page.',
    keywords: ['weekly', 'management', 'summary', 'email', 'report', 'projects'],
  },
  {
    id: 'dates', category: 'calendar', title: 'Week & time zone',
    description: 'The first day of your week, and your time zone.',
    keywords: ['week starts', 'week start', 'time zone', 'timezone', 'saturday', 'sunday', 'monday', 'dates', 'calendar'],
  },
  {
    id: 'calendar-feed', category: 'calendar', title: 'Calendar feed',
    description: 'A private link that puts your tasks and meetings in Outlook, Google Calendar or your phone’s calendar.',
    keywords: ['ical', 'ics', 'outlook', 'google calendar', 'subscribe', 'link', 'sync', 'phone'],
  },
  {
    // Calendar integration (18 Dec 2026): Google / Outlook calendars shown on my Calendar (only to me).
    id: 'calendar-links', category: 'calendar', title: 'Your other calendars',
    description: 'Show your Google or Outlook calendar on the Calendar page. Only you see it.',
    keywords: ['google calendar', 'outlook', 'ical', 'ics', 'import', 'personal', 'calendar link', 'external'],
  },
  {
    id: 'appearance', category: 'display', title: 'Look & language',
    description: 'Light, dark or automatic, and the website’s language.',
    keywords: ['theme', 'dark', 'light', 'auto', 'mode', 'look', 'display', 'language', 'arabic', 'english', 'العربية'],
  },
  {
    id: 'layout', category: 'display', title: 'Layout',
    description: 'Row spacing, the side menu and the board’s column width.',
    keywords: ['rows', 'density', 'compact', 'comfortable', 'detailed', 'side menu', 'sidebar', 'columns', 'width', 'board'],
  },
  {
    id: 'weather', category: 'display', title: 'Weather',
    description: 'The weather on the top bar: shown or hidden, in °C or °F.',
    keywords: ['weather', 'temperature', 'celsius', 'fahrenheit', 'forecast', 'city', 'top bar'],
  },
  {
    id: 'shortcuts', category: 'display', title: 'Keyboard shortcuts',
    description: 'Single-key shortcuts like N for a new task, and the list of every shortcut.',
    keywords: ['keyboard', 'shortcuts', 'keys', 'hotkeys', 'single-key'],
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

/** Who sees which card. */
export interface MySettingsAccess {
  /** Administrators and company Managers take two-step sign-in. */
  twoStep: boolean;
  /** May see the Management page (an administrator, or someone who runs a project). */
  management: boolean;
  /** Administrators and company Managers: "Show my projects only". */
  ownProjects: boolean;
  /** Microsoft Teams links are set up on this site. */
  teams: boolean;
  /** "Sign in as": the person's own password, two-step, devices and calendar link are theirs alone. */
  impersonating: boolean;
}

/** The cards this person sees: what doesn't apply to them is left out (an employee has no two-step or Projects card). */
export function mySettingsEntries(a: MySettingsAccess): MySettingEntry[] {
  return MY_SETTINGS.filter((e) => {
    switch (e.id) {
      case 'two-step':
        return a.twoStep && !a.impersonating;
      case 'devices':
      case 'calendar-feed':
      case 'calendar-links':
        return !a.impersonating;
      case 'weekly-summary':
        return a.management;
      case 'my-projects':
        return a.ownProjects;
      case 'microsoft-teams':
        return a.teams;
      default:
        return true;
    }
  });
}

/** The categories that have at least one card for this person, in order. */
export function categoriesWith(entries: readonly MySettingEntry[]): MySettingsCategory[] {
  return MY_SETTINGS_CATEGORIES.filter((c) => entries.some((e) => e.category === c.id));
}

/** Does this card match the search? Every word typed must start a word of its title, description, keywords or category. */
export function matchesMySetting(entry: MySettingEntry, query: string): boolean {
  const category = MY_SETTINGS_CATEGORIES.find((c) => c.id === entry.category)?.label ?? '';
  return matchesWords([entry.title, entry.description, entry.keywords.join(' '), category], query);
}

/** Places other pages and emails link to, older than the categories (1.22–1.39), and the card each one is. */
const OLD_ANCHORS: Record<string, MySettingId> = {
  'time-zone': 'dates',
  sms: 'notifications',
  'web-push': 'push',
  'settings-profile': 'profile',
  'settings-security': 'session',
  'settings-notifications': 'notifications',
  'settings-calendar': 'dates',
  'settings-display': 'appearance',
  'settings-other': 'my-projects',
};

/**
 * Where a link into the page goes: `#notifications` (a category and its main card), `#daily-email` (a card, in its
 * category), the old places (#time-zone…). A card or category this person doesn't have, or no hash: no category (the
 * phone's list; the first category on a computer).
 */
export function resolveSettingsHash(hash: string, entries: readonly MySettingEntry[]): { category: MySettingsCategoryId | null; card: MySettingId | null } {
  let key = hash.replace(/^#/, '').trim();
  try {
    key = decodeURIComponent(key);
  } catch {
    // A broken link: taken as it is.
  }
  if (!key) return { category: null, card: null };
  const cardId = entries.find((e) => e.id === key)?.id ?? OLD_ANCHORS[key];
  const card = cardId ? entries.find((e) => e.id === cardId) : undefined;
  if (card) return { category: card.category, card: card.id };
  const category = categoriesWith(entries).find((c) => c.id === key);
  return category ? { category: category.id, card: null } : { category: null, card: null };
}
