import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupDamagedError } from './backup-crypto';
import { BackupFailedError, RestoreError } from './backup-errors';
import { ASIDE_KEEP_MS, RESTORE_RESOLVED_FILE, RESTORE_STATE_FILE, STOPPED_BEFORE, STOPPED_DURING, createRestoreJob, createRestoreStateStore, type RestoreEntry, type RestoreJobDeps, type RestoreNotice } from './restore-job';

// Backup and recovery (23 Dec 2026): the restore's steps with stand-ins for every real part (no database, no files
// but the record itself). Every refusal, a failure at each step (→ rolled back), a rollback that fails (→ stuck), and
// a server that stopped at each step (→ undone at the next start).
type StepName = 'checkCopy' | 'makeSafetyCopy' | 'snapshot' | 'pause' | 'moveAside' | 'load' | 'afterLoad:restored' | 'putBack' | 'loadSafety' | 'afterLoad:rolled-back';

let dir: string;
let calls: string[];
let fail: Partial<Record<StepName, Error>>;
let notices: { notice: RestoreNotice; state: string; error: string | null }[];
let lockHeld: boolean;
let paused: boolean;
let free: number | null;
let clock: Date;
let copyCheck: 'OK' | 'DAMAGED' | 'KEY' | null;
/** Where the stand-in "data" is: today's, the copy's, half-loaded, or the safety backup's. */
let data: 'today' | 'copy' | 'partial' | 'safety';
let statesSeen: string[];

const COPY = { id: 'copy1', fileName: 'mico360-tasks-backup-2026-12-20-0200-abc123.tar.gz', path: '/backups/copy1', createdAt: new Date('2026-12-19T22:00:00Z') };
const ADMIN = { id: 'admin1', name: 'Hana Test' };

function deps(extra: Partial<RestoreJobDeps> = {}): RestoreJobDeps {
  const store = createRestoreStateStore(dir);
  const at = async (name: StepName) => {
    calls.push(name);
    statesSeen.push(`${name}@${store.read().current?.state ?? 'none'}`);
    if (fail[name]) throw fail[name];
  };
  return {
    store,
    lock: {
      acquire: async () => (lockHeld ? false : (lockHeld = true)),
      renew: async () => undefined,
      release: async () => void (lockHeld = false),
      isHeld: async () => lockHeld,
    },
    verifyPassword: async (userId, password) => userId === 'admin1' && password === 'right password',
    findCopy: async (id) => (id === 'copy1' ? { ...COPY, checkStatus: copyCheck } : null),
    checkCopy: async () => {
      await at('checkCopy');
      return { neededBytes: 1000 };
    },
    freeSpace: async () => free,
    safetyNeededBytes: async () => 500,
    makeSafetyCopy: async () => {
      await at('makeSafetyCopy');
      return { id: 'safety1', fileName: 'mico360-tasks-backup-2026-12-23-0900-saf001.tar.gz', path: '/backups/safety1' };
    },
    snapshot: async () => {
      await at('snapshot');
      return { copies: ['copy1', 'safety1'], maxTokenVersion: 4 };
    },
    pause: async () => {
      await at('pause');
      paused = true;
    },
    resume: async () => {
      calls.push('resume');
      paused = false;
    },
    planAside: (id) => [{ dir: '/data/uploads', aside: `/data/.restored-aside/${id}/uploads` }],
    moveAside: async () => at('moveAside'),
    putBack: async () => at('putBack'),
    removeAside: async (moved) => void calls.push(`removeAside:${moved.length}`),
    load: async (_path, onVerifying) => {
      data = 'partial';
      await at('load');
      onVerifying();
      statesSeen.push(`verify@${store.read().current?.state}`);
      data = 'copy';
    },
    loadSafety: async (path) => {
      calls.push(`safety:${path}`);
      await at('loadSafety');
      data = 'safety';
    },
    safetyPath: (name) => `/backups/${name}`,
    afterLoad: async (kind, carry) => {
      await at(`afterLoad:${kind}`);
      expect(carry).toEqual({ copies: ['copy1', 'safety1'], maxTokenVersion: 4 });
    },
    announce: async (notice, entry) => void notices.push({ notice, state: entry.state, error: entry.error }),
    now: () => clock,
    newId: () => 'restore1',
    ...extra,
  };
}

