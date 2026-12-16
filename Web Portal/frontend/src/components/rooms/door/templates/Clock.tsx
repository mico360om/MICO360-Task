import type { DoorBooking } from '../../../../api/rooms';
import { doorClock, seatingWord, progressOf, timeRange } from '../../door-layout';
import { roomFacts, u } from '../door-kit';
import { ActionButtons, DOOR_COLOURS as C, MeetingTitle, BrandMark, OfflineBadge, SOFT_CARD, StaleTag, fs, WeekButton, staleLook } from '../parts';
import type { DoorController } from '../useDoorController';
import { Booker, UpcomingList, type TemplateProps } from './common';
import { DoorRing } from './ring';
import { BookBar } from './Split';
import { t } from '../../../../lib/i18n';
import { Phrase } from '../../../portal/Phrase';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 7 "Clock" (redesigned 4 Dec 2026 at the owner's request) — the whole screen softly tinted in the state's
 * colour; a clock-face ring (shared with Split + Clock) whose arc runs from now to the moment that matters; "Right
 * now" on one side with a status pill (● Available / ● Occupied / ● Starting soon) and the meeting or the free time
 * in large type, "Up next" on the other — both cards the ring's height; a labelled action bar along the bottom.
 * Portrait: the pill and a bigger ring on top, then Right now, Up next and the bar.
 */
function Pill({ ctl }: { ctl: DoorController }) {
  return (
    <span className="inline-flex w-fit flex-none items-center rounded-full font-extrabold" style={{ ...fs(2.8), gap: u(1.2), padding: `${u(0.8)} ${u(2.4)}`, backgroundColor: ctl.look.solid, color: '#FFFFFF', ...staleLook(ctl) }} data-door-pill>
      <span className="rounded-full" style={{ width: u(1.6), height: u(1.6), backgroundColor: '#FFFFFF' }} aria-hidden="true" />
      {ctl.word}
    </span>
  );
}

function Eyebrow({ children, colour }: { children: string; colour: string }) {
  return (
    <p className="flex-none font-bold uppercase tracking-wider" style={{ ...fs(1.9), color: colour }}>
      {children}
    </p>
  );
}

/** The meeting in the room now (or starting soon): title, who, times, the countdown chip and (in use) a thin bar. */
function MeetingNow({ ctl, booking, compact = false }: { ctl: DoorController; booking: DoorBooking; compact?: boolean }) {
  const { look } = ctl;
  const used = ctl.status.current ? progressOf(booking, ctl.now).fraction : null;
  return (
    <div className="flex min-w-0 flex-col" style={{ gap: u(1.4) }} data-door-featured>
      <MeetingTitle title={booking.title} priv={booking.private} size={4.2} lines={compact ? 1 : 2} />
      {compact && !ctl.status.current ? null : <Booker booking={booking} tone="light" />}
      <div className="flex flex-wrap items-center" style={{ gap: `${u(0.8)} ${u(1.4)}` }}>
        <p className="font-semibold tabular-nums" style={fs(2.4)}>
          {timeRange(booking, ctl.tz)}
        </p>
        {ctl.countdown ? (
          <span className="whitespace-nowrap rounded-full font-bold" style={{ ...fs(2), padding: `${u(0.3)} ${u(1.4)}`, backgroundColor: look.soft, color: look.solid }} data-door-countdown>
            {ctl.countdown}
          </span>
        ) : null}
      </div>
      {used !== null ? (
        <div className="w-full overflow-hidden rounded-full" style={{ height: u(0.9), backgroundColor: C.track }} role="progressbar" aria-label={t('Meeting time used')} aria-valuenow={Math.round(used * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full" style={{ width: `${used * 100}%`, backgroundColor: look.solid }} />
        </div>
      ) : null}
    </div>
  );
}

export function ClockTemplate({ ctl, orientation, size }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  // A short portrait screen (a phone-sized tablet): a smaller ring and one-line titles, so Up next keeps its rows.
  const compact = !wide && !!size && size.h < 760;
  const featured = plan.featured;
  const seating = seatingWord(status.room.seatingStyle) || null;
  const facts = [roomFacts(status.room), seating].filter(Boolean).join(' • ');
  const freeUntil = !plan.featured && status.next ? doorClock(status.next.startAt, ctl.tz) : null;
  const next = !featured ? plan.nextUp : null;
  const card = { ...SOFT_CARD, padding: u(2.6), gap: u(1.6) };

  const rightNow = (
    <section
      aria-label={t('Right now')}
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl ${wide ? 'justify-center' : 'flex-none'}`}
      style={{ ...card, ...(wide ? { contain: 'size' } : null) }}
      data-door-now
    >
      {wide ? (
        <div className="flex flex-wrap items-center" style={{ gap: u(1.2) }}>
          <Pill ctl={ctl} />
          <StaleTag ctl={ctl} />
        </div>
      ) : null}
      {/* Starting soon: the pill (and the ring) say it already — the card says what is coming. */}
      <Eyebrow colour={look.solid}>{status.current ? t('In this room now') : featured ? t('Next meeting') : t('Right now')}</Eyebrow>
      {featured ? (
        <>
          <MeetingNow ctl={ctl} booking={featured} compact={compact} />
          {/* Check in for the meeting about to start (the bar below offers Book this room then). */}
          {!status.current && ctl.checkIn.length && ctl.bookButtons.length ? <ActionButtons ctl={ctl} only={ctl.checkIn} note={false} /> : null}
        </>
      ) : (
        <div className="flex min-w-0 flex-col" style={{ gap: u(1.2) }}>
          <p className="font-display font-extrabold leading-tight" style={fs(4.6)}>
            {freeUntil ? (
              <>
                <Phrase text={t('Free until {time}')} parts={{ time: <span className="whitespace-nowrap">{freeUntil}</span> }} />
              </>
            ) : (
              t('Free for the rest of the day')
            )}
          </p>
          {next ? (
            <p className="min-w-0 truncate" style={{ ...fs(2.3), color: C.ink2 }} data-door-next>
              <span className="font-bold" style={{ color: C.ink }}>
                {t('Next:')}</span>{' '}
              <span className="font-semibold" style={{ color: C.ink }}>
                {next.private ? t('Booked') : next.title}
              </span>{' '}
              · <span className="tabular-nums">{timeRange(next, ctl.tz)}</span>
            </p>
          ) : null}
        </div>
      )}
      <OfflineBadge ctl={ctl} />
    </section>
  );

  const upNext = (
    <section aria-label={t('Up next')} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl" style={{ ...card, ...(wide ? { contain: 'size' } : { flex: '1 1 0', minHeight: u(16) }) }}>
      <Eyebrow colour={C.ink2}>{t('Up next')}</Eyebrow>
      <UpcomingList ctl={ctl} label={t('Bookings later today')} big skip={featured?.id} />
    </section>
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: look.soft, color: C.ink, padding: `${u(2.4)} ${u(3)}`, gap: u(2) }}>
      <header className="flex flex-none items-center" style={{ gap: u(2.4) }}>
        <BrandMark ctl={ctl} height={u(6)} />
        <span aria-hidden="true" className="w-px self-stretch" style={{ backgroundColor: `${look.solid}33` }} />
        <div className="min-w-0 flex-1">
          <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(4.2)}>
            {status.room.name}
          </h1>
          <p className="truncate font-medium" style={{ ...fs(2.1), color: C.ink2 }} data-door-subtitle>
            {facts}
          </p>
        </div>
        <WeekButton ctl={ctl} />
        <DoorWeather ctl={ctl} size={2.1} className="max-w-[40%] flex-none" />
      </header>

      {wide ? (
        <div className="grid min-h-0 flex-1 overflow-hidden" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)', gridTemplateRows: 'minmax(0, 1fr)', alignItems: 'stretch', gap: u(3), containerType: 'size' }}>
          {rightNow}
          <DoorRing ctl={ctl} className="self-center" style={{ width: 'min(100cqh, 35cqw)' }} />
          {upNext}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden" style={{ gap: u(2), containerType: 'size' }}>
          <div className="flex flex-none flex-col items-center" style={{ gap: u(1.6) }}>
            {/* Offline: the striped "Last known" tag beside the pill (same line — the ring keeps its size). */}
            <div className="flex flex-wrap items-center justify-center" style={{ gap: u(1.2) }}>
              <Pill ctl={ctl} />
              <StaleTag ctl={ctl} />
            </div>
            <DoorRing ctl={ctl} style={{ width: compact ? (ctl.online ? 'min(52cqw, 25cqh)' : 'min(52cqw, 14cqh)') : 'min(72cqw, 38cqh)' }} />
          </div>
          {rightNow}
          {upNext}
        </div>
      )}

      <BookBar ctl={ctl} />
    </div>
  );
}
