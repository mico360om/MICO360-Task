import { Link } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth-store';
import { ConfettiBurst } from '../appreciation/AppreciationArt';
import { useSpecialDayStore } from '../appreciation/special-day-store';
import { t } from '../../lib/i18n';

/**
 * Birthdays (20 Dec 2026): the person's own birthday, privately — a cake chip on the top bar (to the Dashboard) and a
 * burst of confetti the first time they open the site that day on each device (none with reduced motion). On a day
 * they are also appreciated, the appreciation's look wins: its chip shows, with a small cake added (BirthdayCake).
 */
export function BirthdayChip() {
  return (
    <Link
      to="/dashboard"
      data-birthday-chip
      aria-label={t('Happy birthday! Open your Dashboard')}
      title={t('Happy birthday!')}
      className="inline-flex min-h-9 flex-none items-center gap-1.5 rounded-full bg-brand/10 px-2.5 text-xs font-semibold text-brand shadow-sm transition-colors hover:bg-brand/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-wide:min-h-11"
    >
      <span aria-hidden="true">🎂</span>
      <span className="hidden sm:inline">{t('Happy birthday!')}</span>
    </Link>
  );
}

/** This device's date ('YYYY-MM-DD'): the confetti plays once a day here. */
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The day's confetti, once per device — not when the appreciation's own day already plays its confetti. */
export function BirthdayConfetti() {
  const userId = useAuthStore((s) => s.user?.id);
  const appreciated = useSpecialDayStore((s) => s.day !== null);
  if (!userId || appreciated) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" aria-hidden="true">
      <ConfettiBurst id={`birthday:${userId}:${localDay()}`} animation="confetti" />
    </div>
  );
}
