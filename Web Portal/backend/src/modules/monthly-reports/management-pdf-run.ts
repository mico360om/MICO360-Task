import fs from 'node:fs';
import path from 'node:path';
import { Worker, type ResourceLimits, type WorkerOptions } from 'node:worker_threads';
import { HttpError } from '../../lib/http-errors';
import { resolveBrand } from '../email/brand';
import type { ManagementContent } from './consolidate';
import type { ManagementPdfMeta } from './management-report-pdf';
import type { ManagementSummary } from './summary-ai';

/**
 * Monthly reports (review, 21 Dec 2026): a management report's PDF is made in a worker thread, so a long one (seconds)
 * never holds up everyone else's requests. One at a time (a worker costs memory); the others wait their turn. A time
 * limit, counted from the moment the worker runs, stops one that never ends. Whatever goes wrong, the answer is a plain
 * "couldn't be made" (503): nothing was sent or changed, and it can be asked again.
 *
 * As for calendars (calendar-links/ical-run.ts): the built server runs management-pdf-worker.js; a development server or
 * a test (TypeScript sources) runs management-pdf-worker.ts through tsx.
 */
/** Generous: a year-end report on a busy server is slow, and once made it is kept (whoever gave up waiting gets it on the next try). */
export const PDF_TIME_LIMIT_MS = 180_000;
/** A worker that hasn't started within this long is given up (the server is too busy). */
const START_LIMIT_MS = 30_000;
/** How many may wait; more are told to try again. */
export const PDF_MAX_WAITING = 20;
const LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 512, stackSizeMb: 4 };

export interface PdfJob {
  content: ManagementContent;
  summary: ManagementSummary | null;
  meta: ManagementPdfMeta;
}

export class PdfFailedError extends HttpError {
  constructor() {
    super('The PDF couldn’t be made this time. Try again in a minute.', 'PDF_FAILED', 503);
  }
}

export interface PdfRunnerOptions {
  timeLimitMs?: number;
  maxWaiting?: number;
  /** Starts a worker (tests give one that fails). */
  startWorker?: (file: string, options: WorkerOptions) => Worker;
  /** What went wrong, for the server's log. */
  onError?: (err: unknown) => void;
}

function workerFile(): { file: string; execArgv?: string[] } {
  const js = path.join(__dirname, 'management-pdf-worker.js');
  if (fs.existsSync(js)) return { file: js };
  const keep = process.execArgv.filter((a) => !a.startsWith('--inspect'));
  return { file: path.join(__dirname, 'management-pdf-worker.ts'), execArgv: keep.some((a) => a.includes('tsx')) ? keep : [...keep, '--import', 'tsx'] };
}

export function createPdfRunner(opts: PdfRunnerOptions = {}) {
  const startWorker = opts.startWorker ?? ((file: string, options: WorkerOptions) => new Worker(file, options));
  let last: Promise<void> = Promise.resolve();
  let waiting = 0;

  /** One worker, one PDF; settles once the worker has stopped. */
  function run(job: PdfJob): Promise<Buffer> {
    const { file, execArgv } = workerFile();
    return new Promise((resolve, reject) => {
      const worker = startWorker(file, { workerData: job, ...(execArgv ? { execArgv } : {}), resourceLimits: LIMITS });
      let finished = false;
      const stopAfter = (ms: number, why: string) => setTimeout(() => finish(() => reject(new Error(why))), ms);
      let timer = stopAfter(START_LIMIT_MS, 'The PDF worker didn’t start.');
      function finish(fn: () => void) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        worker.terminate().catch(() => undefined).finally(fn);
      }
      worker.once('online', () => {
        clearTimeout(timer);
        if (!finished) timer = stopAfter(opts.timeLimitMs ?? PDF_TIME_LIMIT_MS, 'The PDF took too long.');
      });
      worker.once('message', (bytes: Uint8Array) => finish(() => resolve(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))));
      worker.once('error', (err) => finish(() => reject(err)));
      worker.once('exit', (code) => finish(() => reject(new Error(`The PDF worker stopped (${code}).`))));
    });
  }

  return async function render(content: ManagementContent, summary: ManagementSummary | null, meta: ManagementPdfMeta): Promise<Buffer> {
    if (waiting >= (opts.maxWaiting ?? PDF_MAX_WAITING)) throw new PdfFailedError();
    // The site's own name lives in this thread only (configureBrand at start).
    const job: PdfJob = { content, summary, meta: { ...meta, companyName: meta.companyName ?? resolveBrand().companyName } };
    waiting++;
    const mine = last.then(() => run(job));
    last = mine.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await mine;
    } catch (err) {
      opts.onError?.(err);
      throw new PdfFailedError();
    } finally {
      waiting--;
    }
  };
}

export type RenderManagementPdf = ReturnType<typeof createPdfRunner>;
