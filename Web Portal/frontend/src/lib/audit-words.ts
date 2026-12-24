/**
 * The Audit log in plain words (go-live, owner 3 Dec 2026): "user.password.first_change" reads
 * "Changed first password". Known codes have their own words; any other code is read as verb + what it
 * was done to ("ai.model.create" → "Created AI model"), so a new code still reads sensibly.
 */

import { msg, t } from './i18n';

/** Codes whose words aren't just "verb + thing" (lower case, "-" read as "_"). */
const KNOWN: Record<string, string> = {
  'user.password.first_change': msg('Changed first password'),
  'user.password.change': msg('Changed password'),
  'user.password.reset': msg('Reset password'),
  'user.password.reset_sent': msg('Sent password reset email'),
  'user.password.reset_used': msg('Used password reset link'),
  'user.password.temporary': msg('Set temporary password'),
  'user.password.ignored': msg('Sent invitation instead of temporary password'),
  'user.status': msg('Changed account status'),
  'user.unlock': msg('Unlocked account'),
  // Birthdays (21 Dec 2026).
  'company.birthday_circle_push': msg('Changed who is told about birthdays'),
  'company.birthday_settings': msg('Changed birthday delivery'),
  'department.birthday_circle': msg('Changed a department’s birthday choice'),
  'birthday.wording.add': msg('Added a birthday greeting'),
  'birthday.wording.edit': msg('Changed a birthday greeting'),
  'birthday.wording.remove': msg('Removed a birthday greeting'),
  'birthday.ask': msg('Asked people for their birthday'),
  'birthday.declined': msg('Changed “Prefers not to say” for a birthday'),
  // Sign in as (12 Dec 2026).
  'user.impersonate.start': msg('Signed in as this person'),
  'user.impersonate.end': msg('Stopped signing in as this person'),
  'user.data_exported': msg('Exported personal data'),
  'user.email.changed': msg('Changed email address'),
  'user.email.verified': msg('Verified email address'),
  'user.invitation.cancelled': msg('Cancelled invitation'),
  'user.invitation.expired': msg('Invitation expired'),
  'user.invitation.used': msg('Used invitation'),
  'user.manager_view.on': msg('Turned Manager View on'),
  'user.manager_view.off': msg('Turned Manager View off'),
  'user.welcome_email': msg('Sent welcome email'),
  'user.avatar.set': msg('Changed profile photo'),
  'user.avatar.clear': msg('Removed profile photo'),
  'user.companies': msg('Changed person’s companies'),
  'user.companies.bulk': msg('Changed companies of several people'),
  'member.add': msg('Added project member'),
  'member.remove': msg('Removed project member'),
  'member.role': msg('Changed project member’s role'),
  'project.image.set': msg('Changed project picture'),
  'project.image.clear': msg('Removed project picture'),
  'project.companies': msg('Changed project companies'),
  // Department Management (20 Dec 2026).
  'project.departments': msg('Changed project departments'),
  'department.create': msg('Created department'),
  'department.update': msg('Updated department'),
  'department.move': msg('Moved department to another company'),
  'department.activate': msg('Made department active'),
  'department.deactivate': msg('Made department inactive'),
  'department.delete': msg('Deleted department'),
  'department.heads': msg('Changed department heads'),
  'building.companies': msg('Changed building’s companies'),
  'project.create_from_template': msg('Created project from template'),
  'ai.default.set': msg('Set default AI model'),
  'ai.provider.sync': msg('Refreshed AI provider models'),
  'daily_email.send_now': msg('Sent daily email now'),
  'auth.two_step.code_sent': msg('Sent two-step sign-in code'),
  'auth.two_step.passed': msg('Passed two-step sign-in'),
  'auth.two_step.failed': msg('Failed two-step sign-in'),
  'auth.two_step.browser_trusted': msg('Trusted a browser'),
  'auth.two_step.browsers_forgotten': msg('Forgot trusted browsers'),
  'auth.two_step.switched_off': msg('Turned two-step sign-in off'),
  'auth.two_step.admins_signed_out': msg('Signed administrators out'),
  'auth.two_step.app_refused': msg('Refused app sign-in (two-step)'),
  'auth.two_step.code_only_refused': msg('Refused code-only sign-in'),
  'backup.download_link': msg('Made backup download link'),
  'backup.delete': msg('Deleted a backup copy'),
  'error_log.exported': msg('Exported the error log'),
  'backup.drive_connect': msg('Connected Google Drive for backups'),
  'backup.drive_disconnect': msg('Disconnected Google Drive for backups'),
  'backups.notices': msg('Changed backup notices'),
  'client.projects': msg('Changed client’s projects'),
  'client.preview': msg('Previewed client portal'),
  'company.logo': msg('Changed company logo'),
  'company.logo.remove': msg('Removed company logo'),
  'company.people.add': msg('Added people to company'),
  'company.people.remove': msg('Removed people from company'),
  'company.weekstart': msg('Changed company week start'),
  'dashboard.default.update': msg('Changed default dashboard'),
  'holidays.accessionday': msg('Changed Accession Day holiday'),
  'inspection.follow_ups': msg('Made inspection follow-ups'),
  'inspection.taken_over': msg('Took over inspection'),
  'meeting.minutes.send': msg('Sent meeting minutes'),
  'meetings.workinghours': msg('Changed meeting hours'),
  'microsoft.connect': msg('Connected Microsoft account'),
  'microsoft.disconnect': msg('Disconnected Microsoft account'),
  'microsoft.connect_refused': msg('Microsoft connection refused'),
  'notify.holiday.starter': msg('Added starter holidays'),
  'notify.policy.update': msg('Changed notification rules'),
  'notify.schedule.default': msg('Reset notification schedule'),
  'portal.comment': msg('Client commented'),
  'portal.file.download': msg('Client downloaded a file'),
  'portal.file.upload': msg('Client uploaded a file'),
  'portal.meeting.response': msg('Client answered a meeting invitation'),
  'portal.pdf.minutes': msg('Client downloaded minutes PDF'),
  'portal.pdf.tasks': msg('Client downloaded tasks PDF'),
  'portal.settings.notifications': msg('Client changed notification settings'),
  'portal.task.accepted': msg('Client accepted a task'),
  'portal.task.sent_back': msg('Client sent a task back'),
  'portal.action_item.done': msg('Client completed an action item'),
  'task.send_back': msg('Sent task back'),
  'task.erased': msg('Erased task for good'),
  'task.merged': msg('Merged tasks'),
  'task.merge_undone': msg('Undid task merge'),
  'template.project.create': msg('Created project template'),
  'template.project.update': msg('Updated project template'),
  'template.project.delete': msg('Deleted project template'),
  'template.task.create': msg('Created task template'),
  'template.task.update': msg('Updated task template'),
  'template.task.delete': msg('Deleted task template'),
  'training.assignment.new_staff': msg('Assigned training to new staff'),
  'training.assignment.withdraw_batch': msg('Withdrew several training assignments'),
  'training.feedback.fixed': msg('Marked training feedback fixed'),
  'training.file.signature': msg('Uploaded certificate signature'),
  'training.lesson.quiz': msg('Changed lesson quiz'),
  'training.lesson.steps': msg('Changed lesson steps'),
  'training.removedstarterpdfs': msg('Removed starter PDFs'),
  // QA 1.28: the 1.28 codes.
  'import.undo': msg('Undid an import'),
  'import.tasks': msg('Imported tasks'),
  'import.users': msg('Imported people'),
  'import.guests': msg('Imported guest contacts'),
  'import.projects': msg('Imported projects'),
  'auth.device.signed_out': msg('Signed out a device'),
  'auth.device.signed_out_others': msg('Signed out other devices'),
  'auth.device.signed_out_all': msg('Signed out every device'),
  'calendar_feed.made': msg('Made a calendar link'),
  'calendar_feed.reset': msg('Made a new calendar link'),
  'calendar_feed.turned_off': msg('Turned the calendar link off'),
};

