import type { Ref } from 'react';
import { Link } from 'react-router-dom';
import type { MyBooking } from '../../api/rooms';
import { Badge } from '../ui/Badge';
import { TOUCH_TALL } from '../../lib/touch';
import { bookingLength, groupMyBookings, inUseNote } from '../../lib/my-bookings';
import { currentLang, plural, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

const clock = (iso: string, timeZone: string) => new Intl.DateTimeFormat(currentLang() === 'ar' ? intlLocale() : 'en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
const BTN = `inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${TOUCH_TALL}`;
const ACTION = `${BTN} border-line bg-surface text-ink-2 hover:border-brand/30 hover:bg-ground hover:text-ink focus-visible:outline-brand`;
const DANGER = `${BTN} border-danger/30 bg-surface text-danger hover:border-danger hover:bg-danger-soft focus-visible:outline-danger`;

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none">
    <path d={d} />
  </svg>
);
const PIN = 'M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z';
const FOLDER = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z';
const BUILDING = 'M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M8 7h4M8 11h4M8 15h4M2 21h20';
const LOCK = 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4';

export interface MyBookingsListProps {
  bookings: MyBooking[];
  now: number;
  tzOf: (b: MyBooking) => string;
  labelOf: (b: MyBooking) => string;
  /** True when the booking may be changed (not started, not a meeting's, a room I can still book). */
  canChange: (b: MyBooking) => boolean;
  onChange: (b: MyBooking) => void;
  onMakeMeeting: (b: MyBooking) => void;
  onCancel: (b: MyBooking) => void;
  listRef?: Ref<HTMLDivElement>;
}

/**
 * 1.34.0 (owner, 6 Dec 2026 "Improve this page design"): My bookings grouped by day (Today, Tomorrow, then the
 * date, each with a count). The time on the left (start large, then end and length); the title, room, and project
 * and company with icons; status badges; the same actions in the same order on every row — Change, Make it a
 * meeting, Cancel booking (red) — or Open meeting for a meeting's booking. On phones the rows stack.
 */
export function MyBookingsList({ bookings, now, tzOf, labelOf, canChange, onChange, onMakeMeeting, onCancel, listRef }: MyBookingsListProps) {
  const days = groupMyBookings(bookings, tzOf, now);
  return (
    <div ref={listRef} className="space-y-5">
      {days.map((day) => {
        const headingId = `my-bookings-${day.key}`;
        const count = plural(day.items.length, { one: '{count} booking', other: '{count} bookings' });
        return (
          <section key={day.key} aria-labelledby={headingId}>
            <div className="mb-2 flex items-baseline gap-2 px-1">
              <h3 id={headingId} className="font-display text-base font-bold text-ink">
                {day.label}
              </h3>
              <span className="text-sm text-ink-3">{count}</span>
            </div>
            <ul className="card divide-y divide-line overflow-hidden">
              {day.items.map((b) => (
                <Row key={b.id} b={b} now={now} tz={tzOf(b)} label={labelOf(b)} change={canChange(b)} onChange={onChange} onMakeMeeting={onMakeMeeting} onCancel={onCancel} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Row({
  b,
  now,
  tz,
  label,
  change,
  onChange,
  onMakeMeeting,
  onCancel,
}: { b: MyBooking; now: number; tz: string; label: string; change: boolean } & Pick<MyBookingsListProps, 'onChange' | 'onMakeMeeting' | 'onCancel'>) {
  const name = b.title ?? t('Booked');
  const inUse = inUseNote(b, now);
  return (
    <li
      data-booking={b.id}
      data-in-use={inUse ? 'true' : undefined}
      aria-label={name}
      className={`flex flex-col gap-3 border-s-4 px-4 py-3 sm:flex-row sm:items-start sm:gap-4 ${inUse ? 'border-s-success bg-success-soft/30' : 'border-s-transparent'}`}
    >
      <div className="flex flex-none items-baseline gap-2 sm:w-28 sm:flex-col sm:items-start sm:gap-0">
        <p className="font-display text-lg font-bold leading-tight text-ink tabular-nums">{clock(b.startAt, tz)}</p>
        <p className="text-sm text-ink-2 tabular-nums">
          <span className="sr-only">{t('to')}{' '}</span>
          <span aria-hidden="true" className="sm:hidden">– </span>
          {clock(b.endAt, tz)}
        </p>
        <p className="text-xs text-ink-3">{bookingLength(b.startAt, b.endAt)}</p>
      </div>
      <div className="min-w-0 flex-1">
        <p dir="auto" className="font-semibold text-ink [overflow-wrap:anywhere]">{name}</p>
        <p className="mt-0.5 flex items-center gap-1 text-sm text-ink-2 [overflow-wrap:anywhere]">
          <Icon d={PIN} />
          <bdi>{label}</bdi>
        </p>
        {b.projectName || b.companyName ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-ink-2">
            {b.projectName ? (
              <span className="inline-flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]">
                <Icon d={FOLDER} />
                <span className="sr-only">{t('Project:')}{' '}</span>
                <bdi>{b.projectName}</bdi>
              </span>
            ) : null}
            {b.companyName ? (
              <span className="inline-flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]">
                <Icon d={BUILDING} />
                <span className="sr-only">{t('Company:')}{' '}</span>
                <bdi>{b.companyName}</bdi>
              </span>
            ) : null}
          </p>
        ) : null}
        {inUse || b.status === 'CHECKED_IN' || b.status === 'PENDING' || b.private || b.meetingId ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {inUse ? (
              <Badge tone="success" dot className="normal-case tracking-normal">
                {inUse}
              </Badge>
            ) : null}
            {b.status === 'CHECKED_IN' ? (
              <Badge tone="success" className="normal-case tracking-normal">
                {t('Checked in')}</Badge>
            ) : null}
            {b.status === 'PENDING' ? (
              <Badge tone="warning" dot className="normal-case tracking-normal">
                {t('Waiting for approval')}</Badge>
            ) : null}
            {b.private ? (
              <Badge className="normal-case tracking-normal">
                <Icon d={LOCK} />
                {t('Private')}</Badge>
            ) : null}
            {b.meetingId ? (
              <Badge tone="info" className="normal-case tracking-normal">
                {t('Meeting')}</Badge>
            ) : null}
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {b.meetingId ? (
            <Link to={`/meetings/${b.meetingId}`} className={ACTION}>
              {t('Open meeting')}</Link>
          ) : (
            <>
              {change ? (
                <button type="button" className={ACTION} onClick={() => onChange(b)}>
                  {t('Change')}</button>
              ) : null}
              <button type="button" className={ACTION} onClick={() => onMakeMeeting(b)}>
                {t('Make it a meeting')}</button>
              <button type="button" data-tone="danger" className={DANGER} onClick={() => onCancel(b)}>
                {t('Cancel booking')}</button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}
