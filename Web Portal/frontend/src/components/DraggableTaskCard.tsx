import { useId, type KeyboardEvent } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { TaskCard, waitingDescribedBy, type TaskCardTask } from './TaskCard';

/**
 * A sortable Kanban card: draggable across columns AND reorderable within its column
 * (via @dnd-kit/sortable). The lifted card is dimmed here while a DragOverlay renders the
 * floating copy at the board level (so it isn't clipped by the column's overflow).
 *
 * This wrapper is the card's single tab stop: Enter opens the task, Space picks it up for a
 * keyboard move (arrow keys, Space or Enter to drop, Escape to cancel). How to do that is read when it
 * gets focus (dnd-kit's aria-describedby, the board's instructions).
 *
 * `disabled` (1.22.3 review: a read-only board — an archived or completed project's): the card
 * doesn't move; it is a button that opens its task. 12 Dec 2026: it says why it can't be moved when it
 * gets focus (`lockedHintId`) and when Space is pressed on it (`onLockedKey`), instead of being picked up.
 */
export function DraggableTaskCard({
  task,
  onClick,
  timeZone,
  menuSpace,
  disabled = false,
  lockedHintId,
  onLockedKey,
}: {
  task: TaskCardTask;
  onClick?: () => void;
  timeZone?: string;
  menuSpace?: boolean | 'both';
  disabled?: boolean;
  lockedHintId?: string;
  onLockedKey?: () => void;
}) {
  const sortable = useSortable({ id: task.key, disabled });
  const { listeners, setNodeRef, transform, transition, isDragging } = sortable;
  // Still dragged: dnd-kit's own (role, tab stop, "sortable", how to pick it up). Read-only: a plain button.
  const base = disabled ? { role: 'button', tabIndex: 0, ...(lockedHintId ? { 'aria-describedby': lockedHintId } : {}) } : sortable.attributes;
  // Task dependencies (review, 18 Dec): the card is described by its "Waiting on" badge and list too (no button inside it).
  const waitingId = useId();
  const waiting = waitingDescribedBy(task, waitingId);
  const describedBy = [(base as { 'aria-describedby'?: string })['aria-describedby'], waiting].filter(Boolean).join(' ') || undefined;
  const attributes = { ...base, 'aria-describedby': describedBy };
  const style: React.CSSProperties = {
    cursor: disabled ? 'pointer' : 'grab',
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    transition,
    opacity: isDragging ? 0.4 : 1,
    zIndex: isDragging ? 10 : undefined,
    // Let a quick swipe scroll the board; a press-and-hold (TouchSensor delay) starts the drag.
    touchAction: 'manipulation',
  };
  const { onKeyDown: dndKeyDown, ...restListeners } = (listeners ?? {}) as { onKeyDown?: (e: KeyboardEvent) => void } & Record<string, unknown>;
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...restListeners}
      aria-label={`${task.key}: ${task.title}`}
      data-card-key={task.key}
      // The place it was picked up from stays outlined (the lifted copy, ringed, moves with the keys or the pointer).
      {...(isDragging ? { 'data-picked-up': 'true' } : {})}
      className={`rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-ground ${isDragging ? 'outline-dashed outline-2 outline-offset-2 outline-brand/70' : ''}`}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isDragging) {
          e.preventDefault();
          onClick?.();
          return;
        }
        if (disabled && (e.code === 'Space' || e.key === ' ')) {
          e.preventDefault();
          onLockedKey?.();
          return;
        }
        dndKeyDown?.(e);
      }}
    >
      <TaskCard task={task} onClick={onClick} timeZone={timeZone} interactive={false} menuSpace={menuSpace} waitingId={waitingId} />
    </div>
  );
}
