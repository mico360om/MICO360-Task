/**
 * MICO AI's card of proposed changes, in words: what the card is called, each change's tick-box
 * label, which changes start ticked, what Confirm sends (the ticks and only the edits the person
 * made, which the server checks again), the results and Undo summed up, and the Undo countdown.
 */
import type { ConfirmBody, MeetingFields, ProposalChange, ProposalNeed } from '../api/mico-ai';
import { currentLang, plural, t } from './i18n';
import { fmtDate } from './i18n/format';

/** ", " between the parts of a summary ("، " in Arabic). */
const sep = () => (currentLang() === 'ar' ? '، ' : ', ');

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * 'YYYY-MM-DD' → 'Tue 27 Oct' (a calendar day, read as it is, never shifted), with the year when
 * it isn't `thisYear` ('Tue 5 Jan 2027').
 */
export function shortDay(key: string | null | undefined, thisYear?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key ?? '');
  if (!m) return t('No date');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (currentLang() === 'ar') {
    return fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', ...(thisYear && m[1] !== thisYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  }
  const year = thisYear && m[1] !== thisYear ? ` ${m[1]}` : '';
  return `${DAYS[d.getUTCDay()]} ${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}${year}`;
}

/** A time zone by its city: 'Asia/Muscat' → 'Muscat time', 'America/New_York' → 'New York time'. */
export function zoneLabel(timeZone: string): string {
  return t('{city} time', { city: (timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ') });
}

/**
 * What a change still needs putting right, given the person's edits so far: an edit to any of a
 * need's fields clears it (the server checks the change again on Confirm).
 */
export function remainingNeeds(item: ProposalChange, edits: Record<string, unknown> | undefined): ProposalNeed[] {
  const edited = new Set(Object.keys(edits ?? {}));
  return (item.needs ?? []).filter((n) => !n.fields.some((f) => edited.has(f)));
}

/**
 * Time left on Undo by the server's clock: the device's clock may be off, so the gap between the two
 * when the card arrived (`serverNow` against `receivedAt`) is taken off.
 */
export function undoLeft(undoUntil: string | null, serverNow: string, receivedAt: number, now: number): number {
  if (!undoUntil) return 0;
  const skew = Date.parse(serverNow) - receivedAt;
  return Date.parse(undoUntil) - (now + (Number.isFinite(skew) ? skew : 0));
}


/** The card's heading: "3 new tasks", "2 task changes", "1 meeting to schedule", or "4 changes to make". */
export function cardHeading(items: ProposalChange[]): string {
  const types = new Set(items.map((i) => i.type));
  const n = items.length;
  if (types.size === 1) {
    switch (items[0]!.type) {
      case 'create_task':
        return plural(n, { one: '{count} new task', other: '{count} new tasks' });
      case 'update_task':
        return plural(n, { one: '{count} task change', other: '{count} task changes' });
      case 'schedule_meeting':
        return plural(n, { one: '{count} meeting to schedule', other: '{count} meetings to schedule' });
      case 'draft_minutes':
        return plural(n, { one: 'Final minutes draft', other: '{count} final minutes drafts' });
    }
  }
  return plural(n, { one: '{count} change to make', other: '{count} changes to make' });
}

/** What a change's tick box says. */
export function changeLabel(item: ProposalChange): string {
  switch (item.type) {
    case 'create_task':
      return t('Create “{title}”', { title: item.fields.title.trim() || t('a task') });
    case 'update_task':
      return t('Change {key}', { key: item.task.key });
    case 'draft_minutes':
      return t('Draft the final minutes of {meeting}', { meeting: item.meeting.title });
    case 'schedule_meeting':
      return t('Schedule “{title}”', { title: item.fields.title.trim() || t('a meeting') });
  }
}

/** Ticked to begin with: every change, except one with something to put right first and one that can't go ahead. */
export function initialTicks(items: ProposalChange[]): Record<string, boolean> {
  return Object.fromEntries(items.map((i) => [i.id, !i.locked && (i.needs ?? []).length === 0]));
}

/**
 * What Confirm sends. A locked change is never included; an edit goes only when one was made — and
 * for a task change only the fields it changes. "Email the invitations" goes only when a meeting is on the card.
 */
export function confirmBody(items: ProposalChange[], ticks: Record<string, boolean>, edits: Record<string, Record<string, unknown>>, sendInvites: boolean): ConfirmBody {
  const out: ConfirmBody = {
    items: items.map((item) => {
      let e = edits[item.id] ?? {};
      if (item.type === 'update_task') e = Object.fromEntries(Object.entries(e).filter(([k]) => k in item.fields));
      // A change that still needs putting right never goes, whatever its tick box said.
      const include = !item.locked && !!ticks[item.id] && remainingNeeds(item, edits[item.id]).length === 0;
      return Object.keys(e).length && include ? { id: item.id, include, edits: e } : { id: item.id, include };
    }),
  };
  if (items.some((i) => i.type === 'schedule_meeting')) out.sendInvites = sendInvites;
  return out;
}

/** "2 done, 1 refused, 1 skipped" — or "Nothing was changed: …" when nothing was done. */
export function resultSummary(items: ProposalChange[]): string {
  const n = (s: string) => items.filter((i) => i.result?.status === s).length;
  const done = n('done');
  const refused = n('refused');
  const failed = n('failed');
  const skipped = n('skipped');
  const rest = [
    refused ? plural(refused, { other: '{count} refused' }) : '',
    failed ? plural(failed, { other: '{count} failed' }) : '',
    skipped ? plural(skipped, { other: '{count} skipped' }) : '',
  ].filter(Boolean);
  if (done === 0) return rest.length ? t('Nothing was changed: {list}', { list: rest.join(sep()) }) : t('Nothing was changed');
  return [plural(done, { other: '{count} done' }), ...rest].join(sep());
}

/** "1 put back, 1 left as it was". */
export function undoSummary(items: ProposalChange[]): string {
  const back = items.filter((i) => i.undo?.status === 'undone').length;
  const left = items.filter((i) => i.undo && i.undo.status !== 'undone').length;
  return [
    plural(back, { other: '{count} put back' }),
    ...(left ? [plural(left, { one: '{count} left as it was', other: '{count} left as they were' })] : []),
  ].join(sep());
}

/** Time left on Undo: "14:32". */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A list edited one item a line. */
export const linesOf = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
export const textOf = (list: string[]): string => list.join('\n');

/** How long a meeting lasts: "30 min", "1 h", "1 h 30 min". */
export function lengthLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? t('{n} h', { n: h }) : '', m ? t('{n} min', { n: m }) : ''].filter(Boolean).join(' ') || t('{n} min', { n: 0 });
}

/**
 * When a meeting is: "Tue 27 Oct, 10:00–10:30" in the company's time, as the card gives it — with
 * the zone named ("(Muscat time)") when the person's own differs, and the year when it isn't this year.
 */
export function meetingWhen(f: Pick<MeetingFields, 'date' | 'time' | 'minutes'>, opts: { zone?: string; thisYear?: string } = {}): string {
  const day = shortDay(f.date, opts.thisYear);
  const hm = /^(\d{2}):(\d{2})$/.exec(f.time ?? '');
  if (!hm) return t('{day}, time to pick', { day });
  const end = (Number(hm[1]) * 60 + Number(hm[2]) + f.minutes) % (24 * 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  const span = `${f.time}–${pad(Math.floor(end / 60))}:${pad(end % 60)}`;
  return opts.zone ? t('{day}, {time} ({zone})', { day, time: span, zone: zoneLabel(opts.zone) }) : t('{day}, {time}', { day, time: span });
}