/** Verbs (as the codes write them) and how they read in the past ("audit": a verb, not a status word). */
const PAST: Record<string, () => string> = {
  create: () => t('Created', undefined, 'audit'), update: () => t('Updated', undefined, 'audit'), delete: () => t('Deleted', undefined, 'audit'), add: () => t('Added', undefined, 'audit'), remove: () => t('Removed', undefined, 'audit'), set: () => t('Set', undefined, 'audit'), clear: () => t('Cleared', undefined, 'audit'),
  archive: () => t('Archived', undefined, 'audit'), unarchive: () => t('Unarchived', undefined, 'audit'), enable: () => t('Enabled', undefined, 'audit'), disable: () => t('Disabled', undefined, 'audit'), publish: () => t('Published', undefined, 'audit'), unpublish: () => t('Unpublished', undefined, 'audit'),
  revoke: () => t('Revoked', undefined, 'audit'), sync: () => t('Synced', undefined, 'audit'), restore: () => t('Restored', undefined, 'audit'), reset: () => t('Reset', undefined, 'audit'), change: () => t('Changed', undefined, 'audit'), send: () => t('Sent', undefined, 'audit'), resend: () => t('Resent', undefined, 'audit'),
  approve: () => t('Approved', undefined, 'audit'), upload: () => t('Uploaded', undefined, 'audit'), download: () => t('Downloaded', undefined, 'audit'), connect: () => t('Connected', undefined, 'audit'), disconnect: () => t('Disconnected', undefined, 'audit'),
  duplicate: () => t('Duplicated', undefined, 'audit'), reorder: () => t('Reordered', undefined, 'audit'), withdraw: () => t('Withdrew', undefined, 'audit'), answer: () => t('Answered', undefined, 'audit'), start: () => t('Started', undefined, 'audit'), finish: () => t('Finished', undefined, 'audit'),
  reopen: () => t('Reopened', undefined, 'audit'), save: () => t('Saved', undefined, 'audit'), assign: () => t('Assigned', undefined, 'audit'), unassign: () => t('Unassigned', undefined, 'audit'), move: () => t('Moved', undefined, 'audit'), merge: () => t('Merged', undefined, 'audit'), edit: () => t('Edited', undefined, 'audit'),
  login: () => t('Signed in', undefined, 'audit'), logout: () => t('Signed out', undefined, 'audit'), lock: () => t('Locked', undefined, 'audit'), unlock: () => t('Unlocked', undefined, 'audit'), activate: () => t('Activated', undefined, 'audit'), deactivate: () => t('Deactivated', undefined, 'audit'),
  invite: () => t('Invited', undefined, 'audit'), accept: () => t('Accepted', undefined, 'audit'), decline: () => t('Declined', undefined, 'audit'), export: () => t('Exported', undefined, 'audit'), import: () => t('Imported', undefined, 'audit'), cancel: () => t('Cancelled', undefined, 'audit'),
  grant: () => t('Granted', undefined, 'audit'), preview: () => t('Previewed', undefined, 'audit'), erase: () => t('Erased', undefined, 'audit'), rename: () => t('Renamed', undefined, 'audit'), complete: () => t('Completed', undefined, 'audit'), verify: () => t('Verified', undefined, 'audit'),
  approved: () => t('Approved', undefined, 'audit'), cleared: () => t('Cleared', undefined, 'audit'), reopened: () => t('Reopened', undefined, 'audit'), saved: () => t('Saved', undefined, 'audit'), sent: () => t('Sent', undefined, 'audit'), deleted: () => t('Deleted', undefined, 'audit'),
  finished: () => t('Finished', undefined, 'audit'), started: () => t('Started', undefined, 'audit'), restored: () => t('Restored', undefined, 'audit'), archived: () => t('Archived', undefined, 'audit'), unarchived: () => t('Unarchived', undefined, 'audit'),
  created: () => t('Created', undefined, 'audit'), updated: () => t('Updated', undefined, 'audit'), removed: () => t('Removed', undefined, 'audit'), added: () => t('Added', undefined, 'audit'), changed: () => t('Changed', undefined, 'audit'), merged: () => t('Merged', undefined, 'audit'),
  cancelled: () => t('Cancelled', undefined, 'audit'), canceled: () => t('Cancelled', undefined, 'audit'), exported: () => t('Exported', undefined, 'audit'), verified: () => t('Verified', undefined, 'audit'), revoked: () => t('Revoked', undefined, 'audit'),
};

