import type { Timeline } from '../../door-layout';
import { u, upcomingWords } from '../door-kit';
import { ActionButtons, DOOR_COLOURS as C, PRIVATE_BLOCK, DayBar, BrandMark, OfflineBadge, StaleTag, StateWord, fs, WeekButton, staleLook, wordMarks } from '../parts';
import { Featured, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 4 "Timeline" — a status strip on top; the day as one big timeline with every booking drawn as a labelled
 * block and a now-line (across the screen in landscape, top to bottom in portrait); the meeting now (or next) and the
 * buttons underneath.
 */
function VerticalDay({ timeline, nowColour }: { timeline: Timeline; nowColour: string }) {
  return (
    <div data-door-timeline className="relative min-h-0 flex-1 overflow-hidden rounded-2xl" style={{ backgroundColor: C.track, marginInlineStart: u(9) }}>
      {timeline.marks.map((m, i) => (
        <span key={`m${i}`} aria-hidden="true" className="absolute left-0 right-0 h-px" style={{ top: `${m.left}%`, backgroundColor: C.line }}>
          <span className="absolute -translate-y-1/2 whitespace-nowrap tabular-nums" style={{ ...fs(1.5), color: C.ink2, insetInlineEnd: `calc(100% + ${u(1)})` }}>
            {m.label}
          </span>
        </span>
      ))}
      {timeline.blocks.map((b) => (
        <div
          key={b.id}
          title={`${b.private ? t('Booked') : b.title} · ${b.when}`}
          className="absolute flex min-w-0 flex-col justify-center overflow-hidden rounded-xl"
          style={{
            top: `${b.left}%`,
            height: `${b.width}%`,
            left: '4%',
            right: '4%',
            minHeight: u(4.5),
            padding: `0 ${u(1.4)}`,
            backgroundColor: b.isNow ? nowColour : b.private ? PRIVATE_BLOCK : '#FFFFFF',
            color: b.isNow || b.private ? '#FFFFFF' : C.ink,
            border: b.isNow || b.private ? 'none' : `1.5px solid ${C.ink2}`,
          }}
          data-block={b.isNow ? 'now' : 'later'}
        >
          <span className="truncate font-bold leading-tight" style={fs(2)}>
            {b.private ? t('Booked') : b.title}
          </span>
          <span className="truncate leading-tight opacity-85" style={fs(1.6)}>
            {b.when}
          </span>
        </div>
      ))}
      {timeline.now != null ? (
        <span aria-hidden="true" className="absolute left-0 right-0 h-[3px] -translate-y-1/2" style={{ top: `${timeline.now}%`, backgroundColor: C.brand }} data-now-line>
          <span className="absolute start-0 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full" style={{ backgroundColor: C.brand }} />
        </span>
      ) : null}
    </div>
  );
}

export function TimelineTemplate({ ctl, orientation, size }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const featured = plan.featured ?? status.next;
  // Upright (up to 899 px wide) or a small phone: the top bar takes two rows (name and buttons, then the state and the
  // clock), so the room's name stays readable.
  const narrow = !!size && (size.w < 560 || (!wide && size.w < 900));
  return (
    <div className="flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: C.ground, color: C.ink }}>
      <header className={`flex flex-none items-center text-white ${narrow ? 'flex-wrap' : ''}`} style={{ backgroundColor: look.solid, padding: `${u(1.8)} ${u(3)}`, gap: u(2.4) }}>
        <BrandMark ctl={ctl} height={u(4.6)} chip />
        <div className="min-w-0 flex-1" style={narrow ? { minWidth: '6em' } : undefined}>
          <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(3.6)}>
            {status.room.name}
          </h1>
          <p className="truncate opacity-90" style={fs(1.8)} data-door-subtitle>
            {ctl.subtitle}
          </p>
        </div>
        {/* A small phone held upright: the button's words would push the state off the screen — its icon only. */}
        <WeekButton ctl={ctl} tone="colour" iconOnly={!!size && size.w < 560} />
        <div className={narrow ? 'flex w-full items-center justify-between' : 'contents'} data-door-state-row={narrow || undefined}>
        <div className="flex flex-none flex-col items-end text-end">
          <StaleTag ctl={ctl} tone="colour" size={1.5} />
          <p className="font-display font-black uppercase leading-none" style={{ ...fs(status.state === 'SOON' ? 4.2 : 5), ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
            <StateWord ctl={ctl} />
          </p>
          {ctl.countdown ?? plan.freeLine ? (
            <p className="font-semibold opacity-95" style={fs(1.9)} data-door-countdown>
              {ctl.countdown ?? plan.freeLine}
            </p>
          ) : null}
        </div>
        <div className="flex-none border-s text-end" style={{ borderColor: 'rgba(255,255,255,0.35)', paddingInlineStart: u(2.4) }}>
          <p className="font-display font-extrabold leading-none tabular-nums" style={fs(4.6)}>
            {ctl.clock}
          </p>
          <p className="opacity-90" style={fs(1.6)}>
            {ctl.date}
          </p>
          <DoorWeather ctl={ctl} tone="colour" size={1.6} short={narrow} />
        </div>
        </div>
      </header>

      <section aria-label={t('Today')} className="flex min-h-0 flex-1 flex-col" style={{ padding: `${u(2.4)} ${u(3)} ${u(1)}`, gap: u(1.2) }}>
        <div className="flex flex-none items-baseline justify-between">
          <h2 className="font-display font-extrabold" style={fs(3)}>
            {t('Today')}</h2>
          <p style={{ ...fs(1.8), color: C.ink2 }}>{upcomingWords(ctl.upcoming.length)}</p>
        </div>
        {wide ? <DayBar timeline={ctl.timeline} nowColour={look.solid} tall /> : <VerticalDay timeline={ctl.timeline} nowColour={look.solid} />}
      </section>

      <section aria-label={t('Room status')} className={`flex flex-none ${wide ? 'flex-row items-end' : 'flex-col'}`} style={{ padding: `${u(1.4)} ${u(3)} ${u(2.6)}`, gap: u(2.4) }}>
        <div className="min-w-0 flex-1">
          {featured ? (
            <>
              <p className="font-bold uppercase tracking-wider" style={{ ...fs(1.8), color: look.solid }}>
                {plan.featured ? (status.current ? t('Now') : t('Starting soon')) : t('Next')}
              </p>
              <Featured ctl={ctl} booking={featured} tone="light" titleSize={3.8} lines={1} />
            </>
          ) : (
            <p className="font-display font-extrabold" style={{ ...fs(3.6), color: look.solid }}>
              {t('Free for the rest of today')}</p>
          )}
          <OfflineBadge ctl={ctl} />
        </div>
        <div className="min-w-0" style={{ flex: wide ? '0 1 52%' : undefined }}>
          <ActionButtons ctl={ctl} />
        </div>
      </section>
    </div>
  );
}