const confirm = { copyId: 'copy1', word: 'RESTORE', password: 'right password', by: ADMIN };
const record = () => JSON.parse(readFileSync(join(dir, RESTORE_STATE_FILE), 'utf8')) as { current: RestoreEntry | null; history: RestoreEntry[] };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mico-restore-job-'));
  calls = [];
  fail = {};
  notices = [];
  lockHeld = false;
  paused = false;
  free = 10_000;
  clock = new Date('2026-12-23T05:00:00Z');
  copyCheck = 'OK';
  data = 'today';
  statesSeen = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('a restore that works', () => {
  it('goes through every step in order, writes each one down before doing it, and ends with the copy’s data', async () => {
    const job = createRestoreJob(deps());
    const started = await job.start(confirm);
    expect(started).toMatchObject({ id: 'restore1', state: 'checking', copyFileName: COPY.fileName, copyCreatedAt: '2026-12-19T22:00:00.000Z', byName: 'Hana Test', finishedAt: null });
    await job.idle();
    expect(statesSeen).toEqual([
      'checkCopy@checking',
      'makeSafetyCopy@safety-backup',
      'snapshot@safety-backup',
      'pause@paused',
      'moveAside@paused',
      'load@restoring',
      'verify@verifying',
      'afterLoad:restored@verifying',
    ]);
    expect(calls.at(-1)).toBe('resume');
    expect(data).toBe('copy');
    expect(paused).toBe(false);
    expect(lockHeld).toBe(false);
    expect(job.status()).toEqual({
      current: null,
      history: [
        {
          id: 'restore1',
          scope: 'everything',
          files: null,
          copyId: 'copy1',
          copyFileName: COPY.fileName,
          copyCreatedAt: '2026-12-19T22:00:00.000Z',
          byName: 'Hana Test',
          startedAt: clock.toISOString(),
          finishedAt: clock.toISOString(),
          state: 'done',
          error: null,
          safetyFileName: 'mico360-tasks-backup-2026-12-23-0900-saf001.tar.gz',
          filesKeptAside: true,
        },
      ],
    });
    expect(job.publicStatus()).toEqual({ restoring: false, stuck: false });
    expect(job.active()).toBe(false);
  });

  it('tells the administrators when it starts and when it is done; the record keeps nothing untold', async () => {
    const job = createRestoreJob(deps());
    await job.start(confirm);
    await job.idle();
    expect(notices).toEqual([
      { notice: 'started', state: 'checking', error: null },
      { notice: 'done', state: 'done', error: null },
    ]);
    expect(record().history[0]).toMatchObject({ pendingNotice: null, carry: null, dbTouched: true });
  });

  it('a notice that can’t be sent is kept and sent at the next chance (never twice)', async () => {
    let down = true;
    const job = createRestoreJob(
      deps({
        announce: async (notice, entry) => {
          if (down) throw new Error('email is down');
          notices.push({ notice, state: entry.state, error: entry.error });
        },
      }),
    );
    await job.start(confirm);
    await job.idle();
    expect(notices).toEqual([]);
    expect(record().history[0]!.pendingNotice).toBe('done');
    down = false;
    await job.flushNotices();
    await job.flushNotices();
    expect(notices).toEqual([{ notice: 'done', state: 'done', error: null }]);
  });

  it('only whether a restore is under way is public — and only once the site is paused', async () => {
    const seen: unknown[] = [];
    const job: ReturnType<typeof createRestoreJob> = createRestoreJob(
      deps({
        checkCopy: async () => {
          seen.push(job.publicStatus());
          return { neededBytes: 1 };
        },
        moveAside: async () => void seen.push(job.publicStatus()),
      }),
    );
    await job.start(confirm);
    await job.idle();
    expect(seen).toEqual([
      { restoring: false, stuck: false },
      { restoring: true, stuck: false },
    ]);
    expect(Object.keys(job.publicStatus())).toEqual(['restoring', 'stuck']);
  });

  it('today’s files, moved aside, are removed 7 days after the restore — not before', async () => {
    const job = createRestoreJob(deps());
    await job.start(confirm);
    await job.idle();
    clock = new Date(clock.getTime() + ASIDE_KEEP_MS - 1000);
    expect(await job.sweepAside()).toBe(0);
    clock = new Date(clock.getTime() + 2000);
    expect(await job.sweepAside()).toBe(1);
    expect(calls.at(-1)).toBe('removeAside:1');
    expect(job.status().history[0]!.filesKeptAside).toBe(false);
    expect(await job.sweepAside()).toBe(0);
  });
});

describe('refused before anything starts', () => {
  const refused = async (input: Partial<typeof confirm>, extra: Partial<RestoreJobDeps> = {}) => {
    const job = createRestoreJob(deps(extra));
    const err = await job.start({ ...confirm, ...input }).then(
      () => null,
      (e: { status?: number; code?: string; message: string }) => e,
    );
    expect(calls).toEqual([]);
    expect(existsSync(join(dir, RESTORE_STATE_FILE))).toBe(false);
    expect(lockHeld).toBe(false);
    expect(job.active()).toBe(false);
    return err;
  };

  it.each([['restore'], ['RESTORE '], [' RESTORE'], ['Restore'], [''], ['DELETE'], ['RESTORE\n']])('the typed word must be RESTORE exactly (%j)', async (word) => {
    expect(await refused({ word })).toMatchObject({ status: 400, message: 'Type RESTORE in capital letters to confirm.' });
  });

  it('a wrong or missing password', async () => {
    expect(await refused({ password: 'wrong' })).toMatchObject({ status: 403, message: 'That is not your password. Nothing was changed.' });
    expect(await refused({ password: '' })).toMatchObject({ status: 403 });
    expect(await refused({ by: { id: 'someone-else', name: 'x' } })).toMatchObject({ status: 403 });
  });

  it('a copy that is no longer kept', async () => {
    expect(await refused({ copyId: 'gone' })).toMatchObject({ status: 404 });
  });

  it('a copy already found damaged, or locked with a different key', async () => {
    copyCheck = 'DAMAGED';
    expect(await refused({})).toMatchObject({ status: 409, code: 'BACKUP_DAMAGED' });
    copyCheck = 'KEY';
    expect(await refused({})).toMatchObject({ status: 409, code: 'BACKUP_KEY' });
  });

  it('a backup being made right now', async () => {
    lockHeld = true;
    const job = createRestoreJob(deps());
    await expect(job.start(confirm)).rejects.toMatchObject({ status: 409, code: 'BACKUP_RUNNING' });
    expect(calls).toEqual([]);
    expect(job.active()).toBe(false);
    lockHeld = false;
  });

  it('another restore under way — also two presses at the same moment', async () => {
    let open!: () => void;
    const wait = new Promise<void>((r) => (open = r));
    const job = createRestoreJob(deps({ checkCopy: async () => wait.then(() => ({ neededBytes: 1 })) }));
    const [a, b] = await Promise.allSettled([job.start(confirm), job.start(confirm)]);
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
    await expect(job.start(confirm)).rejects.toMatchObject({ status: 409, code: 'RESTORE_RUNNING' });
    expect(job.active()).toBe(true);
    open();
    await job.idle();
    expect(job.status().history).toHaveLength(1);
  });
});

