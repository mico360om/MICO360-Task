import { useState, type CSSProperties, type ReactNode } from 'react';
import { assetUrl } from '../../../api/client';
import type { DoorCompany, SeatingStyle } from '../../../api/rooms';
import logo from '../../../assets/logo.png';
import { initialsColour, initialsOf, type Timeline } from '../door-layout';
import { SeatingDrawing, seatingStyleLabel } from '../seating-styles';
import { equipmentKind, u, type EquipmentKind } from './door-kit';
import type { DoorController, Pending } from './useDoorController';

/**
 * Door screen templates (Dec 2026): the pieces every template builds from — the door's fixed kiosk colours, the
 * MICO360 logo, a booker's company logo, the buttons (one look per background), the message, "Reconnecting…", the day
 * bar, the room's layout drawing and its equipment icons.
 */
export const DOOR_COLOURS = { ground: '#F5F2F0', surface: '#FFFFFF', ink: '#211B1A', ink2: '#6C625F', line: '#E6DFDC', track: '#F1ECE9', brand: '#8B1E1E', brandHover: '#761818', danger: '#B42318', charcoal: '#1F1B1A', charcoal2: '#2B2523' };
const C = DOOR_COLOURS;

/** Font size that scales with the screen. */
export const fs = (n: number): CSSProperties => ({ fontSize: u(n) });

export function MicoLogo({ height, chip = false }: { height: string; chip?: boolean }) {
  const img = <img src={logo} alt="MICO360" width={409} height={192} className="block w-auto flex-none object-contain" style={{ height }} />;
  if (!chip) return img;
  return (
    <span className="inline-flex flex-none rounded-xl bg-white" style={{ padding: u(0.8) }}>
      {img}
    </span>
  );
}

