import { useEffect, useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, assetOrigin } from '../api/client';
import { backupsApi, type BackupCopy, type BackupOverview, type RestoreRun } from '../api/backups';
import { copyWhen, driveResultNote, sizeText } from '../components/admin/backup-words';
import { BackupSettingsForm } from '../components/backups/BackupSettingsForm';
import { RestoreDialog } from '../components/backups/RestoreDialog';
import { KIND_LABEL, RESTORE_STATE_LABEL, restoreTone, scheduleSummary } from '../components/backups/backup-page-words';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiError } from '../lib/api-client';
import { plural, t } from '../lib/i18n';

/** While a copy is made or checked, or a restore runs, the page reads itself again this often. */
const POLL_MS = 3000;
const COARSE = 'touch-wide:!min-h-11';
const FOLDER = '“MICO360 Tasks backups”';
const DEFAULTS = { automatic: true, frequency: 'daily', hour: 2, weekDay: 0, keepDaily: 7, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false } as const;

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
  onDownload: () => void;
  onCheck: () => void;
  onRestore: () => void;
}

function CopyRow({ copy, timeZone, driveConnected, downloading, checking, restoreBlocked, onDownload, onCheck, onRestore }: RowProps) {
  const when = copyWhen(copy.createdAt, timeZone);
  const bad = copy.check && copy.check.status !== 'OK' ? copy.check : null;
  const whyNot = bad ? (bad.status === 'KEY' ? t('This copy is locked with a different backup key, so it can’t be restored here.') : t('This copy is damaged, so it can’t be restored.')) : restoreBlocked;
  const reasonId = useId();
  return (
    <li className="flex flex-col gap-3 py-3 md:flex-row md:items-center" data-copy={copy.id}>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{when}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
          <Badge tone={copy.kind === 'nightly' ? 'info' : copy.kind === 'manual' ? 'brand' : copy.kind === 'safety' ? 'warning' : 'neutral'}>{t(KIND_LABEL[copy.kind])}</Badge>
          <span>{sizeText(copy.sizeBytes)}</span>
          <CheckState copy={copy} timeZone={timeZone} />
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
        </div>
        {bad?.error ? <p className="mt-1 text-xs text-danger">{bad.error}</p> : null}
        {whyNot && bad ? (
          <p id={reasonId} className="mt-1 text-xs text-ink-2">
            {whyNot}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" loading={checking || Boolean(copy.checking)} onClick={onCheck} aria-label={t('Check the copy of {when}', { when })} className={COARSE}>
          {t('Check this copy')}
        </Button>
        <Button size="sm" variant="secondary" loading={downloading} onClick={onDownload} aria-label={t('Download the copy of {when}', { when })} className={COARSE}>
          {t('Download')}
        </Button>
        <Button size="sm" variant="secondary" disabled={Boolean(whyNot)} title={whyNot ?? undefined} onClick={onRestore} aria-label={t('Restore the copy of {when}', { when })} aria-describedby={whyNot && bad ? reasonId : undefined} className={`${COARSE} !border-danger/40 !text-danger hover:!bg-danger/5`}>
          {t('Restore')}
        </Button>
      </div>
    </li>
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
      <p className="font-semibold">{t('Restoring the copy of {when}', { when })}</p>
      <p className="mt-1 text-ink-2">
        {t('Now: {step}.', { step: t(RESTORE_STATE_LABEL[run.state]) })} {t('The site pauses for a few minutes. Everyone signs in again afterwards.')}
      </p>
    </div>
  );
}

function HistoryRow({ run, timeZone }: { run: RestoreRun; timeZone: string }) {
  return (
    <li className="py-3" data-restore={run.id}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm font-medium text-ink">{copyWhen(run.startedAt, timeZone)}</span>
        <Badge tone={restoreTone(run.state)}>{t(RESTORE_STATE_LABEL[run.state])}</Badge>
      </div>
      <p className="mt-1 text-xs text-ink-2">{t('Copy of {when} · started by {name}', { when: copyWhen(run.copyCreatedAt, timeZone), name: run.byName || t('an administrator') })}</p>
      {run.error ? <p className="mt-1 text-xs text-danger">{run.error}</p> : null}
      {run.state === 'done' && run.filesKeptAside ? <p className="mt-1 text-xs text-ink-2">{t('The files from before this restore are kept on the server for 7 days.')}</p> : null}
    </li>
  );
}

/**
 * Admin → Backups (administrators): the status, the kept copies (Check this copy, Download, Restore), the settings
 * (how often, when, how many copies), Google Drive, and the history of restores.
 */
export function BackupsPage({ pollMs = POLL_MS, open = (url: string) => window.location.assign(url) }: { pollMs?: number; open?: (url: string) => void } = {}) {
  const qc = useQueryClient();
  // "Back up now" was pressed: the run's start (server time) and when its answer came (this browser).
  const [waiting, setWaiting] = useState<{ since: string; at: number } | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [driveNote, setDriveNote] = useState<Note | null>(null);
  const [askDisconnect, setAskDisconnect] = useState(false);
  const [restoring, setRestoring] = useState<BackupCopy | null>(null);

  const q = useQuery({
    queryKey: ['backups'],
    queryFn: () => backupsApi(apiClient).overview(),
    refetchInterval: (query) => {
      const d = isOverview(query.state.data) ? query.state.data : null;
      return waiting || d?.running || d?.restore?.current || d?.copies.some((c) => c.checking) ? pollMs : false;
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
  const settings = data?.settings ?? { ...DEFAULTS, automatic: data?.nightly.enabled ?? true, hour: data?.nightly.hour ?? 2 };
  const restoreNow = data?.restore?.current ?? null;
  const history = data?.restore?.history ?? [];
  const restoreBlocked = restoreNow ? t('A restore is running. Wait for it to finish.') : running ? t('A backup is being made. Wait for it to finish, then restore.') : null;
  const newest = data?.copies[0] ?? null;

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
          {data.warning ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{data.warning}</p> : null}
          {data.folderWarning ? <p role="alert" className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{data.folderWarning}</p> : null}
          {data.keyWarning ? <p role="alert" className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{data.keyWarning}</p> : null}
          {data.spaceWarning ? <p role="alert" className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{data.spaceWarning}</p> : null}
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
            <div role="status" className="mt-2 text-xs text-ink-2">
              {running ? t('Making a copy… It takes a few minutes; you can leave this page.') : null}
            </div>
          </Section>

          <Section title={t('Copies')} name="copies">
            {data.copies.length ? (
              <ul aria-label={t('Kept copies')} className="divide-y divide-line border-t border-line">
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
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-2">{t('No copies yet. Press Back up now to make one.')}</p>
            )}
            <p className="mt-3 text-xs text-ink-3">
              <Placed text={t('Kept on the server in {folder}, a private folder the website never shows.')} slot="{folder}">
                <span dir="ltr" className="break-all font-mono">{data.folder}</span>
              </Placed>{' '}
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
                <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 text-sm text-ink-2 sm:flex-1">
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
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="min-w-0 text-sm text-ink-2 sm:flex-1">
                  {t('Send each new copy to your own Google Drive too, into a folder called {folder}. The app can only see the files it puts there.', { folder: FOLDER })}
                </p>
                <Button size="sm" variant="secondary" loading={connect.isPending} onClick={() => connect.mutate()} className={COARSE}>
                  {t('Connect Google Drive')}
                </Button>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">{t('Connected as {account}', { account: data.drive.email ?? t('your Google account') })}</p>
                  <p className="text-xs text-ink-2">
                    {data.drive.connectedAt ? `${t('Since {when}.', { when: copyWhen(data.drive.connectedAt, tz) })} ` : ''}
                    {settings.driveCopy ? t('Copies go into the {folder} folder, and the same numbers of copies are kept there.', { folder: FOLDER }) : t('Sending copies to Google Drive is turned off in the settings above.')}
                  </p>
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
              <ul aria-label={t('Restores so far')} className="divide-y divide-line border-t border-line">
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
          onStarted={() => {
            setRestoring(null);
            setNote({ ok: true, text: t('The restore has started. The site will pause in a moment.') });
            void refresh();
          }}
        />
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
