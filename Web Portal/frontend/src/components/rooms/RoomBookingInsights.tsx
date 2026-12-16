import { useId } from 'react';
import type { RoomBookingInsights as Insights, RoomTotalsRow } from '../../api/rooms';
import { BarChart } from '../BarChart';
import { LineChart } from '../LineChart';
import { currentLang, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/**
 * 1.34.0 (owner, 6 Dec 2026: "make a complete Room booking report"): the summaries and charts above the bookings
 * list — they follow the same filters. Every chart has its numbers in words too (the bar lists say "label: value",
 * the heat map is a table with its counts, the line chart has a table behind "Show the numbers"), so nothing is told
 * by colour alone. Loaded only when the bookings list is opened.
 */
export default function RoomBookingInsights({ insights: x }: { insights: Insights }) {
  const id = useId();
  const perWord = x.overTime.unit === 'week' ? 'week' : 'day';
  const weekly = perWord === 'week';
  return (
    <section aria-labelledby={`${id}-h`} className="mb-4 flex flex-col gap-4">
      <h3 id={`${id}-h`} className="sr-only">
        {t('Summaries and charts')}</h3>
      <div className="grid gap-4 lg:grid-cols-2">
        <TotalsTable title={t('Totals by room')} by={t('Room')} rows={x.byRoom} />
        <TotalsTable title={t('Totals by company')} by={t('Company')} rows={x.byCompany} />
        <TotalsTable title={t('Totals by project')} by={t('Project')} rows={x.byProject} />
        <TotalsTable title={t('Totals by organizer')} by={t('Organizer')} rows={x.byOrganizer} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <figure className="min-w-0 rounded-lg border border-line p-3">
          <figcaption className="mb-2 text-sm font-semibold text-ink">{t('Busiest days')}</figcaption>
          <BarChart ariaLabel={t('Bookings by weekday')} data={x.weekdays.map((d) => ({ label: d.day, value: d.bookings }))} />
        </figure>
        <figure className="min-w-0 rounded-lg border border-line p-3">
          <figcaption className="mb-2 text-sm font-semibold text-ink">{t('How bookings were made')}</figcaption>
          <BarChart ariaLabel={t('How bookings were made')} data={x.ways.map((w) => ({ label: w.way, value: w.bookings }))} />
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            {(
              [
                [t('Changed'), x.outcomes.changed],
                [t('Cancelled'), x.outcomes.cancelled],
                [t('Declined'), x.outcomes.declined],
                [t('Released for no check-in'), x.outcomes.released],
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-ink-2">{label}</dt>
                <dd className="font-semibold tabular-nums text-ink">{n}</dd>
              </div>
            ))}
          </dl>
        </figure>
      </div>
      <HeatMap heat={x.heat} />
      <figure className="min-w-0 rounded-lg border border-line p-3">
        <figcaption className="mb-2 text-sm font-semibold text-ink">{weekly ? t('Bookings over time (per week)') : t('Bookings over time (per day)')}</figcaption>
        <LineChart
          ariaLabel={weekly ? t('Bookings and hours booked per week') : t('Bookings and hours booked per day')}
          labels={x.overTime.points.map((p) => p.label)}
          series={[
            { name: t('Bookings'), color: 'rgb(var(--c-brand))', values: x.overTime.points.map((p) => p.bookings), area: true },
            { name: t('Hours booked'), color: 'rgb(var(--c-ink-2))', values: x.overTime.points.map((p) => p.hours), dashed: true },
          ]}
        />
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-ink-2 hover:text-ink">{t('Show the numbers')}</summary>
          <div className="mt-2 max-h-64 overflow-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{weekly ? t('Bookings and hours per week') : t('Bookings and hours per day')}</caption>
              <thead>
                <tr className="border-b border-line text-start text-xs text-ink-2">
                  <th scope="col" className="p-1.5 font-semibold">
                    {perWord === 'week' ? t('Week') : t('Day')}
                  </th>
                  <th scope="col" className="p-1.5 text-end font-semibold">
                    {t('Bookings')}</th>
                  <th scope="col" className="p-1.5 text-end font-semibold">
                    {t('Hours booked')}</th>
                </tr>
              </thead>
              <tbody>
                {x.overTime.points.map((p) => (
                  <tr key={p.key} className="border-b border-line/60 last:border-0">
                    <th scope="row" className="p-1.5 text-start font-normal">
                      {p.label}
                    </th>
                    <td className="p-1.5 text-end tabular-nums">{p.bookings}</td>
                    <td className="p-1.5 text-end tabular-nums">{p.hours}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </figure>
    </section>
  );
}

function TotalsTable({ title, by, rows }: { title: string; by: string; rows: RoomTotalsRow[] }) {
  const id = useId();
  return (
    <div className="min-w-0 rounded-lg border border-line p-3">
      <h4 id={id} className="mb-1 text-sm font-semibold text-ink">
        {title}
      </h4>
      <div className="max-h-72 overflow-auto" tabIndex={0} aria-labelledby={id}>
        <table className="w-full text-sm" aria-labelledby={id}>
          <thead>
            <tr className="border-b border-line text-start text-xs text-ink-2">
              <th scope="col" className="p-1.5 font-semibold">
                {by}
              </th>
              <th scope="col" className="p-1.5 text-end font-semibold">
                {t('Bookings')}</th>
              <th scope="col" className="p-1.5 text-end font-semibold">
                {t('Hours booked')}</th>
              <th scope="col" className="p-1.5 text-end font-semibold">
                {t('Hours used')}</th>
              <th scope="col" className="p-1.5 text-end font-semibold">
                {t('No-shows')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((r) => (
                <tr key={r.name} className="border-b border-line/60 last:border-0">
                  <th scope="row" dir="auto" className="max-w-[14rem] p-1.5 text-start font-normal text-ink [overflow-wrap:anywhere]">
                    {r.name}
                  </th>
                  <td className="p-1.5 text-end tabular-nums">{r.bookings}</td>
                  <td className="p-1.5 text-end tabular-nums">{r.hoursBooked}</td>
                  <td className="p-1.5 text-end tabular-nums">{r.hoursUsed}</td>
                  <td className="p-1.5 text-end tabular-nums">{r.noShows}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={5} className="p-1.5 text-ink-2">
                  {t('Nothing for this period.')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const hourWord = (h: number) =>
  currentLang() === 'ar'
    ? new Intl.DateTimeFormat(intlLocale(), { timeZone: 'UTC', hour: 'numeric' }).format(Date.UTC(2000, 0, 1, h))
    : h === 0
      ? '12 AM'
      : h < 12
        ? `${h} AM`
        : h === 12
          ? '12 PM'
          : `${h - 12} PM`;

/** The weekday × hour grid: each busy cell shows its count; the shade only repeats what the number says. */
function HeatMap({ heat }: { heat: Insights['heat'] }) {
  const id = useId();
  return (
    <figure className="min-w-0 rounded-lg border border-line p-3">
      <figcaption id={id} className="mb-1 text-sm font-semibold text-ink">
        {t('Busiest hours')} <span className="font-normal text-ink-2">{t('— bookings in the room during each hour (building time; blank: none)')}</span>
      </figcaption>
      <div className="max-w-full table-scroll overflow-x-auto" tabIndex={0} aria-labelledby={id}>
        <table className="w-full border-separate border-spacing-0.5 text-xs" aria-labelledby={id}>
          <thead>
            <tr>
              <td />
              {heat.hours.map((h) => (
                <th key={h} scope="col" className="whitespace-nowrap px-1 py-0.5 text-center font-normal text-ink-2">
                  {hourWord(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {heat.rows.map((row) => (
              <tr key={row.day}>
                <th scope="row" className="whitespace-nowrap pe-2 text-start font-medium text-ink-2">
                  {row.day}
                </th>
                {row.counts.map((n, i) => {
                  const k = heat.max ? n / heat.max : 0;
                  return (
                    <td
                      key={heat.hours[i]}
                      className={`h-7 min-w-[2rem] rounded text-center tabular-nums ${n ? (k > 0.55 ? 'font-semibold text-white' : 'font-semibold text-ink') : 'bg-ground/60'}`}
                      style={n ? { background: `rgb(var(--c-brand) / ${(0.15 + 0.8 * k).toFixed(2)})` } : undefined}
                    >
                      {n ? n : ''}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
