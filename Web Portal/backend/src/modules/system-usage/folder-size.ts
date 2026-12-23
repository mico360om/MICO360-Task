import { readdir, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

/** Is `child` the folder `parent` or inside it? */
const inside = (child: string, parent: string) => {
  const c = resolve(child).toLowerCase();
  const p = resolve(parent).toLowerCase();
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep);
};

/** Bytes of every file under a folder, leaving out the folders in `skip`. A folder that can't be read counts 0. */
export async function folderBytes(dir: string, skip: string[] = []): Promise<number> {
  if (skip.some((s) => inside(dir, s))) return 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await folderBytes(p, skip);
    else if (e.isFile()) total += (await stat(p).catch(() => null))?.size ?? 0;
  }
  return total;
}

/** Several folders counted once each: a folder inside another one of the list is not counted twice. */
export async function foldersBytes(dirs: string[], skip: string[] = []): Promise<number> {
  const roots = dirs.filter((d, i) => !dirs.some((o, j) => j !== i && inside(d, o) && (resolve(d).toLowerCase() !== resolve(o).toLowerCase() || j < i)));
  let total = 0;
  for (const d of roots) total += await folderBytes(d, skip);
  return total;
}

/**
 * Keeps a slow count for a while; people asking at the same moment share one count. With `background`, nobody waits
 * once there is a value to show: an out-of-date value (or, before the first count, `whileCold`'s — the last saved one)
 * is given at once and the new count replaces it when it is done. A failed count keeps the old value.
 */
export function cached<T>(
  read: () => Promise<T>,
  keepMs: number,
  now: () => number = Date.now,
  opts: { background?: boolean; whileCold?: () => Promise<T | null> } = {},
): () => Promise<T> {
  let at = -Infinity;
  let has = false;
  let value: T;
  let running: Promise<T> | null = null;
  const count = () =>
    (running ??= read()
      .then((v) => {
        value = v;
        has = true;
        at = now();
        return v;
      })
      .finally(() => {
        running = null;
      }));
  return async () => {
    if (has && now() - at < keepMs) return value;
    const fresh = count();
    if (!opts.background) return fresh;
    fresh.catch(() => undefined);
    if (has) return value;
    const saved = opts.whileCold ? await opts.whileCold().catch(() => null) : null;
    return saved ?? fresh;
  };
}
