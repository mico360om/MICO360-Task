import { Link } from 'react-router-dom';
import { ACTION_STATUS_LABELS, type ActionItemStatus } from '../../../api/meetings';
import type { CarriedItem } from '../../../api/meeting-series';
import { SearchableSelect } from '../../ui/SearchableSelect';
import { actionStatusClass } from '../../../lib/meetingFormat';
import { dueDayKey } from '../../../lib/due-date';
import { dayText } from '../../../lib/day-words';
import { seriesDay } from '../../../lib/meeting-series';
import { TOUCH_TALL } from '../../../lib/touch';
import { Icon, TaskNumber } from '../kit';
import { DENSE_TEXT } from '../../../lib/density-tokens';
import { OVERDUE_CLASS } from '../../../lib/colour-classes';
import { NEEDS_INTERNET, useNeedsInternet } from '../../../lib/offline/online-only';

const STATUSES: ActionItemStatus[] = ['OPEN', 'IN_PROGRESS', 'PENDING', 'COMPLETED', 'CANCELLED'];
const CHIP = 'inline-flex min-h-7 max-w-full items-center gap-1 rounded-full px-2.5 text-xs font-medium';

/**
 * Open action items of a series' meetings — the same items as on their own meetings: what, the
 * meeting each came from ("from 3 Nov"), who owns it, when it is due and where it stands. With
 * `onStatus` the status is a chip to change (it changes everywhere); otherwise it is read-only.
 */
export function CarriedItems({
  items,
  timeZone,
  onStatus,
  busy = false,
  now = new Date(),
}: {
  items: CarriedItem[];
  timeZone: string;
  onStatus?: (item: CarriedItem, status: ActionItemStatus) => void;
  busy?: boolean;
  now?: Date;
}) {
  const offline = useNeedsInternet();
  return (
    <ul className="flex flex-col divide-y divide-line">
      {items.map((item) => {
        const day = dueDayKey(item.dueDate, timeZone);
        const from = seriesDay(item.meeting.startAt, timeZone, now);
        const d = item.description;
        return (
          // Compact rows (1.23.0, lib/density): less room around each item, its words a step smaller.
          <li key={item.id} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 py-2 compact:gap-y-1 compact:py-1">
            <p className={`min-w-0 flex-[1_1_14rem] text-sm text-ink [overflow-wrap:anywhere] ${DENSE_TEXT}`}>
              <bdi>{d}</bdi>
            </p>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Link
                to={`/meetings/${encodeURIComponent(item.meeting.id)}`}
                title={item.meeting.title}
                aria-label={`from ${from}: ${item.meeting.title}`}
                className={`${CHIP} bg-ground text-ink-2 hover:text-brand ${TOUCH_TALL}`}
              >
                from {from}
              </Link>
              <span className={`${CHIP} bg-ground ${item.assigneeName ? 'text-ink' : 'text-ink-3'}`}>
                <span className="sr-only">Owner: </span>
                <bdi className="truncate">{item.assigneeName ?? 'Unassigned'}</bdi>
              </span>
              <span className={`${CHIP} ${item.overdue ? `${OVERDUE_CLASS.chip} font-semibold` : day ? 'bg-ground text-ink' : 'bg-ground text-ink-3'}`}>
                {day ? <>Due {dayText(day)}</> : 'No due date'}
                {item.overdue ? <span> · overdue</span> : null}
              </span>
              {onStatus && offline ? (
                // Offline app (Task 15): the carried status changes everywhere at once — it needs the server.
                <span title={NEEDS_INTERNET} data-needs-internet data-carried-offline className="inline-flex">
                  <SearchableSelect
                    size="chip"
                    ariaLabel={`Status for ${d}: ${ACTION_STATUS_LABELS[item.status]} (${NEEDS_INTERNET})`}
                    options={STATUSES.map((s) => ({ value: s, label: ACTION_STATUS_LABELS[s] }))}
                    value={item.status}
                    disabled
                    onChange={() => {}}
                    chipClassName={actionStatusClass(item.status)}
                  />
                </span>
              ) : onStatus ? (
                <SearchableSelect
                  size="chip"
                  ariaLabel={`Status for ${d}: ${ACTION_STATUS_LABELS[item.status]}`}
                  options={STATUSES.map((s) => ({ value: s, label: ACTION_STATUS_LABELS[s] }))}
                  value={item.status}
                  disabled={busy}
                  onChange={(v) => onStatus(item, v as ActionItemStatus)}
                  chipClassName={actionStatusClass(item.status)}
                />
              ) : (
                <span className={`${CHIP} ${actionStatusClass(item.status)}`}>{ACTION_STATUS_LABELS[item.status]}</span>
              )}
              {item.taskId ? (
                <Link to={`?task=${encodeURIComponent(item.taskId)}`} className={`group inline-flex min-h-7 items-center gap-1 rounded-md px-1 text-xs font-medium text-ink-2 hover:text-brand ${TOUCH_TALL}`}>
                  <span className="text-success">{Icon.task}</span>
                  <TaskNumber value={item.taskKey} />
                  <span className="sr-only"> — open the linked task</span>
                </Link>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
