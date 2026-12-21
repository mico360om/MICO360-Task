import { EventEmitter } from 'node:events';
import type { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPdfText } from '../../lib/pdf-read-text';
import { configureBrand, DEFAULT_BRAND } from '../email/brand';
import type { ManagementContent } from './consolidate';
import { createPdfRunner } from './management-pdf-run';
import { managementReportPdf, type ManagementPdfMeta } from './management-report-pdf';

// Review, 21 Dec 2026: the PDF of a management report is made in a worker thread.
const content: ManagementContent = {
  cover: { scopeKey: 'company:co-c', scopeName: 'Contoso', month: '2027-03', reports: 1, approved: 1, missing: 0, builtOn: '2027-04-10' },
  kpis: [],
  projects: [],
  departments: [],
  monthOnMonth: [],
  missing: [],
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const meta = (over: Partial<ManagementPdfMeta> = {}): ManagementPdfMeta => ({ lang: 'en', companyName: 'Contoso', logo: null, builtAt: new Date('2027-04-10T06:00:00Z'), version: 1, figuresAt: '2027-04-10', aiMarked: false, timeZone: 'Asia/Muscat', ...over });
const textOf = (pdf: Buffer) => readPdfText(pdf).text;

afterEach(() => configureBrand(DEFAULT_BRAND));

/** A worker that never does anything by itself. */
class Fake extends EventEmitter {
  stopped = 0;
  terminate() {
    this.stopped++;
    return Promise.resolve(0);
  }
}
const fakes = () => {
  const made: Fake[] = [];
  return { made, startWorker: () => (made.push(new Fake()), made.at(-1) as unknown as Worker) };
};

describe('the management report PDF, off the main thread', () => {
  it('says exactly what it says on the main thread: English and Arabic fonts, the logo, the dates and the site’s name', async () => {
    configureBrand({ companyName: 'Fabrikam Site' });
    const render = createPdfRunner();
    for (const m of [meta({ logo: PNG, approvedAt: new Date('2027-04-11T06:00:00Z'), approvedBy: 'Acme Admin', state: 'APPROVED' }), meta({ lang: 'ar', companyName: null, note: 'ملاحظة الإدارة' })]) {
      const pdf = await render(content, null, m);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(textOf(pdf)).toBe(textOf(managementReportPdf(content, null, m)));
    }
    expect(textOf(await render(content, null, meta({ companyName: null })))).toContain('Fabrikam Site');
  }, 90_000);

  it('the server goes on answering while one is made', async () => {
    let turns = 0;
    const tick = setInterval(() => turns++, 5);
    await createPdfRunner()(content, null, meta());
    clearInterval(tick);
    expect(turns).toBeGreaterThan(5);
  }, 60_000);

  it('one at a time; a crash, a stop and a time limit each give a plain error, and the next one still runs', async () => {
    const f = fakes();
    const errors: unknown[] = [];
    const render = createPdfRunner({ startWorker: f.startWorker, timeLimitMs: 20, onError: (e) => errors.push(e) });
    const all = Promise.allSettled([render(content, null, meta()), render(content, null, meta()), render(content, null, meta()), render(content, null, meta())]);
    const next = async (n: number) => {
      await vi.waitFor(() => expect(f.made).toHaveLength(n));
      return f.made[n - 1]!;
    };
    (await next(1)).emit('error', new Error('out of memory'));
    (await next(2)).emit('exit', 1);
    (await next(3)).emit('online');
    const last = await next(4);
    last.emit('message', new Uint8Array(Buffer.from('%PDF-1.7')));
    const done = await all;
    expect(done.map((d) => d.status)).toEqual(['rejected', 'rejected', 'rejected', 'fulfilled']);
    for (const d of done.slice(0, 3)) expect((d as PromiseRejectedResult).reason).toMatchObject({ status: 503, code: 'PDF_FAILED', message: 'The PDF couldn’t be made this time. Try again in a minute.' });
    expect((done[3] as PromiseFulfilledResult<Buffer>).value.toString()).toBe('%PDF-1.7');
    expect(errors.map((e) => (e as Error).message)).toEqual(['out of memory', 'The PDF worker stopped (1).', 'The PDF took too long.']);
    expect(f.made.map((w) => w.stopped)).toEqual([1, 1, 1, 1]);
  });

  it('a worker that can’t start, or too many waiting: the same plain error', async () => {
    const broken = createPdfRunner({ startWorker: () => { throw new Error('no threads'); } });
    await expect(broken(content, null, meta())).rejects.toMatchObject({ code: 'PDF_FAILED' });
    const f = fakes();
    const render = createPdfRunner({ startWorker: f.startWorker, maxWaiting: 1 });
    const first = render(content, null, meta());
    await expect(render(content, null, meta())).rejects.toMatchObject({ code: 'PDF_FAILED' });
    await vi.waitFor(() => expect(f.made).toHaveLength(1));
    f.made[0]!.emit('message', new Uint8Array([1]));
    await first;
  });
});
