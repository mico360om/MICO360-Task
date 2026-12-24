import { parentPort, workerData } from 'node:worker_threads';
import { projectPdf } from './project-export';
import { rebuffered, type ProjectPdfJob } from './project-pdf-run';

/** A project's PDF is laid out off the main thread, as a long one takes many seconds (project-pdf-run.ts starts and stops this). */
const { data, ctx } = rebuffered(workerData as ProjectPdfJob);
// Its own bytes only, handed over rather than copied.
const bytes = new Uint8Array(projectPdf(data, ctx));
parentPort?.postMessage(bytes, [bytes.buffer]);
