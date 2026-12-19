/**
 * SMS alerts: the text of a message. Plain text, at most two SMS: 306 characters in the GSM alphabet (extension
 * characters such as [ ] € count two), or 134 when anything in it is not GSM (an Arabic title) and the whole message
 * goes as Unicode (UCS-2). The task's title is the part that is cut ("...") to fit. A plain hyphen, never a long dash,
 * so an English message stays GSM.
 *
 * Arabic version, stage E (Dec 2026): every text is in the RECIPIENT's language (`lang`, English when left out). An
 * Arabic text is always Unicode (UCS-2: 70 characters per SMS, 134 for two), which smsLength already counts; only the
 * person's content (a title, a room, a rule's message) is cut to fit, never the fixed words. Each Arabic text starts
 * with "MICO360" so WhatsApp's alertParams still drops the brand from {{1}}.
 */
import { formatDate, type Lang } from '../../lib/i18n-core';
import { translateText, translator } from '../../lib/server-i18n';

/** Super Urgent task alerts (11 Dec 2026). */
export type TaskSmsKind = 'ASSIGNED' | 'BECAME' | 'BEFORE' | 'OVERDUE';
/** More SMS (owner, 12 Dec 2026): meeting starting soon, sign-in code, approval waiting, overdue Urgent task, system alert. */
/** Automatic rules (16 Dec 2026): RULE, a text an automatic rule's "Send SMS / WhatsApp" action sends. */
export type ExtraSmsKind = 'MEETING' | 'SIGNIN' | 'APPROVAL' | 'URGENT_OVERDUE' | 'SYSTEM' | 'RULE';
/**
 * Send reminder (owner, 20 Dec 2026): REMIND, a reminder someone on a task sent its assignees by hand — sent at once
 * (never held for quiet hours or Pause, whatever the person's own SMS switches say), retried by the sweep like the
 * others, and only while SMS is on. It has no administrator switch of its own: the button is the choice.
 */
export type ManualSmsKind = 'REMIND';
export type SmsKind = TaskSmsKind | ExtraSmsKind | ManualSmsKind | 'TEST';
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

