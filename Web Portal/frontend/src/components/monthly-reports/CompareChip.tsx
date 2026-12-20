import { t } from '../../lib/i18n';
import { compareArrow } from '../../lib/monthly-reports';

/**
 * This month against last month (design "Historical comparison"): last month's value, the change and an arrow,
 * coloured green when the change is an improvement and red when it is not ("higher or lower is better"); grey
 * when the field has no better direction. Nothing when there is no last month to compare with.
 */
export function CompareChip({ now, last, better, format = (n) => String(n) }: { now: number | null; last: number | null | undefined; better?: 'HIGHER' | 'LOWER'; format?: (n: number) => string }) {
  if (last === null || last === undefined) return null;
  const c = compareArrow(now, last, better);
  const tone = c.good === true ? 'text-success' : c.good === false ? 'text-danger' : 'text-ink-2';
  const arrow = c.arrow === 'up' ? '↑' : c.arrow === 'down' ? '↓' : c.arrow === 'same' ? '→' : '';
  const change = c.change === null ? '' : c.change === 0 ? t('no change') : `${c.change > 0 ? '+' : '−'}${format(Math.abs(c.change))}`;
  const judged = c.good === true ? t('better') : c.good === false ? t('worse') : '';
  const words = [t('Last month: {value}', { value: format(last) }), change, judged].filter(Boolean).join(', ');
  return (
    <span data-compare={c.arrow ?? 'none'} className="inline-flex items-center gap-1 rounded-md bg-ground px-1.5 py-0.5 text-[11px] font-medium text-ink-2" title={words}>
      <span className="sr-only">{words}</span>
      <span aria-hidden="true">{t('Last month: {value}', { value: format(last) })}</span>
      {arrow ? (
        <span aria-hidden="true" className={`font-semibold ${tone}`} dir="ltr">
          {arrow} {change}
        </span>
      ) : null}
    </span>
  );
}
