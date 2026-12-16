import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, assetOrigin } from '../../api/client';
import { backupsApi, type BackupCopy, type BackupOverview } from '../../api/backups';
import { ApiError } from '../../lib/api-client';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LoadError } from '../ui/LoadError';
import { copyWhen, driveResultNote, scheduleText, sizeText } from './backup-words';
import { SettingCardTitle, type SettingChip } from '../settings-hub/SettingCardTitle';
import { msg, plural, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/** The section's address on the page: Google sends the administrator back to it. */
export const BACKUPS_ANCHOR = 'backups';
/** While a copy is being made, the section reads itself again this often. */
const POLL_MS = 3000;
const COARSE = 'touch-wide:!min-h-11';
const FOLDER = '“MICO360 Tasks backups”';
const KIND_LABEL: Record<BackupCopy['kind'], string> = { nightly: msg('Nightly'), weekly: msg('Weekly'), manual: msg('Back up now') };

type Note = { ok: boolean; text: string };

function isOverview(v: unknown): v is BackupOverview {
  const o = v as Partial<BackupOverview> | null | undefined;
  return Boolean(o && typeof o === 'object' && !Array.isArray(o) && Array.isArray(o.copies) && o.nightly && o.drive);
}

/** The server's own words for a refusal (one already running, Drive not set up), else `fallback`. */
function problemText(e: unknown, fallback: string): string {
  return e instanceof ApiError && e.status < 500 && e.message ? e.message : fallback;
}

/** `?drive=…` from Google's way back: read once, then taken out of the address (the #backups stays). */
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

/** The title's chip (System Settings redesign): when the last good copy was made, or a warning. */
export function backupChip(data: BackupOverview | null, timeZone: string): SettingChip | null {
  if (!data) return null;
  if (data.warning) return { text: t('Needs a look'), tone: 'warning' };
  if (!data.lastSuccess) return { text: t('No copies yet'), tone: 'neutral' };
  const when = new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(data.lastSuccess.at));
  return { text: t('Last good: {when}', { when }), tone: 'success' };
}

const noteClass = (ok: boolean) => `rounded-lg px-3 py-2 text-sm ${ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`;

/**
 * System Settings → Backups (administrators): when copies are made and the last one, any warning,
 * "Back up now", the kept copies (each with Download), where they are and whether they are
 * encrypted, and the Google Drive connection.
 */