describe('refused while checking (nothing was changed)', () => {
  const run = async (extra: Partial<RestoreJobDeps> = {}) => {
    const job = createRestoreJob(deps(extra));
    await job.start(confirm);
    await job.idle();
    expect(calls).not.toContain('pause');
    expect(calls).not.toContain('load');
    expect(calls).not.toContain('resume');
    expect(data).toBe('today');
    expect(lockHeld).toBe(false);
    expect(job.active()).toBe(false);
    return job.status().history[0]!;
  };

  it('a damaged copy', async () => {
    fail.checkCopy = new BackupDamagedError('This backup file is damaged or incomplete.');
    expect(await run()).toMatchObject({ state: 'refused', error: 'This backup file is damaged or incomplete.', safetyFileName: null });
    expect(notices.map((n) => n.notice)).toEqual(['started', 'refused']);
  });

  it('a copy locked with a different key', async () => {
    fail.checkCopy = new RestoreError('The backup key does not open this copy.', 'key');
    expect(await run()).toMatchObject({ state: 'refused', error: 'The backup key does not open this copy.' });
  });

  it('a copy made by a newer version', async () => {
    fail.checkCopy = new RestoreError('This copy was made by a newer version of MICO360 Tasks (9.9.9). Update the app, then restore.');
    expect(await run()).toMatchObject({ state: 'refused', error: expect.stringContaining('newer version') });
  });

  it('not enough free disk space for the copy and the safety backup', async () => {
    free = 1499;
    expect(await run()).toMatchObject({ state: 'refused', error: 'There isn’t enough free disk space for a restore: it needs about 1.5 KB and 1.5 KB are free.' });
    expect(calls).toEqual(['checkCopy']);
  });

  it('just enough space, or space that can’t be told, goes on', async () => {
    free = 1500;
    let n = 0;
    const job = createRestoreJob(deps({ newId: () => `restore${(n += 1)}` }));
    await job.start(confirm);
    await job.idle();
    expect(job.status().history[0]!.state).toBe('done');
    free = null;
    await job.start(confirm);
    await job.idle();
    expect(job.status().history.map((h) => h.state)).toEqual(['done', 'done']);
  });

  it('the safety backup can’t be made: the restore stops there', async () => {
    fail.makeSafetyCopy = new BackupFailedError('The server’s disk is full.');
    expect(await run()).toMatchObject({ state: 'refused', error: 'The server’s disk is full.' });
    expect(calls).toEqual(['checkCopy', 'makeSafetyCopy']);
  });

  it('what must outlive the database can’t be read: the restore stops there', async () => {
    fail.snapshot = new Error('boom');
    expect(await run()).toMatchObject({ state: 'refused' });
  });
});

