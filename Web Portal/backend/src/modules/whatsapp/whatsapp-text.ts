import type { SmsKind } from '../sms/sms-text';

/**
 * WhatsApp notifications (owner, 15 Dec 2026): the message kinds and their templates. A business may start a WhatsApp
 * conversation only with a template Meta approved, so each kind has one (its name and language are set in System
 * Settings → WhatsApp). Every alert template has two body placeholders: {{1}} the alert (the SMS text without its link
 * and its leading "MICO360"), {{2}} the link. The sign-in code uses Meta's Authentication template (fixed text).
 */

/** rule (16 Dec 2026): texts sent by an automatic rule's "Send SMS / WhatsApp" action. */
export type WaKind = 'superUrgent' | 'meeting' | 'approval' | 'urgentOverdue' | 'system' | 'signIn' | 'rule';
export type WaTemplateKey = WaKind | 'test';
export const WA_KINDS: readonly WaKind[] = ['superUrgent', 'meeting', 'approval', 'urgentOverdue', 'system', 'signIn', 'rule'];
/** Kinds added after WhatsApp first shipped: a page or a saved setting without them keeps their saved (else default) value. */
export const LATER_WA_KINDS: readonly WaKind[] = ['rule'];
export const WA_TEMPLATE_KEYS: readonly WaTemplateKey[] = [...WA_KINDS, 'test'];

export interface WaTemplate {
  name: string;
  language: string;
}

export type WaTemplates = Record<WaTemplateKey, WaTemplate>;
export type WaKindSwitches = Record<WaKind, boolean>;

export const DEFAULT_WA_TEMPLATES: WaTemplates = {
  superUrgent: { name: 'mico360_super_urgent', language: 'en' },
  meeting: { name: 'mico360_meeting_soon', language: 'en' },
  approval: { name: 'mico360_approval_waiting', language: 'en' },
  urgentOverdue: { name: 'mico360_urgent_overdue', language: 'en' },
  system: { name: 'mico360_system_alert', language: 'en' },
  signIn: { name: '', language: 'en' },
  rule: { name: 'mico360_rule_message', language: 'en' },
  // Meta makes "hello_world" for every new WhatsApp Business account.
  test: { name: 'hello_world', language: 'en_US' },
};

/** Like SMS: Super Urgent on, the others off until an administrator turns them on; sign-in on (needs its template). */
export const DEFAULT_WA_KINDS: WaKindSwitches = { superUrgent: true, meeting: false, approval: false, urgentOverdue: false, system: false, signIn: true, rule: false };

/** What the settings page suggests the owner creates at Meta (shown there; the server keeps no copy elsewhere). */
export const SUGGESTED_TEMPLATES: Record<WaKind, { category: 'Utility' | 'Authentication'; text: string }> = {
  superUrgent: { category: 'Utility', text: 'MICO360 Tasks - Super Urgent task\n\n{{1}}\n\nOpen the task: {{2}}' },
  meeting: { category: 'Utility', text: 'MICO360 Tasks - your meeting starts soon\n\n{{1}}\n\nOpen the meeting: {{2}}' },
  approval: { category: 'Utility', text: 'MICO360 Tasks - waiting for your approval\n\n{{1}}\n\nOpen it: {{2}}' },
  urgentOverdue: { category: 'Utility', text: 'MICO360 Tasks - Urgent task overdue\n\n{{1}}\n\nOpen the task: {{2}}' },
  system: { category: 'Utility', text: 'MICO360 Tasks - system alert for administrators\n\n{{1}}\n\nOpen: {{2}}' },
  rule: { category: 'Utility', text: 'MICO360 Tasks - message from an automatic rule\n\n{{1}}\n\nOpen the task: {{2}}' },
  signIn: { category: 'Authentication', text: '{{1}} is your verification code. (Meta’s fixed text, with a “Copy code” button.)' },
};

/** The WhatsApp kind an outbox row belongs to (null: tests). */
export function waKindOf(kind: SmsKind): WaKind | null {
  switch (kind) {
    case 'ASSIGNED':
    case 'BECAME':
    case 'BEFORE':
    case 'OVERDUE':
      return 'superUrgent';
    case 'MEETING':
      return 'meeting';
    case 'APPROVAL':
      return 'approval';
    case 'URGENT_OVERDUE':
      return 'urgentOverdue';
    case 'SYSTEM':
      return 'system';
    case 'SIGNIN':
      return 'signIn';
    case 'RULE':
      return 'rule';
    default:
      return null;
  }
}

/** Meta refuses a parameter with a new line, a tab or more than 4 spaces in a row; at most 1024 characters. */
export function cleanParam(text: string): string {
  const one = text.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return [...one].slice(0, 1000).join('') || '-';
}

/**
 * The template's two parameters from an alert's SMS text: {{1}} the words (without the leading "MICO360" / "MICO360
 * alert:"), {{2}} the link at its end (the website's address when there is none).
 */
export function alertParams(text: string, appUrl: string): [string, string] {
  const m = /\s(https?:\/\/\S+)\s*$/.exec(text);
  const link = m ? m[1]! : appUrl;
  const words = (m ? text.slice(0, m.index) : text).replace(/^MICO360( alert)?:?\s*/, '').trim();
  return [cleanParam(words), cleanParam(link)];
}
