import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { meetingsApi, ACTION_STATUS_LABELS, type ActionItem, type ActionItemPatch, type ActionItemStatus, type AgendaItem, type Priority } from '../../api/meetings';
import { itemTopic } from '../../lib/meeting-table';
import type { DirectoryUser } from '../../api/users';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/auth-store';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { SearchableSelect } from '../ui/SearchableSelect';
import { ConfirmRemoveButton, Icon, LoadError, Section, SectionError, ShrunkSection, TaskNumber, WaitingMark, peopleOptions, userName } from './kit';
import { meetingFailure } from './meeting-actions';
import { actionStatusClass, isActionItemOverdue } from '../../lib/meetingFormat';
import { dueDayKey, todayKey } from '../../lib/due-date';
import { dayKeyIn, dayText } from '../../lib/i18n/day-words-l10n';
import { useDateSettings } from '../../lib/useDatePrefs';
import { TOUCH_TALL } from '../../lib/touch';
import type { WeekStart } from '../../lib/calendar';
import { PRIORITY_CLASS } from '../../lib/colour-classes';
import { DayPickerButton } from '../ui/DateTimeField';
import { DENSE_TEXT } from '../../lib/density-tokens';
import { OVERDUE_CLASS } from '../../lib/colour-classes';
import { newClientId, runOrQueue } from '../../lib/offline/task-actions';
import { actionItemAddAction, actionItemUpdateAction } from '../../lib/offline/meeting-actions';
import { msg, t as tx } from '../../lib/i18n';

const STATUSES: ActionItemStatus[] = ['OPEN', 'IN_PROGRESS', 'PENDING', 'COMPLETED', 'CANCELLED'];
const PRIORITIES: Priority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const PRIORITY_LABEL: Record<Priority, string> = { LOW: msg('Low'), NORMAL: msg('Normal'), HIGH: msg('High'), URGENT: msg('Urgent') };
/** An action item's status, in the language in force ("Open" the status, not the button). */
const statusLabel = (s: ActionItemStatus) => tx(ACTION_STATUS_LABELS[s], undefined, 'status');
// 1.23.8: an action item's priority in the one colour scheme (Urgent red · High orange · Normal blue-grey · Low grey).
const PRIORITY_TONE: Record<Priority, string> = { LOW: PRIORITY_CLASS.LOW.chip, NORMAL: PRIORITY_CLASS.NORMAL.chip, HIGH: PRIORITY_CLASS.HIGH.chip, URGENT: PRIORITY_CLASS.URGENT.chip };
/** A row's other chips (the due date, From a note, the task): the select chips' look. */
const CHIP = 'inline-flex min-h-7 max-w-full items-center gap-1 rounded-full px-2.5 text-xs font-medium compact:min-h-6';

// An item's controls wrap by the room the section really has (beside the side column on a laptop,
// full width on a tablet): owner + due date, then priority + status, side by side when both pairs fit.
// A fixed four-column row squeezed the owner to a letter at 768–1279px.
const PAIRS = 'flex flex-wrap gap-2';
const PAIR_A = 'flex min-w-0 flex-[1_1_21.5rem] flex-wrap gap-2';
const PAIR_B = 'flex min-w-0 flex-[1_1_15.5rem] flex-wrap gap-2';
const OWNER = 'min-w-0 flex-[1_1_12rem]';
const DATE = 'min-w-0 flex-[1_1_9rem]';
const PRIORITY = 'min-w-0 flex-[1_1_7rem]';

