import { EventEmitter } from 'node:events';
import type { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { readPdfText } from '../../lib/pdf-read-text';
import { configureBrand, DEFAULT_BRAND } from '../email/brand';
import { projectPdf } from './project-export';
import { context, fullTask, project } from './project-export.fixture';
import { NotFoundError } from '../../lib/http-errors';
import { createProjectPdfRunner } from './project-pdf-run';

const textOf = (pdf: Buffer) => readPdfText(pdf).text;
const { companyName: _none, ...ctx } = context();
const load = async () => ({ data: project(), ctx });

afterEach(() => configureBrand(DEFAULT_BRAND));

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

describe('the project PDF, off the main thread', () => {
  it('is the same file as on the main thread: pictures, logo, Arabic and the site’s own name', async () => {
    configureBrand({ companyName: 'Fabrikam Site' });
    const picture = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#336699' } }).jpeg().toBuffer();
    const logo = await sharp({ create: { width: 60, height: 20, channels: 3, background: '#112233' } }).png().toBuffer();
    const d = project({ tasks: [fullTask(1, { attachments: [{ filename: 'site.jpg', mimeType: 'image/jpeg', sizeBytes: 9, storageKey: 'k', uploadedBy: 'Sara Ali', uploadedAt: new Date(0), picture }] })] });
    d.project = { ...d.project, image: picture };
    const render = createProjectPdfRunner();
    let turns = 0;
    const tick = setInterval(() => turns++, 5);
    for (const lang of ['en', 'ar'] as const) {
      const pdf = await render(async () => ({ data: d, ctx: { ...ctx, logo, lang } }));
      expect(textOf(pdf)).toBe(textOf(projectPdf(d, { ...ctx, logo, lang, companyName: 'Fabrikam Site' })));
      expect(textOf(pdf)).toContain('Fabrikam Site');
    }
    clearInterval(tick);
    expect(turns).toBeGreaterThan(5); // the server went on answering
  }, 120_000);

  it('one at a time; a crash, a stop or a time limit is a plain error and the next one still runs', async () => {
    const f = fakes();
    const errors: unknown[] = [];
    const render = createProjectPdfRunner({ startWorker: f.startWorker, timeLimitMs: 20, onError: (e) => errors.push(e) });
    const all = Promise.allSettled([1, 2, 3, 4].map(() => render(load)));
    const next = async (n: number) => {
      await vi.waitFor(() => expect(f.made).toHaveLength(n));
      return f.made[n - 1]!;
    };
    (await next(1)).emit('error', new Error('out of memory'));
    (await next(2)).emit('exit', 1);
    (await next(3)).emit('online');
    (await next(4)).emit('message', new Uint8Array(Buffer.from('%PDF-1.7')));
    const done = await all;
    expect(done.map((d) => d.status)).toEqual(['rejected', 'rejected', 'rejected', 'fulfilled']);
    expect((done[0] as PromiseRejectedResult).reason).toMatchObject({ status: 503, code: 'PDF_FAILED' });
    expect(errors).toHaveLength(3);
    expect(f.made.map((w) => w.stopped)).toEqual([1, 1, 1, 1]);
  });

  it('too many waiting: the same plain error', async () => {
    const f = fakes();
    const render = createProjectPdfRunner({ startWorker: f.startWorker, maxWaiting: 1 });
    const first = render(load);
    await expect(render(load)).rejects.toMatchObject({ code: 'PDF_FAILED' });
    await vi.waitFor(() => expect(f.made).toHaveLength(1));
    f.made[0]!.emit('message', new Uint8Array([1]));
    await first;
  });

  it('what it needs is read when its turn comes, and an answer like “not found” is passed on', async () => {
    const f = fakes();
    const errors: unknown[] = [];
    const render = createProjectPdfRunner({ startWorker: f.startWorker, onError: (e) => errors.push(e) });
    const first = render(load);
    await vi.waitFor(() => expect(f.made).toHaveLength(1));
    const later = vi.fn(async () => { throw new NotFoundError('Project not found.'); });
    const second = expect(render(later)).rejects.toMatchObject({ status: 404 });
    await new Promise((r) => setTimeout(r, 20));
    expect(later).not.toHaveBeenCalled();
    f.made[0]!.emit('message', new Uint8Array([1]));
    await first;
    await second;
    expect(errors).toEqual([]);
  });

  it('a closed browser stops the worker, and one still waiting is never read', async () => {
    const f = fakes();
    const errors: unknown[] = [];
    const render = createProjectPdfRunner({ startWorker: f.startWorker, onError: (e) => errors.push(e) });
    const gone = new AbortController();
    const waiting = vi.fn(load);
    const both = Promise.allSettled([render(load, gone.signal), render(waiting, gone.signal)]);
    await vi.waitFor(() => expect(f.made).toHaveLength(1));
    gone.abort();
    expect((await both).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(f.made.map((w) => w.stopped)).toEqual([1]);
    expect(waiting).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });
});
