import { roomFacts, u } from '../door-kit';
import { DOOR_COLOURS as C, BrandMark, OfflineBadge, StaleTag, fs, WeekButton } from '../parts';
import { DoorFacilities } from '../DoorFacilities';
import { Featured, type TemplateProps } from './common';
import { DoorRing } from './ring';
import { BookBar, SplitFooter, SplitSchedule } from './Split';
import { RoomLayoutBlock, hasRoomLayout } from './room-layout';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 12 "Split + Clock" (owner, 4 Dec 2026) — Split's layout with the Clock's ring: Split's header, tinted
 * status card, "Today's schedule" card, Book this room bar and footer; in the status card the Clock's ring (the time,
 * the date, the state's word and the countdown; the arc shows the time left) with what is happening right now beside
 * it and the room's facilities along the bottom. No big header clock — the time is in the ring.
 *
 * Template 13 "Split + Clock + Layout" (owner, 16 Dec 2026: "copy this door screen design and add seating style
 * also") is the same screen with the room's layout along the bottom of the status card: the seating drawing, its
 * name and seats, and the floor plan picture (tap to see it big). No layout set: exactly Split + Clock.
 */
export function SplitClockTemplate(props: TemplateProps) {
  return <SplitClockScreen {...props} layout={false} />;
}

export function SplitLayoutTemplate(props: TemplateProps) {
  return <SplitClockScreen {...props} layout />;
}

function SplitClockScreen({ ctl, orientation, size, layout }: TemplateProps & { layout: boolean }) {
  const { status, look, plan } = ctl;
  const wide = orientation === 'landscape';
  const featured = plan.featured;
  const freeLine = plan.freeSentence ?? t('Free');
  const small = !!size && Math.min(size.w, size.h) < 500;
  const withLayout = layout && hasRoomLayout(status.room);
  // The layout takes the bottom of the card: on a small screen the facilities give way to it.
  const showFacilities = !!status.room.equipment?.length && (!featured || !small) && !(withLayout && small);
  // 16 Dec 2026: lines of facility tiles under the ring — one on a small screen; under the layout two (one on a short
  // screen or with a meeting to show); else three (two with a meeting or on a short screen). "+N more" past that.
  const short = !!size && Math.min(size.w, size.h) < 700;
  const facilityRows = small ? 1 : withLayout ? (short || featured ? 1 : 2) : featured || short ? 2 : 3;
  const now = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-center" style={{ gap: u(1.2) }} data-door-now>
      <p className="font-bold uppercase tracking-wider" style={{ ...fs(1.8), color: look.solid }}>
        {status.current ? t('In this room now') : featured ? t('Starting soon') : t('Right now')}
      </p>
      {featured ? (
        <Featured ctl={ctl} booking={featured} tone="light" titleSize={wide ? 3.4 : 3.1} lines={small ? 1 : 2} countdown={false} />
      ) : (
        <p className="font-display font-extrabold leading-tight" style={fs(3.6)}>
          {freeLine}
        </p>
      )}
      {/* A small screen: the footer already says Reconnecting…, so the card keeps its room for the meeting. */}
      {small ? null : <OfflineBadge ctl={ctl} />}
    </div>
  );
  const facilities = showFacilities ? (
    <DoorFacilities items={status.room.equipment!} colour={look.solid} rows={facilityRows} style={withLayout ? { flex: '1 1 0', minWidth: u(44) } : { flex: '1 1 100%' }} />
  ) : null;
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: C.ground, color: C.ink, padding: `${u(2.4)} ${u(3)}`, gap: u(2) }}>
      <header className="flex flex-none items-center" style={{ gap: u(2.4) }}>
        <BrandMark ctl={ctl} height={u(6)} />
        <span aria-hidden="true" className="w-px self-stretch" style={{ backgroundColor: C.line }} />
        <div className="min-w-0 flex-1">
          <h1 dir="auto" className="rtl:text-right truncate font-display font-extrabold leading-tight" style={fs(4.2)}>
            {status.room.name}
          </h1>
          <p className="truncate font-medium" style={{ ...fs(2.1), color: C.ink2 }} data-door-subtitle>
            {roomFacts(status.room)}
          </p>
        </div>
        <WeekButton ctl={ctl} />
        <div className="flex-none text-end">
          <p className="font-medium" style={{ ...fs(1.9), color: C.ink2 }}>
            {ctl.date}
          </p>
          <DoorWeather ctl={ctl} size={1.9} />
        </div>
      </header>

      <div className={`flex min-h-0 flex-1 ${wide ? 'flex-row' : 'flex-col'}`} style={{ gap: u(2) }}>
        <section
          aria-label={t('Room status')}
          className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl"
          style={{ flex: wide ? '0 0 50%' : small ? '1.7 1 0' : '1 1 0', backgroundColor: look.soft, boxShadow: `inset 0 0 0 1px ${look.solid}22`, padding: u(2.6), gap: u(1.6) }}
        >
          {/* Offline: the ring's word is the last known status — the striped tag says so on the heading's line. */}
          <div className="flex flex-none flex-wrap items-center justify-between" style={{ gap: u(1) }}>
            <p className="flex items-center gap-2 font-bold uppercase tracking-wider" style={{ ...fs(1.6), color: look.solid }}>
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: look.solid }} aria-hidden="true" /> {' '}{t('Room status')}</p>
            <StaleTag ctl={ctl} size={1.4} />
          </div>
          <div
            className="flex min-h-0 flex-1 flex-row items-center justify-center overflow-hidden"
            style={{ gap: u(2.4), containerType: 'size' }}
            data-door-status-body
          >
            <DoorRing ctl={ctl} style={{ width: wide ? 'min(100cqh, 50cqw)' : 'min(100cqh, 46cqw)' }} />
            {now}
          </div>
          {withLayout || facilities ? (
            <div className="flex flex-none flex-wrap items-start border-t" style={{ borderColor: `${look.solid}26`, paddingTop: u(1.6), gap: `${u(1.4)} ${u(3)}` }}>
              {withLayout ? <RoomLayoutBlock ctl={ctl} compact={small} /> : null}
              {facilities}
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