/** Follow-ups from the meeting: who owns each, by when, how urgent, where it stands — and its task. */
export function ActionItemsSection({
  meetingId,
  directory,
  canEdit,
  pollMs,
  timeZone,
  ended = false,
}: {
  meetingId: string;
  directory: DirectoryUser[];
  canEdit: boolean;
  pollMs: number | false;
  timeZone: string;
  /** The meeting is over: with no items the section shrinks to one line. */
  ended?: boolean;
}) {
  const qc = useQueryClient();
  const myId = useAuthStore((s) => s.user?.id);
  const { weekStart } = useDateSettings();
  const today = todayKey(timeZone);
  // Opened by hand from its one-line form (a finished meeting with none): the item box takes focus.
  const [opened, setOpened] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);

  const itemsQ = useQuery({ queryKey: ['meeting', meetingId, 'action-items'], queryFn: () => meetingsApi(apiClient).listActionItems(meetingId), enabled: !!meetingId, refetchInterval: pollMs });
  const items = Array.isArray(itemsQ.data) ? itemsQ.data : [];
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['meeting', meetingId, 'action-items'] });
    void qc.invalidateQueries({ queryKey: ['my-action-items'] });
    void qc.invalidateQueries({ queryKey: ['meetings'] });
  };
  const openCount = items.filter((i) => i.status !== 'COMPLETED' && i.status !== 'CANCELLED').length;
  // 1.23.0: each item's agenda topic — its own, else (an older item made from a note) its note's.
  const topicNames = useTopicNames(meetingId);

  const updateMut = useMutation({
    // Offline app: without a connection the change is kept on this device (runOrQueue), with the item as shown.
    mutationFn: ({ item, patch }: { item: ActionItem; patch: ActionItemPatch }) =>
      runOrQueue(actionItemUpdateAction(item.id, patch, () => meetingsApi(apiClient).updateActionItem(item.id, patch), item)),
    onSuccess: (r) => {
      if (r !== 'queued') refresh();
    },
    onError: (err) => setOpError(meetingFailure(err, tx('Couldn’t save the change to the action item.'))),
  });
  const removeMut = useMutation({
    mutationFn: (id: string) => meetingsApi(apiClient).removeActionItem(id),
    onSuccess: refresh,
    onError: (err) => setOpError(meetingFailure(err, tx('Couldn’t delete the action item.'))),
  });

  // A finished meeting with no action items: one line, until someone adds one.
  if (ended && !opened && itemsQ.isSuccess && items.length === 0) {
    return <ShrunkSection id="actions" title={tx('Action items')} empty={tx('No action items')} addLabel={tx('Add one')} onAdd={() => setOpened(true)} />;
  }

  return (
    <Section id="actions" title={tx('Action items')} count={items.length ? tx('{open} open of {total}', { open: openCount, total: items.length }) : undefined}>
      <SectionError message={opError} onDismiss={() => setOpError(null)} />
      {itemsQ.isLoading ? (
        // About two items' height (words, then their owner, date, priority and status).
        <div aria-hidden="true" className="flex flex-col gap-3">
          {[0, 1].map((i) => <div key={i} className="skeleton h-24 w-full" />)}
        </div>
      ) : itemsQ.isError ? (
        <LoadError what={tx('the action items')} onRetry={() => void itemsQ.refetch()} />
      ) : items.length === 0 ? (
        <p className="text-sm text-ink-2">{tx('No action items yet. Add them here, or turn an action note into a task.')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {items.map((item) => (
            <ActionItemRow
              key={item.id}
              item={item}
              directory={directory}
              timeZone={timeZone}
              today={today}
              weekStart={weekStart}
              canRemove={canEdit || item.createdById === myId}
              topic={topicNames.of(item)}
              onChange={(patch) => updateMut.mutate({ item, patch })}
              onRemove={() => removeMut.mutate(item.id)}
              removing={removeMut.isPending}
            />
          ))}
        </ul>
      )}

      <ActionItemAddForm meetingId={meetingId} directory={directory} timeZone={timeZone} autoFocus={opened} />
    </Section>
  );
}

/**
 * The meeting's agenda topics by id, as "1. Site progress", and the topic an item is under (its own,
 * else — read at display time — its source note's). The agenda and notes are the page's own queries.
 */
export function useTopicNames(meetingId: string) {
  const agendaQ = useQuery({ queryKey: ['meeting', meetingId, 'agenda'], queryFn: () => meetingsApi(apiClient).listAgenda(meetingId), enabled: !!meetingId });
  const notesQ = useQuery({ queryKey: ['meeting', meetingId, 'notes'], queryFn: () => meetingsApi(apiClient).listNotes(meetingId), enabled: !!meetingId });
  return useMemo(() => {
    const topics: AgendaItem[] = (Array.isArray(agendaQ.data) ? [...agendaQ.data] : []).sort((a, b) => a.position - b.position);
    const notes = new Map((Array.isArray(notesQ.data) ? notesQ.data : []).map((n) => [n.id, n]));
    const names = new Map(topics.map((t, i) => [t.id, `${i + 1}. ${t.title}`]));
    return {
      topics,
      notes,
      names,
      of: (item: ActionItem) => {
        const id = itemTopic(item, notes).id;
        return id ? (names.get(id) ?? null) : null;
      },
    };
  }, [agendaQ.data, notesQ.data]);
}

/**
 * Add an action item: what, owner, due date, priority — and (1.23.0) the agenda topic it belongs to,
 * when the meeting has any (none at first). Shared by the list and the Table view.
 */
