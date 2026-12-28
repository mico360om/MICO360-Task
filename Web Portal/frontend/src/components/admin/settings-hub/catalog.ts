/**
 * System Settings (owner, 12 Dec 2026: "Improve the Admin/System Settings page design"): every setting and settings
 * page the hub shows, in its category, with the words the search box looks through. The page draws each entry: a
 * `link` entry is a card that opens its own page; an `inline` entry is a card whose controls are on the hub itself.
 * Keep this list and the page in step — SystemSettingsPage.hub.test checks that nothing that was on the page is lost.
 */

import type { SettingIconName } from '../../settings-hub/SettingIcon';
import { matchesWords } from '../../settings-hub/search';
import { msg, t } from '../../../lib/i18n';

export type SettingsCategoryId = 'company' | 'work' | 'meetings' | 'notifications' | 'security' | 'ai' | 'data' | 'logs' | 'learning';

export interface SettingsCategory {
  id: SettingsCategoryId;
  label: string;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  { id: 'company', label: msg('Company & people') },
  { id: 'work', label: msg('Work') },
  { id: 'meetings', label: msg('Meetings & rooms') },
  { id: 'notifications', label: msg('Notifications') },
  { id: 'security', label: msg('Security & sign-in') },
  { id: 'ai', label: msg('AI') },
  { id: 'data', label: msg('Data & backups') },
  { id: 'logs', label: msg('Logs') },
  { id: 'learning', label: msg('Learning') },
];

export type SettingIcon = SettingIconName;

export interface SettingEntry {
  id: string;
  category: SettingsCategoryId;
  title: string;
  /** One plain line under the title (a link card), and searched. */
  description: string;
  /** Other words people may look for it by (searched, never shown). */
  keywords: readonly string[];
  icon: SettingIcon;
  kind: 'link' | 'inline';
  /** A link card: where it goes and its link's words. */
  href?: string;
  linkLabel?: string;
  /** Takes the whole row (a long panel, such as the daily email list or backups). */
  wide?: boolean;
}

