import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, type BigIntStats } from 'node:fs';
import { copyFile, link, lstat, mkdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ConflictError, NotFoundError } from '../../lib/http-errors';
import { fileEntryName, openArchiveEntries, verifyArchive, type FileIndexEntry, type ManifestTable } from './backup-archive';
import { RestoreError } from './backup-errors';
import { checkFailure, formatBytes } from './backup-service';
import { diskFree } from './backup-space';
import type { MovedFolder } from './restore-job';
import { isSafeEntryName } from './tar';

/**
 * Backups, part 2 (25 Dec 2026): put back only chosen files of a copy, while the site stays open.
 *
 *   list    — the files inside a copy: original name, size, and whether each is missing, different or the same now;
 *   prepare — the whole copy is checked, then every chosen file is written under a temporary name OUTSIDE the
 *             served folders and checked against the copy's checksum; nothing live is touched yet;
 *   apply   — one file at a time: a different live file is set aside first (kept 7 days), then the checked file
 *             takes its place in one step, so the live name never holds half a file;
 *   undo    — any failure (or a server that stopped) puts back exactly what `apply` changed.
 *
 * A name comes only from the copy's own list, and only inside the uploads and the private folders of this server.
 */

/** The most files one restore may put back. */
export const MAX_CHOSEN_FILES = 500;
const ASIDE_FOLDER = '.restored-aside';
const STAGING = '.new';
const SPARE = 50 * 1024 * 1024;
/** The list of a copy is kept in memory this long after it was last asked for. */
const LIST_KEEP_MS = 10 * 60 * 1000;
const HASHES_KEPT = 5000;

/** missing / different / same: how the live file compares; blocked: it can't be put back on this server. */
export type FileNow = 'missing' | 'different' | 'same' | 'blocked';

export interface CopyFileView {
  /** The file's name in the copy: what the page sends back to choose it. */
  entry: string;
  /** The name it was uploaded with, where the copy knows it. */
  name: string | null;
  size: number;
  now: FileNow;
}

export type CopyFilesPage =
  | { state: 'reading' }
  | { state: 'ready'; items: CopyFileView[]; total: number; page: number; pages: number; pageSize: number };

export interface CopyFilesQuery {
  q?: string;
  show?: 'all' | 'missing';
  page?: number;
  pageSize?: number;
}

/** One live folder a copy's files go back into, and where its set-aside and new files are kept meanwhile. */
export interface FileRestoreFolder {
  /** The first part of the entry names: 'files' (the uploads) or a private folder's name. */
  root: string;
  dir: string;
  aside: string;
  staging: string;
}

export interface FileRestoreItem {
  entry: string;
  size: number;
  sha256: string;
}

export interface FileRestorePlan {
  folders: FileRestoreFolder[];
  /** What will be put back (in staging order); files that are the same now are left out. */
  items: FileRestoreItem[];
  same: number;
  /** A few of the names, for the history. */
  names: string[];
}

export interface FileRestoreCounts {
  added: number;
  replaced: number;
  same: number;
}

export interface FileRestoreOptions {
  uploadDir: string;
  extraDirs: { dir: string; name: string }[];
  encryptionKey?: string;
  /** Tests: the free space, and file steps that fail. */
  freeSpace?: (dir: string) => Promise<number | null>;
  fs?: Partial<Pick<typeof realFs, 'link' | 'rename' | 'copyFile'>>;
  now?: () => number;
}

const realFs = { link, rename, copyFile };
const codeOf = (err: unknown) => (err as NodeJS.ErrnoException | null)?.code ?? '';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ─────────────────────────────── names and places ───────────────────────────────

const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i;

