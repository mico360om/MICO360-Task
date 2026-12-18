/**
 * Speed (Dec 2026): the project page's Overview shows one meeting (under way, else the next, else the latest held)
 * and the figures — `GET /projects/:id/meetings-overview?view=glance` answers just those (a big project's full
 * overview, every meeting and action item of the year, is 100 KB+). The Meetings tab still reads it in full.
 */
export function meetingsGlance<
  M extends { id: string; phase: string; startAt: string | Date },
  O extends { meetings: M[]; decisions: unknown[]; actionItems: unknown[]; series: unknown[]; stats: { nextMeetingId?: string | null } },
>(full: O): O {
  const nextId = full.stats.nextMeetingId ?? null;
  const time = (x: M) => new Date(x.startAt).getTime();
  const latestHeld = full.meetings.filter((x) => x.phase === 'completed').sort((a, b) => time(b) - time(a))[0] ?? null;
  const meetings = full.meetings.filter((x) => x.phase === 'ongoing' || x.id === nextId || x === latestHeld);
  return { ...full, meetings, decisions: [], actionItems: [], series: [] };
}
