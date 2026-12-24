import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { ApiNotification } from '../../api/notifications';
import { clockText } from '../../lib/i18n/day-words-l10n';
import { plural, t } from '../../lib/i18n';
import { NotificationKindIcon } from './NotificationKindIcon';
import { ICON_BUTTON, ROW, UnreadEdge } from './NotificationRow';

export interface PhoneNoticesFoldProps {
  /** The run, newest first (two or more). */
  rows: ApiNotification[];
  timeZone: string;
  open: boolean;
  onToggle: () => void;
  selectable: boolean;
  selectedCount: number;
  onToggleSelect: () => void;
  onMarkRead: () => void;
  onRemove: () => void;
  /** The notices themselves, drawn while it is open. */
  children: ReactNode;
}

/**
 * Redesign (24 Dec 2026): a run of "SMS phone is offline / back online" notices as one row — how many, the newest one's
 * words, from when to when — that opens to show each. Its tick, Mark read and Remove act on all of them.
 */
export function PhoneNoticesFold({ rows, timeZone, open, onToggle, selectable, selectedCount, onToggleSelect, onMarkRead, onRemove, children }: PhoneNoticesFoldProps) {
  const listId = useId();
  const newest = rows[0]!;
  const unread = rows.filter((n) => !n.readAt).length;
  const words = plural(rows.length, { one: '{count} SMS phone notice', other: '{count} SMS phone notices' });
  const from = clockText(rows[rows.length - 1]!.createdAt, timeZone);
  const to = clockText(newest.createdAt, timeZone);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = selectedCount > 0 && selectedCount < rows.length;
  }, [selectedCount, rows.length]);
  return (
    <li data-notification-fold={rows.map((n) => n.id).join(' ')}>
      <div className={`${ROW} ${selectedCount === rows.length ? 'bg-brand/5' : ''}`}>
        {unread ? <UnreadEdge /> : null}
        {selectable ? (
          <label className="-m-1 grid h-10 w-8 flex-none cursor-pointer place-items-center compact:h-8 touch-wide:h-11 touch-wide:w-11">
            <input ref={box} type="checkbox" aria-label={t('Select: {title}', { title: words })} checked={selectedCount === rows.length} onChange={onToggleSelect} className="h-4 w-4 cursor-pointer accent-brand" />
          </label>
        ) : null}
        <NotificationKindIcon type={newest.type} />
        <button type="button" data-open-fold aria-expanded={open} aria-controls={open ? listId : undefined} onClick={onToggle} className="flex min-w-0 flex-1 items-start gap-2 rounded text-start touch-wide:!min-h-11">
          <span className="min-w-0">
            <span className={`block text-sm ${unread ? 'font-medium text-ink' : 'text-ink-2'}`}>
              {words}
              {unread ? <span className="ms-2 inline-block rounded-full bg-brand/10 px-1.5 text-[11px] font-semibold text-brand">{plural(unread, { one: '{count} unread', other: '{count} unread' })}</span> : null}
            </span>
            <span className="mt-0.5 block text-xs text-ink-2 [overflow-wrap:anywhere]">
              {t('Latest:')} <bdi>{newest.title}</bdi>
            </span>
          </span>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`mt-0.5 flex-none text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <div className="flex flex-none items-center gap-0.5 self-start [@container(min-width:60rem)]:self-center">
          <span className="me-1 whitespace-nowrap text-xs tabular-nums text-ink-2">{from === to ? to : <><bdi>{from}</bdi>–<bdi>{to}</bdi></>}</span>
          {unread ? (
            <button type="button" onClick={onMarkRead} aria-label={t('Mark read: {title}', { title: words })} title={t('Mark read')} className={ICON_BUTTON}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
            </button>
          ) : null}
          <button type="button" onClick={onRemove} aria-label={t('Remove: {title}', { title: words })} title={t('Remove')} className={`${ICON_BUTTON} hover:text-danger`}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
      </div>
      {open ? (
        <ul id={listId} aria-label={words} className="divide-y divide-line border-t border-line bg-ground/40 sm:ps-8">
          {children}
        </ul>
      ) : null}
    </li>
  );
}
