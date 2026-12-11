/**
 * SMS alerts: the text of a message. Plain text, at most two SMS: 306 characters in the GSM alphabet (extension
 * characters such as [ ] € count two), or 134 when anything in it is not GSM (an Arabic title) and the whole message
 * goes as Unicode (UCS-2). The task's title is the part that is cut ("...") to fit. A plain hyphen, never a long dash,
 * so an English message stays GSM.
 */

export type SmsKind = 'ASSIGNED' | 'BECAME' | 'BEFORE' | 'OVERDUE' | 'TEST';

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

const OPENING: Record<Exclude<SmsKind, 'TEST'>, string> = {
  ASSIGNED: 'MICO360 SUPER URGENT:',
  BECAME: 'MICO360 SUPER URGENT:',
  BEFORE: 'MICO360 SUPER URGENT reminder:',
  OVERDUE: 'MICO360 SUPER URGENT, OVERDUE:',
};

export interface SmsTextInput {
  kind: Exclude<SmsKind, 'TEST'>;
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
