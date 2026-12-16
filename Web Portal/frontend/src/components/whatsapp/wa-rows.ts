import type { WaKind, WaTemplateKey } from '../../api/whatsapp';
import { msg, t } from '../../lib/i18n';

/** One row per template: what it is for, Meta's category and the suggested text to paste into Meta (design, 15 Dec 2026). */
export const WA_TEMPLATE_ROWS: { key: WaTemplateKey; name: string; category: 'Utility' | 'Authentication' | null; text: string | null }[] = [
  { key: 'superUrgent', name: msg('Super Urgent task'), category: 'Utility', text: 'MICO360 Tasks - Super Urgent task\n\n{{1}}\n\nOpen the task: {{2}}' },
  { key: 'meeting', name: msg('Meeting starting soon'), category: 'Utility', text: 'MICO360 Tasks - your meeting starts soon\n\n{{1}}\n\nOpen the meeting: {{2}}' },
  { key: 'approval', name: msg('Approval waiting too long'), category: 'Utility', text: 'MICO360 Tasks - waiting for your approval\n\n{{1}}\n\nOpen it: {{2}}' },
  { key: 'urgentOverdue', name: msg('Urgent task overdue'), category: 'Utility', text: 'MICO360 Tasks - Urgent task overdue\n\n{{1}}\n\nOpen the task: {{2}}' },
  { key: 'system', name: msg('System alerts'), category: 'Utility', text: 'MICO360 Tasks - system alert for administrators\n\n{{1}}\n\nOpen: {{2}}' },
  { key: 'rule', name: msg('Automatic rule message'), category: 'Utility', text: 'MICO360 Tasks - message from an automatic rule\n\n{{1}}\n\nOpen the task: {{2}}' },
  { key: 'signIn', name: msg('Sign-in code'), category: 'Authentication', text: '{{1}} is your verification code.' },
  { key: 'test', name: msg('Test message'), category: null, text: null },
];

/** "Message kinds": one switch per kind — what it sends and who gets it (16 Dec 2026: who gets it). */
export const WA_KIND_ROWS: { key: WaKind; name: string; line: string; who: string }[] = [
  { key: 'superUrgent', name: msg('Super Urgent tasks'), line: msg('When someone is given a Super Urgent task, before it’s due and while it’s overdue.'), who: msg('The people on the task') },
  { key: 'meeting', name: msg('Meeting starting soon'), line: msg('15 minutes before a meeting.'), who: msg('The organizer and everyone who accepted') },
  { key: 'approval', name: msg('Approval waiting too long'), line: msg('A task or a room booking that has waited too long for approval.'), who: msg('The people who can approve it') },
  { key: 'urgentOverdue', name: msg('Urgent task overdue'), line: msg('The morning after an Urgent task was due.'), who: msg('Each person on the task') },
  { key: 'system', name: msg('System alerts'), line: msg('A failed backup, a job failing again and again, or a restart after a crash.'), who: msg('Administrators only') },
  { key: 'rule', name: msg('Automatic rules'), line: msg('The text an automatic rule’s “Send SMS / WhatsApp” action sends.'), who: msg('The people the rule names') },
  { key: 'signIn', name: msg('Sign-in code'), line: msg('Two-step sign-in codes by WhatsApp. Needs the sign-in template’s name.'), who: msg('The person signing in') },
];

/** A template's name in the language in force. */
export const templateRowName = (key: WaTemplateKey | null): string => t(WA_TEMPLATE_ROWS.find((r) => r.key === key)?.name ?? msg('Message'));
