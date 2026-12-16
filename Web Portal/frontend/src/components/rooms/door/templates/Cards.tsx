import { andMoreLaterToday, u } from '../door-kit';
import { ActionButtons, CompanyBadge, DOOR_COLOURS as C, BrandMark, OfflineBadge, ProjectTag, SOFT_CARD, fs, WeekButton, StaleTag, StateWord, staleLook, wordMarks } from '../parts';
import { EmptyDay, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 8 "Cards" — a status band in the state's colour (the room, the word, the time left, the clock); today's
 * next three bookings as three large cards side by side (portrait: stacked), the one now marked; the buttons below.
 */
export function CardsTemplate({ ctl, orientation }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const cards = ctl.agenda.slice(0, 3);
  return (
    <div className="flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: C.ground, color: C.ink }}>
      <section aria-label={t('Room status')} className="flex flex-none flex-col text-white" style={{ backgroundImage: `linear-gradient(120deg, ${look.from}, ${look.to})`, backgroundColor: look.solid, padding: `${u(2.4)} ${u(3.4)}`, gap: u(1.6) }}>
        <div className="flex items-center" style={{ gap: u(2) }}>
          <BrandMark ctl={ctl} height={u(4.6)} chip />
          <div className="min-w-0 flex-1">
            <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(3.6)}>
              {status.room.name}
            </h1>
            <p className="truncate opacity-90" style={fs(1.8)} data-door-subtitle>
              {ctl.subtitle}
            </p>
          </div>
          <WeekButton ctl={ctl} tone="colour" />
          <div className="flex-none text-end">
            <p className="font-display font-bold leading-none tabular-nums" style={fs(4.6)}>
              {ctl.clock}
            </p>
            <p className="opacity-90" style={fs(1.7)}>
              {ctl.date}
            </p>
            <DoorWeather ctl={ctl} tone="colour" size={1.7} />
          </div>
        </div>
        <StaleTag ctl={ctl} tone="colour" />
        <div className="flex flex-wrap items-baseline" style={{ gap: `${u(0.6)} ${u(3)}` }}>
          <p className="font-display font-black leading-none tracking-tight" style={{ ...fs(status.state === 'SOON' ? (wide ? 7.6 : 7.4) : wide ? 9.4 : 9), ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
            <StateWord ctl={ctl} />
          </p>
          {ctl.countdown ?? plan.freeLine ? (
            <p className="font-bold" style={fs(3)} data-door-countdown>
              {ctl.countdown ?? plan.freeLine}
            </p>
          ) : null}
          <OfflineBadge ctl={ctl} dark />
        </div>
      </section>

      <section aria-label={t('Today')} className="flex min-h-0 flex-1 flex-col" style={{ padding: `${u(2.4)} ${u(3.4)}`, gap: u(1.6) }}>
        <h2 className="flex-none font-display font-extrabold" style={fs(2.8)}>
          {cards.length ? t('Coming up today') : t('Today')}
        </h2>
        {cards.length ? (
          <ol aria-label={t('Bookings today')} className={`grid min-h-0 flex-1 ${wide ? 'grid-cols-3' : 'grid-rows-3'}`} style={{ gap: u(2) }}>
            {cards.map((r) => {
              const [from] = r.when.split(' – ');
              return (
                <li
                  key={r.id}
                  className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl"
                  style={{ ...SOFT_CARD, ...(r.isNow ? { boxShadow: `inset 0 0 0 3px ${look.solid}, 0 12px 32px -18px rgba(33,27,26,0.28)` } : null), padding: u(2.4), gap: u(1.2) }}
                  data-agenda-row={r.isNow ? 'now' : r.isNext ? 'next' : 'later'}
                  aria-current={r.isNow ? 'true' : undefined}
                >
                  <div className="flex items-center justify-between" style={{ gap: u(1) }}>
                    <p className="font-display font-bold tabular-nums leading-none" style={fs(3.4)}>
                      {from}
                    </p>
                    {r.isNow || r.isNext ? (
                      <span className="rounded-full px-3 py-1 font-bold uppercase" style={{ ...fs(1.5), ...(r.isNow ? { backgroundColor: look.solid, color: '#FFFFFF' } : { backgroundColor: C.track }) }}>
                        {r.isNow ? t('Now') : t('Next')}
                      </span>
                    ) : null}
                  </div>
                  <p className="tabular-nums" style={{ ...fs(1.8), color: C.ink2 }}>
                    {r.when}
                  </p>
                  <p className={`${wide ? 'line-clamp-3' : 'line-clamp-2'} font-bold leading-tight [overflow-wrap:anywhere]`} style={fs(3)} data-door-title>
                    {r.title}
                  </p>
                  {r.project ? <ProjectTag name={r.project} color={C.ink} size={1.8} /> : null}
                  <div className="mt-auto flex min-w-0 items-center" style={{ gap: u(1.2) }}>
                    {r.company ? <CompanyBadge company={r.company} size={u(5)} ring /> : null}
                    <div className="min-w-0">
                      <p className="truncate font-semibold" style={fs(2)}>
                        {r.organizerName ?? (r.private ? t('Private booking') : '')}
                      </p>
                      {r.company ? (
                        <p className="truncate" style={{ ...fs(1.6), color: C.ink2 }}>
                          {r.company.name}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="grid flex-1 place-items-center rounded-3xl text-center" style={SOFT_CARD}>
            <EmptyDay size={3} walkIn={ctl.booking} />
          </div>
        )}
        {ctl.agenda.length > 3 ? <p style={{ ...fs(1.7), color: C.ink2 }}>{andMoreLaterToday(ctl.agenda.length - 3)}</p> : null}
      </section>

      <div className="flex-none" style={{ padding: `0 ${u(3.4)} ${u(2.6)}` }}>
        <ActionButtons ctl={ctl} />
      </div>
    </div>
  );
}
