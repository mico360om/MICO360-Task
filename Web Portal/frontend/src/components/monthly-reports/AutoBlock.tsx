import type { AutoBlock as Block, HealthRag, ReportFigures } from '../../api/monthly-reports';
import { formatCustomValue } from '../../lib/kpi-format';
import { kpiValueText, kpiWord } from '../../lib/kpi-words';
import { fmtNumber } from '../../lib/i18n/format';
import { t } from '../../lib/i18n';
import { autoBlockLabel, healthReasonText, riskText } from '../../lib/monthly-reports';
import { FIGURE_KEYS, REPORT_METRICS, figureValue } from '../../lib/monthly-report-page';
import { Badge, type BadgeTone } from '../ui/Badge';
import { CompareChip } from './CompareChip';
import { HealthChip } from './ReportChips';

const ragWord = (r: HealthRag) => (r === 'GREEN' ? t('On track') : r === 'AMBER' ? t('At risk') : t('Off track'));
const LIGHT: Record<string, string> = { green: 'On target', amber: 'Close', red: 'Off target', none: 'No target', nodata: 'No data yet' };
const LIGHT_TONE: Record<string, BadgeTone> = { green: 'success', amber: 'warning', red: 'danger' };

/** A KPI light (or a field's target colour) in the KPI pages' words: On target, Close, Off target, No target. */
export function KpiLightBadge({ light }: { light: string | null | undefined }) {
  if (!light || !LIGHT[light]) return null;
  return <Badge tone={LIGHT_TONE[light] ?? 'neutral'}>{kpiWord(LIGHT[light]!)}</Badge>;
}

/** One count with last month's beside it. */
function Count({ figures, last, block, name }: { figures: ReportFigures; last: ReportFigures | null; block: keyof ReportFigures; name: string }) {
  const def = FIGURE_KEYS.find((k) => k.block === block && k.name === name);
  const now = figureValue(figures, block, name);
  const before = last ? figureValue(last, block, name) : null;
  const fmt = (n: number) => (def?.percent ? `${fmtNumber(n)}%` : fmtNumber(n));
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2" data-figure={`${block}.${name}`}>
      <dt className="text-xs text-ink-2">{def ? t(def.label) : name}</dt>
      <dd className="flex flex-wrap items-center gap-1.5">
        <span className="text-lg font-semibold text-ink" dir="ltr">{now === null ? '—' : fmt(now)}</span>
        <CompareChip now={now} last={before} better={def?.better} format={fmt} />
      </dd>
    </div>
  );
}

