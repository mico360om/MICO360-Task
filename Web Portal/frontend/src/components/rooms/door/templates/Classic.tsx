import type { DoorBooking } from '../../../../api/rooms';
import { progressOf, timeRange, type AgendaRow, type StateLook } from '../../door-layout';
import { ActionsNote, BrandMark, CompanyBadge, DOOR_COLOURS as C, PRIVATE_BLOCK, ProjectTag, SOFT_CARD, StaleTag, StateWord, VIEW_ONLY_NOTE, WeekButton, staleLook, wordMarks } from '../parts';
import { FitList } from '../fit';
import { EmptyDay, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { moreLaterToday, upcomingWords } from '../door-kit';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 1 "Classic" — the 1.30 door design, unchanged in look: a white top bar (logo, room, building and seats, a
 * big clock and the date); a big rounded panel in the state's colour with the booking, who booked it and their
 * company's logo, its times and a bar of the time used, and the buttons; today's mini timeline, Next and the rest of
 * today beside it (landscape) or under it (portrait — chosen from the screen's own shape, not the browser's).
 */
function FeaturedBooking({ booking, short }: { booking: DoorBooking; short: boolean }) {
  return (
    <div className={short ? 'space-y-2' : 'space-y-4'}>
      <p className={`${short ? 'line-clamp-1 text-[1.7rem]' : 'line-clamp-2 text-4xl md:text-[2.9rem]'} font-display font-bold leading-tight [overflow-wrap:anywhere]`} data-door-title>
        {booking.private ? t('Booked') : booking.title}
      </p>
      {!booking.private && booking.project ? (
        <div className={short ? 'text-base' : 'text-lg md:text-xl'}>
          <ProjectTag name={booking.project} color="#FFFFFF" size={short ? 1.9 : 2.2} />
        </div>
      ) : null}
      {!booking.private && (booking.organizerName || booking.company) ? (
        <div className={`flex items-center ${short ? 'gap-3' : 'gap-4'}`}>
          {booking.company ? <CompanyBadge company={booking.company} size={short ? 44 : 64} /> : null}
          <div className="min-w-0">
            {booking.organizerName ? <p className={`truncate font-semibold leading-snug ${short ? 'text-lg' : 'text-xl md:text-2xl'}`}>{booking.organizerName}</p> : null}
            {booking.company ? <p className={`truncate leading-snug opacity-90 ${short ? 'text-sm' : 'text-base md:text-lg'}`}>{booking.company.name}</p> : null}
          </div>
        </div>
      ) : booking.private ? (
        <p className="text-lg opacity-90">{t('Private booking')}</p>
      ) : null}
    </div>
  );
}

function BookingTime({ booking, tz, now, short }: { booking: DoorBooking; tz: string; now: Date; short: boolean }) {
  const progress = progressOf(booking, now);
  const started = Date.parse(booking.startAt) <= now.getTime();
  return (
    <div className={short ? 'space-y-1.5' : 'space-y-2.5'}>
      <p className={`font-semibold tabular-nums ${short ? 'text-lg' : 'text-xl md:text-2xl'}`}>{timeRange(booking, tz)}</p>
      {started ? (
        <div className={`${short ? 'h-2.5' : 'h-3.5'} overflow-hidden rounded-full`} style={{ backgroundColor: 'rgba(0,0,0,0.25)' }} role="progressbar" aria-label={t('Time used')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.fraction * 100)}>
          <div className="h-full rounded-full bg-white" style={{ width: `${Math.max(2, progress.fraction * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function NextPreview({ booking, tz, short }: { booking: DoorBooking; tz: string; short: boolean }) {
  return (
    <div className={`flex items-center rounded-2xl ${short ? 'gap-3 px-3 py-2' : 'gap-4 px-4 py-3.5'}`} style={{ backgroundColor: 'rgba(0,0,0,0.18)' }} data-door-next>
      {!booking.private && booking.company ? <CompanyBadge company={booking.company} size={short ? 40 : 52} /> : null}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold uppercase tracking-wider opacity-85">{t('Next')}</p>
        <p className={`truncate font-bold leading-snug ${short ? 'text-xl' : 'text-2xl'}`}>{booking.private ? t('Booked') : booking.title}</p>
        <p className={`truncate opacity-90 ${short ? 'text-base' : 'text-lg'}`}>
          {timeRange(booking, tz)}
          {!booking.private && booking.organizerName ? ` · ${booking.organizerName}` : ''}
        </p>
      </div>
    </div>
  );
}

function AgendaItem({ row, look, short = false }: { row: AgendaRow; look: StateLook; short?: boolean }) {
  return (
    <div
      className={`flex items-center gap-3 rounded-2xl ${short ? 'px-3 py-1.5' : 'px-4 py-3'}`}
      style={row.isNow ? { backgroundColor: look.soft, boxShadow: `inset 6px 0 0 ${look.solid}` } : SOFT_CARD}
    >
      <div className="w-[6.5rem] flex-none tabular-nums leading-tight">
        <p className="text-lg font-bold">{row.when.split(' – ')[0]}</p>
        <p className="text-sm" style={{ color: C.ink2 }}>
          {t('to {time}', { time: row.when.split(' – ')[1] })}
        </p>
      </div>
      {row.company ? <CompanyBadge company={row.company} size={40} ring /> : null}
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg font-bold leading-snug">{row.title}</p>
        {row.organizerName ? (
          <p className="truncate text-base" style={{ color: C.ink2 }}>
            {row.organizerName}
          </p>
        ) : row.private ? (
          <p className="text-base" style={{ color: C.ink2 }}>
            {t('Private booking')}</p>
        ) : null}
      </div>
      {row.isNow || row.isNext ? (
        <span className="flex-none rounded-full px-3 py-1 text-sm font-bold uppercase tracking-wide" style={row.isNow ? { backgroundColor: look.solid, color: '#fff' } : { backgroundColor: C.track, color: C.ink }}>
          {row.isNow ? t('Now') : t('Next')}
        </span>
      ) : null}
    </div>
  );
}

export function ClassicTemplate({ ctl, orientation, size }: TemplateProps) {
  const { status, plan, look, timeline, agenda, countdown, buttons, message, readOnly, online, tz, now } = ctl;
  const wide = orientation === 'landscape';
  // Owner rule (4 Dec 2026): no scrolling at any size — on a short screen (measured, not the browser's window: the
  // previews draw a tablet inside a page) the status panel gets smaller type and spacing instead of a scrollbar.
  // Door designs pass (16 Dec 2026): at 1024 × 768 and 1280 × 800 a fourth button (Check in + three lengths) or the
  // offline badge pushed the buttons out of the panel — those screens take the compact tier too.
  const crowded = buttons.length > 3 || !online;
  const short = !!size && (wide ? size.h < 720 || (crowded && size.h < 900) : size.h < 1100);
  // A small phone held upright: Today keeps its heading and list but not the mini timeline (the panel says what's next).
  const tiny = short && !wide && size!.h < 760;
  // Weather week (18 Dec 2026): the coming days under the weather — not on a low landscape screen (under 720 px tall,
  // e.g. 1024 × 600: the header would push the status panel's buttons out); on other short screens with a smaller clock.
  const weekShown = !(wide && !!size && size.h < 720);
  const weekStrip = short && weekShown && !!ctl.weather?.days?.length;
  const current = status.current;
  // Door clarity (owner, 16 Dec 2026): a booked landscape panel had a large empty band above its buttons — the next
  // booking goes there (time, title, who booked it when the room shows that). Only where it fits (measured at 1280 × 800:
  // three buttons fill that panel).
  const nextUp = wide && !short && (!size || size.h >= 1000 || (size.h >= 900 && buttons.length < 3)) && plan.featured && status.next && status.next.id !== plan.featured.id ? status.next : null;
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden font-sans" style={{ backgroundColor: C.ground, color: C.ink }}>
      <header className="flex flex-none items-center gap-3 px-4 py-3 sm:gap-5 md:px-7 md:py-4" style={{ backgroundColor: C.surface, boxShadow: '0 1px 0 rgba(33,27,26,0.06), 0 8px 24px -20px rgba(33,27,26,0.4)' }}>
        <BrandMark ctl={ctl} className="h-9 sm:h-11 md:h-14" />
        <span aria-hidden="true" className="hidden h-12 w-px flex-none sm:block" style={{ backgroundColor: C.line }} />
        <div className="min-w-0 flex-1">
          <h1 dir="auto" className="rtl:text-right truncate font-display text-2xl font-extrabold leading-tight tracking-tightish md:text-4xl">{status.room.name}</h1>
          {ctl.subtitle ? (
            <p className="truncate text-base font-medium md:text-xl" style={{ color: C.ink2 }} data-door-subtitle>
              {ctl.subtitle}
            </p>
          ) : null}
        </div>
        <WeekButton ctl={ctl} />
        <div className="flex-none text-end">
          <p className={`font-display text-3xl font-extrabold leading-none tabular-nums ${weekStrip ? 'md:text-[2.2rem]' : short ? 'md:text-[2.6rem]' : 'md:text-[3.4rem]'}`}>{ctl.clock}</p>
          <p className={`text-sm ${weekStrip ? 'mt-0.5 md:text-base' : 'mt-1 md:text-lg'}`} style={{ color: C.ink2 }}>
            {ctl.date}
          </p>
          <DoorWeather ctl={ctl} size={short ? 1.8 : 2.1} week={weekShown} className="mt-0.5" />
        </div>
      </header>

      <div className={`flex min-h-0 flex-1 overflow-hidden p-3 sm:p-4 md:p-5 ${wide ? 'flex-row gap-5' : 'flex-col gap-4'}`}>
        <section
          aria-label={t('Room status')}
          className={`relative flex flex-col overflow-hidden rounded-3xl text-white ${short ? 'gap-3 p-4' : 'gap-6 p-6 md:p-8'} ${wide ? 'min-h-0 w-[56%] flex-none' : short ? 'flex-none' : 'max-h-[64%] flex-none'}`}
          style={{ backgroundImage: `linear-gradient(140deg, ${look.from} 0%, ${look.to} 100%)`, backgroundColor: look.solid, boxShadow: '0 18px 40px -22px rgba(33,27,26,0.55)' }}
        >
          <div>
            <StaleTag ctl={ctl} tone="colour" size={short ? 1.6 : 1.9} className={short ? 'mb-1' : 'mb-2'} />
            <p className={`font-display font-extrabold leading-none tracking-tightish ${tiny ? 'text-[2.6rem]' : short ? 'text-[3.4rem]' : status.state === 'SOON' ? 'text-6xl md:text-[4.6rem]' : 'text-7xl md:text-[6rem]'}`} role="status" aria-live="polite" style={staleLook(ctl)} {...wordMarks(ctl, look.word)}>
              <StateWord ctl={ctl} word={look.word} />
            </p>
            {plan.freeLine ? <p className={`font-semibold opacity-95 ${short ? 'mt-1.5 text-xl' : 'mt-3 text-2xl md:text-3xl'}`}>{plan.freeLine}</p> : null}
            {countdown ? (
              <p className={`inline-flex w-fit rounded-full px-4 font-bold ${short ? 'mt-2 py-1 text-lg' : 'mt-4 py-1.5 text-xl md:text-2xl'}`} style={{ backgroundColor: 'rgba(0,0,0,0.22)' }} data-door-countdown>
                {countdown}
              </p>
            ) : null}
          </div>

          {!plan.featured && status.next ? <NextPreview booking={status.next} tz={tz} short={short} /> : null}

          {plan.featured ? (
            <div className={short ? 'space-y-2' : 'space-y-5'}>
              <FeaturedBooking booking={plan.featured} short={short} />
              <BookingTime booking={plan.featured} tz={tz} now={now} short={short} />
            </div>
          ) : null}

          {nextUp ? <NextPreview booking={nextUp} tz={tz} short={short} /> : null}

          {/* A small phone upright: the striped "Last known" tag above says it (the pill would push the buttons off). */}
          {!online && !tiny ? (
            <p role="alert" className="inline-flex w-fit items-center gap-2 rounded-full px-4 py-2 text-lg font-semibold" style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}>
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" aria-hidden="true" /> {ctl.offlineWords}
            </p>
          ) : null}

          {buttons.length || message || readOnly ? (
            <div className={`mt-auto flex-none rounded-2xl ${short ? 'space-y-2 p-2' : 'space-y-3 p-3 md:p-4'}`} style={{ backgroundColor: C.surface, color: C.ink }} data-door-actions>
              {ctl.booking && !current && !tiny ? <p className="px-1 text-base font-bold md:text-lg">{t('Book this room now')}</p> : null}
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
                      aria-busy={ctl.busy || undefined}
                      onClick={() => void ctl.start(b)}
                      className={`min-h-16 flex-auto rounded-2xl font-bold ${tiny ? 'min-w-[4.25rem] px-1 text-sm leading-tight' : short ? 'min-w-[5.5rem] px-2 text-base leading-tight' : 'min-w-[8rem] whitespace-nowrap px-4 text-xl'} transition-colors ${readOnly ? 'cursor-default' : 'disabled:cursor-not-allowed disabled:opacity-45'} ${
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
                  {t(VIEW_ONLY_NOTE)}
                </p>
              ) : (
                <ActionsNote ctl={ctl} />
              )}
            </div>
          ) : null}
        </section>

        <section aria-label={t('Today')} className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl ${short ? 'p-3' : 'p-4 md:p-5'}`} style={{ backgroundColor: C.track }}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-display text-2xl font-extrabold md:text-3xl">{t('Today')}</h2>
            <p className="text-base" style={{ color: C.ink2 }}>
              {/* Nothing at all today: the list below says “No more bookings today” (not twice). */}
              {agenda.length ? upcomingWords(ctl.upcoming.length) : null}
            </p>
          </div>
          {tiny ? null : (
          <>
          <div className="relative mt-3 h-8 flex-none rounded-lg" style={{ backgroundColor: C.surface }} data-door-timeline>
            {timeline.blocks.map((b) => (
              <div
                key={b.id}
                title={`${b.private ? t('Booked') : b.title} · ${b.when}`}
                aria-hidden="true"
                className="absolute bottom-1 top-1 rounded-md"
                style={{
                  left: `${b.left}%`,
                  width: `${b.width}%`,
                  backgroundColor: b.isNow ? look.solid : b.private ? PRIVATE_BLOCK : '#FFFFFF',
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
          </>
          )}

          {agenda.length ? (
            <FitList
              items={agenda}
              keyOf={(r) => r.id}
              label={t('Bookings today')}
              className="mt-3 flex min-h-0 flex-1 flex-col gap-2.5"
              itemProps={(r) => ({ 'data-agenda-row': r.isNow ? 'now' : r.isNext ? 'next' : 'later', 'aria-current': r.isNow ? 'true' : undefined })}
              render={(row) => <AgendaItem row={row} look={look} short={short} />}
              more={(n) => (
                <p className="px-1 text-base font-semibold" style={{ color: C.ink2 }} data-door-more>
                  {moreLaterToday(n)}
                </p>
              )}
            />
          ) : (
            <div className="mt-3 grid flex-1 place-items-center rounded-2xl px-4 py-4 text-center" style={SOFT_CARD}>
              <EmptyDay size={short ? 2.6 : 3} walkIn={ctl.booking} />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
