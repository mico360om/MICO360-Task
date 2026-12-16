import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import type { CompanyPeopleChange } from '../../api/companies';
import { usersApi } from '../../api/users';
import { useDialog } from '../../hooks/useDialog';
import { Button } from '../ui/Button';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { CompanyTickList } from './CompanyTickList';
import { problemText, refreshCompanies, useCompanyChoices } from './company-admin';
import { plural, t } from '../../lib/i18n';

export interface BulkCompanyDialogProps {
  mode: 'add' | 'remove';
  /** The people ticked on User Management. */
  userIds: string[];
  onClose: () => void;
  /** Sent: how many changed, and who couldn't be (with why). */
  onDone: (result: CompanyPeopleChange) => void;
}

/**
 * User Management's bulk assign: "Add 3 people to a company" (an active one) or "Remove 3 people
 * from a company" (any, archived ones too). The server changes each person on their own and says
 * who it couldn't change, and why (an employee keeps at least one company).
 */
export function BulkCompanyDialog({ mode, userIds, onClose, onDone }: BulkCompanyDialogProps) {
  const qc = useQueryClient();
  const fieldId = useId();
  const { companies } = useCompanyChoices(2);
  const offered = mode === 'add' ? companies.filter((c) => c.status === 'ACTIVE') : companies;
  const [companyId, setCompanyId] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const n = userIds.length;
  const title =
    mode === 'add'
      ? plural(n, { one: 'Add 1 person to a company', other: 'Add {count} people to a company' })
      : plural(n, { one: 'Remove 1 person from a company', other: 'Remove {count} people from a company' });

  const mut = useMutation({
    mutationFn: (id: string) => usersApi(apiClient).assignCompanies({ userIds, ...(mode === 'add' ? { addCompanyIds: [id] } : { removeCompanyIds: [id] }) }),
    onSuccess: (result) => {
      refreshCompanies(qc);
      onDone(result);
    },
    onError: (err) => setProblem(problemText(err, t('Couldn’t change their companies. Please try again.'))),
  });
  // While it is being sent, Escape and the backdrop keep it open (as ConfirmDialog does).
  const dialogRef = useDialog(mut.isPending ? () => {} : onClose);

  function send() {
    setProblem(null);
    // The server's words when no company is chosen.
    if (!companyId) return setProblem(t('Choose a company to add or remove.'));
    mut.mutate(companyId);
  }

  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={mut.isPending ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={`${fieldId}-title`} className={`card relative flex ${dialogPanel('small')} animate-scale-in flex-col overflow-hidden`}>
          {/* The companies scroll (a site can have many); the title and the buttons stay in view. */}
          <div className="flex-none px-5 pt-5">
            <h2 id={`${fieldId}-title`} className="font-display text-lg font-semibold text-ink">{title}</h2>
            {problem ? <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-1 pt-4">
            <CompanyTickList single legend={t('Company')} companies={offered} value={companyId ? [companyId] : []} onChange={(ids) => setCompanyId(ids[0] ?? '')} />
          </div>
          <div className="flex flex-none flex-col-reverse gap-2 px-5 pb-5 pt-4 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose} disabled={mut.isPending} shortcut="cancel" className="touch-wide:!min-h-11">{t('Cancel')}</Button>
            <Button variant={mode === 'add' ? 'primary' : 'danger'} onClick={send} loading={mut.isPending} className="touch-wide:!min-h-11">{mode === 'add' ? t('Add') : t('Remove')}</Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
