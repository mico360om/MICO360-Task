import type { CSSProperties } from 'react';
import { clockParts, ringOf } from '../door-kit';
import { DOOR_COLOURS as C } from '../parts';
import type { DoorController } from '../useDoorController';

/**
 * The status ring shared by template 7 "Clock" and template 12 "Split + Clock": the time, the date, the state's word
 * and the countdown inside a ring in the state's colour whose arc shows the time left (ringOf). One component, so
 * both templates look and behave the same. Its size comes from `style` (width = height); the words inside scale with
 * the ring itself (container units), so a small ring in a card and a big one on its own both read well.
 */
export function DoorRing({ ctl, style, className = '' }: { ctl: DoorController; style: CSSProperties; className?: string }) {
  const { status, look } = ctl;
  const fraction = ringOf(status, ctl.now);
  const r = 44;
  const circumference = 2 * Math.PI * r;
  const { time, half } = clockParts(ctl.clock);
  const cq = (n: number): CSSProperties => ({ fontSize: `${n}cqmin` });
  return (
    <div className={`relative flex-none ${className}`} style={{ aspectRatio: '1 / 1', containerType: 'size', ...style }} data-door-ring={Math.round(fraction * 100)}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke={C.track} strokeWidth="6" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={look.solid} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${circumference * fraction} ${circumference}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center" style={{ padding: '14cqmin' }}>
        <p className="font-display font-bold leading-none tabular-nums" style={cq(19)}>
          {time}
          <span className="ms-1 align-top font-semibold" style={cq(6)}>
            {half}
          </span>
        </p>
        <p className="leading-tight" style={{ ...cq(5), color: C.ink2, marginTop: '2cqmin' }}>
          {ctl.date}
        </p>
        <p className="font-display font-extrabold uppercase leading-tight" style={{ ...cq(7), color: look.solid, marginTop: '3cqmin' }} role="status" aria-live="polite">
          {ctl.word}
        </p>
        {ctl.countdown ? (
          <p className="font-semibold leading-tight" style={{ ...cq(5), color: C.ink }} data-door-countdown>
            {ctl.countdown}
          </p>
        ) : null}
      </div>
    </div>
  );
}
