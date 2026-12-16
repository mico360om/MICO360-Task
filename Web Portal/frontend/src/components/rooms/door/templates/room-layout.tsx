import { useEffect, useId, useRef, useState } from 'react';
import { assetUrl } from '../../../../api/client';
import type { DoorStatus, SeatingStyle } from '../../../../api/rooms';
import { SeatingDrawing } from '../../seating-styles';
import { seatsOf, u } from '../door-kit';
import { seatingWord } from '../../door-layout';
import { DOOR_COLOURS as C, fs } from '../parts';
import type { DoorController } from '../useDoorController';
import { t } from '../../../../lib/i18n';

/**
 * Template 13 "Split + Clock + Layout" (owner, 16 Dec 2026): the room's layout on the door — the seating style's
 * drawing (the same drawings as the room's details, 1.29), its name and the seats, and the floor plan picture when
 * the room has one. On a door screen people can use (not a view-only preview) the floor plan is a button: tap it to
 * see it over the whole screen (Close, a tap, Escape, or by itself after a minute). Nothing set: nothing shown.
 */
export const PLAN_IDLE_MS = 60_000;

export const hasRoomLayout = (room: Pick<DoorStatus['room'], 'seatingStyle' | 'floorPlanUrl'>): boolean => !!room.seatingStyle || !!room.floorPlanUrl;

function ExpandIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" style={{ width: '60%', height: '60%' }}>
      <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
    </svg>
  );
}

export function RoomLayoutBlock({ ctl, compact = false }: { ctl: DoorController; compact?: boolean }) {
  const room = ctl.status.room;
  const seating = (room.seatingStyle ?? null) as SeatingStyle | null;
  const style = seatingWord(seating) || null;
  const seats = seatsOf(room.capacity);
  const planSrc = room.floorPlanUrl ? assetUrl(room.floorPlanUrl) : undefined;
  const [planFailed, setPlanFailed] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  const plan = planSrc && planFailed !== planSrc ? planSrc : undefined;
  if (!seating && !plan) return null;
  const tileH = compact ? 6.5 : 8.5;
  const tile = { height: `max(56px, ${u(tileH)})`, backgroundColor: C.surface, boxShadow: `0 0 0 1px ${C.line}` };
  const planImg = plan ? <img src={plan} alt="" onError={() => setPlanFailed(plan)} className="h-full w-auto max-w-full object-contain" /> : null;
  return (
    <div className="flex min-w-0 flex-col" style={{ gap: u(1), flex: '1 1 auto' }} data-door-layout>
      {compact ? null : (
        <p className="font-bold" style={fs(1.9)}>
          {t('Room layout')}</p>
      )}
      <div className="flex min-w-0 items-center" style={{ gap: u(1.6) }}>
        {seating ? (
          <span className="grid flex-none place-items-center rounded-xl" style={{ ...tile, aspectRatio: '3 / 2', color: C.ink, padding: u(0.6) }} data-door-seating={seating}>
            <SeatingDrawing style={seating} title={style ? t('{style} layout', { style }) : t('Room layout')} className="h-full w-full" />
          </span>
        ) : null}
        {seating || seats ? (
          <div className="min-w-0 leading-tight" style={{ maxWidth: u(22) }}>
            {style ? (
              <p className="font-bold [overflow-wrap:anywhere]" style={fs(2.3)} data-door-seating-name>
                {style}
              </p>
            ) : null}
            {seats ? (
              <p className="font-medium" style={{ ...fs(1.9), color: C.ink2 }}>
                {seats}
              </p>
            ) : null}
          </div>
        ) : null}
        {plan ? (
          ctl.readOnly ? (
            <span className="relative flex flex-none items-center overflow-hidden rounded-xl" style={{ ...tile, padding: u(0.5) }} data-door-plan="thumb">
              {planImg}
              <span className="sr-only">{t('Floor plan of {name}', { name: room.name })}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setZoom(true)}
              className="relative flex flex-none items-center overflow-hidden rounded-xl transition-[filter] hover:brightness-95 active:brightness-90"
              style={{ ...tile, minWidth: 56, padding: u(0.5), touchAction: 'manipulation' }}
              aria-label={`Floor plan of ${room.name} — show it big`}
              data-door-plan="button"
            >
              {planImg}
              <span className="absolute grid place-items-center rounded-full" style={{ right: u(0.5), bottom: u(0.5), width: u(3.2), height: u(3.2), backgroundColor: 'rgba(33,27,26,0.78)', color: '#FFFFFF' }}>
                <ExpandIcon />
              </span>
            </button>
          )
        ) : null}
      </div>
      {zoom && plan ? <PlanViewer src={plan} roomName={room.name} onClose={() => setZoom(false)} /> : null}
    </div>
  );
}

/** The floor plan over the whole door screen (inside the template, which is position: relative). */
function PlanViewer({ src, roomName, onClose }: { src: string; roomName: string; onClose: () => void }) {
  const id = useId();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restart = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(onClose, PLAN_IDLE_MS);
  };
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus({ preventScroll: true });
    restart();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-t`}
      className="absolute inset-0 z-40 flex flex-col motion-safe:animate-fade-in"
      style={{ backgroundColor: C.charcoal, padding: u(3), gap: u(2) }}
      data-door-plan-view
      onPointerDown={restart}
      onClick={onClose}
      onKeyDown={(e) => {
        restart();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          closeRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      {/* The Room Display App keeps the top-left 88 × 88 px for its menu: the title starts after it. */}
      <div className="flex flex-none items-center" style={{ gap: u(2), paddingLeft: `max(0px, calc(88px - ${u(3)}))` }}>
        <div className="min-w-0 flex-1 text-white">
          <h2 id={`${id}-t`} className="truncate font-display font-extrabold leading-tight" style={fs(3.4)}>
            {t('Floor plan')}</h2>
          <p className="truncate" style={{ ...fs(1.9), color: 'rgba(255,255,255,0.85)' }}>
            {roomName}
          </p>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className="flex-none rounded-2xl bg-white px-6 font-bold transition-[filter] hover:brightness-95 active:brightness-90"
          style={{ color: C.ink, minHeight: `max(56px, ${u(7)})`, fontSize: `max(18px, ${u(2.4)})`, touchAction: 'manipulation' }}
        >
          {t('Close')}</button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-3xl bg-white">
        <img src={src} alt={`Floor plan of ${roomName}`} className="absolute h-full w-full object-contain" style={{ inset: 0, padding: u(2), boxSizing: 'border-box' }} />
      </div>
    </div>
  );
}
