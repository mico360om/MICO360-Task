import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { meetingsApi, NOTE_TYPE_LABELS, type MeetingFile, type MeetingNote } from '../../api/meetings';
import { apiClient } from '../../api/client';
import { fileKind } from '../../lib/file-kind';
import { downloadNameFor } from '../../lib/download';
import { NEEDS_INTERNET_TO_OPEN, WAITING_TO_UPLOAD, uploadNoteFileOrQueue, useFilesNeedInternet, useLocalFileUrl } from '../../lib/offline/blobs';
import { API_ORIGIN, FilePreview, formatSize, KIND_STYLE, previewMode } from '../task-drawer/attachments';
import { failureMessage } from '../task-drawer/save-state';
import { ConfirmRemoveButton, Section } from './kit';
import { t } from '../../lib/i18n';

/**
 * Files on meetings (owner, 12 Dec 2026): drawings, site photos and documents on a meeting's notes (a decision is a
 * note too). The same limits, picture shrinking, private links and offline outbox as a task's files.
 */

/** The meeting's files (newest first): every note's files and the Files section read this one list. */
export const meetingFilesKey = (meetingId: string) => ['meeting', meetingId, 'files'] as const;

export function useMeetingFiles(meetingId: string, pollMs?: number | false) {
  return useQuery({ queryKey: meetingFilesKey(meetingId), queryFn: () => meetingsApi(apiClient).listFiles(meetingId), enabled: !!meetingId, refetchInterval: pollMs });
}

/**
 * Add and remove files on the meeting's notes. In the installed app without a connection a file is kept on this
 * device and waits to upload (listed at once, "Waiting to upload"); a browser tab uploads as before. A note still
 * waiting to be sent takes its files the same way: they go after it.
 */
export function useNoteFileActions(meetingId: string) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: meetingFilesKey(meetingId) });
  const upload = async (note: Pick<MeetingNote, 'id' | 'offlinePending'>, file: File, onProgress?: (fraction: number) => void) => {
    const result = await uploadNoteFileOrQueue(meetingId, note.id, file, (ids) => {
      if (note.offlinePending) return Promise.reject(new TypeError('Failed to fetch')); // kept: it goes after its note
      return meetingsApi(apiClient).uploadNoteFile(meetingId, note.id, file, onProgress, ids);
    });
    if (result === 'queued') return;
    qc.setQueryData<MeetingFile[]>(meetingFilesKey(meetingId), (list) => (list ? [result, ...list.filter((f) => f.id !== result.id)] : [result]));
    void refresh();
  };
  const remove = async (fileId: string) => {
    await meetingsApi(apiClient).removeFile(meetingId, fileId);
    qc.setQueryData<MeetingFile[]>(meetingFilesKey(meetingId), (list) => list?.filter((f) => f.id !== fileId));
    void refresh();
  };
  return { upload, remove };
}

interface Upload {
  key: string;
  name: string;
  fraction: number;
  error?: string;
}

/** ISO times in order (they sort as text). */
const byTime = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const TAP = 'min-h-9 touch-wide:min-h-11';

