import { parentPort, workerData } from 'node:worker_threads';
import { rebuffer } from '../../lib/pdf-worker';
import { buildErrorLogPdf } from './error-log-export';
import type { ErrorLogPdfJob } from './error-log-pdf-run';

/** The Error Log's PDF is laid out off the main thread (error-log-pdf-run.ts starts and stops this). */
const { data, scope, meta } = workerData as ErrorLogPdfJob;
const company = meta.company ? { ...meta.company, logo: rebuffer(meta.company.logo) } : null;
// Its own bytes only, handed over rather than copied.
const bytes = new Uint8Array(buildErrorLogPdf(data, scope, { ...meta, company }));
parentPort?.postMessage(bytes, [bytes.buffer]);
