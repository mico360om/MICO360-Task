import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import type { KanbanColumnData } from '../KanbanColumn';
import { t } from '../../lib/i18n';
import { columnName } from '../../lib/column-words';

/**
 * 12 Dec 2026 (owner): "Move to column…" from a card's ⋯ menu — the board's columns as buttons, a way to move a card
 * without dragging it (the same move as a drop; it goes to the end of the column chosen). The column it is in
 * now is shown but can't be chosen. Escape or Cancel keeps it where it is; focus goes back to the ⋯.
 */
export function MoveToColumnDialog({ taskKey, columns, onChoose, onClose }: { taskKey: string; columns: KanbanColumnData[]; onChoose: (column: KanbanColumnData) => void; onClose: () => void }) {
  const dialogRef = useDialog(onClose);
  const here = columns.find((c) => c.tasks.some((t) => t.key === taskKey))?.id;
  const titleId = `move-to-${taskKey}`;
  return (
    <ModalPortal>
      <div className={dialogLayer('confirm')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`card relative ${dialogPanel('confirm')} animate-scale-in overflow-y-auto p-5`}>
          <h2 id={titleId} className="font-display text-lg font-semibold text-ink">
            {t('Move {key} to…', { key: taskKey })}
          </h2>
          <ul className="mt-3 flex flex-col gap-1.5" aria-label={t('Columns')}>
            {columns.map((column) => {
              const isHere = column.id === here;
              return (
                <li key={column.id}>
                  <button
                    type="button"
                    disabled={isHere}
                    onClick={() => onChoose(column)}
                    className="flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-start text-sm text-ink transition-colors hover:border-brand/60 hover:bg-brand/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-default disabled:text-ink-3 disabled:hover:border-line disabled:hover:bg-transparent touch-wide:min-h-11"
                  >
                    <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: column.color }} aria-hidden="true" />
                    <span dir="auto" className="min-w-0 flex-1 break-words">{columnName(column.name)}</span>
                    {isHere ? <span className="flex-none text-xs text-ink-3">{t('(here now)')}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-5 flex justify-end">
            <Button variant="secondary" onClick={onClose} shortcut="cancel">
              {t('Cancel')}
            </Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
