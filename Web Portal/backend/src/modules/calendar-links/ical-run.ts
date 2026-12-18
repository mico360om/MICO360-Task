import fs from 'node:fs';
import path from 'node:path';
import { Worker, type ResourceLimits, type WorkerOptions } from 'node:worker_threads';
import { IcalBusy, IcalError, IcalTooBig, type ParsedEvent } from './ical-parse';

/**
 * Calendar integration (review, 18 Dec 2026): parse a pasted calendar in a worker thread with a hard time limit (5 s
 * by default, counted from the moment the worker is running). Past the limit — or past its memory — the worker is
 * stopped and the calendar counts as too big; a file that isn't a calendar throws IcalError, as parseIcal does.
 *
 * Re-review (18 Dec 2026): a worker costs real memory, so the server runs at most 2 at once. Others wait a few
 * seconds in a short queue; when the queue is full or the wait runs out the answer is IcalBusy ("try again shortly"),
 * never a problem with the calendar. Each worker is kept small (PARSE_LIMITS).
 *
 * Third review (18 Dec 2026): one of the 2 readers is kept for the sweep (people share the other), and a waiting sweep
 * read goes before waiting people, so a few accounts testing slow calendars can't hold up everyone's refresh. A slot
 * can be taken before the download (the sweep does) and given back unused.
 *
 * The built server runs ical-worker.js; a development server or a test (TypeScript sources) runs ical-worker.ts
 * through tsx.
 */
export const PARSE_TIME_LIMIT_MS = 5000;
export const PARSE_WORKERS = 2;
export const PARSE_QUEUE_WAIT_MS = 8000;
export const PARSE_MAX_QUEUED = 6;
/** A worker that hasn't started within this long is given up (the server is too busy): IcalBusy. */
const START_LIMIT_MS = 15_000;
export const PARSE_LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 };

export interface ParseRequest {
  from: Date;
  to: Date;
  defaultTimeZone: string;
  now?: Date;
}

export type ReaderKind = 'sweep' | 'person';

export interface ParsePoolOptions {
  size?: number;
  queueWaitMs?: number;
  maxQueued?: number;
  resourceLimits?: ResourceLimits;
  /** Starts a worker (tests give one that fails). */
  startWorker?: (file: string, options: WorkerOptions) => Worker;
}

/** A reader slot: parse one calendar with it (the slot is freed after), or give it back unused. */
export interface ParseSlot {
  parse(text: string, req: ParseRequest, timeoutMs?: number): Promise<ParsedEvent[]>;
  release(): void;
}

function workerFile(): { file: string; execArgv?: string[] } {
  const js = path.join(__dirname, 'ical-worker.js');
  if (fs.existsSync(js)) return { file: js };
  const keep = process.execArgv.filter((a) => !a.startsWith('--inspect'));
  return { file: path.join(__dirname, 'ical-worker.ts'), execArgv: keep.some((a) => a.includes('tsx')) ? keep : [...keep, '--import', 'tsx'] };
}

/** One worker, one calendar. `done` runs once the worker has fully stopped (or never started). */
function runWorker(startWorker: NonNullable<ParsePoolOptions['startWorker']>, text: string, req: ParseRequest, timeoutMs: number, limits: ResourceLimits, done: () => void): Promise<ParsedEvent[]> {
  const { file, execArgv } = workerFile();
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = startWorker(file, {
        workerData: { text, from: req.from.getTime(), to: req.to.getTime(), now: (req.now ?? new Date()).getTime(), defaultTimeZone: req.defaultTimeZone },
        ...(execArgv ? { execArgv } : {}),
        resourceLimits: limits,
      });
    } catch {
      // Couldn't start one (out of threads or memory): the slot goes back, and the answer is "try again shortly".
      done();
      reject(new IcalBusy());
      return;
    }
    let finished = false;
    let timer = setTimeout(() => finish(() => reject(new IcalBusy())), START_LIMIT_MS);
    function finish(fn: () => void) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.terminate().catch(() => undefined).finally(done);
      fn();
    }
    worker.once('online', () => {
      clearTimeout(timer);
      if (!finished) timer = setTimeout(() => finish(() => reject(new IcalTooBig())), timeoutMs);
    });
    worker.once('message', (m: { ok: true; events: ParsedEvent[] } | { ok: false; code: 'NOT_ICAL' | 'TOO_BIG' }) =>
      finish(() => (m.ok ? resolve(m.events) : reject(m.code === 'TOO_BIG' ? new IcalTooBig() : new IcalError()))),
    );
    worker.once('error', (err: Error & { code?: string }) => finish(() => reject(err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new IcalTooBig() : err)));
    worker.once('exit', (code) => finish(() => reject(new Error(`The calendar reader stopped (${code}).`))));
  });
}

