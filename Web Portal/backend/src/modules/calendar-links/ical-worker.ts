import { parentPort, workerData } from 'node:worker_threads';
import { IcalError, parseIcal } from './ical-parse';

/**
 * Calendar integration (review, 18 Dec 2026): a pasted calendar is read off the main thread (ical-run.ts starts this
 * worker and stops it after a few seconds), so a large or hostile file can never hold up the server.
 */
const input = workerData as { text: string; from: number; to: number; now: number; defaultTimeZone: string };
try {
  const events = parseIcal(input.text, { from: new Date(input.from), to: new Date(input.to), now: new Date(input.now), defaultTimeZone: input.defaultTimeZone });
  parentPort?.postMessage({ ok: true, events });
} catch (err) {
  parentPort?.postMessage({ ok: false, code: err instanceof IcalError ? err.code : 'NOT_ICAL' });
}
