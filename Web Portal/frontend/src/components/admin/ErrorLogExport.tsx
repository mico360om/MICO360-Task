import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../api/client';
import { errorLogApi, type ErrorLogExportQuery } from '../../api/error-log';
import { ApiError } from '../../lib/api-client';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { t } from '../../lib/i18n';
import { TOUCH_TALL } from '../../lib/touch';
import { Menu } from '../chat/Popover';
import { NeedsInternet } from '../offline/NeedsInternet';
import { Button } from '../ui/Button';

/**
 * Error Log → Export: every error of the last 30 days, or only what the page's filters match (all of it, not just the
 * rows loaded), as a Markdown or a PDF file.
 */
export function ErrorLogExport({ shown }: { shown: Omit<ErrorLogExportQuery, 'format'> }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => setProblem(null), 9000);
    return () => clearTimeout(timer);
  }, [problem]);

  async function make(query: ErrorLogExportQuery) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const file = await errorLogApi(apiClient).exportFile(query);
      downloadBlob(fileNameOf(file) ?? `Error log.${query.format}`, file);
    } catch (err) {
      setProblem(err instanceof ApiError && err.status < 500 && err.message ? err.message : t('Couldn’t make the file. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NeedsInternet>
        <span ref={anchor} className="inline-flex">
          <Button variant="secondary" loading={busy} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={TOUCH_TALL} data-error-export>
            {t('Export')}
          </Button>
        </span>
      </NeedsInternet>
      {open ? (
        <Menu
          anchor={anchor.current}
          label={t('Export the error log')}
          onClose={() => setOpen(false)}
          items={[
            { label: t('All errors, 30 days (.pdf)'), onSelect: () => void make({ format: 'pdf' }) },
            { label: t('All errors, 30 days (.md)'), onSelect: () => void make({ format: 'md' }) },
            { label: t('Only what is shown now (.pdf)'), onSelect: () => void make({ format: 'pdf', ...shown }) },
            { label: t('Only what is shown now (.md)'), onSelect: () => void make({ format: 'md', ...shown }) },
          ]}
        />
      ) : null}
      {problem ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <p role="alert" className="pointer-events-auto max-w-lg rounded-2xl border border-danger/30 bg-danger-soft px-4 py-2.5 text-sm font-medium text-danger shadow-lift">
            {problem}
          </p>
        </div>
      ) : null}
    </>
  );
}
