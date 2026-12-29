import { useId, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { IMPORT_BATCHES_KEY, importsApi, type ImportBatch, type ImportKind, type ReadFile, type RowResult } from '../../api/imports';
import { BIN_KEY } from '../../api/recycle-bin';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { fieldClass } from '../ui/Field';
import { NameInText } from '../company/NameInText';
import { ApiError } from '../../lib/api-client';
import { invalidateTaskQueries } from '../../lib/task-cache';
import { clockText } from '../../lib/day-words';
import { msg, plural, t } from '../../lib/i18n';
import { fmtList, fmtNumber } from '../../lib/i18n/format';
import { instantDayTextL } from '../../lib/i18n/day-words-l10n';

/** What the Import page and a board's import window (30 Dec 2026) share. */
const api = importsApi(apiClient);

/** Refresh whatever shows the kind of thing an import (or its undo) added or removed. */
export function refreshImported(qc: QueryClient, kind: ImportKind, undone = false): void {
  void qc.invalidateQueries({ queryKey: IMPORT_BATCHES_KEY });
  if (kind === 'tasks') {
    void invalidateTaskQueries(qc);
    if (undone) void qc.invalidateQueries({ queryKey: BIN_KEY }); // undone tasks go to the Recycle Bin
  } else void qc.invalidateQueries({ queryKey: [kind] }); // ['users'], ['guests'], ['projects']
}

/** A number for people to read (1,000), in the language's digits. */
export const num = (n: number) => fmtNumber(n);
/** "1 task", "1,000 tasks" — in the language's own plural forms. */
export function countOf(n: number, k: ImportKind): string {
  const count = num(n);
  if (k === 'tasks') return plural(n, { one: '{count} task', other: '{count} tasks' }, { count });
  if (k === 'users') return plural(n, { one: '{count} user', other: '{count} users' }, { count });
  if (k === 'guests') return plural(n, { one: '{count} guest', other: '{count} guests' }, { count });
  return plural(n, { one: '{count} project', other: '{count} projects' }, { count });
}

export const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t('Something went wrong. Please try again.'));
// 1.34.1 (review 7 Dec 2026, row 67 item 8): "3 Dec, 14:30" in the company's zone (as every other page), not the PC's.
export const when = (iso: string, timeZone: string) => t('{day}, {time}', { day: instantDayTextL(iso, timeZone, { year: false }), time: clockText(iso, timeZone) }, 'date and time');

