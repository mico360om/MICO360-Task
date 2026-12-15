import { AsyncLocalStorage } from 'node:async_hooks';
import { addPrismaLayer, canLayer, markLayer } from './prisma-layer';

/**
 * Automatic rules (15 Dec 2026): the rule whose actions are running now. While it is set, every task-history row the
 * server writes carries `meta.byRule` and every comment the rule's `byRule` name, so the task's history and comments
 * show "Automatic rule: <name>" rather than the person the change is made as. It also stops rules from starting other
 * rules (no loops): the engine ignores what happens inside a rule's own run.
 */
export interface RuleMark {
  id: string;
  name: string;
}

const store = new AsyncLocalStorage<RuleMark>();

/** The rule whose actions are running in the current work, or null. */
export function currentRule(): RuleMark | null {
  return store.getStore() ?? null;
}

/** Run `fn` as rule `mark`'s actions (everything it starts — awaited or not — is inside too). */
export function asRule<T>(mark: RuleMark, fn: () => Promise<T>): Promise<T> {
  return store.run({ id: mark.id, name: mark.name }, fn);
}

const MARKED = Symbol.for('mico360.ruleMarks');

const withMeta = (data: unknown, mark: RuleMark): unknown => {
  if (Array.isArray(data)) return data.map((d) => withMeta(d, mark));
  if (!data || typeof data !== 'object') return data;
  const row = data as Record<string, unknown>;
  const meta = row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : {};
  return { ...row, meta: { ...meta, byRule: { id: mark.id, name: mark.name } } };
};
const withByRule = (data: unknown, mark: RuleMark): unknown => {
  if (Array.isArray(data)) return data.map((d) => withByRule(d, mark));
  return data && typeof data === 'object' ? { ...(data as Record<string, unknown>), byRule: mark.name.slice(0, 120) } : data;
};

/**
 * The server's Prisma client marks new `Activity` rows (meta.byRule) and `Comment` rows (byRule) written while a rule
 * runs. Put on a client once; use what it returns.
 */
export function withRuleMarks<C extends object>(client: C): C {
  if ((client as { [MARKED]?: true })[MARKED] || !canLayer(client)) return client;
  const out = addPrismaLayer(client, 'ruleMarks', async ({ model, operation, args, query }) => {
    const mark = currentRule();
    if (!mark || !args || typeof args !== 'object' || (model !== 'Activity' && model !== 'Comment')) return query(args);
    const a = args as Record<string, unknown>;
    const mark1 = model === 'Activity' ? withMeta : withByRule;
    if (operation === 'create' || operation === 'createMany' || operation === 'createManyAndReturn') return query({ ...a, data: mark1(a.data, mark) });
    if (operation === 'upsert') return query({ ...a, create: mark1(a.create, mark) });
    return query(args);
  });
  markLayer(out, MARKED);
  return out;
}
