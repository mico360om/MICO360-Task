/**
 * SMS alerts: the text of a message. Plain text, at most two SMS: 306 characters in the GSM alphabet (extension
 * characters such as [ ] € count two), or 134 when anything in it is not GSM (an Arabic title) and the whole message
 * goes as Unicode (UCS-2). The task's title is the part that is cut ("...") to fit. A plain hyphen, never a long dash,
 * so an English message stays GSM.
 */

/** Super Urgent task alerts (11 Dec 2026). */
export type TaskSmsKind = 'ASSIGNED' | 'BECAME' | 'BEFORE' | 'OVERDUE';
/** More SMS (owner, 12 Dec 2026): meeting starting soon, sign-in code, approval waiting, overdue Urgent task, system alert. */
/** Automatic rules (16 Dec 2026): RULE, a text an automatic rule's "Send SMS / WhatsApp" action sends. */
export type ExtraSmsKind = 'MEETING' | 'SIGNIN' | 'APPROVAL' | 'URGENT_OVERDUE' | 'SYSTEM' | 'RULE';
export type SmsKind = TaskSmsKind | ExtraSmsKind | 'TEST';
export const TASK_SMS_KINDS: readonly TaskSmsKind[] = ['ASSIGNED', 'BECAME', 'BEFORE', 'OVERDUE'];
export const EXTRA_SMS_KINDS: readonly ExtraSmsKind[] = ['MEETING', 'SIGNIN', 'APPROVAL', 'URGENT_OVERDUE', 'SYSTEM', 'RULE'];
/** Sent once, straight away, by the code that makes them (never by the sweep, never retried): tests and sign-in codes. */
export const ONE_SHOT_KINDS: readonly SmsKind[] = ['TEST', 'SIGNIN'];
export const isExtraKind = (k: SmsKind): k is ExtraSmsKind => (EXTRA_SMS_KINDS as readonly string[]).includes(k);
export const isTaskKind = (k: SmsKind): k is TaskSmsKind => (TASK_SMS_KINDS as readonly string[]).includes(k);

/** Two concatenated SMS: 2 × 153 GSM characters, or 2 × 67 UCS-2 characters. */
export const SMS_LIMIT = { gsm: 306, ucs2: 134 } as const;

const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€\f';
const BASIC = new Set([...GSM_BASIC]);
const EXTENDED = new Set([...GSM_EXTENDED]);

/** Every character is in the GSM 7-bit alphabet (basic or extension). */
export function isGsm7(text: string): boolean {
  for (const ch of text) if (!BASIC.has(ch) && !EXTENDED.has(ch)) return false;
  return true;
}

/** Its length in GSM characters (an extension character takes two). */
export function gsmLength(text: string): number {
  let n = 0;
  for (const ch of text) n += EXTENDED.has(ch) ? 2 : 1;
  return n;
}

/** Its length as sent: GSM characters, or UTF-16 units for Unicode. */
export function smsLength(text: string): { unicode: boolean; length: number; limit: number } {
  const unicode = !isGsm7(text);
  return unicode ? { unicode, length: text.length, limit: SMS_LIMIT.ucs2 } : { unicode, length: gsmLength(text), limit: SMS_LIMIT.gsm };
}

export function smsFits(text: string): boolean {
  const l = smsLength(text);
  return l.length <= l.limit;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "12 Dec", with the year when it isn't this year (in the company time zone). */
export function dueDayWords(dueDay: string, now: Date, timeZone: string): string {
  const [y, m, d] = dueDay.split('-').map(Number) as [number, number, number];
  const thisYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric' }).format(now));
  return `${d} ${MONTHS[m - 1]}${y === thisYear ? '' : ` ${y}`}`;
}

const OPENING: Record<TaskSmsKind, string> = {
  ASSIGNED: 'MICO360 SUPER URGENT:',
  BECAME: 'MICO360 SUPER URGENT:',
  BEFORE: 'MICO360 SUPER URGENT reminder:',
  OVERDUE: 'MICO360 SUPER URGENT, OVERDUE:',
};

export interface SmsTextInput {
  kind: TaskSmsKind;
  /** The task's key ("PMP-482"), shown as "#PMP-482". */
  key: string;
  title: string;
  /** Its due day (YYYY-MM-DD) or null. */
  dueDay: string | null;
  now: Date;
  timeZone: string;
  /** The task's link. */
  link: string;
}

/** Cut `title` (by whole characters) so `make(title)` fits; "..." marks the cut. */
function fitTitle(title: string, make: (t: string) => string): string {
  if (smsFits(make(title))) return make(title);
  const chars = [...title];
  // Shorten until it fits (at most a few hundred steps; titles are short).
  for (let n = chars.length - 1; n >= 0; n--) {
    const cut = chars.slice(0, n).join('').trimEnd();
    const text = make(cut ? `${cut}...` : '');
    if (smsFits(text)) return text;
  }
  return make('');
}

export function buildSmsText(input: SmsTextInput): string {
  const title = input.title.replace(/\s+/g, ' ').trim();
  const when = input.dueDay ? `${input.kind === 'OVERDUE' ? 'was due' : 'due'} ${dueDayWords(input.dueDay, input.now, input.timeZone)}` : 'no due date';
  const make = (t: string) => `${OPENING[input.kind]} #${input.key}${t ? ` ${t}` : ''} - ${when}. ${input.link}`;
  return fitTitle(title, make);
}

export function testSmsText(): string {
  return 'MICO360 Tasks: test message. SMS alerts for Super Urgent tasks can reach this phone.';
}

// ---- More SMS (owner, 12 Dec 2026) ----

/** One SMS: 160 GSM characters, or 70 when anything in it is not GSM. */
export const ONE_SMS_LIMIT = { gsm: 160, ucs2: 70 } as const;

export function fitsOne(text: string): boolean {
  const l = smsLength(text);
  return l.length <= (l.unicode ? ONE_SMS_LIMIT.ucs2 : ONE_SMS_LIMIT.gsm);
}

/**
 * Cut `title` so `make(title)` fits ONE SMS where it can (owner: under 160 characters where possible); when even an
 * empty title can't (a long address), the two-SMS limit, as for task alerts.
 */
function fitOne(title: string, make: (t: string) => string): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (fitsOne(make(clean))) return make(clean);
  const chars = [...clean];
  for (let n = chars.length - 1; n >= 1; n--) {
    const cut = chars.slice(0, n).join('').trimEnd();
    const text = make(`${cut}...`);
    if (fitsOne(text)) return text;
  }
  return fitTitle(clean, make);
}

