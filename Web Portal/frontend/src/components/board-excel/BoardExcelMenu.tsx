import { Suspense, lazy, useEffect, useState } from 'react';
import { importsApi } from '../../api/imports';
import { apiClient } from '../../api/client';
import { ActionMenu, type ActionMenuItem } from '../meeting/ActionMenu';
import { ApiError } from '../../lib/api-client';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { NEEDS_INTERNET, useNeedsInternet } from '../../lib/offline/online-only';
import { loadWithRecovery } from '../../lib/update-recovery';
import { plural, t } from '../../lib/i18n';

const ImportWindow = lazy(loadWithRecovery(() => import('./BoardImportDialog').then((m) => ({ default: m.BoardImportDialog }))));
const api = importsApi(apiClient);

/**
 * Board Excel (30 Dec 2026): "Excel" on one project's Kanban board. Anyone on the project downloads its template,
 * imports tasks into it and exports its tasks (all, or the ticked ones). A read-only project: export only.
 */
export function BoardExcelMenu({ project, selectedIds, readOnly, restores }: { project: { id: string; name: string }; selectedIds: string[]; readOnly: boolean; restores: boolean }) {
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const unavailable = useNeedsInternet() ? NEEDS_INTERNET : null;
  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => setProblem(null), 9000);
    return () => clearTimeout(timer);
  }, [problem]);

  async function save(make: () => Promise<Blob>, fallback: string) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const blob = await make();
      downloadBlob(fileNameOf(blob) ?? fallback, blob);
    } catch (err) {
      setProblem(err instanceof ApiError && !/^Request failed/.test(err.message) ? err.message : t('Couldn’t make the Excel file. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  const items: ActionMenuItem[] = [
    ...(readOnly
      ? []
      : [
          { label: t('Import tasks'), onSelect: () => setImporting(true), unavailable },
          { label: t('Download the template'), onSelect: () => void save(() => api.projectTemplate(project.id), 'import-template.xlsx'), unavailable },
        ]),
    { label: t('Export all tasks'), onSelect: () => void save(() => api.exportTasks(project.id), 'tasks.xlsx'), unavailable },
    ...(selectedIds.length
      ? [{ label: plural(selectedIds.length, { one: 'Export {count} ticked task', other: 'Export {count} ticked tasks' }), onSelect: () => void save(() => api.exportTasks(project.id, selectedIds), 'tasks.xlsx'), unavailable }]
      : []),
  ];

  return (
    <>
      <ActionMenu
        label={t('Excel')}
        items={items}
        buttonClassName="inline-flex h-10 flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 max-sm:h-11 touch-wide:min-h-11"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={busy ? 'animate-pulse' : undefined}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 10h18M3 15h18M9 4v16" />
        </svg>
        <span aria-live="polite">{busy ? t('Preparing…') : t('Excel')}</span>
      </ActionMenu>
      {problem ? (
        <div role="alert" className="fixed inset-x-4 bottom-4 z-[60] mx-auto flex max-w-md items-start justify-between gap-3 rounded-xl border border-danger/40 bg-surface px-4 py-3 text-sm text-danger shadow-lift">
          <span dir="auto">{problem}</span>
          <button type="button" onClick={() => setProblem(null)} aria-label={t('Dismiss')} className="shrink-0 rounded px-1">✕</button>
        </div>
      ) : null}
      {importing ? (
        <Suspense fallback={null}>
          <ImportWindow project={project} restores={restores} onClose={() => setImporting(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
