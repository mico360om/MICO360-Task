import type { ReactNode } from 'react';
import type { ProjectHealth } from '../../api/planning';
import { HEALTH_LABEL, initialsOf } from '../../lib/timeline';
import { HEALTH_CLASS } from '../../lib/colour-classes';
import { usePersonPhoto } from '../ui/Avatar';
import { t } from '../../lib/i18n';

/** The chart's left column and the weeks, the same in every row. */
export const ROW = 'grid grid-cols-[16rem_minmax(0,1fr)] xl:grid-cols-[18rem_minmax(0,1fr)]';

/** Small stroke icons, drawn in the current colour. */
export function Glyph({ children, size = 14, className = '', ...rest }: { children: ReactNode; size?: number; className?: string; 'data-icon'?: string }) {
  return (
    <svg {...rest} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-none ${className}`}>
      {children}
    </svg>
  );
}

export const ICONS = {
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  warning: (
    <>
      <path d="M12 3.5 2.5 20h19z" />
      <path d="M12 10v4.5M12 17.6v.1" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 2.5M9.5 2.5h5" />
    </>
  ),
  list: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
      <path d="M7.5 9h9M7.5 12.5h9M7.5 16h5" />
    </>
  ),
  diamond: <path d="M12 3.5 20.5 12 12 20.5 3.5 12z" />,
  meeting: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
};

// 1.23.8: health's own colours in the one scheme (on track · at risk · late), shared with the health badges.
const PILL: Record<ProjectHealth, { tone: string; icon: ReactNode | null }> = {
  'on-track': { tone: HEALTH_CLASS.ON_TRACK.chip, icon: ICONS.check },
  'at-risk': { tone: HEALTH_CLASS.AT_RISK.chip, icon: ICONS.warning },
  late: { tone: HEALTH_CLASS.LATE.chip, icon: ICONS.clock },
  'no-target': { tone: 'bg-ground text-ink-2', icon: null },
};

/** On track (tick), At risk (warning sign), Late (clock), No target: an icon and words, never colour alone. */
export function HealthPill({ health, className = '' }: { health: ProjectHealth; className?: string }) {
  const p = PILL[health];
  return (
    <span data-health={health} className={`inline-flex flex-none items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${p.tone} ${className}`}>
      {p.icon ? <Glyph size={12}>{p.icon}</Glyph> : null}
      {t(HEALTH_LABEL[health])}
    </span>
  );
}

/**
 * The bar's colours for each health: the track and the done part — 1.23.8 the scheme's health tokens (on track
 * green · at risk amber · late red, as the health badges); a project with no target date is neutral grey.
 */
export const BAR_TONE: Record<ProjectHealth, { track: string; fill: string }> = {
  'on-track': { track: 'bg-health-ok-soft ring-1 ring-inset ring-health-ok/50', fill: HEALTH_CLASS.ON_TRACK.dot },
  'at-risk': { track: `${HEALTH_CLASS.AT_RISK.soft} ring-[1.5px] ring-inset ${HEALTH_CLASS.AT_RISK.ring}`, fill: HEALTH_CLASS.AT_RISK.dot },
  late: { track: `${HEALTH_CLASS.LATE.soft} ring-[1.5px] ring-inset ${HEALTH_CLASS.LATE.ring}`, fill: HEALTH_CLASS.LATE.dot },
  'no-target': { track: 'bg-ground ring-1 ring-inset ring-line', fill: 'bg-ink-3' },
};

/** Busy-week steps, quiet to busiest. */
export const HEAT: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-ground text-ink-3',
  1: 'bg-info/15 text-ink',
  2: 'bg-info/30 text-ink',
  3: 'bg-warning/30 text-ink',
  4: 'bg-danger/35 text-ink',
};

/** ▸ / ▾: shows or hides a project's tasks under it. */
export function ExpandButton({ name, expanded, onToggle, children, className = '' }: { name: string; expanded: boolean; onToggle: () => void; children?: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      // One name, open or not: aria-expanded says which.
      aria-label={t('Tasks of {name}', { name })}
      title={expanded ? t('Hide its tasks') : t('Show its tasks')}
      className={`inline-flex flex-none items-center justify-center gap-1 rounded-md text-ink-2 transition-colors hover:bg-ground hover:text-brand ${className}`}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-none transition-transform ${expanded ? 'rotate-90' : 'rtl:rotate-180'}`}>
        <path d="M9 6l6 6-6 6" />
      </svg>
      {children}
    </button>
  );
}

const CHIP = 'grid h-5 min-w-[1.25rem] place-items-center rounded-full bg-ground px-0.5 text-[10px] font-bold text-ink-2';

/** One person's chip: their photo (avatar hotfix), else — none, or it doesn't load — their initials. */
function Face({ person }: { person: { name: string; avatarUrl?: string | null } }) {
  const photo = usePersonPhoto(person.avatarUrl);
  if (photo.url) return <img src={photo.url} alt="" aria-hidden="true" loading="lazy" decoding="async" onError={photo.onError} className="h-5 w-5 flex-none rounded-full object-cover" />;
  return (
    <span aria-hidden="true" className={CHIP}>
      {initialsOf(person.name)}
    </span>
  );
}

/**
 * Who has a task: their photos (or initials), their names on hover. `announce` also says the names to
 * screen readers (where the row's own name doesn't already).
 */
export function Initials({ people, announce = false, className = '' }: { people: { id: string; name: string; avatarUrl?: string | null }[]; announce?: boolean; className?: string }) {
  if (people.length === 0) return null;
  const names = people.map((p) => p.name).join(t(', ', undefined, 'list'));
  const chip = CHIP;
  return (
    <span title={names} className={`flex flex-none gap-0.5 ${className}`}>
      {announce ? <span className="sr-only">{t(', assigned to {names}', { names })}</span> : null}
      {people.slice(0, 2).map((p) => (
        <Face key={p.id} person={p} />
      ))}
      {people.length > 2 ? (
        <span aria-hidden="true" className={chip}>
          +{people.length - 2}
        </span>
      ) : null}
    </span>
  );
}
