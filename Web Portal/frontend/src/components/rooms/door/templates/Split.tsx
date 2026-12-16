import { useState } from 'react';
import { bookNowLabel, doorClock } from '../../door-layout';
import { dayBadge, roomFacts, u } from '../door-kit';
import { ActionButtons, DOOR_COLOURS as C, DayBar, DoorButton, BrandMark, OfflineBadge, PreviewNote, RoomDrawing, SOFT_CARD, fs, WeekButton, StaleTag, StateWord, staleLook, wordMarks, ActionsNote } from '../parts';
import type { DoorController } from '../useDoorController';
import { DoorFacilities } from '../DoorFacilities';
import { Featured, UpcomingList, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 2 "Split" — the owner's reference picture: a white page; the room and the clock on top; a light status
 * card with the room's layout drawing and facilities; a "Today's schedule" card with a date badge, the day bar and
 * the bookings (or "No meetings scheduled"); a full-width "Book this room" bar — pick 15 / 30 / 60 min, then Start
 * meeting; a footer "Connected · Updated just now" and "Powered by MICO360 Tasks".
 */
export function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true" style={{ width: u(7), height: u(7) }}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

/** Split's labelled action bar (also Split + Clock): Book this room + the lengths, or This meeting + its buttons. */
export function BookBar({ ctl }: { ctl: DoorController }) {
  const offers = ctl.bookButtons;
  const [pick, setPick] = useState<number>(() => Math.min(1, Math.max(0, offers.length - 1)));
  const chosen = offers[Math.min(pick, offers.length - 1)];
  if (offers.length && chosen) {
    return (
      <section aria-label={t('Book this room')} className="flex flex-none flex-wrap items-center rounded-3xl" style={{ ...SOFT_CARD, padding: u(2.2), gap: u(2) }}>
        <div className="min-w-0 flex-1" style={{ minWidth: u(24) }}>
          <h2 className="font-display font-bold" style={fs(2.8)}>
            {t('Book this room')}</h2>
          {/* Offline: the hint under the heading says why the buttons are off (no extra line). */}
          {ctl.actionsNote ? <ActionsNote ctl={ctl} /> : <p style={{ ...fs(1.8), color: C.ink2 }}>{t('Choose a duration to start now')}</p>}
        </div>
        <div role="group" aria-label={t('Duration')} className="flex flex-wrap" style={{ gap: u(1.2) }}>
          {offers.map((b, i) => {
            const on = b === chosen;
            return (
              <button
                key={`${b.minutes ?? 'until'}`}
                type="button"
                aria-pressed={on}
                disabled={ctl.readOnly}
                onClick={() => setPick(i)}
                className="whitespace-nowrap rounded-2xl border-2 px-3 font-bold"
                style={{ minHeight: `max(56px, ${u(offers.length > 3 ? 7 : 8)})`, minWidth: u(offers.length > 3 ? 9.5 : 12), ...fs(offers.length > 3 ? 2 : 2.4), touchAction: 'manipulation', ...(on ? { backgroundColor: C.brand, borderColor: C.brand, color: '#FFFFFF' } : { backgroundColor: C.surface, borderColor: C.brand, color: C.brand }) }}
              >
                {b.minutes ? bookNowLabel(b.minutes) : ctl.status.bookNowUntil ? t('Until {time}', { time: doorClock(ctl.status.bookNowUntil, ctl.tz) }) : b.label}
              </button>
            );
          })}
        </div>
        <div className="flex" style={{ minWidth: u(26) }}>
          <DoorButton ctl={ctl} b={chosen} tone="light" labelOverride={t('Start meeting →')} />
        </div>
        {ctl.readOnly ? <PreviewNote tone="light" /> : null}
      </section>
    );
  }
  const others = [...ctl.checkIn, ...ctl.meetingButtons];
  if (!others.length) return ctl.readOnly ? <PreviewNote tone="light" /> : null;
  return (
    <section aria-label={t('This meeting')} className="flex flex-none flex-wrap items-center rounded-3xl" style={{ ...SOFT_CARD, padding: u(2.2), gap: u(2) }}>
      <div className="min-w-0" style={{ minWidth: u(20) }}>
        <h2 className="font-display font-bold" style={fs(2.8)}>
          {ctl.checkIn.length ? t('Your meeting') : t('This meeting')}
        </h2>
        {ctl.actionsNote ? <ActionsNote ctl={ctl} /> : <p style={{ ...fs(1.8), color: C.ink2 }}>{ctl.checkIn.length ? t('Check in to keep the room') : t('Need more time or done early?')}</p>}
      </div>
      <div className="min-w-0 flex-1">
        <ActionButtons ctl={ctl} only={others} note={false} />
      </div>
    </section>
  );
}

export function SplitTemplate({ ctl, orientation, size }: TemplateProps) {
  const { status, look } = ctl;
  const wide = orientation === 'landscape';
  const featured = ctl.plan.featured;
  const statusLine = featured ? null : ctl.plan.freeSentence;
  const drawing = <RoomDrawing ctl={ctl} className="min-h-0 w-full flex-1" style={{ color: C.ink2, maxHeight: u(wide ? 22 : 18) }} />;
  return (
    <div className="flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: C.ground, color: C.ink, padding: `${u(2.4)} ${u(3)}`, gap: u(2) }}>
      <header className="flex flex-none items-center" style={{ gap: u(2.4) }}>
        <BrandMark ctl={ctl} height={u(6)} />
        <span aria-hidden="true" className="w-px self-stretch" style={{ backgroundColor: C.line }} />
        <div className="min-w-0 flex-1">
          <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(4.2)}>
            {status.room.name}
          </h1>
          <p className="truncate font-medium" style={{ ...fs(2.1), color: C.ink2 }} data-door-subtitle>
            {roomFacts(status.room)}
          </p>
        </div>
        <WeekButton ctl={ctl} />
        <div className="flex-none text-end">
          <p className="font-display font-bold leading-none tabular-nums" style={fs(5)}>
            {ctl.clock}
          </p>
          <p style={{ ...fs(1.9), color: C.ink2 }}>{ctl.date}</p>
          <DoorWeather ctl={ctl} size={1.9} />
        </div>
      </header>

      <div className={`flex min-h-0 flex-1 ${wide ? 'flex-row' : 'flex-col'}`} style={{ gap: u(2) }}>
        <section
          aria-label={t('Room status')}
          className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl"
          style={{ flex: wide ? '0 0 44%' : size && Math.min(size.w, size.h) < 500 ? '1.7 1 0' : '1 1 0', backgroundColor: look.soft, boxShadow: `inset 0 0 0 1px ${look.solid}22`, padding: u(2.6), gap: u(1.6) }}
        >
          {/* Offline: the striped "Last known" tag sits on the heading's line (no extra height on a small screen). */}
          <div className="flex flex-wrap items-center justify-between" style={{ gap: u(1) }}>
            <p className="flex items-center gap-2 font-bold uppercase tracking-wider" style={{ ...fs(1.6), color: look.solid }}>
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: look.solid }} aria-hidden="true" /> {' '}{t('Room status')}</p>
            <StaleTag ctl={ctl} size={1.4} />
          </div>
          <div>
            <p className="font-display font-black leading-none tracking-tight" style={{ ...fs(ctl.status.state === 'SOON' ? 6.6 : 8.4), color: look.solid, ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
              <StateWord ctl={ctl} />
            </p>
            {statusLine ? (
              <p className="font-semibold" style={{ ...fs(2.6), color: C.ink, marginTop: u(0.8) }}>
                {statusLine}
              </p>
            ) : null}
            {!featured && ctl.countdown ? (
              <p className="font-semibold" style={{ ...fs(2), color: look.solid }} data-door-countdown>
                {ctl.countdown}
              </p>
            ) : null}
          </div>
          {featured ? <Featured ctl={ctl} booking={featured} tone="light" titleSize={3.4} /> : drawing}
          <OfflineBadge ctl={ctl} />
          {/* 16 Dec 2026: labelled tiles in the card's free height (as many lines as fit, then "+N more"). */}
          <DoorFacilities items={status.room.equipment ?? []} colour={look.solid} rows={3} fill divider={`${look.solid}26`} />
        </section>

        <SplitSchedule ctl={ctl} />
      </div>

      <BookBar ctl={ctl} />

      <SplitFooter ctl={ctl} />
    </div>
  );
}

