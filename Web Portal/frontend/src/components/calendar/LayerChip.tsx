import type { EventKind } from '../../api/calendar-layers';
import type { LayerItem } from '../../lib/calendar-layers';
import { minutesAt, timeLabel } from '../../lib/calendar-hours';
import { t } from '../../lib/i18n';
import { listJoin } from './calendar-ui';

/** Calendar integration (18 Dec 2026): an important event, milestone, project date, own booking or own pasted event on the Calendar. */

export function eventKindWord(kind: EventKind): string {
  switch (kind) {
    case 'DEADLINE':
      return t('Deadline');
    case 'SITE_VISIT':
      return t('Site visit');
    case 'AUDIT':
      return t('Audit');
    case 'OTHER':
      return t('Other', undefined, 'event kind');
    default:
      return t('Event');
  }
}

/** What the item is, in a word or two (the chip's first word and its screen-reader name). */
export function layerKindWord(item: LayerItem): string {
  switch (item.kind) {
    case 'event':
      return item.event ? eventKindWord(item.event.kind) : t('Event');
    case 'milestone':
      return t('Milestone');
    case 'start':
      return t('Project starts');
    case 'end':
      return t('Project target date');
    case 'booking':
      return t('Room booking');
    default:
      return t('From {name}', { name: item.sub ?? '' });
  }
}

export function layerTime(item: LayerItem, timeZone: string): string | null {
  if (item.allDay || !item.startAt) return null;
  return timeLabel(minutesAt(item.startAt, timeZone).minutes);
}

/** The item in words for a screen reader and the tooltip. */
export function layerName(item: LayerItem, timeZone: string): string {
  const time = item.allDay || !item.startAt || !item.endAt ? t('all day') : `${timeLabel(minutesAt(item.startAt, timeZone).minutes)}–${timeLabel(minutesAt(item.endAt, timeZone).minutes)}`;
  return listJoin([`${layerKindWord(item)}: ${item.title}`, time, item.kind === 'external' ? null : item.sub, item.location && item.location !== item.sub ? item.location : null].filter((x): x is string => !!x));
}

/** The kind's small mark: a square (event), a diamond (milestone), a flag (project dates), a dot (booking, own calendar). */
function Mark({ item }: { item: LayerItem }) {
  const style = { backgroundColor: item.color, borderColor: item.color };
  if (item.kind === 'milestone') return <span aria-hidden="true" className="h-2 w-2 flex-none rotate-45" style={style} />;
  if (item.kind === 'start' || item.kind === 'end') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" width="11" height="11" className="flex-none" style={{ color: item.color }}>
        <path d="M2.5 1v10M2.5 1.5h7l-1.6 2.5 1.6 2.5h-7" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    );
  }
  if (item.kind === 'external') return <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full border-2 bg-surface" style={{ borderColor: item.color }} />;
  if (item.kind === 'booking') return <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full" style={style} />;
  return <span aria-hidden="true" className="h-2 w-2 flex-none rounded-sm" style={style} />;
}

/** A one-line chip (a month day, the All day row, a day's list). */
export function LayerChip({ item, timeZone, onOpen, tall = false }: { item: LayerItem; timeZone: string; onOpen: (item: LayerItem) => void; tall?: boolean }) {
  const time = layerTime(item, timeZone);
  const name = layerName(item, timeZone);
  const word = item.kind === 'start' ? t('Starts') : item.kind === 'end' ? t('Target') : null;
  return (
    <button
      type="button"
      data-touch-dense={tall ? undefined : ''}
      data-layer={item.kind}
      onClick={() => onOpen(item)}
      aria-label={name}
      title={name}
      className={`flex h-6 w-full min-w-0 items-center gap-1 rounded-md border bg-surface px-1.5 text-start text-[11px] leading-4 text-ink transition-colors hover:bg-ground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand ${item.kind === 'external' ? 'border-dashed' : ''} ${tall ? 'touch-wide:!h-11' : 'touch-wide:min-h-[28px]'} ${item.done ? 'opacity-60' : ''}`}
      style={{ borderColor: `${item.color}80` }}
    >
      <Mark item={item} />
      {time ? <span className="flex-none tabular-nums text-ink-2">{time}</span> : null}
      {word ? <span className="flex-none font-semibold" style={{ color: item.color }}>{word}</span> : null}
      <span dir="auto" className={`min-w-0 truncate font-medium ${item.done ? 'line-through' : ''}`}>{item.title}</span>
    </button>
  );
}

/** A timed item in Week / Day's hours: a light block with its time and title. */
export function LayerBlock({ item, timeZone, onOpen }: { item: LayerItem; timeZone: string; onOpen: (item: LayerItem) => void }) {
  const name = layerName(item, timeZone);
  return (
    <button
      type="button"
      data-layer={item.kind}
      onClick={() => onOpen(item)}
      aria-label={name}
      title={name}
      className={`flex h-full w-full min-w-0 flex-col overflow-hidden rounded-md border bg-surface px-1.5 py-0.5 text-start text-[11px] leading-4 text-ink hover:bg-ground focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${item.kind === 'external' ? 'border-dashed' : ''}`}
      style={{ borderColor: item.color, borderInlineStartWidth: 3 }}
    >
      <span className="flex min-w-0 items-center gap-1">
        <span className="flex-none tabular-nums text-ink-2">{layerTime(item, timeZone)}</span>
        <span dir="auto" className="min-w-0 truncate font-semibold">{item.title}</span>
      </span>
      {item.sub ? <span dir="auto" className="truncate text-ink-2">{item.sub}</span> : null}
    </button>
  );
}
