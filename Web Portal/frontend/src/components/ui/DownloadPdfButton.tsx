import { useEffect, useState } from 'react';
import { ApiError } from '../../lib/api-client';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { NeedsInternet } from '../offline/NeedsInternet';
import { t as tx } from '../../lib/i18n';

/** Why a PDF couldn't be made, in plain words. */
function reasonOf(err: unknown): string {
  if (err instanceof ApiError && err.message && !/^Request failed/.test(err.message)) return err.message.replace(/\.$/, '') + '.';
  if (err instanceof TypeError) return tx('the server couldn’t be reached. Please try again.');
  return tx('please try again.');
}

/**
 * 1.24.3 "Download PDF" on a Workspace page (My performance, Workload, Timeline, Calendar, Projects,
 * Kanban Board, My Tasks): asks the server for a PDF of what the page shows (`make` sends the page's
 * current filters) and saves it under the name the server gives it. "Preparing…" while it is made; a
 * failure is a toast at the foot of the window. On a phone it is an icon button, 44 px, with its label
 * for screen readers. `icon="file"` draws a page with the arrow, where another download-like icon stands beside it.
 */
export function DownloadPdfButton({ make, fallbackName, disabled = false, icon = 'arrow', excel = false, compact = false }: { make: () => Promise<Blob>; fallbackName: string; disabled?: boolean; icon?: 'arrow' | 'file'; /** An Excel file instead (Meetings, 30 Dec 2026). */ excel?: boolean; /** Only its icon until the window is very wide (a page whose first line is full). */ compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!problem) return;
    const t = setTimeout(() => setProblem(null), 9000);
    return () => clearTimeout(t);
  }, [problem]);

  async function download() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const blob = await make();
      downloadBlob(fileNameOf(blob) ?? fallbackName, blob);
    } catch (err) {
      setProblem(excel ? tx('Couldn’t make the Excel file: {reason}', { reason: reasonOf(err) }) : tx('Couldn’t make the PDF: {reason}', { reason: reasonOf(err) }));
    } finally {
      setBusy(false);
    }
  }

  const name = excel ? tx('Export to Excel') : tx('Download PDF');
  const label = busy ? tx('Preparing…') : name;
  return (
    <>
      {/* Offline app (Task 15): the server makes the PDF — "Needs internet" in the installed app offline. */}
      <NeedsInternet>
      <button
        type="button"
        onClick={() => void download()}
        // Busy: aria-disabled, not disabled, so keyboard focus stays on the button.
        disabled={disabled}
        aria-disabled={busy || undefined}
        aria-busy={busy}
        aria-label={busy ? undefined : name}
        title={name}
        data-download-pdf
        className={`inline-flex h-10 flex-none items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-wait max-sm:h-11 max-sm:w-11 max-sm:px-0 touch-wide:min-h-11 touch-wide:min-w-11 ${compact ? 'sm:max-2xl:w-10 sm:max-2xl:px-0' : ''}`}
      >
        {busy ? (
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="animate-spin">
            <path d="M12 3a9 9 0 1 0 9 9" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={icon === 'file' ? 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11v6M9.5 14.5 12 17l2.5-2.5' : 'M12 3v12M7 10l5 5 5-5M5 21h14'} />
          </svg>
        )}
        <span className={compact ? 'max-2xl:sr-only' : 'max-sm:sr-only'}>{label}</span>
      </button>
      </NeedsInternet>
      {problem ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <p role="alert" className="pointer-events-auto flex max-w-lg items-center gap-3 rounded-2xl border border-danger/30 bg-danger-soft py-2 pe-2 ps-4 text-sm font-medium text-danger shadow-lift">
            <span>{problem}</span>
            <button type="button" onClick={() => setProblem(null)} aria-label={tx('Dismiss')} className="grid h-8 w-8 flex-none place-items-center rounded-full text-danger hover:bg-danger/10 touch-wide:h-11 touch-wide:w-11">
              ✕
            </button>
          </p>
        </div>
      ) : null}
    </>
  );
}