/** "10:30" in the time zone. */
export function clockWords(at: Date, timeZone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((p) => [p.type, p.value]));
  return `${parts.hour}:${parts.minute}`;
}

/** Meeting starting soon: "MICO360: Site review starts at 10:30 (Room 2). https://…/meetings/…" */
export function meetingSmsText(input: { title: string; startAt: Date; timeZone: string; where: string | null; link: string }): string {
  const at = clockWords(input.startAt, input.timeZone);
  const where = input.where?.replace(/\s+/g, ' ').trim();
  return fitOne(input.title, (t) => `MICO360: ${t || 'Your meeting'} starts at ${at}${where ? ` (${where})` : ''}. ${input.link}`);
}

/** The text kept in the SMS log for a sign-in code: the code itself is never stored (owner, 12 Dec 2026). */
export const SIGNIN_HIDDEN_TEXT = 'Sign-in code (hidden)';

/** The sign-in code SMS (sent to the gateway only; never stored). */
export function signInSmsText(code: string, minutes: number): string {
  return `MICO360 sign-in code: ${code}. It works for ${minutes} minutes. Never share it.`;
}

/** Approval waiting too long, for a task: "MICO360: waiting for your approval for 24 h: #PMP-482 Pump check. https://…" */
export function taskApprovalSmsText(input: { key: string; title: string; hours: number; link: string }): string {
  return fitOne(input.title, (t) => `MICO360: waiting for your approval for ${input.hours} h: #${input.key}${t ? ` ${t}` : ''}. ${input.link}`);
}

/** Approval waiting too long, for a room booking: "MICO360: room booking waiting for your approval for 24 h: Room 2, 14 Dec 10:30. https://…" */
export function roomApprovalSmsText(input: { room: string; startAt: Date; timeZone: string; hours: number; link: string; now: Date }): string {
  const day = dueDayWords(new Intl.DateTimeFormat('en-CA', { timeZone: input.timeZone }).format(input.startAt), input.now, input.timeZone);
  const when = `${day} ${clockWords(input.startAt, input.timeZone)}`;
  return fitOne(input.room, (t) => `MICO360: room booking waiting for your approval for ${input.hours} h: ${t || 'a room'}, ${when}. ${input.link}`);
}

/** Overdue Urgent task: "MICO360 URGENT, OVERDUE: #PMP-482 Pump check - was due 12 Dec. https://…" */
export function urgentOverdueSmsText(input: { key: string; title: string; dueDay: string; now: Date; timeZone: string; link: string }): string {
  const when = dueDayWords(input.dueDay, input.now, input.timeZone);
  return fitOne(input.title, (t) => `MICO360 URGENT, OVERDUE: #${input.key}${t ? ` ${t}` : ''} - was due ${when}. ${input.link}`);
}

/** A system alert to administrators: "MICO360 alert: Last night's backup failed. https://…/admin/settings" */
export function systemSmsText(what: string, link: string): string {
  return fitOne(what, (t) => `MICO360 alert: ${t} ${link}`);
}

/**
 * An automatic rule's text (16 Dec 2026): "MICO360: <the rule's message> https://…/tasks/…". The message (placeholders
 * already filled; at most RULE_TEXT_MAX characters as typed) is cut with "..." to fit two SMS at most, as task alerts.
 */
export function ruleSmsText(message: string, link: string): string {
  return fitTitle(message.replace(/\s+/g, ' ').trim(), (t) => `MICO360: ${t || 'An automatic rule ran.'} ${link}`);
}

/** The most characters a rule's text message may have as typed (placeholders not yet filled). */
export const RULE_TEXT_MAX = 300;
