import type { ResourceLimits } from 'node:worker_threads';
import { createPdfTurns, pdfFailure, pdfTurns, rebuffer, runPdfWorker, type StartWorker } from '../../lib/pdf-worker';
import { resolveBrand } from '../email/brand';
import type { ProjectExportContext, ProjectExportData } from './project-export';

/**
 * A project's PDF is made in a worker thread, in the site's one PDF queue (lib/pdf-worker.ts). Its tasks and pictures
 * are read once its turn has come, so people who wait hold nothing in memory.
 */
/** How many may be under way or waiting; more are told to try again. */
export const PROJECT_PDF_MAX_WAITING = 10;
const LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 768, stackSizeMb: 4 };

export interface ProjectPdfJob {
  data: ProjectExportData;
  ctx: ProjectExportContext;
}
/** What the file is made of, read when its turn comes. Its own errors ("Project not found") are answered as they are. */
export type LoadProjectPdf = () => Promise<{ data: ProjectExportData; ctx: Omit<ProjectExportContext, 'companyName'> & { companyName?: string | null } }>;
export type RenderProjectPdf = (load: LoadProjectPdf, signal?: AbortSignal) => Promise<Buffer>;

export interface ProjectPdfRunnerOptions {
  timeLimitMs?: number;
  maxWaiting?: number;
  /** Starts a worker (tests give one that fails). */
  startWorker?: StartWorker;
  /** What went wrong, for the server's log. */
  onError?: (err: unknown) => void;
}

/** In the worker a Buffer arrives as plain bytes: the pictures as Buffers again. */
export function rebuffered({ data, ctx }: ProjectPdfJob): ProjectPdfJob {
  return {
    ctx: { ...ctx, logo: rebuffer(ctx.logo) },
    data: {
      ...data,
      project: { ...data.project, image: rebuffer(data.project.image) },
      tasks: data.tasks.map((t) => ({ ...t, attachments: t.attachments.map((a) => (a.picture ? { ...a, picture: rebuffer(a.picture) } : a)) })),
    },
  };
}

export function createProjectPdfRunner(opts: ProjectPdfRunnerOptions = {}): RenderProjectPdf {
  const turns = opts.startWorker ? createPdfTurns() : pdfTurns;
  return (load, signal) =>
    turns.inTurn(
      async () => {
        const { data, ctx } = await load();
        // The site's own name lives in this thread only (configureBrand at start).
        const job: ProjectPdfJob = { data, ctx: { ...ctx, companyName: ctx.companyName ?? resolveBrand().companyName } };
        try {
          return await runPdfWorker({ dir: __dirname, name: 'project-pdf-worker', job, limits: LIMITS, timeLimitMs: opts.timeLimitMs, startWorker: opts.startWorker, signal });
        } catch (err) {
          throw pdfFailure(err, opts.onError);
        }
      },
      { most: opts.maxWaiting ?? PROJECT_PDF_MAX_WAITING, ...(signal ? { signal } : {}) },
    );
}
