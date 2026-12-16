import type { WaKind, WaTemplateKey } from '../../api/whatsapp';

/** One row per template: what it is for, Meta's category and the suggested text to paste into Meta (design, 15 Dec 2026). */
export const WA_TEMPLATE_ROWS: { key: WaTemplateKey; name: string; category: 'Utility' | 'Authentication' | null; text: string | null }[] = [
  { key: 'superUrgent', name: 'Super Urgent task', category: 'Utility', text: 'MICO360 Tasks - Super Urgent task\n\n{{1}}\n\nOpen the task: {{2}}' },
  { key: 'meeting', name: 'Meeting starting soon', category: 'Utility', text: 'MICO360 Tasks - your meeting starts soon\n\n{{1}}\n\nOpen the meeting: {{2}}' },
  { key: 'approval', name: 'Approval waiting too long', category: 'Utility', text: 'MICO360 Tasks - waiting for your approval\n\n{{1}}\n\nOpen it: {{2}}' },
  { key: 'urgentOverdue', name: 'Urgent task overdue', category: 'Utility', text: 'MICO360 Tasks - Urgent task overdue\n\n{{1}}\n\nOpen the task: {{2}}' },
  { key: 'system', name: 'System alerts', category: 'Utility', text: 'MICO360 Tasks - system alert for administrators\n\n{{1}}\n\nOpen: {{2}}' },
  { key: 'rule', name: 'Automatic rule message', category: 'Utility', text: 'MICO360 Tasks - message from an automatic rule\n\n{{1}}\n\nOpen the task: {{2}}' },
  { key: 'signIn', name: 'Sign-in code', category: 'Authentication', text: '{{1}} is your verification code.' },
  { key: 'test', name: 'Test message', category: null, text: null },
];

/** "Message kinds": one switch per kind — what it sends and who gets it (16 Dec 2026: who gets it). */
export const WA_KIND_ROWS: { key: WaKind; name: string; line: string; who: string }[] = [
  { key: 'superUrgent', name: 'Super Urgent tasks', line: 'When someone is given a Super Urgent task, before it’s due and while it’s overdue.', who: 'The people on the task' },
  { key: 'meeting', name: 'Meeting starting soon', line: '15 minutes before a meeting.', who: 'The organizer and everyone who accepted' },
  { key: 'approval', name: 'Approval waiting too long', line: 'A task or a room booking that has waited too long for approval.', who: 'The people who can approve it' },
  { key: 'urgentOverdue', name: 'Urgent task overdue', line: 'The morning after an Urgent task was due.', who: 'Each person on the task' },
  { key: 'system', name: 'System alerts', line: 'A failed backup, a job failing again and again, or a restart after a crash.', who: 'Administrators only' },
  { key: 'rule', name: 'Automatic rules', line: 'The text an automatic rule’s “Send SMS / WhatsApp” action sends.', who: 'The people the rule names' },
  { key: 'signIn', name: 'Sign-in code', line: 'Two-step sign-in codes by WhatsApp. Needs the sign-in template’s name.', who: 'The person signing in' },
];

export const templateRowName = (key: WaTemplateKey | null): string => WA_TEMPLATE_ROWS.find((r) => r.key === key)?.name ?? 'Message';
