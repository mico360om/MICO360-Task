import { DoorFacilities } from '../DoorFacilities';
import { seatingWord } from '../../door-layout';
import { buildingOf, seatsOf, u } from '../door-kit';
import { ActionButtons, DOOR_COLOURS as C, BrandMark, OfflineBadge, RoomDrawing, SOFT_CARD, fs, WeekButton, StaleTag, StateWord, staleLook, wordMarks } from '../parts';
import { Featured, UpcomingList, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 10 "Info board" — for rooms people don't know: the state (word, meeting, time left, buttons) beside the
 * room's facts — its layout drawing or floor plan, seats, seating style, floor and building, and its equipment — and
 * a compact list of the rest of today.
 */
export function InfoBoardTemplate({ ctl, orientation }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const room = status.room;
  const facts: Array<[string, string]> = [
    [t('Seats'), seatsOf(room.capacity) ?? '—'],
    [t('Layout'), seatingWord(room.seatingStyle) || '—'],
    [t('Floor'), room.floor || '—'],
    [t('Building'), buildingOf(room) || '—'],
  ];
  const featured = plan.featured;
  return (
    <div className="flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: C.ground, color: C.ink, padding: u(2.6), gap: u(2) }}>
      <header className="flex flex-none items-center" style={{ gap: u(2) }}>
        <BrandMark ctl={ctl} height={u(5)} />
        <div className="min-w-0 flex-1">
          <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(4)}>
            {room.name}
          </h1>
          <p className="truncate" style={{ ...fs(1.9), color: C.ink2 }} data-door-subtitle>
            {ctl.subtitle}
          </p>
        </div>
        <WeekButton ctl={ctl} />
        <div className="flex-none text-end">
          <p className="font-display font-bold leading-none tabular-nums" style={fs(4.6)}>
            {ctl.clock}
          </p>
          <p style={{ ...fs(1.7), color: C.ink2 }}>{ctl.date}</p>
          <DoorWeather ctl={ctl} size={1.7} />
        </div>
      </header>

      <div className={`grid min-h-0 flex-1 ${wide ? 'grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] grid-rows-[minmax(0,1fr)]' : 'grid-cols-1 grid-rows-[auto_minmax(0,1fr)]'}`} style={{ gap: u(2) }}>
        <section aria-label={t('Room status')} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl text-white" style={{ backgroundImage: `linear-gradient(150deg, ${look.from}, ${look.to})`, backgroundColor: look.solid, padding: u(2.6), gap: u(1.6) }}>
          <StaleTag ctl={ctl} tone="colour" />
          <p className="font-display font-black leading-none tracking-tight" style={{ ...fs(status.state === 'SOON' ? 6 : 7.6), ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
            <StateWord ctl={ctl} />
          </p>
          {featured ? (
            <Featured ctl={ctl} booking={featured} tone="colour" titleSize={3.4} />
          ) : (
            <>
              {plan.freeLine ? (
                <p className="font-semibold" style={fs(2.4)}>
                  {plan.freeLine}
                </p>
              ) : null}
              {ctl.countdown ? (
                <p className="w-fit rounded-full font-bold" style={{ ...fs(2), backgroundColor: 'rgba(0,0,0,0.22)', padding: `${u(0.4)} ${u(1.6)}` }} data-door-countdown>
                  {ctl.countdown}
                </p>
              ) : null}
            </>
          )}
          <OfflineBadge ctl={ctl} dark />
          <div className="mt-auto">
            <ActionButtons ctl={ctl} tone="colour" />
          </div>
        </section>

        <div className={`flex min-h-0 min-w-0 ${wide ? 'flex-col' : 'flex-row'}`} style={{ gap: u(2) }}>
          <section aria-label={t('About this room')} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl" style={{ ...SOFT_CARD, padding: u(2.4), gap: u(1.4) }}>
            <h2 className="font-display font-bold" style={fs(2.4)}>
              {t('About this room')}</h2>
            <div className="flex min-h-0 flex-1" style={{ gap: u(2) }}>
              <RoomDrawing ctl={ctl} preferPlan className="min-h-0 min-w-0 flex-1" style={{ color: C.ink2 }} />
              <dl className="grid flex-none content-start" style={{ gap: u(1), ...fs(1.8) }}>
                {facts.map(([k, v]) => (
                  <div key={k}>
                    <dt className="font-bold uppercase tracking-wide" style={{ ...fs(1.3), color: C.ink2 }}>
                      {k}
                    </dt>
                    <dd className="font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <DoorFacilities items={room.equipment ?? []} rows={wide ? 1 : 2} colour={C.brand} heading={false} />
          </section>
          <section aria-label={t('Today')} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl" style={{ ...SOFT_CARD, padding: u(2.4), gap: u(1.2) }}>
            <h2 className="flex-none font-display font-bold" style={fs(2.4)}>
              {t('Today')}</h2>
            <UpcomingList ctl={ctl} includeNow max={wide ? 3 : 4} label={t('Bookings today')} />
          </section>
        </div>
      </div>
    </div>
  );
}
