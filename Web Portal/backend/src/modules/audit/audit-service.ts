import type { AuditListQuery, AuditRecord, AuditRepository, CreateAuditData } from './audit-repository';

export interface AuditServiceDeps {
  audit: AuditRepository;
  /**
   * 1.22.3: the tasks among a page's entity ids — each one's current number and title (a task in the
   * trash too; one deleted for good is left out). The Audit page names a task's entries by them.
   */
  tasks?: (ids: readonly string[]) => Promise<Array<{ id: string; key: string; title: string }>>;
  /**
   * The people among a page's user ids — also a deleted account or a client account, whom the people
   * directory leaves out — so the Audit page names who did it instead of showing an internal id.
   */
  people?: (ids: readonly string[]) => Promise<Array<{ id: string; firstName: string; lastName: string; username: string }>>;
  /** Go-live: the projects among a page's entity ids (the Entity column names them). */
  projects?: (ids: readonly string[]) => Promise<Array<{ id: string; name: string }>>;
  /** Go-live: the meetings among a page's entity ids. */
  meetings?: (ids: readonly string[]) => Promise<Array<{ id: string; title: string }>>;
}

/** What an entry is about, by name (go-live): a person, a project or a meeting. A task has its own `task`. */
export type AuditEntity = { kind: 'user' | 'project' | 'meeting'; name: string };

/** An entry as the Audit page reads it: 1.22.3 adds the task it is about (its number now, and title), or null. */
export type AuditEntry = AuditRecord & {
  task: { key: string; title: string } | null;
  userName: string | null;
  entity: AuditEntity | null;
  /** Sign in as (12 Dec 2026): the administrator who did it as `userName` ("Admin X as User Y"); null: the person. */
  actedByName: string | null;
};

export const REDACTED = '[redacted]';

// Field names that hold credentials. `modelKey` and similar identifiers are deliberately not matched.
const SECRET_FIELD = /password|passwd|token|secret|api[-_]?key|private[-_]?key|authorization|cookie|^key$/i;

/** Deep copy of a before/after snapshot with secret-looking fields masked. */
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 20 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_FIELD.test(k) && v !== null && v !== undefined && v !== '' ? REDACTED : redactSecrets(v, depth + 1);
  }
  return out;
}

const personName = (p: { firstName: string; lastName: string; username: string }) => `${p.firstName} ${p.lastName}`.trim() || p.username.replace(/~deleted-.*$/, '');

export function createAuditService({ audit, tasks, people, projects, meetings }: AuditServiceDeps) {
  /** Record an entry; secrets are masked before they are stored. */
  async function record(data: CreateAuditData): Promise<AuditRecord> {
    return audit.create({ ...data, oldValue: redactSecrets(data.oldValue), newValue: redactSecrets(data.newValue) });
  }

  /**
   * Newest-first page of entries; secrets are masked again on the way out (covers entries written
   * before masking). 1.22.3: an entry about a task names it (`task`: its current number and title).
   */
  async function list(query: AuditListQuery = {}): Promise<AuditEntry[]> {
    const rows = await audit.list(query);
    const ids = [...new Set(rows.map((r) => r.entityId).filter((id): id is string => !!id))];
    const found = new Map((tasks && ids.length ? await tasks(ids) : []).map((t) => [t.id, { key: t.key, title: t.title }]));
    const userIds = [...new Set(rows.flatMap((r) => [r.userId, r.actedById]).filter((id): id is string => !!id))];
    // One people lookup a page: who did it, and the people the entries are about (go-live: Entity by name).
    const otherIds = ids.filter((id) => !found.has(id));
    const personIds = [...new Set([...userIds, ...otherIds])];
    const [persons, projectRows, meetingRows] = await Promise.all([
      people && personIds.length ? people(personIds) : [],
      projects && otherIds.length ? projects(otherIds) : [],
      meetings && otherIds.length ? meetings(otherIds) : [],
    ]);
    const names = new Map(persons.map((p) => [p.id, personName(p)]));
    const entities = new Map<string, AuditEntity>();
    for (const m of meetingRows) entities.set(m.id, { kind: 'meeting', name: m.title });
    for (const p of projectRows) entities.set(p.id, { kind: 'project', name: p.name });
    for (const p of persons) if (otherIds.includes(p.id)) entities.set(p.id, { kind: 'user', name: personName(p) });
    return rows.map((r) => {
      const task = (r.entityId && found.get(r.entityId)) || null;
      return {
        ...r,
        oldValue: redactSecrets(r.oldValue),
        newValue: redactSecrets(r.newValue),
        task,
        userName: (r.userId && names.get(r.userId)) || null,
        actedById: r.actedById ?? null,
        actedByName: r.actedById ? names.get(r.actedById) || 'An administrator' : null,
        entity: (!task && r.entityId && entities.get(r.entityId)) || null,
      };
    });
  }

  /** Every module the log holds, A–Z. */
  async function modules(): Promise<string[]> {
    return audit.modules();
  }

  return { record, list, modules };
}

export type AuditService = ReturnType<typeof createAuditService>;