/** "12 Dec", with the year when it isn't this year (in the company time zone); Arabic: "12 ديسمبر". */
export function dueDayWords(dueDay: string, now: Date, timeZone: string, lang: Lang = 'en'): string {
  const [y, m, d] = dueDay.split('-').map(Number) as [number, number, number];
  const thisYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric' }).format(now));
  if (lang !== 'en') {
    // The day itself (no time): read at noon UTC, shown in UTC so it can't slip a day.
    const at = new Date(Date.UTC(y, m - 1, d, 12));
    return formatDate(at, lang, { day: 'numeric', month: 'long', ...(y === thisYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
  }
  return `${d} ${MONTHS[m - 1]}${y === thisYear ? '' : ` ${y}`}`;
}

/**
 * The whole sentence of a task alert, per kind and whether it has a due day ({task}: "#PMP-482 Pump check"). One key
 * per sentence, so Arabic never glues pieces; the English is exactly what it always was.
 */
const TASK_SENTENCES: Record<TaskSmsKind, { due: string; none: string }> = {
  ASSIGNED: { due: 'MICO360 SUPER URGENT: {task} - due {day}. {link}', none: 'MICO360 SUPER URGENT: {task} - no due date. {link}' },
  BECAME: { due: 'MICO360 SUPER URGENT: {task} - due {day}. {link}', none: 'MICO360 SUPER URGENT: {task} - no due date. {link}' },
  BEFORE: { due: 'MICO360 SUPER URGENT reminder: {task} - due {day}. {link}', none: 'MICO360 SUPER URGENT reminder: {task} - no due date. {link}' },
  OVERDUE: { due: 'MICO360 SUPER URGENT, OVERDUE: {task} - was due {day}. {link}', none: 'MICO360 SUPER URGENT, OVERDUE: {task} - no due date. {link}' },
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
  /** The recipient's language (English when left out). */
  lang?: Lang;
}

/** "#PMP-482 Pump check", or "#PMP-482" when the title is cut away. */
const taskWords = (key: string, t: string) => `#${key}${t ? ` ${t}` : ''}`;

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
  const tr = translator(input.lang ?? 'en');
  const title = input.title.replace(/\s+/g, ' ').trim();
  const sentence = TASK_SENTENCES[input.kind];
  const day = input.dueDay ? dueDayWords(input.dueDay, input.now, input.timeZone, tr.lang) : null;
  const make = (t: string) => tr.t(day ? sentence.due : sentence.none, { task: taskWords(input.key, t), day, link: input.link });
  return fitTitle(title, make);
}

/** The test message (System Settings → Send test SMS), in the language of the administrator who sent it. */
export function testSmsText(lang: Lang = 'en'): string {
  return translator(lang).t('MICO360 Tasks: test message. SMS alerts for Super Urgent tasks can reach this phone.');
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
 * Arabic (my call, Dec 2026): one Unicode SMS holds only 70 characters and the link alone takes most of them, so aiming
 * for one would cut every title (or a system alert's own words) to a stub — an Arabic text aims for two parts (134)
 * instead, as task alerts do; only the person's words are cut, and only when even two parts can't hold them.
 */
function fitOne(title: string, make: (t: string) => string, lang: Lang = 'en'): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (lang !== 'en') return fitTitle(clean, make);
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
export function meetingSmsText(input: { title: string; startAt: Date; timeZone: string; where: string | null; link: string; lang?: Lang }): string {
  const tr = translator(input.lang ?? 'en');
  const time = clockWords(input.startAt, input.timeZone);
  const where = input.where?.replace(/\s+/g, ' ').trim();
  return fitOne(input.title, (t) =>
    where
      ? tr.t('MICO360: {title} starts at {time} ({where}). {link}', { title: t || tr.t('Your meeting'), time, where, link: input.link })
      : tr.t('MICO360: {title} starts at {time}. {link}', { title: t || tr.t('Your meeting'), time, link: input.link }),
    tr.lang,
  );
}

/** The text kept in the SMS log for a sign-in code: the code itself is never stored (owner, 12 Dec 2026). */
export const SIGNIN_HIDDEN_TEXT = 'Sign-in code (hidden)';

/** The sign-in code SMS (sent to the gateway only; never stored). */
export function signInSmsText(code: string, minutes: number, lang: Lang = 'en'): string {
  const sentence = 'MICO360 sign-in code: {code}. It works for {count} minutes. Never share it.';
  return translator(lang).plural(minutes, { one: sentence, other: sentence }, { code });
}

/** Approval waiting too long, for a task: "MICO360: waiting for your approval for 24 h: #PMP-482 Pump check. https://…" */
export function taskApprovalSmsText(input: { key: string; title: string; hours: number; link: string; lang?: Lang }): string {
  const tr = translator(input.lang ?? 'en');
  const sentence = 'MICO360: waiting for your approval for {count} h: {task}. {link}';
  return fitOne(input.title, (t) => tr.plural(input.hours, { one: sentence, other: sentence }, { task: taskWords(input.key, t), link: input.link }), tr.lang);
}

/** Approval waiting too long, for a room booking: "MICO360: room booking waiting for your approval for 24 h: Room 2, 14 Dec 10:30. https://…" */
export function roomApprovalSmsText(input: { room: string; startAt: Date; timeZone: string; hours: number; link: string; now: Date; lang?: Lang }): string {
  const tr = translator(input.lang ?? 'en');
  const day = dueDayWords(new Intl.DateTimeFormat('en-CA', { timeZone: input.timeZone }).format(input.startAt), input.now, input.timeZone, tr.lang);
  const when = `${day} ${clockWords(input.startAt, input.timeZone)}`;
  const sentence = 'MICO360: room booking waiting for your approval for {count} h: {room}, {when}. {link}';
  return fitOne(input.room, (t) => tr.plural(input.hours, { one: sentence, other: sentence }, { room: t || tr.t('a room'), when, link: input.link }), tr.lang);
}

/** Overdue Urgent task: "MICO360 URGENT, OVERDUE: #PMP-482 Pump check - was due 12 Dec. https://…" */
export function urgentOverdueSmsText(input: { key: string; title: string; dueDay: string; now: Date; timeZone: string; link: string; lang?: Lang }): string {
  const tr = translator(input.lang ?? 'en');
  const day = dueDayWords(input.dueDay, input.now, input.timeZone, tr.lang);
  return fitOne(input.title, (t) => tr.t('MICO360 URGENT, OVERDUE: {task} - was due {day}. {link}', { task: taskWords(input.key, t), day, link: input.link }), tr.lang);
}

/**
 * A system alert to administrators: "MICO360 alert: Last night's backup failed. https://…/admin/settings". `what` is a
 * finished English sentence (sms-system SYSTEM_WORDS); an Arabic reader gets it through the catalog (unknown: English).
 */
export function systemSmsText(what: string, link: string, lang: Lang = 'en'): string {
  const tr = translator(lang);
  return fitOne(translateText(what, lang), (t) => tr.t('MICO360 alert: {what} {link}', { what: t, link }), lang);
}

/**
 * An automatic rule's text (16 Dec 2026): "MICO360: <the rule's message> https://…/tasks/…". The message (placeholders
 * already filled; at most RULE_TEXT_MAX characters as typed) is cut with "..." to fit two SMS at most, as task alerts.
 * The message is the rule's own words (never translated); only the fallback is in the reader's language.
 */
export function ruleSmsText(message: string, link: string, lang: Lang = 'en'): string {
  const tr = translator(lang);
  return fitTitle(message.replace(/\s+/g, ' ').trim(), (t) => `MICO360: ${t || tr.t('An automatic rule ran.')} ${link}`);
}

/** The most characters a rule's text message may have as typed (placeholders not yet filled). */
export const RULE_TEXT_MAX = 300;

// ---- Send reminder (owner, 20 Dec 2026) ----

/** The most characters of the sender's name an SMS keeps. */
const SENDER_MAX = 40;

/**
 * "MICO360 reminder from Sara Ali: #ACME-12 Pour the slab - due 22 Dec. Please send the photos. <link>" — in the
 * recipient's language. Two SMS at most: the note is cut first (to nothing if need be), then the title.
 */
export function taskRemindSmsText(input: { sender: string; key: string; title: string; dueDay: string | null; note: string | null; now: Date; timeZone: string; link: string; lang?: Lang }): string {
  const tr = translator(input.lang ?? 'en');
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
  const senderChars = [...clean(input.sender)];
  const sender = senderChars.length > SENDER_MAX ? `${senderChars.slice(0, SENDER_MAX).join('').trimEnd()}...` : senderChars.join('');
  const day = input.dueDay ? dueDayWords(input.dueDay, input.now, input.timeZone, tr.lang) : null;
  const head = (t: string) =>
    day ? tr.t('MICO360 reminder from {sender}: {task} - due {day}.', { sender, task: taskWords(input.key, t), day }) : tr.t('MICO360 reminder from {sender}: {task}.', { sender, task: taskWords(input.key, t) });
  const title = clean(input.title);
  const make = (t: string, note: string) => [head(t), note, input.link].filter(Boolean).join(' ');
  const note = input.note ? clean(input.note) : '';
  if (smsFits(make(title, note))) return make(title, note);
  const chars = [...note];
  for (let n = chars.length - 1; n >= 1; n--) {
    const text = make(title, `${chars.slice(0, n).join('').trimEnd()}...`);
    if (smsFits(text)) return text;
  }
  return fitTitle(title, (t) => make(t, ''));
}