/** One file: a picture as a thumbnail, any other file as its type badge; opens in the viewer (or downloads). */
function FileTile({ f, canRemove, onRemove, needsInternet }: { f: MeetingFile; canRemove: boolean; onRemove?: (id: string) => Promise<void> | void; needsInternet: boolean }) {
  const [previewing, setPreviewing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const kind = fileKind(f.mimeType, f.filename);
  const local = Boolean(f.localBlobId);
  const localUrl = useLocalFileUrl(f.localBlobId);
  const unreachable = needsInternet && !local;
  const href = local ? (localUrl ?? '') : f.url ? `${API_ORIGIN}${f.url}` : '';
  const mode = unreachable || !href ? null : previewMode(kind, f.filename, f.mimeType.toLowerCase(), false);
  const thumb = kind === 'image' && href && !unreachable;
  const face = thumb ? (
    <img src={href} alt={f.filename} loading="lazy" className="h-14 w-14 flex-none rounded-md border border-line object-cover" />
  ) : (
    <span aria-hidden="true" className={`grid h-14 w-14 flex-none place-items-center rounded-md text-[11px] font-bold ${KIND_STYLE[kind].className}`}>{KIND_STYLE[kind].label}</span>
  );
  return (
    <div className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-line bg-surface p-1.5 pe-1 sm:max-w-[18rem]">
      {mode ? (
        <button type="button" onClick={() => setPreviewing(true)} aria-label={t('Open {title}', { title: f.filename })} className="flex-none rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
          {face}
        </button>
      ) : (
        face
      )}
      <div className="min-w-0 flex-1">
        {href && !unreachable ? (
          <a href={href} download={downloadNameFor(f.filename)} target="_blank" rel="noreferrer" dir="auto" title={f.filename} className="block truncate text-sm font-medium text-ink hover:text-brand hover:underline">
            {f.filename}
          </a>
        ) : (
          <span dir="auto" title={f.filename} className="block truncate text-sm font-medium text-ink">{f.filename}</span>
        )}
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
          <span>{formatSize(f.sizeBytes)}</span>
          {f.offlinePending ? (
            <span data-offline-waiting className="rounded-md bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning">{t(WAITING_TO_UPLOAD)}</span>
          ) : unreachable ? (
            <span>{t(NEEDS_INTERNET_TO_OPEN)}</span>
          ) : null}
        </span>
        {problem ? <span role="alert" className="block text-xs text-danger">{problem}</span> : null}
      </div>
      {canRemove && onRemove && !f.offlinePending ? (
        <ConfirmRemoveButton
          label={t('Delete file {name}', { name: f.filename })}
          onConfirm={() => {
            setProblem(null);
            void Promise.resolve(onRemove(f.id)).catch((err: unknown) => setProblem(failureMessage(err, t('Couldn’t delete the file.'))));
          }}
        />
      ) : null}
      {previewing && mode ? <FilePreview a={{ id: f.id, filename: f.filename, url: f.url, sizeBytes: f.sizeBytes, mimeType: f.mimeType }} href={href} mode={mode} onClose={() => setPreviewing(false)} /> : null}
    </div>
  );
}

/**
 * The files on one note: pictures as thumbnails (tap to see larger), other files by name. Whoever may edit the
 * note adds files (several at once, or a photo from the phone camera) and removes them.
 */
export function NoteFiles({
  files,
  canEdit,
  onUpload,
  onRemove,
}: {
  files: MeetingFile[];
  canEdit: boolean;
  onUpload?: (file: File, onProgress?: (fraction: number) => void) => Promise<unknown> | void;
  onRemove?: (id: string) => Promise<void> | void;
}) {
  const needsInternet = useFilesNeedInternet();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const seq = useRef(0);
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const ids = useId();
  const mayAdd = canEdit && Boolean(onUpload);
  // Oldest first on a note: the order they were added.
  const shown = [...files].sort((a, b) => byTime(a.createdAt, b.createdAt));

  const uploadAll = (list: File[]) => {
    if (!onUpload) return;
    for (const file of list) {
      const key = `u${++seq.current}`;
      setUploads((u) => [...u, { key, name: file.name, fraction: 0 }]);
      const update = (patch: Partial<Upload>) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...patch } : x)));
      let sending: Promise<unknown>;
      try {
        sending = Promise.resolve(onUpload(file, (fraction) => update({ fraction })));
      } catch (err) {
        sending = Promise.reject(err);
      }
      sending.then(
        () => setUploads((u) => u.filter((x) => x.key !== key)),
        (err: unknown) => update({ error: failureMessage(err, t('Couldn’t upload the file.')) }),
      );
    }
  };
  const picked = (input: HTMLInputElement | null) => {
    const list = Array.from(input?.files ?? []);
    if (input) input.value = '';
    uploadAll(list);
  };

  if (!shown.length && !uploads.length && !mayAdd) return null;
  return (
    <div className="mt-1.5">
      {shown.length ? (
        <ul aria-label={t('Files on this note')} className="flex flex-wrap gap-1.5">
          {shown.map((f) => (
            <li key={f.id} className="min-w-0 max-w-full">
              <FileTile f={f} canRemove={canEdit} onRemove={onRemove} needsInternet={needsInternet} />
            </li>
          ))}
        </ul>
      ) : null}
      {uploads.length ? (
        <ul aria-label={t('Uploading')} className="mt-1.5 flex flex-col gap-1">
          {uploads.map((u) => (
            <li key={u.key} className="flex items-center gap-2 text-xs">
              {u.error ? (
                <>
                  <span role="alert" className="min-w-0 flex-1 text-danger"><bdi>{u.name}</bdi>: {u.error}</span>
                  <button type="button" onClick={() => setUploads((x) => x.filter((y) => y.key !== u.key))} className={`rounded px-2 font-medium text-ink-2 hover:bg-ground ${TAP}`}>{t('Dismiss')}</button>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate text-ink-2">
                    {(() => {
                      const [before, after] = t('Uploading {name}…', { name: '\u0000' }).split('\u0000');
                      return (
                        <>
                          {before}
                          <bdi>{u.name}</bdi>
                          {after}
                        </>
                      );
                    })()}
                  </span>
                  <progress max={1} value={u.fraction} aria-label={t('Uploading {name}', { name: u.name })} className="h-1.5 w-24" />
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {mayAdd ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <input ref={pickRef} id={`${ids}-pick`} type="file" multiple tabIndex={-1} className="sr-only" aria-label={t('Add files to this note')} onChange={(e) => picked(e.currentTarget)} />
          <input ref={cameraRef} id={`${ids}-camera`} type="file" accept="image/*" capture="environment" tabIndex={-1} className="sr-only" aria-label={t('Take a photo for this note')} onChange={(e) => picked(e.currentTarget)} />
          <button type="button" onClick={() => pickRef.current?.click()} className={`inline-flex items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-2 hover:bg-ground hover:text-brand ${TAP}`}>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" /></svg>
            {t('Add files')}
          </button>
          {/* A phone or tablet: straight to the camera (a computer picks a file with Add files). */}
          <button type="button" onClick={() => cameraRef.current?.click()} className={`hidden items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-2 hover:bg-ground hover:text-brand [@media(pointer:coarse)]:inline-flex ${TAP}`}>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" /><circle cx="12" cy="13" r="3" /></svg>
            {t('Take photo')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** "Decision: Use the north gate…" — the note a file is on, in a few words. */
export function noteLabel(note: Pick<MeetingNote, 'type' | 'body'> | undefined): string {
  if (!note) return t('A note');
  const words = note.body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const cut = words.length > 48 ? `${words.slice(0, 47).replace(/\s+\S*$/, '')}…` : words;
  return t('{type}: {text}', { type: NOTE_TYPE_LABELS[note.type] ? t(NOTE_TYPE_LABELS[note.type]) : t('Note'), text: cut });
}

/** Every file of the meeting, newest first, each with the note it is on (a link down to it). */
export function MeetingFilesSection({ meetingId, notes, pollMs }: { meetingId: string; notes: Array<Pick<MeetingNote, 'id' | 'type' | 'body'>>; pollMs?: number | false }) {
  const filesQ = useMeetingFiles(meetingId, pollMs);
  const needsInternet = useFilesNeedInternet();
  const files = [...(Array.isArray(filesQ.data) ? filesQ.data : [])].sort((a, b) => byTime(b.createdAt, a.createdAt));
  const noteOf = new Map(notes.map((n) => [n.id, n]));
  return (
    <Section id="files" title={t('Files')} count={files.length ? files.length : undefined}>
      {filesQ.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('Couldn’t load the files.')}{' '}
          <button type="button" onClick={() => void filesQ.refetch()} className="font-semibold underline">{t('Retry')}</button>
        </p>
      ) : filesQ.isLoading ? (
        <p className="text-sm text-ink-3">{t('Loading…')}</p>
      ) : files.length === 0 ? (
        <p className="text-sm text-ink-3">{t('No files yet. Drawings, site photos and documents added to the notes show here.')}</p>
      ) : (
        <ul aria-label={t('Meeting files')} className="flex flex-col gap-1.5">
          {files.map((f) => (
            <li key={f.id} className="flex min-w-0 flex-col gap-0.5">
              <FileTile f={f} canRemove={false} needsInternet={needsInternet} />
              <a href={`#note-${f.noteId}`} dir="auto" className={`ms-1 inline-flex items-center truncate text-xs text-ink-3 hover:text-brand hover:underline ${TAP}`}>
                {t('On {note}', { note: noteLabel(noteOf.get(f.noteId)) })}
              </a>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
