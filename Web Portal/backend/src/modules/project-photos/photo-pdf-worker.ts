import { parentPort, workerData } from 'node:worker_threads';
import { photoPdf } from './photo-pdf';
import { rebuffered, type PhotoPdfJob } from './photo-pdf-run';

/** The photos' PDF is laid out off the main thread (photo-pdf-run.ts starts and stops this). */
const { data, ctx } = rebuffered(workerData as PhotoPdfJob);
// Its own bytes only, handed over rather than copied.
const bytes = new Uint8Array(photoPdf(data, ctx));
parentPort?.postMessage(bytes, [bytes.buffer]);
