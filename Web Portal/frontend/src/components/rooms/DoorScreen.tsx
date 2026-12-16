import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type RefObject } from 'react';
import { normalizeTemplate, type DoorTemplate } from './door/door-templates';
import { t } from '../../lib/i18n';
import type { DoorOrientation } from './door/door-kit';
import { DoorDialog } from './door/DoorDialog';
import { DoorWeekView } from './door/DoorWeekView';
import { DoorToast } from './door/parts';
import { useDoorController, type DoorScreenProps as ControllerProps } from './door/useDoorController';
import type { TemplateProps } from './door/templates/common';
import { ClassicTemplate } from './door/templates/Classic';
import { SplitTemplate } from './door/templates/Split';
import { FullColourTemplate } from './door/templates/FullColour';
import { TimelineTemplate } from './door/templates/Timeline';
import { AgendaTemplate } from './door/templates/Agenda';
import { ExecutiveTemplate } from './door/templates/Executive';
import { ClockTemplate } from './door/templates/Clock';
import { CardsTemplate } from './door/templates/Cards';
import { PhotoTemplate } from './door/templates/Photo';
import { InfoBoardTemplate } from './door/templates/InfoBoard';
import { RibbonTemplate } from './door/templates/Ribbon';
import { SplitClockTemplate, SplitLayoutTemplate } from './door/templates/SplitClock';

/**
 * 1.28 Meeting rooms: the door screen — on a paired tablet (/door, also inside the Room Display App's WebView), as the
 * preview in Admin › Manage rooms and in Settings → Door screens.
 *
 * Door screen templates (design 4 Dec 2026): 13 layouts (the 13th, Split + Clock + Layout, 16 Dec) of the same screen. One controller (useDoorController: the
 * clock, the state, the buttons, who is at the door) and one dialog (DoorDialog) are shared, so the behaviour is
 * identical — only the arrangement differs. The screen measures itself: its shape picks the landscape or portrait
 * arrangement, and `--u` (1% of its short side) scales type and blocks from 7" tablets to 13" and browsers. The whole
 * screen never scrolls. The Room Display App keeps the top-left 88 × 88 px for its admin menu — nothing tappable
 * goes there.
 */
export const DOOR_TEMPLATE_COMPONENTS: Record<DoorTemplate, ComponentType<TemplateProps>> = {
  classic: ClassicTemplate,
  split: SplitTemplate,
  fullcolour: FullColourTemplate,
  timeline: TimelineTemplate,
  agenda: AgendaTemplate,
  executive: ExecutiveTemplate,
  clock: ClockTemplate,
  cards: CardsTemplate,
  photo: PhotoTemplate,
  infoboard: InfoBoardTemplate,
  ribbon: RibbonTemplate,
  splitclock: SplitClockTemplate,
  splitlayout: SplitLayoutTemplate,
};

export interface DoorScreenProps extends ControllerProps {
  /** Draw this template (the gallery); left out: the one the door data says (status.template), else Classic. */
  template?: string | null;
  /** Force an arrangement (tests and previews); left out: from the screen's own shape. */
  orientation?: DoorOrientation;
}

function useScreenSize(ref: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280);
      const h = el.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 800);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read);
      return () => window.removeEventListener('resize', read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/**
 * Several doors per room (owner, Dec 2026): a room with several screens — each says, small and out of the way,
 * which door it is ("North door"), so people and administrators can tell them apart (the name to pick for
 * New code, Rename or Turn off in Manage rooms). One screen, or the preview: nothing.
 */
/**
 * Door designs pass (16 Dec 2026): when the room changes state (free → in use…) the screen settles in with a short
 * fade instead of jumping — never when the device asks for less motion, and not on the first draw.
 */
function useStateChangeFade(ref: RefObject<HTMLDivElement | null>, state: string) {
  const seen = useRef(state);
  useEffect(() => {
    if (seen.current === state) return;
    seen.current = state;
    const el = ref.current;
    const reduce = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!el || reduce || typeof el.animate !== 'function') return;
    el.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 450, easing: 'ease-out' });
  }, [ref, state]);
}

function ScreenName({ screen }: { screen?: { name: string; count: number } | null }) {
  if (!screen || screen.count < 2) return null;
  return (
    <p
      role="note"
      aria-label={t('This screen: {name}', { name: screen.name })}
      data-door-screen-name=""
      className="pointer-events-none absolute left-1/2 max-w-[40%] -translate-x-1/2 truncate rounded-full"
      style={{ bottom: 'calc(var(--u) * 0.5)', fontSize: 'calc(var(--u) * 1.25)', lineHeight: 1.3, padding: '0.15em 0.8em', backgroundColor: 'rgba(33,27,26,0.75)', color: '#FFFFFF' }}
    >
      {screen.name}
    </p>
  );
}

/**
 * Owner, 16 Dec 2026: on a phone-sized screen (under 480 px wide) the room's name always keeps room for about eight
 * characters (then "…"): the top bar leaves out the brand logo, and in Classic and Split — whose clock is widest —
 * the language button and Next 7 days sit one above the other (44 px each). Timeline has its own two-row top bar.
 */
const PHONE_TOP_BAR = `[data-door-phone] :has(> [data-door-top-buttons]):has(h1) > [data-door-brand] { display: none; }
[data-door-phone]:is([data-door-template=classic], [data-door-template=split]) [data-door-top-buttons] { flex-direction: column; align-items: stretch; gap: 6px; }
[data-door-phone]:is([data-door-template=classic], [data-door-template=split]) [data-door-top-buttons] > button { min-height: 44px !important; }`;

export function DoorScreen({ template, orientation, ...props }: DoorScreenProps) {
  const ctl = useDoorController(props);
  const root = useRef<HTMLDivElement | null>(null);
  const size = useScreenSize(root);
  useStateChangeFade(root, ctl.status.state);
  const name = normalizeTemplate(template ?? props.status.template);
  const shape: DoorOrientation = orientation ?? (size && size.h > size.w ? 'portrait' : 'landscape');
  // 1% of the short side, kept between a small phone's and a large screen's (px).
  const unit = size ? Math.min(14, Math.max(4.5, Math.min(size.w, size.h) / 100)) : 8;
  const Template = DOOR_TEMPLATE_COMPONENTS[name];
  const phoneTopBar = !!size && size.w < 480 && name !== 'timeline';
  return (
    <div
      ref={root}
      className="relative h-full min-h-[420px] w-full overflow-hidden font-sans"
      style={{ '--u': `${unit}px`, overscrollBehavior: 'contain', touchAction: 'manipulation' } as CSSProperties}
      data-door-state={ctl.status.state}
      data-door-online={props.online ? 'yes' : 'no'}
      data-door-template={name}
      data-door-orientation={shape}
      data-door-phone={phoneTopBar ? '' : undefined}
    >
      <Template ctl={ctl} orientation={shape} size={size} />
      {phoneTopBar ? <style>{PHONE_TOP_BAR}</style> : null}
      <ScreenName screen={props.status.screen} />
      {name !== 'classic' ? <DoorToast ctl={ctl} /> : null}
      <DoorDialog ctl={ctl} />
      <DoorWeekView ctl={ctl} narrow={!!size && size.w < 900} dark={name === 'executive' || name === 'photo'} />
    </div>
  );
}

export default DoorScreen;
