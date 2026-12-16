import type { DoorBooking } from '../../../../api/rooms';
import type { AgendaRow } from '../../door-layout';
import { seatingWord, timeRange } from '../../door-layout';
import { DoorFacilities } from '../DoorFacilities';
import { moreLaterToday, seatsOf, u, type DoorOrientation } from '../door-kit';
import { CompanyBadge, DOOR_COLOURS as C, MeetingTitle, ProjectTag, SOFT_CARD, fs } from '../parts';
import { FitList } from '../fit';
import type { DoorController } from '../useDoorController';
import { t } from '../../../../lib/i18n';

export interface TemplateProps {
  ctl: DoorController;
  orientation: DoorOrientation;
  /** The screen's measured size (px; null before the first measure) — Classic's compact tier on short screens. */
  size?: { w: number; h: number } | null;
}

type Tone = 'light' | 'dark' | 'colour';
const sub = (tone: Tone) => (tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.85)');

/** Who booked it: the company logo, the organizer and the company's name (nothing for a private booking). */
export function Booker({ booking, tone, size = 5.5 }: { booking: DoorBooking; tone: Tone; size?: number }) {
  if (booking.private) return <p style={{ ...fs(1.9), color: sub(tone) }}>{t('Private booking')}</p>;
  if (!booking.organizerName && !booking.company && !booking.project) return null;
  return (
    <div className="flex min-w-0 flex-col" style={{ gap: u(0.9) }}>
      {booking.project ? <ProjectTag name={booking.project} color={tone === 'light' ? C.ink : '#FFFFFF'} size={2} /> : null}
    <div className="flex min-w-0 items-center" style={{ gap: u(1.4) }}>
      {booking.company ? <CompanyBadge company={booking.company} size={u(size)} ring={tone === 'light'} /> : null}
      <div className="min-w-0">
        {booking.organizerName ? (
          <p dir="auto" className="truncate font-semibold leading-snug rtl:text-right" style={fs(2.5)}>
            {booking.organizerName}
          </p>
        ) : null}
        {booking.company ? (
          <p dir="auto" className="truncate leading-snug rtl:text-right" style={{ ...fs(1.8), color: sub(tone) }}>
            {booking.company.name}
          </p>
        ) : null}
      </div>
    </div>
    </div>
  );
}

/** The featured booking: title (or Booked), who, its times and the time left. */
export function Featured({ ctl, booking, tone, titleSize = 5, lines = 2, countdown = true }: { ctl: DoorController; booking: DoorBooking; tone: Tone; titleSize?: number; lines?: 1 | 2; countdown?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col" style={{ gap: u(1.4) }} data-door-featured>
      <MeetingTitle title={booking.title} priv={booking.private} size={titleSize} lines={lines} />
      <Booker booking={booking} tone={tone} />
      <p className="font-semibold tabular-nums" style={fs(2.6)}>
        {timeRange(booking, ctl.tz)}
        {countdown && ctl.countdown ? (
          <span className="ms-3 inline-block rounded-full px-3 py-0.5 align-middle" style={{ ...fs(1.9), backgroundColor: tone === 'light' ? ctl.look.soft : 'rgba(0,0,0,0.22)', color: tone === 'light' ? ctl.look.solid : '#FFFFFF' }} data-door-countdown>
            {ctl.countdown}
          </span>
        ) : null}
      </p>
    </div>
  );
}

