import { useEffect, useState, type CSSProperties } from 'react';
import { doorClock } from '../../door-layout';
import { t } from '../../../../lib/i18n';
import { clockParts, ringArc } from '../door-kit';
import { DOOR_COLOURS as C, StateWord, staleLook, wordMarks } from '../parts';
import type { DoorController } from '../useDoorController';

const R = 44;
const CIRCUMFERENCE = 2 * Math.PI * R;
/** A point on the ring `turn` of the way round from 12 o'clock (the SVG's 0–100 box). */
const at = (turn: number, r: number) => ({ x: 50 + r * Math.sin(turn * 2 * Math.PI), y: 50 - r * Math.cos(turn * 2 * Math.PI) });
const TICKS = Array.from({ length: 60 }, (_, i) => {
  const hour = i % 5 === 0;
  const a = at(i / 60, hour ? 35 : 36.8);
  const b = at(i / 60, 39);
  return { i, hour, a, b };
});

/**
 * The status ring shared by template 7 "Clock" and template 12 "Split + Clock" (one component, so both get the same
 * look): a clock face — 60 minute ticks, the 12 hours bolder — with the time, the date, the state's word and the
 * countdown inside. The arc (ringArc) sweeps from the minute hand to the moment that matters, at most an hour round:
 * the meeting's end (in use), its start (starting soon, amber) or the next booking's start (free), with a dot where
 * it ends; free with nothing later today, a calm full ring. Its size comes from `style` (width = height); the words
 * inside scale with the ring itself (container units), so a small ring in a card and a big one on its own both read.
 */
/**
 * Owner, 5 Dec 2026 ("include seconds"): the ring's clock ticks every second. Only the ring re-draws each second
 * (its own timer); the rest of the door keeps its 15-second beat. A preview or test with a fixed "now" (far from the
 * real time) keeps that time, standing still.
 */
function useRingTime(now: Date): Date {
  const fixed = Math.abs(now.getTime() - Date.now()) > 30_000;
  const [tick, setTick] = useState(() => new Date());
  useEffect(() => {
    if (fixed) return;
    const t = setInterval(() => setTick(new Date()), 1000);
    return () => clearInterval(t);
  }, [fixed]);
  return fixed ? now : tick;
}

export function DoorRing({ ctl, style, className = '' }: { ctl: DoorController; style: CSSProperties; className?: string }) {
  const { status, look } = ctl;
  const arc = ringArc(status, ctl.now, ctl.tz);
  const calm = arc.kind === 'day';
  const end = at(arc.start + arc.sweep, R);
  const shown = useRingTime(ctl.now);
  const { time, half } = clockParts(doorClock(shown, ctl.tz));
  const seconds = String(shown.getUTCSeconds()).padStart(2, '0');
  const cq = (n: number): CSSProperties => ({ fontSize: `${n}cqmin` });
  const line = calm ? t('Free for the rest of the day') : ctl.countdown;
  return (
    <div
      className={`relative flex-none ${className}`}
      style={{ aspectRatio: '1 / 1', containerType: 'size', ...style }}
      data-door-ring={Math.round(arc.sweep * 100)}
      data-door-ring-kind={arc.kind}
    >
      <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
        <circle cx="50" cy="50" r="48.5" fill={C.surface} />
        <circle cx="50" cy="50" r={R} fill="none" stroke={C.track} strokeWidth="6" />
        {TICKS.map((t) => (
          <line key={t.i} x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} stroke={C.ink2} strokeOpacity={t.hour ? 0.55 : 0.25} strokeWidth={t.hour ? 1 : 0.5} strokeLinecap="round" />
        ))}
        {arc.sweep > 0 ? (
          <circle
            cx="50"
            cy="50"
            r={R}
            fill="none"
            stroke={look.solid}
            strokeOpacity={calm ? 0.45 : 1}
            strokeWidth="6"
            strokeLinecap={arc.sweep >= 1 ? 'butt' : 'round'}
            strokeDasharray={`${CIRCUMFERENCE * arc.sweep} ${CIRCUMFERENCE}`}
            transform={`rotate(${-90 + arc.start * 360} 50 50)`}
            data-door-arc
          />
        ) : null}
        {!calm && arc.sweep > 0 ? <circle cx={end.x} cy={end.y} r="4.2" fill={C.surface} stroke={look.solid} strokeWidth="2.4" data-door-arc-end /> : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center" style={{ padding: '17cqmin' }}>
        <p className="whitespace-nowrap font-display font-bold leading-none tabular-nums" style={cq(time.length > 4 ? 13 : 14.5)} data-door-ring-time>
          {time}
          <span className="font-semibold" style={{ ...cq(7), color: C.ink2 }} data-door-ring-seconds>
            :{seconds}
          </span>
          <span className="ms-1 align-top font-semibold" style={cq(5.5)}>
            {half}
          </span>
        </p>
        <p className="leading-tight" style={{ ...cq(4.8), color: C.ink2, marginTop: '2cqmin' }}>
          {ctl.date}
        </p>
        <p className="font-display font-extrabold uppercase leading-tight" style={{ ...cq(7.5), color: look.solid, marginTop: '3cqmin', ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
          <StateWord ctl={ctl} />
        </p>
        {line ? (
          <p className="font-semibold leading-tight [text-wrap:balance]" style={{ ...cq(4.6), color: C.ink, marginTop: '1.5cqmin', maxWidth: '52cqmin' }} data-door-countdown>
            {line}
          </p>
        ) : null}
      </div>
    </div>
  );
}
