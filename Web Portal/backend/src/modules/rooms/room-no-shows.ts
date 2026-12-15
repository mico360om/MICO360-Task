/**
 * Room AI (16 Dec 2026), no-show warnings: who often books a room with door check-in and doesn't come. Pure — the
 * service (room-ai.ts) loads the last 60 days of bookings in rooms with check-in on and sends the reminders.
 *
 * A no-show: released because nobody checked in, or ended still not checked in. A show: checked in (or ended early
 * after check-in). Released BEFORE its start (the organiser let it go), cancelled, declined or still to come: not
 * counted. Risky: 50% or more no-shows over at least 4 bookings — the repeating meeting's own when it has 4, else the
 * organiser's.
 */

export const NO_SHOW_DAYS = 60;
export const MIN_SAMPLES = 4;
export const RISK_RATE = 0.5;

export interface PastBooking {
  organizerId: string;
  /** The repeating meeting it is a date of (seriesKeyOf), or null. */
  seriesKey: string | null;
  status: string;
  startAt: Date;
  endAt: Date;
  checkedInAt: Date | null;
  freedAt: Date | null;
}

export function outcomeOf(b: PastBooking, now: Date): 'show' | 'no-show' | null {
  if (b.endAt.getTime() > now.getTime() && b.status !== 'RELEASED') return null;
  if (b.startAt.getTime() > now.getTime()) return null;
  switch (b.status) {
    case 'CHECKED_IN':
      return 'show';
    case 'ENDED_EARLY':
      return b.checkedInAt ? 'show' : null;
    case 'RELEASED':
      return b.freedAt && b.freedAt.getTime() < b.startAt.getTime() ? null : 'no-show';
    case 'CONFIRMED':
      return b.checkedInAt ? 'show' : 'no-show';
    default:
      return null;
  }
}

export interface Tally {
  samples: number;
  noShows: number;
}
export interface NoShowRates {
  byOrganizer: Map<string, Tally>;
  bySeries: Map<string, Tally>;
}

/** Shows and no-shows of the last 60 days, per organiser and per repeating meeting. */
export function noShowRates(list: readonly PastBooking[], now: Date): NoShowRates {
  const since = now.getTime() - NO_SHOW_DAYS * 86_400_000;
  const byOrganizer = new Map<string, Tally>();
  const bySeries = new Map<string, Tally>();
  const add = (map: Map<string, Tally>, key: string, noShow: boolean) => {
    const t = map.get(key) ?? { samples: 0, noShows: 0 };
    t.samples++;
    if (noShow) t.noShows++;
    map.set(key, t);
  };
  for (const b of list) {
    if (b.startAt.getTime() < since) continue;
    const o = outcomeOf(b, now);
    if (!o) continue;
    add(byOrganizer, b.organizerId, o === 'no-show');
    if (b.seriesKey) add(bySeries, b.seriesKey, o === 'no-show');
  }
  return { byOrganizer, bySeries };
}

const risky = (t: Tally | undefined): t is Tally => !!t && t.samples >= MIN_SAMPLES && t.noShows / t.samples >= RISK_RATE;
const rateOf = (t: Tally) => Math.round((t.noShows / t.samples) * 100) / 100;

/** Is an upcoming booking likely to be a no-show? Its series' record when it has enough, else its organiser's. */
export function riskOf(b: { organizerId: string; seriesKey: string | null }, rates: NoShowRates): ({ basis: 'series' | 'organizer'; rate: number } & Tally) | null {
  const series = b.seriesKey ? rates.bySeries.get(b.seriesKey) : undefined;
  if (series && series.samples >= MIN_SAMPLES) return risky(series) ? { basis: 'series', ...series, rate: rateOf(series) } : null;
  const own = rates.byOrganizer.get(b.organizerId);
  return risky(own) ? { basis: 'organizer', ...own, rate: rateOf(own) } : null;
}

/** Repeating meetings that often leave their room empty (the weekly list), worst first. */
export function repeatSeries(rates: NoShowRates): Array<{ seriesKey: string } & Tally & { rate: number }> {
  return [...rates.bySeries]
    .filter(([, t]) => risky(t))
    .map(([seriesKey, t]) => ({ seriesKey, ...t, rate: rateOf(t) }))
    .sort((a, b) => b.rate - a.rate || b.noShows - a.noShows || a.seriesKey.localeCompare(b.seriesKey));
}

/** The repeating meeting a meeting belongs to: its first meeting's id (a single meeting: none). */
export function seriesKeyOf(m: { id: string; recurrenceParentId: string | null; recurrenceRule: unknown } | null): string | null {
  if (!m) return null;
  if (m.recurrenceParentId) return m.recurrenceParentId;
  return m.recurrenceRule ? m.id : null;
}
