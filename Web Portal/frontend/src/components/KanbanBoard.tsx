import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
  type Over,
} from '@dnd-kit/core';
import { KanbanColumn, type BoardSelect, type CardStar, type KanbanColumnData } from './KanbanColumn';
import type { CardMenuItem } from './board/CardMenu';
import { TaskCard } from './TaskCard';
import { dropIndex, afterLastShown } from '../lib/board';
import { BOARD_PAGE, nextShown, shownCards } from '../lib/board-paging';
import { boardCollisionDetection, boardKeyboardCoordinates } from '../lib/board-collision';
import { BOARD_INSTRUCTIONS, DEFAULT_LOCKED_REASON, cancelledText, cantMoveHint, cantMoveText, droppedText, keepsOrderText, movedText, pickedUpText, spotOf, type BoardSpot } from '../lib/board-announce';
import { MoveToColumnDialog } from './board/MoveToColumnDialog';
import { t } from '../lib/i18n';
import { columnName } from '../lib/column-words';

export interface KanbanBoardProps {
  columns: KanbanColumnData[];
  onTaskClick?: (taskKey: string) => void;
  /**
   * Move a task to a different column, at `toIndex` (where it was dropped) in that column. Without it
   * and onReorder (1.22.3 review: a read-only board), cards don't drag at all — they only open.
   */
  onMove?: (taskKey: string, toColumnId: string, toIndex: number) => void;
  /** Re-sequence a column's tasks (intra-column reorder), given the new key order. */
  onReorder?: (columnId: string, orderedKeys: string[]) => void;
  /** Company time zone, for the cards' overdue rule. */
  timeZone?: string;
  /** Start a new task in a column (its "+" and its empty box); without it the board is read-only. */
  onAddTask?: (columnId: string) => void;
  /** Each card's "⋯" menu, by task key (e.g. "Move to another project…"). */
  cardMenu?: (taskKey: string) => CardMenuItem[] | null;
  /** Starred items: each card's task, for the star beside it (none: no stars). */
  starOf?: (taskKey: string) => CardStar | null;
  /** The board fills the height it is given and each column scrolls by itself (see BOARD_FIT_QUERY in lib/board). */
  fit?: boolean;
  /** Bulk changes' Select mode: a box on each card and each column's header (the cards don't drag meanwhile). */
  select?: BoardSelect;
  /**
   * Why the cards can't be moved (a read-only board: an archived or completed project, Select mode): said when a
   * card gets focus and when Space is pressed on it, instead of picking it up.
   */
  lockedReason?: string;
  /** Board speed (18 Dec 2026): the cards a column draws before "Show more" (default 50). */
  pageSize?: number;
}

/**
 * Keyboard dragging: Space picks a card up, arrows move it (across columns too), Space or Enter drops it,
 * Escape cancels. Enter on a card at rest is left free to open the task (the card is its only tab stop).
 */
const KEYBOARD_CODES = { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] };

/** Is the lifted card's middle below the middle of what it is over (it lands after that card)? */
function isBelow(active: Active, over: Over): boolean {
  const r = active.rect.current.translated;
  return !!r && r.top + r.height / 2 > over.rect.top + over.rect.height / 2;
}

/**
 * Kanban board with drag-and-drop (T7.1/T7.3) via @dnd-kit/sortable: cards can be dragged across
 * columns (onMove) and reordered within a column (onReorder). A DragOverlay renders the lifted card
 * in a body-level portal so it stays visible over the columns' `overflow-hidden` edges and the
 * board's horizontal scroll. The container persists the change via the API (broadcast over realtime).
 */
