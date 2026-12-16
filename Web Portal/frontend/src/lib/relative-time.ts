import { instantDayText } from './i18n/day-words-l10n';
import { plural, t } from './i18n';

/** "5m ago", "3h ago", "2d ago" — and the day for anything a week or more old ("4 Sep 2026"). Empty for a missing time. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (!iso || Number.isNaN(then)) return '';
  const s = Math.round((now - then) / 1000);
  if (s < 60) return t('just now');
  const m = Math.round(s / 60);
  if (m < 60) return t('{count}m ago', { count: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{count}h ago', { count: h });
  const d = Math.round(h / 24);
  if (d < 7) return plural(d, { other: '{count}d ago' });
  return instantDayText(iso);
}
