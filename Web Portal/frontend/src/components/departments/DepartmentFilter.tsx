import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { departmentsApi, DEPARTMENTS_KEY, type DepartmentListItem } from '../../api/departments';
import { AnchoredPopover } from '../ui/AnchoredPopover';
import { plural, t } from '../../lib/i18n';
import { EMPTY_DEPARTMENT_FILTER, isFiltering, keepKnown, loadDepartmentFilter, saveDepartmentFilter, type DepartmentFilterValue } from '../../lib/department-filter';

/** The departments I see (shared and my companies'; administrators all), shared by every filter on the page. */
export function useDepartmentList(enabled = true) {
  return useQuery({ queryKey: [...DEPARTMENTS_KEY, 'list'], queryFn: () => departmentsApi(apiClient).list(), staleTime: 60_000, enabled });
}

/**
 * The page's Department filter, remembered per page on this device. `ready` is false until the list has loaded (a
 * remembered department I no longer see is dropped then).
 */
export function useDepartmentFilter(page: string, enabled = true) {
  const [value, setValue] = useState<DepartmentFilterValue>(() => loadDepartmentFilter(page));
  const list = useDepartmentList(enabled);
  const departments = useMemo(() => (Array.isArray(list.data) ? list.data : []), [list.data]);
  useEffect(() => {
    if (!list.data) return;
    const kept = keepKnown(value, new Set(departments.map((d) => d.id)));
    if (kept !== value) setValue(kept);
  }, [list.data, departments, value]);
  const change = (v: DepartmentFilterValue) => {
    setValue(v);
    saveDepartmentFilter(page, v);
  };
  return { value, change, departments, ready: !!list.data };
}

const nameOf = (d: DepartmentListItem) => (d.active ? d.name : t('{name} (inactive)', { name: d.name }));

/**
 * A Department filter button: choose several departments and/or "No department". Shows nothing while there are no
 * departments to choose from (the page looks as before).
 */
export function DepartmentFilter({ value, onChange, departments, note, compact = false }: { value: DepartmentFilterValue; onChange: (v: DepartmentFilterValue) => void; departments: DepartmentListItem[]; /** What the filter narrows on this page, when that isn’t everything. */ note?: string; /** A tight toolbar (Calendar): the icon alone until something is chosen — named, with a tooltip. */ compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  if (departments.length === 0 && !isFiltering(value)) return null;
  const count = value.ids.length + (value.none ? 1 : 0);
  const label = count === 0 ? t('All departments') : count === 1 ? (value.none ? t('No department') : nameOf(departments.find((d) => d.id === value.ids[0]) ?? ({ name: '…', active: true } as DepartmentListItem))) : plural(count, { one: '{count} department', other: '{count} departments' });
  const toggle = (id: string) => onChange({ ...value, ids: value.ids.includes(id) ? value.ids.filter((x) => x !== id) : [...value.ids, id] });
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-department-filter
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('Department filter: {choice}', { choice: label })}
        onClick={() => setOpen((o) => !o)}
        title={compact && !count ? label : undefined}
        className={`inline-flex min-h-9 max-w-[16rem] items-center gap-1.5 rounded-lg border ${compact && !count ? 'min-w-9 justify-center px-2 touch-wide:min-w-11' : 'px-3'} text-sm font-medium transition-colors touch-wide:min-h-11 ${count ? 'border-brand/50 bg-brand/5 text-brand' : 'border-line bg-surface text-ink hover:border-brand/40'}`}
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4 flex-none" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" /></svg>
        {compact && !count ? null : <bdi className="truncate">{label}</bdi>}
      </button>
      {open ? (
        <AnchoredPopover anchor={trigger} labelledBy={titleId} onClose={() => setOpen(false)} className="w-[min(20rem,calc(100vw-1rem))] rounded-xl border border-line bg-surface p-3 shadow-lift">
          <h3 id={titleId} tabIndex={-1} data-popover-heading className={`${note ? 'mb-0.5' : 'mb-2'} text-sm font-bold text-ink outline-none`}>{t('Departments')}</h3>
          {note ? <p data-filter-note className="mb-2 text-xs text-ink-2">{note}</p> : null}
          <ul className="-mx-1 flex max-h-[min(22rem,50vh)] flex-col overflow-y-auto overscroll-contain">
            {departments.map((d) => (
              <li key={d.id}>
                <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-1.5 hover:bg-ground">
                  <input type="checkbox" className="h-4 w-4 accent-brand" checked={value.ids.includes(d.id)} onChange={() => toggle(d.id)} />
                  <span className="min-w-0 flex-1 py-1">
                    <bdi className="block truncate text-sm text-ink">{nameOf(d)}</bdi>
                    <span className="block truncate text-xs text-ink-2">{d.companyName ?? t('Shared')}</span>
                  </span>
                </label>
              </li>
            ))}
            <li className="mt-1 border-t border-line pt-1">
              <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-1.5 hover:bg-ground">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={value.none} onChange={() => onChange({ ...value, none: !value.none })} />
                <span className="text-sm text-ink">{t('No department')}</span>
              </label>
            </li>
          </ul>
          {count ? (
            <button type="button" data-popover-action onClick={() => onChange(EMPTY_DEPARTMENT_FILTER)} className="mt-2 inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm font-semibold text-brand hover:border-brand touch-wide:!min-h-11">
              {t('Show all departments')}
            </button>
          ) : null}
        </AnchoredPopover>
      ) : null}
    </>
  );
}