/** A company's logo on a white tile, or its initials in a coloured circle. */
export function CompanyBadge({ company, size, ring = false }: { company: DoorCompany; size: number | string; ring?: boolean }) {
  const src = company.logoUrl ? assetUrl(company.logoUrl) : undefined;
  const [failed, setFailed] = useState<string | null>(null);
  const box: CSSProperties = { width: size, height: size, flex: 'none' };
  if (src && failed !== src) {
    return (
      <span className="grid place-items-center overflow-hidden rounded-xl bg-white" style={{ ...box, padding: typeof size === 'number' ? Math.max(2, size * 0.1) : `calc(${size} * 0.1)`, boxShadow: ring ? '0 0 0 1px rgba(0,0,0,0.08)' : undefined }}>
        <img src={src} alt={`${company.name} logo`} onError={() => setFailed(src)} className="h-full w-full object-contain" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={`${company.name} logo`}
      className="grid place-items-center rounded-full font-display font-bold text-white"
      style={{ ...box, backgroundColor: initialsColour(company.id), fontSize: typeof size === 'number' ? size * 0.38 : `calc(${size} * 0.38)`, boxShadow: ring ? '0 0 0 2px #fff' : undefined }}
    >
      {initialsOf(company.name)}
    </span>
  );
}

export type ButtonTone = 'light' | 'dark' | 'colour';

/** One door button (64 px or more tall). */
export function DoorButton({ ctl, b, tone, grow = true, labelOverride }: { ctl: DoorController; b: Pending; tone: ButtonTone; grow?: boolean; labelOverride?: string }) {
  const danger = b.action === 'END_EARLY';
  const look: CSSProperties =
    tone === 'colour'
      ? b.primary
        ? { backgroundColor: '#FFFFFF', color: C.ink }
        : { backgroundColor: 'rgba(0,0,0,0.22)', color: '#FFFFFF', border: '2px solid rgba(255,255,255,0.7)' }
      : tone === 'dark'
        ? b.primary
          ? { backgroundColor: C.brand, color: '#FFFFFF' }
          : { backgroundColor: 'transparent', color: danger ? '#F4B4AB' : '#FFFFFF', border: `2px solid ${danger ? '#C2584C' : 'rgba(255,255,255,0.35)'}` }
        : b.primary
          ? { backgroundColor: C.brand, color: '#FFFFFF' }
          : { backgroundColor: C.surface, color: danger ? C.danger : C.ink, border: `2px solid ${danger ? '#E8B9B2' : C.line}` };
  return (
    <button
      type="button"
      disabled={ctl.disabled}
      aria-busy={ctl.busy || undefined}
      onClick={() => void ctl.start(b)}
      className={`${grow ? 'flex-1' : ''} min-w-0 truncate whitespace-nowrap rounded-2xl px-4 font-bold transition-[filter] enabled:hover:brightness-105 enabled:active:brightness-95 ${ctl.readOnly ? 'cursor-default' : 'disabled:cursor-not-allowed disabled:opacity-45'}`}
      style={{ ...look, minHeight: `max(64px, ${u(8)})`, fontSize: `max(18px, ${u(2.5)})`, touchAction: 'manipulation' }}
    >
      {labelOverride ?? b.label}
    </button>
  );
}

/** The room's buttons in a row (wrapping) or a column; nothing when the room shows no buttons. */
export function ActionButtons({ ctl, tone = 'light', direction = 'row', only }: { ctl: DoorController; tone?: ButtonTone; direction?: 'row' | 'column'; only?: Pending[] }) {
  const list = only ?? ctl.buttons;
  if (!list.length) return ctl.readOnly ? <PreviewNote tone={tone} /> : null;
  return (
    <div data-door-actions className="flex min-w-0 flex-col" style={{ gap: u(1.2) }}>
      <div className={`flex min-w-0 ${direction === 'column' ? 'flex-col' : 'flex-wrap'}`} style={{ gap: u(1.2) }}>
        {list.map((b) => (
          <DoorButton key={`${b.action}-${b.minutes ?? ''}`} ctl={ctl} b={b} tone={tone} grow={direction === 'row'} />
        ))}
      </div>
      {ctl.readOnly ? <PreviewNote tone={tone} /> : null}
    </div>
  );
}

/** View only (Manage rooms → View tablet screen, Settings previews): under the disabled buttons. */
export const VIEW_ONLY_NOTE = 'View only — the buttons work on the room’s tablet.';

export function PreviewNote({ tone }: { tone: ButtonTone }) {
  return (
    <p style={{ ...fs(1.6), color: tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.8)' }} className="leading-tight">
      {VIEW_ONLY_NOTE}
    </p>
  );
}

/** After a button: what happened (8 seconds), over the bottom of any template. */
export function DoorToast({ ctl }: { ctl: DoorController }) {
  const m = ctl.message;
  if (!m || ctl.dialog.asking) return null;
  return (
    <p
      role="status"
      className="absolute left-1/2 z-10 max-w-[90%] -translate-x-1/2 rounded-2xl px-5 py-3 text-center font-semibold shadow-lift"
      style={{ bottom: u(3), ...fs(2.4), ...(m.ok ? { backgroundColor: '#E3F1E9', color: '#1D5E40' } : { backgroundColor: '#FBEAE7', color: C.danger }) }}
    >
      {m.text}
    </p>
  );
}

/** Offline: the last known day stays, with this. */
export function OfflineBadge({ ctl, dark = false }: { ctl: DoorController; dark?: boolean }) {
  if (ctl.online) return null;
  return (
    <p role="alert" className="inline-flex w-fit items-center gap-2 rounded-full px-4 py-1.5 font-semibold" style={{ ...fs(1.8), backgroundColor: dark ? 'rgba(0,0,0,0.45)' : '#FBEAE7', color: dark ? '#FFFFFF' : C.danger }}>
      <span className="h-2.5 w-2.5 animate-pulse rounded-full" style={{ backgroundColor: dark ? '#FFFFFF' : C.danger }} aria-hidden="true" /> Reconnecting…
    </p>
  );
}

/** A dot + the state's word (never colour alone). */
export function StatePill({ ctl, solid = false }: { ctl: DoorController; solid?: boolean }) {
  return (
    <span
      className="inline-flex w-fit items-center gap-2 rounded-full px-3 py-1 font-bold uppercase tracking-wide"
      style={{ ...fs(1.6), ...(solid ? { backgroundColor: ctl.look.solid, color: '#FFFFFF' } : { backgroundColor: ctl.look.soft, color: ctl.look.solid }) }}
    >
      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: solid ? '#FFFFFF' : ctl.look.solid }} aria-hidden="true" />
      {ctl.word}
    </span>
  );
}

