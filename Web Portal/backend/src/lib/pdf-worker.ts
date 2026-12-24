import fs from 'node:fs';
import path from 'node:path';
import { Worker, type ResourceLimits, type WorkerOptions } from 'node:worker_threads';
import type { FastifyReply } from 'fastify';
import { HttpError } from './http-errors';

/**
 * Long PDFs (a management report, a whole project, the Error Log) are laid out in a worker thread, so one that takes
 * seconds never holds up everyone else's requests. One worker at a time for the whole site, whatever it makes (each
 * costs memory); the others wait their turn, and a time limit stops one that never ends. Whatever goes wrong the answer
 * is a plain "couldn't be made" (503): nothing was changed, and it can be asked again.
 */
/** Generous: a big file on a busy server is slow. Counted from the moment the worker runs. */
export const PDF_TIME_LIMIT_MS = 180_000;
/** A worker that hasn't started within this long is given up (the server is too busy). */
const START_LIMIT_MS = 30_000;
/** How many may be under way or waiting; more are told to try again. */
export const PDF_MAX_WAITING = 20;

export class PdfFailedError extends HttpError {
  constructor() {
    super('The PDF couldn’t be made this time. Try again in a minute.', 'PDF_FAILED', 503);
  }
}

/** Whoever asked has gone (their browser closed): nobody is told, and it isn't an error. */
export class PdfNotWantedError extends PdfFailedError {}

export type StartWorker = (file: string, options: WorkerOptions) => Worker;

export interface PdfTurns {
  /** Does the work once it is its turn. Refused when `most` are already under way or waiting. */
  inTurn<T>(work: () => Promise<T>, opts?: { most?: number; signal?: AbortSignal }): Promise<T>;
}

export function createPdfTurns(): PdfTurns {
  let last: Promise<void> = Promise.resolve();
  let count = 0;
  return {
    async inTurn(work, { most = PDF_MAX_WAITING, signal } = {}) {
      if (count >= most) throw new PdfFailedError();
      count++;
      const mine = last.then(() => {
        if (signal?.aborted) throw new PdfNotWantedError();
        return work();
      });
      last = mine.then(
        () => undefined,
        () => undefined,
      );
      try {
        return await mine;
      } finally {
        count--;
      }
    },
  };
}

/** The whole site's one queue. */
export const pdfTurns = createPdfTurns();

/** The built server runs `name`.js; a development server or a test runs the TypeScript one through tsx. */
function workerFile(dir: string, name: string): { file: string; execArgv?: string[] } {
  const js = path.join(dir, `${name}.js`);
  if (fs.existsSync(js)) return { file: js };
  const keep = process.execArgv.filter((a) => !a.startsWith('--inspect'));
  return { file: path.join(dir, `${name}.ts`), execArgv: keep.some((a) => a.includes('tsx')) ? keep : [...keep, '--import', 'tsx'] };
}

export interface PdfWorkerJob {
  /** The worker's folder and file name, without .js/.ts. */
  dir: string;
  name: string;
  /** What it is given (copied to the worker; a Buffer arrives as plain bytes). */
  job: unknown;
  limits: ResourceLimits;
  timeLimitMs?: number | undefined;
  startWorker?: StartWorker | undefined;
  signal?: AbortSignal | undefined;
}

/** One worker, one PDF; settles once the worker has stopped. */
export function runPdfWorker(o: PdfWorkerJob): Promise<Buffer> {
  const start = o.startWorker ?? ((file: string, options: WorkerOptions) => new Worker(file, options));
  const { file, execArgv } = workerFile(o.dir, o.name);
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new PdfNotWantedError());
    const worker = start(file, { workerData: o.job, ...(execArgv ? { execArgv } : {}), resourceLimits: o.limits });
    let finished = false;
    const stopAfter = (ms: number, why: string) => setTimeout(() => finish(() => reject(new Error(why))), ms);
    let timer = stopAfter(START_LIMIT_MS, 'The PDF worker didn’t start.');
    const gone = () => finish(() => reject(new PdfNotWantedError()));
    function finish(fn: () => void) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', gone);
      worker.terminate().catch(() => undefined).finally(fn);
    }
    o.signal?.addEventListener('abort', gone, { once: true });
    worker.once('online', () => {
      clearTimeout(timer);
      if (!finished) timer = stopAfter(o.timeLimitMs ?? PDF_TIME_LIMIT_MS, 'The PDF took too long.');
    });
    worker.once('message', (bytes: Uint8Array) => finish(() => resolve(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))));
    worker.once('error', (err) => finish(() => reject(err)));
    worker.once('exit', (code) => finish(() => reject(new Error(`The PDF worker stopped (${code}).`))));
  });
}

/** Whatever stopped a PDF, as the plain answer; the reason goes to the server's log (not when nobody wants it any more). */
export function pdfFailure(err: unknown, onError?: (err: unknown) => void): PdfFailedError {
  if (err instanceof PdfFailedError) return err;
  onError?.(err);
  return new PdfFailedError();
}

/** Aborted when the connection closes before the answer was sent. */
export function closedSignal(reply: FastifyReply): AbortSignal {
  const gone = new AbortController();
  reply.raw.once('close', () => {
    if (!reply.raw.writableFinished) gone.abort();
  });
  return gone.signal;
}

/** A Buffer that came through workerData as plain bytes, a Buffer again. */
export const rebuffer = <T extends Buffer | null | undefined>(b: T): T => (b ? Buffer.from(b.buffer, b.byteOffset, b.byteLength) : b) as T;