describe('a failure after the site paused is rolled back to the safety backup', () => {
  const run = async () => {
    const job = createRestoreJob(deps());
    await job.start(confirm);
    await job.idle();
    return job;
  };

  it('pausing fails: the folders (never moved) are left, the database is not loaded again, the site opens', async () => {
    fail.pause = new Error('could not pause');
    const job = await run();
    expect(calls).toEqual(['checkCopy', 'makeSafetyCopy', 'snapshot', 'pause', 'putBack', 'resume']);
    expect(job.status().history[0]).toMatchObject({ state: 'rolled-back', error: 'Something went wrong during the restore (the server log has the details).' });
    expect(data).toBe('today');
  });

  it('moving today’s files aside fails: they are put back; the database was never touched, so it is not loaded', async () => {
    fail.moveAside = Object.assign(new Error('EPERM'), { code: 'EPERM' });
    const job = await run();
    expect(calls).toEqual(['checkCopy', 'makeSafetyCopy', 'snapshot', 'pause', 'moveAside', 'putBack', 'resume']);
    expect(job.status().history[0]!.state).toBe('rolled-back');
    expect(record().history[0]!.dbTouched).toBe(false);
    expect(paused).toBe(false);
  });

  it('loading the copy fails half way: files back, the safety backup loaded, copies listed again, the site opens', async () => {
    fail.load = new RestoreError('The restored data does not match the copy:\n- tasks: 3 rows instead of 4');
    const job = await run();
    expect(calls.slice(5)).toEqual(['load', 'putBack', 'safety:/backups/mico360-tasks-backup-2026-12-23-0900-saf001.tar.gz', 'loadSafety', 'afterLoad:rolled-back', 'resume']);
    expect(statesSeen.slice(-3)).toEqual(['putBack@rolling-back', 'loadSafety@rolling-back', 'afterLoad:rolled-back@rolling-back']);
    expect(data).toBe('safety');
    expect(job.status().history[0]).toMatchObject({ state: 'rolled-back', error: 'The restored data does not match the copy:\n- tasks: 3 rows instead of 4', filesKeptAside: false });
    expect(notices.map((n) => n.notice)).toEqual(['started', 'rolled-back']);
    expect(paused).toBe(false);
    expect(lockHeld).toBe(false);
    expect(job.publicStatus()).toEqual({ restoring: false, stuck: false });
  });

  it('the step after loading (signing everyone out) fails: rolled back as well — nobody is left signed in to old data', async () => {
    fail['afterLoad:restored'] = new Error('boom');
    const job = await run();
    expect(data).toBe('safety');
    expect(job.status().history[0]!.state).toBe('rolled-back');
  });
});

describe('a rollback that fails leaves the site paused (stuck)', () => {
  it.each([['putBack'], ['loadSafety'], ['afterLoad:rolled-back']] as const)('when %s fails', async (stepName) => {
    fail.load = new RestoreError('The copy could not be loaded.');
    fail[stepName] = new RestoreError('The disk is not answering.');
    const job = createRestoreJob(deps());
    await job.start(confirm);
    await job.idle();
    expect(calls).not.toContain('resume');
    expect(paused).toBe(true);
    expect(job.status().current).toMatchObject({ state: 'stuck', error: 'The copy could not be loaded. Putting the safety backup back failed as well: The disk is not answering.' });
    expect(job.status().history).toEqual([]);
    expect(job.publicStatus()).toEqual({ restoring: true, stuck: true });
    expect(notices.map((n) => n.notice)).toEqual(['started', 'stuck']);
    expect(job.active()).toBe(true);
    await expect(job.start(confirm)).rejects.toMatchObject({ status: 409, code: 'RESTORE_RUNNING', message: expect.stringContaining('paused') });
  });
});

