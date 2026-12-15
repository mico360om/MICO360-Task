import { describe, it, expect } from 'vitest';
import { actingAs, withActedBy } from './acted-by';

// Prisma 7: Sign in as's actedById is a client extension (lib/prisma-layer), no longer a $use middleware.
type Op = { model?: string; operation: string; args: unknown; query: (args: unknown) => Promise<unknown> };
function standIn() {
  const layers: Array<(p: Op) => Promise<unknown>> = [];
  const client = {
    $extends(ext: { query?: { $allOperations: (p: Op) => Promise<unknown> } }) {
      if (ext.query) layers.push(ext.query.$allOperations);
      return client;
    },
  };
  const run = (model: string, operation: string, args: unknown, answer: unknown = 'ok') => {
    let seen: unknown;
    return layers[0]!({ model, operation, args, query: async (a) => ((seen = a), answer) }).then((out) => ({ seen, out }));
  };
  return { client, layers, run };
}

describe('withActedBy (Prisma 7 extension)', () => {
  it('adds actedById to new audit/history/comment/chat rows only while signed in as someone', async () => {
    const s = standIn();
    withActedBy(s.client);
    expect(s.layers).toHaveLength(1);
    expect((await s.run('Comment', 'create', { data: { body: 'x' } })).seen).toEqual({ data: { body: 'x' } });
    await actingAs('admin-1', async () => {
      expect((await s.run('Comment', 'create', { data: { body: 'x' } })).seen).toEqual({ data: { body: 'x', actedById: 'admin-1' } });
      expect((await s.run('AuditLog', 'createMany', { data: [{ a: 1 }, { a: 2 }] })).seen).toEqual({ data: [{ a: 1, actedById: 'admin-1' }, { a: 2, actedById: 'admin-1' }] });
      expect((await s.run('Activity', 'upsert', { where: {}, create: { a: 1 }, update: {} })).seen).toEqual({ where: {}, create: { a: 1, actedById: 'admin-1' }, update: {} });
      expect((await s.run('Task', 'create', { data: { t: 1 } })).seen).toEqual({ data: { t: 1 } });
      expect((await s.run('Comment', 'update', { where: {}, data: { b: 1 } })).seen).toEqual({ where: {}, data: { b: 1 } });
    });
  });

  it('never returns who really sent a chat message, and is added once', async () => {
    const s = standIn();
    withActedBy(withActedBy(s.client));
    expect(s.layers).toHaveLength(1);
    const { out } = await s.run('ChatMessage', 'findMany', {}, [{ id: 'm', actedById: 'admin-1' }]);
    expect(out).toEqual([{ id: 'm' }]);
  });
});
