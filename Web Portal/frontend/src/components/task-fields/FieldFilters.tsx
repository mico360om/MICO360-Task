import { useId, useRef, useState } from 'react';
import { activeFieldFilter, type FieldColumn } from '../../lib/task-field-columns';
import type { FieldFilter } from '../../lib/task-fields';
import { TOUCH_TALL } from '../../lib/touch';
import { useOwnEscape } from '../task-drawer/save-state';
import { t as tx } from '../../lib/i18n';

export type FieldFilterState = Record<string, FieldFilter>;

const BOX = `h-9 w-full min-w-0 rounded-lg border border-line bg-surface px-2.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 touch-wide:h-11`;

/** Only the filters that ask something. */
export function activeFieldFilters(f: FieldFilterState): FieldFilterState {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => activeFieldFilter(v)));
}

/**
 * Custom task fields (15 Dec 2026): "Task fields" in a task list's filters — a panel with one filter per field of the
 * projects shown: text contains, a number, money or date range (from / to), the dropdown's options, Yes / No.
 */
export function FieldFilters({ columns, value, onChange }: { columns: FieldColumn[]; value: FieldFilterState; onChange: (next: FieldFilterState) => void }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const base = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useOwnEscape(panelRef, () => {
    setOpen(false);
    buttonRef.current?.focus();
  }, open);
  if (!columns.length) return null;
  const count = Object.keys(activeFieldFilters(value)).length;
  const set = (id: string, f: FieldFilter | null) => {
    const next = { ...value };
    if (f && activeFieldFilter(f)) next[id] = f;
    else delete next[id];
    onChange(next);
  };
  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        data-field-filters-button
        className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors touch-wide:h-11 ${count ? 'border-brand bg-brand/5 text-brand' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
      >
        {tx('Task fields')}{count ? <span className="tabular-nums">· {count}</span> : null}
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={open ? 'rotate-180' : ''}>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          role="group"
          aria-label={tx('Filter by task fields')}
          className="absolute z-30 mt-1 w-[min(22rem,calc(100vw-2rem))] space-y-3 rounded-xl border border-line bg-surface p-3 shadow-lift max-sm:fixed max-sm:inset-x-4 max-sm:w-auto"
        >
          {columns.map((c) => {
            const id = `${base}-${c.id}`;
            const f = value[c.id];
            let control;
            if (c.type === 'NUMBER' || c.type === 'MONEY' || c.type === 'DATE') {
              const r = f?.kind === 'range' ? f : { kind: 'range' as const, from: '', to: '' };
              const type = c.type === 'DATE' ? 'date' : 'text';
              control = (
                <div className="flex items-center gap-2">
                  <input id={id} type={type} inputMode={type === 'text' ? 'decimal' : undefined} aria-label={tx('{name} from', { name: c.name })} placeholder={tx('From')} value={r.from ?? ''} onChange={(e) => set(c.id, { ...r, from: e.target.value })} className={BOX} />
                  <span className="text-xs text-ink-3">{tx('to')}</span>
                  <input type={type} inputMode={type === 'text' ? 'decimal' : undefined} aria-label={tx('{name} to', { name: c.name })} placeholder={tx('To')} value={r.to ?? ''} onChange={(e) => set(c.id, { ...r, to: e.target.value })} className={BOX} />
                </div>
              );
            } else if (c.type === 'DROPDOWN' || c.type === 'YES_NO') {
              const picked = f?.kind === 'pick' ? f.values : [];
              const choices = c.type === 'YES_NO' ? [{ v: 'yes', l: tx('Yes') }, { v: 'no', l: tx('No') }] : c.options.map((o) => ({ v: o, l: o }));
              control = (
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {choices.map((o) => (
                    <label key={o.v} className={`inline-flex items-center gap-1.5 text-sm text-ink ${TOUCH_TALL}`}>
                      <input
                        type="checkbox"
                        checked={picked.includes(o.v)}
                        onChange={(e) => set(c.id, { kind: 'pick', values: e.target.checked ? [...picked, o.v] : picked.filter((x) => x !== o.v) })}
                        className="h-4 w-4 accent-[var(--color-brand)]"
                      />
                      {o.l}
                    </label>
                  ))}
                </div>
              );
            } else {
              const contains = f?.kind === 'text' ? f.contains : '';
              control = <input id={id} type="search" placeholder={tx('Contains…')} value={contains} onChange={(e) => set(c.id, { kind: 'text', contains: e.target.value })} className={BOX} />;
            }
            return (
              <div key={c.id} data-field-filter={c.name}>
                {c.type === 'DROPDOWN' || c.type === 'YES_NO' ? (
                  <div dir="auto" className="mb-1 text-xs font-semibold text-ink-2">{c.name}</div>
                ) : (
                  <label htmlFor={id} dir="auto" className="mb-1 block text-xs font-semibold text-ink-2">{c.name}</label>
                )}
                {control}
              </div>
            );
          })}
          <div className="flex justify-between gap-2">
            <button type="button" onClick={() => onChange({})} disabled={!count} className={`rounded-lg px-2 py-1 text-xs font-medium text-ink-2 hover:bg-ground hover:text-ink disabled:opacity-40 ${TOUCH_TALL}`}>
              {tx('Clear')}</button>
            <button type="button" onClick={() => setOpen(false)} className={`rounded-lg px-3 py-1 text-xs font-semibold text-brand hover:bg-brand/10 ${TOUCH_TALL}`}>
              {tx('Done', undefined, 'button')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