export function ActionItemAddForm({ meetingId, directory, timeZone, autoFocus = false }: { meetingId: string; directory: DirectoryUser[]; timeZone: string; autoFocus?: boolean }) {
  const qc = useQueryClient();
  const { weekStart } = useDateSettings();
  const today = todayKey(timeZone);
  const { topics, names } = useTopicNames(meetingId);
  const [description, setDescription] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<Priority>('NORMAL');
  const [topicId, setTopicId] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  // A topic taken off the agenda since it was picked is no topic.
  const topic = topicId && topics.some((t) => t.id === topicId) ? topicId : '';

  // Offline app: the item's own id until the server gives it one, the same for every try of it (X-Client-Id).
  const [clientId, setClientId] = useState(newClientId);
  const addMut = useMutation({
    // A due date is a calendar day: send the picked day itself (stored as that day, UTC midnight).
    mutationFn: () => {
      const input = {
        description: description.trim(),
        assigneeId: assigneeId || null,
        dueDate: dueDate ? `${dueDate}T00:00:00.000Z` : null,
        priority,
        ...(topic ? { agendaItemId: topic } : {}),
      };
      return runOrQueue(actionItemAddAction(meetingId, input, clientId, () => meetingsApi(apiClient).addActionItem(meetingId, input, clientId)));
    },
    onSuccess: (r) => {
      setDescription('');
      setAssigneeId('');
      setDueDate('');
      setPriority('NORMAL');
      setAddError(null);
      setClientId(newClientId());
      // Kept on this device (offline): it shows already, marked "Waiting to send".
      if (r === 'queued') return;
      void qc.invalidateQueries({ queryKey: ['meeting', meetingId, 'action-items'] });
      void qc.invalidateQueries({ queryKey: ['my-action-items'] });
      void qc.invalidateQueries({ queryKey: ['meetings'] });
    },
    onError: (err) => setAddError(meetingFailure(err, tx('Couldn’t add the action item.'))),
  });

  function submitAdd(e: FormEvent) {
    e.preventDefault();
    setAddError(null);
    if (!description.trim()) {
      setAddError(tx('Describe the action item.'));
      return;
    }
    addMut.mutate();
  }

  return (
    <form onSubmit={submitAdd} className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
      <input aria-label={tx('New action item')} autoFocus={autoFocus} dir="auto" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tx('What needs to be done?')} className={fieldClass(!!addError)} />
      <div className={PAIRS}>
        <div className={PAIR_A}>
          <SearchableSelect ariaLabel={tx('Owner of the new item')} className={OWNER} placeholder={tx('Owner', undefined, 'action item')} options={peopleOptions(directory, tx('Unassigned'))} value={assigneeId} onChange={setAssigneeId} />
          {/* The site's own day picker and pickers beside the owner's (1.22): not the browser's boxes. */}
          <DayPickerButton
            ariaLabel={tx('Due date of the new item: {day}', { day: dueDate ? dayText(dueDate) : tx('No due date') })}
            value={dueDate}
            today={today}
            weekStart={weekStart}
            placeholder={tx('No due date')}
            clearLabel={tx('No due date')}
            onPick={(day) => setDueDate(day ?? '')}
            className={`flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-start text-sm outline-none transition-colors hover:border-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20 ${DATE}`}
          />
        </div>
        <div className={PAIR_B}>
          {topics.length ? (
            <SearchableSelect
              ariaLabel={tx('Topic of the new item')}
              className={OWNER}
              options={[{ value: '', label: tx('No topic') }, ...topics.map((t) => ({ value: t.id, label: names.get(t.id) ?? t.title }))]}
              value={topic}
              onChange={setTopicId}
            />
          ) : null}
          <SearchableSelect ariaLabel={tx('Priority of the new item')} className={PRIORITY} options={PRIORITIES.map((p) => ({ value: p, label: tx(PRIORITY_LABEL[p]) }))} value={priority} onChange={(v) => setPriority(v as Priority)} />
          <Button type="submit" size="sm" loading={addMut.isPending} className="flex-none">{tx('Add')}</Button>
        </div>
      </div>
      {addError ? <p role="alert" className="text-xs font-medium text-danger">{addError}</p> : null}
    </form>
  );
}

