/**
 * Prisma 7 — what the database driver said. With a driver adapter (lib/prisma-adapter) a failure the driver
 * reports is a known request error (P2010 for raw SQL, P2039 "Database error" for a model call, P2034 for a
 * deadlock…) carrying the driver's own answer in `meta.driverAdapterError.cause`:
 *   { kind: 'mysql', code: 1020, message: 'Record has changed since last read in table …', cause?: '…' }
 * The MariaDB driver's own codes are 45000–45999 (45028: no connection could be had from the pool in time —
 * its `cause` then says why: "connect ECONNREFUSED…", "Access denied…", "Unknown database…").
 * Prisma 5/6 put the server's code in `meta.code` (raw SQL) or in the message's words instead.
 */
export interface DriverCause {
  /** The kind Prisma gave it ('mysql' for a server or driver error; 'TransactionWriteConflict', …). */
  kind: string | null;
  /** The server's (1020, 1213…) or the driver's (45028…) error number, as text. */
  code: string | null;
  message: string | null;
  /** What the driver says caused it (a pool timeout's reason), without its "(conn:…)" prefix. */
  detail: string | null;
}

export function driverCause(err: unknown): DriverCause | null {
  try {
    const meta = (err as { meta?: unknown } | null)?.meta;
    if (!meta || typeof meta !== 'object') return null;
    const adapterError = (meta as { driverAdapterError?: unknown }).driverAdapterError;
    const cause = adapterError && typeof adapterError === 'object' ? (adapterError as { cause?: unknown }).cause : null;
    if (!cause || typeof cause !== 'object') return null;
    const c = cause as { kind?: unknown; code?: unknown; originalCode?: unknown; message?: unknown; originalMessage?: unknown; cause?: unknown };
    const code = typeof c.code === 'number' || typeof c.code === 'string' ? String(c.code) : typeof c.originalCode === 'string' ? c.originalCode : null;
    const message = typeof c.message === 'string' ? c.message : typeof c.originalMessage === 'string' ? c.originalMessage : null;
    const detail = typeof c.cause === 'string' ? c.cause.replace(/^\(conn:[^)]*\)\s*/, '') : null;
    return { kind: typeof c.kind === 'string' ? c.kind : null, code, message, detail };
  } catch {
    return null;
  }
}

/**
 * What a unique-index failure (P2002) names, as text: Prisma 5/6's `meta.target` (an index name or field list),
 * or Prisma 7's `meta.driverAdapterError.cause.constraint` (`{ index }` — MySQL/MariaDB name the index, e.g.
 * `projects_code_key` — or `{ fields }`). '' when it names nothing.
 */
export function uniqueTarget(err: unknown): string {
  try {
    const meta = (err as { meta?: unknown } | null)?.meta as { target?: unknown; driverAdapterError?: { cause?: { constraint?: { index?: unknown; fields?: unknown } } } } | undefined;
    const target = meta?.target;
    if (Array.isArray(target)) return target.join(',');
    if (typeof target === 'string') return target;
    const constraint = meta?.driverAdapterError?.cause?.constraint;
    if (typeof constraint?.index === 'string') return constraint.index;
    if (Array.isArray(constraint?.fields)) return constraint.fields.join(',');
    return '';
  } catch {
    return '';
  }
}
