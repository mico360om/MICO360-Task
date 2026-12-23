import { useId, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { backupsApi, type BackupCopy, type RestoreRun } from '../../api/backups';
import { useDialog } from '../../hooks/useDialog';
import { ApiError } from '../../lib/api-client';
import { t } from '../../lib/i18n';
import { copyWhen } from '../admin/backup-words';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { RESTORE_WORD } from './backup-page-words';

interface Props {
  copy: BackupCopy;
  timeZone: string;
  onStarted: (run: RestoreRun) => void;
  onClose: () => void;
}

/**
 * One-click Restore, confirmed: the copy's date, what is lost, the word RESTORE and the administrator's own
 * password. Focus starts in the first field, Escape and the backdrop keep today's data, and a refusal (a wrong
 * password, a backup running) is shown here in the server's words.
 */
export function RestoreDialog({ copy, timeZone, onStarted, onClose }: Props) {
  const id = useId();
  const [word, setWord] = useState('');
  const [password, setPassword] = useState('');
  const when = copyWhen(copy.createdAt, timeZone);
  const start = useMutation({
    mutationFn: () => backupsApi(apiClient).restore({ copyId: copy.id, word, password }),
    onSuccess: onStarted,
  });
  const busy = start.isPending;
  const dialogRef = useDialog(busy ? () => {} : onClose);
  const ready = word === RESTORE_WORD && password.length > 0;
  const wrongWord = word.length > 0 && !RESTORE_WORD.startsWith(word);
  const problem = start.isError ? (start.error instanceof ApiError && start.error.status < 500 && start.error.message ? start.error.message : t('The restore could not be started. Nothing was changed. Please try again.')) : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && !busy) start.mutate();
  };

  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`} className={`card relative ${dialogPanel('small')} animate-scale-in overflow-y-auto border-danger/40 p-5`} data-restore-dialog>
          <h2 id={`${id}-title`} className="font-display text-lg font-semibold text-danger">
            {t('Restore this copy?')}
          </h2>
          <div id={`${id}-body`} className="mt-3 space-y-3 text-sm text-ink-2">
            <p className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 font-medium text-danger">
              {t('The whole site goes back to how it was on {when}.', { when })}
            </p>
            <ul className="list-disc space-y-1 ps-5">
              <li>{t('Everything added or changed after that is lost: tasks, comments, files, meetings and people.')}</li>
              <li>{t('First a safety backup of today’s data is made. If the restore fails, the safety backup is put back.')}</li>
              <li>{t('The site pauses for a few minutes, then everyone signs in again.')}</li>
            </ul>
          </div>
          <form onSubmit={submit} className="mt-4 space-y-3" noValidate>
            <div className="flex flex-col gap-1">
              <FieldLabel htmlFor={`${id}-word`} required>
                {t('Type {word} to confirm', { word: RESTORE_WORD })}
              </FieldLabel>
              <input
                id={`${id}-word`}
                dir="ltr"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-required="true"
                aria-invalid={wrongWord || undefined}
                aria-describedby={wrongWord ? `${id}-word-help` : undefined}
                className={fieldClass(wrongWord, 'w-full font-mono')}
                value={word}
                onChange={(e) => setWord(e.target.value)}
              />
              {wrongWord ? (
                <p id={`${id}-word-help`} className="text-xs font-medium text-danger">
                  {t('Type {word} in capital letters.', { word: RESTORE_WORD })}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel htmlFor={`${id}-password`} required>
                {t('Your password')}
              </FieldLabel>
              <input id={`${id}-password`} type="password" dir="ltr" autoComplete="current-password" aria-required="true" className={fieldClass(false, 'w-full')} value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {problem ? (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {problem}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={onClose} disabled={busy} shortcut="cancel">
                {t('Keep today’s data')}
              </Button>
              <Button type="submit" variant="danger" loading={busy} disabled={!ready}>
                {t('Restore this copy')}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}