function ActionItemRow({
  item,
  directory,
  timeZone,
  today,
  weekStart,
  canRemove,
  onChange,
  onRemove,
  removing,
  topic = null,
}: {
  item: ActionItem;
  directory: DirectoryUser[];
  timeZone: string;
  today: string;
  weekStart: WeekStart;
  canRemove: boolean;
  /** 1.23.0: the agenda topic it is under ("1. Site progress"), or null. */
  topic?: string | null;
  onChange: (patch: ActionItemPatch) => void;
  onRemove: () => void;
  removing: boolean;
}) {
  const done = item.status === 'COMPLETED' || item.status === 'CANCELLED';
  const overdue = isActionItemOverdue(item, timeZone);
  const day = dueDayKey(item.dueDate, timeZone) ?? '';
  const owner = userName(directory, item.assigneeId);
  const d = item.description;
  // One line: the item, then a chip for each of its facts; a chip is clicked to change it (the same
  // rules and saving as before). Done items are struck through and quieter.
  return (
    // Compact rows (1.23.0, lib/density): a third less padding, the words a step smaller.
    <li className={`flex items-start gap-2 py-2 compact:py-1 ${done ? 'opacity-70' : ''}`}>
      {/* The item and its chips wrap together; the ✕ stays at the end of the first line. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5 compact:gap-y-1">
      <p className={`min-w-0 flex-[1_1_14rem] text-sm [overflow-wrap:anywhere] ${DENSE_TEXT} ${done ? 'text-ink-3 line-through' : 'text-ink'}`}><bdi>{d}</bdi>{item.offlinePending ? <> <WaitingMark /></> : null}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <SearchableSelect
          size="chip"
          ariaLabel={tx('Owner of {item}: {owner}', { item: d, owner: owner ?? tx('Unassigned') })}
          placeholder={tx('Unassigned')}
          options={peopleOptions(directory, tx('Unassigned'))}
          value={item.assigneeId ?? ''}
          onChange={(v) => onChange({ assigneeId: v || null })}
          chipClassName={owner ? 'bg-ground text-ink' : 'bg-ground text-ink-3'}
        />
        <DayPickerButton
          ariaLabel={overdue
            ? tx('Due date for {item}: {day}, overdue', { item: d, day: day ? dayText(day) : tx('No due date') })
            : tx('Due date for {item}: {day}', { item: d, day: day ? dayText(day) : tx('No due date') })}
          value={day}
          today={today}
          weekStart={weekStart}
          placeholder={tx('No due date')}
          clearLabel={tx('No due date')}
          onPick={(next) => onChange({ dueDate: next ? `${next}T00:00:00.000Z` : null })}
          className={`${CHIP} ${overdue ? `${OVERDUE_CLASS.chip} font-semibold` : day ? 'bg-ground text-ink' : 'bg-ground text-ink-3'}`}
        >
          {day ? dayText(day) : tx('No due date')}
          {overdue ? <span> {' '}{tx('· overdue')}</span> : null}
        </DayPickerButton>
        <SearchableSelect
          size="chip"
          ariaLabel={tx('Priority for {item}: {priority}', { item: d, priority: tx(PRIORITY_LABEL[item.priority]) })}
          options={PRIORITIES.map((p) => ({ value: p, label: tx(PRIORITY_LABEL[p]) }))}
          value={item.priority}
          onChange={(v) => onChange({ priority: v as Priority })}
          chipClassName={PRIORITY_TONE[item.priority]}
        />
        <SearchableSelect
          size="chip"
          ariaLabel={tx('Status for {item}: {status}', { item: d, status: statusLabel(item.status) })}
          options={STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
          value={item.status}
          onChange={(v) => onChange({ status: v as ActionItemStatus })}
          chipClassName={actionStatusClass(item.status)}
        />
        {topic ? (
          <span className={`${CHIP} bg-ground text-ink-2`} title={tx('Agenda topic')}>
            <span className="sr-only">{tx('Topic:')}{' '}</span>
            <bdi className="truncate">{topic}</bdi>
          </span>
        ) : null}
        {item.sourceNoteId ? <span className={`${CHIP} bg-ground text-ink-2`}>{tx('From a note')}</span> : null}
        {item.taskId ? (
          <Link to={`?task=${encodeURIComponent(item.taskId)}`} className={`group inline-flex min-h-7 items-center compact:min-h-6 gap-1 rounded-md px-1 text-xs font-medium text-ink-2 hover:text-brand ${TOUCH_TALL}`}>
            <span className="text-success">{Icon.task}</span>
            <TaskNumber value={item.taskKey} />
            <span className="sr-only"> {' '}{tx('— open the linked task')}</span>
          </Link>
        ) : null}
      </div>
      {item.copiedFrom ? (
        // QA 1.28: an item copied by Import from Previous MOM says which earlier meeting it came from.
        <p className="basis-full text-xs text-ink-2">
          {tx('Copied from:')}{' '}
          <Link to={`/meetings/${encodeURIComponent(item.copiedFrom.meetingId)}`} dir="auto" className="font-medium text-brand underline-offset-2 hover:underline [overflow-wrap:anywhere]">
            {tx('{title}, {day}', { title: item.copiedFrom.title, day: dayText(dayKeyIn(new Date(item.copiedFrom.startAt), timeZone)) })}
          </Link>
        </p>
      ) : null}
      </div>
      {canRemove ? <ConfirmRemoveButton label={tx('Remove {name}', { name: d })} onConfirm={onRemove} disabled={removing} /> : null}
    </li>
  );
}
