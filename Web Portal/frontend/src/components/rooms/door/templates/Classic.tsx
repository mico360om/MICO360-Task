import type { DoorBooking } from '../../../../api/rooms';
import logo from '../../../../assets/logo.png';
import { progressOf, timeRange, type AgendaRow, type StateLook } from '../../door-layout';
import { CompanyBadge, DOOR_COLOURS as C } from '../parts';
import type { TemplateProps } from './common';

/**
 * Template 1 "Classic" — the 1.30 door design, unchanged in look: a white top bar (logo, room, building and seats, a
 * big clock and the date); a big rounded panel in the state's colour with the booking, who booked it and their
 * company's logo, its times and a bar of the time used, and the buttons; today's mini timeline, Next and the rest of
 * today beside it (landscape) or under it (portrait — chosen from the screen's own shape, not the browser's).
 */
function FeaturedBooking({ booking }: { booking: DoorBooking }) {
  return (
    <div className="space-y-4">
      <p className="line-clamp-2 font-display text-3xl font-bold leading-tight [overflow-wrap:anywhere] md:text-[2.75rem] [@media(max-height:720px)]:text-3xl" data-door-title>
        {booking.private ? 'Booked' : booking.title}
      </p>
      {!booking.private && (booking.organizerName || booking.company) ? (
        <div className="flex items-center gap-4">
          {booking.company ? <CompanyBadge company={booking.company} size={64} /> : null}
          <div className="min-w-0">
            {booking.organizerName ? <p className="text-xl font-semibold leading-snug md:text-2xl">{booking.organizerName}</p> : null}
            {booking.company ? <p className="text-base leading-snug opacity-90 md:text-lg">{booking.company.name}</p> : null}
          </div>
        </div>
      ) : booking.private ? (
        <p className="text-lg opacity-90">Private booking</p>
      ) : null}
    </div>
  );
}