/** How a word of a code reads ("ai" → "AI", "notify" → "notification"). */
const WORD: Record<string, string> = { ai: 'AI', pdf: 'PDF', pdfs: 'PDFs', mom: 'MOM', kpi: 'KPI', kpis: 'KPIs', ip: 'IP', notify: 'notification', mico: 'MICO' };

/** Arabic version (1.42.0): what an action was done to, in the reader's language when it is a known word. */
const THING: Record<string, () => string> = {
  'AI inbox': () => t('AI inbox', undefined, 'audit thing'),
  'AI provider': () => t('AI provider', undefined, 'audit thing'),
  'MICO AI meeting': () => t('MICO AI meeting', undefined, 'audit thing'),
  'MICO AI task': () => t('MICO AI task', undefined, 'audit thing'),
  'action': () => t('action', undefined, 'audit thing'),
  'agenda': () => t('agenda', undefined, 'audit thing'),
  'appreciation': () => t('appreciation', undefined, 'audit thing'),
  'appreciation template': () => t('appreciation template', undefined, 'audit thing'),
  'attachment': () => t('attachment', undefined, 'audit thing'),
  'automation rule': () => t('automation rule', undefined, 'audit thing'),
  'backup': () => t('backup', undefined, 'audit thing'),
  'blocker': () => t('blocker', undefined, 'audit thing'),
  'category': () => t('category', undefined, 'audit thing'),
  'checklist': () => t('checklist', undefined, 'audit thing'),
  'client': () => t('client', undefined, 'audit thing'),
  'client view share': () => t('client view share', undefined, 'audit thing'),
  'company': () => t('company', undefined, 'audit thing'),
  'daily email': () => t('daily email', undefined, 'audit thing'),
  'email': () => t('email', undefined, 'audit thing'),
  'error log': () => t('error log', undefined, 'audit thing'),
  'external contact': () => t('external contact', undefined, 'audit thing'),
  'field': () => t('field', undefined, 'audit thing'),
  'file': () => t('file', undefined, 'audit thing'),
  'inspection': () => t('inspection', undefined, 'audit thing'),
  'meeting': () => t('meeting', undefined, 'audit thing'),
  'minutes': () => t('minutes', undefined, 'audit thing'),
  'notification holiday': () => t('notification holiday', undefined, 'audit thing'),
  'plan': () => t('plan', undefined, 'audit thing'),
  'project': () => t('project', undefined, 'audit thing'),
  'project companies': () => t('project companies', undefined, 'audit thing'),
  'project reminders': () => t('project reminders', undefined, 'audit thing'),
  'setting': () => t('setting', undefined, 'audit thing'),
  'settings': () => t('settings', undefined, 'audit thing'),
  'site alerts': () => t('site alerts', undefined, 'audit thing'),
  'sms countries': () => t('sms countries', undefined, 'audit thing'),
  'sms gateway': () => t('sms gateway', undefined, 'audit thing'),
  'sms kinds': () => t('sms kinds', undefined, 'audit thing'),
  'sms log': () => t('sms log', undefined, 'audit thing'),
  'sms person': () => t('sms person', undefined, 'audit thing'),
  'status': () => t('status', undefined, 'audit thing'),
  'task': () => t('task', undefined, 'audit thing'),
  'task reminders': () => t('task reminders', undefined, 'audit thing'),
  'tasks': () => t('tasks', undefined, 'audit thing'),
  'user': () => t('user', undefined, 'audit thing'),
  'user personal data': () => t('user personal data', undefined, 'audit thing'),
  'whatsapp config': () => t('whatsapp config', undefined, 'audit thing'),
  'building': () => t('building', undefined, 'audit thing'),
  'room': () => t('room', undefined, 'audit thing'),
  'comment': () => t('comment', undefined, 'audit thing'),
  'column': () => t('column', undefined, 'audit thing'),
  'template': () => t('template', undefined, 'audit thing'),
  'guest': () => t('guest', undefined, 'audit thing'),
  'tag': () => t('tag', undefined, 'audit thing'),
  'milestone': () => t('milestone', undefined, 'audit thing'),
  'course': () => t('course', undefined, 'audit thing'),
  'lesson': () => t('lesson', undefined, 'audit thing'),
  'module': () => t('module', undefined, 'audit thing'),
  'certificate': () => t('certificate', undefined, 'audit thing'),
  'booking': () => t('booking', undefined, 'audit thing'),
  'tablet': () => t('tablet', undefined, 'audit thing'),
};
const thingWords = (thing: string): string => (Object.prototype.hasOwnProperty.call(THING, thing) ? THING[thing]!() : thing);

