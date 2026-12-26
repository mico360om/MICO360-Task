import { createHash } from 'node:crypto';

/**
 * Small copies of attached pictures (the project page's Photos tab, 27 Dec 2026): `/uploads/<key>?…&small=1`. They
 * are made on the file route itself, after its whole check (file-route.ts), so there is no second way to a file.
 *
 * Kept in memory only, at most `maxBytes` of them (the least recently used go first): nothing more is stored on disk,
 * so an erased picture leaves nothing behind and backups stay as they are. A copy is made once however many ask, one at
 * a time; when it can't be made (no picture library, a damaged file, too many waiting) the picture itself is sent.
 */
export interface SmallCopies {
  /** The browser's own copy is still right when it has this (a stored file never changes under its name). */
  etag(storageKey: string): string;
  /** The small JPEG, or null: send the picture itself. Never throws. */
  get(storageKey: string): Promise<Buffer | null>;
}

export interface SmallCopiesDeps {
  /** A stored file's bytes (null or an error when it is gone). */
  read: (storageKey: string) => Promise<Buffer | null>;
  /** A small JPEG of it (image-shrink toThumbnail), or null when it can't be read. */
  make: (content: Buffer) => Promise<Buffer | null>;
  /** False when copies can't be made on this server (the picture library didn't load). */
  canMake?: () => boolean;
  /** All the copies kept, in bytes. Default 24 MB: some 1,500 pictures. */
  maxBytes?: number;
  /** Copies waiting to be made; more are answered with the picture itself. */
  maxWaiting?: number;
}

const PICTURE = /\.(?:jpe?g|png|webp|gif)$/i;
/** What an entry costs beside its bytes (its name, and a failure that is remembered). */
const ENTRY_COST = 300;

/** Can this stored file have a small copy (by its name's ending, which the server gave it)? */
export const hasSmallCopy = (storageKey: string): boolean => PICTURE.test(storageKey);

export function createSmallCopies(deps: SmallCopiesDeps): SmallCopies {
  const maxBytes = deps.maxBytes ?? 24 * 1024 * 1024;
  const maxWaiting = deps.maxWaiting ?? 200;
  const kept = new Map<string, Buffer | null>();
  const making = new Map<string, Promise<Buffer | null>>();
  let bytes = 0;
  let turn: Promise<unknown> = Promise.resolve();
  const cost = (b: Buffer | null) => ENTRY_COST + (b?.length ?? 0);

  function keep(key: string, copy: Buffer | null): void {
    if (cost(copy) > maxBytes) return;
    kept.set(key, copy);
    bytes += cost(copy);
    for (const [oldest, b] of kept) {
      if (bytes <= maxBytes) break;
      kept.delete(oldest);
      bytes -= cost(b);
    }
  }

  return {
    etag: (key) => `"small-${createHash('sha256').update(key).digest('base64url').slice(0, 22)}"`,
    async get(key) {
      if (!hasSmallCopy(key) || deps.canMake?.() === false) return null;
      const hit = kept.get(key);
      if (hit !== undefined) {
        kept.delete(key);
        kept.set(key, hit);
        return hit;
      }
      const already = making.get(key);
      if (already) return already;
      if (making.size >= maxWaiting) return null;
      const job = turn.then(async () => {
        const raw = await deps.read(key).catch(() => null);
        if (!raw) return null; // gone, or not readable just now: asked again next time
        const copy = await deps.make(raw).catch(() => null);
        keep(key, copy);
        return copy;
      });
      turn = job.catch(() => undefined);
      making.set(key, job);
      try {
        return await job;
      } catch {
        return null;
      } finally {
        making.delete(key);
      }
    },
  };
}
