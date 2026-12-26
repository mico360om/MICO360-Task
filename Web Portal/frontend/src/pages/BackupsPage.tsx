import { useEffect, useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, assetOrigin } from '../api/client';
import { backupsApi, type BackupCopy, type BackupOverview, type RestoreRun } from '../api/backups';
import { copyWhen, driveResultNote, sizeText } from '../components/admin/backup-words';
import { BackupSettingsForm } from '../components/backups/BackupSettingsForm';
import { RestoreDialog } from '../components/backups/RestoreDialog';
import { KIND_LABEL, RESTORE_SCOPE_LABEL, RESTORE_STATE_LABEL, restoreTone, scheduleSummary } from '../components/backups/backup-page-words';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiError } from '../lib/api-client';
import { plural, t } from '../lib/i18n';

/** While a copy is made or checked, or a restore runs, the page reads itself again this often. */
const POLL_MS = 3000;
/** With nothing running the page still looks this often: an automatic copy made meanwhile shows by itself. */
const IDLE_MS = 60_000;
const COARSE = 'touch-wide:!min-h-11';
const FOLDER = '“MICO360 Tasks backups”';
const DEFAULTS = { automatic: true, frequency: 'daily', hour: 2, weekDay: 0, keepDaily: 7, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false, monthDay: 1, keepHourly: 24, keepMonthly: 0 } as const;

type Note = { ok: boolean; text: string };

function isOverview(v: unknown): v is BackupOverview {
  const o = v as Partial<BackupOverview> | null | undefined;
  return Boolean(o && typeof o === 'object' && !Array.isArray(o) && Array.isArray(o.copies) && o.nightly && o.drive);
}

/** The server's own words for a refusal (one already running, Drive not set up), else `fallback`. */
function problemText(e: unknown, fallback: string): string {
  return e instanceof ApiError && e.status < 500 && e.message ? e.message : fallback;
}

/** `?drive=…` from Google's way back: read once, then taken out of the address. */
function takeDriveResult(): Note | null {
  const params = new URLSearchParams(window.location.search);
  const note = driveResultNote(params.get('drive'));
  if (params.has('drive')) {
    params.delete('drive');
    const search = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
  }
  return note;
}

const noteClass = (ok: boolean) => `rounded-lg px-3 py-2 text-sm ${ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`;

