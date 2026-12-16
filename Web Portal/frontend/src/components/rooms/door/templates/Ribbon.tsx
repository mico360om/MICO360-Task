import { u } from '../door-kit';
import { ActionButtons, DOOR_COLOURS as C, BrandMark, OfflineBadge, StaleTag, StateWord, fs, WeekButton, staleLook, wordMarks } from '../parts';
import { Featured, RoomInfo, UpcomingList, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 11 "Ribbon" — a tall ribbon in the state's colour down the left edge with the state written along it; the
 * room, the meeting and the next bookings in a clean white area; the buttons in a column on the right (portrait:
 * along the bottom).
 */
export function RibbonTemplate({ ctl, orientation }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const featured = plan.featured;
  return (
    <div className="flex h-full w-full overflow-hidden" style={{ backgroundColor: C.surface, color: C.ink }}>
      <section
        aria-label={t('Room status')}
        className="relative flex h-full flex-none flex-col items-center justify-between overflow-hidden text-white"
        style={{ width: wide ? u(16) : u(14), backgroundImage: `linear-gradient(180deg, ${look.from}, ${look.to})`, backgroundColor: look.solid, padding: `${u(2.4)} 0` }}
      >
        <span className="rounded-full bg-white" style={{ width: u(2.4), height: u(2.4) }} aria-hidden="true" />
        <p
          className="whitespace-nowrap font-display font-black uppercase leading-none tracking-[0.08em]"
          style={{ ...fs(status.state === 'SOON' ? (wide ? 8.6 : 8) : wide ? 10 : 9.2), writingMode: 'vertical-rl', transform: 'rotate(180deg)', ...staleLook(ctl) }}
          role="status"
          aria-live="polite"
          {...wordMarks(ctl)}
        >
          <StateWord ctl={ctl} />
        </p>
        <span className="rounded-full bg-white/70" style={{ width: u(1.2), height: u(1.2) }} aria-hidden="true" />
      </section>

      <div className={`flex min-h-0 min-w-0 flex-1 ${wide ? 'flex-row' : 'flex-col'}`} style={{ padding: `${u(3)} ${u(3.4)}`, gap: u(3) }}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ gap: u(2.2) }}>
          <header className="flex flex-none items-start justify-between" style={{ gap: u(2) }}>
            <div className="min-w-0">
              <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(4.6)}>
                {status.room.name}
              </h1>
              <p className="truncate" style={{ ...fs(2), color: C.ink2 }} data-door-subtitle>
                {ctl.subtitle}
              </p>
            </div>
            <div className="flex-none text-end">
              <p className="font-display font-bold leading-none tabular-nums" style={fs(5)}>
                {ctl.clock}
              </p>
              <p style={{ ...fs(1.8), color: C.ink2 }}>{ctl.date}</p>
              <DoorWeather ctl={ctl} size={1.8} />
            </div>
          </header>
          <span className="h-1 w-full flex-none rounded-full" style={{ backgroundColor: look.soft }} aria-hidden="true">
            <span className="block h-full rounded-full" style={{ width: u(12), backgroundColor: look.solid }} />
          </span>
          <div className="flex flex-none flex-col" style={{ gap: u(1) }}>
            {/* Offline: the ribbon's word is the last known status — said here, at the top of the page. */}
            <StaleTag ctl={ctl} size={2} />
            {featured ? (
              <Featured ctl={ctl} booking={featured} tone="light" titleSize={4.8} />
            ) : (
              <div style={{ gap: u(0.8) }} className="flex flex-col">
                <p className="font-display font-extrabold" style={{ ...fs(4.8), color: look.solid }}>
                  {plan.freeSentence ?? t('Free')}
                </p>
                {ctl.countdown ? (
                  <p className="font-semibold" style={fs(2.2)} data-door-countdown>
                    {ctl.countdown}
                  </p>
                ) : null}
              </div>
            )}
            <OfflineBadge ctl={ctl} />
          </div>
          {/* Door clarity (owner, 16 Dec 2026): the list takes what its rows need; the room's seats and facilities fill the
              empty space under it (it was blank on a booked screen). */}
          <section aria-label={t('Later today')} className="flex min-h-0 flex-col overflow-hidden" style={{ gap: u(1), flex: '0 1 auto' }}>
            <h2 className="flex-none font-bold uppercase tracking-wider" style={{ ...fs(1.6), color: C.ink2 }}>
              {t('Later today')}</h2>
            <UpcomingList ctl={ctl} max={wide ? 3 : 4} label={t('Bookings later today')} />
          </section>
          <RoomInfo ctl={ctl} rows={wide ? 2 : 3} />
          <div className="flex flex-none items-center justify-between" style={{ gap: u(2) }}>
            <BrandMark ctl={ctl} height={u(4)} />
            <WeekButton ctl={ctl} />
            <span style={{ ...fs(1.5), color: C.ink2 }}>{t('Powered by MICO360 Tasks')}</span>
          </div>
        </div>
        {ctl.buttons.length || ctl.readOnly ? (
          <div className={`flex min-w-0 flex-col justify-center ${wide ? 'flex-none' : ''}`} style={{ width: wide ? u(30) : undefined }}>
            <ActionButtons ctl={ctl} direction={wide ? 'column' : 'row'} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
