import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { departmentsApi, DEPARTMENTS_KEY, type DepartmentChip } from '../../api/departments';
import type { ApiProject } from '../../api/projects';
import { ApiError } from '../../lib/api-client';
import { t } from '../../lib/i18n';
import { departmentMisfit } from '../../lib/department-filter';

/**
 * Department Management: a project's departments in its Edit form — saved on their own (like its categories), by
 * whoever may change the project. Offered: shared departments and its companies' own (active); ones it already has
 * stay listed even when inactive or no longer fitting (never cleared without someone unticking them).
 */
const reason = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));

export function ProjectDepartmentsEditor({ project }: { project: ApiProject }) {
  const qc = useQueryClient();
  const saved = useMemo(() => project.departments ?? [], [project.departments]);
  const [current, setCurrent] = useState<DepartmentChip[]>(saved);
  const companyIds = (project.companies ?? []).map((c) => c.id).sort();
  const optionsQ = useQuery({ queryKey: [...DEPARTMENTS_KEY, 'options', companyIds.join(',')], queryFn: () => departmentsApi(apiClient).options(companyIds) });
  const [chosen, setChosen] = useState<string[]>(saved.map((d) => d.id));
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (ids: string[]) => departmentsApi(apiClient).setProjectDepartments(project.id, ids),
    onSuccess: (list) => {
      setCurrent(list);
      setChosen(list.map((d) => d.id));
      setProblem(null);
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['project', project.id] });
      void qc.invalidateQueries({ queryKey: DEPARTMENTS_KEY });
    },
    onError: (err) => setProblem(reason(err)),
  });
  const offered = Array.isArray(optionsQ.data) ? optionsQ.data : [];
  const rows = [
    ...offered.map((d) => ({ id: d.id, name: d.name, whose: d.companyName ?? t('Shared'), note: null as string | null, misfit: false })),
    ...current.filter((d) => !offered.some((o) => o.id === d.id)).map((d) => ({ id: d.id, name: d.name, whose: '', note: d.misfit === true || departmentMisfit(d.companyId, companyIds) ? t('Doesn’t fit this company') : d.active ? t('No longer offered') : t('Inactive'), misfit: d.misfit === true || departmentMisfit(d.companyId, companyIds) })),
  ];
  const changed = chosen.length !== current.length || chosen.some((id) => !current.some((d) => d.id === id));
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  return (
    <fieldset data-project-departments className="rounded-2xl border border-line px-4 pb-3 pt-1">
      <legend className="px-1 text-sm font-semibold text-ink">{t('Departments')}</legend>
      <p className="mb-2 text-xs text-ink-2">{t('Saved straight away, apart from Save changes. Several can be chosen.')}</p>
      {optionsQ.isLoading ? <div className="skeleton h-10 rounded-lg" aria-hidden="true" /> : null}
      {!optionsQ.isLoading && rows.length === 0 ? <p className="text-sm text-ink-2">{t('No departments yet.')}</p> : null}
      <ul className="flex max-h-56 flex-col overflow-y-auto">
        {rows.map((d) => (
          <li key={d.id}>
            <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-1 hover:bg-ground">
              <input type="checkbox" className="h-4 w-4 accent-brand" checked={chosen.includes(d.id)} onChange={() => toggle(d.id)} disabled={save.isPending} />
              <bdi className="min-w-0 flex-1 truncate text-sm text-ink">{d.name}</bdi>
              <span className={`flex-none text-xs ${d.misfit ? 'font-medium text-warning' : 'text-ink-2'}`}>{d.note ?? d.whose}</span>
            </label>
          </li>
        ))}
      </ul>
      {problem ? <p role="alert" className="mt-2 text-sm text-danger">{problem}</p> : null}
      {changed ? (
        <button type="button" onClick={() => save.mutate(chosen)} disabled={save.isPending} className="mt-2 inline-flex min-h-9 items-center rounded-lg bg-brand px-3 text-sm font-semibold text-white disabled:opacity-60 touch-wide:min-h-11">
          {save.isPending ? t('Saving…') : t('Save departments')}
        </button>
      ) : null}
    </fieldset>
  );
}