function Section({ title, children, aside, name }: { title: string; children: ReactNode; aside?: ReactNode; name: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="card card-pad mb-4" data-backups-section={name}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="text-base font-semibold text-ink">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Something to act on, above the sections: a sign and the server's words. */
function Warning({ tone, children }: { tone: 'danger' | 'warning'; children: ReactNode }) {
  return (
    <div role="alert" className={`mb-3 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${tone === 'danger' ? 'border-danger/30 bg-danger-soft text-danger' : 'border-warning/30 bg-warning-soft text-warning'}`}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-px flex-none">
        <path d="M12 3.5 22 20H2L12 3.5ZM12 10v4.5M12 17.4v.1" />
      </svg>
      <p className="min-w-0 max-w-[90ch] break-words">{children}</p>
    </div>
  );
}

function Fact({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-ground px-4 py-3">
      <dt className="text-xs font-medium text-ink-2">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-ink">{value}</dd>
      {note ? <dd className="mt-0.5 text-xs text-ink-2">{note}</dd> : null}
    </div>
  );
}

/** A sentence with an element in place of one of its {values} (Arabic word order differs, so the sentence stays whole). */
function Placed({ text, slot, children }: { text: string; slot: string; children: ReactNode }) {
  const [before = '', after = ''] = text.split(slot);
  return (
    <>
      {before}
      {children}
      {after}
    </>
  );
}

/** "Checked ✔ (date)", "Damaged ✖", "Checking…" or "Not checked yet". */
function CheckState({ copy, timeZone }: { copy: BackupCopy; timeZone: string }) {
  if (copy.checking) return <span className="font-medium text-ink-2">{t('Checking…')}</span>;
  const check = copy.check;
  if (!check) return <span className="text-ink-3">{t('Not checked yet')}</span>;
  if (check.status === 'OK') {
    return (
      <span className="flex items-center gap-1 font-medium text-success" data-check="ok">
        <span aria-hidden="true">✔</span>
        <span>{t('Checked ({when})', { when: copyWhen(check.at, timeZone) })}</span>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 font-medium text-danger" data-check={check.status === 'KEY' ? 'key' : 'damaged'}>
      <span aria-hidden="true">✖</span>
      <span>{check.status === 'KEY' ? t('Locked with a different key') : t('Damaged')}</span>
    </span>
  );
}

interface RowProps {
  copy: BackupCopy;
  timeZone: string;
  driveConnected: boolean;
  downloading: boolean;
  checking: boolean;
  restoreBlocked: string | null;
  /** Why this copy can't be deleted now (null: it can). */
  deleteBlocked: string | null;
  onDelete: () => void;
  onDownload: () => void;
  onCheck: () => void;
  onRestore: () => void;
}

function CopyRow({ copy, timeZone, driveConnected, downloading, checking, restoreBlocked, deleteBlocked, onDownload, onCheck, onRestore, onDelete }: RowProps) {
  const when = copyWhen(copy.createdAt, timeZone);
  const bad = copy.check && copy.check.status !== 'OK' ? copy.check : null;
  const whyNot = bad ? (bad.status === 'KEY' ? t('This copy is locked with a different backup key, so it can’t be restored here.') : t('This copy is damaged, so it can’t be restored.')) : restoreBlocked;
  const reasonId = useId();
  const deleteReasonId = useId();
  return (
    <li
      className="grid gap-x-5 gap-y-2 px-3 py-3 [@container(min-width:66rem)]:grid-cols-[9.5rem_8.5rem_4rem_minmax(12rem,1fr)_auto] [@container(min-width:66rem)]:items-center [@container(min-width:66rem)]:py-2"
      data-copy={copy.id}
    >
      <div className="text-sm font-semibold tabular-nums text-ink">{when}</div>
      {/* On a narrow card: the kind, size, check and Drive on one wrapping line; on a wide one each has its column. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2 [@container(min-width:66rem)]:contents">
        <span className="flex">
          <Badge tone={copy.kind === 'nightly' ? 'info' : copy.kind === 'manual' ? 'brand' : copy.kind === 'safety' ? 'warning' : 'neutral'}>{t(KIND_LABEL[copy.kind])}</Badge>
        </span>
        <span className="tabular-nums">{sizeText(copy.sizeBytes)}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <CheckState copy={copy} timeZone={timeZone} />
          <span className="text-ink-2" data-settings={copy.settings ? 'in' : 'out'}>{copy.settings ? t('Settings included') : t('Settings not included')}</span>
          {copy.drive === 'UPLOADED' ? (
            <span className="flex items-center gap-1 font-medium text-success">
              <span aria-hidden="true">✓</span>
              <span>{t('Sent to Google Drive')}</span>
            </span>
          ) : copy.drive === 'FAILED' ? (
            <span className="flex items-center gap-1 font-medium text-danger" title={copy.driveError ?? undefined}>
              <span aria-hidden="true">✗</span>
              <span>{t('Not sent to Google Drive')}</span>
            </span>
          ) : driveConnected && copy.kind !== 'safety' ? (
            <span className="text-ink-3">{t('Not in Google Drive')}</span>
          ) : null}
        </span>
      </div>
      <div className="flex flex-wrap gap-2 [@container(min-width:66rem)]:flex-nowrap">
        <Button size="sm" variant="secondary" disabled={Boolean(whyNot)} title={whyNot ?? undefined} onClick={onRestore} aria-label={t('Restore the copy of {when}', { when })} aria-describedby={whyNot && bad ? reasonId : undefined} className={COARSE}>
          {t('Restore')}
        </Button>
        <Button size="sm" variant="secondary" loading={downloading} onClick={onDownload} aria-label={t('Download the copy of {when}', { when })} className={COARSE}>
          {t('Download')}
        </Button>
        <Button size="sm" variant="secondary" loading={checking || Boolean(copy.checking)} onClick={onCheck} aria-label={t('Check the copy of {when}', { when })} className={COARSE}>
          {t('Check this copy')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={Boolean(deleteBlocked)}
          title={deleteBlocked ?? undefined}
          onClick={onDelete}
          aria-label={t('Delete the copy of {when}', { when })}
          aria-describedby={deleteBlocked ? deleteReasonId : undefined}
          className={`${COARSE} ${deleteBlocked ? '' : '!text-danger hover:!bg-danger-soft'}`}
        >
          {t('Delete')}
        </Button>
        {deleteBlocked ? <span id={deleteReasonId} className="sr-only">{deleteBlocked}</span> : null}
      </div>
      {bad ? (
        <div className="col-span-full text-xs">
          {bad.error ? <p className="text-danger">{bad.error}</p> : null}
          {whyNot ? <p id={reasonId} className="text-ink-2">{whyNot}</p> : null}
        </div>
      ) : null}
    </li>
  );
}

/** Used and total space in the connected Google Drive, and a word when the next copy would not fit. */
function DriveSpace({ storage, nextCopyBytes }: { storage: { usedBytes: number; totalBytes: number | null }; nextCopyBytes: number }) {
  const short = storage.totalBytes !== null && storage.totalBytes - storage.usedBytes < nextCopyBytes;
  return (
    <p className={`mt-1 text-xs ${short ? 'font-medium text-warning' : 'text-ink-2'}`} data-drive-space>
      {storage.totalBytes === null
        ? t('Google Drive space: {used} used.', { used: sizeText(storage.usedBytes) })
        : t('Google Drive space: {used} of {total} used.', { used: sizeText(storage.usedBytes), total: sizeText(storage.totalBytes) })}{' '}
      {short ? t('The next copy may not fit there: free some space, or keep fewer copies.') : null}
    </p>
  );
}

/** A restore under way: which step it is at. A stuck one: what to do. */
function RestoreNow({ run, timeZone }: { run: RestoreRun; timeZone: string }) {
  const when = copyWhen(run.copyCreatedAt, timeZone);
  if (run.state === 'stuck') {
    return (
      <div role="alert" className="mb-4 rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger" data-restore-stuck>
        <p className="font-semibold">{t('The restore of the copy of {when} is stuck, and the site is paused.', { when })}</p>
        {run.error ? <p className="mt-1">{run.error}</p> : null}
        <ol className="mt-2 list-decimal space-y-1 ps-5">
          <li>{t('Do not make changes on the site.')}</li>
          <li>{t('Restart the app from the hosting panel. At start it puts the safety backup back by itself.')}</li>
          <li>{t('If it is still stuck, follow “If a restore gets stuck” in the backup guide (docs/BACKUPS.md).')}</li>
        </ol>
        {run.safetyFileName ? (
          <p className="mt-2">
            <Placed text={t('The safety backup of the data from before the restore is {file}.')} slot="{file}">
              <span dir="ltr" className="break-all font-mono">{run.safetyFileName}</span>
            </Placed>
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div role="status" className="mb-4 rounded-xl border border-info/40 bg-info-soft px-4 py-3 text-sm text-ink" data-restore-running>
      <p className="font-semibold">{run.scope === 'files' ? t('Putting back chosen files from the copy of {when}', { when }) : run.scope === 'database' ? t('Restoring only the database from the copy of {when}', { when }) : t('Restoring the copy of {when}', { when })}</p>
      <p className="mt-1 text-ink-2">
        {t('Now: {step}.', { step: t(RESTORE_STATE_LABEL[run.state]) })} {run.scope === 'files' ? t('The site stays open.') : t('The site pauses for a few minutes. Everyone signs in again afterwards.')}
      </p>
    </div>
  );
}

function HistoryRow({ run, timeZone }: { run: RestoreRun; timeZone: string }) {
  return (
    <li className="px-3 py-3" data-restore={run.id}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm font-medium text-ink">{copyWhen(run.startedAt, timeZone)}</span>
        <Badge tone={restoreTone(run.state)}>{t(RESTORE_STATE_LABEL[run.state])}</Badge>
        {run.scope && run.scope !== 'everything' ? <span className="text-xs font-medium text-ink-2">{t(RESTORE_SCOPE_LABEL[run.scope])}</span> : null}
      </div>
      <p className="mt-1 text-xs text-ink-2">{t('Copy of {when} · started by {name}', { when: copyWhen(run.copyCreatedAt, timeZone), name: run.byName || t('an administrator') })}</p>
      {run.error ? <p className="mt-1 text-xs text-danger">{run.error}</p> : null}
      {run.files && run.state === 'done' ? <p className="mt-1 text-xs text-ink-2">{t('Files put back: {restored}. Already the same: {same}.', { restored: run.files.added + run.files.replaced, same: run.files.same })}</p> : null}
      {run.files?.names.length ? (
        <p className="mt-1 text-xs text-ink-2 [overflow-wrap:anywhere]">
          <bdi>{run.files.names.join(', ')}</bdi>
          {run.files.chosen > run.files.names.length ? ' …' : ''}
        </p>
      ) : null}
      {(run.state === 'done' || run.state === 'failed') && run.filesKeptAside ? <p className="mt-1 text-xs text-ink-2">{run.scope === 'files' ? t('The replaced files are kept on the server for 7 days.') : t('The files from before this restore are kept on the server for 7 days.')}</p> : null}
    </li>
  );
}

/**
 * Admin → Backups (administrators): the status, the kept copies (Check this copy, Download, Restore), the settings
 * (how often, when, how many copies), Google Drive, and the history of restores.
 */
export function BackupsPage({ pollMs = POLL_MS, idleMs = IDLE_MS, open = (url: string) => window.location.assign(url) }: { pollMs?: number; idleMs?: number; open?: (url: string) => void } = {}) {
  const qc = useQueryClient();
  // "Back up now" was pressed: the run's start (server time) and when its answer came (this browser).
  const [waiting, setWaiting] = useState<{ since: string; at: number } | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [driveNote, setDriveNote] = useState<Note | null>(null);
  const [askDisconnect, setAskDisconnect] = useState(false);
  const [restoring, setRestoring] = useState<BackupCopy | null>(null);
  const [deleting, setDeleting] = useState<BackupCopy | null>(null);

  const q = useQuery({
    queryKey: ['backups'],
    queryFn: () => backupsApi(apiClient).overview(),
    refetchInterval: (query) => {
      const d = isOverview(query.state.data) ? query.state.data : null;
      return waiting || d?.running || d?.restore?.current || d?.copies.some((c) => c.checking) ? pollMs : idleMs;
    },
  });
  const data = isOverview(q.data) ? q.data : null;

  useEffect(() => {
    const result = takeDriveResult();
    if (result) setDriveNote(result);
  }, []);

  // "Back up now" finished: say so (a failure shows as the warning). Only an overview read after the
  // start was answered counts — the one on screen before it doesn't know about the new copy yet.
  useEffect(() => {
    if (!waiting || !data || data.running || q.dataUpdatedAt <= waiting.at) return;
    setWaiting(null);
    if (data.lastSuccess && data.lastSuccess.at >= waiting.since) setNote({ ok: true, text: t('The copy is ready.') });
  }, [data, waiting, q.dataUpdatedAt]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['backups'] });
  const start = useMutation({
    mutationFn: () => backupsApi(apiClient).start(),
    onSuccess: (run) => {
      setNote(null);
      setWaiting({ since: run.startedAt, at: Date.now() });
      void refresh();
    },
    onError: (e) => setNote({ ok: false, text: problemText(e, t('Couldn’t start the backup. Please try again.')) }),
  });
  const download = useMutation({
    mutationFn: (id: string) => backupsApi(apiClient).downloadLink(id),
    onSuccess: (url) => open(`${assetOrigin}${url}`),
    onError: (e) => setNote({ ok: false, text: problemText(e, t('Couldn’t download that copy. Please try again.')) }),
  });
  const check = useMutation({
    mutationFn: (id: string) => backupsApi(apiClient).check(id),
    onSuccess: () => {
      setNote(null);
      void refresh();
    },
    onError: (e) => setNote({ ok: false, text: problemText(e, t('Couldn’t check that copy. Please try again.')) }),
  });
  const remove = useMutation({
    mutationFn: (copy: BackupCopy) => backupsApi(apiClient).remove(copy.id),
    onSuccess: async (_done, copy) => {
      setDeleting(null);
      setNote({ ok: true, text: t('The copy of {when} is deleted.', { when: copyWhen(copy.createdAt, tz) }) });
      await refresh();
    },
    // Already gone (deleted in another window, or by the clean-up): the list says what is left.
    onError: () => void refresh(),
  });
  const connect = useMutation({
    mutationFn: () => backupsApi(apiClient).connectDrive(),
    onSuccess: (url) => open(url),
    onError: (e) => setDriveNote({ ok: false, text: problemText(e, t('Couldn’t open Google’s page. Please try again.')) }),
  });
  const disconnect = useMutation({
    mutationFn: () => backupsApi(apiClient).disconnectDrive(),
    onSuccess: async () => {
      setAskDisconnect(false);
      setDriveNote({ ok: true, text: t('Google Drive is disconnected. The copies already there stay.') });
      await refresh();
    },
  });

  const running = Boolean(data?.running) || start.isPending || Boolean(waiting);
  const tz = data?.nightly.timeZone ?? 'Asia/Muscat';
  const settings = { ...DEFAULTS, automatic: data?.nightly.enabled ?? true, hour: data?.nightly.hour ?? 2, ...data?.settings };
  const restoreNow = data?.restore?.current ?? null;
  const history = data?.restore?.history ?? [];
  const restoreBlocked = restoreNow ? t('A restore is running. Wait for it to finish.') : running ? t('A backup is being made. Wait for it to finish, then restore.') : null;
  const newest = data?.copies[0] ?? null;
  // The server's own rule (it refuses these too): never the only copy that can be restored.
  const usable = (data?.copies ?? []).filter((c) => !c.check || c.check.status === 'OK');
  const deleteBlockedFor = (c: BackupCopy): string | null =>
    restoreNow
      ? t('A restore is running. Wait for it to finish.')
      : running
        ? t('A backup is being made. Wait for it to finish, then delete.')
        : c.checking
          ? t('This copy is being checked. Wait for it to finish.')
          : usable.length === 1 && usable[0]!.id === c.id
            ? t('This is the only good copy, so it can’t be deleted. Make a new one first.')
            : c.check?.status === 'OK' && !usable.some((o) => o.id !== c.id && o.check?.status === 'OK')
              ? t('This is the only copy that has passed its check. Check another copy first.')
              : null;

  return (
    <div data-backups-page>
      <PageHeader
        title={t('Backups')}
        eyebrow={t('Admin')}
        subtitle={t('Copies of the whole site, and how to bring one back')}
        actions={
          data ? (
            <Button loading={running} disabled={Boolean(restoreNow)} onClick={() => start.mutate()} className={COARSE} data-back-up-now>
              {t('Back up now')}
            </Button>
          ) : null
        }
      />
      {q.isLoading ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : !data ? (
        <LoadError what={t('the backups')} onRetry={() => void q.refetch()} />
      ) : (
        <>
          {restoreNow ? <RestoreNow run={restoreNow} timeZone={tz} /> : null}
          {data.warning ? <Warning tone="danger">{data.warning}</Warning> : null}
          {data.folderWarning ? <Warning tone="warning">{data.folderWarning}</Warning> : null}
          {data.keyWarning ? <Warning tone="warning">{data.keyWarning}</Warning> : null}
          {data.spaceWarning ? <Warning tone="warning">{data.spaceWarning}</Warning> : null}
          {note ? <p role="status" className={`mb-3 ${noteClass(note.ok)}`}>{note.text}</p> : null}

          <Section title={t('Status')} name="status">
            <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Fact
                label={t('Last backup')}
                value={data.lastSuccess ? copyWhen(data.lastSuccess.at, tz) : t('No copies yet')}
                note={data.lastSuccess ? sizeText(data.lastSuccess.sizeBytes) : t('Press Back up now to make the first one.')}
              />
              <Fact label={t('Next automatic backup')} value={data.nextRunAt ? copyWhen(data.nextRunAt, tz) : t('Off')} note={scheduleSummary(settings)} />
              <Fact
                label={t('Copies kept')}
                value={plural(data.copies.length, { one: '{count} copy', other: '{count} copies' })}
                note={t('{size} on the server', { size: sizeText(data.keptBytes ?? 0) })}
              />
              <Fact
                label={t('Newest copy')}
                value={newest ? <CheckState copy={newest} timeZone={tz} /> : t('No copies yet')}
                note={data.encrypted ? t('Copies are locked with the backup key.') : t('Copies are not locked with a key.')}
              />
            </dl>
            <p className="mt-3 max-w-[90ch] text-xs text-ink-2" data-settings-note>
              {data.encrypted
                ? t('New copies also hold the hosting settings and keys, except the backup key itself: keep that one somewhere safe. A restore here never changes the settings; the restore tool writes them to a file.')
                : t('The hosting settings and keys are not in the copies, because the copies aren’t locked. Set a backup key and new copies will hold them too.')}
            </p>
            <div role="status" className="mt-2 text-xs text-ink-2">
              {running ? t('Making a copy… It takes a few minutes; you can leave this page.') : null}
            </div>
          </Section>

          <Section title={t('Copies')} name="copies">
            {data.copies.length ? (
              <ul aria-label={t('Kept copies')} className="divide-y divide-line overflow-hidden rounded-xl border border-line [container-type:inline-size]">
                {data.copies.map((c) => (
                  <CopyRow
                    key={c.id}
                    copy={c}
                    timeZone={tz}
                    driveConnected={data.drive.connected}
                    downloading={download.isPending && download.variables === c.id}
                    checking={check.isPending && check.variables === c.id}
                    restoreBlocked={restoreBlocked}
                    onDownload={() => download.mutate(c.id)}
                    onCheck={() => check.mutate(c.id)}
                    onRestore={() => setRestoring(c)}
                    deleteBlocked={deleteBlockedFor(c)}
                    onDelete={() => {
                      remove.reset();
                      setDeleting(c);
                    }}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-2">{t('No copies yet. Press Back up now to make one.')}</p>
            )}
            <p className="mt-3 text-xs text-ink-3">
              {t('Kept on the server in a private folder the website never shows.')}{' '}
              {t('Every new copy is checked by itself right after it is made.')}
            </p>
          </Section>

          <Section title={t('Settings')} name="settings">
            <BackupSettingsForm saved={settings} timeZone={tz} lastCopyBytes={data.lastSuccess?.sizeBytes ?? null} freeBytes={data.estimate?.freeBytes ?? null} driveConnected={data.drive.connected} />
          </Section>

          <Section title={t('Google Drive')} name="drive">
            {driveNote ? <p role="status" className={`mb-3 ${noteClass(driveNote.ok)}`}>{driveNote.text}</p> : null}
            {!data.drive.configured ? (
              data.drive.stored ? (
                // A connection kept from before, on a server without the Google settings: it does nothing; let it go.
                <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-6">
                  <div className="min-w-0 max-w-[80ch] text-sm text-ink-2">
                    <p>{t('Google Drive isn’t set up on this server yet.')}</p>
                    <p className="mt-1">{t('A connection to {account} is still kept from before; nothing is sent with it.', { account: data.drive.email ?? t('a Google account') })}</p>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setAskDisconnect(true)} className={COARSE}>
                    {t('Disconnect')}
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-ink-2">{t('Google Drive isn’t set up on this server yet.')}</p>
              )
            ) : !data.drive.connected ? (
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-6">
                <p className="min-w-0 max-w-[80ch] text-sm text-ink-2">
                  {t('Send each new copy to your own Google Drive too, into a folder called {folder}. The app can only see the files it puts there.', { folder: FOLDER })}
                </p>
                <Button size="sm" variant="secondary" loading={connect.isPending} onClick={() => connect.mutate()} className={COARSE}>
                  {t('Connect Google Drive')}
                </Button>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-6">
                <div className="min-w-0 max-w-[80ch]">
                  <p className="text-sm font-medium text-ink">{t('Connected as {account}', { account: data.drive.email ?? t('your Google account') })}</p>
                  <p className="text-xs text-ink-2">
                    {data.drive.connectedAt ? `${t('Since {when}.', { when: copyWhen(data.drive.connectedAt, tz) })} ` : ''}
                    {settings.driveCopy ? t('Copies go into the {folder} folder, and the same numbers of copies are kept there.', { folder: FOLDER }) : t('Sending copies to Google Drive is turned off in the settings above.')}
                  </p>
                  {data.drive.storage ? <DriveSpace storage={data.drive.storage} nextCopyBytes={data.lastSuccess?.sizeBytes ?? 0} /> : null}
                  {data.drive.problem ? <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{data.drive.problem}</p> : null}
                  {!data.drive.problem && data.drive.warning ? <p role="alert" className="mt-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{data.drive.warning}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.drive.problem ? (
                    <Button size="sm" variant="secondary" loading={connect.isPending} onClick={() => connect.mutate()} className={COARSE}>
                      {t('Connect again')}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => setAskDisconnect(true)} className={COARSE}>
                    {t('Disconnect')}
                  </Button>
                </div>
              </div>
            )}
          </Section>

          <Section title={t('Restore history')} name="history">
            {history.length ? (
              <ul aria-label={t('Restores so far')} className="divide-y divide-line rounded-xl border border-line">
                {history.map((r) => (
                  <HistoryRow key={r.id} run={r} timeZone={tz} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-2">{t('No copy has been restored on this site yet.')}</p>
            )}
          </Section>
        </>
      )}
      {restoring ? (
        <RestoreDialog
          copy={restoring}
          timeZone={tz}
          onClose={() => setRestoring(null)}
          pollMs={pollMs}
          onStarted={(run) => {
            setRestoring(null);
            setNote({ ok: true, text: run.scope === 'files' ? t('The chosen files are being put back. The site stays open.') : t('The restore has started. The site will pause in a moment.') });
            void refresh();
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={t('Delete this backup copy?')}
          confirmLabel={t('Delete the copy')}
          keepLabel={t('Keep it')}
          busy={remove.isPending}
          error={remove.isError ? problemText(remove.error, t('Couldn’t delete that copy. Please try again.')) : null}
          onConfirm={() => remove.mutate(deleting)}
          onClose={() => setDeleting(null)}
        >
          <p className="font-medium text-ink">{t('{when}, {size}', { when: copyWhen(deleting.createdAt, tz), size: sizeText(deleting.sizeBytes) })}</p>
          <p className="mt-1">{t('It is removed from the server for good. This can’t be undone.')}</p>
          {deleting.drive === 'UPLOADED' ? <p className="mt-1">{t('Its copy in your Google Drive stays there.')}</p> : null}
        </ConfirmDialog>
      ) : null}
      {askDisconnect ? (
        <ConfirmDialog
          title={t('Disconnect Google Drive?')}
          confirmLabel={t('Disconnect')}
          keepLabel={t('Keep it connected')}
          busy={disconnect.isPending}
          error={disconnect.isError ? t('Couldn’t disconnect Google Drive. Please try again.') : null}
          onConfirm={() => disconnect.mutate()}
          onClose={() => setAskDisconnect(false)}
        >
          {data?.drive.configured === false
            ? t('The connection kept from before is removed. The copies already in Google Drive stay there.')
            : t('New copies stop going to Google Drive. The copies already there stay in your Drive.')}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
