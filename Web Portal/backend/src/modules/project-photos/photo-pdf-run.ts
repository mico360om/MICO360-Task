import type { ResourceLimits } from 'node:worker_threads';
import { createPdfTurns, pdfFailure, pdfTurns, rebuffer, runPdfWorker, type StartWorker } from '../../lib/pdf-worker';
import { resolveBrand } from '../email/brand';
import type { PhotoPdfContext, PhotoPdfData } from './photo-pdf';

/** The photos' PDF is made in a worker thread, in the site's one PDF queue; its pictures are read once its turn has come. */
export const PHOTO_PDF_MAX_WAITING = 10;
const LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 512, stackSizeMb: 4 };

export interface PhotoPdfJob {
  data: PhotoPdfData;
  ctx: PhotoPdfContext;
}
/** Its own errors ("Project not found") are answered as they are. */
export type LoadPhotoPdf = () => Promise<{ data: PhotoPdfData; ctx: Omit<PhotoPdfContext, 'companyName'> & { companyName: string | null } }>;
export type RenderPhotoPdf = (load: LoadPhotoPdf, signal?: AbortSignal) => Promise<Buffer>;

/** In the worker a Buffer arrives as plain bytes: the pictures as Buffers again. */
export function rebuffered({ data, ctx }: PhotoPdfJob): PhotoPdfJob {
  return {
    ctx: { ...ctx, logo: rebuffer(ctx.logo) },
    data: { ...data, project: { ...data.project, image: rebuffer(data.project.image) }, photos: data.photos.map((p) => ({ ...p, picture: rebuffer(p.picture) })) },
  };
}

export function createPhotoPdfRunner(opts: { startWorker?: StartWorker; onError?: (err: unknown) => void } = {}): RenderPhotoPdf {
  const turns = opts.startWorker ? createPdfTurns() : pdfTurns;
  return (load, signal) =>
    turns.inTurn(
      async () => {
        const { data, ctx } = await load();
        // The site's own name lives in this thread only (configureBrand at start).
        const job: PhotoPdfJob = { data, ctx: { ...ctx, companyName: ctx.companyName ?? resolveBrand().companyName } };
        try {
          return await runPdfWorker({ dir: __dirname, name: 'photo-pdf-worker', job, limits: LIMITS, startWorker: opts.startWorker, signal });
        } catch (err) {
          throw pdfFailure(err, opts.onError);
        }
      },
      { most: PHOTO_PDF_MAX_WAITING, ...(signal ? { signal } : {}) },
    );
}