export const SETTINGS: readonly SettingEntry[] = [
  // Company & people
  {
    id: 'companies', category: 'company', title: msg('Companies'), icon: 'companies', kind: 'link', href: '/admin/companies', linkLabel: msg('Open Companies'),
    description: msg('Each company’s name, logo, week and working hours, its people and its projects.'),
    keywords: ['company', 'logo', 'organisation', 'organization', 'branch', 'business'],
  },
  {
    id: 'users', category: 'company', title: msg('User Management'), icon: 'users', kind: 'link', href: '/admin/users', linkLabel: msg('Open User Management'),
    description: msg('Add people, set their roles and companies, and manage their accounts.'),
    keywords: ['users', 'people', 'staff', 'employees', 'roles', 'manager', 'admin', 'account'],
  },
  {
    id: 'accounts', category: 'company', title: msg('Accounts'), icon: 'invite', kind: 'inline',
    description: msg('How long invitation links and temporary passwords last.'),
    keywords: ['invitation', 'invite', 'link', 'temporary password', 'new people', 'sign up'],
  },
  {
    id: 'import', category: 'company', title: msg('Import'), icon: 'import', kind: 'link', href: '/import', linkLabel: msg('Open Import'),
    description: msg('Bring in tasks, people, guests or projects from an Excel or CSV file.'),
    keywords: ['excel', 'csv', 'spreadsheet', 'upload', 'bulk', 'users', 'guests', 'projects', 'tasks'],
  },
  // Weather (16 Dec 2026): the site switch and each company's and building's city (top bar and door screens).
  {
    id: 'weather', category: 'company', title: msg('Weather'), icon: 'weather', kind: 'link', href: '/admin/settings/weather', linkLabel: msg('Open Weather'),
    description: msg('The weather on the top bar and the door screens: on or off, and each company’s and building’s city.'),
    keywords: ['weather', 'temperature', 'city', 'location', 'forecast', 'top bar', 'door', 'building'],
  },
  // Work
  {
    id: 'carry-forward', category: 'work', title: msg('Task carry-forward'), icon: 'carry', kind: 'inline',
    description: msg('Open tasks left on past days move onto today’s board each morning.'),
    keywords: ['carry forward', 'overdue', 'open tasks', 'nightly', 'board', 'statuses', 'backlog', 'blocked', 'review'],
  },
  {
    id: 'weekly-summary', category: 'work', title: msg('Weekly management summary'), icon: 'week', kind: 'inline',
    description: msg('The weekly summary email, and the day the company week starts on.'),
    keywords: ['week start', 'saturday', 'sunday', 'monday', 'management', 'email', 'summary', 'company week'],
  },
  {
    id: 'kpis', category: 'work', title: msg('KPI targets'), icon: 'kpi', kind: 'link', href: '/admin/settings/kpis', linkLabel: msg('Open KPI targets'),
    description: msg('Default targets for on-time completion, days late, overdue, workload and the other KPIs — for each company.'),
    keywords: ['kpi', 'targets', 'performance', 'on-time', 'late', 'workload', 'goals'],
  },
  {
    id: 'appreciations', category: 'work', title: msg('Appreciations'), icon: 'appreciation', kind: 'link', href: '/admin/appreciations', linkLabel: msg('Open Appreciations'),
    description: msg('Thank your people on a day of your choice.'),
    keywords: ['appreciation', 'thank', 'thanks', 'recognition', 'special day', 'employee'],
  },
  {
    id: 'automatic-rules', category: 'work', title: msg('Automatic rules'), icon: 'rules', kind: 'link', href: '/admin/settings/rules', linkLabel: msg('Open Automatic rules'),
    description: msg('When something happens to a task, do something: notify people, raise the priority, move, assign, tag or comment.'),
    keywords: ['automatic', 'automation', 'rules', 'workflow', 'when', 'trigger', 'if this then that', 'overdue', 'done', 'priority', 'notify'],
  },
  // Meetings & rooms
  {
    id: 'rooms-switch', category: 'meetings', title: msg('Meeting rooms'), icon: 'rooms', kind: 'inline',
    description: msg('Meeting rooms on or off for everyone.'),
    keywords: ['rooms', 'booking', 'meeting room', 'on', 'off'],
  },
  {
    id: 'manage-rooms', category: 'meetings', title: msg('Manage rooms'), icon: 'rooms', kind: 'link', href: '/admin/rooms', linkLabel: msg('Open Manage rooms'),
    description: msg('The rooms, their buildings, photos and booking rules.'),
    keywords: ['rooms', 'buildings', 'photos', 'booking', 'capacity'],
  },
  {
    id: 'door-screens', category: 'meetings', title: msg('Door screens'), icon: 'door', kind: 'link', href: '/admin/settings/door-screens', linkLabel: msg('Open Door screens'),
    description: msg('How the meeting room door screens look: 13 templates to preview and choose — for every room, or room by room.'),
    keywords: ['door', 'screen', 'tablet', 'display', 'template', 'room display'],
  },
  {
    id: 'meeting-hours', category: 'meetings', title: msg('Meeting hours'), icon: 'clock', kind: 'link',
    href: '/admin/settings/notifications?tab=working-time', linkLabel: msg('Now in Notification & Scheduling → Working time'),
    description: msg('The working days and hours meeting free times are suggested in — the company’s working time.'),
    keywords: ['meeting hours', 'working time', 'free times', 'working days'],
  },
  {
    id: 'meeting-reminders', category: 'meetings', title: msg('Meeting reminders'), icon: 'bell', kind: 'link',
    href: '/admin/settings/notifications?tab=channels', linkLabel: msg('Now in Notification & Scheduling → Channels'),
    description: msg('When meetings are reminded of, and whether by email too.'),
    keywords: ['reminder', 'meeting', 'email', 'before'],
  },
  // Notifications
  {
    id: 'notification-centre', category: 'notifications', title: msg('Notification & Scheduling'), icon: 'schedule', kind: 'link',
    href: '/admin/settings/notifications', linkLabel: msg('Open Notification & Scheduling'),
    description: msg('Working days and hours, holidays, reminder schedules, escalations, inactivity, quiet hours and channels — for each company.'),
    keywords: ['notifications', 'holidays', 'working time', 'quiet hours', 'escalation', 'reminders', 'push', 'channels'],
  },
  {
    id: 'sms', category: 'notifications', title: msg('SMS'), icon: 'sms', kind: 'link', href: '/admin/settings/sms', linkLabel: msg('Open SMS'),
    description: msg('Text messages for Super Urgent tasks, meetings, approvals, sign-in codes and system alerts, sent from up to 5 Android phones (gateways) with the SMS Gateway app.'),
    keywords: ['sms', 'text message', 'gateway', 'gateways', 'phone', 'super urgent', 'android', 'meeting', 'approval', 'sign-in code', 'system alerts', 'what sends an sms'],
  },
  {
    id: 'whatsapp', category: 'notifications', title: msg('WhatsApp'), icon: 'whatsapp', kind: 'link', href: '/admin/settings/whatsapp', linkLabel: msg('Open WhatsApp'),
    description: msg('Urgent alerts by WhatsApp as well as by text, through Meta’s WhatsApp Business Cloud API with approved message templates.'),
    keywords: ['whatsapp', 'meta', 'facebook', 'urgent', 'super urgent', 'template', 'templates', 'business', 'cloud api', 'delivery reports', 'webhook', 'what sends a whatsapp message', 'check connection', 'setup guide', 'message kinds', 'recent messages'],
  },
  {
    id: 'daily-email', category: 'notifications', title: msg('Daily email'), icon: 'mail', kind: 'inline', wide: true,
    description: msg('The morning task emails: who got which, and how it went.'),
    keywords: ['daily email', 'morning', 'email', 'send', 'preview', 'pending tasks'],
  },
  // Security & sign-in
  {
    id: 'two-step', category: 'security', title: msg('Two-step sign-in'), icon: 'lock', kind: 'link', href: '/settings', linkLabel: msg('Open Security settings'),
    description: msg('Admins and Managers get a code by email on a new browser. Trusted browsers and your devices are in your Settings.'),
    keywords: ['two-step', '2fa', 'code', 'security', 'sign in', 'login', 'trusted browser', 'devices'],
  },
  // AI
  {
    id: 'ai', category: 'ai', title: msg('AI Management'), icon: 'ai', kind: 'link', href: '/admin/ai', linkLabel: msg('Open AI Management'),
    description: msg('AI services, their models, and which model each kind of work uses.'),
    keywords: ['ai', 'model', 'openai', 'anthropic', 'mico360 ai', 'provider', 'automatic'],
  },
  {
    // 1.41.0: every AI switch (Daily work, Projects, Meetings, Rooms, Language & files) is in one area on AI Management.
    id: 'ai-features', category: 'ai', title: msg('AI features'), icon: 'ai', kind: 'link', href: '/admin/ai#ai-features', linkLabel: msg('Open AI features'),
    description: msg('Switch each AI feature on or off for everyone: daily work, projects, meetings, rooms, language and files.'),
    keywords: ['ai', 'morning brief', 'inbox', 'smart reply', 'catch me up', 'team update', 'early warnings', 'workload', 'plan', 'meeting', 'action items', 'prep brief', 'find a time', 'room', 'insights', 'translate', 'translation', 'arabic', 'read files', 'invoice', 'ocr', 'course helper', 'learning hub', 'ترجمة'],
  },
  // Data & backups
  {
    id: 'backups', category: 'data', title: msg('Backups'), icon: 'backup', kind: 'inline', wide: true,
    description: msg('Nightly copies, Back up now, downloads and Google Drive.'),
    keywords: ['backup', 'copy', 'restore', 'google drive', 'download', 'nightly'],
  },
  {
    id: 'installed-app', category: 'data', title: msg('Installed app'), icon: 'phone', kind: 'inline',
    description: msg('Offline use of the installed app, and how long its copy may be used.'),
    keywords: ['offline', 'offline copy', 'installed app', 'pwa', 'phone', 'days'],
  },
  {
    id: 'data-keeping', category: 'data', title: msg('Data keeping'), icon: 'keep', kind: 'inline',
    description: msg('How long logs and notifications are kept.'),
    keywords: ['retention', 'keep', 'delete', 'older', 'audit', 'notifications', 'policy'],
  },
  {
    id: 'current-settings', category: 'data', title: msg('Current settings'), icon: 'list', kind: 'inline',
    description: msg('The settings changed from their defaults, in words.'),
    keywords: ['overview', 'values', 'summary', 'stored', 'defaults'],
  },
  // Logs
  {
    id: 'error-log', category: 'logs', title: msg('Error log'), icon: 'error', kind: 'inline',
    description: msg('Browser and server errors, blocked files and slow pages.'),
    keywords: ['error', 'errors', 'browser errors', 'problems', 'slow', 'log'],
  },
  {
    id: 'site-alerts', category: 'logs', title: msg('Site alerts'), icon: 'pulse', kind: 'inline', wide: true,
    description: msg('An SMS and email to administrators when the site stops answering or errors pile up.'),
    keywords: ['site down', 'down', 'outage', 'uptime', 'watchdog', 'monitor', 'alert', 'cron', 'health', 'errors'],
  },
  {
    id: 'email-log', category: 'logs', title: msg('Email log'), icon: 'mail', kind: 'link', href: '/admin/settings/email-log', linkLabel: msg('Open Email log'),
    description: msg('Every email of the last 90 days: sent, waiting to retry or failed. Failed emails can be sent again.'),
    keywords: ['email', 'log', 'failed', 'send again', 'retry'],
  },
  {
    id: 'sms-log', category: 'logs', title: msg('SMS log'), icon: 'sms', kind: 'link', href: '/admin/settings/sms/log', linkLabel: msg('Open SMS log'),
    description: msg('Every text message: waiting, sent, delivered or failed.'),
    keywords: ['sms', 'text message', 'log', 'delivered', 'failed'],
  },
  {
    id: 'audit-log', category: 'logs', title: msg('Audit log'), icon: 'audit', kind: 'link', href: '/admin/audit', linkLabel: msg('Open Audit log'),
    description: msg('Who did what, from where, and what changed.'),
    keywords: ['audit', 'log', 'history', 'security', 'events', 'changes'],
  },
  // Learning
  {
    id: 'learning-hub', category: 'learning', title: msg('Learning Hub'), icon: 'learn', kind: 'inline',
    description: msg('Emails about mandatory courses, and the first-time tour for each company.'),
    keywords: ['learning hub', 'tour', 'training', 'first time', 'new accounts', 'mandatory courses', 'overdue courses', 'reminder emails', 'course reminders'],
  },
  {
    id: 'learning-goals', category: 'learning', title: msg('Learning goals and reminders'), icon: 'learn', kind: 'inline',
    description: msg('Daily learning goal and course reminders: on or off, and what everyone starts with.'),
    keywords: ['learning', 'goal', 'minutes', 'reminders', 'courses', 'training', 'daily goal', 'streak'],
  },
];

export { normaliseSearch } from '../../settings-hub/search';

/**
 * Does this setting match the search? Every word typed must start a word of its title, description, keywords or
 * category, in English or as shown ("log" finds the logs, not "backlog").
 */
export function matchesSetting(entry: SettingEntry, query: string): boolean {
  const category = SETTINGS_CATEGORIES.find((c) => c.id === entry.category)?.label ?? '';
  // The English words and the words on screen (Arabic) both find it.
  return matchesWords([entry.title, entry.description, entry.keywords.join(' '), category, t(entry.title), t(entry.description), category ? t(category) : ''], query);
}
