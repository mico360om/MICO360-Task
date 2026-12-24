import { useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { meetingsApi, ACTION_STATUS_LABELS, type ActionItem, type ActionItemStatus } from '../api/meetings';
import { apiClient } from '../api/client';
import { ApiError } from '../lib/api-client';
import { PageHeader } from '../components/ui/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { SEARCH_WIDTH } from '../lib/wide-row';
import { fieldClass } from '../components/ui/Field';
import { PriorityBadge } from '../components/ui/PriorityBadge';
import { SearchIcon as SearchGlyph } from '../components/chat/icons';
import { actionStatusClass, formatDueDate, isActionItemOverdue } from '../lib/meetingFormat';
import { groupActionItems, matchesActionItem } from '../lib/action-item-groups';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { Icon } from '../components/meeting/kit';
import { TOUCH_TALL } from '../lib/touch';
import { TaskKeyButton } from '../components/TaskKey';
import { useOpenTask } from '../lib/useOpenTask';
import { DENSE_TEXT } from '../lib/density-tokens';
import { OVERDUE_CLASS } from '../lib/colour-classes';
import { runOrQueue } from '../lib/offline/task-actions';
import { actionItemUpdateAction } from '../lib/offline/meeting-actions';
import { WaitingMark } from '../components/meeting/kit';
import { plural, t } from '../lib/i18n';

/**
 * A row: one column on a phone (the words, where it came from, the status picker under them); the
 * picker beside them from 40em; and on a laptop, columns — item, meeting, due, status. Redesign (24 Dec
 * 2026): the item and its meeting share the width half and half, so the meeting starts near the words it
 * belongs to on any screen and its name has room; a longer one takes a second line instead of being cut.
 */
const ROW = 'grid grid-cols-1 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center sm:gap-x-4 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,1fr)_10rem_10rem] lg:gap-x-6';

const ACTION_STATUSES: ActionItemStatus[] = ['OPEN', 'IN_PROGRESS', 'PENDING', 'COMPLETED', 'CANCELLED'];
type Scope = 'open' | 'all';

export function MyActionItemsPage() {
  const qc = useQueryClient();
  const timeZone = useCompanyTimeZone();
  const [scope, setScope] = useState<Scope>('open');
  const groupsId = useId();
  const [statusError, setStatusError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const openTask = useOpenTask();

  const itemsQ = useQuery({
    queryKey: ['my-action-items', scope],
    queryFn: () => meetingsApi(apiClient).listMyActionItems({ openOnly: scope === 'open' }),
  });
  const meetingsQ = useQuery({ queryKey: ['meetings', 'all'], queryFn: () => meetingsApi(apiClient).list() });

  const meetingTitle = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of Array.isArray(meetingsQ.data) ? meetingsQ.data : []) map.set(m.id, m.title);
    return map;
  }, [meetingsQ.data]);

  const statusMut = useMutation({
    // Offline app: without a connection the status is kept on this device (runOrQueue), with the item as shown.
    mutationFn: ({ item, status }: { item: ActionItem; status: ActionItemStatus }) =>
      runOrQueue(actionItemUpdateAction(item.id, { status }, () => meetingsApi(apiClient).updateActionItem(item.id, { status }), item)),
    onSuccess: (r) => {
      setStatusError(null);
      if (r !== 'queued') void qc.invalidateQueries({ queryKey: ['my-action-items'] });
    },
    onError: (err) =>
      setStatusError(
        err instanceof ApiError && err.status === 403
          ? t('Couldn’t change the status — you don’t have permission to update that action item.')
          : t('Couldn’t change the status. Please try again.'),
      ),
  });

  const items = Array.isArray(itemsQ.data) ? itemsQ.data : [];
  // Overdue by calendar day in the company time zone: an item due today is not overdue yet.
  const overdue = items.filter((i) => isActionItemOverdue(i, timeZone)).length;
  const nameOfMeeting = (i: ActionItem) => (i.meetingId ? meetingTitle.get(i.meetingId) ?? null : null);
  const shown = items.filter((i) => matchesActionItem(i, nameOfMeeting(i), search));
  const groups = groupActionItems(shown, timeZone);

  return (
    <div>
      <PageHeader
        eyebrow={t('Workspace')}
        title={t('My Action Items')}
        subtitle={t('Everything assigned to you across meetings — with due dates and status in one place.')}
        actions={
          <div className="inline-flex rounded-lg border border-line bg-surface p-0.5">
            {(['open', 'all'] as Scope[]).map((s) => (
              <button key={s} type="button" onClick={() => setScope(s)} aria-pressed={scope === s} className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${TOUCH_TALL} ${scope === s ? 'bg-brand-gradient text-white shadow-sm' : 'text-ink-2 hover:text-ink'}`}>
                {s === 'open' ? t('Open', undefined, 'status') : t('All')}
              </button>
            ))}
          </div>
        }
      />

      {statusError ? (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          <span>{statusError}</span>
          <button onClick={() => setStatusError(null)} aria-label={t('Dismiss')} className="shrink-0 opacity-80 hover:opacity-100">✕</button>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className={`relative block ${SEARCH_WIDTH}`}>
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-3 grid place-items-center text-ink-3"><SearchGlyph /></span>
            <input
              type="search"
              data-page-search
              aria-label={t('Search your action items')}
              placeholder={t('Search items or meetings')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${fieldClass(false)} w-full ps-9`}
            />
          </label>
          <p className="text-sm text-ink-2" role="status">
            {search.trim()
              ? t('{count} of {total} shown', { count: shown.length, total: items.length })
              : plural(items.length, { one: '{count} action item', other: '{count} action items' })}
          </p>
          {overdue > 0 ? (
            <p className={`rounded-full px-3 py-1 text-sm font-medium ${OVERDUE_CLASS.chip}`}>
              {plural(overdue, { one: '{count} action item overdue.', other: '{count} action items overdue.' })}
            </p>
          ) : null}
        </div>
      ) : null}

      {itemsQ.isLoading ? (
        <div className="grid gap-2">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="card h-16 p-4"><div className="skeleton h-4 w-64" /></div>)}</div>
      ) : itemsQ.isError ? (
        <div className="card card-pad">
          <p role="alert" className="text-sm text-danger">
            {t('Couldn’t load your action items.')}{' '}
            <button type="button" onClick={() => void itemsQ.refetch()} className="font-semibold underline">{t('Retry')}</button>
          </p>
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title={t('Nothing on your plate')}
          description={scope === 'open'
            ? t('You have no open action items. An action item shows up here when it’s assigned to you in a meeting.')
            : t('No action items are assigned to you yet. An action item shows up here when it’s assigned to you in a meeting.')}
          action={
            <Link to="/meetings" className={`inline-flex items-center rounded-xl border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}>
              {t('Go to Meetings')}</Link>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState
          title={t('No action items match')}
          description={t('Nothing here has “{search}” in its words, its task number or its meeting.', { search: search.trim() })}
          action={<button type="button" onClick={() => setSearch('')} className={`inline-flex items-center rounded-xl border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}>{t('Clear the search')}</button>}
        />
      ) : (
        <div className="card overflow-hidden">
          {/* The column names, for the eye; each row's link and picker carry their own names. */}
          <div aria-hidden="true" className={`${ROW} hidden border-b border-line py-2.5 text-xs font-semibold uppercase tracking-wide text-ink-2 lg:grid`}>
            <span>{t('Action item')}</span>
            <span>{t('Meeting')}</span>
            <span>{t('Due')}</span>
            <span>{t('Status')}</span>
          </div>
          {groups.map((g) => (
            <section key={g.id} aria-labelledby={`${groupsId}-${g.id}`} data-action-group={g.id} className="border-b border-line last:border-b-0">
              <h2 id={`${groupsId}-${g.id}`} className="flex items-center gap-2 bg-ground/60 px-4 py-2 text-xs font-semibold text-ink-2">
                <span className={g.id === 'overdue' ? OVERDUE_CLASS.text : undefined}>{t(g.label)}</span>{' '}
                <span className={`rounded-full px-1.5 py-0.5 text-[11px] ${g.id === 'overdue' ? OVERDUE_CLASS.chip : 'bg-surface text-ink-2'}`}>{g.items.length}</span>
              </h2>
              <ul aria-labelledby={`${groupsId}-${g.id}`} className="divide-y divide-line">
                {g.items.map((item) => (
                  <ActionRow
                    key={item.id}
                    item={item}
                    overdue={g.id === 'overdue'}
                    timeZone={timeZone}
                    meetingName={nameOfMeeting(item)}
                    onStatus={(status) => statusMut.mutate({ item, status })}
                    onOpenTask={openTask}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function ActionRow({
  item,
  overdue,
  timeZone,
  meetingName,
  onStatus,
  onOpenTask,
}: {
  item: ActionItem;
  overdue: boolean;
  timeZone: string;
  meetingName: string | null;
  onStatus: (s: ActionItemStatus) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const done = item.status === 'COMPLETED' || item.status === 'CANCELLED';
  return (
    // Compact rows (1.23.0, lib/density): a third less padding, the words a step smaller.
    <li className={`${ROW} compact:gap-y-1 compact:py-2`}>
      {/* bdi: an Arabic description reads right-to-left but stays on the row's side. 1.22.3: the linked
          task's number first, as the chip that opens the task in the panel. */}
      <p className={`min-w-0 text-sm font-medium [overflow-wrap:anywhere] ${DENSE_TEXT} ${done ? 'text-ink-3 line-through' : 'text-ink'}`}>
        {item.taskId && item.taskKey ? <span className="me-1.5 inline-block align-middle"><TaskKeyButton value={item.taskKey} title={item.description} onClick={() => onOpenTask(item.taskId!)} /></span> : null}
        <bdi>{item.description}</bdi>
        {!done && (item.priority === 'HIGH' || item.priority === 'URGENT') ? <span className="ms-2 inline-block align-middle"><PriorityBadge priority={item.priority} /></span> : null}
        {item.offlinePending ? <> <WaitingMark /></> : null}
      </p>
      {/* Where it came from and when it's due: one line under the words; their own columns on a laptop. */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:col-start-1 sm:row-start-2 lg:contents">
        {item.meetingId ? (
          <Link to={`/meetings/${item.meetingId}`} title={meetingName ?? undefined} className="tap inline-flex min-w-0 max-w-full items-center gap-1.5 text-ink-2 hover:text-brand lg:text-sm">
            <span className="flex-none text-ink-3">{Icon.calendar}</span>
            <span className="min-w-0 line-clamp-2"><bdi>{meetingName ?? t('meeting')}</bdi></span>
          </Link>
        ) : (
          <span className="text-ink-3 lg:text-sm">{t('Not from a meeting')}</span>
        )}
        <span className={`whitespace-nowrap lg:text-sm ${overdue ? `font-medium ${OVERDUE_CLASS.text}` : item.dueDate ? 'text-ink-2' : 'text-ink-3'}`}>
          {item.dueDate
            ? overdue
              ? t('Due {date} · overdue', { date: formatDueDate(item.dueDate, timeZone) })
              : t('Due {date}', { date: formatDueDate(item.dueDate, timeZone) })
            : t('No due date')}
        </span>
      </div>
      <select
        aria-label={t('Status for {item}', { item: item.description })}
        value={item.status}
        onChange={(e) => onStatus(e.target.value as ActionItemStatus)}
        className={`w-full cursor-pointer rounded-lg border border-transparent px-3 py-1.5 text-sm font-semibold outline-none transition-colors hover:border-current focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-1 focus-visible:ring-offset-surface phone:min-h-11 touch-wide:min-h-11 ${actionStatusClass(item.status)} sm:col-start-2 sm:row-span-2 sm:row-start-1 lg:col-start-auto lg:row-span-1 lg:row-start-auto`}
      >
        {ACTION_STATUSES.map((s) => <option key={s} value={s} className="bg-surface font-normal text-ink">{t(ACTION_STATUS_LABELS[s], undefined, 'status')}</option>)}
      </select>
    </li>
  );
}
