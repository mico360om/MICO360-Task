import type { DoorBooking } from '../../../../api/rooms';
import type { AgendaRow } from '../../door-layout';
import { timeRange } from '../../door-layout';
import { u, type DoorOrientation } from '../door-kit';
import { CompanyBadge, DOOR_COLOURS as C, MeetingTitle, fs } from '../parts';
import type { DoorController } from '../useDoorController';

export interface TemplateProps {
  ctl: DoorController;
  orientation: DoorOrientation;
}

type Tone = 'light' | 'dark' | 'colour';
const sub = (tone: Tone) => (tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.85)');

/** Who booked it: the company logo, the organizer and the company's name (nothing for a private booking). */
export function Booker({ booking, tone, size = 5.5 }: { booking: DoorBooking; tone: Tone; size?: number }) {
  if (booking.private) return <p style={{ ...fs(1.9), color: sub(tone) }}>Private booking</p>;
  if (!booking.organizerName && !booking.company) return null;
  return (
    <div className="flex min-w-0 items-center" style={{ gap: u(1.4) }}>
      {booking.company ? <CompanyBadge company={booking.company} size={u(size)} ring={tone === 'light'} /> : null}
      <div className="min-w-0">
        {booking.organizerName ? (
          <p className="truncate font-semibold leading-snug" style={fs(2.3)}>
            {booking.organizerName}
          </p>
        ) : null}
        {booking.company ? (
          <p className="truncate leading-snug" style={{ ...fs(1.8), color: sub(tone) }}>
            {booking.company.name}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The featured booking: title (or Booked), who, its times and the time left. */
export function Featured({ ctl, booking, tone, titleSize = 4.4, lines = 2 }: { ctl: DoorController; booking: DoorBooking; tone: Tone; titleSize?: number; lines?: 1 | 2 }) {
  return (
    <div className="flex min-w-0 flex-col" style={{ gap: u(1.4) }} data-door-featured>
      <MeetingTitle title={booking.title} priv={booking.private} size={titleSize} lines={lines} />
      <Booker booking={booking} tone={tone} />
      <p className="font-semibold tabular-nums" style={fs(2.3)}>
        {timeRange(booking, ctl.tz)}
        {ctl.countdown ? (
          <span className="ms-3 inline-block rounded-full px-3 py-0.5 align-middle" style={{ ...fs(1.9), backgroundColor: tone === 'light' ? ctl.look.soft : 'rgba(0,0,0,0.22)', color: tone === 'light' ? ctl.look.solid : '#FFFFFF' }} data-door-countdown>
            {ctl.countdown}
          </span>
        ) : null}
      </p>
    </div>
  );
}

/** One upcoming booking as a compact line: its times, logo, title and organizer. */
export function UpcomingRow({ row, tone = 'light', highlight }: { row: AgendaRow; tone?: Tone; highlight?: string }) {
  const [from, to] = row.when.split(' – ');
  return (
    <li
      className="flex min-w-0 items-center rounded-2xl"
      style={{
        gap: u(1.4),
        padding: `${u(1.1)} ${u(1.6)}`,
        backgroundColor: tone === 'light' ? (highlight ? highlight : C.surface) : 'rgba(255,255,255,0.06)',
        border: tone === 'light' ? `1px solid ${C.line}` : '1px solid rgba(255,255,255,0.1)',
      }}
      data-agenda-row={row.isNow ? 'now' : row.isNext ? 'next' : 'later'}
      aria-current={row.isNow ? 'true' : undefined}
    >
      <div className="flex-none tabular-nums leading-tight" style={{ width: u(11) }}>
        <p className="font-bold" style={fs(2.1)}>
          {from}
        </p>
        <p style={{ ...fs(1.5), color: sub(tone) }}>to {to}</p>
      </div>
      {row.company ? <CompanyBadge company={row.company} size={u(4.4)} ring={tone === 'light'} /> : null}
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold leading-snug" style={fs(2.1)}>
          {row.title}
        </p>
        {row.organizerName ? (
          <p className="truncate" style={{ ...fs(1.6), color: sub(tone) }}>
            {row.organizerName}
          </p>
        ) : row.private ? (
          <p style={{ ...fs(1.6), color: sub(tone) }}>Private booking</p>
        ) : null}
      </div>
    </li>
  );
}

/** The rest of today as a list (or a calm empty line). */
export function UpcomingList({ ctl, tone = 'light', max, label = 'Later today', includeNow = false }: { ctl: DoorController; tone?: Tone; max?: number; label?: string; includeNow?: boolean }) {
  const rows = (includeNow ? ctl.agenda : ctl.upcoming).slice(0, max ?? 99);
  if (!rows.length) {
    return (
      <p className="font-semibold" style={{ ...fs(2), color: sub(tone) }}>
        No more bookings today
      </p>
    );
  }
  return (
    <ul aria-label={label} className="flex min-h-0 flex-col overflow-hidden" style={{ gap: u(1) }}>
      {rows.map((r) => (
        <UpcomingRow key={r.id} row={r} tone={tone} highlight={r.isNow ? ctl.look.soft : undefined} />
      ))}
    </ul>
  );
}
