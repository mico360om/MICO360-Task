import { useId, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { isSetClash, type Clash, type OutboxItem, type ResolveChoice } from '../../lib/offline/outbox';
import { msg, t } from '../../lib/i18n';
import { useDateSettings } from '../../lib/useDatePrefs';
import { dateTimeText, dayText } from '../../lib/i18n/day-words-l10n';
import { buttonClass } from '../ui/Button';
import { TOUCH_TALL } from '../../lib/touch';
import { SYNC_WORDS, whenText } from './sync-words';

/** The words for a field someone else changed meanwhile (server modules/offline/clash.ts names them). */
const FIELD: Record<string, string> = {
  title: msg('Title'),
  description: msg('Description'),
  priority: msg('Priority'),
  dueDate: msg('Due date'),
  startDate: msg('Start date'),
  weight: msg('Weight'),
  isMilestone: msg('Milestone'),
  done: msg('Ticked'),
  text: msg('Text'),
  status: msg('Status'),
  assigneeId: msg('Assigned to'),
  type: msg('Type'),
  highlighted: msg('Highlighted'),
  decidedBy: msg('Decided by'),
  agendaItemId: msg('Agenda item'),
  columnId: msg('Status'),
};

function fieldName(item: OutboxItem, field: string): string {
  if (field === 'body') return item.kind === 'comment.edit' ? t('Comment') : t('Note');
  if (FIELD[field]) return t(FIELD[field]);
  const words = field.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const MAX_SHOWN = 240;

/** Rich text as its words (never its markup). */
function plainText(html: string): string {
  return html
    .replace(/<(br|\/p|\/li|\/div)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

type Names = { person: (id: string) => string | null };

/** A person's name from the synced people list (['directory']). */
function namesFrom(qc: QueryClient): Names {
  const people = qc.getQueryData<Array<{ id: string; firstName?: string; lastName?: string; username?: string }>>(['directory']);
  return {
    person: (id) => {
      const p = Array.isArray(people) ? people.find((x) => x.id === id) : undefined;
      if (!p) return null;
      return `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || p.username || null;
    },
  };
}

/** A value as the person reads it: None, Yes/No, a date, words instead of markup or codes. */
function valueText(field: string, v: unknown, timeZone: string, names: Names): string {
  if (v === null || v === undefined || v === '') return t('None');
  if (typeof v === 'boolean') return v ? t('Yes') : t('No');
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') {
    if (field === 'assigneeId') return names.person(v) ?? t('Someone');
    if (/^\d{4}-\d{2}-\d{2}(T00:00:00(\.000)?Z)?$/.test(v)) return dayText(v.slice(0, 10)) || v;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return dateTimeText(v, timeZone) || v;
    if (/^[A-Z][A-Z_]+$/.test(v)) {
      const words = v.replace(/_/g, ' ').toLowerCase();
      return t(words.charAt(0).toUpperCase() + words.slice(1));
    }
    const text = /<[a-z!/]/i.test(v) ? plainText(v) : v;
    return text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}…` : text || t('None');
  }
  // A person of a list ("Decided by") comes with their name.
  if (typeof v === 'object' && !Array.isArray(v) && typeof (v as { name?: unknown }).name === 'string') return (v as { name: string }).name || t('Someone');
  if (Array.isArray(v)) return v.map((x) => valueText(field, x, timeZone, names)).join(', ') || t('None');
  return t('Changed');
}

/** What a set clash is about: a person (assignees), a category (by its name on the task) or a tag (its name). */
function setName(item: OutboxItem, id: string, qc: QueryClient, names: Names): string {
  if (item.kind === 'assignees.merge') return names.person(id) ?? t('Someone');
  if (item.kind === 'categories.merge' || item.kind === 'categories.set') {
    const cats = qc.getQueryData<{ categories?: Array<{ id: string; name: string }> }>(['task', item.target.id])?.categories;
    return (Array.isArray(cats) ? cats.find((c) => c.id === id)?.name : undefined) ?? t('A category');
  }
  return id;
}

const SIDE = { add: msg('Added'), remove: msg('Removed') } as const;

/**
 * Offline app (Task 15, owner answers Q3 and Q10): a change held because someone else changed the same thing
 * meanwhile. Field by field: what I saw it become, what they made it, who and when ("Changed by Omar at 10:42",
 * in the person's own time zone) and Keep mine / Keep theirs. One field settles at once; several settle once each
 * has a choice (outbox.resolve with every field's pick). A meeting note also offers Keep both (mine added as a new
 * note below theirs).
 */
export function ClashReview({ item, onResolve }: { item: OutboxItem; onResolve: (choice: ResolveChoice) => Promise<void> }) {
  const qc = useQueryClient();
  const { timeZone } = useDateSettings();
  const names = namesFrom(qc);
  const clashes: Clash[] = item.clash?.clashes ?? [];
  const keyOf = (c: Clash) => (isSetClash(c) ? c.id : c.field);
  const [picks, setPicks] = useState<Record<string, 'mine' | 'theirs'>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const baseId = useId();

  const settle = async (choice: ResolveChoice) => {
    setBusy(true);
    setError(null);
    try {
      await onResolve(choice);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('Couldn’t settle this change. Try again.'));
      setBusy(false);
    }
  };

  const choose = (key: string, pick: 'mine' | 'theirs') => {
    const next = { ...picks, [key]: pick };
    setPicks(next);
    // One clash settles at once; with several (fix round 1, M-9) the picks can still change until Done.
    if (clashes.length === 1) void settle(next);
  };
  const allPicked = clashes.length > 0 && clashes.every((c) => picks[keyOf(c)]);

  const keepButton = (pressed: boolean, label: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-pressed={pressed}
      className={buttonClass(pressed ? 'primary' : 'secondary', 'sm', `${TOUCH_TALL} disabled:opacity-60`)}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-2">
      {clashes.length === 0 ? (
        // An older answer with no field list: one choice for the whole change.
        <div className="flex flex-wrap gap-2">
          {keepButton(false, SYNC_WORDS.keepMine, () => void settle('mine'))}
          {keepButton(false, SYNC_WORDS.keepTheirs, () => void settle('theirs'))}
        </div>
      ) : null}
      {clashes.map((c, i) => {
        const key = keyOf(c);
        const labelId = `${baseId}-${i}`;
        const set = isSetClash(c);
        const label = set ? setName(item, c.id, qc, names) : fieldName(item, c.field);
        const mine = set ? t(SIDE[c.mine]) : valueText(c.field, c.mine, timeZone, names);
        const theirs = set ? t(SIDE[c.theirs]) : valueText(c.field, c.theirs, timeZone, names);
        const when = whenText(c.changedAt, timeZone);
        const who = c.changedBy?.name || 'someone';
        return (
          <div key={key} role="group" aria-labelledby={labelId} className="rounded-lg border border-line p-2.5">
            <p id={labelId} dir="auto" className="text-xs font-semibold text-ink">
              {label}
            </p>
            <dl className="mt-1.5 grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
              <div className="min-w-0 rounded-md bg-ground px-2 py-1.5">
                <dt className="font-medium text-ink-2">{SYNC_WORDS.yours}</dt>
                <dd dir="auto" className="break-words text-ink">
                  {mine}
                </dd>
              </div>
              <div className="min-w-0 rounded-md bg-ground px-2 py-1.5">
                <dt className="font-medium text-ink-2">{SYNC_WORDS.theirs}</dt>
                <dd dir="auto" className="break-words text-ink">
                  {theirs}
                </dd>
              </div>
            </dl>
            {when || c.changedBy ? <p className="mt-1 text-xs text-ink-2">{SYNC_WORDS.changedBy(who, when)}</p> : null}
            <div className="mt-2 flex flex-wrap gap-2">
              {keepButton(picks[key] === 'mine', SYNC_WORDS.keepMine, () => choose(key, 'mine'))}
              {keepButton(picks[key] === 'theirs', SYNC_WORDS.keepTheirs, () => choose(key, 'theirs'))}
            </div>
          </div>
        );
      })}
      {clashes.length > 1 ? (
        <div>
          <button type="button" onClick={() => void settle(picks)} disabled={busy || !allPicked} className={buttonClass('primary', 'sm', `${TOUCH_TALL} disabled:opacity-60`)}>
            {SYNC_WORDS.done}
          </button>
          {allPicked ? null : <span className="ms-2 text-xs text-ink-2">{SYNC_WORDS.pickEach}</span>}
        </div>
      ) : null}
      {item.kind === 'note.edit' ? <div>{keepButton(false, SYNC_WORDS.keepBoth, () => void settle('both'))}</div> : null}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
