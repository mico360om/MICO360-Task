import { useId, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { backupsApi, type BackupCopy } from '../../api/backups';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ApiError } from '../../lib/api-client';
import { plural, t } from '../../lib/i18n';
import { sizeText } from '../admin/backup-words';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { MAX_CHOSEN_FILES, fileNowLabel, fileNowTone } from './backup-page-words';

const COARSE = 'touch-wide:!min-h-11';

/** Where the file is kept, without the folder the site gives a company (an internal id, not its name). */
const shownPath = (entry: string) => entry.replace(/^files\/[^/]+\/(?=\d{4}\/\d{2}\/)/, '');

interface Props {
  copy: BackupCopy;
  chosen: ReadonlySet<string>;
  onChange: (chosen: Set<string>) => void;
  /** While the copy is still being opened for its list, the list is asked for again this often. */
  pollMs?: number;
}

/**
 * The files inside a backup copy, to choose which ones to put back: search, "only files missing now", pages, and for
 * each file its original name, size and how the file on the site compares. What is chosen stays chosen while the
 * page or the search changes.
 */
export function RestoreFilePicker({ copy, chosen, onChange, pollMs = 1500 }: Props) {
  const id = useId();
  const [search, setSearch] = useState('');
  const [missing, setMissing] = useState(false);
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(search.trim(), 300);
  const list = useQuery({
    queryKey: ['backup-files', copy.id, q, missing, page],
    queryFn: () => backupsApi(apiClient).files(copy.id, { q, show: missing ? 'missing' : undefined, page }),
    refetchInterval: (query) => (query.state.data?.state === 'reading' ? pollMs : false),
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 0,
  });
  const ready = list.data?.state === 'ready' ? list.data : null;
  const problem = list.isError ? (list.error instanceof ApiError && list.error.status < 500 && list.error.message ? list.error.message : t('The list of files could not be read. Please try again.')) : null;

  const set = (entries: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const e of entries) {
      if (!on) next.delete(e);
      else if (next.size < MAX_CHOSEN_FILES) next.add(e);
    }
    onChange(next);
  };
  const full = chosen.size >= MAX_CHOSEN_FILES;
  const usable = ready?.items.filter((f) => f.now !== 'blocked').map((f) => f.entry) ?? [];
  const allOnPage = usable.length > 0 && usable.every((e) => chosen.has(e));

  return (
    <div className="space-y-3" data-restore-files>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${id}-q`}>{t('Search the files in this copy')}</FieldLabel>
        <input
          id={`${id}-q`}
          type="search"
          autoComplete="off"
          maxLength={200}
          className={fieldClass(false, 'w-full')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          // Enter searches; it must never send the restore form around it.
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
      </div>
      <label className={`flex cursor-pointer items-center gap-2.5 text-sm text-ink ${COARSE}`}>
        <input
          type="checkbox"
          className="h-4 w-4 accent-brand"
          checked={missing}
          onChange={(e) => {
            setMissing(e.target.checked);
            setPage(1);
          }}
        />
        {t('Show only files that are missing now')}
      </label>

      {problem ? (
        <div role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          <p>{problem}</p>
          <Button type="button" size="sm" variant="secondary" className={`mt-2 ${COARSE}`} loading={list.isFetching} onClick={() => void list.refetch()}>
            {t('Try again')}
          </Button>
        </div>
      ) : !ready ? (
        <p role="status" className="rounded-lg border border-line px-3 py-4 text-sm text-ink-2">
          {t('Opening the copy to list its files… A large copy takes a few minutes.')}
        </p>
      ) : ready.items.length === 0 ? (
        <p role="status" className="rounded-lg border border-line px-3 py-4 text-sm text-ink-2">
          {q ? t('No file in this copy matches the search.') : missing ? t('No file of this copy is missing now.') : t('This copy holds no files.')}
        </p>
      ) : (
        <>
          <ul aria-label={t('Files in this copy')} aria-busy={list.isPlaceholderData || undefined} className="divide-y divide-line rounded-lg border border-line">
            {ready.items.map((f) => {
              const off = f.now === 'blocked' || (full && !chosen.has(f.entry));
              return (
                <li key={f.entry} data-copy-file={f.entry}>
                  <label className={`flex items-start gap-3 px-3 py-2.5 ${off ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-ground'}`}>
                    <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none accent-brand" checked={chosen.has(f.entry)} disabled={off} onChange={(e) => set([f.entry], e.target.checked)} />
                    <span className="min-w-0 flex-1">
                      <bdi className="block break-words text-sm font-medium text-ink [overflow-wrap:anywhere]">{f.name ?? f.entry.slice(f.entry.lastIndexOf('/') + 1)}</bdi>
                      <span dir="ltr" className="block break-all text-xs text-ink-2 rtl:text-end">
                        {shownPath(f.entry)}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-2">
                        <Badge tone={fileNowTone(f.now)}>{fileNowLabel[f.now]()}</Badge>
                        <span>{sizeText(f.size)}</span>
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-ink-2">
              {plural(ready.total, { one: '{count} file', other: '{count} files' })} · {t('Page {page} of {pages}', { page: ready.page, pages: ready.pages })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="ghost" className={COARSE} disabled={!usable.length || (!allOnPage && full)} onClick={() => set(usable, !allOnPage)}>
                {allOnPage ? t('Clear this page') : t('Choose all on this page')}
              </Button>
              <Button type="button" size="sm" variant="secondary" className={COARSE} aria-disabled={ready.page <= 1 || undefined} onClick={() => ready.page > 1 && setPage(ready.page - 1)}>
                {t('Previous')}
              </Button>
              <Button type="button" size="sm" variant="secondary" className={COARSE} aria-disabled={ready.page >= ready.pages || undefined} onClick={() => ready.page < ready.pages && setPage(ready.page + 1)}>
                {t('Next')}
              </Button>
            </div>
          </div>
        </>
      )}
      <p role="status" className="text-sm font-medium text-ink" data-chosen-count>
        {plural(chosen.size, { one: '{count} file chosen', other: '{count} files chosen' })}
        {full ? ` · ${t('That is the most one restore can put back.')}` : ''}
      </p>
    </div>
  );
}
