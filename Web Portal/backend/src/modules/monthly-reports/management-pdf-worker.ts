import { parentPort, workerData } from 'node:worker_threads';
import { managementReportPdf } from './management-report-pdf';
import type { PdfJob } from './management-pdf-run';

/**
 * Monthly reports (review, 21 Dec 2026): a management report's PDF is laid out off the main thread, as a long one takes
 * seconds (management-pdf-run.ts starts this worker and stops it after a time limit).
 */
const { content, summary, meta } = workerData as PdfJob;
// A Buffer arrives as plain bytes.
const pdf = managementReportPdf(content, summary, { ...meta, logo: meta.logo ? Buffer.from(meta.logo) : null });
// Its own bytes only, handed over rather than copied.
const bytes = new Uint8Array(pdf);
parentPort?.postMessage(bytes, [bytes.buffer]);
