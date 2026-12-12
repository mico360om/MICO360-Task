import type { AuditRepository } from '../audit/audit-repository';

/**
 * 1.26.0 (owner, 2 Dec 2026): a meeting's History — who changed what, and when. Kept in the audit log
 * (module 'meetings', entityId = the meeting), so the admin Audit log shows the same entries.
 *
 * Actions: meeting.created / updated / cancelled / deleted / duplicated / invites_sent,
 * attendee.added / removed / changed, agenda.added / changed / moved / removed,
 * action.added / changed / removed, note.changed / removed (someone else's), minutes.sent / saved /
 * approved / reopened.
 */
export const MEETING_HISTORY_MODULE = 'meetings';

export interface MeetingHistoryEntryInput {
  meetingId: string;
  actorId: string;
  action: string;
  oldValue?: unknown;
  newValue?: unknown;
}

export interface MeetingHistoryEntry {
  id: string;
  at: string;
  actorId: string | null;
  action: string;
  oldValue: unknown;
  newValue: unknown;
  /** Sign in as (12 Dec 2026): the administrator who made the change as `actorId` (administrators only see it). */
  actedById?: string | null;
}

export interface MeetingHistoryPage {
  entries: MeetingHistoryEntry[];
  /** Pass as `before` for the next (older) page ("<time>|<id>": entries of the same moment are never skipped); null at the end. */
  next: string | null;
}

export interface MeetingHistory {
  /** Best-effort: a change is never refused or slowed by a log that can't be written. */
  record(entry: MeetingHistoryEntryInput, opts?: { coalesceMs?: number }): Promise<void>;
  list(meetingId: string, opts?: { limit?: number; before?: string }): Promise<MeetingHistoryPage>;
}

export interface MeetingHistoryDeps {
  audit: AuditRepository;
  now?: () => Date;
  logger?: { warn(msg: string, ctx?: Record<string, unknown>): void };
}

export function createMeetingHistory({ audit, now = () => new Date(), logger }: MeetingHistoryDeps): MeetingHistory {
  return {
    async record(entry, opts) {
      try {
        if (opts?.coalesceMs) {
          const since = new Date(now().getTime() - opts.coalesceMs);
          const recent = await audit.list({ module: MEETING_HISTORY_MODULE, entityId: entry.meetingId, from: since, limit: 20 });
          if (recent.some((r) => r.userId === entry.actorId && r.action === entry.action)) return;
        }
        await audit.create({
          module: MEETING_HISTORY_MODULE,
          entityId: entry.meetingId,
          userId: entry.actorId,
          action: entry.action,
          oldValue: entry.oldValue ?? null,
          newValue: entry.newValue ?? null,
        });
      } catch (err) {
        logger?.warn('meeting history: an entry could not be kept', { err, meetingId: entry.meetingId, action: entry.action });
      }
    },

    async list(meetingId, opts = {}) {
      const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
      // The cursor is the last entry shown: its time and id (newest first, then id, as the log orders them).
      const [at, lastId] = (opts.before ?? '').split('|');
      const t = at ? new Date(at) : null;
      const cursor = t && !Number.isNaN(t.getTime()) ? { t: t.getTime(), id: lastId ?? '' } : null;
      const SAME_MOMENT = 50; // entries of the cursor's own moment read again, then skipped
      const rows = await audit.list({ module: MEETING_HISTORY_MODULE, entityId: meetingId, before: cursor ? new Date(cursor.t + 1) : undefined, limit: limit + 1 + (cursor ? SAME_MOMENT : 0) });
      const after = cursor ? rows.filter((r) => r.createdAt.getTime() < cursor.t || (r.createdAt.getTime() === cursor.t && r.id < cursor.id)) : rows;
      const page = after.slice(0, limit);
      const last = page[page.length - 1];
      return {
        entries: page.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), actorId: r.userId, action: r.action, oldValue: r.oldValue, newValue: r.newValue, actedById: r.actedById ?? null })),
        next: after.length > limit && last ? `${last.createdAt.toISOString()}|${last.id}` : null,
      };
    },
  };
}

/** The meeting details History shows, in the order it lists them. */
const DETAIL_FIELDS = ['title', 'startAt', 'endAt', 'timeZone', 'location', 'onlineLink', 'description', 'category', 'status', 'organizerId', 'projectId', 'recurrenceRule'] as const;

const plain = (v: unknown): unknown => (v instanceof Date ? v.toISOString() : v === undefined ? null : v);

/** What changed between two versions of a meeting, as { field: old } / { field: new } — null when nothing did. */
export function detailChanges(beforeRec: object, afterRec: object): { oldValue: Record<string, unknown>; newValue: Record<string, unknown> } | null {
  const before = beforeRec as Record<string, unknown>;
  const after = afterRec as Record<string, unknown>;
  const oldValue: Record<string, unknown> = {};
  const newValue: Record<string, unknown> = {};
  for (const f of DETAIL_FIELDS) {
    const a = plain(before[f]);
    const b = plain(after[f]);
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      oldValue[f] = a;
      newValue[f] = b;
    }
  }
  return Object.keys(newValue).length ? { oldValue, newValue } : null;
}