function Counts({ figures, last, block, names }: { figures: ReportFigures; last: ReportFigures | null; block: keyof ReportFigures; names: string[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {names.map((n) => (
        <Count key={n} figures={figures} last={last} block={block} name={n} />
      ))}
    </dl>
  );
}

/**
 * An automatic block of a report (design "Automatic data"): figures the system works out — counts only, never a
 * list of tasks or people — with last month's beside each. Training and workload come only when the server sends
 * them (administrators and Training managers, departments only); otherwise the block isn't shown at all.
 */
export function AutoBlock({ block, label, figures, last }: { block: Block; label: string; figures: ReportFigures | null; last: ReportFigures | null }) {
  if ((block === 'training' || block === 'workload') && !figures?.[block]) return null;
  const body = (() => {
    if (!figures) return <p className="text-sm text-ink-2">{t('The figures aren’t available yet.')}</p>;
    switch (block) {
      case 'tasks':
        return <Counts figures={figures} last={last} block="tasks" names={['opened', 'finished', 'overdue', 'onTimePct']} />;
      case 'milestones':
        return <Counts figures={figures} last={last} block="milestones" names={['due', 'finished']} />;
      case 'meetings':
        return <Counts figures={figures} last={last} block="meetings" names={['held', 'openActions']} />;
      case 'inspections':
        return <Counts figures={figures} last={last} block="inspections" names={['done', 'failedItems']} />;
      case 'health': {
        const h = figures.health;
        if (h.counts) {
          return (
            <ul className="flex flex-wrap gap-2" aria-label={t('Projects by health')}>
              {(['GREEN', 'AMBER', 'RED'] as const).map((r) => (
                <li key={r}>
                  <HealthChip rag={r}>{t('{label}: {count}', { label: ragWord(r), count: fmtNumber(h.counts![r]) })}</HealthChip>
                </li>
              ))}
            </ul>
          );
        }
        return (
          <div className="flex flex-col gap-1.5">
            {h.rag ? <span><HealthChip rag={h.rag}>{ragWord(h.rag)}</HealthChip></span> : <p className="text-sm text-ink-2">{t('No health mark yet.')}</p>}
            {h.reasons.length ? (
              <ul className="list-disc ps-5 text-sm text-ink">
                {h.reasons.map((r) => <li key={r.code}><bdi>{healthReasonText(r)}</bdi></li>)}
              </ul>
            ) : null}
          </div>
        );
      }
      case 'risks':
        return figures.risks.length ? (
          <ul className="list-disc ps-5 text-sm text-ink">
            {figures.risks.map((r, i) => (
              <li key={`${r.code}-${i}`}>
                {r.project ? <><bdi className="font-medium">{r.project}</bdi>: </> : null}
                <bdi>{riskText(r)}</bdi>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-2">{t('No early warnings.')}</p>
        );
      case 'kpis': {
        const prev = new Map((last?.kpis ?? []).map((k) => [k.metric, k.value]));
        return (
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {figures.kpis.map((k) => {
              const def = REPORT_METRICS[k.metric];
              const unit = def?.unit ?? 'items';
              const fmt = (n: number) => kpiValueText(k.metric, unit, n);
              return (
                <div key={k.metric} className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2" data-kpi={k.metric}>
                  <dt className="text-xs text-ink-2">{def ? kpiWord(def.label) : k.metric}</dt>
                  <dd className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-ink">{kpiValueText(k.metric, unit, k.value)}</span>
                    <KpiLightBadge light={k.light} />
                    <CompareChip now={k.value} last={prev.get(k.metric)} better={def?.better} format={fmt} />
                  </dd>
                </div>
              );
            })}
          </dl>
        );
      }
      case 'projectKpis': {
        if (!figures.projectKpis.length) return <p className="text-sm text-ink-2">{t('No project KPIs for this month.')}</p>;
        const prev = new Map((last?.projectKpis ?? []).map((k) => [`${k.project ?? ''}|${k.name}`, k.value]));
        return (
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {figures.projectKpis.map((k, i) => (
              <div key={`${k.project ?? ''}|${k.name}|${i}`} className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2">
                <dt className="text-xs text-ink-2">
                  {k.project ? <><bdi>{k.project}</bdi> · </> : null}
                  <bdi>{k.name}</bdi>
                </dt>
                <dd className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-ink" dir="auto">{formatCustomValue(k.value, k.unit)}</span>
                  {k.target !== null ? <span className="text-xs text-ink-2">{t('Target: {target}', { target: formatCustomValue(k.target, k.unit) })}</span> : null}
                  <CompareChip now={k.value} last={prev.get(`${k.project ?? ''}|${k.name}`)} better={k.direction} format={(n) => formatCustomValue(n, k.unit)} />
                </dd>
              </div>
            ))}
          </dl>
        );
      }
      case 'training':
        return (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2">
              <dt className="text-xs text-ink-2">{t('Training completed')}</dt>
              <dd className="text-lg font-semibold text-ink" dir="ltr">{figures.training?.completionPct === null || figures.training?.completionPct === undefined ? '—' : `${fmtNumber(figures.training.completionPct)}%`}</dd>
            </div>
          </dl>
        );
      case 'workload':
        return (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2">
              <dt className="text-xs text-ink-2">{t('Open tasks')}</dt>
              <dd className="text-lg font-semibold text-ink" dir="ltr">{fmtNumber(figures.workload?.openTasks ?? 0)}</dd>
            </div>
            <div className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2">
              <dt className="text-xs text-ink-2">{t('People in the department')}</dt>
              <dd className="text-lg font-semibold text-ink" dir="ltr">{fmtNumber(figures.workload?.people ?? 0)}</dd>
            </div>
          </dl>
        );
    }
  })();
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-ground p-3" data-auto-block={block}>
      <p className="text-xs font-medium uppercase tracking-wide text-ink-2">
        <bdi>{label}</bdi>
        <span className="sr-only"> · </span>
        <span className="ms-1.5 normal-case tracking-normal text-ink-3">{t('Filled in by the system: {block}', { block: autoBlockLabel(block) })}</span>
      </p>
      {body}
    </div>
  );
}
