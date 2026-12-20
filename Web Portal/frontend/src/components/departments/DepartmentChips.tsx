import { Link } from 'react-router-dom';
import type { DepartmentChip } from '../../api/departments';
import { t } from '../../lib/i18n';
import { departmentMisfit } from '../../lib/department-filter';

/**
 * A project's or person's departments as small chips (each opens its page); nothing when there are none. Given the
 * project's companies, a company department outside them is flagged "doesn't fit this company" (kept, never cleared).
 */
export function DepartmentChips({ departments, link = true, className = '', companyIds }: { departments: readonly DepartmentChip[] | null | undefined; link?: boolean; className?: string; companyIds?: readonly string[] }) {
  if (!departments || departments.length === 0) return null;
  return (
    <ul aria-label={t('Departments')} className={`flex flex-wrap gap-1 ${className}`}>
      {departments.map((d) => {
        const misfit = d.misfit === true || departmentMisfit(d.companyId, companyIds);
        const words = d.active ? d.name : t('{name} (inactive)', { name: d.name });
        const label = misfit ? t('{name} — doesn’t fit this company', { name: words }) : undefined;
        const cls = `inline-flex max-w-[12rem] items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${misfit ? 'border-warning/50 bg-warning/10 text-warning' : `border-line bg-ground ${d.active ? 'text-ink-2' : 'text-ink-3 line-through decoration-1'}`}`;
        const mark = misfit ? <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg> : null;
        const extra = misfit ? { 'data-misfit': '', 'aria-label': label, title: label } : {};
        return (
          <li key={d.id} className="min-w-0">
            {link ? (
              <Link to={`/departments/${encodeURIComponent(d.id)}`} className={`${cls} hover:border-brand/40 hover:text-brand`} onClick={(e) => e.stopPropagation()} {...extra}>
                {mark}
                <bdi className="truncate">{words}</bdi>
              </Link>
            ) : (
              <span className={cls} {...extra}>{mark}<bdi className="truncate">{words}</bdi></span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
