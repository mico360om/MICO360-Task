import { useEffect, useState } from 'react';
import { ALLOWED_TYPES } from '../chat-model';
import type { OfflineStore } from './db';
import { offlineMode } from './mode';
import { applyChange } from './optimistic';
import { currentOfflineSession } from './sync';
import { newClientId, noConnection } from './task-actions';

/**
 * Offline app (design §2, §5; owner answer Q2): photos and files attached in the installed app without a connection.
 * The file is kept on the device (the person's IndexedDB `blobs` store), shown at once marked "Waiting to upload"
 * with a preview from the device, and uploaded once when the connection returns (outbox `file.upload`, the same
 * Idempotency-Key and X-Client-Id as the page's own try). Its saved copy is deleted when the server has it, or when
 * the change is discarded. A normal browser tab never keeps anything: it uploads exactly as before.
 */

/** The server's upload limit (attachments.tsx MAX_UPLOAD_MB; the server's attachmentMaxSizeBytes). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** The words the task panel shows online for a file over the limit (TaskDrawerContainer failureText, 413). */
export const FILE_TOO_LARGE = 'That file is too large to upload.';
/** The file types the server accepts by default (its UPLOAD_ALLOWED_MIME; a drift test compares them). */
export const ALLOWED_FILE_TYPES: ReadonlySet<string> = ALLOWED_TYPES;
/** The server's words for a type it refuses (backend lib/upload-safety.ts fileTypeNotAllowedMessage). */
export function fileTypeRefused(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot).toLowerCase() : '';
  const what = ext ? `“${ext}” files` : 'This kind of file';
  return `${what} can’t be attached. Try a document, image, PDF or zip instead.`;
}
export const NO_SPACE_FOR_FILE = 'Not enough space on this device to keep this file offline. Free some space or connect to the internet.';
export const WAITING_TO_UPLOAD = 'Waiting to upload';
export const NEEDS_INTERNET_TO_OPEN = 'Needs internet to open';

/** Pictures are kept at most this many pixels on their longer side, at this quality (no online helper exists). */
export const MAX_PICTURE_SIDE = 2560;
export const PICTURE_QUALITY = 0.85;
/** A picture smaller than this is kept as it is, without decoding it (a photo over 2560 px is larger; the server shrinks the rest). */
export const SHRINK_FROM_BYTES = 1.5 * 1024 * 1024;

/** A file the device could not keep (too large, no space): its words are shown as they are. */
export class OfflineFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OfflineFileError';
  }
}

/** One file kept on the device until it is uploaded. */
export interface SavedFile {
  blob: Blob;
  name: string;
  type: string;
  size: number;
  savedAt: string;
}

/** How a picture is read and drawn smaller (the browser's canvas; tests give their own). */
export interface PictureTools {
  decode(blob: Blob): Promise<{ width: number; height: number; source: CanvasImageSource; close?: () => void } | null>;
  encode(source: CanvasImageSource, width: number, height: number, type: string, quality: number): Promise<Blob | null>;
}

const SHRINKABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);

function browserPictureTools(): PictureTools {
  return {
    async decode(blob) {
      if (typeof createImageBitmap !== 'function') return null;
      const bitmap = await createImageBitmap(blob);
      return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
    },
    async encode(source, width, height, type, quality) {
      if (typeof OffscreenCanvas === 'function') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(source, 0, 0, width, height);
        return canvas.convertToBlob({ type, quality });
      }
      if (typeof document === 'undefined') return null;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0, width, height);
      return new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), type, quality));
    },
  };
}

/**
 * A picture (of SHRINK_FROM_BYTES or more) larger than MAX_PICTURE_SIDE drawn smaller in its own type — a JPEG as
 * JPEG 0.85, a PNG or WebP as itself (keeping transparency); kept only when it really is smaller and the browser
 * wrote that type. Anything else — or a picture the browser can't read — as it is.
 */
