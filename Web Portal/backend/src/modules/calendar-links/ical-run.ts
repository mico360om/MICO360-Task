import fs from 'node:fs';
import path from 'node:path';
import { Worker, type ResourceLimits } from 'node:worker_threads';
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

export interface ParsePoolOptions {
  size?: number;
  queueWaitMs?: number;
  maxQueued?: number;
  resourceLimits?: ResourceLimits;
}

function workerFile(): { file: string; execArgv?: string[] } {
  const js = path.join(__dirname, 'ical-worker.js');
  if (fs.existsSync(js)) return { file: js };
  const keep = process.execArgv.filter((a) => !a.startsWith('--inspect'));
  return { file: path.join(__dirname, 'ical-worker.ts'), execArgv: keep.some((a) => a.includes('tsx')) ? keep : [...keep, '--import', 'tsx'] };
}

/** One worker, one calendar. Resolves after the worker has fully stopped (`done` then frees its slot). */
function runWorker(text: string, req: ParseRequest, timeoutMs: number, limits: ResourceLimits, done: () => void): Promise<ParsedEvent[]> {
  const { file, execArgv } = workerFile();
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, {
      workerData: { text, from: req.from.getTime(), to: req.to.getTime(), now: (req.now ?? new Date()).getTime(), defaultTimeZone: req.defaultTimeZone },
      ...(execArgv ? { execArgv } : {}),
      resourceLimits: limits,
    });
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

/** A fixed number of readers with a short waiting line. */
export function createParsePool(opts: ParsePoolOptions = {}) {
  const size = opts.size ?? PARSE_WORKERS;
  const queueWaitMs = opts.queueWaitMs ?? PARSE_QUEUE_WAIT_MS;
  const maxQueued = opts.maxQueued ?? PARSE_MAX_QUEUED;
  const limits = opts.resourceLimits ?? PARSE_LIMITS;
  let running = 0;
  let peak = 0;
  const waiting: Array<() => void> = [];

  const take = () => {
    running++;
    peak = Math.max(peak, running);
  };
  const free = () => {
    running--;
    const next = waiting.shift();
    if (next) next();
  };
  const acquire = (): Promise<void> => {
    if (running < size) {
      take();
      return Promise.resolve();
    }
    if (waiting.length >= maxQueued) return Promise.reject(new IcalBusy());
    return new Promise((resolve, reject) => {
      const go = () => {
        clearTimeout(timer);
        take();
        resolve();
      };
      const timer = setTimeout(() => {
        const at = waiting.indexOf(go);
        if (at >= 0) waiting.splice(at, 1);
        reject(new IcalBusy());
      }, queueWaitMs);
      waiting.push(go);
    });
  };

  return {
    async parse(text: string, req: ParseRequest, timeoutMs = PARSE_TIME_LIMIT_MS): Promise<ParsedEvent[]> {
      await acquire();
      return runWorker(text, req, timeoutMs, limits, free);
    },
    stats: () => ({ running, queued: waiting.length, peak }),
  };
}

const shared = createParsePool();

/** The server's reader: the shared pool of 2. */
export function parseIcalOffThread(text: string, req: ParseRequest, timeoutMs = PARSE_TIME_LIMIT_MS): Promise<ParsedEvent[]> {
  return shared.parse(text, req, timeoutMs);
}
