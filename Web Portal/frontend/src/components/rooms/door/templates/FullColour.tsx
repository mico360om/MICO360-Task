import { timeRange } from '../../door-layout';
import { moreLaterToday, u } from '../door-kit';
import { ActionButtons, CompanyBadge, BrandMark, OfflineBadge, StaleTag, StateWord, fs, WeekButton, staleLook, wordMarks } from '../parts';
import { Booker, NextCard, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 3 "Full colour" — the whole screen in the state's colour with one giant word (AVAILABLE / OCCUPIED /
 * STARTING SOON), the meeting and the time left under it, what comes next, and the buttons along the bottom edge:
 * readable from across the corridor.
 */
export function FullColourTemplate({ ctl, orientation }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const featured = plan.featured;
  // Door clarity (owner, 16 Dec 2026): the giant word left a large empty field — the next booking takes some of it as
  // an Up next card (beside the meeting in landscape, under it upright); the strip below then starts after it.
  const upNext = featured && status.next && status.next.id !== featured.id ? status.next : null;
  const rest = ctl.upcoming.filter((r) => r.id !== featured?.id && r.id !== upNext?.id);
  const next = rest.slice(0, wide ? 2 : 3);
  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden text-white"
      style={{ backgroundImage: `linear-gradient(150deg, ${look.from} 0%, ${look.to} 100%)`, backgroundColor: look.solid, padding: `${u(3)} ${u(3.6)}`, gap: u(2) }}
    >
      <header className="flex flex-none items-center" style={{ gap: u(2) }}>
        <BrandMark ctl={ctl} height={u(5)} chip />
        <div className="min-w-0 flex-1">
          {/* Review 1.34.0: upright, the company logo leaves less room — the name may take two lines. */}
          <h1 dir="auto" className={`rtl:text-right ${wide ? 'truncate' : 'line-clamp-2 [overflow-wrap:anywhere]'} font-display font-extrabold leading-tight`} style={fs(4)}>
            {status.room.name}
          </h1>
          <p className="truncate opacity-90" style={fs(2)} data-door-subtitle>
            {ctl.subtitle}
          </p>
        </div>
        <WeekButton ctl={ctl} tone="colour" iconOnly={!wide} />
        <div className="flex-none text-end">
          <p className="font-display font-bold leading-none tabular-nums" style={fs(5)}>
            {ctl.clock}
          </p>
          <p className="opacity-90" style={fs(1.9)}>
            {ctl.date}
          </p>
          <DoorWeather ctl={ctl} tone="colour" size={1.9} />
        </div>
      </header>

      <section aria-label={t('Room status')} className={`flex min-h-0 flex-1 ${upNext && wide ? 'flex-row items-center' : 'flex-col justify-center'}`} style={{ gap: u(upNext && wide ? 3 : 2) }}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-center" style={{ gap: u(2) }}>
        <StaleTag ctl={ctl} tone="colour" size={2.2} />
        <p className="font-display font-black uppercase leading-[0.9] tracking-tight" style={{ ...fs(wide ? (status.state === 'SOON' ? 13 : upNext ? 15 : 17) : status.state === 'SOON' ? 10 : 12), ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
          <StateWord ctl={ctl} />
        </p>
        {featured ? (
          <div className="flex min-w-0 flex-col" style={{ gap: u(1.4) }} data-door-featured>
            <p className="line-clamp-2 font-display font-bold leading-tight [overflow-wrap:anywhere]" style={fs(5)} data-door-title>
              {featured.private ? t('Booked') : featured.title}
            </p>
            <div className={`flex min-w-0 ${wide ? 'flex-row items-center' : 'flex-col'}`} style={{ gap: u(2.4) }}>
              <Booker booking={featured} tone="colour" />
              <p className="font-semibold tabular-nums" style={fs(2.6)}>
                {timeRange(featured, ctl.tz)}
              </p>
            </div>
          </div>
        ) : plan.freeLine ? (
          <p className="font-semibold opacity-95" style={fs(3.6)}>
            {plan.freeLine}
          </p>
        ) : null}
        {ctl.countdown ? (
          <p className="w-fit rounded-full font-bold" style={{ ...fs(3), backgroundColor: 'rgba(0,0,0,0.22)', padding: `${u(0.6)} ${u(2)}` }} data-door-countdown>
            {ctl.countdown}
          </p>
        ) : null}
        <OfflineBadge ctl={ctl} dark />
        {upNext && !wide ? <NextCard ctl={ctl} booking={upNext} tone="colour" /> : null}
        </div>
        {upNext && wide ? (
          <div className="flex min-w-0 flex-none" style={{ width: '34%' }}>
            <NextCard ctl={ctl} booking={upNext} tone="colour" big />
          </div>
        ) : null}
      </section>

      {next.length ? (
        <ul aria-label={t('Later today')} className={`flex min-w-0 flex-none ${wide ? 'flex-row' : 'flex-col'}`} style={{ gap: u(1.2) }}>
          {next.map((r) => (
            <li key={r.id} className="flex min-w-0 flex-1 items-center rounded-[1.25rem]" style={{ backgroundColor: 'rgba(0,0,0,0.18)', padding: `${u(1.2)} ${u(1.8)}`, gap: u(1.2) }}>
              <span className="flex-none font-bold tabular-nums" style={fs(2)}>
                {r.when}
              </span>
              {r.company ? <CompanyBadge company={r.company} size={u(3.6)} /> : null}
              <span className="truncate" style={fs(2)}>
                {r.title}
                {r.organizerName ? ` · ${r.organizerName}` : ''}
              </span>
            </li>
          ))}
          {rest.length > next.length ? (
            <li className="flex flex-none items-center font-semibold" style={{ ...fs(2), padding: `0 ${u(1)}` }} data-door-more>
              {moreLaterToday(rest.length - next.length)}
            </li>
          ) : null}
        </ul>
      ) : null}

      <div className="flex-none">
        <ActionButtons ctl={ctl} tone="colour" />
      </div>
    </div>
  );
}
