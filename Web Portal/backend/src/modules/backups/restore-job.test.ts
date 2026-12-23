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
    let job!: ReturnType<typeof createRestoreJob>;
    job = createRestoreJob(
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

describe('the record on disk', () => {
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
