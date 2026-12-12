/**
 * The Audit log in plain words (go-live, owner 3 Dec 2026): "user.password.first_change" reads
 * "Changed first password". Known codes have their own words; any other code is read as verb + what it
 * was done to ("ai.model.create" → "Created AI model"), so a new code still reads sensibly.
 */

/** Codes whose words aren't just "verb + thing" (lower case, "-" read as "_"). */
const KNOWN: Record<string, string> = {
  'user.password.first_change': 'Changed first password',
  'user.password.change': 'Changed password',
  'user.password.reset': 'Reset password',
  'user.password.reset_sent': 'Sent password reset email',
  'user.password.reset_used': 'Used password reset link',
  'user.password.temporary': 'Set temporary password',
  'user.password.ignored': 'Sent invitation instead of temporary password',
  'user.status': 'Changed account status',
  'user.unlock': 'Unlocked account',
  // Sign in as (12 Dec 2026).
  'user.impersonate.start': 'Signed in as this person',
  'user.impersonate.end': 'Stopped signing in as this person',
  'user.data_exported': 'Exported personal data',
  'user.email.changed': 'Changed email address',
  'user.email.verified': 'Verified email address',
  'user.invitation.cancelled': 'Cancelled invitation',
  'user.invitation.expired': 'Invitation expired',
  'user.invitation.used': 'Used invitation',
  'user.manager_view.on': 'Turned Manager View on',
  'user.manager_view.off': 'Turned Manager View off',
  'user.welcome_email': 'Sent welcome email',
  'user.avatar.set': 'Changed profile photo',
  'user.avatar.clear': 'Removed profile photo',
  'user.companies': 'Changed person’s companies',
  'user.companies.bulk': 'Changed companies of several people',
  'member.add': 'Added project member',
  'member.remove': 'Removed project member',
  'member.role': 'Changed project member’s role',
  'project.image.set': 'Changed project picture',
  'project.image.clear': 'Removed project picture',
  'project.companies': 'Changed project companies',
  'building.companies': 'Changed building’s companies',
  'project.create_from_template': 'Created project from template',
  'ai.default.set': 'Set default AI model',
  'ai.provider.sync': 'Refreshed AI provider models',
  'daily_email.send_now': 'Sent daily email now',
  'auth.two_step.code_sent': 'Sent two-step sign-in code',
  'auth.two_step.passed': 'Passed two-step sign-in',
  'auth.two_step.failed': 'Failed two-step sign-in',
  'auth.two_step.browser_trusted': 'Trusted a browser',
  'auth.two_step.browsers_forgotten': 'Forgot trusted browsers',
  'auth.two_step.switched_off': 'Turned two-step sign-in off',
  'auth.two_step.admins_signed_out': 'Signed administrators out',
  'auth.two_step.app_refused': 'Refused app sign-in (two-step)',
  'auth.two_step.code_only_refused': 'Refused code-only sign-in',
  'backup.download_link': 'Made backup download link',
  'backup.drive_connect': 'Connected Google Drive for backups',
  'backup.drive_disconnect': 'Disconnected Google Drive for backups',
  'backups.notices': 'Changed backup notices',
  'client.projects': 'Changed client’s projects',
  'client.preview': 'Previewed client portal',
  'company.logo': 'Changed company logo',
  'company.logo.remove': 'Removed company logo',
  'company.people.add': 'Added people to company',
  'company.people.remove': 'Removed people from company',
  'company.weekstart': 'Changed company week start',
  'dashboard.default.update': 'Changed default dashboard',
  'holidays.accessionday': 'Changed Accession Day holiday',
  'inspection.follow_ups': 'Made inspection follow-ups',
  'inspection.taken_over': 'Took over inspection',
  'meeting.minutes.send': 'Sent meeting minutes',
  'meetings.workinghours': 'Changed meeting hours',
  'microsoft.connect': 'Connected Microsoft account',
  'microsoft.disconnect': 'Disconnected Microsoft account',
  'microsoft.connect_refused': 'Microsoft connection refused',
  'notify.holiday.starter': 'Added starter holidays',
  'notify.policy.update': 'Changed notification rules',
  'notify.schedule.default': 'Reset notification schedule',
  'portal.comment': 'Client commented',
  'portal.file.download': 'Client downloaded a file',
  'portal.file.upload': 'Client uploaded a file',
  'portal.meeting.response': 'Client answered a meeting invitation',
  'portal.pdf.minutes': 'Client downloaded minutes PDF',
  'portal.pdf.tasks': 'Client downloaded tasks PDF',
  'portal.settings.notifications': 'Client changed notification settings',
  'portal.task.accepted': 'Client accepted a task',
  'portal.task.sent_back': 'Client sent a task back',
  'portal.action_item.done': 'Client completed an action item',
  'task.send_back': 'Sent task back',
  'task.erased': 'Erased task for good',
  'task.merged': 'Merged tasks',
  'task.merge_undone': 'Undid task merge',
  'template.project.create': 'Created project template',
  'template.project.update': 'Updated project template',
  'template.project.delete': 'Deleted project template',
  'template.task.create': 'Created task template',
  'template.task.update': 'Updated task template',
  'template.task.delete': 'Deleted task template',
  'training.assignment.new_staff': 'Assigned training to new staff',
  'training.assignment.withdraw_batch': 'Withdrew several training assignments',
  'training.feedback.fixed': 'Marked training feedback fixed',
  'training.file.signature': 'Uploaded certificate signature',
  'training.lesson.quiz': 'Changed lesson quiz',
  'training.lesson.steps': 'Changed lesson steps',
  'training.removedstarterpdfs': 'Removed starter PDFs',
  // QA 1.28: the 1.28 codes.
  'import.undo': 'Undid an import',
  'import.tasks': 'Imported tasks',
  'import.users': 'Imported people',
  'import.guests': 'Imported guest contacts',
  'import.projects': 'Imported projects',
  'auth.device.signed_out': 'Signed out a device',
  'auth.device.signed_out_others': 'Signed out other devices',
  'auth.device.signed_out_all': 'Signed out every device',
  'calendar_feed.made': 'Made a calendar link',
  'calendar_feed.reset': 'Made a new calendar link',
  'calendar_feed.turned_off': 'Turned the calendar link off',
};