export async function shrinkPicture(file: File, tools: PictureTools = browserPictureTools()): Promise<{ blob: Blob; name: string }> {
  const asIs = { blob: file as Blob, name: file.name };
  const type = (file.type || '').toLowerCase();
  if (!SHRINKABLE.has(type) || file.size < SHRINK_FROM_BYTES) return asIs;
  let picture: Awaited<ReturnType<PictureTools['decode']>> = null;
  try {
    picture = await tools.decode(file);
    if (!picture || !picture.width || !picture.height) return asIs;
    const side = Math.max(picture.width, picture.height);
    if (side <= MAX_PICTURE_SIDE) return asIs;
    const scale = MAX_PICTURE_SIDE / side;
    const width = Math.max(1, Math.round(picture.width * scale));
    const height = Math.max(1, Math.round(picture.height * scale));
    const out = await tools.encode(picture.source, width, height, type, PICTURE_QUALITY);
    // A browser that can't write this type answers another (PNG): the original is kept.
    if (!out || out.size === 0 || out.size >= file.size || (out.type && out.type !== type)) return asIs;
    return { blob: out, name: file.name };
  } catch {
    return asIs;
  } finally {
    try {
      picture?.close?.();
    } catch {
      /* nothing to free */
    }
  }
}

async function keepFile(store: OfflineStore, file: File, tools?: PictureTools): Promise<{ id: string; saved: SavedFile }> {
  // The same limit as online, said when the file is picked (nothing kept).
  if (file.size > MAX_FILE_BYTES) throw new OfflineFileError(FILE_TOO_LARGE);
  // The types the server takes (it reads the type the browser sends: none is application/octet-stream).
  if (!ALLOWED_FILE_TYPES.has(file.type || 'application/octet-stream')) throw new OfflineFileError(fileTypeRefused(file.name));
  const { blob, name } = await shrinkPicture(file, tools);
  const saved: SavedFile = { blob, name, type: blob.type || file.type || 'application/octet-stream', size: blob.size, savedAt: new Date().toISOString() };
  const id = `blob-${newClientId()}`;
  try {
    await store.put('blobs', id, saved);
  } catch {
    // QuotaExceededError, or the store refused the write: nothing is kept, nothing queued.
    throw new OfflineFileError(NO_SPACE_FOR_FILE);
  }
  return { id, saved };
}

/** Keep a picked file on the device (a picture made smaller first); its id in the `blobs` store. */
export async function saveBlob(store: OfflineStore, file: File, tools?: PictureTools): Promise<string> {
  return (await keepFile(store, file, tools)).id;
}

/** The file kept under `id`, or null (gone, or never kept). */
export async function readBlob(store: OfflineStore, id: string): Promise<SavedFile | null> {
  try {
    const saved = await store.get<SavedFile | Blob>('blobs', id);
    if (!saved) return null;
    if (saved instanceof Blob) return { blob: saved, name: saved instanceof File ? saved.name : 'file', type: saved.type, size: saved.size, savedAt: '' };
    return saved.blob instanceof Blob ? saved : null;
  } catch {
    return null;
  }
}

