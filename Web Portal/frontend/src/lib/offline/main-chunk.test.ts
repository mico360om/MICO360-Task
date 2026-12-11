import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Offline app (first-load size): the main script every page loads first stays small. The installed app's sync, its
 * outbox and the restore code, the Sync panel and the clash review load later, by dynamic import — and a normal tab
 * never loads them at all. These walk the static imports from main.tsx (what lands in the first chunk).
 */
const SRC = resolve(__dirname, '../..');
const STATIC = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'([^']+)'/gm;

function resolveFile(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec);
  for (const f of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (existsSync(f) && !f.endsWith('.css') && /\.(ts|tsx)$/.test(f)) return f;
  return null;
}

/** Every source file reachable from main.tsx through static imports (type-only imports don't count). */
function staticGraph(): Set<string> {
  const seen = new Set<string>();
  const todo = [resolve(SRC, 'main.tsx')];
  while (todo.length) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const code = readFileSync(file, 'utf8');
    for (const m of code.matchAll(STATIC)) {
      const next = resolveFile(file, m[1]!);
      if (next) todo.push(next);
    }
  }
  return new Set([...seen].map((f) => f.slice(SRC.length + 1).replace(/\\/g, '/')));
}

/** Loaded later (installed app only, or on a click): never in the first chunk. */
const LATER = [
  'lib/offline/sync.ts',
  'lib/offline/send.ts',
  'lib/offline/outbox.ts',
  'lib/offline/optimistic.ts',
  'lib/offline/follow.ts',
  'lib/offline/filters.ts',
  'lib/offline/persist.ts',
  'lib/offline/task-actions.ts',
  'lib/offline/blobs.ts',
  'components/offline/SyncPanel.tsx',
  'components/offline/ClashReview.tsx',
  // The installed app's top-bar chip (a tab shows SyncStatus) and the offline database (opened when used).
  'components/offline/OfflineChip.tsx',
  'components/offline/useSyncItems.ts',
  'components/offline/sync-words.ts',
  'lib/offline/db.ts',
  // The installed app's guard (the lock decision itself is made there, before the first render, installed app only).
  'lib/offline/guard.ts',
];

describe('the first chunk (static imports from main.tsx)', () => {
  it('holds none of the offline sync, outbox, restore, Sync panel or clash review modules', () => {
    const graph = staticGraph();
    expect(graph.has('App.tsx')).toBe(true);
    expect(graph.has('components/AppShell.tsx')).toBe(true);
    expect(LATER.filter((f) => graph.has(f))).toEqual([]);
  });

  it('keeps what must decide before the first render: the offline lock and the mode', () => {
    const graph = staticGraph();
    expect(graph.has('lib/offline/lock.ts')).toBe(true);
    expect(graph.has('lib/offline/mode.ts')).toBe(true);
  });
});

describe('loading the installed app’s offline code (lib/offline/lazy)', () => {
  it('a normal tab: the guard starts nothing, so the sync and restore code are never imported', async () => {
    const { startOffline } = await import('./lazy');
    const loadCache = vi.fn();
    const loadSync = vi.fn();
    const guard = vi.fn();
    const stop = await startOffline({ mode: () => 'tab', loadCache, loadSync, guard });
    stop();
    expect(guard).not.toHaveBeenCalled();
    expect(loadCache).not.toHaveBeenCalled();
    expect(loadSync).not.toHaveBeenCalled();
  });

  it('a normal tab: asking for a sync (another company picked) imports nothing', async () => {
    const { requestSyncLater } = await import('./lazy');
    const loadSync = vi.fn();
    requestSyncLater({ mode: () => 'tab', loadSync });
    expect(loadSync).not.toHaveBeenCalled();
  });

  it('the installed app: the sync is imported and started; stopping before it loaded stops it once loaded', async () => {
    const { lazyStart } = await import('./lazy');
    const stopped = vi.fn();
    let release!: () => void;
    const loaded = new Promise<void>((r) => (release = r));
    const start = vi.fn(() => stopped);
    const stop = lazyStart(async () => {
      await loaded;
      return start;
    });
    stop();
    release();
    await vi.waitFor(() => expect(stopped).toHaveBeenCalledTimes(1));
    // Not stopped: it runs, and the returned stop stops it.
    const running = vi.fn();
    const stop2 = lazyStart(async () => () => running);
    await new Promise((r) => setTimeout(r, 0));
    expect(running).not.toHaveBeenCalled();
    stop2();
    expect(running).toHaveBeenCalledTimes(1);
  });

  it('the installed app: asking for a sync imports it and asks', async () => {
    const { requestSyncLater } = await import('./lazy');
    const requestSync = vi.fn();
    requestSyncLater({ mode: () => 'installed', loadSync: async () => ({ requestSync }) });
    await vi.waitFor(() => expect(requestSync).toHaveBeenCalledTimes(1));
  });
});