describe('the server stopped part-way: undone at the next start', () => {
  /** Runs a restore that "dies" (throws out of the process, as far as the record knows) at a step. */
  async function dieAt(stepName: StepName | 'verifying'): Promise<void> {
    const store = createRestoreStateStore(dir);
    const dead = new Error('the process died');
    const job = createRestoreJob(
      deps({
        ...(stepName === 'verifying'
          ? {
              load: async (_p, onVerifying) => {
                onVerifying();
                throw dead;
              },
            }
          : {}),
        // A dead process does none of this:
        putBack: async () => Promise.reject(dead),
        resume: async () => Promise.reject(dead),
        announce: undefined,
      }),
    );
    if (stepName !== 'verifying') fail[stepName] = dead;
    await job.start(confirm);
    await job.idle();
    // What a dead process leaves: the record as last written before the step, the lock and pause gone with it.
    const left = store.read();
    const entry = (left.current ?? left.history[0])!;
    const state = { checkCopy: 'checking', makeSafetyCopy: 'safety-backup', pause: 'paused', moveAside: 'paused', load: 'restoring', verifying: 'verifying' }[stepName as string] as RestoreEntry['state'];
    store.write({ version: 1, current: { ...entry, state, finishedAt: null, error: null, pendingNotice: null, carry: state === 'checking' || state === 'safety-backup' ? null : { copies: ['copy1', 'safety1'], maxTokenVersion: 4 } }, history: [] });
    calls = [];
    fail = {};
    notices = [];
    lockHeld = false;
    paused = false;
    statesSeen = [];
  }

  it('nothing to undo: an empty record, or a restore that ended', async () => {
    expect(await createRestoreJob(deps()).recover()).toBe('nothing');
    const job = createRestoreJob(deps());
    await job.start(confirm);
    await job.idle();
    calls = [];
    expect(await createRestoreJob(deps()).recover()).toBe('nothing');
    expect(calls).toEqual([]);
  });

  it.each([['checkCopy'], ['makeSafetyCopy']] as const)('stopped before the pause (%s): nothing was changed, it is only written down', async (stepName) => {
    await dieAt(stepName);
    const job = createRestoreJob(deps());
    expect(await job.recover()).toBe('closed');
    expect(calls).toEqual([]);
    expect(paused).toBe(false);
    expect(job.status()).toMatchObject({ current: null, history: [{ state: 'refused', error: STOPPED_BEFORE }] });
    await job.flushNotices();
    expect(notices).toEqual([{ notice: 'refused', state: 'refused', error: STOPPED_BEFORE }]);
  });

  it.each([['pause'], ['moveAside']] as const)('stopped while paused, before the database was touched (%s): the folders are put back, nothing is loaded', async (stepName) => {
    await dieAt(stepName);
    const job = createRestoreJob(deps());
    expect(await job.recover()).toBe('rolled-back');
    expect(calls).toEqual(['pause', 'putBack', 'resume']);
    expect(job.status().history[0]).toMatchObject({ state: 'rolled-back', error: STOPPED_DURING });
    expect(paused).toBe(false);
    expect(lockHeld).toBe(false);
  });

  it.each([['load'], ['verifying']] as const)('stopped while the data was being replaced (%s): paused first, then the safety backup is loaded', async (stepName) => {
    await dieAt(stepName);
    const job = createRestoreJob(deps());
    expect(job.publicStatus()).toEqual({ restoring: true, stuck: false });
    expect(await job.recover()).toBe('rolled-back');
    expect(calls).toEqual(['pause', 'putBack', 'safety:/backups/mico360-tasks-backup-2026-12-23-0900-saf001.tar.gz', 'loadSafety', 'afterLoad:rolled-back', 'resume']);
    expect(data).toBe('safety');
    expect(job.status()).toMatchObject({ current: null, history: [{ state: 'rolled-back', error: STOPPED_DURING }] });
    await job.flushNotices();
    expect(notices.map((n) => n.notice)).toEqual(['rolled-back']);
  });

  it('before the server is fully up there is nobody to tell: the notice waits in the record', async () => {
    await dieAt('load');
    expect(await createRestoreJob(deps({ announce: undefined })).recover()).toBe('rolled-back');
    expect(record().history[0]!.pendingNotice).toBe('rolled-back');
    await createRestoreJob(deps()).flushNotices();
    expect(notices.map((n) => n.notice)).toEqual(['rolled-back']);
  });

  it('the rollback fails again at start: still stuck, still paused', async () => {
    await dieAt('load');
    fail.loadSafety = new RestoreError('The safety backup can’t be read.');
    const job = createRestoreJob(deps());
    expect(await job.recover()).toBe('stuck');
    expect(paused).toBe(true);
    expect(calls).not.toContain('resume');
    expect(job.publicStatus()).toEqual({ restoring: true, stuck: true });
    // …and the next start tries once more, and works when the cause is gone.
    fail = {};
    const next = createRestoreJob(deps());
    expect(await next.recover()).toBe('rolled-back');
    expect(paused).toBe(false);
    expect(next.status().history[0]!.state).toBe('rolled-back');
  });

  it('a stuck restore fixed by hand (the restore-resolved file): closed without touching anything, the site opens', async () => {
    await dieAt('load');
    fail.loadSafety = new RestoreError('The safety backup can’t be read.');
    await createRestoreJob(deps()).recover();
    calls = [];
    paused = false; // a new process
    writeFileSync(join(dir, RESTORE_RESOLVED_FILE), '');
    const job = createRestoreJob(deps());
    expect(await job.recover()).toBe('resolved');
    expect(calls).toEqual([]);
    expect(paused).toBe(false);
    expect(existsSync(join(dir, RESTORE_RESOLVED_FILE))).toBe(false);
    expect(job.status()).toMatchObject({ current: null, history: [{ state: 'stuck', error: expect.stringContaining('fixed by hand') }] });
    expect(job.active()).toBe(false);
  });

  it('the marker file does nothing for a restore that is not stuck', async () => {
    await dieAt('load');
    writeFileSync(join(dir, RESTORE_RESOLVED_FILE), '');
    expect(await createRestoreJob(deps()).recover()).toBe('rolled-back');
  });
});

// ── Part 2 (25 Dec 2026): only part of a copy ──
type FileStep = 'prepare' | 'apply' | 'undo' | 'clear' | 'asideOf';
const PLAN = { folders: [{ root: 'files', dir: '/data/uploads', aside: '/data/.restored-aside/restore1/uploads', staging: '/data/.restored-aside/restore1/.new/files' }], items: [{ entry: 'files/a.pdf', size: 3, sha256: 'x' }, { entry: 'files/b.png', size: 4, sha256: 'y' }], same: 1, names: ['Contoso drawing.pdf'] };
const CHOSEN = ['files/a.pdf', 'files/b.png', 'files/c.txt'];
let fileFail: Partial<Record<FileStep, Error>>;
function fileParts(): NonNullable<RestoreJobDeps['files']> {
  const at = (name: FileStep, note = '') => {
    calls.push(`files.${name}${note}`);
    statesSeen.push(`${name}@${createRestoreStateStore(dir).read().current?.state ?? 'none'}`);
    if (fileFail[name]) throw fileFail[name];
  };
  return {
    prepare: async (_path, chosen) => {
      at('prepare', `:${chosen.length}`);
      return PLAN;
    },
    apply: async (_plan, onVerifying) => {
      at('apply');
      onVerifying();
      return { added: 1, replaced: 1, same: 0 };
    },
    undo: async (plan) => at('undo', `:${plan.items.length}`),
    clear: async (_folders, _id, opts) => at('clear', opts?.aside ? ':aside' : ''),
    asideOf: async () => {
      at('asideOf');
      return [{ dir: '/data/uploads', aside: '/data/.restored-aside/restore1/uploads' }];
    },
  };
}
beforeEach(() => (fileFail = {}));

