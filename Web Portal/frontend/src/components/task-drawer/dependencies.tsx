import { useState } from 'react';
import { pickTasks } from '../../lib/task-picker-numbers';
import { ComboPicker } from './combo-picker';
import { failureMessage } from './save-state';
import { TaskKey } from '../TaskKey';
import { StatusPill } from '../ui/StatusPill';
import { ArchiveIcon, ArchivedBadge } from '../task-archive/ArchivedBadge';
import { NeedsInternet, NeedsInternetArea } from '../offline/NeedsInternet';
import { plural, t as tx } from '../../lib/i18n';

export interface DrawerTaskRef {
  id: string;
  key: string;
  title: string;
  /** Its current status (column) name and stage, when known. */
  statusName?: string;
  statusCategory?: string;
  done?: boolean;
  /** Task archive: it is archived — it no longer blocks (marked, not counted as open). */
  archived?: boolean;
}
export interface DrawerDependencies {
  blockedBy: DrawerTaskRef[];
  blocks: DrawerTaskRef[];
  /** Speed (Dec 2026): linked tasks the reader may not open — counted, never named. */
  hidden?: { blockedBy: number; blocks: number };
}

/** "1 more task you can’t open" under a list (nothing when none). */
function HiddenLine({ count }: { count: number }) {
  if (count <= 0) return null;
  return <p className="mt-1 px-1.5 text-xs text-ink-3">{plural(count, { one: '{count} more task you can’t open', other: '{count} more tasks you can’t open' })}</p>;
}

function Status({ t }: { t: DrawerTaskRef }) {
  if (!t.statusName) return null;
  return (
    <StatusPill category={t.statusCategory} label={t.statusName} className="flex-none" />
  );
}

function TaskLine({ t, onRemove }: { t: DrawerTaskRef; onRemove?: () => void }) {
  return (
    <li className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-sm hover:bg-ground/70">
      {t.done ? (
        <span aria-hidden="true" className="text-success">✓</span>
      ) : t.archived ? (
        <span className="flex-none text-ink-3">
          <ArchiveIcon size={12} />
        </span>
      ) : (
        <span aria-hidden="true" className="h-1.5 w-1.5 flex-none rounded-full bg-warning" />
      )}
      <TaskKey value={t.key} />
      <span dir="auto" className={`min-w-0 flex-1 truncate ${t.done ? 'text-ink-3 line-through' : t.archived ? 'text-ink-3' : 'text-ink'}`} title={t.title}>
        {t.title}
      </span>
      {t.archived ? <ArchivedBadge title={tx('Archived: it no longer blocks')} /> : <Status t={t} />}
      {onRemove ? (
        <NeedsInternet>
        <button
          type="button"
          onClick={onRemove}
          aria-label={tx('Remove blocker {key}', { key: t.key })}
          title={tx('Remove')}
          className="grid h-9 w-9 flex-none place-items-center rounded-lg text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger sm:h-7 sm:w-7 touch-wide:h-11 touch-wide:w-11"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
        </NeedsInternet>
      ) : null}
    </li>
  );
}

/**
 * What this task waits on (and what waits on it): each with its status, a searchable picker to
 * add a blocker — never the task itself, one already linked, or one it blocks (that would be a
 * loop) — and the server's reason when a longer loop is refused.
 */
export function DependenciesSection({
  taskId,
  dependencies,
  availableTasks,
  onAdd,
  onRemove,
  onSearchTasks,
}: {
  taskId: string;
  dependencies: DrawerDependencies;
  availableTasks: DrawerTaskRef[];
  onAdd?: (dependsOnTaskId: string) => Promise<void> | void;
  onRemove?: (dependsOnTaskId: string) => Promise<void> | void;
  /** The picker is about to be used: its choices are read then (not with every task opened). */
  onSearchTasks?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const exclude = new Set([taskId, ...dependencies.blockedBy.map((d) => d.id), ...dependencies.blocks.map((d) => d.id)]);
  // 1.22.3: the task whose number was typed — any way ("mico142", "#MICO-142") — first.
  const matches = pickTasks(availableTasks, query, exclude);
  // Task archive: an archived blocker no longer blocks.
  const open = dependencies.blockedBy.filter((d) => !d.done && !d.archived).length;

  async function add(id: string) {
    if (!onAdd || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await onAdd(id);
      setQuery('');
    } catch (err) {
      setProblem(failureMessage(err, tx('Couldn’t add the blocker.')));
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setProblem(null);
    try {
      await onRemove?.(id);
    } catch (err) {
      setProblem(failureMessage(err, tx('Couldn’t remove the blocker.')));
    }
  }

  return (
    <section aria-labelledby="task-deps-heading">
      <h3 id="task-deps-heading" className="eyebrow mb-2">
        {tx('Dependencies')}</h3>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-ink-2">{tx('Blocked by')}</p>
        {open > 0 ? (
          <span className="rounded-md bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning">{plural(open, { one: 'Waiting on {count} open task', other: 'Waiting on {count} open tasks' })}</span>
        ) : null}
      </div>
      {dependencies.blockedBy.length === 0 && !dependencies.hidden?.blockedBy ? (
        <p className="mt-1 text-sm text-ink-3">{tx('Nothing is blocking this task.')}</p>
      ) : (
        <ul className="mt-1 flex flex-col">
          {dependencies.blockedBy.map((d) => (
            <TaskLine key={d.id} t={d} onRemove={onRemove ? () => void remove(d.id) : undefined} />
          ))}
        </ul>
      )}
      <HiddenLine count={dependencies.hidden?.blockedBy ?? 0} />
      {onAdd ? (
        // Offline app (fix round 1): adding a blocker needs the server.
        <div className="mt-2" onFocusCapture={onSearchTasks} onPointerDownCapture={onSearchTasks}>
          <NeedsInternetArea>
          <ComboPicker
            label={tx('Add a blocking task')}
            inline
            placeholder={tx('Add a blocker — search by key or title…')}
            query={query}
            onQuery={(q) => {
              setQuery(q);
              setProblem(null);
            }}
            disabled={busy}
            options={matches.map((t) => ({
              id: t.id,
              label: t.title,
              lead: <TaskKey value={t.key} />,
              trail: <Status t={t} />,
            }))}
            emptyText={tx('No task matches (a task can’t block itself or one it already blocks).')}
            onPick={(id) => void add(id)}
          />
          </NeedsInternetArea>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-2 rounded-md bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
          {problem}
        </p>
      ) : null}
      {dependencies.blocks.length > 0 || (dependencies.hidden?.blocks ?? 0) > 0 ? (
        <div className="mt-3">
          <p className="text-xs font-medium text-ink-2">{tx('Blocks')}</p>
          <ul className="mt-1 flex flex-col">
            {dependencies.blocks.map((d) => (
              <TaskLine key={d.id} t={d} />
            ))}
          </ul>
          <HiddenLine count={dependencies.hidden?.blocks ?? 0} />
        </div>
      ) : null}
    </section>
  );
}
