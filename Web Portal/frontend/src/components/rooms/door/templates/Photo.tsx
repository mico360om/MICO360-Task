import { useState } from 'react';
import { assetUrl } from '../../../../api/client';
import { moreLaterToday, u } from '../door-kit';
import { ActionButtons, BrandMark, OfflineBadge, RoomDrawing, fs, WeekButton, StaleTag, StateWord, staleLook, wordMarks } from '../parts';
import { Featured, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 9 "Photo" — the room's cover photo fills the screen, darkened, with a frosted panel for the state, the
 * meeting and the buttons, and a smaller one for the rest of today. No photo (or it won't load): the room's layout
 * drawing on a dark ground instead.
 */
export function PhotoTemplate({ ctl, orientation }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const cover = status.room.coverUrl ? assetUrl(status.room.coverUrl) : undefined;
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = !!cover && failed !== cover;
  const frost = { backgroundColor: 'rgba(24,20,19,0.55)', backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)', border: '1px solid rgba(255,255,255,0.18)' } as const;
  const featured = plan.featured;
  return (
    <div className="relative h-full w-full overflow-hidden text-white" style={{ backgroundColor: '#2B2523' }}>
      {showPhoto ? (
        <img src={cover} alt="" onError={() => setFailed(cover!)} className="absolute inset-0 h-full w-full object-cover" data-door-photo />
      ) : (
        <div className="absolute inset-0 grid place-items-center" style={{ background: 'radial-gradient(circle at 70% 30%, #4A403D, #1F1B1A)', color: 'rgba(255,255,255,0.35)' }} data-door-photo="drawing">
          <RoomDrawing ctl={ctl} className="h-[70%] w-[70%]" />
        </div>
      )}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.15) 40%, rgba(0,0,0,0.6) 100%)' }} aria-hidden="true" />

      <div className={`relative flex h-full w-full ${wide ? 'flex-row' : 'flex-col-reverse'}`} style={{ padding: u(3), gap: u(2.4) }}>
        <section aria-label={t('Room status')} className={`flex min-h-0 min-w-0 flex-col rounded-3xl ${wide ? 'w-[50%]' : ''}`} style={{ ...frost, padding: u(3), gap: u(1.8) }}>
          <div className="flex items-center" style={{ gap: u(1.6) }}>
            <BrandMark ctl={ctl} height={u(4.2)} chip />
            <div className="min-w-0">
              <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(3.4)}>
                {status.room.name}
              </h1>
              <p className="truncate opacity-85" style={fs(1.7)} data-door-subtitle>
                {ctl.subtitle}
              </p>
            </div>
            <div className="ms-auto flex-none">
              <WeekButton ctl={ctl} tone="dark" />
            </div>
          </div>
          <StaleTag ctl={ctl} tone="dark" />
          <p className="flex w-fit items-center font-display font-black leading-none tracking-tight" style={{ ...fs(status.state === 'SOON' ? (wide ? 6 : 6.6) : wide ? 7.6 : 8), gap: u(1.4), ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
            <span className="rounded-full" style={{ width: u(2.6), height: u(2.6), backgroundColor: look.from, boxShadow: '0 0 0 4px rgba(255,255,255,0.85)' }} aria-hidden="true" />
            <StateWord ctl={ctl} />
          </p>
          {featured ? (
            <Featured ctl={ctl} booking={featured} tone="dark" titleSize={3.6} />
          ) : (
            <>
              {plan.freeLine ? (
                <p className="font-semibold" style={fs(3)}>
                  {plan.freeLine}
                </p>
              ) : null}
              {ctl.countdown ? (
                <p className="font-semibold opacity-90" style={fs(2.2)} data-door-countdown>
                  {ctl.countdown}
                </p>
              ) : null}
            </>
          )}
          <OfflineBadge ctl={ctl} dark />
          <div className="mt-auto">
            <ActionButtons ctl={ctl} tone="dark" />
          </div>
        </section>

        <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${wide ? 'items-end' : 'items-stretch'}`} style={{ gap: u(2) }}>
          <div className="rounded-3xl text-end" style={{ ...frost, padding: `${u(1.6)} ${u(2.4)}`, alignSelf: 'flex-end' }}>
            <p className="font-display font-bold leading-none tabular-nums" style={fs(6)}>
              {ctl.clock}
            </p>
            <p className="opacity-90" style={fs(1.8)}>
              {ctl.date}
            </p>
            <DoorWeather ctl={ctl} tone="dark" size={1.8} />
          </div>
          <section aria-label={t('Later today')} className={`flex min-h-0 flex-col overflow-hidden rounded-3xl ${wide ? 'mt-auto w-full max-w-[90%]' : 'mt-auto'}`} style={{ ...frost, padding: u(2.2), gap: u(1) }}>
            <h2 className="font-bold uppercase tracking-wider opacity-85" style={fs(1.6)}>
              {t('Later today')}</h2>
            {ctl.upcoming.length ? (
              <ul aria-label={t('Bookings later today')} className="flex flex-col overflow-hidden" style={{ gap: u(0.8) }}>
                {ctl.upcoming.slice(0, 3).map((r) => (
                  <li key={r.id} className="flex min-w-0 items-baseline" style={{ gap: u(1.4) }}>
                    <span className="flex-none font-bold tabular-nums" style={fs(2)}>
                      {r.when}
                    </span>
                    <span className="truncate" style={fs(2)}>
                      {r.title}
                      {r.organizerName ? ` · ${r.organizerName}` : ''}
                    </span>
                  </li>
                ))}
                {ctl.upcoming.length > 3 ? (
                  <li className="truncate font-semibold opacity-85" style={fs(1.8)} data-door-more>
                    {moreLaterToday(ctl.upcoming.length - 3)}
                  </li>
                ) : null}
              </ul>
            ) : (
              <p style={fs(2)}>{t('No more bookings today')}</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