describe('only the database', () => {
  const database = { ...confirm, scope: 'database' as const };

  it('the same steps, safety backup and sign-out as everything — but no folder is planned, moved or put back', async () => {
    const loads: unknown[] = [];
    const real = deps();
    const job = createRestoreJob(deps({ load: async (path, onVerifying, opts) => (loads.push(opts), real.load(path, onVerifying)) }));
    expect(await job.start(database)).toMatchObject({ scope: 'database', files: null });
    await job.idle();
    expect(calls).toEqual(['checkCopy', 'makeSafetyCopy', 'snapshot', 'pause', 'load', 'afterLoad:restored', 'resume']);
    expect(loads).toEqual([{ databaseOnly: true }]);
    expect(data).toBe('copy');
    expect(job.status().history[0]).toMatchObject({ state: 'done', scope: 'database', filesKeptAside: false });
    expect(notices.map((n) => n.notice)).toEqual(['started', 'done']);
  });

  it('everything is loaded without that option, as before', async () => {
    const loads: number[] = [];
    const real = deps();
    const job = createRestoreJob(deps({ load: async (...args) => (loads.push(args.length), real.load(args[0], args[1])) }));
    await job.start(confirm);
    await job.idle();
    expect(loads).toEqual([2]);
    expect(calls).toContain('moveAside');
  });

  it('asks for the room of the database (and the safety backup), not of the files', async () => {
    free = 700;
    const job = createRestoreJob(deps({ checkCopy: async () => ({ neededBytes: 1000, databaseBytes: 200 }) }));
    await job.start(database);
    await job.idle();
    expect(job.status().history[0]!.state).toBe('done');
    free = 699;
    await job.start(database);
    await job.idle();
    expect(job.status().history[0]!.state).toBe('refused');
  });

  it('a failure loads the safety backup and touches no folder', async () => {
    fail.load = new RestoreError('The copy could not be loaded.');
    const job = createRestoreJob(deps());
    await job.start(database);
    await job.idle();
    expect(calls).not.toContain('putBack');
    expect(data).toBe('safety');
    expect(job.status().history[0]).toMatchObject({ state: 'rolled-back', scope: 'database' });
    expect(paused).toBe(false);
  });

  it('a server that stopped half-way: only the safety backup is loaded at the next start', async () => {
    let reached!: () => void;
    const loading = new Promise<void>((r) => (reached = r));
    const dead = createRestoreJob(deps({ heartbeatMs: 60_000, load: async () => (reached(), new Promise(() => undefined)) }));
    await dead.start(database);
    await loading;
    expect(record().current).toMatchObject({ scope: 'database', state: 'restoring', aside: [], dbTouched: true });
    calls = [];
    const next = createRestoreJob(deps());
    expect(next.publicStatus()).toEqual({ restoring: true, stuck: false });
    expect(await next.recover()).toBe('rolled-back');
    expect(calls).toEqual(['pause', 'safety:/backups/mico360-tasks-backup-2026-12-23-0900-saf001.tar.gz', 'loadSafety', 'afterLoad:rolled-back', 'resume']);
  });
});

