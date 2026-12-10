import { useId } from 'react';
import type { RoomBookingInsights as Insights, RoomTotalsRow } from '../../api/rooms';
import { BarChart } from '../BarChart';
import { LineChart } from '../LineChart';

/**
 * 1.34.0 (owner, 6 Dec 2026: "make a complete Room booking report"): the summaries and charts above the bookings
 * list — they follow the same filters. Every chart has its numbers in words too (the bar lists say "label: value",
 * the heat map is a table with its counts, the line chart has a table behind "Show the numbers"), so nothing is told
 * by colour alone. Loaded only when the bookings list is opened.
 */
export default function RoomBookingInsights({ insights: x }: { insights: Insights }) {
  const id = useId();
  const perWord = x.overTime.unit === 'week' ? 'week' : 'day';
  return (
    <section aria-labelledby={`${id}-h`} className="mb-4 flex flex-col gap-4">
      <h3 id={`${id}-h`} className="sr-only">
        Summaries and charts
      </h3>
      <div className="grid gap-4 lg:grid-cols-2">
        <TotalsTable title="Totals by room" by="Room" rows={x.byRoom} />
        <TotalsTable title="Totals by company" by="Company" rows={x.byCompany} />
        <TotalsTable title="Totals by project" by="Project" rows={x.byProject} />
        <TotalsTable title="Totals by organizer" by="Organizer" rows={x.byOrganizer} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <figure className="min-w-0 rounded-lg border border-line p-3">
          <figcaption className="mb-2 text-sm font-semibold text-ink">Busiest days</figcaption>
          <BarChart ariaLabel="Bookings by weekday" data={x.weekdays.map((d) => ({ label: d.day, value: d.bookings }))} />
        </figure>
        <figure className="min-w-0 rounded-lg border border-line p-3">
          <figcaption className="mb-2 text-sm font-semibold text-ink">How bookings were made</figcaption>
          <BarChart ariaLabel="How bookings were made" data={x.ways.map((w) => ({ label: w.way, value: w.bookings }))} />
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            {(
              [
                ['Changed', x.outcomes.changed],
                ['Cancelled', x.outcomes.cancelled],
                ['Declined', x.outcomes.declined],
                ['Released for no check-in', x.outcomes.released],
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
        <figcaption className="mb-2 text-sm font-semibold text-ink">Bookings over time (per {perWord})</figcaption>
        <LineChart
          ariaLabel={`Bookings and hours booked per ${perWord}`}
          labels={x.overTime.points.map((p) => p.label)}
          series={[
            { name: 'Bookings', color: 'rgb(var(--c-brand))', values: x.overTime.points.map((p) => p.bookings), area: true },
            { name: 'Hours booked', color: 'rgb(var(--c-ink-2))', values: x.overTime.points.map((p) => p.hours), dashed: true },
          ]}
        />
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-ink-2 hover:text-ink">Show the numbers</summary>
          <div className="mt-2 max-h-64 overflow-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Bookings and hours per {perWord}</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-ink-2">
                  <th scope="col" className="p-1.5 font-semibold">
                    {perWord === 'week' ? 'Week' : 'Day'}
                  </th>
                  <th scope="col" className="p-1.5 text-right font-semibold">
                    Bookings
                  </th>
                  <th scope="col" className="p-1.5 text-right font-semibold">
                    Hours booked
                  </th>
                </tr>
              </thead>
              <tbody>
                {x.overTime.points.map((p) => (
                  <tr key={p.key} className="border-b border-line/60 last:border-0">
                    <th scope="row" className="p-1.5 text-left font-normal">
                      {p.label}
                    </th>
                    <td className="p-1.5 text-right tabular-nums">{p.bookings}</td>
                    <td className="p-1.5 text-right tabular-nums">{p.hours}</td>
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
            <tr className="border-b border-line text-left text-xs text-ink-2">
              <th scope="col" className="p-1.5 font-semibold">
                {by}
              </th>
              <th scope="col" className="p-1.5 text-right font-semibold">
                Bookings
              </th>
              <th scope="col" className="p-1.5 text-right font-semibold">
                Hours booked
              </th>
              <th scope="col" className="p-1.5 text-right font-semibold">
                Hours used
              </th>
              <th scope="col" className="p-1.5 text-right font-semibold">
                No-shows
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((r) => (
                <tr key={r.name} className="border-b border-line/60 last:border-0">
                  <th scope="row" dir="auto" className="max-w-[14rem] p-1.5 text-left font-normal text-ink [overflow-wrap:anywhere]">
                    {r.name}
                  </th>
                  <td className="p-1.5 text-right tabular-nums">{r.bookings}</td>
                  <td className="p-1.5 text-right tabular-nums">{r.hoursBooked}</td>
                  <td className="p-1.5 text-right tabular-nums">{r.hoursUsed}</td>
                  <td className="p-1.5 text-right tabular-nums">{r.noShows}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={5} className="p-1.5 text-ink-2">
                  Nothing for this period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const hourWord = (h: number) => (h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`);

/** The weekday × hour grid: each busy cell shows its count; the shade only repeats what the number says. */
function HeatMap({ heat }: { heat: Insights['heat'] }) {
  const id = useId();
  return (
    <figure className="min-w-0 rounded-lg border border-line p-3">
      <figcaption id={id} className="mb-1 text-sm font-semibold text-ink">
        Busiest hours <span className="font-normal text-ink-2">— bookings in the room during each hour (building time; blank: none)</span>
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
                <th scope="row" className="whitespace-nowrap pr-2 text-left font-medium text-ink-2">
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
