import { clockParts, ringOf, u } from '../door-kit';
import { ActionButtons, DOOR_COLOURS as C, MicoLogo, OfflineBadge, fs } from '../parts';
import { Featured, UpcomingList, type TemplateProps } from './common';

/**
 * Template 7 "Clock" — a huge clock inside a ring in the state's colour; the ring's arc shows the time left in the
 * meeting (in use) or how much of the next hour is still free (free). The meeting on one side, what comes next on the
 * other (portrait: under the clock); the buttons along the bottom.
 */
export function ClockTemplate({ ctl, orientation }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const fraction = ringOf(status, ctl.now);
  const r = 44;
  const circumference = 2 * Math.PI * r;
  const { time, half } = clockParts(ctl.clock);
  const featured = plan.featured;
  const ring = (
    <div className="relative flex-none" style={{ width: wide ? u(56) : u(62), height: wide ? u(56) : u(62) }} data-door-ring={Math.round(fraction * 100)}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke={C.track} strokeWidth="6" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={look.solid} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${circumference * fraction} ${circumference}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <p className="font-display font-bold leading-none tabular-nums" style={fs(wide ? 12 : 13)}>
          {time}
          <span className="ms-1 align-top font-semibold" style={fs(3)}>
            {half}
          </span>
        </p>
        <p style={{ ...fs(1.9), color: C.ink2, marginTop: u(0.8) }}>{ctl.date}</p>
        <p className="font-display font-extrabold uppercase" style={{ ...fs(3.4), color: look.solid, marginTop: u(1.2) }} role="status" aria-live="polite">
          {ctl.word}
        </p>
        {ctl.countdown ? (
          <p className="font-semibold" style={{ ...fs(1.9), color: C.ink }} data-door-countdown>
            {ctl.countdown}
          </p>
        ) : null}
      </div>
    </div>
  );
  const meeting = (
    <section aria-label="Room status" className="flex min-h-0 min-w-0 flex-1 flex-col justify-center" style={{ gap: u(1.4) }}>
      <p className="font-bold uppercase tracking-wider" style={{ ...fs(1.6), color: look.solid }}>
        {status.current ? 'In this room now' : featured ? 'Starting soon' : 'Right now'}
      </p>
      {featured ? (
        <Featured ctl={ctl} booking={featured} tone="light" titleSize={3.4} />
      ) : (
        <p className="font-display font-bold" style={fs(3.2)}>
          {plan.freeLine ? `Free ${plan.freeLine === 'For the rest of today' ? 'for the rest of today' : plan.freeLine.toLowerCase()}` : 'Free'}
        </p>
      )}
      <OfflineBadge ctl={ctl} />
    </section>
  );
  const next = (
    <section aria-label="Later today" className="flex min-h-0 min-w-0 flex-1 flex-col justify-center overflow-hidden" style={{ gap: u(1.2) }}>
      <p className="font-bold uppercase tracking-wider" style={{ ...fs(1.6), color: C.ink2 }}>
        Next
      </p>
      <UpcomingList ctl={ctl} max={wide ? 3 : 2} label="Bookings later today" />
    </section>
  );
  return (
    <div className="flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: C.surface, color: C.ink, padding: `${u(2.6)} ${u(3.4)}`, gap: u(2) }}>
      <header className="flex flex-none items-center" style={{ gap: u(2) }}>
        <MicoLogo height={u(5)} />
        <div className="min-w-0 flex-1 text-right">
          <h1 className="truncate font-display font-extrabold leading-tight" style={fs(3.8)}>
            {status.room.name}
          </h1>
          <p className="truncate" style={{ ...fs(1.9), color: C.ink2 }} data-door-subtitle>
            {ctl.subtitle}
          </p>
        </div>
      </header>
      {wide ? (
        <div className="flex min-h-0 flex-1 items-center" style={{ gap: u(3.4) }}>
          {meeting}
          {ring}
          {next}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center" style={{ gap: u(2.4) }}>
          {ring}
          <div className="flex min-h-0 w-full flex-1 flex-col" style={{ gap: u(2.4) }}>
            {meeting}
            {next}
          </div>
        </div>
      )}
      <div className="flex-none">
        <ActionButtons ctl={ctl} />
      </div>
    </div>
  );
}
