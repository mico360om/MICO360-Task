import { Prisma } from '@prisma/client';

/**
 * Offline app: the id the installed app gives a row it makes offline (task, comment, checklist item), sent as
 * `X-Client-Id`. A repeat of the same create by the same person returns the row the first send made (200)
 * instead of making a second one. Unique per creator (per task for checklist items) in the database.
 */
const CLIENT_ID = /^[A-Za-z0-9_.:-]{1,40}$/;

/** The request's client id, or undefined when there is none or it isn't one (longer than the column, odd characters). */
export function clientIdOf(req: { headers: Record<string, unknown> }): string | undefined {
  const v = req.headers['x-client-id'];
  const id = String(Array.isArray(v) ? v[0] : (v ?? '')).trim();
  return CLIENT_ID.test(id) ? id : undefined;
}

/** A repository's save hit the client-id unique index: another send of the same create saved first. */
export class ClientIdTakenError extends Error {
  constructor() {
    super('A row with this client id was already made.');
    this.name = 'ClientIdTakenError';
  }
}

/** The create was a repeat: `existing` is the row the first send made (the route answers it with 200). */
export class RepeatedCreateError<T = unknown> extends Error {
  readonly existing: T;
  constructor(existing: T) {
    super('This was already created.');
    this.name = 'RepeatedCreateError';
    this.existing = existing;
  }
}

/** A Prisma unique-index failure on a client-id index (MySQL names the index: `…_clientId_key`). */
export function isClientIdConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  const target = (err.meta as { target?: unknown } | undefined)?.target;
  const text = Array.isArray(target) ? target.join(',') : String(target ?? '');
  return /clientId/i.test(text);
}
