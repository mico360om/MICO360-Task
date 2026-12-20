import { Link } from 'react-router-dom';
import type { DepartmentChip } from '../../api/departments';
import { t } from '../../lib/i18n';

/** A project's or person's departments as small chips (each opens its page); nothing when there are none. */
export function DepartmentChips({ departments, link = true, className = '' }: { departments: readonly DepartmentChip[] | null | undefined; link?: boolean; className?: string }) {
  if (!departments || departments.length === 0) return null;
  return (
    <ul aria-label={t('Departments')} className={`flex flex-wrap gap-1 ${className}`}>
      {departments.map((d) => {
        const words = d.active ? d.name : t('{name} (inactive)', { name: d.name });
        const cls = `inline-flex max-w-[12rem] items-center rounded-full border border-line bg-ground px-2 py-0.5 text-[11px] font-medium ${d.active ? 'text-ink-2' : 'text-ink-3 line-through decoration-1'}`;
        return (
          <li key={d.id} className="min-w-0">
            {link ? (
              <Link to={`/departments/${encodeURIComponent(d.id)}`} className={`${cls} hover:border-brand/40 hover:text-brand`} onClick={(e) => e.stopPropagation()}>
                <bdi className="truncate">{words}</bdi>
              </Link>
            ) : (
              <span className={cls}><bdi className="truncate">{words}</bdi></span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