export function KanbanBoard({ columns, onTaskClick, onMove, onReorder, timeZone, onAddTask, cardMenu, starOf, fit = false, select, lockedReason, pageSize = BOARD_PAGE }: KanbanBoardProps) {
  const canDrag = Boolean(onMove || onReorder);
  // Board speed (18 Dec 2026): each column draws its first 50 cards ("Show more" adds 50); the card just moved
  // or reordered always shows, wherever it landed. Moves, counts and search still use every card.
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const limitOf = (columnId: string) => limits[columnId] ?? pageSize;
  const isShownIn = (column: KanbanColumnData) => {
    const shown = new Set(shownCards(column.tasks, limitOf(column.id), pinnedKey).map((t) => t.key));
    return (key: string) => shown.has(key);
  };
  const columnAt = (overId: string) => columns.find((c) => c.tasks.some((t) => t.key === overId)) ?? columns.find((c) => c.id === overId);
  // 12 Dec 2026: every step of a move is said here, politely (dnd-kit's own region is assertive, so it says nothing).
  const [said, setSaid] = useState('');
  const flip = useRef(false);
  const say = (words: string) => {
    // The same words twice (moved back and forth) still change the region, so they are read again.
    flip.current = !flip.current;
    setSaid(flip.current ? words : `${words}\u00a0`);
  };
  const lastSpot = useRef<BoardSpot | null>(null);
  const lockedHintId = useId();
  const reason = lockedReason ?? t(DEFAULT_LOCKED_REASON);
  const [movingKey, setMovingKey] = useState<string | null>(null);
  // After a keyboard move (or "Move to column…") the keyboard stays on the card: it is drawn again in the column it
  // landed in once the page has moved it (a moment later), so it is looked for there for a few seconds.
  const refocus = useRef<{ key: string; columnId: string; until: number } | null>(null);
  const keepFocusOn = (key: string, columnId: string) => {
    refocus.current = { key, columnId, until: Date.now() + 3000 };
  };
  useEffect(() => {
    const want = refocus.current;
    if (!want) return;
    if (Date.now() > want.until) {
      refocus.current = null;
      return;
    }
    const el = document.querySelector<HTMLElement>(`[data-column-id="${CSS.escape(want.columnId)}"] [data-card-key="${CSS.escape(want.key)}"]`);
    if (!el) return;
    if (el !== document.activeElement) el.focus();
    refocus.current = null;
  });
  const taskOf = (key: string) => columns.flatMap((c) => c.tasks).find((t) => t.key === key);
  const sourceOf = (key: string) => columns.find((c) => c.tasks.some((t) => t.key === key && !t.leaving));
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      const key = String(active.id);
      const spot = spotOf(columns, key, key, false);
      const task = taskOf(key);
      lastSpot.current = spot;
      if (spot && task) say(pickedUpText(task, spot));
      return undefined;
    },
    onDragOver: ({ active, over }) => {
      const overColumn = over ? columnAt(String(over.id)) : undefined;
      const spot = over ? spotOf(columns, String(active.id), String(over.id), isBelow(active, over), overColumn ? isShownIn(overColumn) : undefined) : null;
      const last = lastSpot.current;
      if (!spot || (last && last.columnId === spot.columnId && last.position === spot.position)) return undefined;
      lastSpot.current = spot;
      say(movedText(spot));
      return undefined;
    },
    onDragEnd: () => undefined,
    onDragCancel: ({ active }) => {
      const source = sourceOf(String(active.id));
      if (source) say(cancelledText(source.name));
      return undefined;
    },
  };
  // "Move to column…" in each card's menu: the same move without dragging (the board's own items first).
  const menuFor = (key: string): CardMenuItem[] | null => {
    const own = cardMenu?.(key) ?? [];
    const items = onMove ? [...own, { label: t('Move to column…'), onSelect: () => setMovingKey(key) }] : own;
    return items.length > 0 ? items : null;
  };
  // Mouse drags after a small move; touch needs a short press so a swipe still scrolls the board;
  // keyboard users pick cards up with Space and move them with the arrow keys.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardKeyboardCoordinates, keyboardCodes: KEYBOARD_CODES }),
  );
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const activeTask = activeKey ? columns.flatMap((c) => c.tasks).find((t) => t.key === activeKey) ?? null : null;

  function handleDragStart(event: DragStartEvent) {
    setActiveKey(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveKey(null);
    lastSpot.current = null;
    const { active, over } = event;
    const activeK = String(active.id);
    const source = columns.find((c) => c.tasks.some((t) => t.key === activeK));
    const keyboard = event.activatorEvent instanceof KeyboardEvent;
    if (source && keyboard) keepFocusOn(activeK, source.id);
    if (!over) {
      if (source) say(cancelledText(source.name));
      return;
    }
    const overId = String(over.id);
    if (!source) return;
    // `over` is either another card (its key) or an (empty) column (its id).
    let dest = columns.find((c) => c.tasks.some((t) => t.key === overId));
    if (!dest) dest = columns.find((c) => c.id === overId);
    if (!dest) return;

    // Dropped in the lower half of the card it's over → land after that card.
    const belowOver = isBelow(active, over);

    if (dest.id === source.id) {
      // Reorder within the column.
      if (activeK === overId) {
        say(droppedText(dest.name));
        return;
      }
      if (!onReorder) {
        say(keepsOrderText(dest.name));
        return;
      }
      const keys = source.tasks.map((t) => t.key);
      const from = keys.indexOf(activeK);
      // Dropped on the column's empty space (below its last drawn card) → after that card (the end when all are drawn).
      const to = overId === dest.id ? afterLastShown(keys, isShownIn(dest)) - 1 : keys.indexOf(overId);
      if (from < 0 || to < 0 || from === to) return;
      const next = [...keys];
      next.splice(from, 1);
      next.splice(to, 0, activeK);
      setPinnedKey(activeK);
      onReorder(source.id, next);
      say(droppedText(dest.name));
    } else if (onMove) {
      // Move to another column, at the slot it was dropped on.
      setPinnedKey(activeK);
      onMove(activeK, dest.id, dropIndex(dest, overId, activeK, belowOver, isShownIn(dest)));
      if (keyboard) keepFocusOn(activeK, dest.id);
      say(droppedText(dest.name));
    } else {
      say(cancelledText(source.name));
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={boardCollisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setActiveKey(null);
        lastSpot.current = null;
      }}
      // 12 Dec 2026: how to move a card is read when it gets focus; each step is said in the polite region below.
      accessibility={{ announcements, screenReaderInstructions: { draggable: t(BOARD_INSTRUCTIONS) } }}
      // Columns scroll while a card is dragged (dnd-kit scrolls them near an edge): drop targets are
      // measured all along, not once when the drag starts.
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
    >
      {/* Fitted: the board is as tall as the room it is given and each column scrolls by itself.
          Otherwise the columns reach the bottom of the window (lanes to drop into, and the page doesn't
          jump when the board replaces its placeholder); a longer column makes the page scroll. On a
          phone (below md) each column keeps its own height: an empty one is only as tall as its hint,
          not a screenful. */}
      <div
        className={`kanban-scroll flex gap-3 overflow-x-auto pb-3 max-md:items-start ${fit ? 'h-full min-h-0' : 'min-h-[calc(100dvh-12rem)]'}`}
        tabIndex={0}
        role="region"
        aria-label={t('Board columns')}
        data-board-columns
        data-fit={fit ? 'true' : 'false'}
      >
        {columns.map((column) => (
          <KanbanColumn
            key={column.id}
            column={column}
            onTaskClick={onTaskClick}
            onAddTask={onAddTask ? () => onAddTask(column.id) : undefined}
            limit={limitOf(column.id)}
            pinnedKey={pinnedKey}
            pageSize={pageSize}
            onShowMore={() => setLimits((was) => ({ ...was, [column.id]: nextShown(was[column.id] ?? pageSize, column.tasks.length, pageSize) }))}
            timeZone={timeZone}
            cardMenu={menuFor}
            starOf={starOf}
            dragging={activeKey !== null}
            fit={fit}
            canDrag={canDrag}
            select={select}
            lockedHintId={canDrag ? undefined : lockedHintId}
            onLockedKey={(key) => {
              const task = taskOf(key);
              if (task) say(cantMoveText(task, reason));
            }}
          />
        ))}
      </div>
      {canDrag ? null : (
        <div id={lockedHintId} hidden>
          {cantMoveHint(reason)}
        </div>
      )}
      <div data-testid="board-live" role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {said}
      </div>
      {movingKey ? (
        <MoveToColumnDialog
          taskKey={movingKey}
          columns={columns}
          onClose={() => setMovingKey(null)}
          onChoose={(column) => {
            const key = movingKey;
            setMovingKey(null);
            setPinnedKey(key);
            onMove?.(key, column.id, column.tasks.filter((t) => !t.leaving && t.key !== key).length);
            keepFocusOn(key, column.id);
            say(t('Moved {key} to {column}.', { key, column: columnName(column.name) }));
          }}
        />
      ) : null}
      {/* Portal the overlay to <body> so its `position: fixed` is viewport-relative and follows the
          cursor exactly — never offset by a transformed ancestor (page-transition wrapper, etc.). */}
      {createPortal(
        <DragOverlay dropAnimation={null}>
          {activeTask ? (
            <div data-drag-overlay={activeTask.key} className="w-[min(var(--board-col,15rem),85vw)] rotate-2 cursor-grabbing rounded-xl shadow-lift ring-2 ring-brand">
              <TaskCard task={activeTask} timeZone={timeZone} interactive={false} />
            </div>
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}
