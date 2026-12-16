import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { TASK_TEMPLATES_KEY, templatesApi, type TaskTemplate } from '../../api/templates';
import { ApiError } from '../../lib/api-client';
import { formatDueDay } from '../../lib/due-display';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { useAuthStore } from '../../stores/auth-store';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { EmptyState } from '../ui/EmptyState';
import { LoadError } from '../ui/LoadError';
import { PriorityBadge } from '../ui/PriorityBadge';
import { TaskFormDialog } from '../task-form/TaskFormDialog';
import { TaskTemplateEditor } from './TaskTemplateEditor';
import { checklistItemCount, Chip, MadeBy, TemplateCard, TemplateGlyph } from './TemplateCard';
import { treeLeafCount } from '../../lib/checklist-tree';
import { templateTree } from '../../api/template-checklists';
import { t as tx } from '../../lib/i18n';
import { fillIn, slot } from '../inspections/inspection-ui';

/** 1.23.3: a template's real to-do items (the ones without sub-items), as a task's "8/12" counts them. */
const checklistCount = (t: TaskTemplate) => treeLeafCount(templateTree(t));

const failure = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : tx('Please try again.'));

/**
 * The Templates page's Tasks tab: every task template. "Use template" opens the New task form filled
 * in from it (title, description, checklist and priority, all still editable); its maker and
 * administrators edit and delete it; administrators create new ones (anyone who runs a project saves
 * one of its tasks from the task's panel).
 */
export function TaskTemplatesTab() {
  const qc = useQueryClient();
  const timeZone = useCompanyTimeZone();
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const listQ = useQuery({ queryKey: TASK_TEMPLATES_KEY, queryFn: () => templatesApi(apiClient).listTasks() });
  const [editing, setEditing] = useState<TaskTemplate | 'new' | null>(null);
  const [using, setUsing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<TaskTemplate | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => templatesApi(apiClient).removeTaskTemplate(id),
    onSuccess: () => {
      setDeleting(null);
      void qc.invalidateQueries({ queryKey: TASK_TEMPLATES_KEY });
    },
  });
  const templates = Array.isArray(listQ.data) ? listQ.data : [];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 max-w-2xl text-sm text-ink-2">
          {isAdmin
            ? tx('A task template fills in a new task’s title, description, checklist and priority. Create one here, or save a task as a template from its panel.')
            : tx('A task template fills in a new task’s title, description, checklist and priority. Anyone who runs a project can save one of its tasks as a template from the task’s panel.')}
        </p>
        {/* An empty list offers the same button in its message: one call to action, not two. */}
        {isAdmin && !(listQ.isSuccess && templates.length === 0) ? (
          <Button onClick={() => setEditing('new')} className="!min-h-[44px]">
            {TemplateGlyph.plus}
            {tx('New task template')}
          </Button>
        ) : null}
      </div>

      {listQ.isError ? (
        <LoadError what={tx('the task templates')} onRetry={() => void listQ.refetch()} />
      ) : listQ.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label={tx('Loading templates')}>
          {[0, 1, 2].map((i) => <div key={i} className="skeleton h-36 rounded-2xl" aria-hidden="true" />)}
        </div>
      ) : templates.length === 0 ? (
        <EmptyState
          icon={TemplateGlyph.task}
          title={tx('No task templates yet')}
          description={isAdmin ? tx('Create the first one, or open a task and choose “Save as template” in its ⋯ menu.') : tx('Open a task in a project you run and choose “Save as template” in its ⋯ menu.')}
          action={isAdmin ? <Button onClick={() => setEditing('new')} className="!min-h-[44px]">{tx('New task template')}</Button> : undefined}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={tx('Task templates')}>
          {templates.map((t) => (
            <li key={t.id} className="grid min-w-0">
              <TemplateCard
                kind="task"
                name={t.name}
                description={t.title !== t.name ? fillIn(tx('Task: {title}', { title: slot(0) }), [<bdi key="title">{t.title}</bdi>]) : t.description}
                chips={[
                  <PriorityBadge key="priority" priority={t.priority} />,
                  <Chip key="checklist">{checklistCount(t) ? checklistItemCount(checklistCount(t)) : tx('No checklist')}</Chip>,
                ]}
                meta={
<MadeBy by={t.createdByName} updated={formatDueDay(t.updatedAt, timeZone)} />
                }
                onUse={() => setUsing(t.id)}
                actions={
                  t.canManage
                    ? [
                        { label: tx('Edit'), icon: TemplateGlyph.edit, onSelect: () => setEditing(t) },
                        { label: tx('Delete'), icon: TemplateGlyph.trash, danger: true, onSelect: () => { remove.reset(); setDeleting(t); } },
                      ]
                    : []
                }
              />
            </li>
          ))}
        </ul>
      )}

      {editing ? <TaskTemplateEditor template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {using ? <TaskFormDialog taskTemplateId={using} onClose={() => setUsing(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={tx('Delete “{name}”?', { name: deleting.name })}
          confirmLabel={tx('Delete template')}
          keepLabel={tx('Keep it')}
          busy={remove.isPending}
          error={remove.isError ? tx('Couldn’t delete it. {reason}', { reason: failure(remove.error) }) : null}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={() => setDeleting(null)}
        >
          {tx('Tasks already made from it stay as they are. This can’t be undone.')}</ConfirmDialog>
      ) : null}
    </div>
  );
}
