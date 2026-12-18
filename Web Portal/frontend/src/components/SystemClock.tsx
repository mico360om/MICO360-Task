import { useCompanyClock } from '../lib/company-clock';
import { currentLang, t } from '../lib/i18n';
import { fmtDate } from '../lib/i18n/format';
import { zoneName } from '../lib/time-zone-name';

/**
 * Live system date & time in the company time zone (single source of truth),
 * shown in the top bar before the search field. Responsive: the date collapses
 * on very small screens, leaving the time always visible.
 */
export function SystemClock() {
  const clock = useCompanyClock();
  const { timeZone } = clock;
  // English: the company clock's own words ("08 Aug 2026", "11:55 PM"). Another language: the same moment in
  // that language's date and time (it ticks with the clock; read from this device's clock).
  const { date, time } = currentLang() === 'en' ? clock : localClock(timeZone);

  return (
    <div
      className="flex flex-none items-center gap-1.5 rounded-lg border border-line bg-surface/60 px-2.5 py-1.5 text-ink-2"
      title={t('Company time — {timeZone}', { timeZone: zoneName(timeZone) })}
      aria-label={t('Company date and time: {date} {time}', { date, time })}
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-brand">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5V12l3 1.8" />
      </svg>
      <span className="hidden whitespace-nowrap text-[13px] font-medium text-ink xl:inline">{date}</span>
      <span className="hidden text-line xl:inline" aria-hidden="true">|</span>
      <span className="whitespace-nowrap text-[13px] font-semibold text-ink tabular-nums">{time}</span>
    </div>
  );
}

/** The clock's date and time in the language in force, in the company's time zone (UTC when that zone is unknown). */
function localClock(timeZone: string): { date: string; time: string } {
  const at = (tz: string) => ({
    date: fmtDate(Date.now(), { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric' }),
    time: fmtDate(Date.now(), { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: true }),
  });
  try {
    return at(timeZone);
  } catch {
    return at('UTC');
  }
}
