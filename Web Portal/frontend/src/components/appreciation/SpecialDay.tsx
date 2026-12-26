import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import type { ApiAppreciation } from '../../api/appreciations';
import { themeLook, type AppreciationTheme } from '../../lib/appreciation';
import { useSpecialDayStore, type SpecialDay } from './special-day-store';

export { useSpecialDayStore, useStarredFace, FaceStar, type SpecialDay } from './special-day-store';
import { useAuthStore } from '../../stores/auth-store';
import { ConfettiBurst } from './AppreciationArt';
import { useMyAppreciations } from './useMyAppreciations';
import { t } from '../../lib/i18n';

/**
 * 1.27.0 (owner, 2 Dec 2026): "when someone gets Appreciations make sure they get a complete one day special
 * treatment". From the moment it is sent until it ends (midnight, company time) the person appreciated gets a
 * gold star on their own face, a ribbon in the appreciation's colours along the top bar with "Appreciated today"
 * (to My appreciations), and a burst of confetti the first time they open the site that day on each device.
 * Private: only they see any of it (it is read from their own GET /appreciations/me); colleagues see nothing.
 */

/** Today's newest appreciation still running (accepted or not), or null — an ordinary day. */
export function specialDayOf(live: readonly ApiAppreciation[], now = Date.now()): SpecialDay | null {
  const running = live.filter((a) => (a.status === 'ACTIVE' || a.status === 'ACCEPTED') && Date.parse(a.startsAt) <= now && now < Date.parse(a.endsAt));
  if (!running.length) return null;
  const newest = running.reduce((x, y) => (Date.parse(y.startsAt) > Date.parse(x.startsAt) ? y : x));
  return { id: newest.id, theme: newest.theme, from: newest.sender.name, day: newest.day, endsAt: newest.endsAt };
}

const bandOf = (theme: AppreciationTheme) => themeLook(theme).light;

/** A slim strip in the appreciation's colours along the top bar's lower edge — over it, so nothing moves. */
export function SpecialDayRibbon() {
  const day = useSpecialDayStore((s) => s.day);
  if (!day) return null;
  const band = bandOf(day.theme);
  return (
    <span
      data-special-ribbon
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 -bottom-px h-1"
      style={{ backgroundImage: `linear-gradient(90deg, ${band.from}, #F59E0B, ${band.to}, #F59E0B, ${band.from})` }}
    />
  );
}

/** "★ Appreciated today" in the top bar (the star alone below 1536 px, where the bar has no room for the words), to My appreciations. */
export function SpecialDayChip({ birthday = false }: { birthday?: boolean }) {
  const day = useSpecialDayStore((s) => s.day);
  if (!day) return null;
  const band = bandOf(day.theme);
  return (
    <Link
      to="/appreciations/mine"
      aria-label={birthday ? t('Appreciated today by {name}, and happy birthday! Open My appreciations', { name: day.from }) : t('Appreciated today by {name} — open My appreciations', { name: day.from })}
      title={t('Appreciated today by {name}', { name: day.from })}
      className="inline-flex min-h-9 flex-none items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90 touch-wide:min-h-11"
      style={{ backgroundImage: `linear-gradient(135deg, ${band.from}, ${band.to})`, color: band.ink }}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill="#FCD34D" stroke="#B45309" strokeWidth="1.2" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
      </svg>
      <span className="hidden 2xl:inline">{t('Appreciated today')}</span>
      {/* Birthdays (20 Dec 2026): their birthday too — a small cake beside the star (the appreciation's look wins). */}
      {birthday ? (
        <span data-birthday-cake className="text-sm leading-none" aria-hidden="true">
          🎂
        </span>
      ) : null}
    </Link>
  );
}

/**
 * Keeps the store in step with today's appreciations (it ends by itself when the appreciation ends) and plays
 * the day's confetti once per device — not while the appreciation's own pop-up is about to play its confetti.
 */
export function SpecialDayKeeper() {
  const { live } = useMyAppreciations();
  const set = useSpecialDayStore((s) => s.set);
  const day = useSpecialDayStore((s) => s.day);
  const userId = useAuthStore((s) => s.user?.id);
  useEffect(() => {
    const next = specialDayOf(live);
    set(next);
    if (!next) return;
    // Midnight (its end): the day is over without waiting for the next read.
    const left = Date.parse(next.endsAt) - Date.now();
    if (!(left > 0) || left > 86_400_000) return;
    const timer = window.setTimeout(() => set(specialDayOf(live)), left + 1000);
    return () => window.clearTimeout(timer);
  }, [live, set]);
  useEffect(() => () => set(null), [set]);
  if (!day || !userId) return null;
  const popupConfetti = live.some((a) => !a.acceptedAt && !a.popupClosedAt && a.animation === 'confetti');
  if (popupConfetti) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" aria-hidden="true">
      <ConfettiBurst id={`special-day:${userId}:${day.day}`} animation="confetti" />
    </div>
  );
}