/** A file kept on this device for the signed-in person (the installed app's offline session), or null. */
export function readLocalFile(id: string): Promise<SavedFile | null> {
  const session = currentOfflineSession();
  return session?.store ? readBlob(session.store, id) : Promise.resolve(null);
}

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function newKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${newClientId()}-k`;
}

/** The ids one upload goes with: its try now and its kept copy later share them (one attachment, whatever happens). */
export interface UploadIds {
  clientId: string;
  idempotencyKey: string;
}

type Session = NonNullable<ReturnType<typeof currentOfflineSession>>;

/**
 * A file attached to a task. A normal tab, or an installed app without an offline session: the upload exactly as
 * today. The installed app online: the upload, with the ids a kept copy would use. Without a connection (or when the
 * upload finds none): the file is kept on the device and waits to upload — shown at once, 'queued'.
 */
export async function uploadOrQueue<T>(taskId: string, file: File, online: (ids?: UploadIds) => Promise<T>): Promise<T | 'queued'> {
  return sendOrKeep(file, online, (session) => {
    const key = session.qc.getQueryData<{ key?: string }>(['task', taskId])?.key ?? 'a task';
    return { kind: 'file.upload', target: { type: 'task', id: taskId }, routing: {}, label: key };
  });
}

/**
 * Files on meetings (12 Dec 2026): a file added to a meeting note — the same as a task's file (uploadOrQueue): a tab
 * uploads as before; the installed app uploads with the ids a kept copy would use, or keeps it and waits to upload.
 */
export async function uploadNoteFileOrQueue<T>(meetingId: string, noteId: string, file: File, online: (ids?: UploadIds) => Promise<T>): Promise<T | 'queued'> {
  return sendOrKeep(file, online, (session) => {
    const title = session.qc.getQueryData<{ title?: string }>(['meeting', meetingId])?.title || 'A meeting';
    return { kind: 'noteFile.upload', target: { type: 'note', id: noteId }, routing: { meetingId }, label: title };
  });
}

/** Where a kept file goes: its outbox kind, its target, routing ids for its payload, and what the Sync panel calls its parent. */
interface FilePlace {
  kind: 'file.upload' | 'noteFile.upload';
  target: { type: 'task' | 'note'; id: string };
  routing: Record<string, string>;
  label: string;
}

async function sendOrKeep<T>(file: File, online: (ids?: UploadIds) => Promise<T>, placeOf: (session: Session) => FilePlace): Promise<T | 'queued'> {
  const session = offlineMode() === 'installed' ? currentOfflineSession() : null;
  if (!session?.store) return online();
  const ids: UploadIds = { clientId: newClientId(), idempotencyKey: newKey() };
  if (!browserOffline()) {
    try {
      return await online(ids);
    } catch (e) {
      if (!noConnection(e)) throw e;
    }
    // The try may have reached the server (its answer lost): the kept copy goes with the same ids.
    return queueFile(session, placeOf(session), file, ids, true);
  }
  return queueFile(session, placeOf(session), file, ids);
}

async function queueFile(session: Session, place: FilePlace, file: File, ids: UploadIds, triedOnline = false): Promise<'queued'> {
  const store = session.store!;
  const { id: blobId, saved } = await keepFile(store, file);
  const payload = { ...place.routing, name: saved.name, mimeType: saved.type, sizeBytes: saved.size };
  const { kind, target } = place;
  try {
    await session.outbox.add({
      kind,
      target,
      payload,
      label: `${place.label}: attached “${saved.name}”`,
      clientId: ids.clientId,
      idempotencyKey: ids.idempotencyKey,
      blobIds: [blobId],
      ...(triedOnline ? { triedOnline: true } : {}),
    });
  } catch {
    // Not kept to send: its saved copy goes too, and nothing shows as waiting.
    await store.del('blobs', blobId).catch(() => {});
    throw new OfflineFileError(NO_SPACE_FOR_FILE);
  }
  applyChange(session.qc, { kind, target, payload, clientId: ids.clientId, blobIds: [blobId], madeAt: saved.savedAt }, { meId: session.userId });
  return 'queued';
}

/** A server file can't be opened now: the installed app with its offline session, and no connection. */
function filesNeedInternet(): boolean {
  return offlineMode() === 'installed' && !!currentOfflineSession() && browserOffline();
}

/** As filesNeedInternet, following the connection (a tab: always false — it behaves as before). */
export function useFilesNeedInternet(): boolean {
  const [need, setNeed] = useState(filesNeedInternet);
  useEffect(() => {
    const update = () => setNeed(filesNeedInternet());
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return need;
}

/** A device copy's address while it is shown (made from the kept file; let go when no longer shown). */
export function useLocalFileUrl(blobId: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blobId) return;
    let live = true;
    let made: string | null = null;
    void readLocalFile(blobId).then((saved) => {
      if (!live || !saved || typeof URL.createObjectURL !== 'function') return;
      made = URL.createObjectURL(saved.blob);
      setUrl(made);
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [blobId]);
  return url;
}