/** Verbs (as the codes write them) and how they read in the past. */
const PAST: Record<string, string> = {
  create: 'Created', update: 'Updated', delete: 'Deleted', add: 'Added', remove: 'Removed', set: 'Set', clear: 'Cleared',
  archive: 'Archived', unarchive: 'Unarchived', enable: 'Enabled', disable: 'Disabled', publish: 'Published', unpublish: 'Unpublished',
  revoke: 'Revoked', sync: 'Synced', restore: 'Restored', reset: 'Reset', change: 'Changed', send: 'Sent', resend: 'Resent',
  approve: 'Approved', upload: 'Uploaded', download: 'Downloaded', connect: 'Connected', disconnect: 'Disconnected',
  duplicate: 'Duplicated', reorder: 'Reordered', withdraw: 'Withdrew', answer: 'Answered', start: 'Started', finish: 'Finished',
  reopen: 'Reopened', save: 'Saved', assign: 'Assigned', unassign: 'Unassigned', move: 'Moved', merge: 'Merged', edit: 'Edited',
  login: 'Signed in', logout: 'Signed out', lock: 'Locked', unlock: 'Unlocked', activate: 'Activated', deactivate: 'Deactivated',
  invite: 'Invited', accept: 'Accepted', decline: 'Declined', export: 'Exported', import: 'Imported', cancel: 'Cancelled',
  grant: 'Granted', preview: 'Previewed', erase: 'Erased', rename: 'Renamed', complete: 'Completed', verify: 'Verified',
  approved: 'Approved', cleared: 'Cleared', reopened: 'Reopened', saved: 'Saved', sent: 'Sent', deleted: 'Deleted',
  finished: 'Finished', started: 'Started', restored: 'Restored', archived: 'Archived', unarchived: 'Unarchived',
  created: 'Created', updated: 'Updated', removed: 'Removed', added: 'Added', changed: 'Changed', merged: 'Merged',
  cancelled: 'Cancelled', canceled: 'Cancelled', exported: 'Exported', verified: 'Verified', revoked: 'Revoked',
};

/** How a word of a code reads ("ai" → "AI", "notify" → "notification"). */
const WORD: Record<string, string> = { ai: 'AI', pdf: 'PDF', pdfs: 'PDFs', mom: 'MOM', kpi: 'KPI', kpis: 'KPIs', ip: 'IP', notify: 'notification', mico: 'MICO' };

const words = (parts: readonly string[]) => parts.map((w) => WORD[w] ?? w).join(' ');
const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** An audit action code in plain words, e.g. "USER.PASSWORD.FIRST_CHANGE" → "Changed first password". */
export function auditActionWords(action: string): string {
  const code = action.trim().toLowerCase().replace(/-/g, '_');
  if (!code) return 'Unknown action';
  const known = KNOWN[code];
  if (known) return known;
  const parts = code.split(/[._\s]+/).filter(Boolean);
  if (parts.length === 0) return 'Unknown action';
  // The verb is the last word the codes use as one; what it was done to is the rest.
  for (let i = parts.length - 1; i >= 0; i--) {
    const past = PAST[parts[i]!];
    if (past) {
      const thing = words([...parts.slice(0, i), ...parts.slice(i + 1)]);
      return thing ? `${past} ${thing}` : past;
    }
  }
  return sentence(words(parts));
}