describe('only chosen files', () => {
  const files = { ...confirm, scope: 'files' as const, files: CHOSEN };
  const run = async () => {
    const job = createRestoreJob(deps({ files: fileParts() }));
    await job.start(files);
    await job.idle();
    // Whatever happens: the site is never paused, the database never read or changed, nothing stays locked.
    for (const c of ['pause', 'resume', 'checkCopy', 'makeSafetyCopy', 'load', 'loadSafety', 'moveAside', 'putBack', 'afterLoad:restored']) expect(calls).not.toContain(c);
    expect(data).toBe('today');
    expect(lockHeld).toBe(false);
    expect(job.active()).toBe(false);
    return job;
  };

  it('puts them back, says what it did, and keeps no list of files in the history', async () => {
    const job = await run();
    expect(statesSeen).toEqual(['prepare@checking', 'apply@restoring', 'asideOf@verifying', 'clear@none']);
    expect(job.status().history[0]).toMatchObject({ state: 'done', scope: 'files', files: { chosen: 3, added: 1, replaced: 1, same: 1, names: ['Contoso drawing.pdf'] }, filesKeptAside: true, safetyFileName: null });
    expect(record().history[0]!.files!.plan).toBeNull();
    expect(notices.map((n) => n.notice)).toEqual(['done']); // nothing pauses, so "started" isn't sent
    clock = new Date(clock.getTime() + ASIDE_KEEP_MS + 1);
    expect(await job.sweepAside()).toBe(1);
    expect(calls.at(-1)).toBe('removeAside:1');
  });

  it('while it runs the site is not "being restored", but no backup or second restore can start', async () => {
    let seen: unknown;
    const parts = fileParts();
    const job: ReturnType<typeof createRestoreJob> = createRestoreJob(
      deps({
        files: {
          ...parts,
          apply: async (p, v) => {
            seen = [job.publicStatus(), job.active(), lockHeld, await job.start(confirm).then(() => 'started', (e: { code: string }) => e.code)];
            return parts.apply(p, v);
          },
        },
      }),
    );
    await job.start(files);
    await job.idle();
    expect(seen).toEqual([{ restoring: false, stuck: false }, true, true, 'RESTORE_RUNNING']);
  });

  it('a copy or a file that can’t be used: refused, nothing changed, the temporary files removed', async () => {
    fileFail.prepare = new RestoreError('One of the chosen files is not in this copy.');
    const job = await run();
    expect(calls).toEqual(['files.prepare:3', 'files.clear']);
    expect(job.status().history[0]).toMatchObject({ state: 'refused', error: 'One of the chosen files is not in this copy.' });
    expect(notices.map((n) => n.notice)).toEqual(['refused']);
  });

  it('a failure while the files are put back is undone', async () => {
    fileFail.apply = Object.assign(new Error('full'), { code: 'ENOSPC' });
    const job = await run();
    expect(calls).toEqual(['files.prepare:3', 'files.apply', 'files.undo:2', 'files.clear:aside']);
    expect(statesSeen.slice(-2)).toEqual(['undo@rolling-back', 'clear@none']); // the temporary files go only after it is written down
    expect(job.status().history[0]).toMatchObject({ state: 'rolled-back', error: 'The server’s disk is full.', filesKeptAside: false });
  });

  it('when that can’t be undone either: "failed" — the site is never left paused — and today’s versions are kept', async () => {
    fileFail.apply = new RestoreError('The disk failed.');
    fileFail.undo = new RestoreError('These files could not be put back as they were: a.pdf');
    const job = await run();
    expect(job.status().history[0]).toMatchObject({ state: 'failed', error: 'The disk failed. These files could not be put back as they were: a.pdf', filesKeptAside: true });
    expect(job.publicStatus()).toEqual({ restoring: false, stuck: false });
    expect(notices.map((n) => n.notice)).toEqual(['failed']);
    expect(calls).not.toContain('files.clear:aside');
    clock = new Date(clock.getTime() + ASIDE_KEEP_MS + 1);
    expect(await job.sweepAside()).toBe(1);
  });

  it.each(['restoring', 'verifying'] as const)('a server that stopped (%s): undone at the next start, without pausing the site', async (state) => {
    let reached!: () => void;
    const there = new Promise<void>((r) => (reached = r));
    const dead = createRestoreJob(deps({ heartbeatMs: 60_000, files: { ...fileParts(), apply: async (_p, onVerifying) => (state === 'verifying' && onVerifying(), reached(), new Promise(() => undefined)) } }));
    await dead.start(files);
    await there;
    // An older version that starts on this record must find no folder to swap and no database to load.
    expect(record().current).toMatchObject({ scope: 'files', state, aside: [], dbTouched: false });
    calls = [];
    const next = createRestoreJob(deps({ files: fileParts() }));
    expect(next.publicStatus()).toEqual({ restoring: false, stuck: false });
    expect(await next.recover()).toBe('rolled-back');
    expect(calls).toEqual(['files.undo:2', 'files.clear:aside']);
    expect(next.status().history[0]).toMatchObject({ state: 'rolled-back', error: STOPPED_DURING, scope: 'files' });
  });

  it('a server that stopped while the copy was checked: closed, the temporary files removed', async () => {
    let reached!: () => void;
    const there = new Promise<void>((r) => (reached = r));
    await createRestoreJob(deps({ heartbeatMs: 60_000, files: { ...fileParts(), prepare: async () => (reached(), new Promise(() => undefined)) } })).start(files);
    await there;
    calls = [];
    const next = createRestoreJob(deps({ files: fileParts() }));
    expect(await next.recover()).toBe('closed');
    expect(calls).toEqual(['files.clear']);
    expect(next.status().history[0]).toMatchObject({ state: 'refused', error: STOPPED_BEFORE });
  });

  it.each([['restoring', 'rolled-back', ['files.undo:2']], ['checking', 'closed', ['files.clear']]] as const)('a full disk at the next start (%s): the site opens all the same, and the record is closed at a later start', async (state, result, done) => {
    let reached!: () => void;
    const there = new Promise<void>((r) => (reached = r));
    const never = () => (reached(), new Promise<never>(() => undefined));
    await createRestoreJob(deps({ heartbeatMs: 60_000, files: { ...fileParts(), ...(state === 'checking' ? { prepare: never } : { apply: never }) } })).start(files);
    await there;
    calls = [];
    const store = createRestoreStateStore(dir);
    const full = { ...store, read: () => store.read(), write: () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); } };
    const next = createRestoreJob(deps({ store: full, files: fileParts() }));
    expect(await next.recover()).toBe(result); // never thrown: the server would start only the paused site
    expect(calls).toEqual(done);
    expect(next.publicStatus()).toEqual({ restoring: false, stuck: false });
    const later = createRestoreJob(deps({ files: fileParts() }));
    expect(await later.recover()).toBe(result);
    expect(later.status().current).toBeNull();
    expect(later.active()).toBe(false);
  });

  it('more than 50 restores in a week: one whose files are still set aside is not forgotten, so they are removed in time', async () => {
    let n = 0;
    for (let i = 0; i < 53; i += 1) {
      const job = createRestoreJob(deps({ files: fileParts(), newId: () => `r${(n += 1)}` }));
      if (i === 1) fileFail.prepare = new RestoreError('Refused.'); // after the first: nothing set aside, may be dropped
      await job.start(files);
      await job.idle();
    }
    expect(record().history).toHaveLength(51);
    expect(record().history.at(-1)).toMatchObject({ id: 'r1', state: 'done' });
    clock = new Date(clock.getTime() + ASIDE_KEEP_MS + 1);
    expect(await createRestoreJob(deps({ files: fileParts() })).sweepAside()).toBe(1);
  });

  it('the nightly clean-up also removes temporary files a stopped server left behind', async () => {
    fileFail.clear = new Error('the server stopped here');
    const job = await run();
    expect(job.status().history[0]!.state).toBe('done');
    fileFail = {};
    calls = [];
    expect(await job.sweepAside()).toBe(0);
    expect(calls).toEqual(['files.clear']); // never the files set aside before the 7 days are over
  });

  it('refused at once: no files, too many, files without "only chosen files" (never a whole restore), a wrong word or password', async () => {
    const job = createRestoreJob(deps({ files: fileParts() }));
    const refusal = (input: object) => job.start({ ...files, ...input }).then(() => 'started', (e: { status: number }) => e.status);
    expect(await refusal({ files: [] })).toBe(400);
    expect(await refusal({ files: undefined })).toBe(400);
    expect(await refusal({ files: Array.from({ length: 501 }, (_, i) => `files/${i}`) })).toBe(400);
    expect(await refusal({ scope: undefined })).toBe(400);
    expect(await refusal({ scope: 'everything' })).toBe(400);
    expect(await refusal({ scope: 'database' })).toBe(400);
    expect(await refusal({ word: 'restore' })).toBe(400);
    expect(await refusal({ password: 'wrong' })).toBe(403);
    copyCheck = 'DAMAGED';
    expect(await refusal({})).toBe(409);
    expect(calls).toEqual([]);
    expect(existsSync(join(dir, RESTORE_STATE_FILE))).toBe(false);
    expect(job.active()).toBe(false);
  });
});