export function BackupSettings({ pollMs = POLL_MS, open = (url: string) => window.location.assign(url) }: { pollMs?: number; open?: (url: string) => void } = {}) {
  const qc = useQueryClient();
  // "Back up now" was pressed: the run's start (server time) and when its answer came (this browser).
  const [waiting, setWaiting] = useState<{ since: string; at: number } | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [driveNote, setDriveNote] = useState<Note | null>(null);
  const [askDisconnect, setAskDisconnect] = useState(false);
  const scrolled = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const q = useQuery({
    queryKey: ['backups'],
    queryFn: () => backupsApi(apiClient).overview(),
    refetchInterval: (query) => (waiting || (isOverview(query.state.data) && query.state.data.running) ? pollMs : false),
  });
  const data = isOverview(q.data) ? q.data : null;

  useEffect(() => {
    const result = takeDriveResult();
    if (result) setDriveNote(result);
  }, []);

  // Coming back from Google (or a #backups link): bring the section into view, the keyboard on its heading.
  useEffect(() => {
    if (!data || scrolled.current || window.location.hash !== `#${BACKUPS_ANCHOR}`) return;
    scrolled.current = true;
    document.getElementById(BACKUPS_ANCHOR)?.scrollIntoView?.({ block: 'start' });
    headingRef.current?.focus({ preventScroll: true });
  }, [data]);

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

  return (
    <section id={BACKUPS_ANCHOR} className="card card-pad h-full scroll-mt-32" aria-labelledby="backups-heading">
      <SettingCardTitle id="backups-heading" icon="backup" headingRef={headingRef} focusable chip={backupChip(data, tz)}>
        {t('Backups')}</SettingCardTitle>
      {q.isLoading ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : !data ? (
        <LoadError what={t('the backups')} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <p className="mb-4 text-sm text-ink-2">{scheduleText(data.nightly)}</p>
          {data.warning ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{data.warning}</p> : null}
          {data.folderWarning ? <p role="alert" className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{data.folderWarning}</p> : null}
          {data.keyWarning ? <p role="alert" className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{data.keyWarning}</p> : null}
          {data.spaceWarning ? <p role="alert" className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{data.spaceWarning}</p> : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink">
                {data.lastSuccess
                  ? t('Last backup: {when} · {size}', { when: copyWhen(data.lastSuccess.at, tz), size: sizeText(data.lastSuccess.sizeBytes) })
                  : data.nightly.enabled
                    ? t('No copies yet. The first one is made tonight, or press Back up now.')
                    : t('No copies yet. Press Back up now to make one.')}
              </div>
              <div role="status" className="text-xs text-ink-2">
                {running ? t('Making a copy… It takes a few minutes; you can leave this page.') : null}
              </div>
            </div>
            <Button size="sm" loading={running} onClick={() => start.mutate()} className={COARSE}>
              {t('Back up now')}</Button>
          </div>
          {note ? <p role="status" className={`mb-3 ${noteClass(note.ok)}`}>{note.text}</p> : null}

          {data.copies.length ? (
            <ul aria-label={t('Kept copies')} className="divide-y divide-line border-t border-line">
              {data.copies.map((c) => (
                <CopyRow key={c.id} copy={c} timeZone={tz} driveConnected={data.drive.connected} busy={download.isPending && download.variables === c.id} onDownload={() => download.mutate(c.id)} />
              ))}
            </ul>
          ) : null}
          {data.copies.length ? (
            <p className="mt-3 text-xs font-medium text-ink-2">
              {plural(data.copies.length, { one: '{count} copy kept on the server · {size} in all', other: '{count} copies kept on the server · {size} in all' }, { size: sizeText(data.keptBytes ?? 0) })}
            </p>
          ) : null}
          <p className="mt-3 text-xs text-ink-3">
            <Placed text={t('Kept on the server in {folder}, a private folder the website never shows.')} slot="{folder}">
              <span dir="ltr" className="break-all font-mono">{data.folder}</span>
            </Placed>{' '}
            {data.encrypted ? t('Copies are encrypted with the backup key: keep that key safe somewhere off the server, because no copy opens without it.') : t('Copies are not encrypted.')}
          </p>

          <div className="mt-4 border-t border-line pt-4">
            <h4 className="mb-1 text-sm font-semibold text-ink">{t('Google Drive')}</h4>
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
                    {t('Disconnect')}</Button>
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
                  {t('Connect Google Drive')}</Button>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">{t('Connected as {account}', { account: data.drive.email ?? t('your Google account') })}</p>
                  <p className="text-xs text-ink-2">
                    {data.drive.connectedAt ? `${t('Since {when}.', { when: copyWhen(data.drive.connectedAt, tz) })} ` : ''}{t('Copies go into the {folder} folder, and the same 7 + 4 are kept there.', { folder: FOLDER })}
                  </p>
                  {data.drive.problem ? <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{data.drive.problem}</p> : null}
                  {!data.drive.problem && data.drive.warning ? <p role="alert" className="mt-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{data.drive.warning}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.drive.problem ? (
                    <Button size="sm" variant="secondary" loading={connect.isPending} onClick={() => connect.mutate()} className={COARSE}>
                      {t('Connect again')}</Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => setAskDisconnect(true)} className={COARSE}>
                    {t('Disconnect')}</Button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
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
    </section>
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

function CopyRow({ copy, timeZone, driveConnected, busy, onDownload }: { copy: BackupCopy; timeZone: string; driveConnected: boolean; busy: boolean; onDownload: () => void }) {
  const when = copyWhen(copy.createdAt, timeZone);
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{when}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2">
          <Badge tone={copy.kind === 'nightly' ? 'info' : copy.kind === 'manual' ? 'brand' : 'neutral'}>{t(KIND_LABEL[copy.kind])}</Badge>
          <span>{sizeText(copy.sizeBytes)}</span>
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
          ) : driveConnected ? (
            <span className="text-ink-3">{t('Not in Google Drive')}</span>
          ) : null}
        </div>
      </div>
      <Button size="sm" variant="secondary" loading={busy} onClick={onDownload} aria-label={t('Download the copy of {when}', { when })} className={`flex-none ${COARSE}`}>
        {t('Download')}</Button>
    </li>
  );
}
