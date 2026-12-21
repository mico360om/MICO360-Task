import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { usersApi } from '../../api/users';
import { ApiError } from '../../lib/api-client';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { fieldClass } from '../ui/Field';
import { t } from '../../lib/i18n';

export interface RemovePersonalDataProps {
  person: { id: string; firstName: string; lastName: string; username: string; email: string; status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED' };
  /** After the removal: the person's new name ("Former user NNNN"). */
  onDone: (formerName: string) => void;
}

/**
 * Data policy (owner, 12 Dec 2026): Edit user's danger zone. "Remove personal data…" replaces a former member of
 * staff's details with "Former user NNNN" and placeholders — only once the account is deactivated (and saved),
 * and only after the administrator types the person's current email. It cannot be undone.
 */
export function RemovePersonalData({ person, onDone }: RemovePersonalDataProps) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const name = `${person.firstName} ${person.lastName}`.trim() || person.username;
  const deactivated = person.status === 'INACTIVE';
  const matches = typed.trim().toLowerCase() === person.email.trim().toLowerCase();

  const mut = useMutation({
    mutationFn: () => usersApi(apiClient).removePersonalData(person.id, typed.trim()),
    onSuccess: (r) => {
      setOpen(false);
      onDone(r.formerName);
    },
    onError: (err) => setError(err instanceof ApiError && err.status < 500 && err.message ? err.message : t('Couldn’t remove the personal data. Please try again.')),
  });

  return (
    <section aria-labelledby="eu-danger-title" className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 id="eu-danger-title" className="text-xs font-semibold uppercase tracking-wide text-danger">{t('Danger zone')}</h3>
      <div className="rounded-lg border border-danger/40 p-3">
        <p className="text-sm text-ink">{t('Remove personal data')}</p>
        <p id="eu-danger-hint" className="mb-3 mt-1 text-xs text-ink-2">
          {deactivated
            ? t('For a former member of staff: their name, email, phone and photo are replaced with “Former user” and a number. It cannot be undone.')
            : t('Deactivate the account and save first. Then their personal data can be removed.')}
        </p>
        <Button type="button" size="sm" variant="danger" disabled={!deactivated} aria-describedby="eu-danger-hint" onClick={() => (setTyped(''), setError(null), setOpen(true))}>
          {t('Remove personal data…')}</Button>
      </div>
      {open ? (
        <ConfirmDialog
          title={t('Remove {name}’s personal data?', { name })}
          confirmLabel={t('Remove personal data')}
          keepLabel={t('Cancel')}
          busy={mut.isPending}
          error={error}
          confirmDisabled={!matches}
          onConfirm={() => mut.mutate()}
          onClose={() => setOpen(false)}
        >
          <p>{t('This cannot be undone. What happens:')}</p>
          <ul className="mt-2 list-disc space-y-1 ps-5">
            <li>{t('Their name becomes “Former user” and a number. Their email, username, phone, SMS number, designation and photo are replaced or removed.')}</li>
            <li>{t('Their devices, sign-ins, trusted browsers, emailed codes, push notices, calendar link, bookmarks, stars, room PIN, Microsoft Teams connection and MICO AI chats are deleted.')}</li>
            <li>{t('Their tasks, comments and meeting records stay, shown under the new name, so the history is kept.')}</li>
          </ul>
          <label className="mt-3 grid gap-1">
            <span className="font-medium text-ink">
              {t('Type their email to confirm:')} <span dir="ltr" className="font-mono">{person.email}</span>
            </span>
            <input className={fieldClass()} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} dir="ltr" />
          </label>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
