import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { departmentsApi, DEPARTMENTS_KEY, type DepartmentChip, type DepartmentListItem } from '../../api/departments';
import { useDialog } from '../../hooks/useDialog';
import { useMyCompanies } from '../../hooks/useMyCompanies';
import { ApiError } from '../../lib/api-client';
import { useEffectiveAdmin } from '../../lib/manager-view';
import { t } from '../../lib/i18n';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';

const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));

/**
 * New / Edit department: name, code, description and whose it is — shared by every company (administrators only) or
 * one company's own (administrators, and a company Manager for their companies). Only what changed is sent.
 */
export function DepartmentFormDialog({ department, onClose, onSaved }: { department?: DepartmentListItem | null; onClose: () => void; onSaved?: (d: DepartmentChip) => void }) {
  const qc = useQueryClient();
  const admin = useEffectiveAdmin();
  const { companies } = useMyCompanies();
  const ids = { title: useId(), name: useId(), code: useId(), desc: useId(), scope: useId(), scopeHint: useId() };
  const editing = !!department;
  const [name, setName] = useState(department?.name ?? '');
  const [code, setCode] = useState(department?.code ?? '');
  const [description, setDescription] = useState(department?.description ?? '');
  const [scope, setScope] = useState<string>(department ? (department.companyId ?? '') : admin ? '' : (companies[0]?.id ?? ''));
  const [problem, setProblem] = useState<string | null>(null);
  const dialogRef = useDialog(onClose);
  const api = departmentsApi(apiClient);
  const save = useMutation({
    mutationFn: async () => {
      if (!department) return api.create({ name: name.trim(), code: code.trim() || null, description: description.trim() || null, companyId: scope || null });
      const patch = {
        ...(name.trim() !== department.name ? { name: name.trim() } : {}),
        ...((code.trim() || null) !== department.code ? { code: code.trim() || null } : {}),
        ...((description.trim() || null) !== department.description ? { description: description.trim() || null } : {}),
        ...((scope || null) !== department.companyId ? { companyId: scope || null } : {}),
      };
      return Object.keys(patch).length ? api.update(department.id, patch) : department;
    },
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: DEPARTMENTS_KEY });
      onSaved?.(d);
      onClose();
    },
    onError: (err) => setProblem(problemOf(err)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setProblem(t('Give the department a name.'));
    setProblem(null);
    save.mutate();
  };
  // A company Manager chooses among their companies; moving between shared and a company is for administrators.
  const scopeChoices = [...(admin ? [{ value: '', label: t('Shared by every company') }] : []), ...companies.map((c) => ({ value: c.id, label: c.name }))];
  const scopeLocked = editing && !admin;
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={ids.title} className={`card relative ${dialogPanel('form')} animate-scale-in overflow-y-auto p-5`}>
          <h2 id={ids.title} className="font-display text-lg font-semibold text-ink">{editing ? t('Edit department') : t('New department')}</h2>
          <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-4">
            {problem ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.name} required>{t('Name')}</FieldLabel>
              <input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} dir="auto" autoComplete="off" className={fieldClass(false)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.code}>{t('Code')}</FieldLabel>
              <input id={ids.code} value={code} onChange={(e) => setCode(e.target.value)} maxLength={12} autoComplete="off" spellCheck={false} className={`${fieldClass(false)} font-mono`} />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.desc}>{t('Description')}</FieldLabel>
              <textarea id={ids.desc} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={3} dir="auto" className={fieldClass(false)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={ids.scope}>{t('Whose department')}</FieldLabel>
              <select id={ids.scope} value={scope} onChange={(e) => setScope(e.target.value)} disabled={scopeLocked} aria-describedby={ids.scopeHint} className={fieldClass(false)}>
                {scopeChoices.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
              <p id={ids.scopeHint} className="text-xs text-ink-2">
                {scopeLocked ? t('Only an administrator can move a department to another company.') : t('A shared department can be used in every company; a company’s own only in that company.')}
              </p>
            </div>
            <div className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" type="button" onClick={onClose} disabled={save.isPending} shortcut="cancel">{t('Cancel')}</Button>
              <Button type="submit" loading={save.isPending}>{editing ? t('Save changes') : t('Create department')}</Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}
