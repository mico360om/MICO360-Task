import { describe, it, expect } from 'vitest';
import { createPrismaAiJobStore } from './prisma-ai-job-store';
import { withSaveRetries } from '../../lib/save-retry';

/**
 * 1.23.29 — seen in 1.23.28's battery: the background AI job's finish() (one top-level aiJob.updateMany) was
 * picked as a MySQL deadlock victim (P2034) and the Final MOM draft job failed. On the server's client (the save
 * retry layer, lib/save-retry) that update is simply tried again.
 *
 * The fake runs model calls the way Prisma 6+'s client extensions do: the query extensions in the order they were
 * added, each `query(args)` running the rest and then the "engine" (`engine` below). Its $extends changes the fake
 * in place (Prisma's returns a new client).
 */
function fakePrisma(engine: (call: { model: string; action: string; args: unknown }) => Promise<unknown>) {
  type Hook = (p: { model?: string; operation: string; args: unknown; query: (args: unknown) => Promise<unknown> }) => Promise<unknown>;
  const hooks: Hook[] = [];
  const request = (name: string, action: string, args: unknown) => {
    const step = (index: number, a: unknown): Promise<unknown> => {
      const hook = hooks[index];
      return hook ? hook({ model: name, operation: action, args: a, query: (next) => step(index + 1, next) }) : engine({ model: name, action, args: a });
    };
    return step(0, args);
  };
  const model = (name: string) => new Proxy({}, { get: (_t, action: string) => (args: unknown) => request(name, action, args) });
  const client = {
    $extends: (ext: { query?: { $allOperations: Hook } }) => {
      if (ext.query) hooks.push(ext.query.$allOperations);
      return client;
    },
    $transaction: async () => {
      throw new Error('not used');
    },
    aiJob: model('AiJob'),
  };
  return client;
}

describe('the AI job store on the server’s client (save retry layer)', () => {
  it('finish(): a deadlock (P2034) on its update is tried again, and the job is finished', async () => {
    const deadlock = Object.assign(new Error('Transaction failed due to a write conflict or a deadlock. Please retry your transaction'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2034',
      meta: { modelName: 'AiJob' },
    });
    const calls: string[] = [];
    const prisma = fakePrisma(async ({ model, action }) => {
      calls.push(`${model}.${action}`);
      if (calls.length === 1) throw deadlock;
      return { count: 1 };
    });
    const logged: Record<string, unknown>[] = [];
    withSaveRetries(prisma, { pause: async () => {}, logger: { info: (_m, ctx) => void logged.push(ctx ?? {}), warn: (_m, ctx) => void logged.push(ctx ?? {}) } });
    const store = createPrismaAiJobStore(prisma as never);
    await expect(store.finish('job-1', 'srv-1#lease', { status: 'DONE', result: { summary: 'Final MOM draft' } }, new Date())).resolves.toBe(true);
    expect(calls).toEqual(['AiJob.updateMany', 'AiJob.updateMany']);
    expect(logged).toEqual([{ model: 'AiJob', operation: 'updateMany', attempts: 2, conflict: 'P2034', outcome: 'saved' }]);
  });
});