/** Today as a bar: the bookings, the hours and a now-pin. tall: a timeline with labelled blocks. */
export function DayBar({ timeline, nowColour, tall = false, dark = false, height }: { timeline: Timeline; nowColour: string; tall?: boolean; dark?: boolean; height?: string }) {
  const track = dark ? 'rgba(255,255,255,0.08)' : C.track;
  const ink2 = dark ? 'rgba(255,255,255,0.65)' : C.ink2;
  return (
    <div data-door-timeline className="flex min-h-0 flex-col" style={tall ? { flex: '1 1 auto' } : undefined}>
      <div className="relative overflow-hidden rounded-xl" style={{ backgroundColor: track, height: height ?? (tall ? '100%' : u(4)), minHeight: tall ? u(10) : undefined }}>
        {tall
          ? timeline.marks.map((m, i) => <span key={`g${i}`} aria-hidden="true" className="absolute bottom-0 top-0 w-px" style={{ left: `${m.left}%`, backgroundColor: dark ? 'rgba(255,255,255,0.1)' : C.line }} />)
          : null}
        {timeline.blocks.map((b) => (
          <div
            key={b.id}
            title={`${b.private ? 'Booked' : b.title} · ${b.when}`}
            aria-hidden={tall ? undefined : true}
            className="absolute flex min-w-0 flex-col justify-center overflow-hidden rounded-lg"
            style={{
              left: `${b.left}%`,
              width: `${b.width}%`,
              top: tall ? '12%' : '14%',
              bottom: tall ? '12%' : '14%',
              padding: tall ? `0 ${u(0.8)}` : undefined,
              backgroundColor: b.isNow ? nowColour : b.private ? '#B9AEA9' : dark ? '#3A3331' : '#FFFFFF',
              color: b.isNow || b.private || dark ? '#FFFFFF' : C.ink,
              border: b.isNow || b.private ? 'none' : `1.5px solid ${dark ? 'rgba(255,255,255,0.3)' : C.ink2}`,
            }}
            data-block={b.isNow ? 'now' : 'later'}
          >
            {tall ? (
              <>
                <span className="truncate font-bold leading-tight" style={fs(1.9)}>
                  {b.private ? 'Booked' : b.title}
                </span>
                <span className="truncate leading-tight opacity-85" style={fs(1.5)}>
                  {b.when}
                </span>
              </>
            ) : null}
          </div>
        ))}
        {timeline.now != null ? (
          <span aria-hidden="true" className="absolute bottom-0 top-0 w-[3px] -translate-x-1/2 rounded-full" style={{ left: `${timeline.now}%`, backgroundColor: C.brand }} data-now-line>
            <span className="absolute left-1/2 top-0 h-3 w-3 -translate-x-1/2 rounded-full" style={{ backgroundColor: C.brand }} />
          </span>
        ) : null}
      </div>
      <div aria-hidden="true" className="relative mt-1 flex-none tabular-nums" style={{ ...fs(1.4), height: u(2.4), color: ink2 }}>
        {timeline.marks.map((m, i) => (
          <span key={m.label + i} className="absolute whitespace-nowrap" style={{ left: `${m.left}%`, transform: m.left < 4 ? 'none' : m.left > 96 ? 'translateX(-100%)' : 'translateX(-50%)' }}>
            {m.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The room's layout: the floor plan picture, else the seating drawing; nothing when neither is set. */
export function RoomDrawing({ ctl, className = '', preferPlan = false, style }: { ctl: DoorController; className?: string; preferPlan?: boolean; style?: CSSProperties }) {
  const room = ctl.status.room;
  const seating = (room.seatingStyle ?? null) as SeatingStyle | null;
  const plan = room.floorPlanUrl ? assetUrl(room.floorPlanUrl) : undefined;
  const [planFailed, setPlanFailed] = useState(false);
  if (plan && !planFailed && (preferPlan || !seating)) {
    return <img src={plan} alt={`Floor plan of ${room.name}`} onError={() => setPlanFailed(true)} className={`object-contain ${className}`} style={style} data-room-drawing="plan" />;
  }
  if (!seating) return null;
  return (
    <span className={`block ${className}`} style={style} data-room-drawing="seating">
      <SeatingDrawing style={seating} title={`${seatingStyleLabel(seating) ?? 'Room'} layout`} className="h-full w-full" />
    </span>
  );
}

const ICON_PATHS: Record<EquipmentKind, ReactNode> = {
  display: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  ),
  video: (
    <>
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="M16 10l5-3v10l-5-3z" />
    </>
  ),
  wifi: (
    <>
      <path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0" />
      <circle cx="12" cy="19" r="1" />
    </>
  ),
  whiteboard: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="1.5" />
      <path d="M7 20l3-4M17 20l-3-4M7 9h6M7 12h9" />
    </>
  ),
  audio: (
    <>
      <path d="M4 10v4h4l5 4V6L8 10z" />
      <path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11" />
    </>
  ),
  projector: (
    <>
      <rect x="2" y="8" width="20" height="9" rx="2" />
      <circle cx="16" cy="12.5" r="2.5" />
      <path d="M6 12h4" />
    </>
  ),
  climate: <path d="M12 2v20M4 6l16 12M20 6L4 18M9 3l3 3 3-3M9 21l3-3 3 3" />,
  power: <path d="M13 2L4 14h7l-1 8 9-12h-7z" />,
  other: <path d="M5 12.5l4.5 4.5L19 7.5" />,
};

export function EquipmentIcon({ name, size }: { name: string; size: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ width: size, height: size, flex: 'none' }}>
      {ICON_PATHS[equipmentKind(name)]}
    </svg>
  );
}

/** The room's equipment: an icon and its name each (up to `max`). */
export function EquipmentList({ items, max = 6, colour, dark = false, column = false }: { items: string[]; max?: number; colour?: string; dark?: boolean; column?: boolean }) {
  if (!items.length) return null;
  return (
    <ul aria-label="Room facilities" className={`flex min-w-0 ${column ? 'flex-col' : 'flex-wrap'}`} style={{ gap: u(1.4) }}>
      {items.slice(0, max).map((e) => (
        <li key={e} className="flex min-w-0 items-center gap-2 font-medium" style={{ ...fs(1.8), color: dark ? 'rgba(255,255,255,0.85)' : C.ink }}>
          <span className="grid flex-none place-items-center rounded-xl" style={{ width: u(5), height: u(5), backgroundColor: dark ? 'rgba(255,255,255,0.08)' : C.track, color: colour ?? C.brand }}>
            <EquipmentIcon name={e} size={u(3)} />
          </span>
          <span className="truncate">{e}</span>
        </li>
      ))}
    </ul>
  );
}

/** The meeting's title (or "Booked" when private), one or two lines ending with "…". */
export function MeetingTitle({ title, priv, size, lines = 2, className = '' }: { title: string; priv: boolean; size: number; lines?: 1 | 2; className?: string }) {
  return (
    <p className={`${lines === 1 ? 'truncate' : 'line-clamp-2'} font-display font-bold leading-tight [overflow-wrap:anywhere] ${className}`} style={fs(size)} data-door-title>
      {priv ? 'Booked' : title}
    </p>
  );
}
