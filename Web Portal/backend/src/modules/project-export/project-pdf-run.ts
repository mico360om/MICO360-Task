import fs from 'node:fs';
import path from 'node:path';
import { Worker, type ResourceLimits, type WorkerOptions } from 'node:worker_threads';
import { resolveBrand } from '../email/brand';
import { PdfFailedError } from '../monthly-reports/management-pdf-run';
import type { ProjectExportContext, ProjectExportData } from './project-export';

/**
 * A project's PDF is made in a worker thread, as the management report's is (monthly-reports/management-pdf-run.ts):
 * one at a time (a worker costs memory), the others wait their turn, and a time limit stops one that never ends.
 * Whatever goes wrong the answer is a plain "couldn't be made" (503): nothing was changed, and it can be asked again.
 */
export const PROJECT_PDF_TIME_LIMIT_MS = 180_000;
const START_LIMIT_MS = 30_000;
/** How many may wait; more are told to try again. */
export const PROJECT_PDF_MAX_WAITING = 10;
const LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 768, stackSizeMb: 4 };

export interface ProjectPdfJob {
  data: ProjectExportData;
  ctx: ProjectExportContext;
}

export interface ProjectPdfRunnerOptions {
  timeLimitMs?: number;
  maxWaiting?: number;
  /** Starts a worker (tests give one that fails). */
  startWorker?: (file: string, options: WorkerOptions) => Worker;
  /** What went wrong, for the server's log. */
  onError?: (err: unknown) => void;
}

/** In the worker a Buffer arrives as plain bytes: the pictures as Buffers again. */
export function rebuffered({ data, ctx }: ProjectPdfJob): ProjectPdfJob {
  const buffer = (b: Buffer | null | undefined) => (b ? Buffer.from(b.buffer, b.byteOffset, b.byteLength) : b);
  return {
    ctx: { ...ctx, logo: buffer(ctx.logo) },
    data: {
      ...data,
      project: { ...data.project, image: buffer(data.project.image) },
      tasks: data.tasks.map((t) => ({ ...t, attachments: t.attachments.map((a) => (a.picture ? { ...a, picture: buffer(a.picture) } : a)) })),
    },
  };
}

/** The built server runs project-pdf-worker.js; a development server or a test runs the TypeScript one through tsx. */
function workerFile(): { file: string; execArgv?: string[] } {
  const js = path.join(__dirname, 'project-pdf-worker.js');
  if (fs.existsSync(js)) return { file: js };
  const keep = process.execArgv.filter((a) => !a.startsWith('--inspect'));
  return { file: path.join(__dirname, 'project-pdf-worker.ts'), execArgv: keep.some((a) => a.includes('tsx')) ? keep : [...keep, '--import', 'tsx'] };
}

export function createProjectPdfRunner(opts: ProjectPdfRunnerOptions = {}) {
  const startWorker = opts.startWorker ?? ((file: string, options: WorkerOptions) => new Worker(file, options));
  let last: Promise<void> = Promise.resolve();
  let waiting = 0;

  /** One worker, one PDF; settles once the worker has stopped. */
  function run(job: ProjectPdfJob): Promise<Buffer> {
    const { file, execArgv } = workerFile();
    return new Promise((resolve, reject) => {
      const worker = startWorker(file, { workerData: job, ...(execArgv ? { execArgv } : {}), resourceLimits: LIMITS });
      let finished = false;
      const stopAfter = (ms: number, why: string) => setTimeout(() => finish(() => reject(new Error(why))), ms);
      let timer = stopAfter(START_LIMIT_MS, 'The project PDF worker didn’t start.');
      function finish(fn: () => void) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        worker.terminate().catch(() => undefined).finally(fn);
      }
      worker.once('online', () => {
        clearTimeout(timer);
        if (!finished) timer = stopAfter(opts.timeLimitMs ?? PROJECT_PDF_TIME_LIMIT_MS, 'The project PDF took too long.');
      });
      worker.once('message', (bytes: Uint8Array) => finish(() => resolve(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))));
      worker.once('error', (err) => finish(() => reject(err)));
      worker.once('exit', (code) => finish(() => reject(new Error(`The project PDF worker stopped (${code}).`))));
    });
  }

  return async function render(data: ProjectExportData, ctx: Omit<ProjectExportContext, 'companyName'> & { companyName?: string | null }): Promise<Buffer> {
    if (waiting >= (opts.maxWaiting ?? PROJECT_PDF_MAX_WAITING)) throw new PdfFailedError();
    // The site's own name lives in this thread only (configureBrand at start).
    const job: ProjectPdfJob = { data, ctx: { ...ctx, companyName: ctx.companyName ?? resolveBrand().companyName } };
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
