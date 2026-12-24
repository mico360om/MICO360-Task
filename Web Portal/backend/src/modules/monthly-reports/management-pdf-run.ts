import type { ResourceLimits } from 'node:worker_threads';
import { createPdfTurns, PDF_MAX_WAITING, pdfFailure, pdfTurns, runPdfWorker, type StartWorker } from '../../lib/pdf-worker';
import { resolveBrand } from '../email/brand';
import type { ManagementContent } from './consolidate';
import type { ManagementPdfMeta } from './management-report-pdf';
import type { ManagementSummary } from './summary-ai';

/**
 * Monthly reports (review, 21 Dec 2026): a management report's PDF is made in a worker thread, in the site's one PDF
 * queue (lib/pdf-worker.ts). Once made it is kept: whoever gave up waiting gets it on the next try.
 */
const LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 512, stackSizeMb: 4 };

export interface PdfJob {
  content: ManagementContent;
  summary: ManagementSummary | null;
  meta: ManagementPdfMeta;
}

export interface PdfRunnerOptions {
  timeLimitMs?: number;
  maxWaiting?: number;
  /** Starts a worker (tests give one that fails). */
  startWorker?: StartWorker;
  /** What went wrong, for the server's log. */
  onError?: (err: unknown) => void;
}

export function createPdfRunner(opts: PdfRunnerOptions = {}) {
  const turns = opts.startWorker ? createPdfTurns() : pdfTurns;
  return async function render(content: ManagementContent, summary: ManagementSummary | null, meta: ManagementPdfMeta): Promise<Buffer> {
    // The site's own name lives in this thread only (configureBrand at start).
    const job: PdfJob = { content, summary, meta: { ...meta, companyName: meta.companyName ?? resolveBrand().companyName } };
    try {
      return await turns.inTurn(() => runPdfWorker({ dir: __dirname, name: 'management-pdf-worker', job, limits: LIMITS, timeLimitMs: opts.timeLimitMs, startWorker: opts.startWorker }), {
        most: opts.maxWaiting ?? PDF_MAX_WAITING,
      });
    } catch (err) {
      throw pdfFailure(err, opts.onError);
    }
  };
}

export type RenderManagementPdf = ReturnType<typeof createPdfRunner>;