describe('the record on disk', () => {
  it('a record from before part 2 (no scope) reads, and an unfinished one is undone as a whole restore', async () => {
    const old = { id: 'old', copyId: 'copy1', copyFileName: COPY.fileName, copyCreatedAt: '2026-12-19T22:00:00.000Z', byId: 'admin1', byName: 'Hana Test', startedAt: clock.toISOString(), finishedAt: null, state: 'restoring', error: null, safety: { id: 's', fileName: 'mico360-tasks-backup-2026-12-23-0900-saf001.tar.gz' }, aside: [{ dir: '/data/uploads', aside: '/data/.restored-aside/old/uploads' }], asideRemovedAt: null, dbTouched: true, carry: { copies: ['copy1', 'safety1'], maxTokenVersion: 4 }, pendingNotice: null };
    writeFileSync(join(dir, RESTORE_STATE_FILE), JSON.stringify({ version: 1, current: old, history: [{ ...old, id: 'older', state: 'done', finishedAt: clock.toISOString() }] }));
    const job = createRestoreJob(deps({ files: fileParts() }));
    expect(job.status()).toMatchObject({ current: { scope: 'everything', files: null }, history: [{ scope: 'everything', filesKeptAside: true }] });
    expect(await job.recover()).toBe('rolled-back');
    expect(calls).toEqual(['pause', 'putBack', 'safety:/backups/mico360-tasks-backup-2026-12-23-0900-saf001.tar.gz', 'loadSafety', 'afterLoad:rolled-back', 'resume']);
  });

  it('a record cut short while it was written reads as the last whole one', () => {
    const store = createRestoreStateStore(dir);
    expect(store.read()).toEqual({ version: 1, current: null, history: [] });
    store.write({ version: 1, current: null, history: [{ id: 'a' } as RestoreEntry] });
    writeFileSync(join(dir, `${RESTORE_STATE_FILE}.new`), '{"version":1,"curr');
    expect(store.read().history).toHaveLength(1);
    writeFileSync(join(dir, RESTORE_STATE_FILE), 'not json');
    expect(store.read()).toEqual({ version: 1, current: null, history: [] });
  });

  it('keeps the newest 50 restores', async () => {
    const store = createRestoreStateStore(dir);
    store.write({ version: 1, current: null, history: Array.from({ length: 50 }, (_, i) => ({ id: `old${i}`, state: 'done', aside: [] }) as unknown as RestoreEntry) });
    const job = createRestoreJob(deps());
    await job.start(confirm);
    await job.idle();
    const history = store.read().history;
    expect(history).toHaveLength(50);
    expect(history[0]!.id).toBe('restore1');
    expect(history.at(-1)!.id).toBe('old48');
  });
});