/** One upcoming booking as a compact line: its times, logo, title and organizer. big: larger type (Clock's Up next). */
export function UpcomingRow({ row, tone = 'light', highlight, big = false }: { row: AgendaRow; tone?: Tone; highlight?: string; big?: boolean }) {
  const [from, to] = row.when.split(' – ');
  const k = big ? 1.25 : 1;
  return (
    <div
      className="flex min-w-0 items-center rounded-2xl"
      style={{
        gap: u(1.4),
        padding: `${u(1.1 * k)} ${u(1.6)}`,
        ...(tone === 'light' ? { ...SOFT_CARD, ...(highlight ? { backgroundColor: highlight, boxShadow: 'none' } : null) } : { backgroundColor: 'rgba(255,255,255,0.07)' }),
      }}
    >
      <div className="flex-none tabular-nums leading-tight" style={{ width: u(11 * k) }}>
        <p className="font-bold" style={fs(2.3 * k)}>
          {from}
        </p>
        <p style={{ ...fs(1.5 * k), color: sub(tone) }}>{t('to {time}', { time: to })}</p>
      </div>
      {row.company ? <CompanyBadge company={row.company} size={u(4.4 * k)} ring={tone === 'light'} /> : null}
      <div className="min-w-0 flex-1">
        <p dir="auto" className="truncate font-bold leading-snug rtl:text-right" style={fs(2.3 * k)}>
          {row.title}
        </p>
        {row.organizerName ? (
          <p dir="auto" className="truncate rtl:text-right" style={{ ...fs(1.6 * k), color: sub(tone) }}>
            {row.organizerName}
          </p>
        ) : row.private ? (
          <p style={{ ...fs(1.6 * k), color: sub(tone) }}>{t('Private booking')}</p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The rest of today as a list (or a calm empty line): as many rows as fit the space it is given, then "+N more"
 * (owner rule 4 Dec 2026: a door screen never scrolls). `max`: never more than this many.
 */
export function UpcomingList({ ctl, tone = 'light', max, label = t('Later today'), includeNow = false, big = false, skip }: { ctl: DoorController; tone?: Tone; max?: number; label?: string; includeNow?: boolean; big?: boolean; skip?: string }) {
  const all = (includeNow ? ctl.agenda : ctl.upcoming).filter((r) => r.id !== skip);
  const rows = all.slice(0, max ?? 99);
  if (!rows.length) return <EmptyDay tone={tone} compact walkIn={ctl.booking} />;
  return (
    <FitList
      items={rows}
      keyOf={(r) => r.id}
      label={label}
      className="flex min-h-0 flex-1 flex-col"
      style={{ gap: u(1) }}
      itemProps={(r) => ({ 'data-agenda-row': r.isNow ? 'now' : r.isNext ? 'next' : 'later', 'aria-current': r.isNow ? 'true' : undefined })}
      render={(r) => <UpcomingRow row={r} tone={tone} highlight={r.isNow ? ctl.look.soft : undefined} big={big} />}
      extra={all.length - rows.length}
      more={(n) => <MoreLine n={n} tone={tone} />}
    />
  );
}

/**
 * Door designs pass (16 Dec 2026): the rest of today is empty — a calm calendar mark, "No more bookings today" and,
 * when the room can be booked at the door, how ("Walk in and book it here"). compact: one line (a small list box).
 */
export function EmptyDay({ tone = 'light', size = 2.6, compact = false, walkIn = false }: { tone?: Tone; size?: number; compact?: boolean; walkIn?: boolean }) {
  const mark = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none" style={{ width: u(compact ? 3.2 : size * 2.4), height: u(compact ? 3.2 : size * 2.4) }}>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4M9 14.5l2 2 4-4" />
    </svg>
  );
  if (compact) {
    return (
      <p className="flex items-center font-semibold" style={{ ...fs(2), color: sub(tone), gap: u(1.2) }} data-door-empty-day>
        {mark}
        {t('No more bookings today')}
      </p>
    );
  }
  return (
    <div className="flex flex-col items-center text-center" style={{ gap: u(1), color: sub(tone) }} data-door-empty-day>
      {mark}
      <p className="font-display font-bold" style={{ ...fs(size), color: tone === 'light' ? C.ink : '#FFFFFF' }}>
        {t('No more bookings today')}</p>
      {walkIn ? <p style={fs(size * 0.7)}>{t('Walk in and book it here.')}</p> : null}
    </div>
  );
}

/** "+3 more later today" — the last line of a list that didn't fit. */
export function MoreLine({ n, tone = 'light' }: { n: number; tone?: Tone }) {
  return (
    <p className="truncate font-semibold" style={{ ...fs(1.8), color: sub(tone) }} data-door-more>
      {moreLaterToday(n)}
    </p>
  );
}

/**
 * Door clarity (owner, 16 Dec 2026): "use some of that space for the next reservation" — the next booking as a card: its
 * times, its title (or "Booked" when private) and who booked it when the room shows that (the server sends no name
 * otherwise). big: larger type for a wide empty field (Full colour, landscape).
 */
export function NextCard({ ctl, booking, tone, big = false }: { ctl: DoorController; booking: DoorBooking; tone: Tone; big?: boolean }) {
  const k = big ? 1.2 : 1;
  return (
    <section
      aria-label={t('Up next')}
      className="flex w-full min-w-0 flex-col rounded-3xl"
      style={{ gap: u(0.9 * k), padding: `${u(2 * k)} ${u(2.4 * k)}`, ...(tone === 'light' ? SOFT_CARD : { backgroundColor: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.28)' }) }}
      data-door-up-next
    >
      <p className="font-bold uppercase tracking-wider" style={{ ...fs(1.7 * k), color: sub(tone) }}>
        {t('Up next')}
      </p>
      <p className="font-semibold tabular-nums" style={fs(2.4 * k)}>
        {timeRange(booking, ctl.tz)}
      </p>
      <MeetingTitle title={booking.title} priv={booking.private} size={2.9 * k} lines={2} />
      {booking.private ? (
        <p style={{ ...fs(1.8 * k), color: sub(tone) }}>{t('Private booking')}</p>
      ) : booking.organizerName || booking.company ? (
        <div className="flex min-w-0 items-center" style={{ gap: u(1.2) }}>
          {booking.company ? <CompanyBadge company={booking.company} size={u(4 * k)} ring={tone === 'light'} /> : null}
          <p dir="auto" className="min-w-0 truncate font-semibold rtl:text-right" style={fs(2 * k)}>
            {booking.organizerName ?? booking.company?.name}
          </p>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Door clarity: the room's own facts where a booked screen had empty space (Ribbon) — its seats and seating layout on
 * one line, then its facilities as tiles in the height left (as many lines as fit). Nothing set: nothing drawn.
 */
export function RoomInfo({ ctl, rows = 2 }: { ctl: DoorController; rows?: number }) {
  const room = ctl.status.room;
  const facts = [seatsOf(room.capacity), seatingWord(room.seatingStyle)].filter(Boolean).join(' · ');
  const equipment = room.equipment ?? [];
  if (!facts && !equipment.length) return null;
  return (
    <section aria-label={t('About this room')} className="flex min-h-0 flex-col" style={{ gap: u(1), flex: '1 1 0' }} data-door-room-info>
      <h2 className="flex-none font-bold uppercase tracking-wider" style={{ ...fs(1.6), color: C.ink2 }}>
        {t('About this room')}
      </h2>
      {facts ? (
        <p className="flex-none truncate font-semibold" style={fs(2.2)}>
          {facts}
        </p>
      ) : null}
      <DoorFacilities items={equipment} colour={ctl.look.solid} rows={rows} fill heading={false} style={{ justifyContent: 'flex-start' }} />
    </section>
  );
}