export function Notice({ tone = 'error', children }: { tone?: 'error' | 'info'; children: ReactNode }) {
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-3 py-2 text-sm ${tone === 'error' ? 'border-danger/40 bg-danger/5 text-danger' : 'border-line bg-surface-2 text-ink'}`}>
      {children}
    </p>
  );
}

/** Step 2: each column of the file and what it imports as. */
export function MatchStep({ file, matches, onChange, onBack, onPreview, busy, error, extraFields = [], children }: { file: ReadFile; matches: Array<string | null>; onChange: (i: number, key: string | null) => void; onBack: () => void; onPreview: () => void; busy: boolean; error: string | null; extraFields?: ReadFile['fields']; children?: ReactNode }) {
  const missing = file.fields.filter((f) => f.required && !matches.includes(f.key));
  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-5">
      <div>
        <h2 className="font-display text-lg font-bold text-ink">{t('Match the columns')}</h2>
        <p className="text-sm text-ink-2">
          <NameInText
            slot="file"
            name={file.fileName}
            text={plural(
              file.rows.length,
              { one: '{file}: {count} row. Each column was matched by its name — change any that are wrong, or choose “Don’t import”.', other: '{file}: {count} rows. Each column was matched by its name — change any that are wrong, or choose “Don’t import”.' },
              { count: num(file.rows.length) },
            )}
          />
        </p>
      </div>
      <div className="table-scroll overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[32rem] text-sm">
          <thead className="bg-surface-2 text-start text-xs font-semibold uppercase tracking-wide text-ink-2">
            <tr>
              <th scope="col" className="px-3 py-2">{t('Column in your file')}</th>
              <th scope="col" className="px-3 py-2">{t('First value')}</th>
              <th scope="col" className="px-3 py-2">{t('Imports as')}</th>
            </tr>
          </thead>
          <tbody>
            {file.headers.map((h, i) => {
              const sample = file.rows.find((r) => r.cells[i])?.cells[i] ?? '';
              const name = h || t('Column {n}', { n: i + 1 });
              return (
                <tr key={i} className="border-t border-line">
                  <th scope="row" className="px-3 py-2 text-start font-medium text-ink [overflow-wrap:anywhere]" dir="auto">{name}</th>
                  <td className="max-w-[16rem] truncate px-3 py-2 text-ink-2" dir="auto" title={sample}>{sample || '—'}</td>
                  <td className="px-3 py-2">
                    <select aria-label={t('{column} imports as', { column: name })} value={matches[i] ?? ''} onChange={(e) => onChange(i, e.target.value || null)} className={fieldClass(false, 'min-w-[12rem]')}>
                      <option value="">{t('Don’t import')}</option>
                      {file.fields.map((f) => (
                        <option key={f.key} value={f.key}>{f.required ? t('{field} (required)', { field: f.label }) : f.label}</option>
                      ))}
                      {/* Custom task fields: the project's own fields. */}
                      {extraFields.map((f) => (
                        <option key={f.key} value={f.key}>{f.label}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {missing.length ? <Notice tone="info">{t('Match a column to {fields}.', { fields: fmtList(missing.map((f) => f.label)) })}</Notice> : null}
      {children}
      {error ? <Notice>{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={onBack} className="touch-wide:!min-h-11">{t('Choose another file')}</Button>
        <Button type="button" onClick={onPreview} loading={busy} disabled={missing.length > 0} className="touch-wide:!min-h-11">{t('Preview')}</Button>
      </div>
    </Card>
  );
}

/** The server's note about a row without a designation, for the extract script; shown with t(). */
export const NO_DESIGNATION_NOTE = msg('No designation: the profile will show it as missing.');

export type Filter = 'all' | 'ready' | 'skipped' | 'problem';

export function RowsTable({ rows, filter }: { rows: RowResult[]; filter: Filter }) {
  const shown = filter === 'all' ? rows : rows.filter((r) => (filter === 'ready' ? r.status === 'ready' || r.status === 'added' || r.status === 'filled' : r.status === filter));
  if (shown.length === 0) return <p className="px-3 py-4 text-sm text-ink-2">{t('No rows here.')}</p>;
  return (
    <div tabIndex={0} role="group" aria-label={t('Rows')} className="max-h-[28rem] overflow-auto rounded-lg border border-line outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
      {/* QA 1.28: readable columns on a phone — the table scrolls sideways inside this box, not the page. */}
      <table className="w-full min-w-[30rem] text-sm">
        <thead className="sticky top-0 bg-surface-2 text-start text-xs font-semibold uppercase tracking-wide text-ink-2">
          <tr>
            <th scope="col" className="w-16 px-3 py-2 text-start">{t('Row')}</th>
            <th scope="col" className="min-w-[12rem] px-3 py-2 text-start">{t('Item')}</th>
            <th scope="col" className="px-3 py-2 text-start">{t('Result')}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.rowNumber} className="border-t border-line align-top">
              <td className="px-3 py-2 tabular-nums text-ink-2">{r.rowNumber}</td>
              <td className="px-3 py-2 text-ink [overflow-wrap:anywhere]" dir="auto">{r.label}</td>
              <td className="px-3 py-2">
                {r.status === 'ready' ? <span className="font-medium text-success">{t('Ready')}</span> : null}
                {r.status === 'ready' && r.reason ? <span className="block text-xs text-ink-2" dir="auto">{r.reason}</span> : null}
                {r.status === 'ready' ? (r.warnings ?? []).map((w) => <span key={w} data-import-warning className="block text-xs font-medium text-warning" dir="auto">{t(w)}</span>) : null}
                {r.status === 'filled' ? <span className="font-medium text-success">{t('Filled in')}</span> : null}
                {r.status === 'filled' && r.reason ? <span className="block text-xs text-ink-2" dir="auto">{r.reason}</span> : null}
                {r.status === 'added' ? <span className="font-medium text-success">{t('Added')}</span> : null}
                {r.status === 'skipped' ? <span className="text-ink-2" dir="auto">{r.reason}</span> : null}
                {r.status === 'problem' ? (
                  <ul className="list-disc space-y-0.5 ps-4 text-danger" dir="auto">
                    {(r.problems ?? []).map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Counts({ ready, skipped, problems }: { ready: number; skipped: number; problems: number }) {
  const chip = 'rounded-full px-3 py-1 text-sm font-semibold';
  return (
    <div className="flex flex-wrap gap-2" aria-label={t('Counts')}>
      <span className={`${chip} bg-success/10 text-success`}>{plural(ready, { other: '{count} ready' }, { count: num(ready) })}</span>
      <span className={`${chip} bg-surface-2 text-ink-2`}>{plural(skipped, { other: '{count} already here' }, { count: num(skipped) })}</span>
      <span className={`${chip} ${problems ? 'bg-danger/10 text-danger' : 'bg-surface-2 text-ink-2'}`}>{plural(problems, { other: '{count} with problems' }, { count: num(problems) })}</span>
    </div>
  );
}

/** `restores`: the person can open the Recycle Bin (whoever runs the project), so the words promise it only to them. */
export function UndoButton({ batch, kind, restores = true, onUndone }: { batch: ImportBatch; kind: ImportKind; restores?: boolean; onUndone?: (removed: number) => void }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const undoMut = useMutation({
    mutationFn: () => api.undo(batch.id),
    onSuccess: (done) => {
      setAsking(false);
      refreshImported(qc, kind, true);
      onUndone?.(done.removed);
    },
  });
  const what =
    kind === 'tasks'
      ? !restores
        ? t('The {items} it added are taken off the board. The project’s manager can restore them for 60 days.', { items: countOf(batch.added, kind) })
        : t('The {items} it added go to the Recycle Bin (you can restore them there for 60 days).', { items: countOf(batch.added, kind) })
      : t('The {items} it added are removed — except any that have been used since; you’ll see which and why.', { items: countOf(batch.added, kind) });
  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={() => setAsking(true)} className="touch-wide:!min-h-11">{t('Undo this import')}</Button>
      {asking ? (
        <ConfirmDialog title={t('Undo this import?')} confirmLabel={t('Undo this import')} keepLabel={t('Keep it')} busy={undoMut.isPending} error={undoMut.isError ? errorText(undoMut.error) : null} onConfirm={() => undoMut.mutate()} onClose={() => setAsking(false)}>
          <p>{what}</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export function FilterChips({ value, onChange }: { value: Filter; onChange: (f: Filter) => void }) {
  const name = useId();
  const options: Array<[Filter, string]> = [
    ['all', msg('All rows')],
    ['ready', msg('Ready')],
    ['skipped', msg('Already here')],
    ['problem', msg('Problems')],
  ];
  return (
    <div role="radiogroup" aria-label={t('Show')} className="inline-flex w-fit flex-wrap rounded-lg border border-line bg-surface p-0.5 text-xs">
      {options.map(([v, label]) => (
        <label key={v} className={`flex min-h-8 cursor-pointer items-center rounded-md px-2.5 font-medium focus-within:ring-2 focus-within:ring-brand/40 touch-wide:min-h-11 ${value === v ? 'bg-brand-gradient text-white' : 'text-ink-2 hover:text-ink'}`}>
          <input type="radio" name={name} className="sr-only" checked={value === v} onChange={() => onChange(v)} />
          {t(label)}
        </label>
      ))}
    </div>
  );
}
