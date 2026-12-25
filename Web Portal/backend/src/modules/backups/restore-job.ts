import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import type { PublicRestoreStatus } from '../../lib/maintenance';
import { plainReason } from './backup-config';
import { BackupDamagedError, BackupKeyError } from './backup-crypto';
import { BackupFailedError, RestoreError } from './backup-errors';
import type { BackupRunLock } from './backup-repository';
import { formatBytes } from './backup-service';
import { MAX_CHOSEN_FILES, type FileRestore, type FileRestoreCounts, type FileRestoreFolder, type FileRestoreItem } from './restore-files';

/**
 * Backup and recovery (23 Dec 2026): one-click Restore, with a safety net. One restore at a time, as one background
 * job that moves through these steps and writes each one down in a file in the backup folder — outside the database,
 * because the database is what gets replaced:
 *
 *   checking → safety-backup → paused → restoring → verifying → done
 *                  │                └──────── any failure ───────→ rolling-back → rolled-back
 *                  └ a failure before the pause: refused (nothing was changed)      └ that fails too: stuck
 *
 * Nothing live is touched before `paused`. From `restoring` on the database is being replaced; a failure there, or
 * a server that stops, is undone by loading the safety backup made in `safety-backup` and putting the moved file
 * folders back. `stuck` keeps the site paused: the administrator follows docs/BACKUPS.md.
 *
 * Part 2 (25 Dec 2026), only part of a copy:
 *  - 'database': the same steps, but no file folder is moved, written or put back;
 *  - 'files' (restore-files.ts): checking → restoring → verifying → done, with the site open and the database never
 *    touched. A failure puts back what was changed (rolled-back); when a file can't be put back: `failed` — never
 *    `stuck`, the site is not paused for it.
 */
export type RestoreState = 'checking' | 'safety-backup' | 'paused' | 'restoring' | 'verifying' | 'done' | 'refused' | 'rolling-back' | 'rolled-back' | 'stuck' | 'failed';

export type RestoreScope = 'everything' | 'database' | 'files';

/** The word the administrator types to confirm, exactly. */
export const RESTORE_WORD = 'RESTORE';
/** The file in the backup folder that holds the restore under way and the restore history. */
export const RESTORE_STATE_FILE = 'restore-state.json';
/** Put this (empty) file in the backup folder after fixing a stuck restore by hand: the next start opens the site. */
export const RESTORE_RESOLVED_FILE = 'restore-resolved';
const HISTORY_KEPT = 50;
const HEARTBEAT_MS = 60 * 1000;
/** The files a restore moved aside are removed this long after it finished. */
export const ASIDE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

const IN_FLIGHT: RestoreState[] = ['checking', 'safety-backup', 'paused', 'restoring', 'verifying', 'rolling-back'];
/** From these states the live data may have been changed: a stop here is rolled back. */
const CHANGED: RestoreState[] = ['paused', 'restoring', 'verifying', 'rolling-back', 'stuck'];

/** Finished restores whose set-aside files wait for the 7-day clean-up. */
const KEEPS_ASIDE: RestoreState[] = ['done', 'failed'];

export interface MovedFolder {
  /** Where the folder lives (the uploads folder, the Training Center's files…). */
  dir: string;
  /** Where today's folder is kept while (and for 7 days after) the restore. */
  aside: string;
}

/** What a chosen-file restore is doing or did. */
export interface RestoredFiles extends FileRestoreCounts {
  chosen: number;
  /** A few of the names, for the history. */
  names: string[];
  /** While it runs: where the files go and which ones, so a server that stopped can undo it. */
  plan: { folders: FileRestoreFolder[]; items: FileRestoreItem[] } | null;
}

export interface RestoreEntry {
  id: string;
  /** Absent in records from before part 2: everything. */
  scope?: RestoreScope;
  files?: RestoredFiles | null;
  copyId: string;
  copyFileName: string;
  /** When the copy was made. */
  copyCreatedAt: string;
  byId: string;
  byName: string;
  startedAt: string;
  finishedAt: string | null;
  state: RestoreState;
  /** Why it was refused, rolled back or got stuck, in plain words. */
  error: string | null;
  safety: { id: string; fileName: string } | null;
  aside: MovedFolder[];
  asideRemovedAt: string | null;
  /** The database was (or may have been) changed: a rollback loads the safety backup. */
  dbTouched: boolean;
  /** What must outlive the replaced database (the list of copies, the highest session version): the real parts' own. */
  carry: unknown;
  /** A result the administrators have not been told yet (told at the next chance — after a restart too). */
  pendingNotice: RestoreNotice | null;
}