/** A fixed number of readers (one kept for the sweep when there are two or more) with short waiting lines. */
export function createParsePool(opts: ParsePoolOptions = {}) {
  const size = opts.size ?? PARSE_WORKERS;
  const queueWaitMs = opts.queueWaitMs ?? PARSE_QUEUE_WAIT_MS;
  const maxQueued = opts.maxQueued ?? PARSE_MAX_QUEUED;
  const limits = opts.resourceLimits ?? PARSE_LIMITS;
  const startWorker = opts.startWorker ?? ((file: string, options: WorkerOptions) => new Worker(file, options));
  /** Readers people may use at once: all but the one kept for the sweep. */
  const forPeople = size > 1 ? size - 1 : size;
  let running = 0;
  let people = 0;
  let peak = 0;
  const waiting: Record<ReaderKind, Array<() => void>> = { sweep: [], person: [] };

  const canTake = (kind: ReaderKind) => running < size && (kind === 'sweep' || people < forPeople);
  const take = (kind: ReaderKind): ParseSlot => {
    running++;
    if (kind === 'person') people++;
    peak = Math.max(peak, running);
    let freed = false;
    /** A slot runs one worker, once (final review, 18 Dec 2026). */
    let used = false;
    const release = () => {
      if (freed) return;
      freed = true;
      running--;
      if (kind === 'person') people--;
      // A waiting sweep read first, then a waiting person (when a reader for people is free).
      if (waiting.sweep.length && canTake('sweep')) waiting.sweep.shift()!();
      else if (waiting.person.length && canTake('person')) waiting.person.shift()!();
    };
    return {
      parse: (text, req, timeoutMs = PARSE_TIME_LIMIT_MS) => {
        if (freed || used) return Promise.reject(new Error('This reader slot was already used.'));
        used = true;
        return runWorker(startWorker, text, req, timeoutMs, limits, release);
      },
      release,
    };
  };

  const acquire = (kind: ReaderKind): Promise<ParseSlot> => {
    if (canTake(kind) && !waiting[kind].length) return Promise.resolve(take(kind));
    const line = waiting[kind];
    if (line.length >= maxQueued) return Promise.reject(new IcalBusy());
    return new Promise((resolve, reject) => {
      const go = () => {
        clearTimeout(timer);
        resolve(take(kind));
      };
      const timer = setTimeout(() => {
        const at = line.indexOf(go);
        if (at >= 0) line.splice(at, 1);
        reject(new IcalBusy());
      }, queueWaitMs);
      line.push(go);
    });
  };

  return {
    acquire,
    async parse(text: string, req: ParseRequest, timeoutMs = PARSE_TIME_LIMIT_MS, kind: ReaderKind = 'person'): Promise<ParsedEvent[]> {
      return (await acquire(kind)).parse(text, req, timeoutMs);
    },
    stats: () => ({ running, queued: waiting.sweep.length + waiting.person.length, peak }),
  };
}

const shared = createParsePool();

/** The server's readers: the shared pool of 2 (one kept for the sweep). */
export const parseReaders = { acquire: (kind: ReaderKind) => shared.acquire(kind) };

/** Parse on the shared pool as a person's read. */
export function parseIcalOffThread(text: string, req: ParseRequest, timeoutMs = PARSE_TIME_LIMIT_MS): Promise<ParsedEvent[]> {
  return shared.parse(text, req, timeoutMs);
}
