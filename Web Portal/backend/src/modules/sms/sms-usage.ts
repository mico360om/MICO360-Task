import { shiftDay, zonedDay, zonedInstant } from '../../lib/working-days';
import type { SmsRow } from './sms-store';

/**
 * SMS usage (owner, 12 Dec 2026) — System Settings → SMS → SMS log, the Usage card. "Given to the gateway" (accepted)
 * is what the SIM pays for; beside it: delivered (of those), failed, and not sent (country not allowed). Days and months
 * are the company's (its time zone). Test messages count (they are paid for too) and have their own line.
 *
 * A row counts in a period by its own time: accepted and delivered by when the gateway took it, failed by when it
 * failed, not sent by when it was made.
 */

export interface UsageCounts {
  accepted: number;
  delivered: number;
  failed: number;
  blocked: number;
}

export interface UsageLine extends UsageCounts {
  key: string;
  name: string;
}

export const USAGE_WORDS = { tests: 'Test messages', noProject: 'No project', unknownPerson: 'Unknown person' } as const;
export const USAGE_TOP_PEOPLE = 20;

const zero = (): UsageCounts => ({ accepted: 0, delivered: 0, failed: 0, blocked: 0 });
const within = (d: Date | null, from: Date, to: Date) => !!d && d.getTime() >= from.getTime() && d.getTime() < to.getTime();

/** 'YYYY-MM' → its first moment and the next month's, in the time zone. */
export function monthRange(month: string, timeZone: string): { from: Date; to: Date } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: zonedInstant(`${month}-01`, '00:00', timeZone), to: zonedInstant(`${next}-01`, '00:00', timeZone) };
}

function add(c: UsageCounts, r: SmsRow, from: Date, to: Date): void {
  if (within(r.acceptedAt, from, to)) {
    c.accepted++;
    if (r.status === 'DELIVERED') c.delivered++;
  }
  if (r.status === 'FAILED' && within(r.failedAt, from, to)) c.failed++;
  if (r.status === 'BLOCKED' && within(r.createdAt, from, to)) c.blocked++;
}

export function usageCounts(rows: SmsRow[], from: Date, to: Date): UsageCounts {
  const c = zero();
  for (const r of rows) add(c, r, from, to);
  return c;
}

/** The day a row counts on (company time): when the gateway took it, failed, or was made. */
function dayOf(r: SmsRow, timeZone: string): string {
  return zonedDay(r.acceptedAt ?? (r.status === 'FAILED' && r.failedAt ? r.failedAt : r.createdAt), timeZone);
}

export interface UsageSummaryInput {
  rows: SmsRow[];
  month: string;
  timeZone: string;
  names: Map<string, string>;
  /** Each task's project. */
  projects: Map<string, { id: string; name: string }>;
}

export function summarizeUsage({ rows, month, timeZone, names, projects }: UsageSummaryInput) {
  const { from, to } = monthRange(month, timeZone);
  const days: string[] = [];
  for (let d = `${month}-01`; d.startsWith(month); d = shiftDay(d, 1)) days.push(d);
  const byDay = new Map(days.map((d) => [d, zero()]));
  const people = new Map<string, UsageLine>();
  const projectLines = new Map<string, UsageLine>();
  const line = (m: Map<string, UsageLine>, key: string, name: string) => {
    let l = m.get(key);
    if (!l) m.set(key, (l = { key, name, ...zero() }));
    return l;
  };
  for (const r of rows) {
    const one = zero();
    add(one, r, from, to);
    if (!one.accepted && !one.failed && !one.blocked) continue;
    const merge = (c: UsageCounts) => {
      c.accepted += one.accepted;
      c.delivered += one.delivered;
      c.failed += one.failed;
      c.blocked += one.blocked;
    };
    const day = byDay.get(dayOf(r, timeZone));
    if (day) merge(day);
    const test = r.kind === 'TEST';
    merge(test ? line(people, 'TEST', USAGE_WORDS.tests) : line(people, r.userId ?? '', (r.userId && names.get(r.userId)) || USAGE_WORDS.unknownPerson));
    const p = r.taskId ? projects.get(r.taskId) : undefined;
    merge(test ? line(projectLines, 'TEST', USAGE_WORDS.tests) : p ? line(projectLines, p.id, p.name) : line(projectLines, '', USAGE_WORDS.noProject));
  }
  const order = (a: UsageLine, b: UsageLine) => (a.key === 'TEST' ? 1 : b.key === 'TEST' ? -1 : b.accepted - a.accepted || b.failed + b.blocked - (a.failed + a.blocked) || a.name.localeCompare(b.name));
  const sortedPeople = [...people.values()].sort(order);
  return {
    month,
    byDay: days.map((day) => ({ day, ...byDay.get(day)! })),
    byPerson: [...sortedPeople.filter((l) => l.key !== 'TEST').slice(0, USAGE_TOP_PEOPLE), ...sortedPeople.filter((l) => l.key === 'TEST')],
    byProject: [...projectLines.values()].sort(order),
  };
}