export type RestoreNotice = 'started' | 'done' | 'refused' | 'rolled-back' | 'stuck' | 'failed';

/** What a restore puts back; a record without it (or with one this version doesn't know) is a whole restore. */
export const scopeOf = (e: Pick<RestoreEntry, 'scope'>): RestoreScope => (e.scope === 'database' || e.scope === 'files' ? e.scope : 'everything');
/** The site is (or stays) paused for this restore: its data may be half changed. */
const pausesSite = (e: RestoreEntry) => scopeOf(e) !== 'files' && CHANGED.includes(e.state);

export interface RestoreFile {
  version: 1;
  current: RestoreEntry | null;
  history: RestoreEntry[];
}

export interface RestoreStateStore {
  read(): RestoreFile;
  write(state: RestoreFile): void;
  /** The "fixed by hand" marker is there (and is taken away when `take`). */
  resolvedByHand(take?: boolean): boolean;
}

/** The record on disk: written whole to a new file and renamed into place, so a stop never leaves half a file. */
export function createRestoreStateStore(backupDir: string): RestoreStateStore {
  const file = join(backupDir, RESTORE_STATE_FILE);
  const marker = join(backupDir, RESTORE_RESOLVED_FILE);
  const empty = (): RestoreFile => ({ version: 1, current: null, history: [] });
  return {
    read() {
      for (const path of [file, `${file}.new`]) {
        try {
          const v = JSON.parse(readFileSync(path, 'utf8')) as RestoreFile;
          if (v && typeof v === 'object' && Array.isArray(v.history)) return { version: 1, current: v.current ?? null, history: v.history };
        } catch {
          // Missing, or cut short by a stop while it was written: the other file, then "nothing yet".
        }
      }
      return empty();
    },
    write(state) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.new`, JSON.stringify(state, null, 1));
      renameSync(`${file}.new`, file);
    },
    resolvedByHand(take = false) {
      if (!existsSync(marker)) return false;
      if (take) rmSync(marker, { force: true });
      return true;
    },
  };
}

export interface RestoreCopy {
  id: string;
  fileName: string;
  path: string;
  createdAt: Date;
  /** How its last check went (null: never checked). */
  checkStatus: 'OK' | 'DAMAGED' | 'KEY' | null;
}

export interface RestoreJobDeps {
  store: RestoreStateStore;
  /** The one-backup-or-restore-at-a-time lock (the backups' own). */
  lock: BackupRunLock;
  /** Is this the person's own password? */
  verifyPassword(userId: string, password: string): Promise<boolean>;
  /** A good copy still in the backup folder, or null. */
  findCopy(id: string): Promise<RestoreCopy | null>;
  /**
   * Reads the whole copy against its checksums and checks this version can restore it. Throws (in plain words) for a
   * damaged copy, a copy locked with a different key, or one made by a newer version. Returns the room it needs
   * (`databaseBytes`: without its files).
   */
  checkCopy(path: string): Promise<{ neededBytes: number; databaseBytes?: number }>;
  /** Free disk space where the data goes (null: unknown, not checked). */
  freeSpace(): Promise<number | null>;
  /** About how much room the safety backup needs. */
  safetyNeededBytes(): Promise<number>;
  /** Makes the safety backup of today's data and checks it; throws when it can't be made or doesn't pass. */
  makeSafetyCopy(byId: string): Promise<{ id: string; fileName: string; path: string }>;
  /** What must outlive the replaced database (kept in the record on disk until the restore is over). */
  snapshot(): Promise<unknown>;
  /** The site stops answering and background jobs stop starting; resolves when the work under way has ended. */
  pause(): Promise<void>;
  resume(): Promise<void>;
  /** Where each file folder goes while the copy's files take its place. */
  planAside(restoreId: string): MovedFolder[];
  /** Moves today's folders aside (never deletes). Safe to call again. */
  moveAside(moved: MovedFolder[]): Promise<void>;
  /** Removes what the restore wrote and puts the moved folders back. Safe to call again. */
  putBack(moved: MovedFolder[]): Promise<void>;
  /** Removes moved-aside folders for good (7 days after a restore that worked). */
  removeAside(moved: MovedFolder[]): Promise<void>;
  /** Replaces the database and the files (`databaseOnly`: no file or folder) with the copy, then reads everything back (`verifying`) against it. */
  load(path: string, onVerifying: () => void, opts?: { databaseOnly?: boolean }): Promise<void>;
  /** Loads the safety backup's database back (the rollback). */
  loadSafety(path: string): Promise<void>;
  /** The path of a safety backup by its file name (after a restart the record only has the name). */
  safetyPath(fileName: string): string;
  /**
   * After the data is in place: list the copies the loaded database doesn't know, free stale job locks and — after
   * a restore that worked — sign everyone out.
   */
  afterLoad(kind: 'restored' | 'rolled-back', carry: unknown): Promise<void>;
  /** Putting back chosen files (restore-files.ts). Absent: not offered here. */
  files?: Pick<FileRestore, 'prepare' | 'apply' | 'undo' | 'clear' | 'asideOf'>;
  /** Tells the administrators (bell + email) and writes the audit entry. Absent before the server is up. */
  announce?: (notice: RestoreNotice, entry: RestoreEntry) => Promise<void>;
  now?: () => Date;
  newId?: () => string;
  heartbeatMs?: number;
  logger?: { info(msg: string, ctx?: Record<string, unknown>): void; warn(msg: string, ctx?: Record<string, unknown>): void; error(msg: string, ctx?: Record<string, unknown>): void };
}

/** What Admin → Backups shows of a restore (never the carried data). */
export interface RestoreView {
  id: string;
  scope: RestoreScope;
  /** A chosen-file restore: how many, and a few of their names. */
  files: { chosen: number; added: number; replaced: number; same: number; names: string[] } | null;
  copyId: string;
  copyFileName: string;
  copyCreatedAt: string;
  byName: string;
  startedAt: string;
  finishedAt: string | null;
  state: RestoreState;
  error: string | null;
  safetyFileName: string | null;
  /** Today's files are still kept aside (until 7 days after the restore). */
  filesKeptAside: boolean;
}

const view = (e: RestoreEntry): RestoreView => ({
  id: e.id,
  scope: scopeOf(e),
  files: e.files ? { chosen: e.files.chosen, added: e.files.added, replaced: e.files.replaced, same: e.files.same, names: e.files.names } : null,
  copyId: e.copyId,
  copyFileName: e.copyFileName,
  copyCreatedAt: e.copyCreatedAt,
  byName: e.byName,
  startedAt: e.startedAt,
  finishedAt: e.finishedAt,
  state: e.state,
  error: e.error,
  safetyFileName: e.safety?.fileName ?? null,
  filesKeptAside: KEEPS_ASIDE.includes(e.state) && e.aside.length > 0 && !e.asideRemovedAt,
});

/** A failure in words an administrator can act on (the first line; never a stack). */
function reasonOf(err: unknown): string {
  if (err instanceof RestoreError || err instanceof BackupFailedError || err instanceof BackupDamagedError || err instanceof BackupKeyError) return err.message.split('\n\n')[0]!.trim().slice(0, 600);
  const plain = plainReason(err);
  return plain.startsWith('Something went wrong while making the copy') ? 'Something went wrong during the restore (the server log has the details).' : plain;
}

export const STOPPED_BEFORE = 'The server stopped before the restore changed anything. Nothing was changed.';
export const STOPPED_DURING = 'The server stopped during the restore.';

export function createRestoreJob(deps: RestoreJobDeps) {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;
  let running: Promise<void> | null = null;
  /** Checked and set in one step, so two presses at the same moment can't both start. */
  let busy = false;

  /** The newest 50, and any older one whose set-aside files still wait for the clean-up (dropped, they would stay for good). */
  const capped = (history: RestoreEntry[]): RestoreEntry[] => history.filter((h, i) => i < HISTORY_KEPT || (KEEPS_ASIDE.includes(h.state) && h.aside.length > 0 && !h.asideRemovedAt));

  function save(entry: RestoreEntry): void {
    const state = deps.store.read();
    const final = !IN_FLIGHT.includes(entry.state) && entry.state !== 'stuck';
    const history = state.history.filter((h) => h.id !== entry.id);
    if (final) deps.store.write({ version: 1, current: null, history: capped([finished(entry), ...history]) });
    else deps.store.write({ version: 1, current: entry, history });
  }

  /** As the history keeps it: without the carried data and the list of files. */
  const finished = (entry: RestoreEntry): RestoreEntry => ({ ...entry, carry: null, ...(entry.files ? { files: { ...entry.files, plan: null } } : {}) });

  function step(entry: RestoreEntry, state: RestoreState, change: Partial<RestoreEntry> = {}): void {
    Object.assign(entry, change, { state });
    save(entry);
    deps.logger?.info('restore', { id: entry.id, state, copy: entry.copyFileName, ...(entry.error ? { reason: entry.error } : {}) });
  }

  function finish(entry: RestoreEntry, state: RestoreState, change: Partial<RestoreEntry> = {}): void {
    const notice: RestoreNotice = state === 'done' ? 'done' : state === 'refused' ? 'refused' : state === 'rolled-back' ? 'rolled-back' : state === 'failed' ? 'failed' : 'stuck';
    step(entry, state, { finishedAt: now().toISOString(), pendingNotice: notice, ...change });
  }

  /** Tells the administrators what is still untold (also what an earlier run of the server left untold). */
  async function flushNotices(): Promise<void> {
    if (!deps.announce) return;
    const state = deps.store.read();
    for (const entry of [...(state.current ? [state.current] : []), ...state.history].reverse()) {
      if (!entry.pendingNotice) continue;
      try {
        await deps.announce(entry.pendingNotice, entry);
      } catch (err) {
        deps.logger?.warn('the administrators could not be told about a restore', { err, id: entry.id });
        continue; // tried again at the next chance
      }
      const fresh = deps.store.read();
      const clear = (e: RestoreEntry) => (e.id === entry.id && e.pendingNotice === entry.pendingNotice ? { ...e, pendingNotice: null } : e);
      deps.store.write({ version: 1, current: fresh.current ? clear(fresh.current) : null, history: fresh.history.map(clear) });
    }
  }

  async function rollback(entry: RestoreEntry, reason: string): Promise<void> {
    step(entry, 'rolling-back', { error: reason });
    try {
      if (entry.aside.length) await deps.putBack(entry.aside);
      if (entry.dbTouched) {
        if (!entry.safety) throw new RestoreError('There is no safety backup to load.');
        await deps.loadSafety(deps.safetyPath(entry.safety.fileName));
        await deps.afterLoad('rolled-back', entry.carry);
      }
    } catch (err) {
      deps.logger?.error('the restore could not be rolled back: the site stays paused', { err, id: entry.id });
      // The site stays paused (never resumed here): half-loaded data must not be served.
      finish(entry, 'stuck', { error: `${reason} Putting the safety backup back failed as well: ${reasonOf(err)}` });
      return;
    }
    finish(entry, 'rolled-back');
    await deps.resume();
  }

  /**
   * At start, the end of a restore that leaves whole data (nothing changed, or files put back) could not be written
   * down — a full disk. The site opens all the same; the record is closed at the next start that can write it.
   */
  function notWritten(entry: RestoreEntry, err: unknown): void {
    deps.logger?.error('the end of an unfinished restore could not be written down (is the disk full?): the site starts, and it is tried again at the next start', { err, id: entry.id });
  }

  /** Undoes a chosen-file restore (nothing else is changed, the site stays open); never throws, never stuck. */
  async function undoFiles(entry: RestoreEntry, reason: string): Promise<void> {
    const plan = entry.files?.plan;
    try {
      step(entry, 'rolling-back', { error: reason });
    } catch (err) {
      deps.logger?.warn('the undoing of a restore could not be written down', { err, id: entry.id }); // undone all the same
    }
    try {
      if (plan && deps.files) await deps.files.undo(plan);
    } catch (err) {
      deps.logger?.error('a restore of chosen files could not be undone completely', { err, id: entry.id });
      // The earlier versions stay in the set-aside folder for 7 days.
      const aside = plan && deps.files ? await deps.files.asideOf(plan.folders).catch(() => []) : [];
      finish(entry, 'failed', { error: `${reason} ${reasonOf(err)}`, aside });
      if (plan) await deps.files?.clear(plan.folders, entry.id).catch(() => undefined);
      return;
    }
    finish(entry, 'rolled-back');
    if (plan) await deps.files?.clear(plan.folders, entry.id, { aside: true }).catch(() => undefined);
  }

  /** Only chosen files: the site stays open and the database is not touched. */
  async function runFiles(entry: RestoreEntry, copy: RestoreCopy, chosen: string[]): Promise<void> {
    const files = deps.files!;
    let plan: Awaited<ReturnType<typeof files.prepare>>;
    try {
      plan = await files.prepare(copy.path, chosen, entry.id);
    } catch (err) {
      deps.logger?.warn('a restore of chosen files was refused before anything changed', { err, id: entry.id });
      finish(entry, 'refused', { error: reasonOf(err) });
      await files.clear(null, entry.id).catch(() => undefined);
      return;
    }
    const about = { chosen: chosen.length, names: plan.names };
    try {
      // Written down BEFORE the first file is touched: which files, and where they go.
      step(entry, 'restoring', { files: { ...about, added: 0, replaced: 0, same: plan.same, plan: { folders: plan.folders, items: plan.items } } });
      const counts = await files.apply(plan, () => step(entry, 'verifying'));
      const aside = await files.asideOf(plan.folders);
      finish(entry, 'done', { aside, files: { ...about, added: counts.added, replaced: counts.replaced, same: plan.same + counts.same, plan: entry.files!.plan } });
    } catch (err) {
      deps.logger?.error('a restore of chosen files failed: putting back what it changed', { err, id: entry.id });
      await undoFiles(entry, reasonOf(err));
      return;
    }
    // Only after "done" is written down: `undo` reads the temporary files to know what was changed.
    await files.clear(plan.folders, entry.id).catch((err: unknown) => deps.logger?.warn('temporary files of a restore could not be removed', { err, id: entry.id }));
  }

  async function run(entry: RestoreEntry, copy: RestoreCopy, chosen: string[]): Promise<void> {
    const databaseOnly = scopeOf(entry) === 'database';
    const beat = setInterval(() => void deps.lock.renew(now()).catch(() => undefined), deps.heartbeatMs ?? HEARTBEAT_MS);
    beat.unref?.();
    try {
      if (scopeOf(entry) === 'files') return await runFiles(entry, copy, chosen);
      // ── Before anything changes ──
      try {
        const checked = await deps.checkCopy(copy.path);
        const neededBytes = databaseOnly ? (checked.databaseBytes ?? checked.neededBytes) : checked.neededBytes;
        const free = await deps.freeSpace().catch(() => null);
        if (free !== null) {
          const need = neededBytes + (await deps.safetyNeededBytes());
          if (free < need) throw new RestoreError(`There isn’t enough free disk space for a restore: it needs about ${formatBytes(need)} and ${formatBytes(free)} are free.`);
        }
        step(entry, 'safety-backup');
        const safety = await deps.makeSafetyCopy(entry.byId);
        entry.safety = { id: safety.id, fileName: safety.fileName };
        entry.carry = await deps.snapshot();
        entry.aside = databaseOnly ? [] : deps.planAside(entry.id); // only the database: no folder is moved, or put back
      } catch (err) {
        deps.logger?.warn('restore refused before anything changed', { err, id: entry.id });
        finish(entry, 'refused', { error: reasonOf(err) });
        return;
      }
      // ── From here the live data changes; every failure is rolled back ──
      try {
        step(entry, 'paused');
        await deps.pause();
        if (!databaseOnly) await deps.moveAside(entry.aside);
        step(entry, 'restoring', { dbTouched: true }); // written down BEFORE the database is touched
        await (databaseOnly ? deps.load(copy.path, () => step(entry, 'verifying'), { databaseOnly: true }) : deps.load(copy.path, () => step(entry, 'verifying')));
        await deps.afterLoad('restored', entry.carry);
      } catch (err) {
        deps.logger?.error('restore failed: rolling back to the safety backup', { err, id: entry.id });
        await rollback(entry, reasonOf(err));
        return;
      }
      finish(entry, 'done');
      await deps.resume();
    } finally {
      clearInterval(beat);
      await deps.lock.release().catch(() => undefined);
      busy = false;
      await flushNotices().catch(() => undefined);
    }
  }

  return {
    /**
     * The Restore button, confirmed. Refuses (nothing started) a wrong word, a wrong password, a copy that is gone
     * or known to be damaged, and another backup or restore under way; else starts the job and returns at once.
     */
    async start(input: { copyId: string; word: string; password: string; by: { id: string; name: string }; scope?: RestoreScope; files?: string[] }): Promise<RestoreView> {
      const scope = input.scope ?? 'everything';
      const chosen = [...new Set(input.files ?? [])];
      if (input.word !== RESTORE_WORD) throw new ValidationError(`Type ${RESTORE_WORD} in capital letters to confirm.`);
      if (!input.password || !(await deps.verifyPassword(input.by.id, input.password))) throw new ForbiddenError('That is not your password. Nothing was changed.');
      // A list of files with anything but "only chosen files" is never taken for a whole restore.
      if (scope !== 'files' && input.files) throw new ValidationError('Files were chosen, but not “Only chosen files”. Nothing was changed.');
      if (scope === 'files' && !chosen.length) throw new ValidationError('Choose at least one file.');
      if (chosen.length > MAX_CHOSEN_FILES) throw new ValidationError(`Choose at most ${MAX_CHOSEN_FILES} files at a time.`);
      if (scope === 'files' && !deps.files) throw new ConflictError('Chosen files can’t be restored on this server.', 'RESTORE_FILES_UNAVAILABLE');
      // First: while a restore runs or is stuck the database may hold half a copy, so the copy isn't looked up in it.
      const there = deps.store.read().current;
      if (busy || there) throw new ConflictError(there?.state === 'stuck' ? 'The last restore did not finish and the site is paused. Follow the restore guide first.' : 'A restore is running right now. Wait for it to finish.', 'RESTORE_RUNNING');
      const copy = await deps.findCopy(input.copyId);
      if (!copy) throw new NotFoundError('That copy is no longer kept.');
      if (copy.checkStatus === 'DAMAGED') throw new ConflictError('This copy is damaged, so it can’t be restored. Choose another copy.', 'BACKUP_DAMAGED');
      if (copy.checkStatus === 'KEY') throw new ConflictError('This copy is locked with a different backup key, so it can’t be restored on this server.', 'BACKUP_KEY');
      if (busy) throw new ConflictError('A restore is running right now. Wait for it to finish.', 'RESTORE_RUNNING'); // one started while the copy was looked up
      busy = true;
      let entry: RestoreEntry;
      try {
        if (!(await deps.lock.acquire(now()))) throw new ConflictError('A backup is being made right now. Wait for it to finish, then restore.', 'BACKUP_RUNNING');
        entry = {
          id: newId(),
          scope,
          files: scope === 'files' ? { chosen: chosen.length, added: 0, replaced: 0, same: 0, names: [], plan: null } : null,
          copyId: copy.id,
          copyFileName: copy.fileName,
          copyCreatedAt: copy.createdAt.toISOString(),
          byId: input.by.id,
          byName: input.by.name,
          startedAt: now().toISOString(),
          finishedAt: null,
          state: 'checking',
          error: null,
          safety: null,
          aside: [],
          asideRemovedAt: null,
          dbTouched: false,
          carry: null,
          pendingNotice: null,
        };
        try {
          step(entry, 'checking');
        } catch (err) {
          await deps.lock.release().catch(() => undefined);
          throw err;
        }
      } catch (err) {
        busy = false;
        throw err;
      }
      const shown = view(entry);
      running = (async () => {
        // "A restore started": told at once, into today's data (best effort — it never holds the restore up).
        // (Not for chosen files: nothing pauses, and the result is told.)
        if (scope !== 'files') await deps.announce?.('started', entry).catch((err: unknown) => deps.logger?.warn('the administrators could not be told a restore started', { err }));
        await run(entry, copy, chosen);
      })().catch((err: unknown) => deps.logger?.error('the restore job ended unexpectedly', { err }));
      return shown;
    },

    /** Resolves when the restore started here has ended (tests, and the command-line tool). */
    async idle(): Promise<void> {
      await running;
    },

    /** For Admin → Backups: the restore under way (or stuck) and the history, newest first. */
    status(): { current: RestoreView | null; history: RestoreView[] } {
      const state = deps.store.read();
      return { current: state.current ? view(state.current) : null, history: state.history.map(view) };
    },

    /** For everyone (the "site is being restored" screen): only whether, and whether it is stuck. */
    publicStatus(): PublicRestoreStatus {
      const current = deps.store.read().current;
      return { restoring: Boolean(current && pausesSite(current)), stuck: current?.state === 'stuck' };
    },

    /** A restore is under way, or stuck: nothing else may start (the nightly backup, another restore). */
    active(): boolean {
      return busy || Boolean(deps.store.read().current);
    },

    /**
     * At server start, before anything is served: a restore the last run of the server left unfinished is undone.
     * Stopped before the pause: nothing was changed, it is only written down. Stopped later (or stuck): the site
     * is paused, the moved folders are put back and the safety backup is loaded; when that fails it stays stuck
     * and paused. A stuck restore fixed by hand (the `restore-resolved` file) is closed and the site opens.
     * Only the database: no folder is touched. Only chosen files: the changed files are put back, nothing pauses.
     */
    async recover(): Promise<'nothing' | 'closed' | 'rolled-back' | 'stuck' | 'resolved'> {
      if (busy) return 'nothing';
      const entry = deps.store.read().current;
      if (!entry) return 'nothing';
      if (entry.state === 'stuck' && deps.store.resolvedByHand(true)) {
        // Nothing here knows which data was put in place by hand: the entry stays "stuck" in the history, with a note.
        const state = deps.store.read();
        const closed: RestoreEntry = { ...entry, carry: null, pendingNotice: null, error: `${entry.error ?? ''} It was fixed by hand afterwards.`.trim() };
        deps.store.write({ version: 1, current: null, history: capped([closed, ...state.history.filter((h) => h.id !== entry.id)]) });
        return 'resolved';
      }
      if (!CHANGED.includes(entry.state)) {
        try {
          finish(entry, 'refused', { error: STOPPED_BEFORE });
        } catch (err) {
          notWritten(entry, err);
        }
        if (scopeOf(entry) === 'files') await deps.files?.clear(null, entry.id).catch(() => undefined);
        return 'closed';
      }
      if (scopeOf(entry) === 'files') {
        busy = true;
        try {
          await deps.lock.acquire(now()).catch(() => false); // best effort: the stopped server's own lock lapses after its 5 minutes
          await undoFiles(entry, entry.state === 'rolling-back' ? (entry.error ?? STOPPED_DURING) : STOPPED_DURING);
        } catch (err) {
          notWritten(entry, err);
        } finally {
          await deps.lock.release().catch(() => undefined);
          busy = false;
        }
        return 'rolled-back';
      }
      busy = true;
      try {
        await deps.pause();
        await deps.lock.acquire(now()).catch(() => false); // best effort: the database may be half loaded
        await rollback(entry, entry.state === 'stuck' || entry.state === 'rolling-back' ? (entry.error ?? STOPPED_DURING) : STOPPED_DURING);
        return entry.state === 'stuck' ? 'stuck' : 'rolled-back';
      } finally {
        await deps.lock.release().catch(() => undefined);
        busy = false;
      }
    },

    flushNotices,

    /** Removes the folders a restore moved aside, 7 days after it finished; returns how many restores were cleared. */
    async sweepAside(): Promise<number> {
      const state = deps.store.read();
      let cleared = 0;
      for (const entry of state.history) {
        // A server that stopped right after a chosen-file restore ended may have left its temporary files.
        if (scopeOf(entry) === 'files') await deps.files?.clear(null, entry.id, { aside: !KEEPS_ASIDE.includes(entry.state) }).catch(() => undefined);
        if (!KEEPS_ASIDE.includes(entry.state) || !entry.aside.length || entry.asideRemovedAt || !entry.finishedAt) continue;
        if (now().getTime() - new Date(entry.finishedAt).getTime() < ASIDE_KEEP_MS) continue;
        try {
          await deps.removeAside(entry.aside);
        } catch (err) {
          deps.logger?.warn('files moved aside by a restore could not be removed', { err, id: entry.id });
          continue;
        }
        const fresh = deps.store.read();
        deps.store.write({ ...fresh, history: fresh.history.map((h) => (h.id === entry.id ? { ...h, asideRemovedAt: now().toISOString() } : h)) });
        cleared += 1;
      }
      return cleared;
    },
  };
}

export type RestoreJob = ReturnType<typeof createRestoreJob>;
