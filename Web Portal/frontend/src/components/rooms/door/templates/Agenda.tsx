import { timeRange } from '../../door-layout';
import { u } from '../door-kit';
import { ActionButtons, CompanyBadge, DOOR_COLOURS as C, BrandMark, OfflineBadge, ProjectTag, SOFT_CARD, fs, WeekButton, StaleTag, StateWord, staleLook, wordMarks } from '../parts';
import { EmptyDay, MoreLine, type TemplateProps } from './common';
import { FitList } from '../fit';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 5 "Agenda" — a narrow status column (the state's colour: the word, the meeting now in short, the time left
 * and the buttons) and the rest of the screen a large list of today's bookings — time, title, organizer and company
 * logo — with the one now highlighted. Portrait: the status as a band on top.
 */
export function AgendaTemplate({ ctl, orientation, size }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const featured = plan.featured;
  return (
    <div className={`flex h-full w-full overflow-hidden ${wide ? 'flex-row' : 'flex-col'}`} style={{ backgroundColor: C.ground, color: C.ink }}>
      <section
        aria-label={t('Room status')}
        className="flex min-h-0 flex-none flex-col text-white"
        style={{ width: wide ? '34%' : undefined, backgroundImage: `linear-gradient(170deg, ${look.from}, ${look.to})`, backgroundColor: look.solid, padding: u(3), gap: u(1.8) }}
      >
        <div className="flex items-center justify-between" style={{ gap: u(1.4) }}>
          <BrandMark ctl={ctl} height={u(4.4)} chip />
          <WeekButton ctl={ctl} tone="colour" />
          {!wide ? (
            <p className="font-display font-bold tabular-nums" style={fs(4)}>
              {ctl.clock}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(3.4)}>
            {status.room.name}
          </h1>
          <p className="truncate opacity-90" style={fs(1.8)} data-door-subtitle>
            {ctl.subtitle}
          </p>
        </div>
        <div>
          <StaleTag ctl={ctl} tone="colour" />
          <p className="font-display font-black leading-none tracking-tight" style={{ ...fs(wide ? (status.state === 'SOON' ? 6 : 7.6) : 8), ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
            <StateWord ctl={ctl} />
          </p>
          {featured ? (
            <p className="mt-2 line-clamp-2 font-bold leading-snug [overflow-wrap:anywhere]" style={fs(2.7)} data-door-title>
              {featured.private ? t('Booked') : featured.title}
              <span className="block font-semibold opacity-95 tabular-nums" style={fs(2.1)}>
                {timeRange(featured, ctl.tz)}
              </span>
            </p>
          ) : null}
          {featured && !featured.private && featured.project ? (
            <div className="mt-1.5">
              <ProjectTag name={featured.project} color="#FFFFFF" size={1.9} />
            </div>
          ) : plan.freeLine ? (
            <p className="mt-2 font-semibold opacity-95" style={fs(2.2)}>
              {plan.freeLine}
            </p>
          ) : null}
          {ctl.countdown ? (
            <p className="mt-3 w-fit rounded-full font-bold" style={{ ...fs(2), backgroundColor: 'rgba(0,0,0,0.22)', padding: `${u(0.4)} ${u(1.6)}` }} data-door-countdown>
              {ctl.countdown}
            </p>
          ) : null}
        </div>
        <OfflineBadge ctl={ctl} dark />
        <div className="mt-auto">
          <ActionButtons ctl={ctl} tone="colour" direction={wide && !(size && size.h < 700 && ctl.buttons.length > 3) ? 'column' : 'row'} />
        </div>
      </section>

      <section aria-label={t('Today')} className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ padding: `${u(3)} ${u(3.4)}`, gap: u(2) }}>
        <div className="flex flex-none items-end justify-between" style={{ gap: u(2) }}>
          <div>
            <h2 className="font-display font-bold leading-none" style={fs(4)}>
              {t('Today')}</h2>
            <p style={{ ...fs(1.9), color: C.ink2, marginTop: u(0.6) }}>{ctl.date}</p>
            <DoorWeather ctl={ctl} size={1.9} align="start" />
          </div>
          {wide ? (
            <p className="font-display font-bold leading-none tabular-nums" style={fs(5.4)}>
              {ctl.clock}
            </p>
          ) : null}
        </div>
        {ctl.agenda.length ? (
          <FitList
            as="ol"
            items={ctl.agenda}
            keyOf={(r) => r.id}
            label={t('Bookings today')}
            className="flex min-h-0 flex-1 flex-col"
            style={{ gap: u(1.2) }}
            more={(n) => <MoreLine n={n} />}
            itemProps={(r) => ({ 'data-agenda-row': r.isNow ? 'now' : r.isNext ? 'next' : 'later', 'aria-current': r.isNow ? 'true' : undefined })}
            render={(r) => {
              const [from, to] = r.when.split(' – ');
              return (
                <div
                  className="flex min-w-0 flex-none items-center rounded-2xl"
                  style={{ gap: u(2), padding: `${u(1.6)} ${u(2)}`, ...(r.isNow ? { backgroundColor: look.soft, boxShadow: `inset ${u(0.8)} 0 0 ${look.solid}` } : SOFT_CARD) }}
                >
                  <div className="flex-none tabular-nums leading-tight" style={{ width: u(14) }}>
                    <p className="font-display font-bold" style={fs(2.8)}>
                      {from}
                    </p>
                    <p style={{ ...fs(1.7), color: C.ink2 }}>{t('to {time}', { time: to })}</p>
                  </div>
                  {r.company ? <CompanyBadge company={r.company} size={u(6)} ring /> : null}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold leading-snug" style={fs(2.7)}>
                      {r.title}
                    </p>
                    <p className="truncate" style={{ ...fs(1.9), color: C.ink2 }}>
                      {r.organizerName ?? (r.private ? t('Private booking') : '')}
                    </p>
                  </div>
                  {r.isNow || r.isNext ? (
                    <span className="flex-none rounded-full px-3 py-1 font-bold uppercase" style={{ ...fs(1.5), ...(r.isNow ? { backgroundColor: look.solid, color: '#FFFFFF' } : { backgroundColor: C.track, color: C.ink }) }}>
                      {r.isNow ? t('Now') : t('Next')}
                    </span>
                  ) : null}
                </div>
              );
            }}
          />
        ) : (
          <div className="grid flex-1 place-items-center rounded-3xl text-center" style={SOFT_CARD}>
            <EmptyDay size={2.8} walkIn={ctl.booking} />
          </div>
        )}
      </section>
    </div>
  );
}
