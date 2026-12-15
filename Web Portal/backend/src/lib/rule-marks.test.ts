import { describe, it, expect } from 'vitest';
import { asRule, currentRule, withRuleMarks } from './rule-marks';

type Op = { model?: string; operation: string; args: unknown; query: (args: unknown) => Promise<unknown> };
function standIn() {
  const layers: Array<(p: Op) => Promise<unknown>> = [];
  const client = {
    $extends(ext: { query?: { $allOperations: (p: Op) => Promise<unknown> } }) {
      if (ext.query) layers.push(ext.query.$allOperations);
      return client;
    },
  };
  const run = (model: string, operation: string, args: unknown) => {
    let seen: unknown;
    return layers[0]!({ model, operation, args, query: async (a) => ((seen = a), 'ok') }).then(() => seen);
  };
  return { client, layers, run };
}

const mark = { id: 'r1', name: 'Tell the manager' };

describe('rule marks', () => {
  it('marks history rows and comments only while a rule runs', async () => {
    const s = standIn();
    withRuleMarks(s.client);
    expect(await s.run('Activity', 'create', { data: { action: 'UPDATED', meta: { a: 1 } } })).toEqual({ data: { action: 'UPDATED', meta: { a: 1 } } });
    await asRule(mark, async () => {
      expect(await s.run('Activity', 'create', { data: { action: 'UPDATED', meta: { a: 1 } } })).toEqual({ data: { action: 'UPDATED', meta: { a: 1, byRule: mark } } });
      expect(await s.run('Activity', 'createMany', { data: [{ action: 'X' }] })).toEqual({ data: [{ action: 'X', meta: { byRule: mark } }] });
      expect(await s.run('Comment', 'create', { data: { body: 'hi' } })).toEqual({ data: { body: 'hi', byRule: 'Tell the manager' } });
      expect(await s.run('Task', 'update', { data: { priority: 'HIGH' } })).toEqual({ data: { priority: 'HIGH' } });
      expect(await s.run('Comment', 'update', { data: { body: 'x' } })).toEqual({ data: { body: 'x' } });
    });
  });

  it('follows the work a rule starts, awaited or not, and nothing outside it', async () => {
    expect(currentRule()).toBeNull();
    let inner: unknown = 'unset';
    await asRule(mark, async () => {
      await new Promise<void>((done) => setTimeout(() => ((inner = currentRule()), done()), 1));
    });
    expect(inner).toEqual(mark);
    expect(currentRule()).toBeNull();
  });

  it('is added once', () => {
    const s = standIn();
    withRuleMarks(withRuleMarks(s.client));
    expect(s.layers).toHaveLength(1);
  });
});
