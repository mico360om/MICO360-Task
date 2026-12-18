import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { IcalError, IcalTooBig, type ParsedEvent } from './ical-parse';

/**
 * Calendar integration (review, 18 Dec 2026): parse a pasted calendar in a worker thread with a hard time limit (5 s
 * by default). Past the limit the worker is stopped and the calendar counts as too big; a file that isn't a calendar
 * throws IcalError, as parseIcal does. The built server runs ical-worker.js; a development server or a test (TypeScript
 * sources) runs ical-worker.ts through tsx.
 */
export const PARSE_TIME_LIMIT_MS = 5000;

export interface ParseRequest {
  from: Date;
  to: Date;
  defaultTimeZone: string;
  now?: Date;
}

function workerFile(): { file: string; execArgv?: string[] } {
  const js = path.join(__dirname, 'ical-worker.js');
  if (fs.existsSync(js)) return { file: js };
  const keep = process.execArgv.filter((a) => !a.startsWith('--inspect'));
  return { file: path.join(__dirname, 'ical-worker.ts'), execArgv: keep.some((a) => a.includes('tsx')) ? keep : [...keep, '--import', 'tsx'] };
}

export function parseIcalOffThread(text: string, req: ParseRequest, timeoutMs = PARSE_TIME_LIMIT_MS): Promise<ParsedEvent[]> {
  const { file, execArgv } = workerFile();
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, {
      workerData: { text, from: req.from.getTime(), to: req.to.getTime(), now: (req.now ?? new Date()).getTime(), defaultTimeZone: req.defaultTimeZone },
      ...(execArgv ? { execArgv } : {}),
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new IcalTooBig())), timeoutMs);
    worker.once('message', (m: { ok: true; events: ParsedEvent[] } | { ok: false; code: 'NOT_ICAL' | 'TOO_BIG' }) =>
      finish(() => (m.ok ? resolve(m.events) : reject(m.code === 'TOO_BIG' ? new IcalTooBig() : new IcalError()))),
    );
    worker.once('error', (err) => finish(() => reject(err)));
    worker.once('exit', (code) => finish(() => reject(new Error(`The calendar reader stopped (${code}).`))));
  });
}
