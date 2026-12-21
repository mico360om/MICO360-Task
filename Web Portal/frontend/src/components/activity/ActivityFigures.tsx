import type { ActivityFiguresData, ActivityKind, ActivityOverview } from '../../api/activity';
import { comparedText, rangeBefore } from '../../lib/activity-overview';
import { rangeWords, type DayRange } from '../../lib/report-range';
import { msg, t } from '../../lib/i18n';
import { StatTile, type StatTileProps } from '../StatTile';

type Counted = Exclude<keyof ActivityFiguresData, 'overdue'>;
const KIND_TILES: { kind: ActivityKind; of: Counted; label: string; tone: StatTileProps['tone'] }[] = [
  { kind: 'CREATED', of: 'created', label: msg('Created'), tone: 'info' },
  { kind: 'COMPLETED', of: 'completed', label: msg('Completed'), tone: 'done' },
  { kind: 'MOVED', of: 'moved', label: msg('Moved'), tone: 'brand' },
  { kind: 'ASSIGNED', of: 'assigned', label: msg('Assigned'), tone: 'brand' },
];
/** Seven tiles: two to a row on a phone (the last one its own row), four, then all in one row. */
export const FIGURES_GRID = 'grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7 [&>*:last-child]:max-xl:col-span-2';

/**
 * A period's figures (21 Dec 2026), each against as many days just before: every change, the different tasks they were
 * on, four kinds of change, and what is overdue. A kind's tile is the kind filter (press it again to take it off);
 * Changes shows every kind; Tasks worked on and Overdue open the Tasks view.
 */
export function ActivityFigures({
  data,
  range,
  kind,
  overdueOn,
  onKind,
  onTasks,
  onOverdue,
}: {
  data: Pick<ActivityOverview, 'figures' | 'previous'>;
  range: DayRange;
  kind: ActivityKind | '';
  /** The status filter is on Overdue. */
  overdueOn: boolean;
  onKind: (kind: ActivityKind | '') => void;
  onTasks: () => void;
  onOverdue: () => void;
}) {
  const { figures: f, previous } = data;
  const versus = (of: Counted) => comparedText(f[of], previous[of]);
  return (
    <div data-activity-figures>
      <div className={FIGURES_GRID}>
        <StatTile label={t('Changes')} value={f.changes} hint={versus('changes')} pressed={kind === ''} onClick={() => onKind('')} actionLabel={t('Changes: {count}. {compared}. Show every kind of change', { count: f.changes, compared: versus('changes') })} />
        <StatTile label={t('Tasks worked on')} value={f.tasks} hint={versus('tasks')} onClick={onTasks} actionLabel={t('Tasks worked on: {count}. {compared}. Show these tasks', { count: f.tasks, compared: versus('tasks') })} />
        {KIND_TILES.map((k) => (
          <StatTile
            key={k.kind}
            label={t(k.label)}
            value={f[k.of]}
            hint={versus(k.of)}
            tone={k.tone}
            pressed={kind === k.kind}
            onClick={() => onKind(kind === k.kind ? '' : k.kind)}
            actionLabel={t('{kind}: {count}. {compared}. Show only these changes', { kind: t(k.label), count: f[k.of], compared: versus(k.of) })}
          />
        ))}
        <StatTile label={t('Overdue')} value={f.overdue} hint={t('As of today')} tone="overdue" pressed={overdueOn} onClick={onOverdue} actionLabel={t('Overdue: {count} of the tasks worked on. Show these tasks', { count: f.overdue })} />
      </div>
      <p className="mt-2 text-xs text-ink-2">
        {t('Before: {period}.', { period: rangeWords(rangeBefore(range)) })} {t('Completed leaves out reopenings. Overdue counts only the tasks worked on.')}
      </p>
    </div>
  );
}
