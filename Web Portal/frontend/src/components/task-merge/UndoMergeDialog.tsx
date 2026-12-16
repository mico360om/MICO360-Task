import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { taskMergeApi, type UndoResult } from '../../api/task-merge';
import { ApiError } from '../../lib/api-client';
import { undoNotes } from '../../lib/task-merge';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { fmtList } from '../../lib/i18n/format';
import { t as tx } from '../../lib/i18n';

const failureText = (e: unknown, fallback: string) => (e instanceof ApiError && e.message ? e.message : tx('{reason} Check your connection and try again.', { reason: fallback }));

/**
 * "Undo this merge?": asks first, saying what comes back, what was deleted since (it can't come back)
 * and that the main task stays in its project — then gives each task back what came from it.
 */
export function UndoMergeDialog({ mergeId, onClose, onUndone }: { mergeId: string; onClose: () => void; onUndone: (result: UndoResult) => void }) {
  const previewQ = useQuery({ queryKey: ['merge-undo-preview', mergeId], queryFn: () => taskMergeApi(apiClient).undoPreview(mergeId), staleTime: 0 });
  const undo = useMutation({ mutationFn: () => taskMergeApi(apiClient).undo(mergeId), onSuccess: onUndone });
  const p = previewQ.data;
  const keys = p ? p.tasks.map((t) => t.key) : [];
  const words = keys.length >= 1 ? fmtList(keys) : '';
  const problem = previewQ.isError ? failureText(previewQ.error, tx('Couldn’t check the merge.')) : p && !p.canUndo ? p.reason : undo.isError ? failureText(undo.error, tx('Couldn’t undo the merge.')) : null;
  return (
    <ConfirmDialog
      title={tx('Undo this merge?')}
      confirmLabel={tx('Undo merge')}
      keepLabel={tx('Keep merged')}
      tone="primary"
      busy={undo.isPending}
      error={problem}
      confirmDisabled={!p?.canUndo}
      onConfirm={() => {
        if (p?.canUndo && !undo.isPending) undo.mutate();
      }}
      onClose={onClose}
    >
      {p ? (
        <div className="flex flex-col gap-2">
          <p>
            {keys.length === 1
              ? tx('{keys} becomes a separate task again, with its own number, comments, files, checklist and people as at the merge. Anything added to {main} since stays on {main}.', { keys: words, main: p.mainKey })
              : keys.length > 1
                ? tx('{keys} become separate tasks again, with their own number, comments, files, checklist and people as at the merge. Anything added to {main} since stays on {main}.', { keys: words, main: p.mainKey })
                : tx('The merged tasks become separate tasks again, with their own number, comments, files, checklist and people as at the merge. Anything added to {main} since stays on {main}.', { main: p.mainKey })}
          </p>
          {undoNotes(p).map((line) => (
            <p key={line} className="text-warning">
              {line}
            </p>
          ))}
        </div>
      ) : (
        <p role="status">{tx('Checking the merge…')}</p>
      )}
    </ConfirmDialog>
  );
}