function BookingTime({ booking, tz, now }: { booking: DoorBooking; tz: string; now: Date }) {
  const progress = progressOf(booking, now);
  const started = Date.parse(booking.startAt) <= now.getTime();
  return (
    <div className="space-y-2.5">
      <p className="text-xl font-semibold tabular-nums md:text-2xl">{timeRange(booking, tz)}</p>
      {started ? (
        <div className="h-3.5 overflow-hidden rounded-full" style={{ backgroundColor: 'rgba(0,0,0,0.25)' }} role="progressbar" aria-label="Time used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.fraction * 100)}>
          <div className="h-full rounded-full bg-white" style={{ width: `${Math.max(2, progress.fraction * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function NextPreview({ booking, tz }: { booking: DoorBooking; tz: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl px-4 py-3.5" style={{ backgroundColor: 'rgba(0,0,0,0.18)' }} data-door-next>
      {!booking.private && booking.company ? <CompanyBadge company={booking.company} size={52} /> : null}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold uppercase tracking-wider opacity-85">Next</p>
        <p className="truncate text-2xl font-bold leading-snug">{booking.private ? 'Booked' : booking.title}</p>
        <p className="truncate text-lg opacity-90">
          {timeRange(booking, tz)}
          {!booking.private && booking.organizerName ? ` · ${booking.organizerName}` : ''}
        </p>
      </div>
    </div>
  );
}

function AgendaItem({ row, look }: { row: AgendaRow; look: StateLook }) {
  return (
    <li
      className="flex items-center gap-3 rounded-2xl border px-4 py-3"
      style={row.isNow ? { backgroundColor: look.soft, borderColor: look.solid, boxShadow: `inset 6px 0 0 ${look.solid}` } : { backgroundColor: C.surface, borderColor: C.line }}
      data-agenda-row={row.isNow ? 'now' : row.isNext ? 'next' : 'later'}
      aria-current={row.isNow ? 'true' : undefined}
    >
      <div className="w-[6.5rem] flex-none tabular-nums leading-tight">
        <p className="text-lg font-bold">{row.when.split(' – ')[0]}</p>
        <p className="text-sm" style={{ color: C.ink2 }}>
          to {row.when.split(' – ')[1]}
        </p>
      </div>
      {row.company ? <CompanyBadge company={row.company} size={40} ring /> : null}
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg font-semibold leading-snug">{row.title}</p>
        {row.organizerName ? (
          <p className="truncate text-base" style={{ color: C.ink2 }}>
            {row.organizerName}
          </p>
        ) : row.private ? (
          <p className="text-base" style={{ color: C.ink2 }}>
            Private booking
          </p>
        ) : null}
      </div>
      {row.isNow || row.isNext ? (
        <span className="flex-none rounded-full px-3 py-1 text-sm font-bold uppercase tracking-wide" style={row.isNow ? { backgroundColor: look.solid, color: '#fff' } : { backgroundColor: C.track, color: C.ink }}>
          {row.isNow ? 'Now' : 'Next'}
        </span>
      ) : null}
    </li>
  );
}

export function ClassicTemplate({ ctl, orientation }: TemplateProps) {
  const { status, plan, look, timeline, agenda, countdown, buttons, message, readOnly, online, tz, now } = ctl;
  const wide = orientation === 'landscape';
  const current = status.current;
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden font-sans" style={{ backgroundColor: C.ground, color: C.ink }}>
      <header className="flex flex-none items-center gap-3 border-b px-4 py-3 sm:gap-5 md:px-7 md:py-4" style={{ backgroundColor: C.surface, borderColor: C.line }}>
        <img src={logo} alt="MICO360" width={409} height={192} className="h-9 w-auto flex-none object-contain sm:h-11 md:h-14" />
        <span aria-hidden="true" className="hidden h-12 w-px flex-none sm:block" style={{ backgroundColor: C.line }} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-2xl font-extrabold leading-tight tracking-tightish md:text-4xl">{status.room.name}</h1>
          {ctl.subtitle ? (
            <p className="truncate text-base font-medium md:text-xl" style={{ color: C.ink2 }} data-door-subtitle>
              {ctl.subtitle}
            </p>
          ) : null}
        </div>
        <div className="flex-none text-right">
          <p className="font-display text-3xl font-bold leading-none tabular-nums md:text-5xl">{ctl.clock}</p>
          <p className="mt-1 text-sm md:text-lg" style={{ color: C.ink2 }}>
            {ctl.date}
          </p>
        </div>
      </header>

      <div className={`flex min-h-0 flex-1 overflow-hidden p-3 sm:p-4 md:p-5 ${wide ? 'flex-row gap-5' : 'flex-col gap-4'}`}>
        <section
          aria-label="Room status"
          className={`relative flex flex-col gap-6 overflow-hidden rounded-3xl p-6 text-white md:p-8 [@media(max-height:720px)]:gap-4 [@media(max-height:720px)]:p-5 ${wide ? 'min-h-0 w-[56%] flex-none overflow-y-auto' : 'max-h-[64%] flex-none overflow-y-auto'}`}
          style={{ backgroundImage: `linear-gradient(140deg, ${look.from} 0%, ${look.to} 100%)`, backgroundColor: look.solid, boxShadow: '0 18px 40px -22px rgba(33,27,26,0.55)' }}
        >
          <div>
            <p className="font-display text-6xl font-extrabold leading-none tracking-tightish md:text-[5.5rem] [@media(max-height:720px)]:text-6xl" role="status" aria-live="polite">
              {look.word}
            </p>
            {plan.freeLine ? <p className="mt-3 text-2xl font-semibold opacity-95 md:text-3xl">{plan.freeLine}</p> : null}
            {countdown ? (
              <p className="mt-4 inline-flex w-fit rounded-full px-4 py-1.5 text-xl font-bold md:text-2xl [@media(max-height:720px)]:mt-2 [@media(max-height:720px)]:text-xl" style={{ backgroundColor: 'rgba(0,0,0,0.22)' }} data-door-countdown>
                {countdown}
              </p>
            ) : null}
          </div>

          {!plan.featured && status.next ? <NextPreview booking={status.next} tz={tz} /> : null}

          {plan.featured ? (
            <div className="space-y-5">
              <FeaturedBooking booking={plan.featured} />
              <BookingTime booking={plan.featured} tz={tz} now={now} />
            </div>
          ) : null}

          {!online ? (
            <p role="alert" className="inline-flex w-fit items-center gap-2 rounded-full px-4 py-2 text-lg font-semibold" style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}>
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" aria-hidden="true" /> Reconnecting…
            </p>
          ) : null}

          {buttons.length || message || readOnly ? (
            <div className="sticky bottom-0 mt-auto space-y-3 rounded-2xl p-3 md:p-4" style={{ backgroundColor: C.surface, color: C.ink }} data-door-actions>
              {ctl.booking && !current ? <p className="px-1 text-base font-bold md:text-lg">Book this room now</p> : null}
              {message ? (
                <p role="status" className="rounded-xl px-4 py-3 text-lg font-semibold" style={message.ok ? { backgroundColor: '#E3F1E9', color: '#1D5E40' } : { backgroundColor: '#FBEAE7', color: C.danger }}>
                  {message.text}
                </p>
              ) : null}
              {buttons.length ? (
                <div className="flex flex-wrap gap-3">
                  {buttons.map((b) => (
                    <button
                      key={`${b.action}-${b.minutes ?? ''}`}
                      type="button"
                      disabled={ctl.disabled}
                      aria-disabled={readOnly || undefined}
                      aria-busy={ctl.busy || undefined}
                      onClick={() => void ctl.start(b)}
                      className={`min-h-16 min-w-[8rem] flex-1 whitespace-nowrap rounded-2xl px-4 text-xl font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${readOnly ? 'cursor-default' : ''} ${
                        b.primary ? 'text-white shadow-brand enabled:hover:brightness-110' : 'border-2 enabled:hover:bg-[#F5F2F0]'
                      }`}
                      style={b.primary ? { backgroundColor: C.brand, touchAction: 'manipulation' } : { backgroundColor: C.surface, borderColor: b.action === 'END_EARLY' ? '#E8B9B2' : C.line, color: b.action === 'END_EARLY' ? C.danger : C.ink, touchAction: 'manipulation' }}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {readOnly ? (
                <p className="px-1 text-sm" style={{ color: C.ink2 }}>
                  Preview: the buttons work on a paired door screen.
                </p>
              ) : null}
            </div>
          ) : null}
        </section>

        <section aria-label="Today" className={`flex min-h-0 min-w-0 flex-1 flex-col rounded-3xl border p-4 md:p-5`} style={{ backgroundColor: C.surface, borderColor: C.line }}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-display text-2xl font-bold">Today</h2>
            <p className="text-base" style={{ color: C.ink2 }}>
              {agenda.length ? `${agenda.length} booking${agenda.length === 1 ? '' : 's'} left` : 'Nothing booked'}
            </p>
          </div>
          <div className="relative mt-3 h-8 flex-none rounded-lg" style={{ backgroundColor: C.track }} data-door-timeline>
            {timeline.blocks.map((b) => (
              <div
                key={b.id}
                title={`${b.private ? 'Booked' : b.title} · ${b.when}`}
                aria-hidden="true"
                className="absolute bottom-1 top-1 rounded-md"
                style={{
                  left: `${b.left}%`,
                  width: `${b.width}%`,
                  backgroundColor: b.isNow ? look.solid : b.private ? '#B9AEA9' : '#FFFFFF',
                  border: b.isNow || b.private ? 'none' : `1.5px solid ${C.ink2}`,
                  backgroundImage: b.private && !b.isNow ? 'repeating-linear-gradient(135deg, rgba(255,255,255,0.35) 0 4px, transparent 4px 8px)' : undefined,
                }}
              />
            ))}
            {timeline.now != null ? (
              <span aria-hidden="true" className="absolute -bottom-1 -top-1 w-0.5 rounded-full" style={{ left: `${timeline.now}%`, backgroundColor: C.brand }}>
                <span className="absolute -left-1 -top-1 h-2.5 w-2.5 rounded-full" style={{ backgroundColor: C.brand }} />
              </span>
            ) : null}
          </div>
          <div aria-hidden="true" className="relative mt-1 h-5 flex-none text-xs tabular-nums" style={{ color: C.ink2 }}>
            {timeline.marks.map((m, i) => (
              <span key={m.label + i} className="absolute whitespace-nowrap" style={{ left: `${m.left}%`, transform: m.left < 4 ? 'none' : m.left > 96 ? 'translateX(-100%)' : 'translateX(-50%)' }}>
                {m.label}
              </span>
            ))}
          </div>

          {agenda.length ? (
            <ul aria-label="Bookings today" className="mt-3 min-h-0 flex-1 space-y-2.5 overflow-y-auto">
              {agenda.map((row) => (
                <AgendaItem key={row.id} row={row} look={look} />
              ))}
            </ul>
          ) : (
            <div className="mt-3 grid flex-1 place-items-center rounded-2xl border-2 border-dashed px-4 py-8 text-center" style={{ borderColor: C.line }}>
              <p className="text-xl font-semibold" style={{ color: C.ink2 }}>
                No more bookings today
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
