/**
 * System Settings (owner, 12 Dec 2026: "Improve the Admin/System Settings page design"): every setting and settings
 * page the hub shows, in its category, with the words the search box looks through. The page draws each entry: a
 * `link` entry is a card that opens its own page; an `inline` entry is a card whose controls are on the hub itself.
 * Keep this list and the page in step — SystemSettingsPage.hub.test checks that nothing that was on the page is lost.
 */

import type { SettingIconName } from '../../settings-hub/SettingIcon';
import { matchesWords } from '../../settings-hub/search';

export type SettingsCategoryId = 'company' | 'work' | 'meetings' | 'notifications' | 'security' | 'ai' | 'data' | 'logs' | 'learning';

export interface SettingsCategory {
  id: SettingsCategoryId;
  label: string;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  { id: 'company', label: 'Company & people' },
  { id: 'work', label: 'Work' },
  { id: 'meetings', label: 'Meetings & rooms' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'security', label: 'Security & sign-in' },
  { id: 'ai', label: 'AI' },
  { id: 'data', label: 'Data & backups' },
  { id: 'logs', label: 'Logs' },
  { id: 'learning', label: 'Learning' },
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
    id: 'companies', category: 'company', title: 'Companies', icon: 'companies', kind: 'link', href: '/admin/companies', linkLabel: 'Open Companies',
    description: 'Each company’s name, logo, week and working hours, its people and its projects.',
    keywords: ['company', 'logo', 'organisation', 'organization', 'branch', 'business'],
  },
  {
    id: 'users', category: 'company', title: 'User Management', icon: 'users', kind: 'link', href: '/admin/users', linkLabel: 'Open User Management',
    description: 'Add people, set their roles and companies, and manage their accounts.',
    keywords: ['users', 'people', 'staff', 'employees', 'roles', 'manager', 'admin', 'account'],
  },
  {
    id: 'accounts', category: 'company', title: 'Accounts', icon: 'invite', kind: 'inline',
    description: 'How long invitation links and temporary passwords last.',
    keywords: ['invitation', 'invite', 'link', 'temporary password', 'new people', 'sign up'],
  },
  {
    // Arabic version (Dec 2026): who may switch the website to Arabic while it is a preview.
    id: 'arabic-preview', category: 'company', title: 'Arabic (preview)', icon: 'language', kind: 'inline',
    description: 'Who can switch the website to Arabic while it is being finished.',
    keywords: ['arabic', 'language', 'العربية', 'translation', 'rtl', 'preview', 'locale'],
  },
  {
    id: 'import', category: 'company', title: 'Import', icon: 'import', kind: 'link', href: '/import', linkLabel: 'Open Import',
    description: 'Bring in tasks, people, guests or projects from an Excel or CSV file.',
    keywords: ['excel', 'csv', 'spreadsheet', 'upload', 'bulk', 'users', 'guests', 'projects', 'tasks'],
  },
  // Work
  {
    id: 'carry-forward', category: 'work', title: 'Task carry-forward', icon: 'carry', kind: 'inline',
    description: 'Open tasks left on past days move onto today’s board each morning.',
    keywords: ['carry forward', 'overdue', 'open tasks', 'nightly', 'board', 'statuses', 'backlog', 'blocked', 'review'],
  },
  {
    id: 'weekly-summary', category: 'work', title: 'Weekly management summary', icon: 'week', kind: 'inline',
    description: 'The weekly summary email, and the day the company week starts on.',
    keywords: ['week start', 'saturday', 'sunday', 'monday', 'management', 'email', 'summary', 'company week'],
  },
  {
    id: 'kpis', category: 'work', title: 'KPI targets', icon: 'kpi', kind: 'link', href: '/admin/settings/kpis', linkLabel: 'Open KPI targets',
    description: 'Default targets for on-time completion, days late, overdue, workload and the other KPIs — for each company.',
    keywords: ['kpi', 'targets', 'performance', 'on-time', 'late', 'workload', 'goals'],
  },
  {
    id: 'appreciations', category: 'work', title: 'Appreciations', icon: 'appreciation', kind: 'link', href: '/admin/appreciations', linkLabel: 'Open Appreciations',
    description: 'Thank your people on a day of your choice.',
    keywords: ['appreciation', 'thank', 'thanks', 'recognition', 'special day', 'employee'],
  },
  {
    id: 'automatic-rules', category: 'work', title: 'Automatic rules', icon: 'rules', kind: 'link', href: '/admin/settings/rules', linkLabel: 'Open Automatic rules',
    description: 'When something happens to a task, do something: notify people, raise the priority, move, assign, tag or comment.',
    keywords: ['automatic', 'automation', 'rules', 'workflow', 'when', 'trigger', 'if this then that', 'overdue', 'done', 'priority', 'notify'],
  },
  // Meetings & rooms
  {
    id: 'rooms-switch', category: 'meetings', title: 'Meeting rooms', icon: 'rooms', kind: 'inline',
    description: 'Meeting rooms on or off for everyone.',
    keywords: ['rooms', 'booking', 'meeting room', 'on', 'off'],
  },
  {
    id: 'manage-rooms', category: 'meetings', title: 'Manage rooms', icon: 'rooms', kind: 'link', href: '/admin/rooms', linkLabel: 'Open Manage rooms',
    description: 'The rooms, their buildings, photos and booking rules.',
    keywords: ['rooms', 'buildings', 'photos', 'booking', 'capacity'],
  },
  {
    id: 'door-screens', category: 'meetings', title: 'Door screens', icon: 'door', kind: 'link', href: '/admin/settings/door-screens', linkLabel: 'Open Door screens',
    description: 'How the meeting room door screens look: 11 templates to preview and choose — for every room, or room by room.',
    keywords: ['door', 'screen', 'tablet', 'display', 'template', 'room display'],
  },
  {
    id: 'meeting-hours', category: 'meetings', title: 'Meeting hours', icon: 'clock', kind: 'link',
    href: '/admin/settings/notifications?tab=working-time', linkLabel: 'Now in Notification & Scheduling → Working time',
    description: 'The working days and hours meeting free times are suggested in — the company’s working time.',
    keywords: ['meeting hours', 'working time', 'free times', 'working days'],
  },
  {
    id: 'meeting-reminders', category: 'meetings', title: 'Meeting reminders', icon: 'bell', kind: 'link',
    href: '/admin/settings/notifications?tab=channels', linkLabel: 'Now in Notification & Scheduling → Channels',
    description: 'When meetings are reminded of, and whether by email too.',
    keywords: ['reminder', 'meeting', 'email', 'before'],
  },
  // Notifications
  {
    id: 'notification-centre', category: 'notifications', title: 'Notification & Scheduling', icon: 'schedule', kind: 'link',
    href: '/admin/settings/notifications', linkLabel: 'Open Notification & Scheduling',
    description: 'Working days and hours, holidays, reminder schedules, escalations, inactivity, quiet hours and channels — for each company.',
    keywords: ['notifications', 'holidays', 'working time', 'quiet hours', 'escalation', 'reminders', 'push', 'channels'],
  },
  {
    id: 'sms', category: 'notifications', title: 'SMS', icon: 'sms', kind: 'link', href: '/admin/settings/sms', linkLabel: 'Open SMS',
    description: 'Text messages for Super Urgent tasks, meetings, approvals, sign-in codes and system alerts, sent from up to 5 Android phones (gateways) with the SMS Gateway app.',
    keywords: ['sms', 'text message', 'gateway', 'gateways', 'phone', 'super urgent', 'android', 'meeting', 'approval', 'sign-in code', 'system alerts', 'what sends an sms'],
  },
  {
    id: 'whatsapp', category: 'notifications', title: 'WhatsApp', icon: 'whatsapp', kind: 'link', href: '/admin/settings/whatsapp', linkLabel: 'Open WhatsApp',
    description: 'Urgent alerts by WhatsApp as well as by text, through Meta’s WhatsApp Business Cloud API with approved message templates.',
    keywords: ['whatsapp', 'meta', 'facebook', 'urgent', 'super urgent', 'template', 'templates', 'business', 'cloud api', 'delivery reports', 'webhook', 'what sends a whatsapp message'],
  },
  {
    id: 'daily-email', category: 'notifications', title: 'Daily email', icon: 'mail', kind: 'inline', wide: true,
    description: 'The morning task emails: who got which, and how it went.',
    keywords: ['daily email', 'morning', 'email', 'send', 'preview', 'pending tasks'],
  },
  // Security & sign-in
  {
    id: 'two-step', category: 'security', title: 'Two-step sign-in', icon: 'lock', kind: 'link', href: '/settings', linkLabel: 'Open Security settings',
    description: 'Admins and Managers get a code by email on a new browser. Trusted browsers and your devices are in your Settings.',
    keywords: ['two-step', '2fa', 'code', 'security', 'sign in', 'login', 'trusted browser', 'devices'],
  },
  // AI
  {
    id: 'ai', category: 'ai', title: 'AI Management', icon: 'ai', kind: 'link', href: '/admin/ai', linkLabel: 'Open AI Management',
    description: 'AI services, their models, and which model each kind of work uses.',
    keywords: ['ai', 'model', 'openai', 'anthropic', 'mico360 ai', 'provider', 'automatic'],
  },
  {
    // AI lane D (16 Dec 2026): Translate (Arabic users) and Read this file, on or off for everyone.
    id: 'ai-file-features', category: 'ai', title: 'AI buttons', icon: 'ai', kind: 'inline',
    description: 'Translate with AI and Read files with AI, on or off for everyone.',
    keywords: ['translate', 'translation', 'arabic', 'english', 'read files', 'invoice', 'ocr', 'pdf', 'photo', 'custom fields', 'ترجمة'],
  },
  // Data & backups
  {
    id: 'backups', category: 'data', title: 'Backups', icon: 'backup', kind: 'inline', wide: true,
    description: 'Nightly copies, Back up now, downloads and Google Drive.',
    keywords: ['backup', 'copy', 'restore', 'google drive', 'download', 'nightly'],
  },
  {
    id: 'installed-app', category: 'data', title: 'Installed app', icon: 'phone', kind: 'inline',
    description: 'Offline use of the installed app, and how long its copy may be used.',
    keywords: ['offline', 'offline copy', 'installed app', 'pwa', 'phone', 'days'],
  },
  {
    id: 'data-keeping', category: 'data', title: 'Data keeping', icon: 'keep', kind: 'inline',
    description: 'How long logs and notifications are kept.',
    keywords: ['retention', 'keep', 'delete', 'older', 'audit', 'notifications', 'policy'],
  },
  {
    id: 'current-settings', category: 'data', title: 'Current settings', icon: 'list', kind: 'inline',
    description: 'The settings changed from their defaults, in words.',
    keywords: ['overview', 'values', 'summary', 'stored', 'defaults'],
  },
  // Logs
  {
    id: 'error-log', category: 'logs', title: 'Error log', icon: 'error', kind: 'inline',
    description: 'Browser and server errors, blocked files and slow pages.',
    keywords: ['error', 'errors', 'browser errors', 'problems', 'slow', 'log'],
  },
  {
    id: 'site-alerts', category: 'logs', title: 'Site alerts', icon: 'pulse', kind: 'inline', wide: true,
    description: 'An SMS and email to administrators when the site stops answering or errors pile up.',
    keywords: ['site down', 'down', 'outage', 'uptime', 'watchdog', 'monitor', 'alert', 'cron', 'health', 'errors'],
  },
  {
    id: 'email-log', category: 'logs', title: 'Email log', icon: 'mail', kind: 'link', href: '/admin/settings/email-log', linkLabel: 'Open Email log',
    description: 'Every email of the last 90 days: sent, waiting to retry or failed. Failed emails can be sent again.',
    keywords: ['email', 'log', 'failed', 'send again', 'retry'],
  },
  {
    id: 'sms-log', category: 'logs', title: 'SMS log', icon: 'sms', kind: 'link', href: '/admin/settings/sms/log', linkLabel: 'Open SMS log',
    description: 'Every text message: waiting, sent, delivered or failed.',
    keywords: ['sms', 'text message', 'log', 'delivered', 'failed'],
  },
  {
    id: 'audit-log', category: 'logs', title: 'Audit log', icon: 'audit', kind: 'link', href: '/admin/audit', linkLabel: 'Open Audit log',
    description: 'Who did what, from where, and what changed.',
    keywords: ['audit', 'log', 'history', 'security', 'events', 'changes'],
  },
  // Learning
  {
    id: 'learning-hub', category: 'learning', title: 'Learning Hub', icon: 'learn', kind: 'inline',
    description: 'The first-time tour of the site, on or off for each company.',
    keywords: ['learning hub', 'tour', 'training', 'first time', 'new accounts'],
  },
];

export { normaliseSearch } from '../../settings-hub/search';

/**
 * Does this setting match the search? Every word typed must start a word of its title, description, keywords or
 * category ("log" finds the logs, not "backlog").
 */
export function matchesSetting(entry: SettingEntry, query: string): boolean {
  const category = SETTINGS_CATEGORIES.find((c) => c.id === entry.category)?.label ?? '';
  return matchesWords([entry.title, entry.description, entry.keywords.join(' '), category], query);
}