/** "Today’s schedule": the date badge, the day bar and the bookings (Split and Split + Clock). */
export function SplitSchedule({ ctl }: { ctl: DoorController }) {
  const { look } = ctl;
  return (
    <section aria-label={t('Today’s schedule')} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl" style={{ ...SOFT_CARD, padding: u(2.6), gap: u(1.6) }}>
      <div className="flex flex-none items-center justify-between gap-3">
        <h2 className="font-display font-extrabold" style={fs(3)}>
          {t('Today’s schedule')}</h2>
        <span className="rounded-xl border-2 px-3 py-1 font-bold tracking-wide" style={{ ...fs(1.7), borderColor: C.brand, color: C.brand }}>
          {dayBadge(ctl.now, ctl.tz)}
        </span>
      </div>
      <DayBar timeline={ctl.timeline} nowColour={look.solid} height={u(5)} />
      {ctl.agenda.length ? (
        <UpcomingList ctl={ctl} includeNow label={t('Bookings today')} />
      ) : (
        <div className="grid flex-1 place-items-center text-center" style={{ color: C.ink2 }}>
          <div className="flex flex-col items-center" style={{ gap: u(1) }}>
            <CalendarIcon />
            <p className="font-bold" style={{ ...fs(2.4), color: C.ink }}>
              {t('No meetings scheduled')}</p>
            <p style={fs(1.8)}>{t('This room is available for walk-in bookings.')}</p>
          </div>
        </div>
      )}
    </section>
  );
}

/** "● Connected | Updated just now" and "Powered by MICO360 Tasks" (Split and Split + Clock). */
export function SplitFooter({ ctl }: { ctl: DoorController }) {
  return (
    <footer className="flex flex-none items-center justify-between" style={{ ...fs(1.6), color: C.ink2 }}>
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-full" aria-hidden="true" style={{ backgroundColor: ctl.online ? '#256F4B' : C.danger }} />
        {ctl.online ? (
          <>
            {t('Connected')}
            <span aria-hidden="true">|</span>
            {t('Updated just now')}
          </>
        ) : (
          ctl.offlineWords
        )}
      </span>
      <span>{t('Powered by MICO360 Tasks')}</span>
    </footer>
  );
}