const words = (parts: readonly string[]) => parts.map((w) => WORD[w] ?? w).join(' ');
const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** An audit action code in plain words, e.g. "USER.PASSWORD.FIRST_CHANGE" → "Changed first password". */
export function auditActionWords(action: string): string {
  const code = action.trim().toLowerCase().replace(/-/g, '_');
  if (!code) return t('Unknown action');
  const known = KNOWN[code];
  if (known) return t(known);
  const parts = code.split(/[._\s]+/).filter(Boolean);
  if (parts.length === 0) return t('Unknown action');
  // The verb is the last word the codes use as one; what it was done to is the rest.
  for (let i = parts.length - 1; i >= 0; i--) {
    const past = PAST[parts[i]!];
    if (past) {
      const thing = words([...parts.slice(0, i), ...parts.slice(i + 1)]);
      return thing ? t('{action} {thing}', { action: past(), thing: thingWords(thing) }) : past();
    }
  }
  return sentence(words(parts));
}

/** Arabic version (1.42.0): an audit entry's module ("tasks", "client-view") in the reader's language; any other as stored. */
const MODULE: Record<string, () => string> = {
  'users': () => t('users', undefined, 'audit module'),
  'tasks': () => t('tasks', undefined, 'audit module'),
  'client-view': () => t('client-view', undefined, 'audit module'),
  'settings': () => t('settings', undefined, 'audit module'),
  'meetings': () => t('meetings', undefined, 'audit module'),
  'auth': () => t('auth', undefined, 'audit module'),
  'projects': () => t('projects', undefined, 'audit module'),
  'ai': () => t('ai', undefined, 'audit module'),
  'rooms': () => t('rooms', undefined, 'audit module'),
  'backups': () => t('backups', undefined, 'audit module'),
  'sms': () => t('sms', undefined, 'audit module'),
  'members': () => t('members', undefined, 'audit module'),
  'integrations': () => t('integrations', undefined, 'audit module'),
  'error-log': () => t('error-log', undefined, 'audit module'),
  'system-usage': () => t('system usage', undefined, 'audit module'),
  'whatsapp': () => t('whatsapp', undefined, 'audit module'),
  'mico-ai': () => t('mico-ai', undefined, 'audit module'),
  'daily-emails': () => t('daily-emails', undefined, 'audit module'),
  'companies': () => t('companies', undefined, 'audit module'),
  'departments': () => t('departments', undefined, 'audit module'),
  'clients': () => t('clients', undefined, 'audit module'),
  'notifications': () => t('notifications', undefined, 'audit module'),
  'imports': () => t('imports', undefined, 'audit module'),
  'email': () => t('email', undefined, 'audit module'),
  'ai-projects': () => t('ai-projects', undefined, 'audit module'),
  'training': () => t('training', undefined, 'audit module'),
  'task-fields': () => t('task-fields', undefined, 'audit module'),
  'inspections': () => t('inspections', undefined, 'audit module'),
  'client-portal': () => t('client-portal', undefined, 'audit module'),
  'calendar': () => t('calendar', undefined, 'audit module'),
  'automation': () => t('automation', undefined, 'audit module'),
  'appreciations': () => t('appreciations', undefined, 'audit module'),
};
export function auditModuleWords(module: string): string {
  return Object.prototype.hasOwnProperty.call(MODULE, module) ? MODULE[module]!() : module;
}
