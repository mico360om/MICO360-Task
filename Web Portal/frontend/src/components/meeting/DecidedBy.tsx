import { useId, useState, type ReactNode } from 'react';
import type { NoteDecider } from '../../api/meetings';
import { deciderKey } from '../../lib/decided-by';
import { t } from '../../lib/i18n';
import { fill } from '../i18n/fill';
import { PeopleMultiPicker } from '../monthly-reports/PeopleMultiPicker';

/** The names one after another, each in its own direction. */
export function DeciderNames({ people }: { people: NoteDecider[] }): ReactNode {
  return people.map((d, i) => (
    <span key={deciderKey(d)}>
      {i > 0 ? t(', ', undefined, 'list') : null}
      <bdi className="font-medium text-ink">{d.name || t('Someone')}</bdi>
    </span>
  ));
}

/** "Decided by Ann, Omar". */
export function DecidedByLine({ people, className = '' }: { people: NoteDecider[]; className?: string }) {
  return (
    <p className={`[overflow-wrap:anywhere] ${className}`}>
      {fill(t('Decided by {names}'), { names: <DeciderNames people={people} /> })}
    </p>
  );
}

/**
 * A decision's optional "Decided by" (27 Dec 2026): one line until it is opened, then the meeting's people to tick.
 * Someone already named who has left the meeting since stays in the list, with their name.
 */
export function DecidedByField({ people, value, onChange }: { people: NoteDecider[]; value: NoteDecider[]; onChange: (next: NoteDecider[]) => void }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const choices = new Map([...people, ...value.filter((v) => !people.some((p) => deciderKey(p) === deciderKey(v)))].map((d) => [deciderKey(d), d]));
  return (
    <div className="min-w-0 text-sm">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-start text-ink-2 hover:text-ink touch-wide:min-h-11"
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{value.length ? fill(t('Decided by {names}'), { names: <DeciderNames people={value} /> }) : t('Decided by (optional)')}</span>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-none transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open ? (
        // Enter in the search must not save the note the picker sits in.
        <div id={panelId} className="mt-2" onKeyDown={(e) => e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'search' && e.preventDefault()}>
          <PeopleMultiPicker
            legend={t('Decided by')}
            max={50}
            items={[...choices].map(([id, d]) => ({ id, name: d.name || t('Someone'), ...(d.userId ? {} : { hint: t('Guest') }) }))}
            value={value.map(deciderKey)}
            onChange={(keys) => onChange(keys.flatMap((k) => choices.get(k) ?? []))}
          />
        </div>
      ) : null}
    </div>
  );
}
