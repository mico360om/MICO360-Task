import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Writable } from 'node:stream';
import { createBackupService, noticesIn, type BackupDrive, type BackupServiceDeps } from './backup-service';
import type { BackupRepository, BackupRunLock, BackupRunRecord } from './backup-repository';
import { writeBackupArchive, type ArchiveResult } from './backup-archive';
import { fakeSqlRunner, fillingDisk } from './backup-fakes';
import { ConflictError } from '../../lib/http-errors';
import { translateText } from '../../lib/server-i18n';
import { BackupDamagedError, BackupKeyError } from './backup-crypto';
import { BackupFailedError } from './backup-errors';
import { defaultBackupSettings, type BackupSettings } from './backup-settings';

/** Fails the test instead of waiting forever when `p` never settles. */
function within<T>(ms: number, p: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`still running after ${ms} ms: it hangs`)), ms)))]).finally(() => clearTimeout(timer));
}

// ── in-memory fakes ──────────────────────────────────────────────────────────
function memoryRepo(): BackupRepository & { rows: BackupRunRecord[] } {
  const rows: BackupRunRecord[] = [];
  let n = 0;
  const newest = (list: BackupRunRecord[]) => [...list].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  return {
    rows,
    async create(d) {
      const row: BackupRunRecord = {
        id: `run${String(++n).padStart(6, '0')}`,
        trigger: d.trigger,
        status: 'RUNNING',
        localDate: d.localDate,
        startedAt: d.startedAt,
        finishedAt: null,
        fileName: null,
        sizeBytes: null,
        sha256: null,
        encrypted: false,
        tableCount: null,
        rowCount: null,
        fileCount: null,
        error: null,
        driveStatus: null,
        driveFileId: null,
        driveError: null,
        requestedById: d.requestedById,
      };
      rows.push(row);
      return { ...row };
    },
    async update(id, change) {
      const row = rows.find((r) => r.id === id)!;
      Object.assign(row, change);
      return { ...row };
    },
    async updateIfRunning(id, change) {
      const row = rows.find((r) => r.id === id);
      if (!row || row.status !== 'RUNNING') return false;
      Object.assign(row, change);
      return true;
    },
    async find(id) {
      const row = rows.find((r) => r.id === id);
      return row ? { ...row } : null;
    },
    async recent(limit) {
      return newest(rows).slice(0, limit);
    },
    async ok() {
      return newest(rows.filter((r) => r.status === 'OK'));
    },
    async running() {
      return rows.filter((r) => r.status === 'RUNNING');
    },
    async nightlyOn(day) {
      return rows.filter((r) => r.trigger === 'NIGHTLY' && r.localDate === day);
    },
    async remove(ids) {
      for (const id of ids) rows.splice(rows.findIndex((r) => r.id === id), 1);
    },
    async pruneFailed(before) {
      const gone = rows.filter((r) => r.status === 'FAILED' && r.startedAt < before);
      for (const g of gone) rows.splice(rows.indexOf(g), 1);
      return gone.length;
    },
  };
}

function memoryLock(): BackupRunLock & { held: boolean } {
  return {
    held: false,
    async acquire() {
      if (this.held) return false;
      this.held = true;
      return true;
    },
    async renew() {},
    async release() {
      this.held = false;
    },
    async isHeld() {
      return this.held;
    },
  };
}

