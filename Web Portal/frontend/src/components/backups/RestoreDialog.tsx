import { useId, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { backupsApi, type BackupCopy, type RestoreRun, type RestoreScope } from '../../api/backups';
import { useDialog } from '../../hooks/useDialog';
import { ApiError } from '../../lib/api-client';
import { plural, t } from '../../lib/i18n';
import { copyWhen } from '../admin/backup-words';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { RestoreFilePicker } from './RestoreFilePicker';
import { RESTORE_SCOPES, RESTORE_SCOPE_HINT, RESTORE_SCOPE_LABEL, RESTORE_WORD } from './backup-page-words';

interface Props {
  copy: BackupCopy;
  timeZone: string;
  onStarted: (run: RestoreRun) => void;
  onClose: () => void;
  pollMs?: number;
}

/**
 * One-click Restore, confirmed: what to restore (everything, only the database, only chosen files), the copy's date, what is lost, the word RESTORE and the administrator's own
 * password. Focus starts in the first field, Escape and the backdrop keep today's data, and a refusal (a wrong
 * password, a backup running) is shown here in the server's words.
 */
export function RestoreDialog({ copy, timeZone, onStarted, onClose, pollMs }: Props) {
  const id = useId();
  const [scope, setScope] = useState<RestoreScope>('everything');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [word, setWord] = useState('');
  const [password, setPassword] = useState('');
  const when = copyWhen(copy.createdAt, timeZone);
  const start = useMutation({
    mutationFn: () => backupsApi(apiClient).restore({ copyId: copy.id, word, password, ...(scope === 'everything' ? {} : { scope }), ...(scope === 'files' ? { files: [...chosen] } : {}) }),
    onSuccess: onStarted,
  });
  const busy = start.isPending;
  const dialogRef = useDialog(busy ? () => {} : onClose);
  const ready = word === RESTORE_WORD && password.length > 0 && (scope !== 'files' || chosen.size > 0);
  const wrongWord = word.length > 0 && !RESTORE_WORD.startsWith(word);
  const problem = start.isError ? (start.error instanceof ApiError && start.error.status < 500 && start.error.message ? start.error.message : t('The restore could not be started. Nothing was changed. Please try again.')) : null;
  const size = scope === 'files' ? 'form' : 'small';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && !busy) start.mutate();
  };

  return (
    <ModalPortal>
      <div className={dialogLayer(size)}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`} className={`card relative ${dialogPanel(size)} animate-scale-in overflow-y-auto border-danger/40 p-5`} data-restore-dialog data-scope={scope}>
          <h2 id={`${id}-title`} className="font-display text-lg font-semibold text-danger">
            {t('Restore this copy?')}
          </h2>
          <fieldset className="mt-3" disabled={busy}>
            <legend className="text-sm font-medium text-ink">{t('What to restore')}</legend>
            <div className="mt-1 space-y-1">
              {RESTORE_SCOPES.map((s) => (
                <label key={s} className="flex cursor-pointer items-start gap-2.5 rounded-lg px-1 py-1.5 text-sm touch-wide:!min-h-11">
                  <input type="radio" name={`${id}-scope`} value={s} checked={scope === s} onChange={() => setScope(s)} aria-describedby={`${id}-scope-${s}`} aria-label={t(RESTORE_SCOPE_LABEL[s])} className="mt-0.5 h-4 w-4 flex-none accent-brand" />
                  <span>
                    <span className="block font-medium text-ink">{t(RESTORE_SCOPE_LABEL[s])}</span>
                    <span id={`${id}-scope-${s}`} className="block text-xs text-ink-2">
                      {t(RESTORE_SCOPE_HINT[s])}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div id={`${id}-body`} aria-live="polite" className="mt-3 space-y-3 text-sm text-ink-2">
            <p className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 font-medium text-danger">
              {scope === 'everything' ? t('The whole site goes back to how it was on {when}.', { when }) : scope === 'database' ? t('The database goes back to how it was on {when}.', { when }) : t('The files you choose go back to how they were on {when}.', { when })}
            </p>
            {scope === 'files' ? (
              <ul className="list-disc space-y-1 ps-5">
                <li>{t('A missing file is put back. A file that is the same now is left alone.')}</li>
                <li>{t('A file that is different is replaced. Today’s version is kept on the server for 7 days.')}</li>
                <li>{t('The database is not changed and the site stays open.')}</li>
              </ul>
            ) : (
              <ul className="list-disc space-y-1 ps-5">
                {scope === 'database' ? (
                  <>
                    <li>{t('Everything added or changed after that is lost: tasks, comments, meetings and people.')}</li>
                    <li>{t('Uploaded files are not changed. Files added or deleted since the copy may no longer match.')}</li>
                  </>
                ) : (
                  <li>{t('Everything added or changed after that is lost: tasks, comments, files, meetings and people.')}</li>
                )}
                <li>{t('First a safety backup of today’s data is made. If the restore fails, the safety backup is put back.')}</li>
                <li>{t('The site pauses for a few minutes, then everyone signs in again.')}</li>
              </ul>
            )}
          </div>
          <form onSubmit={submit} className="mt-4 space-y-3" noValidate>
            {scope === 'files' ? <RestoreFilePicker copy={copy} chosen={chosen} onChange={setChosen} pollMs={pollMs} /> : null}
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
                {scope === 'files' ? t('Cancel') : t('Keep today’s data')}
              </Button>
              <Button type="submit" variant="danger" loading={busy} disabled={!ready}>
                {scope === 'everything' ? t('Restore this copy') : scope === 'database' ? t('Restore the database') : chosen.size ? plural(chosen.size, { one: 'Restore {count} file', other: 'Restore {count} files' }) : t('Restore the chosen files')}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}
