import { useId, useMemo, useState, type ReactNode } from 'react';
import { plural, t } from '../../lib/i18n';
import { fieldClass } from '../ui/Field';

export interface PickItem {
  id: string;
  name: string;
  /** A second line (a project's code, a department's company). */
  hint?: string;
}

/**
 * Tick several from a list, with a search and the chosen ones as removable chips (the Learning Hub's PeoplePicker
 * pattern). Used for people (submitters, reviewers, a distribution list) and for projects and departments.
 */
export function PeopleMultiPicker({ legend, items, value, onChange, max = 100, loading = false, note, findLabel, emptyText, countText }: { legend: string; items: PickItem[] | undefined; value: string[]; onChange: (ids: string[]) => void; max?: number; loading?: boolean; note?: ReactNode; findLabel?: string; emptyText?: string; countText?: (n: number) => string }) {
  const searchId = useId();
  const [q, setQ] = useState('');
  const all = useMemo(() => items ?? [], [items]);
  const shown = useMemo(() => {
    const text = q.trim().toLocaleLowerCase('en');
    return text ? all.filter((p) => p.name.toLocaleLowerCase('en').includes(text) || (p.hint ?? '').toLocaleLowerCase('en').includes(text)) : all;
  }, [all, q]);
  const full = value.length >= max;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const chosen = value.map((id) => all.find((p) => p.id === id) ?? { id, name: t('Removed person') });
  const find = findLabel ?? t('Find a person');
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-semibold text-ink">
        {legend}
        <span className="font-normal text-ink-2" aria-hidden="true"> · </span>
        <span className="font-normal text-ink-2">{countText ? countText(value.length) : plural(value.length, { one: '{count} person chosen', other: '{count} people chosen' })}</span>
      </legend>
      {note ? <div className="mb-2 text-xs text-ink-2">{note}</div> : null}
      {chosen.length ? (
        <ul aria-label={t('Chosen: {what}', { what: legend })} className="mb-2 flex flex-wrap gap-1.5">
          {chosen.map((p) => (
            <li key={p.id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-ground ps-3 text-sm text-ink">
              <span dir="auto" className="min-w-0 truncate">{p.name}</span>
              <button type="button" aria-label={t('Remove {name}', { name: p.name })} onClick={() => toggle(p.id)} className="flex h-8 w-8 flex-none items-center justify-center rounded-full text-ink-2 hover:text-ink touch-wide:!h-11 touch-wide:!w-11">
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {loading ? (
        <div className="skeleton h-24 rounded-lg" aria-hidden="true" />
      ) : all.length === 0 ? (
        <p className="rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">{emptyText ?? t('No one to choose yet.')}</p>
      ) : (
        <>
          <label htmlFor={searchId} className="sr-only">{find}</label>
          <input id={searchId} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={find} className={fieldClass(false, 'mb-2 w-full')} />
          <ul className="max-h-52 divide-y divide-line overflow-y-auto rounded-lg border border-line">
            {shown.map((p) => {
              const on = value.includes(p.id);
              return (
                <li key={p.id}>
                  <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-ground touch-wide:!min-h-11">
                    <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(p.id)} className="mt-0.5 h-4 w-4 flex-none accent-brand" />
                    <span className="min-w-0">
                      <span dir="auto" className="block text-sm font-medium text-ink [overflow-wrap:anywhere]">{p.name}</span>
                      {p.hint ? <span dir="auto" className="block text-xs text-ink-2 [overflow-wrap:anywhere]">{p.hint}</span> : null}
                    </span>
                  </label>
                </li>
              );
            })}
            {shown.length === 0 ? <li className="px-3 py-2 text-sm text-ink-2">{t('Nothing matches.')}</li> : null}
          </ul>
          {full ? <p className="mt-1 text-xs text-ink-2">{t('That is the most you can choose ({n}).', { n: max })}</p> : null}
        </>
      )}
    </fieldset>
  );
}
