import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { assetUrl } from '../../../api/client';
import type { DoorCompany, SeatingStyle } from '../../../api/rooms';
import logo from '../../../assets/logo.webp';
import { initialsColour, initialsOf, seatingWord, type Timeline } from '../door-layout';
import { SeatingDrawing } from '../seating-styles';
import { u } from './door-kit';
import type { DoorController, Pending } from './useDoorController';
import { msg, t } from '../../../lib/i18n';

/**
 * Door screen templates (Dec 2026): the pieces every template builds from — the door's fixed kiosk colours, the
 * MICO360 logo, a booker's company logo, the buttons (one look per background), the message, "Reconnecting…", the day
 * bar, the room's layout drawing (the facilities are DoorFacilities).
 */
/** Design pass (10 Dec 2026): a private booking's block — dark enough for its white words to read (4.5:1; the old #B9AEA9 was 2.2:1). */
export const PRIVATE_BLOCK = '#6F6360';
export const DOOR_COLOURS = { ground: '#F5F2F0', surface: '#FFFFFF', ink: '#211B1A', ink2: '#5B524F', line: '#E6DFDC', track: '#F1ECE9', brand: '#8B1E1E', brandHover: '#761818', danger: '#B42318', charcoal: '#1F1B1A', charcoal2: '#2B2523' };
const C = DOOR_COLOURS;

/**
 * 1.34.0 design refresh: a soft card — white, no hard outline, a faint edge and a gentle shadow (less clutter than
 * the old 1-px borders). For light grounds.
 */
export const SOFT_CARD: CSSProperties = { backgroundColor: '#FFFFFF', boxShadow: '0 0 0 1px rgba(33,27,26,0.06), 0 12px 32px -18px rgba(33,27,26,0.28)' };

/** Font size that scales with the screen. */
export const fs = (n: number): CSSProperties => ({ fontSize: u(n) });

export function MicoLogo({ height, chip = false }: { height: string; chip?: boolean }) {
  const img = <img src={logo} alt={t('MICO360')} width={409} height={192} className="block w-auto flex-none object-contain" style={{ height }} />;
  if (!chip) return img;
  return (
    <span className="inline-flex flex-none rounded-xl bg-white" style={{ padding: u(0.8) }}>
      {img}
    </span>
  );
}

