import { useState } from 'react';
import type { ApiNotification } from '../../api/notifications';
import { clockText } from '../../lib/i18n/day-words-l10n';
import { TOUCH_SQUARE, TOUCH_TALL } from '../../lib/touch';
import { ProjectAvatar } from '../ProjectAvatar';
import { NotificationKindIcon, notificationKindLook } from './NotificationKindIcon';
import { TaskKey, bodyWithoutKey } from '../TaskKey';
import { DENSE_TEXT } from '../../lib/density-tokens';
import { t } from '../../lib/i18n';

export interface NotificationRowProps {
  n: ApiNotification;
  timeZone: string;
  /** Tick boxes shown (always on a wide screen; after "Select" on a phone). */
  selectable: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onOpen: () => void;
  onToggleRead: () => void;
  onRemove: () => void;
}

/** Speed & ease of use (Dec 2026): a notice longer than this many lines (the daily digest) shows its first lines and "Show all". */
const LONG_LINES = 4;
const FIRST_LINES = 3;

export const ICON_BUTTON = `grid h-8 w-8 place-items-center rounded-lg text-ink-3 transition-colors compact:h-7 compact:w-7 hover:bg-ground hover:text-ink focus-visible:text-ink ${TOUCH_SQUARE}`;

/** A row in the day's card: the same boxes, icon and paddings for a notice and for a fold of phone notices. */
/** Words that wrap keep the page's side, whichever way they read (an English title in the Arabic page: right). */
const PAGE_SIDE = 'text-left rtl:text-right';

export const ROW = 'relative flex items-start gap-2.5 p-2.5 transition-colors hover:bg-ground/50 sm:gap-3 sm:px-4 sm:py-3 compact:gap-2 compact:py-2';

/** The brand edge of an unread row: drawn over it, so read and unread rows line up. */
export const UnreadEdge = () => <span aria-hidden="true" data-unread-edge className="absolute inset-y-0 start-0 w-1 bg-brand" />;

/**
 * One notification on the Notifications page: tick box, its kind's icon, title, details and project
 * (opening what it is about), its time ("09:05"; the day is the group's heading), and Mark read /
 * Mark unread and Remove. Unread rows keep the brand edge and a stronger title, as in the bell.
 * Redesign (24 Dec 2026): on a wide list the project has its own column between the words and the time, so
 * the times, the projects and the buttons line up from row to row.
 */
export function NotificationRow({ n, timeZone, selectable, selected, onToggleSelect, onOpen, onToggleRead, onRemove }: NotificationRowProps) {
  const read = !!n.readAt;
  const kind = notificationKindLook(n.type);
  const time = clockText(n.createdAt, timeZone);
  const fullBody = bodyWithoutKey(n.body, n.taskKey);
  const lines = fullBody ? fullBody.split('\n') : [];
  const long = lines.length > LONG_LINES;
  const [open, setOpen] = useState(false);
  const body = long && !open ? lines.slice(0, FIRST_LINES).join('\n') : fullBody;
  const hidden = lines.length - FIRST_LINES;
  return (
    <li
      data-notification-id={n.id}
      // Compact rows (1.23.0, lib/density): a third less padding, the title a step smaller.
      className={`${ROW} ${selected ? 'bg-brand/5' : ''}`}
    >
      {read ? null : <UnreadEdge />}
      {selectable ? (
        <label className="-m-1 grid h-10 w-8 flex-none cursor-pointer place-items-center compact:h-8 touch-wide:h-11 touch-wide:w-11">
          <input type="checkbox" aria-label={t('Select: {title}', { title: n.title })} checked={selected} onChange={onToggleSelect} className="h-4 w-4 cursor-pointer accent-brand" />
        </label>
      ) : null}
      <NotificationKindIcon type={n.type} />
      {/* data-open: where the keyboard goes when a neighbouring row is removed. */}
      <div className="min-w-0 flex-1">
      <button type="button" data-open onClick={onOpen} className={`block w-full min-w-0 rounded text-start touch-wide:!min-h-11 [@container(min-width:60rem)]:grid [@container(min-width:60rem)]:grid-cols-[minmax(0,3fr)_minmax(0,1fr)] [@container(min-width:60rem)]:items-center [@container(min-width:60rem)]:gap-x-6`}>
        <span className="block min-w-0">
        <span className="sr-only">{t('{kind}:', { kind: kind.name })} </span>
        <span dir="auto" className={`block w-fit max-w-full text-sm ${PAGE_SIDE} ${DENSE_TEXT} ${read ? 'text-ink-2' : 'font-medium text-ink'}`}>{n.title}</span>
        {/* 1.22.3: the task's number now, as the chip; the words then skip the number they start with. */}
        {n.taskKey ? (
          <span className="mt-0.5 flex min-w-0 items-baseline gap-1.5">
            <TaskKey value={n.taskKey} dense="compact" />
            {body ? <span dir="auto" className={`min-w-0 whitespace-pre-line text-xs text-ink-2 [overflow-wrap:anywhere] ${PAGE_SIDE}`}>{body}</span> : null}
          </span>
        ) : body ? (
          <span dir="auto" className={`mt-0.5 block w-fit max-w-full whitespace-pre-line text-xs text-ink-2 [overflow-wrap:anywhere] ${PAGE_SIDE}`}>{body}</span>
        ) : null}
        </span>
        {n.project ? (
          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-ink-2 compact:mt-0.5 [@container(min-width:60rem)]:mt-0">
            <ProjectAvatar project={n.project} size="xs" />
            <bdi className="truncate">{n.project.name}</bdi>
          </span>
        ) : null}
      </button>
      {long ? (
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
          {open ? null : <span className="text-ink-3">{t('and {count} more', { count: hidden })}</span>}
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`min-h-6 font-semibold text-brand hover:underline ${TOUCH_TALL}`}>
            {open ? t('Show less') : t('Show all')}
          </button>
        </span>
      ) : null}
      </div>
      <div className="flex flex-none items-center gap-0.5 self-start [@container(min-width:60rem)]:self-center">
        {time ? <time dateTime={n.createdAt} className="me-1 text-xs tabular-nums text-ink-2">{time}</time> : null}
        <button type="button" onClick={onToggleRead} aria-label={read ? t('Mark unread: {title}', { title: n.title }) : t('Mark read: {title}', { title: n.title })} title={read ? t('Mark unread') : t('Mark read')} className={ICON_BUTTON}>
          {read ? (
            // Unread again: the unread dot.
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="5" fill="currentColor" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
          )}
        </button>
        <button type="button" onClick={onRemove} aria-label={t('Remove: {title}', { title: n.title })} title={t('Remove')} className={`${ICON_BUTTON} hover:text-danger`}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>
    </li>
  );
}