const muscat = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+04:00`);

let dir: string;
let clock: Date;
let repo: ReturnType<typeof memoryRepo>;
let lock: ReturnType<typeof memoryLock>;
let alerts: { title: string; message: string }[];
let archiveCalls: number;
let archiveFails: Error | null;
let gate: Promise<void> | null;

const goodArchive = async (o: { outFile: string; workDir: string }): Promise<ArchiveResult> => {
  archiveCalls += 1;
  mkdirSync(o.workDir, { recursive: true });
  if (gate) await gate;
  if (archiveFails) throw archiveFails;
  writeFileSync(o.outFile, 'archive bytes');
  return { sizeBytes: 13, sha256: 'a'.repeat(64), md5: 'b'.repeat(32), tables: 64, rows: 1000, files: 5, fileBytes: 999, latestMigration: 'm', encrypted: false, settings: 0 };
};

/** The once-only email marks (system_settings in the app). */
let notices: Map<string, string>;

function service(extra: Partial<BackupServiceDeps> = {}) {
  return createBackupService({
    repo,
    lock,
    writeArchive: goodArchive,
    backupDir: dir,
    timeZone: 'Asia/Muscat',
    weekStart: async () => 0,
    now: () => clock,
    alertAdmins: async (a) => {
      alerts.push(a);
    },
    notices: {
      read: async (name) => notices.get(name) ?? null,
      write: async (name, value) => {
        if (value === null) notices.delete(name);
        else notices.set(name, value);
      },
    },
    ...extra,
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mico-bk-svc-'));
  clock = muscat('2026-10-30', '02:05');
  repo = memoryRepo();
  lock = memoryLock();
  alerts = [];
  archiveCalls = 0;
  archiveFails = null;
  gate = null;
  notices = new Map();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('Back up now', () => {
  it('starts a copy in the background: RUNNING, then OK with its file, size and counts', async () => {
    const svc = service();
    const started = await svc.start('admin1');
    expect(started).toMatchObject({ status: 'RUNNING', trigger: 'MANUAL', requestedById: 'admin1', localDate: '2026-10-30' });
    await svc.idle();
    const [row] = repo.rows;
    expect(row).toMatchObject({ status: 'OK', sizeBytes: 13, sha256: 'a'.repeat(64), tableCount: 64, rowCount: 1000, fileCount: 5, encrypted: false, error: null });
    expect(row!.fileName).toMatch(/^mico360-tasks-backup-2026-10-30-0205-[a-z0-9]{6}\.tar\.gz$/);
    expect(existsSync(join(dir, row!.fileName!))).toBe(true);
    expect(lock.held).toBe(false);
    expect(alerts).toEqual([]);
  });

  it('only one copy at a time: a second press while one is being made is refused (409)', async () => {
    let open!: () => void;
    gate = new Promise((r) => (open = r));
    const svc = service();
    await svc.start('admin1');
    await expect(svc.start('admin2')).rejects.toBeInstanceOf(ConflictError);
    await expect(svc.start('admin2')).rejects.toMatchObject({ status: 409, code: 'BACKUP_RUNNING' });
    open();
    await svc.idle();
    expect(archiveCalls).toBe(1);
  });

  it('a failure is kept with its plain reason, leaves no file behind, and the administrators are told (a failed backup always is)', async () => {
    archiveFails = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    const svc = service();
    await svc.start('admin1');
    await svc.idle();
    expect(repo.rows[0]).toMatchObject({ status: 'FAILED', error: 'The server’s disk is full.', fileName: null });
    expect(readdirSync(dir)).toEqual([]);
    expect(alerts).toEqual([{ title: 'The backup failed', message: 'The backup started with "Back up now" failed: The server’s disk is full. Open Admin → Backups and try again once the problem is fixed.' }]);
    expect((await svc.overview()).warning).toBe('The last backup failed: The server’s disk is full.');
  });

  it('even when the result can’t be written down (the database is gone), a background copy never crashes the server', async () => {
    archiveFails = new Error('boom');
    const broken = { ...repo, update: async () => { throw new Error('database gone'); } };
    const errors: string[] = [];
    const svc = service({ repo: broken, logger: { info() {}, warn() {}, error: (msg: string) => errors.push(msg) } });
    await svc.start('admin1');
    await expect(svc.idle()).resolves.toBeUndefined();
    expect(errors).toContain('backup could not be finished');
    expect(lock.held).toBe(false);
  });

  it('checks the free space first: a short disk is refused before anything is written', async () => {
    const svc = service({ freeSpace: async () => 10 * 1024 * 1024, neededSpace: async () => 300 * 1024 * 1024 });
    await svc.start('admin1');
    await svc.idle();
    expect(archiveCalls).toBe(0);
    expect(repo.rows[0]!.error).toBe('There isn’t enough free disk space for a backup: it needs about 300 MB and 10 MB are free.');
  });

  it('refuses a backup folder the website serves, with the reason', async () => {
    const svc = service({ dirProblem: 'The backup folder is inside the uploads folder, which the website serves. Set BACKUP_DIR to a private folder outside it.' });
    await svc.start('admin1');
    await svc.idle();
    expect(archiveCalls).toBe(0);
    expect(repo.rows[0]!.error).toMatch(/inside the uploads folder/);
  });

  it('refuses a backup key that is too short (so no copy is made with a weak key)', async () => {
    const svc = service({ encryptionKey: 'short' });
    await svc.start('admin1');
    await svc.idle();
    expect(archiveCalls).toBe(0);
    expect(repo.rows[0]!.error).toMatch(/BACKUP_ENCRYPTION_KEY.*16 characters/);
  });

  it('clears what a stopped copy left behind (.partial files and work folders), never anything else', async () => {
    writeFileSync(join(dir, 'mico360-tasks-backup-2026-10-29-0200-aaaaaa.tar.gz.partial'), 'half');
    mkdirSync(join(dir, '.work-old'));
    writeFileSync(join(dir, 'mico360-20261029-020000.sql'), 'tray dump');
    const svc = service();
    await svc.start('admin1');
    await svc.idle();
    const left = readdirSync(dir).sort();
    expect(left).toContain('mico360-20261029-020000.sql');
    expect(left.some((f) => f.endsWith('.partial') || f.startsWith('.work-'))).toBe(false);
  });

  it('a copy still running after the time limit is stopped: FAILED with the reason, the lock is free, the next copy works', async () => {
    let hung: AbortSignal | undefined;
    const svc = service({
      maxRunMs: 50,
      writeArchive: async (o) => {
        if (archiveCalls++ === 0) {
          hung = o.signal;
          mkdirSync(o.workDir, { recursive: true });
          writeFileSync(`${o.outFile}.partial`, 'half');
          return new Promise<ArchiveResult>(() => undefined); // never ends, and doesn't listen to the signal
        }
        writeFileSync(o.outFile, 'archive bytes');
        return { sizeBytes: 13, sha256: 'a'.repeat(64), md5: 'b'.repeat(32), tables: 64, rows: 1000, files: 5, fileBytes: 999, latestMigration: 'm', encrypted: false, settings: 0 };
      },
    });
    await svc.start('admin1');
    await within(5000, svc.idle());
    expect(repo.rows[0]).toMatchObject({ status: 'FAILED', error: 'The backup was stopped: it was still running after 1 minute.' });
    expect(hung?.aborted).toBe(true);
    expect(lock.held).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
    await svc.start('admin1');
    await within(5000, svc.idle());
    expect(repo.rows[1]).toMatchObject({ status: 'OK' });
  });
});

describe('a disk that fills up while the copy is written (the real archive writer)', () => {
  let uploads: string;
  beforeEach(() => {
    uploads = mkdtempSync(join(tmpdir(), 'mico-bk-svc-up-'));
    writeFileSync(join(uploads, 'photo.bin'), randomBytes(1024 * 1024));
  });
  afterEach(() => rmSync(uploads, { recursive: true, force: true }));

  it.each([
    ['at the first byte', 0, 0],
    ['at the first byte, failing a moment later', 0, 5],
    ['part-way through', 200 * 1024, 0],
    ['part-way through, failing a moment later', 200 * 1024, 5],
  ])('%s: the run ends FAILED ("disk is full"), no .partial is left, and the next copy can be made', async (_when, limit, delayMs) => {
    let disk: ((path: string) => Writable) | null = fillingDisk(limit, { delayMs });
    const sql = fakeSqlRunner([{ name: 'notes', columns: [{ name: 'id', type: 'varchar' }, { name: 'body', type: 'text' }], primaryKey: ['id'], rows: [['n1', 'hello']] }]);
    const svc = service({
      writeArchive: (o) => writeBackupArchive({ ...o, sql, uploadDir: uploads, appVersion: 't', openWrite: (path) => (disk && path.endsWith('.partial') ? disk(path) : createWriteStream(path)) }),
    });
    await svc.start('admin1');
    await within(5000, svc.idle());
    expect(repo.rows[0]).toMatchObject({ status: 'FAILED', error: 'The server’s disk is full.', fileName: null });
    expect(readdirSync(dir)).toEqual([]);
    expect(lock.held).toBe(false);
    expect((await svc.overview()).running).toBeNull();

    disk = null;
    await svc.start('admin1');
    await within(5000, svc.idle());
    expect(repo.rows[1]).toMatchObject({ status: 'OK' });
    expect(readdirSync(dir)).toEqual([repo.rows[1]!.fileName]);
  });
});

describe('the nightly copy', () => {
  it('is made once a night from 02:00 company time', async () => {
    const svc = service();
    clock = muscat('2026-10-30', '01:55');
    expect(await svc.runNightlyIfDue()).toBe(false);
    clock = muscat('2026-10-30', '02:05');
    expect(await svc.runNightlyIfDue()).toBe(true);
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0]).toMatchObject({ trigger: 'NIGHTLY', status: 'OK', requestedById: null });
    clock = muscat('2026-10-30', '03:00');
    expect(await svc.runNightlyIfDue()).toBe(false);
  });

  it('can be turned off (BACKUP_NIGHTLY=false)', async () => {
    expect(await service({ nightlyEnabled: false }).runNightlyIfDue()).toBe(false);
    expect(repo.rows).toHaveLength(0);
  });

  it('after a failure it tries again an hour later; only the third failure emails the administrators', async () => {
    archiveFails = new Error('ETIMEDOUT');
    const svc = service();
    for (const [hhmm, emailed] of [['02:00', 0], ['03:01', 0], ['04:02', 1]] as const) {
      clock = muscat('2026-10-30', hhmm);
      expect(await svc.runNightlyIfDue()).toBe(true);
      expect(alerts).toHaveLength(emailed);
    }
    clock = muscat('2026-10-30', '05:03');
    expect(await svc.runNightlyIfDue()).toBe(false);
    expect(alerts[0]!.title).toBe('Last night’s backup failed');
    expect(alerts[0]!.message).toMatch(/Something went wrong while making the copy/);
    expect(alerts[0]!.message).toMatch(/tried 3 times/);
    expect((await svc.overview()).warning).toBe('Last night’s backup failed: Something went wrong while making the copy (the server log has the details).');
  });

  it('a later good copy clears the warning', async () => {
    archiveFails = new Error('boom');
    const svc = service();
    await svc.runNightlyIfDue();
    archiveFails = null;
    clock = muscat('2026-10-30', '10:00');
    await svc.start('admin1');
    await svc.idle();
    expect((await svc.overview()).warning).toBeNull();
  });
});

describe('Google Drive copy', () => {
  function fakeDrive(fail: Error | null = null): BackupDrive & { uploads: string[]; retained: number } {
    return {
      uploads: [],
      retained: 0,
      async state() {
        return { configured: true, connected: true, stored: true, email: 'owner@gmail.com', connectedAt: '2026-10-29T10:00:00.000Z', problem: null };
      },
      async upload(f) {
        if (fail) throw fail;
        this.uploads.push(`${f.name}${f.manual ? ' (manual)' : ''}`);
        return { fileId: `drive-${f.name}` };
      },
      async applyRetention() {
        this.retained += 1;
      },
      plainError: (err) => (err as Error).message,
    };
  }

  it('each new copy is sent to Drive and Drive’s copies are kept to 7 + 4 as well', async () => {
    const drive = fakeDrive();
    const svc = service({ drive });
    await svc.runNightlyIfDue();
    expect(repo.rows[0]).toMatchObject({ driveStatus: 'UPLOADED', driveFileId: `drive-${repo.rows[0]!.fileName}` });
    expect(drive.uploads).toEqual([repo.rows[0]!.fileName]);
    expect(drive.retained).toBe(1);
  });

  it('a failed upload keeps the copy on the server, says why, and emails the administrators after a nightly copy', async () => {
    const svc = service({ drive: fakeDrive(new Error('Google Drive is full.')) });
    await svc.runNightlyIfDue();
    expect(repo.rows[0]).toMatchObject({ status: 'OK', driveStatus: 'FAILED', driveError: 'Google Drive is full.' });
    expect(alerts).toEqual([{ title: 'Last night’s backup was not sent to Google Drive', message: expect.stringContaining('Google Drive is full.') }]);
    expect((await svc.overview()).drive.warning).toBe('The last copy wasn’t sent to Google Drive: Google Drive is full.');
  });

  it('Drive not connected: the copy is made and marked as not sent (no warning)', async () => {
    const drive = { ...fakeDrive(), state: async () => ({ configured: true, connected: false, stored: false, email: null, connectedAt: null, problem: null }) };
    const svc = service({ drive });
    await svc.runNightlyIfDue();
    expect(repo.rows[0]).toMatchObject({ status: 'OK', driveStatus: null });
    expect((await svc.overview()).drive.warning).toBeNull();
  });
});

describe('keeping 7 nightly + 4 weekly copies', () => {
  async function seedCopies(days: string[]) {
    for (const d of days) {
      const row = await repo.create({ trigger: 'NIGHTLY', localDate: d, startedAt: muscat(d, '02:00'), requestedById: null });
      const fileName = `mico360-tasks-backup-${d}-0200-${row.id.slice(-6)}.tar.gz`;
      writeFileSync(join(dir, fileName), d);
      await repo.update(row.id, { status: 'OK', fileName, sizeBytes: 10, finishedAt: muscat(d, '02:01') });
    }
  }
  const daysBetween = (from: string, to: string) => {
    const out: string[] = [];
    for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
    return out;
  };

  it('deletes the older copies’ files and rows, and nothing else in the folder', async () => {
    await seedCopies(daysBetween('2026-09-20', '2026-10-30'));
    writeFileSync(join(dir, 'mico360-20261001-020000.sql'), 'the Windows tray’s own dump');
    clock = muscat('2026-10-30', '09:00');
    await service().applyRetention();
    expect(repo.rows.map((r) => r.localDate).sort()).toEqual(['2026-09-26', '2026-10-03', '2026-10-10', '2026-10-17', ...daysBetween('2026-10-24', '2026-10-30')]);
    const files = readdirSync(dir);
    expect(files).toHaveLength(12);
    expect(files).toContain('mico360-20261001-020000.sql');
  });

  it('"Back up now" never pushes out the night’s copy; the 3 newest "Back up now" copies are kept on top', async () => {
    const svc = service();
    clock = muscat('2026-10-30', '02:05');
    await svc.runNightlyIfDue();
    for (const hhmm of ['10:00', '11:00', '12:00', '13:00']) {
      clock = muscat('2026-10-30', hhmm);
      await svc.start('admin1');
      await svc.idle();
    }
    const kept = (await svc.overview()).copies;
    expect(kept.map((c) => [c.kind, c.trigger])).toEqual([
      ['manual', 'MANUAL'],
      ['manual', 'MANUAL'],
      ['manual', 'MANUAL'],
      ['nightly', 'NIGHTLY'],
    ]);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tar.gz'))).toHaveLength(4);
  });

  it('runs after every good copy; failed tries older than 30 days are forgotten', async () => {
    await seedCopies(daysBetween('2026-10-01', '2026-10-29'));
    const old = await repo.create({ trigger: 'NIGHTLY', localDate: '2026-09-01', startedAt: muscat('2026-09-01', '02:00'), requestedById: null });
    await repo.update(old.id, { status: 'FAILED', error: 'x' });
    await service().runNightlyIfDue();
    // 1–30 October: the 7 nights of 24–30 October, then the weeks of 11, 4 and 1–3 October (no older week yet).
    expect(repo.rows.filter((r) => r.status === 'OK').map((r) => r.localDate).sort()).toEqual(['2026-10-03', '2026-10-10', '2026-10-17', '2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30']);
    expect(repo.rows.find((r) => r.id === old.id)).toBeUndefined();
  });

  it('lists the kept copies newest first with their kind (nightly / weekly) and Drive state', async () => {
    await seedCopies(daysBetween('2026-09-20', '2026-10-30'));
    clock = muscat('2026-10-30', '09:00');
    const svc = service();
    await svc.applyRetention();
    const view = await svc.overview();
    expect(view.copies).toHaveLength(11);
    expect(view.copies[0]).toMatchObject({ kind: 'nightly', sizeBytes: 10, trigger: 'NIGHTLY', drive: null });
    expect(view.copies.map((c) => c.kind)).toEqual([...Array(7).fill('nightly'), ...Array(4).fill('weekly')]);
    expect(view.lastSuccess).toEqual({ at: muscat('2026-10-30', '02:01').toISOString(), sizeBytes: 10 });
    expect(view.warning).toBeNull();
    // What the kept copies take on the server's disk, all together.
    expect(view.keptBytes).toBe(110);
  });

  it('a copy that isn’t in this server’s folder (a restored database on a new server) is not "the last backup"', async () => {
    const row = await repo.create({ trigger: 'NIGHTLY', localDate: '2026-10-29', startedAt: muscat('2026-10-29', '02:00'), requestedById: null });
    await repo.update(row.id, { status: 'OK', fileName: `mico360-tasks-backup-2026-10-29-0200-${row.id.slice(-6)}.tar.gz`, sizeBytes: 5, finishedAt: muscat('2026-10-29', '02:01') });
    clock = muscat('2026-10-29', '09:00');
    const view = await service().overview();
    expect(view.copies).toEqual([]);
    expect(view.lastSuccess).toBeNull();
    expect(view.warning).toBeNull();
  });

  it('a copy whose file is gone from the folder is not listed and can’t be downloaded', async () => {
    await seedCopies(['2026-10-29', '2026-10-30']);
    rmSync(join(dir, repo.rows[1]!.fileName!));
    const svc = service();
    expect((await svc.overview()).copies.map((c) => c.id)).toEqual([repo.rows[0]!.id]);
    expect(await svc.fileFor(repo.rows[1]!.id)).toBeNull();
    expect(await svc.fileFor(repo.rows[0]!.id)).toMatchObject({ fileName: repo.rows[0]!.fileName, path: join(dir, repo.rows[0]!.fileName!) });
    // The size sent with a download is the file's own, whatever the row says.
    await repo.update(repo.rows[0]!.id, { sizeBytes: 999 });
    expect((await svc.fileFor(repo.rows[0]!.id))!.sizeBytes).toBe(10);
  });
});

describe('the overview for System Settings', () => {
  it('a try left RUNNING by a server that stopped is shown as stopped once nothing is running', async () => {
    const row = await repo.create({ trigger: 'NIGHTLY', localDate: '2026-10-30', startedAt: muscat('2026-10-30', '02:00'), requestedById: null });
    clock = muscat('2026-10-30', '02:30');
    const view = await service().overview();
    expect(view.running).toBeNull();
    expect((await repo.find(row.id))!.status).toBe('FAILED');
    expect(view.warning).toBe('Last night’s backup failed: It stopped before it finished (the server may have restarted).');
  });

  it('says where the copies are, whether they are encrypted, the nightly time, and a copy being made', async () => {
    let open!: () => void;
    gate = new Promise((r) => (open = r));
    const svc = service({ encryptionKey: 'a long enough backup key', dirInsideApp: true });
    await svc.start('admin1');
    const view = await svc.overview();
    expect(view).toMatchObject({ folder: dir, encrypted: true, nightly: { enabled: true, hour: 2, timeZone: 'Asia/Muscat' }, running: { trigger: 'MANUAL' } });
    expect(view.folderWarning).toMatch(/inside the app folder/);
    open();
    await svc.idle();
    expect(repo.rows[0]!.fileName).toMatch(/\.tar\.gz\.enc$/);
  });

  it('warns when there has been no new copy for more than a day and a half', async () => {
    const row = await repo.create({ trigger: 'NIGHTLY', localDate: '2026-10-27', startedAt: muscat('2026-10-27', '02:00'), requestedById: null });
    const fileName = `mico360-tasks-backup-2026-10-27-0200-${row.id.slice(-6)}.tar.gz`;
    writeFileSync(join(dir, fileName), 'x');
    await repo.update(row.id, { status: 'OK', fileName, sizeBytes: 1, finishedAt: muscat('2026-10-27', '02:01') });
    clock = muscat('2026-10-30', '09:00');
    expect((await service().overview()).warning).toBe('No new copy has been made since 27 Oct 2026. Is the server running at night?');
  });

  it('names the day as the rest of the app does — day before month, "Sep" never "Sept"', async () => {
    const row = await repo.create({ trigger: 'NIGHTLY', localDate: '2026-09-27', startedAt: muscat('2026-09-27', '02:00'), requestedById: null });
    const fileName = `mico360-tasks-backup-2026-09-27-0200-${row.id.slice(-6)}.tar.gz`;
    writeFileSync(join(dir, fileName), 'x');
    await repo.update(row.id, { status: 'OK', fileName, sizeBytes: 1, finishedAt: muscat('2026-09-27', '02:01') });
    clock = muscat('2026-09-30', '09:00');
    expect((await service().overview()).warning).toBe('No new copy has been made since 27 Sep 2026. Is the server running at night?');
  });
});

describe('telling the administrators when copies stop', () => {
  /** A nightly try that a server left RUNNING when it was stopped (a restart, a deploy, out of memory). */
  const leftRunning = (day: string, hhmm: string) => repo.create({ trigger: 'NIGHTLY', localDate: day, startedAt: muscat(day, hhmm), requestedById: null });
  const failedTry = async (day: string, hhmm: string) => {
    const r = await leftRunning(day, hhmm);
    await repo.update(r.id, { status: 'FAILED', error: 'boom', finishedAt: muscat(day, hhmm) });
  };
  const STOPPED = 'It stopped before it finished (the server may have restarted).';

  it('the night’s last try cut short by a stopped server: marked failed and every administrator is emailed, once', async () => {
    await failedTry('2026-10-30', '02:00');
    await failedTry('2026-10-30', '03:01');
    await leftRunning('2026-10-30', '04:02');
    clock = muscat('2026-10-30', '04:30');
    const svc = service();
    expect(await svc.runNightlyIfDue()).toBe(false);
    expect(repo.rows[2]).toMatchObject({ status: 'FAILED', error: STOPPED });
    expect(alerts).toEqual([{ title: 'Last night’s backup failed', message: expect.stringContaining(`Last night’s backup failed: ${STOPPED} It was tried 3 times.`) }]);
    await svc.runNightlyIfDue();
    await svc.overview();
    expect(alerts).toHaveLength(1);
  });

  it('found by the System Settings page instead of the nightly check: the same email', async () => {
    await failedTry('2026-10-30', '02:00');
    await failedTry('2026-10-30', '03:01');
    await leftRunning('2026-10-30', '04:02');
    clock = muscat('2026-10-30', '04:30');
    await service().overview();
    expect(alerts.map((a) => a.title)).toEqual(['Last night’s backup failed']);
  });

  it('an earlier try cut short is retried, not emailed about', async () => {
    await leftRunning('2026-10-30', '02:00');
    clock = muscat('2026-10-30', '02:30');
    await service().overview();
    expect(repo.rows[0]).toMatchObject({ status: 'FAILED', error: STOPPED });
    expect(alerts).toEqual([]);
  });

  it('a "Back up now" cut short is shown, not emailed', async () => {
    await repo.create({ trigger: 'MANUAL', localDate: '2026-10-30', startedAt: muscat('2026-10-30', '10:00'), requestedById: 'admin1' });
    clock = muscat('2026-10-30', '10:30');
    await service().overview();
    expect(alerts).toEqual([]);
  });

  async function goodCopy(day: string) {
    const row = await repo.create({ trigger: 'NIGHTLY', localDate: day, startedAt: muscat(day, '02:00'), requestedById: null });
    const fileName = `mico360-tasks-backup-${day}-0200-${row.id.slice(-6)}.tar.gz`;
    writeFileSync(join(dir, fileName), 'x');
    await repo.update(row.id, { status: 'OK', fileName, sizeBytes: 1, finishedAt: muscat(day, '02:01') });
  }

  it('no new copy for a day and a half: the administrators are emailed once, and again only after a good copy', async () => {
    await goodCopy('2026-10-27');
    // 01:00: tonight's copy isn't due yet, and the last one is from three nights ago.
    clock = muscat('2026-10-30', '01:00');
    const svc = service();
    await svc.runNightlyIfDue();
    expect(alerts).toEqual([
      {
        title: 'No new backup copy since 27 Oct 2026',
        message: 'No new backup copy has been made since 27 Oct 2026. Is the server running at night? Open Admin → Backups to check, and press "Back up now" to make one.',
      },
    ]);
    clock = muscat('2026-10-30', '01:10');
    await svc.runNightlyIfDue();
    expect(alerts).toHaveLength(1);

    // A good copy resets it; when copies stop again, the email comes again.
    clock = muscat('2026-10-30', '02:05');
    await svc.runNightlyIfDue();
    expect(repo.rows.filter((r) => r.status === 'OK')).toHaveLength(2);
    expect(alerts).toHaveLength(1);
    clock = muscat('2026-11-01', '01:00');
    await svc.runNightlyIfDue();
    expect(alerts.map((a) => a.title)).toEqual(['No new backup copy since 27 Oct 2026', 'No new backup copy since 30 Oct 2026']);
  });

  it('no email about it while the nightly copy is off, or before a day and a half', async () => {
    await goodCopy('2026-10-29');
    clock = muscat('2026-10-30', '01:00');
    await service().runNightlyIfDue();
    clock = muscat('2026-11-02', '01:00');
    await service({ nightlyEnabled: false }).runNightlyIfDue();
    expect(alerts).toEqual([]);
  });
});

describe('the once-only email marks, kept in one system_settings row', () => {
  it('reads and writes each mark on its own; null clears one; a row that isn’t an object reads as empty', async () => {
    let stored: unknown;
    const n = noticesIn({ read: async () => stored, write: async (v: unknown) => void (stored = v) });
    expect(await n.read('space')).toBeNull();
    await n.write('space', '2026-10-30T00:00:00.000Z');
    await n.write('noCopy', 'run1');
    expect(stored).toEqual({ space: '2026-10-30T00:00:00.000Z', noCopy: 'run1' });
    await n.write('space', null);
    expect(stored).toEqual({ noCopy: 'run1' });
    expect(await n.read('noCopy')).toBe('run1');
    stored = 'not an object';
    expect(await n.read('noCopy')).toBeNull();
  });
});

describe('locking the copies with a backup key (the owner wants it on)', () => {
  const KEY = 'a long enough backup key';
  const makeCopy = async (svc: ReturnType<typeof service>, hhmm: string) => {
    clock = muscat('2026-10-30', hhmm);
    await svc.start('admin1');
    await svc.idle();
  };

  it('in production without a key: the card says the copies aren’t locked and what to do; the first unlocked copy emails the administrators, once', async () => {
    const svc = service({ production: true });
    const { keyWarning } = await svc.overview();
    expect(keyWarning).toMatch(/^Backup copies aren’t locked with a backup key/);
    expect(keyWarning).toMatch(/set it as BACKUP_ENCRYPTION_KEY in the hosting settings/);
    expect(keyWarning).toMatch(/password manager/);
    expect(keyWarning).toMatch(/can’t be opened/);
    await makeCopy(svc, '10:00');
    expect(alerts).toEqual([{ title: 'Backup copies aren’t locked with a key', message: `A backup copy was just made without a backup key. ${keyWarning}` }]);
    await makeCopy(svc, '11:00');
    expect(alerts).toHaveLength(1);
  });

  it('with a key, or on a development or test server, there is no such warning or email', async () => {
    const locked = service({ production: true, encryptionKey: KEY });
    expect((await locked.overview()).keyWarning).toBeNull();
    await makeCopy(locked, '10:00');
    const dev = service({ production: false });
    expect((await dev.overview()).keyWarning).toBeNull();
    await makeCopy(dev, '11:00');
    expect(alerts).toEqual([]);
  });

  it('after a locked copy, a later unlocked one (the key was taken out) is emailed about again', async () => {
    await makeCopy(service({ production: true }), '10:00');
    await makeCopy(service({ production: true, encryptionKey: KEY }), '11:00');
    await makeCopy(service({ production: true }), '12:00');
    expect(alerts.map((a) => a.title)).toEqual(['Backup copies aren’t locked with a key', 'Backup copies aren’t locked with a key']);
  });
});

describe('disk space for the copies (everything is kept in each copy, with a size warning)', () => {
  const GB = 1024 * 1024 * 1024;
  async function keptCopy(day: string, sizeBytes: number) {
    const row = await repo.create({ trigger: 'NIGHTLY', localDate: day, startedAt: muscat(day, '02:00'), requestedById: null });
    const fileName = `mico360-tasks-backup-${day}-0200-${row.id.slice(-6)}.tar.gz`;
    writeFileSync(join(dir, fileName), 'x');
    await repo.update(row.id, { status: 'OK', fileName, sizeBytes, finishedAt: muscat(day, '02:01') });
  }
  const ADVICE = 'Check the server’s disk use (on Hostinger: hPanel → the website’s Dashboard → Disk usage), remove old uploaded files that are no longer needed, or ask for fewer backup copies to be kept.';

  it('more than BACKUP_WARN_GB kept: the card warns with what to do; one email, and again only after it cleared and came back', async () => {
    await keptCopy('2026-10-28', 60);
    await keptCopy('2026-10-29', 60);
    clock = muscat('2026-10-30', '01:00'); // tonight's copy isn't due yet
    const over = service({ warnBytes: 100 });
    const warning = `The backup copies kept on the server take 120 B in all, more than the 100 B set as the warning limit (BACKUP_WARN_GB). ${ADVICE}`;
    expect((await over.overview()).spaceWarning).toBe(warning);
    await over.runNightlyIfDue();
    expect(alerts).toEqual([{ title: 'Check the disk space for backups', message: warning }]);
    clock = muscat('2026-10-30', '01:10');
    await over.runNightlyIfDue();
    expect(alerts).toHaveLength(1);

    // Cleared (here: a higher limit) — then back: emailed again.
    const fine = service({ warnBytes: 1000 });
    expect((await fine.overview()).spaceWarning).toBeNull();
    await fine.runNightlyIfDue();
    expect(alerts).toHaveLength(1);
    await service({ warnBytes: 100 }).runNightlyIfDue();
    expect(alerts.map((a) => a.title)).toEqual(['Check the disk space for backups', 'Check the disk space for backups']);
  });

  it('the limit is 5 GB unless BACKUP_WARN_GB says otherwise', async () => {
    await keptCopy('2026-10-29', 4 * GB);
    clock = muscat('2026-10-30', '01:00');
    expect((await service().overview()).spaceWarning).toBeNull();
    await keptCopy('2026-10-28', 2 * GB);
    expect((await service().overview()).spaceWarning).toMatch(/^The backup copies kept on the server take 6 GB in all, more than the 5 GB set as the warning limit/);
  });

  it('free disk space under about twice the newest copy: warned (the next copies may not fit) and emailed', async () => {
    await keptCopy('2026-10-29', 10);
    clock = muscat('2026-10-30', '01:00');
    expect((await service({ freeSpace: async () => 25 }).overview()).spaceWarning).toBeNull();
    const low = service({ freeSpace: async () => 15 });
    const warning = `Only 15 B of disk space is free, less than twice the newest copy (10 B): the next copies may not fit. ${ADVICE}`;
    expect((await low.overview()).spaceWarning).toBe(warning);
    await low.runNightlyIfDue();
    expect(alerts).toEqual([{ title: 'Check the disk space for backups', message: warning }]);
  });

  it('is checked after each copy as well (also on a server with the nightly copy off)', async () => {
    const svc = service({ nightlyEnabled: false, warnBytes: 10 });
    await svc.start('admin1');
    await svc.idle();
    expect(alerts.map((a) => a.title)).toEqual(['Check the disk space for backups']);
    expect(alerts[0]!.message).toMatch(/^The backup copies kept on the server take 13 B in all, more than the 10 B/);
  });
});

// ── Backup and recovery (23 Dec 2026): the settings page, Check this copy, the safety backup ──────────────
describe('the settings an administrator chose (Admin → Backups)', () => {
  const chosen = (change: Partial<BackupSettings>) => ({ settings: async () => ({ ...defaultBackupSettings(), ...change }) });
  /** A good copy made at a company time (its file is in the folder). */
  async function copyAt(day: string, hhmm: string, trigger: 'NIGHTLY' | 'MANUAL' | 'SAFETY' = 'NIGHTLY') {
    const row = await repo.create({ trigger, localDate: day, startedAt: muscat(day, hhmm), requestedById: null });
    const fileName = `mico360-tasks-backup-${day}-${hhmm.replace(':', '')}-${row.id.slice(-6)}.tar.gz`;
    writeFileSync(join(dir, fileName), 'x');
    await repo.update(row.id, { status: 'OK', finishedAt: muscat(day, hhmm), fileName, sizeBytes: 1000 });
    return row.id;
  }

  it('with nothing chosen the overview says: on, every day at 02:00, 7 + 4 + 3, next run tomorrow 02:00', async () => {
    const o = await service().overview();
    expect(o.settings).toEqual(defaultBackupSettings());
    expect(o.nightly).toEqual({ enabled: true, hour: 2, timeZone: 'Asia/Muscat' });
    expect(o.nextRunAt).toBe(muscat('2026-10-31', '02:00').toISOString());
    expect(o.estimate).toEqual({ copies: 14, bytes: null, freeBytes: null });
  });

  it('BACKUP_NIGHTLY=false stays the starting value while nothing is saved', async () => {
    const o = await service({ nightlyEnabled: false }).overview();
    expect(o.settings.automatic).toBe(false);
    expect(o.nextRunAt).toBeNull();
  });

  it('turned off on the page: no automatic copy, whatever the hosting setting says', async () => {
    const svc = service({ nightlyEnabled: true, ...chosen({ automatic: false }) });
    expect(await svc.runNightlyIfDue()).toBe(false);
    expect(repo.rows).toEqual([]);
  });

  it('another hour: nothing before it, a copy from it', async () => {
    const svc = service(chosen({ hour: 22 }));
    expect(await svc.runNightlyIfDue()).toBe(false);
    clock = muscat('2026-10-30', '22:01');
    expect(await svc.runNightlyIfDue()).toBe(true);
    expect(await svc.runNightlyIfDue()).toBe(false);
    expect(repo.rows.map((r) => r.status)).toEqual(['OK']);
  });

  it('every 6 hours: a copy for each run of the day', async () => {
    const svc = service(chosen({ frequency: '6h' }));
    for (const h of ['02:05', '08:05', '08:30', '14:05', '20:05']) {
      clock = muscat('2026-10-30', h);
      await svc.runNightlyIfDue();
    }
    expect(archiveCalls).toBe(4);
    // Only the newest copy of a day is kept as that day’s copy.
    expect(repo.rows.filter((r) => r.status === 'OK')).toHaveLength(1);
  });

  it('once a week: only on the chosen day', async () => {
    const svc = service(chosen({ frequency: 'weekly', weekDay: 6 })); // 30 Oct 2026 is a Friday
    expect(await svc.runNightlyIfDue()).toBe(false);
    clock = muscat('2026-10-31', '02:05');
    expect(await svc.runNightlyIfDue()).toBe(true);
  });

  it('every 12 hours: each run has its own three tries, and the third failure of a run tells the administrators', async () => {
    archiveFails = new Error('boom');
    const svc = service(chosen({ frequency: '12h' }));
    for (const h of ['02:05', '03:10', '04:15']) {
      clock = muscat('2026-10-30', h);
      await svc.runNightlyIfDue();
    }
    expect(alerts).toHaveLength(1);
    clock = muscat('2026-10-30', '14:05');
    await svc.runNightlyIfDue();
    expect(repo.rows).toHaveLength(4); // the afternoon run tries again
    expect(alerts).toHaveLength(1); // …and its first failure is not told yet
  });

  it('keeps as many copies as chosen (the files of the others are deleted)', async () => {
    for (let d = 20; d <= 30; d += 1) await copyAt(`2026-10-${d}`, '02:00');
    for (const h of ['09:00', '10:00', '11:00']) await copyAt('2026-10-30', h, 'MANUAL');
    clock = muscat('2026-10-30', '12:00');
    const svc = service(chosen({ keepDaily: 2, keepWeekly: 1, keepManual: 1 }));
    await svc.applyRetention();
    const o = await svc.overview();
    expect(o.copies.map((c) => c.kind).sort()).toEqual(['manual', 'nightly', 'nightly', 'weekly']);
    expect(readdirSync(dir)).toHaveLength(4);
    expect(o.estimate).toEqual({ copies: 4, bytes: 4000, freeBytes: null });
  });

  it('the Google Drive copy can be turned off; Drive keeps the chosen numbers too', async () => {
    const calls: unknown[] = [];
    const drive: BackupDrive = {
      state: async () => ({ configured: true, connected: true, stored: true, email: 'owner@example.com', connectedAt: null, problem: null }),
      upload: async () => {
        calls.push('upload');
        return { fileId: 'f' };
      },
      applyRetention: async (o) => void calls.push(o),
      plainError: (e) => String(e),
    };
    await service({ drive, ...chosen({ driveCopy: false, keepDaily: 9, keepWeekly: 2, keepManual: 5 }) }).run('MANUAL', 'admin1');
    expect(repo.rows[0]).toMatchObject({ status: 'OK', driveStatus: null });
    expect(calls).toEqual([{ timeZone: 'Asia/Muscat', weekStart: 0, nightly: 9, weekly: 2, manual: 5 }]);
  });

  it('"tell admins when a backup succeeds": off says nothing, on tells them (marked as good news)', async () => {
    await service().run('MANUAL', 'admin1');
    expect(alerts).toEqual([]);
    await service(chosen({ notifySuccess: true })).runNightlyIfDue();
    expect(alerts).toEqual([{ title: 'A backup copy was made', message: 'A backup copy was made on 30 Oct 2026 (13 B). It is kept on the server.', good: true }]);
  });

  it('once a week: "no new copy for a day and a half" is not a warning', async () => {
    await copyAt('2026-10-25', '02:00');
    const svc = service(chosen({ frequency: 'weekly', weekDay: 0 }));
    await svc.runNightlyIfDue();
    expect(alerts).toEqual([]);
    expect((await svc.overview()).warning).toBeNull();
  });

  it('settings that can’t be read fall back to how it was before the page', async () => {
    const svc = service({ settings: async () => Promise.reject(new Error('database away')) });
    expect((await svc.overview()).settings).toEqual(defaultBackupSettings());
  });
});

describe('Check this copy', () => {
  let verdict: Error | null;
  let checked: string[];
  const checker = () => ({
    verifyCopy: async (path: string) => {
      checked.push(path);
      if (verdict) throw verdict;
    },
  });
  beforeEach(() => {
    verdict = null;
    checked = [];
  });

  it('every new copy is read back right after it is made and marked as checked', async () => {
    const row = await service(checker()).run('MANUAL', 'admin1');
    expect(checked).toEqual([join(dir, row.fileName!)]);
    expect(row).toMatchObject({ status: 'OK', checkStatus: 'OK', checkError: null, checkedAt: clock });
    const [copy] = (await service(checker()).overview()).copies;
    expect(copy!.check).toEqual({ at: clock.toISOString(), status: 'OK', error: null });
    expect(copy!.checking).toBe(false);
  });

  it('a copy that does not match its checksums is marked damaged, with the reason', async () => {
    const svc = service(checker());
    const row = await svc.run('MANUAL', 'admin1');
    verdict = new BackupDamagedError('The file tasks.jsonl does not match its checksum.');
    clock = muscat('2026-10-30', '09:00');
    expect(await svc.check(row.id)).toMatchObject({ checkStatus: 'DAMAGED', checkError: 'The file tasks.jsonl does not match its checksum.', checkedAt: clock });
    expect((await svc.overview()).copies[0]!.check).toMatchObject({ status: 'DAMAGED' });
  });

  it('a NEW copy that does not pass its check is told to the administrators at once', async () => {
    verdict = new BackupDamagedError('The file tasks.jsonl does not match its checksum.');
    const row = await service(checker()).run('NIGHTLY');
    expect(row).toMatchObject({ status: 'OK', checkStatus: 'DAMAGED' });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.title).toBe('A new backup copy did not pass its check');
    expect(alerts[0]!.message).toContain('did not pass its check: The file tasks.jsonl does not match its checksum. It can’t be restored.');
  });

  it('a copy locked with a different key is said to be that, not damaged', async () => {
    const svc = service(checker());
    const row = await svc.run('MANUAL', 'admin1');
    verdict = new BackupKeyError('wrong key');
    expect(await svc.check(row.id)).toMatchObject({ checkStatus: 'KEY', checkError: expect.stringContaining('different backup key') });
  });

  it('the button starts the check in the background; a second press while it runs starts nothing', async () => {
    let open!: () => void;
    const wait = new Promise<void>((r) => (open = r));
    const svc = service({ verifyCopy: async () => wait });
    const row = await service().run('MANUAL', 'admin1');
    expect(await svc.startCheck(row.id)).toEqual({ started: true });
    expect((await svc.overview()).copies[0]!.checking).toBe(true);
    expect(await svc.startCheck(row.id)).toEqual({ started: false });
    open();
    await svc.checksIdle();
    expect((await svc.overview()).copies[0]).toMatchObject({ checking: false, check: { status: 'OK' } });
  });

  it('a check that ends while the page’s list is being put together never leaves the copy looking unchecked for good', async () => {
    let open!: () => void;
    const wait = new Promise<void>((r) => (open = r));
    const row = await service().run('MANUAL', 'admin1');
    const svc: ReturnType<typeof service> = service({
      verifyCopy: async () => wait,
      // Rows as a real database gives them: a picture of the moment they were read.
      repo: { ...repo, ok: async () => (await repo.ok()).map((r) => ({ ...r })), recent: async (n: number) => (await repo.recent(n)).map((r) => ({ ...r })) } as never,
      // Google Drive answers slowly: the rows are read, and the check ends, before the list is finished.
      drive: { state: async () => { await new Promise((r) => setTimeout(r, 50)); open(); await svc.checksIdle(); return { configured: false, connected: false, stored: false, email: null, connectedAt: null, problem: null }; } } as never,
    });
    expect(await svc.startCheck(row.id)).toEqual({ started: true });
    // Either the result is there, or the page is told to ask again.
    const copy = (await svc.overview()).copies[0]!;
    expect(copy.check !== null || copy.checking).toBe(true);
    expect((await svc.overview()).copies[0]).toMatchObject({ checking: false, check: { status: 'OK' } });
  });

  it('a copy that is no longer kept can’t be checked', async () => {
    const svc = service(checker());
    expect(await svc.startCheck('nope')).toBeNull();
    const row = await svc.run('MANUAL', 'admin1');
    rmSync(join(dir, row.fileName!));
    expect(await svc.startCheck(row.id)).toBeNull();
  });
});

describe('the safety backup a restore makes first', () => {
  it('is made under the lock the restore already holds, checked, and kept apart from the other copies', async () => {
    await lock.acquire(clock);
    const checked: string[] = [];
    const svc = service({ verifyCopy: async (p) => void checked.push(p) });
    const row = await svc.safetyCopy('admin1');
    expect(row).toMatchObject({ trigger: 'SAFETY', status: 'OK', checkStatus: 'OK', requestedById: 'admin1' });
    expect(checked).toHaveLength(1);
    expect(lock.held).toBe(true); // the restore keeps the lock
    expect((await svc.overview()).copies.map((c) => c.kind)).toEqual(['safety']);
    expect(alerts).toEqual([]);
  });

  it('a safety backup that fails, or does not pass its check, is an error (the restore stops there)', async () => {
    await lock.acquire(clock);
    archiveFails = Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    await expect(service().safetyCopy('admin1')).rejects.toThrow(new BackupFailedError('The server’s disk is full.'));
    archiveFails = null;
    const svc = service({ verifyCopy: async () => Promise.reject(new BackupDamagedError('It is cut short.')) });
    await expect(svc.safetyCopy('admin1')).rejects.toThrow('The safety backup did not pass its check: It is cut short.');
    expect(lock.held).toBe(true);
  });

  it('is never sent to Google Drive, is kept 7 days outside the keep counts, then removed', async () => {
    const uploads: string[] = [];
    const drive: BackupDrive = {
      state: async () => ({ configured: true, connected: true, stored: true, email: 'owner@example.com', connectedAt: null, problem: null }),
      upload: async (f) => {
        uploads.push(f.name);
        return { fileId: 'f' };
      },
      applyRetention: async () => undefined,
      plainError: (e) => String(e),
    };
    const svc = service({ drive, settings: async () => ({ ...defaultBackupSettings(), keepManual: 1 }) });
    await lock.acquire(clock);
    await svc.safetyCopy('admin1');
    await lock.release();
    clock = muscat('2026-10-30', '03:00');
    await svc.run('MANUAL', 'admin1');
    clock = muscat('2026-10-30', '04:00');
    await svc.run('MANUAL', 'admin1');
    expect(uploads).toHaveLength(2);
    expect((await svc.overview()).copies.map((c) => c.kind)).toEqual(['manual', 'safety']);
    clock = muscat('2026-11-06', '03:00');
    await svc.applyRetention();
    expect((await svc.overview()).copies.map((c) => c.kind)).toEqual(['manual']);
    expect(readdirSync(dir)).toHaveLength(1);
  });
});

describe('Delete a copy by hand (24 Dec 2026)', () => {
  const two = async (extra: Partial<BackupServiceDeps> = {}) => {
    const svc = service(extra);
    await svc.start('admin1');
    await svc.idle();
    clock = muscat('2026-10-30', '09:00');
    await svc.start('admin1');
    await svc.idle();
    return { svc, old: repo.rows[0]!, fresh: repo.rows[1]! };
  };

  it('removes the file and takes it off the list; the other copy stays', async () => {
    const { svc, old, fresh } = await two();
    expect(await svc.deleteCopy(old.id)).toMatchObject({ fileName: old.fileName, sizeBytes: 13, trigger: 'MANUAL' });
    expect(existsSync(join(dir, old.fileName!))).toBe(false);
    expect(existsSync(join(dir, fresh.fileName!))).toBe(true);
    expect((await svc.overview()).copies.map((c) => c.id)).toEqual([fresh.id]);
    expect(lock.held).toBe(false);
    expect(await svc.deleteCopy(old.id)).toBeNull();
    expect(await svc.deleteCopy('nope')).toBeNull();
  });

  it('never the only good copy (a damaged one doesn’t count, and can be deleted)', async () => {
    const { svc, old, fresh } = await two();
    Object.assign(repo.rows[0]!, { checkStatus: 'DAMAGED' });
    await expect(svc.deleteCopy(fresh.id)).rejects.toMatchObject({ status: 409, code: 'BACKUP_LAST_COPY' });
    expect(existsSync(join(dir, fresh.fileName!))).toBe(true);
    expect(await svc.deleteCopy(old.id)).not.toBeNull();
    expect(lock.held).toBe(false);
  });

  it('never the only copy that passed its check while the others were never checked', async () => {
    const { svc, old, fresh } = await two();
    Object.assign(repo.rows.find((r) => r.id === old.id)!, { checkStatus: null });
    Object.assign(repo.rows.find((r) => r.id === fresh.id)!, { checkStatus: 'OK' });
    await expect(svc.deleteCopy(fresh.id)).rejects.toMatchObject({ status: 409, code: 'BACKUP_LAST_CHECKED' });
    expect(existsSync(join(dir, fresh.fileName!))).toBe(true);
    Object.assign(repo.rows.find((r) => r.id === old.id)!, { checkStatus: 'OK' });
    expect(await svc.deleteCopy(fresh.id)).not.toBeNull();
  });

  it('a record that can’t be marked: the file stays', async () => {
    const { svc, old } = await two();
    const update = repo.update;
    repo.update = async () => { throw new Error('no connection'); };
    await expect(svc.deleteCopy(old.id)).rejects.toThrow('no connection');
    repo.update = update;
    expect(existsSync(join(dir, old.fileName!))).toBe(true);
    expect(lock.held).toBe(false);
  });

  it('waits its turn: refused while a backup or a restore holds the lock', async () => {
    const { svc, old } = await two();
    lock.held = true;
    await expect(svc.deleteCopy(old.id)).rejects.toMatchObject({ status: 409, code: 'BACKUP_RUNNING' });
    expect(existsSync(join(dir, old.fileName!))).toBe(true);
    expect(lock.held).toBe(true);
  });

  it('the newest copy deleted: last night’s isn’t made again, and no “no new copy” warning or email follows', async () => {
    const svc = service();
    await svc.runNightlyIfDue();
    await svc.idle();
    clock = muscat('2026-10-31', '02:05');
    await svc.runNightlyIfDue();
    await svc.idle();
    expect(archiveCalls).toBe(2);
    await svc.deleteCopy(repo.rows[1]!.id);
    clock = muscat('2026-10-31', '23:00');
    await svc.runNightlyIfDue();
    await svc.idle();
    expect(archiveCalls).toBe(2);
    expect((await svc.overview()).warning).toBeNull();
    expect(alerts).toEqual([]);
  });
});

describe('hourly and monthly copies (25 Dec 2026)', () => {
  const chosen = (change: Partial<BackupSettings>) => ({ settings: async () => ({ ...defaultBackupSettings(), ...change }) });
  const D = '2026-10-30';
  const pad = (n: number) => String(n).padStart(2, '0');

  it('every hour: a copy for each hour, over midnight; the newest ones and each day’s last are kept', async () => {
    const svc = service(chosen({ frequency: 'hourly', keepHourly: 3, keepDaily: 2, keepWeekly: 0 }));
    for (const [day, h] of [[D, 21], [D, 22], [D, 23], ['2026-10-31', 0], ['2026-10-31', 1]] as const) {
      for (const m of ['05', '15', '55']) {
        clock = muscat(day, `${pad(h)}:${m}`);
        expect(await svc.runNightlyIfDue()).toBe(m === '05');
      }
    }
    const o = await svc.overview();
    expect(o.copies.map((c) => [c.createdAt, c.kind])).toEqual([
      [muscat('2026-10-31', '01:05').toISOString(), 'nightly'],
      [muscat('2026-10-31', '00:05').toISOString(), 'hourly'],
      [muscat(D, '23:05').toISOString(), 'nightly'],
    ]);
    expect(o.nextRunAt).toBe(muscat('2026-10-31', '02:00').toISOString());
    expect(o.estimate).toEqual({ copies: 8, bytes: 8 * 13, freeBytes: null });
  });

  it('a hand-made copy still running at the full hour: that hour’s run is skipped, the next one is made', async () => {
    const svc = service(chosen({ frequency: 'hourly' }));
    let open!: () => void;
    gate = new Promise((r) => (open = r));
    clock = muscat(D, '09:55');
    await svc.start('admin1');
    clock = muscat(D, '10:05');
    expect(await svc.runNightlyIfDue()).toBe(false);
    open();
    await svc.idle();
    gate = null;
    clock = muscat(D, '10:15');
    expect(await svc.runNightlyIfDue()).toBe(false);
    clock = muscat(D, '11:05');
    expect(await svc.runNightlyIfDue()).toBe(true);
    expect(repo.rows.map((r) => r.trigger)).toEqual(['MANUAL', 'NIGHTLY']);
  });

  it('every hour, failing for a day and a half: told at the third failure and once more the next day, not every hour', async () => {
    archiveFails = new Error('boom');
    const svc = service(chosen({ frequency: 'hourly' }));
    const told: number[] = [];
    for (let i = 0; i < 36; i += 1) {
      clock = new Date(muscat(D, '09:05').getTime() + i * 60 * 60 * 1000);
      const n = alerts.length;
      expect(await svc.runNightlyIfDue()).toBe(true);
      if (alerts.length > n) told.push(i);
    }
    expect(told).toEqual([2, 15]); // 11:05, then 00:05
    expect(alerts[0]).toEqual({
      title: 'The automatic backup failed',
      message: 'The automatic backup failed: Something went wrong while making the copy (the server log has the details). At least 3 tries in a row have failed. The server keeps trying by itself. Open Admin → Backups and press "Back up now" once the problem is fixed.',
    });
    // An Arabic reader gets it in Arabic (only the menu path and names of buttons are translated words too).
    for (const text of [alerts[0]!.title, alerts[0]!.message]) expect(translateText(text, 'ar')).toMatch(/^فشل النسخ الاحتياطي التلقائي/);
    expect((await svc.overview()).warning).toBe('The automatic backup failed: Something went wrong while making the copy (the server log has the details).');
  });

  it('every hour with Google Drive full: told once a day, not every hour', async () => {
    const drive: BackupDrive = {
      state: async () => ({ configured: true, connected: true, stored: true, email: 'owner@example.com', connectedAt: null, problem: null }),
      upload: async () => Promise.reject(new Error('Google Drive is full.')),
      applyRetention: async () => undefined,
      plainError: (e) => (e as Error).message,
    };
    // One hourly copy kept: the copy before is still there when the next one is sent.
    const svc = service({ drive, ...chosen({ frequency: 'hourly', keepHourly: 1 }) });
    const told: string[] = [];
    for (const [day, h] of [[D, '21:05'], [D, '22:05'], [D, '23:05'], ['2026-10-31', '00:05'], ['2026-10-31', '01:05']] as const) {
      clock = muscat(day, h);
      const n = alerts.length;
      await svc.runNightlyIfDue();
      if (alerts.length > n) told.push(h);
    }
    expect(told).toEqual(['21:05', '00:05']);
    expect(alerts[0]).toEqual({
      title: 'The automatic backup was not sent to Google Drive',
      message: 'The automatic copy was made and is kept on the server, but it couldn’t be sent to Google Drive: Google Drive is full. Open Admin → Backups to check the Google Drive connection.',
    });
    expect(translateText(alerts[0]!.title, 'ar')).toMatch(/[ء-ي]/);
    expect(translateText(alerts[0]!.message, 'ar')).toMatch(/^أُنشئت النسخة التلقائية/);
  });

  it('every hour: no new copy for a day and a half is a warning, as with a copy a day; once a month it is not', async () => {
    const row = await repo.create({ trigger: 'NIGHTLY', localDate: '2026-10-27', startedAt: muscat('2026-10-27', '02:00'), requestedById: null });
    const fileName = 'mico360-tasks-backup-2026-10-27-0200-000001.tar.gz';
    writeFileSync(join(dir, fileName), 'x');
    await repo.update(row.id, { status: 'OK', finishedAt: muscat('2026-10-27', '02:00'), fileName, sizeBytes: 10 });
    lock.held = true; // nothing can be made meanwhile
    expect((await service(chosen({ frequency: 'hourly' })).overview()).warning).toMatch(/^No new copy has been made since 27 Oct 2026/);
    const monthly = service(chosen({ frequency: 'monthly', monthDay: 27 }));
    expect((await monthly.overview()).warning).toBeNull();
    await monthly.runNightlyIfDue();
    expect(alerts).toEqual([]);
    await service(chosen({ frequency: 'hourly' })).runNightlyIfDue();
    expect(alerts.map((a) => a.title)).toEqual(['No new backup copy since 27 Oct 2026']);
  });

  it('once a month: made on the day, not again that month — even after that copy was deleted by hand', async () => {
    const svc = service({ verifyCopy: async () => undefined, ...chosen({ frequency: 'monthly', monthDay: 30, hour: 2 }) });
    // (30 is past what the page allows; the rule itself only needs a day that is there.)
    clock = muscat(D, '01:55');
    await svc.run('MANUAL', 'admin1');
    // No automatic copy since 30 September: the one owed is made at once.
    expect(await svc.runNightlyIfDue()).toBe(true);
    clock = muscat(D, '02:05');
    expect(await svc.runNightlyIfDue()).toBe(true);
    const made = repo.rows.at(-1)!;
    clock = muscat(D, '03:05');
    expect(await svc.runNightlyIfDue()).toBe(false);
    await svc.deleteCopy(made.id);
    clock = muscat('2026-11-20', '09:00');
    expect(await svc.runNightlyIfDue()).toBe(false);
    clock = muscat('2026-11-30', '02:05');
    expect(await svc.runNightlyIfDue()).toBe(true);
  });

  it('a new copy that is damaged does not push out the last good one, on the server and in Google Drive', async () => {
    const asked: { bad?: string[]; monthly?: number; hourly?: number }[] = [];
    const drive: BackupDrive = {
      state: async () => ({ configured: true, connected: true, stored: true, email: 'owner@example.com', connectedAt: null, problem: null }),
      upload: async (f) => ({ fileId: `drive-${f.name}` }),
      applyRetention: async (o) => void asked.push(o),
      plainError: (e) => String(e),
    };
    let damaged = false;
    const verifyCopy = async () => {
      if (damaged) throw new BackupDamagedError('A table does not match its checksum.');
    };
    const svc = service({ drive, verifyCopy, ...chosen({ frequency: 'monthly', monthDay: 1, keepDaily: 1, keepWeekly: 0, keepMonthly: 0 }) });
    clock = muscat('2026-10-01', '02:05');
    await svc.runNightlyIfDue();
    damaged = true;
    clock = muscat('2026-11-01', '02:05');
    await svc.runNightlyIfDue();
    const o = await svc.overview();
    expect(o.copies.map((c) => c.check?.status)).toEqual(['DAMAGED', 'OK']);
    expect(asked[1]!.bad).toEqual([`drive-${o.copies[0]!.fileName}`]);
  });

  it('Google Drive is asked to keep the hourly and monthly numbers too', async () => {
    const asked: unknown[] = [];
    const drive: BackupDrive = {
      state: async () => ({ configured: true, connected: true, stored: true, email: 'owner@example.com', connectedAt: null, problem: null }),
      upload: async () => ({ fileId: 'f' }),
      applyRetention: async (o) => void asked.push(o),
      plainError: (e) => String(e),
      storage: async () => ({ usedBytes: 3, totalBytes: 15 }),
    };
    const svc = service({ drive, ...chosen({ frequency: 'hourly', keepHourly: 12, keepMonthly: 6 }) });
    await svc.run('MANUAL', 'admin1');
    expect(asked).toEqual([{ timeZone: 'Asia/Muscat', weekStart: 0, nightly: 7, weekly: 4, manual: 3, hourly: 12, monthly: 6 }]);
    expect((await svc.overview()).drive.storage).toEqual({ usedBytes: 3, totalBytes: 15 });
    // It can’t be read: the page simply doesn’t say.
    expect((await service({ drive: { ...drive, storage: async () => Promise.reject(new Error('away')) } }).overview()).drive.storage).toBeNull();
  });

  it('the settings changed from every hour to once a day: the hourly copies go with the next clean-up, each day’s last stays', async () => {
    const hourly = service(chosen({ frequency: 'hourly' }));
    for (let h = 3; h <= 8; h += 1) {
      clock = muscat(D, `${pad(h)}:05`);
      await hourly.runNightlyIfDue();
    }
    expect(readdirSync(dir)).toHaveLength(6);
    const daily = service();
    await daily.applyRetention();
    expect((await daily.overview()).copies.map((c) => c.createdAt)).toEqual([muscat(D, '08:05').toISOString()]);
  });
});
