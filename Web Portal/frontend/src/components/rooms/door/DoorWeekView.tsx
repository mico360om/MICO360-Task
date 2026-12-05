import { useEffect, useRef } from 'react';
import type { DoorBooking } from '../../../api/rooms';
import { doorClock, doorDate } from '../door-layout';
import { u } from './door-kit';
import { CompanyBadge, DOOR_COLOURS as C, ProjectTag, fs } from './parts';
import type { DoorController } from './useDoorController';

/** How long the list stays without a touch before the door screen comes back by itself (owner, 5 Dec 2026). */
export const WEEK_IDLE_MS = 60_000;

/** "Today", "Tomorrow", then "Thursday, 14 January" (day: YYYY-MM-DD in the building's time). */
export function weekDayName(day: string, index: number): string {
  if (index === 0) return 'Today';
  if (index === 1) return 'Tomorrow';
  return doorDate(new Date(`${day}T12:00:00Z`), 'UTC');
}

/**
 * Owner, 5 Dec 2026 ("from the room screen use can check the next 7 days booking also"): the door's Next 7 days list,
 * over the whole screen — each day with its bookings (time, title, who, company, project; a private one only
 * "Booked"), "No bookings" on a free day. Look only: Close, or back by itself after a minute without a touch.
 */
export function DoorWeekView({ ctl, narrow = false }: { ctl: DoorController; narrow?: boolean }) {
  const view = ctl.week.view;
  const close = ctl.week.close;
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = !!view;

  const restart = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(close, WEEK_IDLE_MS);
  };
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus({ preventScroll: true });
    restart();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  if (!view) return null;
  const tz = view.data?.timeZone ?? ctl.tz;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="door-week-title"
      className="absolute inset-0 z-30 flex flex-col"
      style={{ backgroundColor: C.ground, color: C.ink }}
      data-door-week
      onPointerDown={restart}
      onScroll={restart}
      onKeyDown={(e) => {
        restart();
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          closeRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      {/* The Room Display App keeps the top-left 88 × 88 px for its menu: the title starts after it. */}
      <header className="flex flex-none items-center border-b" style={{ backgroundColor: C.surface, borderColor: C.line, padding: `${u(1.6)} ${u(3)} ${u(1.6)} max(96px, ${u(3)})`, gap: u(2) }}>
        <div className="min-w-0 flex-1">
          <h2 id="door-week-title" className="font-display font-extrabold leading-tight" style={fs(3.6)}>
            Next 7 days
          </h2>
          <p className="truncate" style={{ ...fs(1.9), color: C.ink2 }}>
            {ctl.status.room.name}
          </p>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={close}
          className="flex-none rounded-2xl px-6 font-bold text-white transition-[filter] hover:brightness-105 active:brightness-95"
          style={{ backgroundColor: C.brand, minHeight: `max(56px, ${u(7)})`, fontSize: `max(18px, ${u(2.4)})`, touchAction: 'manipulation' }}
        >
          Close
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto" style={{ padding: `${u(2)} ${u(3)}`, overscrollBehavior: 'contain' }} onScroll={restart}>
        {view.failed ? (
          <p role="alert" className="font-semibold" style={{ ...fs(2.4), color: C.danger }}>
            The next 7 days couldn’t be loaded. Please try again.
          </p>
        ) : !view.data ? (
          <p role="status" style={{ ...fs(2.4), color: C.ink2 }}>
            Loading…
          </p>
        ) : (
          <div className="flex flex-col" style={{ gap: u(2.4) }}>
            {view.data.days.map((d, i) => {
              const name = weekDayName(d.day, i);
              return (
                <section key={d.day} aria-labelledby={`door-week-${d.day}`} data-week-day={d.day}>
                  <h3 id={`door-week-${d.day}`} className="font-display font-bold" style={{ ...fs(2.5), marginBottom: u(0.8) }}>
                    {name}
                  </h3>
                  {d.bookings.length ? (
                    <ul aria-label={name} className="flex flex-col" style={{ gap: u(1) }}>
                      {d.bookings.map((b) => (
                        <WeekRow key={b.id} b={b} tz={tz} narrow={narrow} />
                      ))}
                    </ul>
                  ) : (
                    <p style={{ ...fs(2), color: C.ink2 }}>No bookings</p>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function WeekRow({ b, tz, narrow }: { b: DoorBooking; tz: string; narrow: boolean }) {
  const company = b.company ? (
    <div className={`flex min-w-0 items-center ${narrow ? '' : 'max-w-[35%] flex-none'}`} style={{ gap: u(1) }}>
      <CompanyBadge company={b.company} size={narrow ? u(3.4) : u(4)} />
      <span className="truncate font-medium" style={{ ...fs(1.9), color: C.ink2 }}>
        {b.company.name}
      </span>
    </div>
  ) : null;
  // A phone held upright: one under the other, so a long title has the whole width.
  return (
    <li className={`flex rounded-2xl border ${narrow ? 'flex-col' : 'items-center'}`} style={{ backgroundColor: C.surface, borderColor: C.line, padding: `${u(1.4)} ${u(2)}`, gap: narrow ? u(0.5) : u(2) }}>
      <p className="flex-none font-semibold tabular-nums" style={{ ...fs(2.1), minWidth: narrow ? undefined : u(24) }}>
        {doorClock(b.startAt, tz)} – {doorClock(b.endAt, tz)}
      </p>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 font-bold" style={fs(2.3)} data-week-title>
          {b.title}
        </p>
        {b.organizerName ? (
          <p className="truncate" style={{ ...fs(1.9), color: C.ink2 }}>
            {b.organizerName}
          </p>
        ) : null}
        {b.project ? <ProjectTag name={b.project} color={C.ink2} size={1.8} /> : null}
      </div>
      {company}
    </li>
  );
}
