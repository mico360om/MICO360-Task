import { currentActedBy } from '../../lib/acted-by';

export interface AuditRecord {
  id: string;
  userId: string | null;
  action: string;
  module: string;
  entityId: string | null;
  oldValue: unknown;
  newValue: unknown;
  ip: string | null;
  createdAt: Date;
  /** Sign in as (12 Dec 2026): the administrator who did it while signed in as `userId`; null: the person themselves. */
  actedById?: string | null;
}

export interface CreateAuditData {
  userId?: string | null;
  action: string;
  module: string;
  entityId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  ip?: string | null;
  /** Sign in as: who really did it. Default: the administrator signed in as the person for the current work (lib/acted-by). */
  actedById?: string | null;
}

/** A newest-first page of audit entries. */
export interface AuditListQuery {
  /** Page size. Default 100. */
  limit?: number;
  /** Cursor: only entries created strictly before this instant. */
  before?: Date;
  module?: string;
  userId?: string;
  /** 1.26: one thing's entries (a meeting's History). */
  entityId?: string;
  /** Only entries created at or after this instant. */
  from?: Date;
  /** Only entries created strictly before this instant. */
  to?: Date;
}

export interface AuditRepository {
  create(data: CreateAuditData): Promise<AuditRecord>;
  list(query?: AuditListQuery): Promise<AuditRecord[]>;
  /** Every module the log holds, A–Z (for the module filter: a page of entries holds only some). */
  modules(): Promise<string[]>;
}

/** In-memory implementation with the same filtering and ordering as the Prisma one (tests / dev). */
export function createMemoryAuditRepository(now: () => Date = () => new Date()): AuditRepository & { rows: AuditRecord[] } {
  const rows: AuditRecord[] = [];
  let seq = 0;
  return {
    rows,
    async create(data) {
      const a: AuditRecord = {
        id: `au${String(seq++).padStart(6, '0')}`,
        userId: data.userId ?? null,
        action: data.action,
        module: data.module,
        entityId: data.entityId ?? null,
        oldValue: data.oldValue ?? null,
        newValue: data.newValue ?? null,
        ip: data.ip ?? null,
        createdAt: now(),
        actedById: data.actedById ?? currentActedBy(),
      };
      rows.push(a);
      return a;
    },
    async list(q = {}) {
      return rows
        .filter(
          (r) =>
            (!q.module || r.module === q.module) &&
            (!q.userId || r.userId === q.userId) &&
            (!q.entityId || r.entityId === q.entityId) &&
            (!q.before || r.createdAt < q.before) &&
            (!q.from || r.createdAt >= q.from) &&
            (!q.to || r.createdAt < q.to),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
        .slice(0, q.limit ?? 100);
    },
    async modules() {
      return [...new Set(rows.map((r) => r.module))].sort();
    },
  };
}
