import { roomFacts, u } from '../door-kit';
import { DOOR_COLOURS as C, EquipmentList, BrandMark, OfflineBadge, fs, WeekButton } from '../parts';
import { Featured, type TemplateProps } from './common';
import { DoorRing } from './ring';
import { BookBar, SplitFooter, SplitSchedule } from './Split';

/**
 * Template 12 "Split + Clock" (owner, 4 Dec 2026) — Split's layout with the Clock's ring: Split's header, tinted
 * status card, "Today's schedule" card, Book this room bar and footer; in the status card the Clock's ring (the time,
 * the date, the state's word and the countdown; the arc shows the time left) with what is happening right now beside
 * it and the room's facilities along the bottom. No big header clock — the time is in the ring.
 */
export function SplitClockTemplate({ ctl, orientation, size }: TemplateProps) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const featured = plan.featured;
  const freeLine = plan.freeLine === 'For the rest of today' ? 'Free for the rest of today' : plan.freeLine ? `Free ${plan.freeLine.toLowerCase()}` : 'Free';
  const small = !!size && Math.min(size.w, size.h) < 500;
  const showFacilities = !!status.room.equipment?.length && (!featured || !small);
  const now = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-center" style={{ gap: u(1.2) }} data-door-now>
      <p className="font-bold uppercase tracking-wider" style={{ ...fs(1.8), color: look.solid }}>
        {status.current ? 'In this room now' : featured ? 'Starting soon' : 'Right now'}
      </p>
      {featured ? (
        <Featured ctl={ctl} booking={featured} tone="light" titleSize={wide ? 3.4 : 3.1} countdown={false} />
      ) : (
        <p className="font-display font-extrabold leading-tight" style={fs(3.6)}>
          {freeLine}
        </p>
      )}
      <OfflineBadge ctl={ctl} />
    </div>
  );
  return (
    <div className="flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: C.ground, color: C.ink, padding: `${u(2.4)} ${u(3)}`, gap: u(2) }}>
      <header className="flex flex-none items-center" style={{ gap: u(2.4) }}>
        <BrandMark ctl={ctl} height={u(6)} />
        <span aria-hidden="true" className="w-px self-stretch" style={{ backgroundColor: C.line }} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display font-extrabold leading-tight" style={fs(4.2)}>
            {status.room.name}
          </h1>
          <p className="truncate font-medium" style={{ ...fs(2.1), color: C.ink2 }} data-door-subtitle>
            {roomFacts(status.room)}
          </p>
        </div>
        <WeekButton ctl={ctl} />
        <p className="flex-none text-right font-medium" style={{ ...fs(1.9), color: C.ink2 }}>
          {ctl.date}
        </p>
      </header>

      <div className={`flex min-h-0 flex-1 ${wide ? 'flex-row' : 'flex-col'}`} style={{ gap: u(2) }}>
        <section
          aria-label="Room status"
          className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl"
          style={{ flex: wide ? '0 0 50%' : '1 1 0', backgroundColor: look.soft, boxShadow: `inset 0 0 0 1px ${look.solid}22`, padding: u(2.6), gap: u(1.6) }}
        >
          <p className="flex flex-none items-center gap-2 font-bold uppercase tracking-wider" style={{ ...fs(1.6), color: look.solid }}>
            <span className="h-3 w-3 rounded-full" style={{ backgroundColor: look.solid }} aria-hidden="true" /> Room status
          </p>
          <div
            className="flex min-h-0 flex-1 flex-row items-center justify-center overflow-hidden"
            style={{ gap: u(2.4), containerType: 'size' }}
            data-door-status-body
          >
            <DoorRing ctl={ctl} style={{ width: wide ? 'min(100cqh, 50cqw)' : 'min(100cqh, 46cqw)' }} />
            {now}
          </div>
          {showFacilities ? (
            <div className="flex-none border-t" style={{ borderColor: `${look.solid}26`, paddingTop: u(1.6) }}>
              <p className="font-bold" style={{ ...fs(1.9), marginBottom: u(1) }}>
                Room facilities
              </p>
              <EquipmentList items={status.room.equipment!} colour={look.solid} iconsOnly />
            </div>
          ) : null}
        </section>

        <SplitSchedule ctl={ctl} />
      </div>

      <BookBar ctl={ctl} />
      <SplitFooter ctl={ctl} />
    </div>
  );
}
