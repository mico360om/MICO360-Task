import type { ResourceLimits } from 'node:worker_threads';
import { createPdfTurns, pdfFailure, pdfTurns, runPdfWorker, type StartWorker } from '../../lib/pdf-worker';
import { resolveBrand } from '../email/brand';
import type { PdfMeta } from '../page-pdfs/page-pdf-kit';
import type { ExportScope } from './error-log-export';
import type { ErrorExport } from './error-log-service';

/** The Error Log's PDF, off the main thread and in the site's one PDF queue (lib/pdf-worker.ts): thousands of errors take many seconds. */
const LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 512, stackSizeMb: 4 };

export interface ErrorLogPdfJob {
  data: ErrorExport;
  scope: ExportScope;
  meta: PdfMeta;
}
export type RenderErrorLogPdf = (job: ErrorLogPdfJob, signal?: AbortSignal) => Promise<Buffer>;

export function createErrorLogPdfRunner(opts: { startWorker?: StartWorker; onError?: (err: unknown) => void } = {}): RenderErrorLogPdf {
  const turns = opts.startWorker ? createPdfTurns() : pdfTurns;
  return async ({ data, scope, meta }, signal) => {
    // The site's own name lives in this thread only (configureBrand at start).
    const job: ErrorLogPdfJob = { data, scope, meta: { ...meta, company: meta.company ?? { companyName: resolveBrand().companyName, logo: null } } };
    try {
      return await turns.inTurn(() => runPdfWorker({ dir: __dirname, name: 'error-log-pdf-worker', job, limits: LIMITS, startWorker: opts.startWorker, signal }), signal ? { signal } : {});
    } catch (err) {
      throw pdfFailure(err, opts.onError);
    }
  };
}