/** A logo's address: a web address as it is, a stored file (/uploads/…) from the server that keeps the files. */
export const logoSrc = (url: string | null | undefined): string | undefined => (url ? (/^https?:\/\//i.test(url) ? url : assetUrl(url)) : undefined);

/**
 * 1.34.0 (owner): the door's brand — the building's home company logo in place of the MICO360 mark; the MICO360 logo
 * when the company has none or its logo won't load. chip: on a white tile (coloured and dark grounds).
 */
export function BrandMark({ ctl, height, chip = false, className = '' }: { ctl: Pick<DoorController, 'status'>; height?: string; chip?: boolean; className?: string }) {
  const home = ctl.status.homeCompany ?? null;
  const src = logoSrc(home?.logoUrl);
  const [failed, setFailed] = useState<string | null>(null);
  if (home && src && failed !== src) {
    return (
      <span className={`inline-flex flex-none items-center ${chip ? 'rounded-xl bg-white' : ''}`} style={chip ? { padding: `${u(0.6)} ${u(1)}`, boxShadow: '0 1px 2px rgba(0,0,0,0.12)' } : undefined} data-door-brand="company">
        <img src={src} alt={t('{name} logo', { name: home.name }, 'company')} onError={() => setFailed(src)} className={`block w-auto flex-none object-contain ${className}`} style={{ height, maxWidth: u(26) }} />
      </span>
    );
  }
  return (
    <span className="inline-flex flex-none" data-door-brand="mico360">
      {chip ? (
        <span className="inline-flex flex-none rounded-xl bg-white" style={{ padding: u(0.8) }}>
          <MicoImg height={height} className={className} />
        </span>
      ) : (
        <MicoImg height={height} className={className} />
      )}
    </span>
  );
}
const MicoImg = ({ height, className = '' }: { height?: string; className?: string }) => (
  <img src={logo} alt={t('MICO360')} width={409} height={192} className={`block w-auto flex-none object-contain ${className}`} style={height ? { height } : undefined} />
);

/** A company's logo on a white tile, or its initials in a coloured circle. */
export function CompanyBadge({ company, size, ring = false }: { company: DoorCompany; size: number | string; ring?: boolean }) {
  const src = logoSrc(company.logoUrl);
  const [failed, setFailed] = useState<string | null>(null);
  const box: CSSProperties = { width: size, height: size, flex: 'none' };
  if (src && failed !== src) {
    return (
      <span className="grid place-items-center overflow-hidden rounded-xl bg-white" style={{ ...box, padding: typeof size === 'number' ? Math.max(2, size * 0.1) : `calc(${size} * 0.1)`, boxShadow: ring ? '0 0 0 1px rgba(0,0,0,0.08)' : undefined }}>
        <img src={src} alt={t('{name} logo', { name: company.name }, 'company')} onError={() => setFailed(src)} className="h-full w-full object-contain" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={t('{name} logo', { name: company.name }, 'company')}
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
      className={`${grow ? 'flex-auto' : ''} min-w-0 truncate whitespace-nowrap rounded-[1.25rem] px-4 font-bold transition-[filter] enabled:hover:brightness-105 enabled:active:brightness-95 ${ctl.readOnly ? 'cursor-default' : 'disabled:cursor-not-allowed disabled:opacity-45'}`}
      style={{ ...look, ...(b.primary && tone !== 'colour' ? { boxShadow: '0 10px 22px -12px rgba(139,30,30,0.7)' } : null), minHeight: `max(64px, ${u(8)})`, fontSize: `max(18px, ${u(2.6)})`, touchAction: 'manipulation' }}
    >
      {labelOverride ?? b.label}
    </button>
  );
}

/** The room's buttons in a row (wrapping) or a column; nothing when the room shows no buttons. */
export function ActionButtons({ ctl, tone = 'light', direction = 'row', only, note = true }: { ctl: DoorController; tone?: ButtonTone; direction?: 'row' | 'column'; only?: Pending[]; note?: boolean }) {
  const list = only ?? ctl.buttons;
  if (!list.length) return ctl.readOnly ? <PreviewNote tone={tone} /> : null;
  return (
    <div data-door-actions className="flex min-w-0 flex-col" style={{ gap: u(1.2) }}>
      <div className={`flex min-w-0 ${direction === 'column' ? 'flex-col' : 'flex-wrap'}`} style={{ gap: u(1.2) }}>
        {list.map((b) => (
          <DoorButton key={`${b.action}-${b.minutes ?? ''}`} ctl={ctl} b={b} tone={tone} grow={direction === 'row'} />
        ))}
      </div>
      {ctl.readOnly ? <PreviewNote tone={tone} /> : note ? <ActionsNote ctl={ctl} tone={tone} /> : null}
    </div>
  );
}

/** View only (Manage rooms → View tablet screen, Settings previews): under the disabled buttons. */
export const VIEW_ONLY_NOTE = msg('View only — the buttons work on the room’s door screens.');

export function PreviewNote({ tone }: { tone: ButtonTone }) {
  return (
    <p style={{ ...fs(1.6), color: tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.8)' }} className="leading-tight">
      {t(VIEW_ONLY_NOTE)}
    </p>
  );
}

/**
 * Door clarity (owner, 16 Dec 2026): offline, beside the (disabled) buttons — why they are off: "Booking needs a
 * connection" (Book now) or "These buttons need a connection" (check in, extend, end). Nothing is kept to send later.
 */
export function ActionsNote({ ctl, tone = 'light' }: { ctl: Pick<DoorController, 'actionsNote'>; tone?: ButtonTone }) {
  if (!ctl.actionsNote) return null;
  return (
    <p role="note" className="flex min-w-0 items-center font-semibold leading-tight" style={{ ...fs(1.8), gap: u(0.8), color: tone === 'light' ? C.danger : '#FFFFFF' }} data-door-actions-note>
      <NoSignal />
      <span className="min-w-0">{ctl.actionsNote}</span>
    </p>
  );
}

/** A crossed-out signal: no connection. */
export function NoSignal({ size = 2.2 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="flex-none" style={{ width: u(size), height: u(size) }} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 8.8a15 15 0 0 1 4.2-2.6M10.7 5a15 15 0 0 1 11.3 3.8M5 12.6a10 10 0 0 1 3.6-2.1M16.2 11.1a10 10 0 0 1 2.8 1.5M8.5 16.3a5 5 0 0 1 7 0M12 20h.01M3 3l18 18" />
    </svg>
  );
}

/** Door clarity: the striped look of a status that is only the last known one (offline). */
const STRIPES_LIGHT = 'repeating-linear-gradient(135deg, #E9E2DF 0 6px, #F6F2F0 6px 12px)';
const STRIPES_DARK = 'repeating-linear-gradient(135deg, rgba(0,0,0,0.42) 0 6px, rgba(0,0,0,0.26) 6px 12px)';

/**
 * Door clarity (owner, 16 Dec 2026): offline, the big status word is the LAST KNOWN status — this striped tag sits
 * right by it ("Last known · 10:42 AM") so it can't be mistaken for live. Nothing when online.
 */
export function StaleTag({ ctl, tone = 'light', size = 1.8, className = '' }: { ctl: Pick<DoorController, 'stale'>; tone?: ButtonTone; size?: number; className?: string }) {
  if (!ctl.stale) return null;
  const light = tone === 'light';
  return (
    <p
      className={`inline-flex w-fit max-w-full flex-none items-center whitespace-nowrap rounded-full font-bold uppercase tracking-wide ${className}`}
      style={{ ...fs(size), lineHeight: 1.25, gap: u(0.7), padding: `${u(0.25)} ${u(1.2)}`, backgroundImage: light ? STRIPES_LIGHT : STRIPES_DARK, color: light ? C.ink : '#FFFFFF', border: light ? `1px solid ${C.line}` : '1px solid rgba(255,255,255,0.45)' }}
      data-door-stale
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="flex-none" style={{ width: u(size * 1.1), height: u(size * 1.1) }} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" />
      </svg>
      <span className="truncate">{ctl.stale.label}</span>
    </p>
  );
}

/**
 * The big status word's marks: data-door-word="stale" | "live", muted while it is only the last known status (still
 * large and readable). Spread on the role="status" element, with <StateWord> inside it. Offline a screen reader hears
 * "Last known: Free" (its name); the striped tag beside it says it on screen.
 */
export function wordMarks(ctl: Pick<DoorController, 'stale' | 'word'>, word: string = ctl.word): { 'data-door-word': 'stale' | 'live'; 'aria-label'?: string } {
  return ctl.stale ? { 'data-door-word': 'stale', 'aria-label': `${t('Last known:')} ${word}` } : { 'data-door-word': 'live' };
}
export const staleLook = (ctl: Pick<DoorController, 'stale'>): CSSProperties => (ctl.stale ? { opacity: 0.72 } : {});

/** The state's word (its element carries wordMarks). */
export function StateWord({ ctl, word }: { ctl: Pick<DoorController, 'word'>; word?: string }) {
  return <>{word ?? ctl.word}</>;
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

/** Offline: the last known day stays, with "Offline · last synced 10:42 AM" (5 Dec 2026), and the buttons are off. */
export function OfflineBadge({ ctl, dark = false }: { ctl: DoorController; dark?: boolean }) {
  if (ctl.online) return null;
  return (
    <p role="alert" className="inline-flex w-fit items-center gap-2 rounded-full px-4 py-1.5 font-semibold" style={{ ...fs(1.8), backgroundColor: dark ? 'rgba(0,0,0,0.45)' : '#FBEAE7', color: dark ? '#FFFFFF' : C.danger }}>
      <span className="h-2.5 w-2.5 animate-pulse rounded-full" style={{ backgroundColor: dark ? '#FFFFFF' : C.danger }} aria-hidden="true" /> {ctl.offlineWords}
    </p>
  );
}

/** A dot + the state's word (never colour alone). */
export function StatePill({ ctl, solid = false }: { ctl: DoorController; solid?: boolean }) {
  return (
    <span
      className="inline-flex w-fit items-center gap-2 rounded-full px-3 py-1 font-bold uppercase tracking-wide"
      style={{ ...fs(1.8), ...(solid ? { backgroundColor: ctl.look.solid, color: '#FFFFFF' } : { backgroundColor: ctl.look.soft, color: ctl.look.solid }) }}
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
            title={`${b.private ? t('Booked') : b.title} · ${b.when}`}
            aria-hidden={tall ? undefined : true}
            className="absolute flex min-w-0 flex-col justify-center overflow-hidden rounded-lg"
            style={{
              left: `${b.left}%`,
              width: `${b.width}%`,
              top: tall ? '12%' : '14%',
              bottom: tall ? '12%' : '14%',
              padding: tall ? `0 ${u(0.8)}` : undefined,
              backgroundColor: b.isNow ? nowColour : b.private ? PRIVATE_BLOCK : dark ? '#3A3331' : '#FFFFFF',
              color: b.isNow || b.private || dark ? '#FFFFFF' : C.ink,
              border: b.isNow || b.private ? 'none' : `1.5px solid ${dark ? 'rgba(255,255,255,0.3)' : C.ink2}`,
            }}
            data-block={b.isNow ? 'now' : 'later'}
          >
            {tall ? (
              <>
                <span className="truncate font-bold leading-tight" style={fs(1.9)}>
                  {b.private ? t('Booked') : b.title}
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
      <SeatingDrawing style={seating} title={seating ? t('{style} layout', { style: seatingWord(seating) }) : t('Room layout')} className="h-full w-full" />
    </span>
  );
}

/** The meeting's title (or "Booked" when private), one or two lines ending with "…". */
export function MeetingTitle({ title, priv, size, lines = 2, className = '' }: { title: string; priv: boolean; size: number; lines?: 1 | 2; className?: string }) {
  return (
    <p dir={priv ? undefined : 'auto'} className={`${lines === 1 ? 'truncate' : 'line-clamp-2'} rtl:text-right font-display font-bold leading-tight [overflow-wrap:anywhere] ${className}`} style={fs(size)} data-door-title>
      {priv ? t('Booked') : title}
    </p>
  );
}

/**
 * Owner, 5 Dec 2026 ("If project is selected that show on Room Screen also"): the project a booking is for — a small
 * folder mark and its name (a screen reader hears "Project: …"). Never drawn for a private booking (no name comes).
 */
export function ProjectTag({ name, color, size = 1.8 }: { name: string; color: string; size?: number }) {
  return (
    <p className="flex min-w-0 items-center font-medium leading-snug" style={{ ...fs(size), gap: u(0.7), color }} data-door-project>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="flex-none" style={{ width: u(size * 1.05), height: u(size * 1.05) }} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
      </svg>
      <span className="sr-only">{t('Project:')}{' '}</span>
      <span className="truncate">{name}</span>
    </p>
  );
}

/**
 * Owner, 5 Dec 2026 ("from the room screen use can check the next 7 days booking also"): the button that opens the
 * Next 7 days list — on every template, beside the room's name or clock. Look only, so no name or PIN is asked.
 */
/**
 * The Room Display App keeps the screen's top-left 88 × 88 px for its menu. In English the room's name sits there; in
 * Arabic the header mirrors and the button lands in that corner, so on a real door it steps right until it is clear.
 */
function useClearOfAppCorner(active: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el || typeof ResizeObserver === 'undefined') return;
    const place = () => {
      if (document.documentElement.dir !== 'rtl') return setShift(0);
      const r = el.getBoundingClientRect();
      const left = r.left - (parseFloat(el.style.marginLeft) || 0);
      setShift(r.top < 88 && left < 88 ? Math.ceil(88 - left) : 0);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(document.documentElement);
    watch.observe(el);
    const flip = new MutationObserver(place);
    flip.observe(document.documentElement, { attributes: true, attributeFilter: ['dir'] });
    const settle = window.setTimeout(place, 600);
    return () => {
      watch.disconnect();
      flip.disconnect();
      window.clearTimeout(settle);
    };
  }, [active]);
  return { ref, shift };
}

/** A window narrower than `px` (a phone under 480 px: the Next 7 days button shows its icon alone). */
function useNarrowerThan(px: number) {
  const query = `(max-width: ${px - 1}px)`;
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const change = () => setNarrow(list.matches);
    change();
    list.addEventListener('change', change);
    return () => list.removeEventListener('change', change);
  }, [query]);
  return narrow;
}

/**
 * Owner, 16 Dec 2026 ("change the language directly from the room display screen"): the language button — beside Next
 * 7 days on every template, so it is always in the same place (the top bar, clear of the app's corner). It shows the
 * OTHER language in its own words (العربية / English) with a globe; a tap changes the room's Screen language for good.
 * compact (where Next 7 days shows its icon alone): the globe and ع / EN — the full name stays its accessible name and
 * tooltip. stacked (an upright tablet): 44 px tall, one above the other with Next 7 days.
 */
const SHORT_LANG: Record<'en' | 'ar', string> = { en: 'EN', ar: 'ع' };
export function LanguageButton({ ctl, tone = 'light', compact = false, stacked = false }: { ctl: DoorController; tone?: ButtonTone; compact?: boolean; stacked?: boolean }) {
  const { other, label, disabled, toggle, pending } = ctl.language;
  const look: CSSProperties =
    tone === 'light'
      ? { backgroundColor: C.surface, color: C.ink, border: `2px solid ${C.line}` }
      : { backgroundColor: 'rgba(0,0,0,0.22)', color: '#FFFFFF', border: '2px solid rgba(255,255,255,0.55)' };
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled}
      data-door-language-button={other}
      data-door-language-pending={pending ? 'yes' : undefined}
      title={pending ? t('Pending — saved for the room when the connection is back') : compact ? label : t('Change the screen language')}
      aria-label={compact ? label : undefined}
      className={`inline-flex flex-none items-center whitespace-nowrap rounded-full font-semibold transition-[filter] enabled:hover:brightness-105 enabled:active:brightness-95 ${ctl.readOnly ? 'cursor-default' : 'disabled:cursor-not-allowed disabled:opacity-45'}`}
      style={{ ...look, minHeight: stacked ? 44 : `max(56px, ${u(5.6)})`, minWidth: 56, justifyContent: 'center', padding: compact ? '0 10px' : `0 max(12px, ${u(1.5)})`, gap: u(0.7), fontSize: `max(15px, ${u(1.9)})`, touchAction: 'manipulation' }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="flex-none" style={{ width: `max(18px, ${u(2.2)})`, height: `max(18px, ${u(2.2)})` }} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
      </svg>
      {/* The other language in its own words (never translated): what the screen turns into. */}
      <span lang={other} dir={other === 'ar' ? 'rtl' : 'ltr'} aria-hidden={compact || undefined}>
        {compact ? SHORT_LANG[other] : label}
      </span>
      {/* Door clarity: a language chosen here that the room hasn't got yet — "Pending" until the server confirms it. */}
      {pending ? (
        compact ? (
          <span className="rounded-full" style={{ width: 8, height: 8, backgroundColor: '#F0B35A', boxShadow: '0 0 0 2px rgba(0,0,0,0.25)' }}>
            <span className="sr-only">{t('Pending')}</span>
          </span>
        ) : (
          <span className="rounded-full font-bold" style={{ fontSize: '0.72em', padding: '0.1em 0.6em', backgroundColor: '#FBEFD9', color: '#7C4C09' }}>
            {t('Pending')}
          </span>
        )
      ) : null}
    </button>
  );
}

export function WeekButton({ ctl, tone = 'light', iconOnly = false }: { ctl: DoorController; tone?: ButtonTone; iconOnly?: boolean }) {
  const corner = useClearOfAppCorner(!ctl.readOnly);
  const narrow = useNarrowerThan(480);
  // Owner, 16 Dec 2026: an upright tablet (480–899 px wide) — the language button sits above Next 7 days (both 44 px
  // tall), so the room's name keeps all its width. Wider screens: side by side. A phone (under 480 px, no height to
  // spare): side by side, both small (globe + ع / EN, the calendar icon).
  const upright = useNarrowerThan(900);
  const bare = iconOnly || narrow;
  const stacked = upright && !narrow;
  const look: CSSProperties =
    tone === 'light'
      ? { backgroundColor: C.surface, color: C.ink, border: `2px solid ${C.line}` }
      : { backgroundColor: 'rgba(0,0,0,0.22)', color: '#FFFFFF', border: '2px solid rgba(255,255,255,0.55)' };
  return (
    // The language button and Next 7 days together: one group, kept clear of the Room Display App's corner.
    <span ref={corner.ref} className={`inline-flex flex-none ${stacked ? 'flex-col items-stretch' : 'items-center'}`} style={{ gap: stacked ? 6 : `max(8px, ${u(1)})`, ...(corner.shift ? { marginLeft: corner.shift } : {}) }} data-door-top-buttons>
      <LanguageButton ctl={ctl} tone={tone} compact={bare} stacked={stacked} />
      <button
        type="button"
        onClick={ctl.week.open}
        disabled={ctl.week.disabled}
        data-door-week-button
        className={`inline-flex flex-none items-center whitespace-nowrap rounded-full font-semibold transition-[filter] enabled:hover:brightness-105 enabled:active:brightness-95 ${ctl.readOnly ? 'cursor-default' : 'disabled:cursor-not-allowed disabled:opacity-45'}`}
        aria-label={bare ? t('Next 7 days') : undefined}
        title={!ctl.online && !ctl.readOnly ? t('Needs a connection') : bare ? t('Next 7 days') : undefined}
        style={{ ...look, minHeight: stacked ? 44 : `max(56px, ${u(5.6)})`, minWidth: bare ? 56 : undefined, justifyContent: 'center', padding: bare ? 0 : `0 ${u(1.8)}`, gap: u(0.8), fontSize: `max(15px, ${u(1.9)})`, touchAction: 'manipulation' }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="flex-none" style={{ width: `max(18px, ${u(2.2)})`, height: `max(18px, ${u(2.2)})` }} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.5" y="5" width="17" height="15" rx="2" />
          <path d="M3.5 9.5h17M8 3v4M16 3v4" />
        </svg>
        {/* A phone-sized screen: the icon alone, so the room's name keeps its place (the words stay for screen readers). */}
        {bare ? null : t('Next 7 days')}
      </button>
    </span>
  );
}