/** Is this path usable as it is on this kind of server? (Windows: no ':' streams, device names, dots at the end.) */
function usableHere(rel: string, platform: NodeJS.Platform): boolean {
  if (!isSafeEntryName(rel)) return false;
  if (platform !== 'win32') return true;
  // eslint-disable-next-line no-control-regex
  return rel.split('/').every((s) => !/[<>:"|?*\x00-\x1f]/.test(s) && !/[. ]$/.test(s) && !WINDOWS_RESERVED.test(s));
}

/** The live path of a file of the copy, or null when its name could lead outside the folder (or isn't usable here). */
export function liveFilePath(dir: string, rel: string, platform: NodeJS.Platform = process.platform): string | null {
  if (!usableHere(rel, platform)) return null;
  const root = resolve(dir);
  const dest = resolve(root, ...rel.split('/'));
  return dest.startsWith(root.endsWith(sep) ? root : root + sep) ? dest : null;
}

type Live = { kind: 'none' } | { kind: 'file'; info: BigIntStats } | { kind: 'blocked' };

/** What is at a live path now. A link anywhere below the folder (or a folder in the file's place) is never followed. */
async function lookAt(dir: string, rel: string): Promise<Live> {
  let at = resolve(dir);
  const parts = rel.split('/');
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    let info: BigIntStats;
    try {
      info = await lstat(at, { bigint: true });
    } catch (err) {
      if (codeOf(err) === 'ENOENT') return { kind: 'none' };
      if (codeOf(err) === 'ENOTDIR') return { kind: 'blocked' };
      throw err;
    }
    const last = i === parts.length - 1;
    if (info.isSymbolicLink() || (last ? !info.isFile() : !info.isDirectory())) return { kind: 'blocked' };
    if (last) return { kind: 'file', info };
  }
  return { kind: 'none' };
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

const exists = async (path: string) => {
  try {
    return await lstat(path, { bigint: true });
  } catch (err) {
    if (codeOf(err) === 'ENOENT' || codeOf(err) === 'ENOTDIR') return null;
    throw err;
  }
};
const sameFile = (a: BigIntStats, b: BigIntStats) => a.ino !== 0n && a.ino === b.ino && a.dev === b.dev;

const splitEntry = (entry: string): { root: string; rel: string } => {
  const at = entry.indexOf('/');
  return { root: entry.slice(0, at), rel: entry.slice(at + 1) };
};

// ─────────────────────────────── the original names ───────────────────────────────

/** Which tables of a copy know the name a stored file was uploaded with. */
const NAME_TABLES: Record<string, { key: string; name: string; root: string }> = {
  task_attachments: { key: 'storageKey', name: 'filename', root: 'files' },
  chat_attachments: { key: 'storageKey', name: 'fileName', root: 'files' },
  meeting_note_attachments: { key: 'storageKey', name: 'fileName', root: 'files' },
  decision_attachments: { key: 'storageKey', name: 'fileName', root: 'files' },
  training_files: { key: 'storageKey', name: 'name', root: 'training-files' },
  monthly_report_files: { key: 'fileKey', name: 'name', root: 'monthly-report-files' },
};

/** Pictures have no file name of their own: they are listed by whose they are ("Nadia Rahman - photo.webp"). */
const PICTURE_TABLES: Record<string, { url: string; of: string[]; what: string }> = {
  users: { url: 'avatarUrl', of: ['firstName', 'lastName'], what: 'photo' },
  companies: { url: 'logoUrl', of: ['name'], what: 'logo' },
  projects: { url: 'imageUrl', of: ['name'], what: 'project picture' },
  rooms: { url: 'floorPlanUrl', of: ['name'], what: 'floor plan' },
  room_photos: { url: 'url', of: [], what: 'Room photo' },
};
const UPLOADS = '/uploads/';
const ALIASES = 'file_key_aliases';

function nameCollector() {
  const names = new Map<string, string>();
  const aliases: { root: string; oldKey: string; newKey: string }[] = [];
  const cells = (table: ManifestTable, wanted: string[]) => {
    const at = wanted.map((w) => table.columns.findIndex((c) => c.name === w));
    return at.includes(-1) ? null : (line: string) => {
      if (!line) return null;
      const row = JSON.parse(line) as unknown[];
      const got = at.map((i) => row[i]);
      return got.every((v): v is string => typeof v === 'string' && v !== '') ? got : null;
    };
  };
  return {
    peek(table: ManifestTable): ((line: string) => void) | undefined {
      const t = Object.hasOwn(NAME_TABLES, table.name) ? NAME_TABLES[table.name]! : null;
      if (t) {
        const read = cells(table, [t.key, t.name]);
        return read
          ? (line) => {
              const got = read(line);
              if (got && !names.has(`${t.root}/${got[0]}`)) names.set(`${t.root}/${got[0]}`, got[1]!);
            }
          : undefined;
      }
      const p = Object.hasOwn(PICTURE_TABLES, table.name) ? PICTURE_TABLES[table.name]! : null;
      if (p) {
        const read = cells(table, [p.url, ...p.of]);
        return read
          ? (line) => {
              const got = read(line);
              if (!got || !got[0]!.startsWith(UPLOADS)) return;
              const key = got[0]!.slice(UPLOADS.length);
              const who = got.slice(1).join(' ').trim();
              if (!names.has(`files/${key}`)) names.set(`files/${key}`, `${who ? `${who} - ${p.what}` : p.what}${extname(key)}`);
            }
          : undefined;
      }
      if (table.name !== ALIASES) return undefined;
      const read = cells(table, ['area', 'oldKey', 'newKey']);
      return read
        ? (line) => {
            const got = read(line);
            if (got) aliases.push({ root: got[0] === 'training' ? 'training-files' : 'files', oldKey: got[1]!, newKey: got[2]! });
          }
        : undefined;
    },
    /** A file still kept under its old name has the name of the one it became. */
    done(): Map<string, string> {
      for (const a of aliases) {
        const name = names.get(`${a.root}/${a.newKey}`);
        if (name && !names.has(`${a.root}/${a.oldKey}`)) names.set(`${a.root}/${a.oldKey}`, name);
      }
      return names;
    },
  };
}

interface Contents {
  index: FileIndexEntry[];
  names: Map<string, string>;
}

/** Reads a whole copy once, against every checksum: its list of files, and the names the tables know. */
async function readContents(path: string, key: string | undefined): Promise<Contents> {
  const names = nameCollector();
  const { index } = await verifyArchive(path, key, (t) => names.peek(t));
  return { index, names: names.done() };
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const fold = (s: string) => s.normalize('NFC').toLowerCase();

// ─────────────────────────────── the parts ───────────────────────────────

export function createFileRestore(opts: FileRestoreOptions) {
  const key = opts.encryptionKey || undefined;
  const freeSpace = opts.freeSpace ?? diskFree;
  const fs = { ...realFs, ...opts.fs };
  const now = opts.now ?? Date.now;
  const dirOf = new Map<string, string>([['files', resolve(opts.uploadDir)], ...opts.extraDirs.map((x): [string, string] => [x.name, resolve(x.dir)])]);

  /** Checksums of live files already read, by path; good while the size and the time of change stay. */
  const hashes = new Map<string, { stamp: string; sha256: string }>();
  async function liveHash(path: string, info: BigIntStats): Promise<string> {
    const stamp = `${info.size}|${info.mtimeNs}|${info.ino}`;
    const known = hashes.get(path);
    if (known?.stamp === stamp) return known.sha256;
    const sha256 = await hashFile(path);
    if (hashes.size >= HASHES_KEPT) hashes.delete(hashes.keys().next().value!);
    hashes.set(path, { stamp, sha256 });
    return sha256;
  }

  function placeOf(entry: string): { dir: string; rel: string; path: string } | null {
    const { root, rel } = splitEntry(entry);
    const dir = dirOf.get(root);
    const path = dir ? liveFilePath(dir, rel) : null;
    return dir && path ? { dir, rel, path } : null;
  }

  async function compare(f: FileIndexEntry): Promise<FileNow> {
    const place = placeOf(fileEntryName(f));
    if (!place) return 'blocked';
    try {
      const live = await lookAt(place.dir, place.rel);
      if (live.kind !== 'file') return live.kind === 'none' ? 'missing' : 'blocked';
      if (live.info.size !== BigInt(f.size)) return 'different';
      return (await liveHash(place.path, live.info)) === f.sha256 ? 'same' : 'different';
    } catch (err) {
      if (codeOf(err) === 'ENOENT') return 'missing'; // deleted while it was read
      return 'blocked';
    }
  }

  const isMissing = async (f: FileIndexEntry): Promise<boolean> => {
    const place = placeOf(fileEntryName(f));
    return Boolean(place && (await lookAt(place.dir, place.rel).catch(() => null))?.kind === 'none');
  };

  // ── the list (one copy at a time; read once, kept a while) ──
  interface Listed {
    stamp: string;
    usedAt: number;
    ready: { files: (FileIndexEntry & { entry: string; name: string | null; search: string })[] } | null;
    failed: unknown;
  }
  const lists = new Map<string, Listed>();
  let reading: Promise<void> = Promise.resolve();
  let sweep: NodeJS.Timeout | null = null;
  function forgetOld(): void {
    for (const [path, l] of lists) if ((l.ready || l.failed) && now() - l.usedAt > LIST_KEEP_MS) lists.delete(path);
    if (lists.size || !sweep) return;
    clearInterval(sweep);
    sweep = null;
  }

  function startReading(path: string, stamp: string): Listed {
    const listed: Listed = { stamp, usedAt: now(), ready: null, failed: null };
    // Only the copy being looked at is kept: a second one takes the place of a finished first one.
    for (const [p, l] of lists) if (p === path || l.ready || l.failed) lists.delete(p);
    lists.set(path, listed);
    if (!sweep) {
      sweep = setInterval(forgetOld, 60 * 1000);
      sweep.unref?.();
    }
    // One copy is read at a time, however many windows ask.
    reading = reading.then(async () => {
      try {
        const { index, names } = await readContents(path, key);
        const files = index.map((f) => {
          const entry = fileEntryName(f);
          const name = names.get(entry) ?? null;
          return { ...f, entry, name, search: fold(name ? `${name}\n${entry}` : entry) };
        });
        files.sort((a, b) => collator.compare(a.name ?? basename(a.path), b.name ?? basename(b.path)) || (a.entry < b.entry ? -1 : 1));
        listed.ready = { files };
      } catch (err) {
        listed.failed = err;
      }
      listed.usedAt = now();
    });
    return listed;
  }

  // ── a chosen-file restore ──

  function foldersFor(restoreId: string): FileRestoreFolder[] {
    const id = restoreId.replace(/[^A-Za-z0-9-]/g, '');
    if (!id) throw new RestoreError('The restore record has no usable number.');
    // Beside each folder (the same disk, never inside it: the uploads folder is served), as the full restore does.
    return [...dirOf].map(([root, dir]) => {
      const own = join(dirname(dir), ASIDE_FOLDER, id);
      return { root, dir, aside: join(own, basename(dir)), staging: join(own, STAGING, root) };
    });
  }

  const ITEM_LOST = 'The restore record names a file outside this server’s folders.';
  function locate(folders: FileRestoreFolder[], item: FileRestoreItem, i: number) {
    const { root, rel } = splitEntry(item.entry);
    const folder = folders.find((f) => f.root === root);
    const live = folder ? liveFilePath(folder.dir, rel) : null;
    const aside = folder ? liveFilePath(folder.aside, rel) : null;
    if (!folder || !live || !aside) throw new RestoreError(ITEM_LOST);
    return { folder, rel, live, aside, staged: join(folder.staging, String(i)) };
  }

  /** Renames over the live name in one step; on Windows a file being read for a moment makes the first try fail. */
  async function renameOver(from: string, to: string): Promise<void> {
    for (let i = 0; ; i += 1) {
      try {
        await fs.rename(from, to);
        return;
      } catch (err) {
        if (i >= 9 || !['EPERM', 'EBUSY', 'EACCES'].includes(codeOf(err))) throw err;
        await sleep(200);
      }
    }
  }

  /** Keeps the live file under the aside name too, without taking it away (so the live name is never empty). */
  async function setAside(live: string, aside: string): Promise<void> {
    await mkdir(dirname(aside), { recursive: true });
    try {
      await fs.link(live, aside);
      return;
    } catch (err) {
      if (['ENOENT', 'ENOSPC', 'EDQUOT'].includes(codeOf(err))) throw err;
      // A disk without second names (hard links): a copy, proven the same before it counts.
    }
    const part = `${aside}.part`;
    await rm(part, { force: true });
    await fs.copyFile(live, part);
    if ((await hashFile(part)) !== (await hashFile(live))) throw new RestoreError('Today’s file changed while it was being set aside.');
    await rename(part, aside);
  }

  /** Puts a new file at a name nothing has; false when something is there after all. */
  async function placeNew(staged: string, live: string): Promise<boolean> {
    await mkdir(dirname(live), { recursive: true });
    try {
      await fs.link(staged, live); // never replaces anything
    } catch (err) {
      if (codeOf(err) === 'EEXIST') return false;
      if (['ENOENT', 'ENOSPC', 'EDQUOT'].includes(codeOf(err))) throw err;
      if (await exists(live)) return false;
      await renameOver(staged, live);
      return true;
    }
    await rm(staged, { force: true });
    return true;
  }

  return {
    /** A page of the files inside a copy. The first time the copy is read in the background: 'reading' until then. */
    async list(copy: { path: string }, query: CopyFilesQuery = {}): Promise<{ page: CopyFilesPage; started: boolean }> {
      const info = await stat(copy.path).catch(() => null);
      if (!info?.isFile()) throw new NotFoundError('That copy is no longer kept.');
      const stamp = `${info.size}|${info.mtimeMs}`;
      let listed = lists.get(copy.path);
      let started = false;
      if (!listed || listed.stamp !== stamp) {
        listed = startReading(copy.path, stamp);
        started = true;
      }
      listed.usedAt = now();
      if (listed.failed) {
        lists.delete(copy.path); // asked again: read again
        const { status, error } = checkFailure(listed.failed);
        throw new ConflictError(error, status === 'KEY' ? 'BACKUP_KEY' : 'BACKUP_DAMAGED');
      }
      if (!listed.ready) return { page: { state: 'reading' }, started };
      const words = fold(query.q ?? '').split(/\s+/).filter(Boolean);
      let found = words.length ? listed.ready.files.filter((f) => words.every((w) => f.search.includes(w))) : listed.ready.files;
      if (query.show === 'missing') found = await filterAsync(found, isMissing);
      const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 25));
      const pages = Math.max(1, Math.ceil(found.length / pageSize));
      const page = Math.min(pages, Math.max(1, query.page ?? 1));
      const items: CopyFileView[] = [];
      for (const f of found.slice((page - 1) * pageSize, page * pageSize)) items.push({ entry: f.entry, name: f.name, size: f.size, now: await compare(f) });
      return { page: { state: 'ready', items, total: found.length, page, pages, pageSize }, started };
    },

    /** Resolves when no copy is being read for the list (tests). */
    async listIdle(): Promise<void> {
      await reading;
    },

    /**
     * Checks the whole copy, then writes every chosen file that isn't the same now under a temporary name and
     * checks it. Throws in plain words (nothing live was touched); the caller then calls `clear`.
     */
    async prepare(copyPath: string, chosen: string[], restoreId: string): Promise<FileRestorePlan> {
      const { index, names } = await readContents(copyPath, key);
      const byEntry = new Map(index.map((f) => [fileEntryName(f), f] as const));
      const folders = foldersFor(restoreId);
      const items: FileRestoreItem[] = [];
      const taken = new Set<string>();
      let same = 0;
      let need = SPARE;
      for (const entry of new Set(chosen)) {
        const f = byEntry.get(entry);
        if (!f) throw new RestoreError('One of the chosen files is not in this copy. Open the list again and choose the files.');
        const label = names.get(entry) ?? basename(f.path);
        const place = placeOf(entry);
        const live = place ? await lookAt(place.dir, place.rel) : null;
        if (!place || !live || live.kind === 'blocked') throw new RestoreError(`“${label}” can’t be put back: its place is outside this server’s file folders, or something else is there now.`);
        // Two names of a Linux copy may be one file on Windows.
        const id = process.platform === 'win32' ? place.path.toLowerCase() : place.path;
        if (taken.has(id)) throw new RestoreError(`Two of the chosen files have the same name on this server: “${label}”. Restore them one at a time.`);
        taken.add(id);
        if (live.kind === 'file' && live.info.size === BigInt(f.size) && (await hashFile(place.path)) === f.sha256) {
          same += 1;
          continue;
        }
        need += f.size + (live.kind === 'file' ? Number(live.info.size) : 0);
        items.push({ entry, size: f.size, sha256: f.sha256 });
      }
      const kept = [...new Set(chosen)].slice(0, 5).map((e) => names.get(e) ?? basename(e));
      if (!items.length) return { folders, items, same, names: kept };

      const used = folders.filter((x) => items.some((i) => splitEntry(i.entry).root === x.root));
      for (const x of used) {
        const free = await freeSpace(dirname(x.dir)).catch(() => null);
        if (free !== null && free < need) throw new RestoreError(`There isn’t enough free disk space for a restore: it needs about ${formatBytes(need)} and ${formatBytes(free)} are free.`);
        await mkdir(x.staging, { recursive: true });
      }
      const at = new Map(items.map((item, i) => [item.entry, i] as const));
      for await (const e of openArchiveEntries(copyPath, key)) {
        const i = at.get(e.name);
        if (i === undefined) {
          e.body.resume();
          continue;
        }
        const hash = createHash('sha256');
        await pipeline(
          e.body,
          new Transform({
            transform(chunk: Buffer, _enc, done) {
              hash.update(chunk);
              done(null, chunk);
            },
          }),
          createWriteStream(locate(folders, items[i]!, i).staged, { flags: 'wx' }),
        );
        if (hash.digest('hex') !== items[i]!.sha256) throw new RestoreError('A file taken from the copy does not match its checksum.');
        at.delete(e.name);
        if (!at.size) break;
      }
      if (at.size) throw new RestoreError('The copy changed while it was read. Try again.');
      return { folders, items, same, names: kept };
    },

    /** Puts the prepared files in their places, one at a time, and reads each one back. Any failure: call `undo`. */
    async apply(plan: Pick<FileRestorePlan, 'folders' | 'items'>, onVerifying: () => void): Promise<FileRestoreCounts> {
      const counts: FileRestoreCounts = { added: 0, replaced: 0, same: 0 };
      const placed: { live: string; sha256: string }[] = [];
      for (const [i, item] of plan.items.entries()) {
        const p = locate(plan.folders, item, i);
        for (let turn = 0; ; turn += 1) {
          // Looked at again right before: the site is open, so people may add or delete files meanwhile.
          const live = await lookAt(p.folder.dir, p.rel);
          if (live.kind === 'blocked') throw new RestoreError(`“${basename(p.rel)}” can’t be put back: something else took its place.`);
          if (live.kind === 'none') {
            if (await placeNew(p.staged, p.live)) counts.added += 1;
            else if (turn < 5) continue; // something appeared there: look again
            else throw new RestoreError(`“${basename(p.rel)}” kept changing, so it was not put back.`);
          } else if (live.info.size === BigInt(item.size) && (await hashFile(p.live)) === item.sha256) {
            counts.same += 1; // put there by someone meanwhile: left alone (its temporary file stays, so `undo` knows)
            break;
          } else {
            await setAside(p.live, p.aside);
            await renameOver(p.staged, p.live);
            counts.replaced += 1;
          }
          placed.push({ live: p.live, sha256: item.sha256 });
          break;
        }
      }
      onVerifying();
      for (const f of placed) if ((await hashFile(f.live)) !== f.sha256) throw new RestoreError('A restored file does not match the copy.');
      return counts;
    },

    /**
     * Puts back exactly what `apply` changed (safe to call again, also after the server stopped half-way). A file was
     * put in place only when its temporary file is gone — or is still the very same file under both names.
     */
    async undo(plan: Pick<FileRestorePlan, 'folders' | 'items'>): Promise<void> {
      const failed: string[] = [];
      for (const [i, item] of [...plan.items.entries()].reverse()) {
        try {
          const p = locate(plan.folders, item, i);
          if (!(await exists(p.folder.staging))) throw new RestoreError('The temporary files of the restore are missing.');
          const [staged, live, aside] = [await exists(p.staged), await exists(p.live), await exists(p.aside)];
          const placed = !staged || Boolean(live && sameFile(staged, live));
          if (!placed) continue;
          if ((await lookAt(p.folder.dir, p.rel)).kind === 'blocked') throw new RestoreError('Something else took its place.');
          if (aside) await renameOver(p.aside, p.live);
          else if (live && (await hashFile(p.live)) === item.sha256) await rm(p.live, { force: true, maxRetries: 5, retryDelay: 200 });
        } catch {
          failed.push(basename(item.entry));
        }
      }
      if (!failed.length) return;
      const names = `${failed.slice(0, 5).join(', ')}${failed.length > 5 ? ' …' : ''}`;
      throw new RestoreError(`These files could not be put back as they were: ${names}`);
    },

    /** Removes the temporary files (never the files set aside, unless `aside`: after an undo they are back in place). */
    async clear(folders: FileRestoreFolder[] | null, restoreId: string, { aside = false } = {}): Promise<void> {
      for (const x of folders ?? foldersFor(restoreId)) {
        await rm(x.staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        if (aside) await rm(x.aside, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        // The folders they were in, when nothing else is left in them.
        for (const d of [dirname(x.staging), dirname(x.aside), dirname(dirname(x.aside))]) await rmdir(d).catch(() => undefined);
      }
    },

    /** The folders that hold set-aside files, for the 7-day clean-up. */
    async asideOf(folders: FileRestoreFolder[]): Promise<MovedFolder[]> {
      const out: MovedFolder[] = [];
      for (const x of folders) if (await exists(x.aside)) out.push({ dir: x.dir, aside: x.aside });
      return out;
    },
  };
}

async function filterAsync<T>(items: T[], keep: (item: T) => Promise<boolean>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < items.length; i += 64) {
    const part = items.slice(i, i + 64);
    const yes = await Promise.all(part.map(keep));
    out.push(...part.filter((_, j) => yes[j]));
  }
  return out;
}

export type FileRestore = ReturnType<typeof createFileRestore>;
