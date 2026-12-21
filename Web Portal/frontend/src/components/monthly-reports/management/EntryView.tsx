import { dayText } from '../../../lib/i18n/day-words-l10n';
import { fmtNumber } from '../../../lib/i18n/format';
import { plural, t } from '../../../lib/i18n';
import type { EntryField, SectionEntry } from '../../../api/monthly-reports';
import { KpiLightBadge } from '../AutoBlock';
import { CompareChip } from '../CompareChip';
import { MatrixTable } from '../MatrixField';

const amount = (f: EntryField, v: number) => (f.type === 'PERCENT' ? `${fmtNumber(v)}%` : fmtNumber(v));

function Answer({ f }: { f: EntryField }) {
  if (f.number) {
    const n = f.number;
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
        <dt className="text-ink-2" dir="auto">{f.label}{n.currency ? ` (${n.currency})` : ''}</dt>
        <dd className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold tabular-nums text-ink" dir="ltr">{amount(f, n.value)}</span>
          {n.rag ? <KpiLightBadge light={n.rag} /> : null}
          {n.target !== null ? <span className="text-xs text-ink-2">{t('Target: {target}', { target: amount(f, n.target) })}</span> : null}
          <CompareChip now={n.value} last={n.last} {...(n.good !== null && n.change ? { better: n.good === n.change > 0 ? ('HIGHER' as const) : ('LOWER' as const) } : {})} format={(v) => amount(f, v)} />
        </dd>
      </div>
    );
  }
  if (f.table) {
    return (
      <div className="min-w-0 text-sm sm:col-span-2">
        <dt className="mb-1 text-xs font-medium text-ink-2" dir="auto">{f.label}</dt>
        <dd>
          <div className="overflow-x-auto rounded-lg border border-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" tabIndex={0} role="region" aria-label={f.label}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-ground text-xs text-ink-2">
                {f.table.columns.map((c, i) => <th key={i} scope="col" dir="auto" className="px-2.5 py-1.5 text-start font-medium">{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {f.table.rows.map((r, i) => (
                <tr key={i} className="border-b border-line/60 last:border-0">
                  {r.map((cell, k) => <td key={k} dir="auto" className="px-2.5 py-1.5 text-start align-top text-ink">{cell}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {f.table.more ? <p className="px-2.5 py-1.5 text-xs text-ink-2">{plural(f.table.more, { one: '{count} more row is in the report.', other: '{count} more rows are in the report.' })}</p> : null}
          </div>
        </dd>
      </div>
    );
  }
  if (f.matrix) {
    return (
      <div className="min-w-0 text-sm sm:col-span-2">
        <dt className="mb-1 text-xs font-medium text-ink-2" dir="auto">{f.label}</dt>
        <dd><MatrixTable label={f.label} columns={f.matrix.columns} rows={f.matrix.rows.map((r, i) => ({ ...r, key: String(i) }))} /></dd>
      </div>
    );
  }
  const long = f.type === 'LONG_TEXT';
  const words = f.text !== undefined ? `${f.text}${f.cut ? '…' : ''}` : f.day ? dayText(f.day) : f.yes !== undefined ? (f.yes ? t('Yes') : t('No')) : (f.items ?? []).join(' · ');
  return (
    <div className={`min-w-0 text-sm ${long ? 'sm:col-span-2' : ''}`}>
      <dt className="text-xs font-medium text-ink-2" dir="auto">{f.label}</dt>
      <dd className="whitespace-pre-line text-ink [overflow-wrap:anywhere]" dir="auto">{words}</dd>
    </div>
  );
}

/** What one template section of an approved report gave: its title, then each answer. */
export function EntryBody({ e }: { e: SectionEntry }) {
  return (
    <div data-entry={e.reportId}>
      <p className="mb-1.5 text-xs font-semibold text-ink-2" dir="auto">{e.title}</p>
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {e.fields.map((f) => <Answer key={f.fieldId} f={f} />)}
      </dl>
    </div>
  );
}
