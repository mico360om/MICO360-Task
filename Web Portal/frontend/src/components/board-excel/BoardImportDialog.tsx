import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { importsApi, type BoardColumnRef, type ImportOutcome, type ImportPreview, type ReadFile, type RowResult } from '../../api/imports';
import { useDialog } from '../../hooks/useDialog';
import { NameInText } from '../company/NameInText';
import { Button } from '../ui/Button';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { Counts, FilterChips, MatchStep, Notice, RowsTable, UndoButton, countOf, errorText, num, refreshImported, type Filter } from '../import/import-parts';
import { datesInWords, fieldImportOptions, withFieldMatches } from '../../lib/import-field-matches';
import { useProjectTaskFields } from '../../lib/useProjectTaskFields';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { t, useLanguage } from '../../lib/i18n';

const api = importsApi(apiClient);

/** The rows that go in, under the board column each goes to. */
function ByColumn({ rows, columns }: { rows: RowResult[]; columns: BoardColumnRef[] }) {
  const going = rows.filter((r) => r.status === 'ready' || r.status === 'added');
  if (!going.length) return <p className="text-sm text-ink-2">{t('No new tasks in this file.')}</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-import-columns>
      {columns.map((c) => {
        const mine = going.filter((r) => r.columnId === c.id);
        if (!mine.length) return null;
        return (
          <div key={c.id} role="group" aria-label={c.name} className="min-w-0 rounded-xl border border-line bg-surface-2 p-3">
            <h3 className="mb-2 flex items-center justify-between gap-2 text-sm font-semibold text-ink">
              <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
              <span className="rounded-full bg-surface px-2 py-0.5 text-xs tabular-nums text-ink-2">{num(mine.length)}</span>
            </h3>
            <ul tabIndex={0} aria-label={c.name} className="flex max-h-64 flex-col gap-1.5 overflow-y-auto rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
              {mine.map((r) => (
                <li key={r.rowNumber} className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink">
                  <span dir="auto" className="block [overflow-wrap:anywhere]">{r.label}</span>
                  {(r.warnings ?? []).map((w) => (
                    <span key={w} data-import-warning className="block text-xs font-medium text-warning">{t(w)}</span>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Board Excel (30 Dec 2026): import tasks into the board's own project. Choose the file, match columns only when one
 * isn't recognised, see which column each task goes to, then import. The same checks and rules as the Import page.
 */
export function BoardImportDialog({ project, restores, onClose }: { project: { id: string; name: string }; restores: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const lang = useLanguage();
  const [file, setFile] = useState<ReadFile | null>(null);
  const [matches, setMatches] = useState<Array<string | null>>([]);
  const [matching, setMatching] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [undone, setUndone] = useState<number | null>(null);
  const [filter, setFilter] = useState<Filter>('ready');
  const projectFields = useProjectTaskFields(project.id, true);
  const liveFields = useMemo(() => (projectFields?.fields ?? []).filter((f) => !f.archived), [projectFields]);
  const fieldOptions = useMemo(() => fieldImportOptions(liveFields), [liveFields, lang]);

  const request = (f: ReadFile, m: Array<string | null>) => ({ kind: 'tasks' as const, projectId: project.id, fileName: f.fileName, headers: f.headers, matches: m, rows: f.rows });

  const previewMut = useMutation({
    mutationFn: ({ f, m }: { f: ReadFile; m: Array<string | null> }) => api.preview(request(f, m)),
    onSuccess: (p) => {
      setPreview(p);
      setMatching(false);
      setFilter(p.counts.ready ? 'ready' : p.counts.problems ? 'problem' : 'all');
    },
    onError: () => setMatching(true),
  });
  const readMut = useMutation({
    mutationFn: (chosen: File) => api.read('tasks', chosen),
    onSuccess: (f) => {
      const m = withFieldMatches(liveFields, f.headers, f.matches, f.listOnly);
      setFile(f);
      setMatches(m);
      const unknown = f.headers.some((h, i) => h.trim() && !m[i] && !f.listOnly?.[i]);
      const missing = f.fields.some((x) => x.required && !m.includes(x.key));
      if (unknown || missing) setMatching(true);
      else previewMut.mutate({ f, m });
    },
  });
  const runMut = useMutation({
    mutationFn: () => api.run(request(file!, matches)),
    onSuccess: (o) => {
      setOutcome(o);
      setFilter(o.counts.added ? 'ready' : o.counts.problems ? 'problem' : 'all');
      refreshImported(qc, 'tasks');
    },
  });
  const templateMut = useMutation({ mutationFn: () => api.projectTemplate(project.id), onSuccess: (blob) => downloadBlob(fileNameOf(blob) ?? 'import-template.xlsx', blob) });
  const problemsMut = useMutation({
    mutationFn: () => {
      const byRow = new Map(file!.rows.map((r) => [r.rowNumber, r.cells]));
      const rows = (outcome ?? preview)!.rows.filter((r) => r.status === 'problem').map((r) => ({ rowNumber: r.rowNumber, cells: datesInWords(liveFields, matches, byRow.get(r.rowNumber) ?? []), problems: r.problems ?? [] }));
      return api.problems('tasks', file!.headers, rows);
    },
    onSuccess: (blob) => downloadBlob(fileNameOf(blob) ?? 'MICO360 tasks to fix.xlsx', blob),
  });

  const busy = readMut.isPending || previewMut.isPending;
  // While the tasks are being saved the window stays, so the result (and Undo) is always seen.
  const close = () => {
    if (!runMut.isPending) onClose();
  };
  const dialogRef = useDialog(close);
  const again = () => {
    setFile(null);
    setPreview(null);
    setOutcome(null);
    setUndone(null);
    setMatching(false);
    readMut.reset();
    previewMut.reset();
    runMut.reset();
    problemsMut.reset();
  };
  const step = outcome ? 'done' : matching && file ? 'match' : preview ? 'preview' : 'file';
  // Each step starts at its heading: the button that led here is gone.
  const headRef = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    headRef.current?.focus();
  }, [step]);

  const rows = (outcome ?? preview)?.rows ?? [];
  const columns = (outcome ?? preview)?.columns ?? [];
  const problems = (outcome ?? preview)?.counts.problems ?? 0;
  const tall = 'touch-wide:!min-h-11 max-sm:!min-h-11';
  const fixButton = problems ? (
    <Button type="button" variant="secondary" onClick={() => problemsMut.mutate()} loading={problemsMut.isPending} className={tall}>{t('Download the rows with problems')}</Button>
  ) : null;

  return (
    <ModalPortal>
      <div className={dialogLayer('wide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={step === 'file' && !busy ? close : undefined} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="board-import-title" className={`card relative flex ${dialogPanel('wide')} animate-scale-in flex-col overflow-hidden`}>
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <h2 ref={headRef} tabIndex={-1} id="board-import-title" className="font-display text-lg font-semibold text-ink outline-none">{step === 'done' ? t('Import finished') : t('Import tasks from Excel')}</h2>
              <p className="mt-0.5 text-sm text-ink-2"><NameInText text={t('Into {name}.')} name={project.name} /></p>
            </div>
            <button type="button" onClick={close} disabled={runMut.isPending} aria-label={t('Close')} className="grid h-9 w-9 flex-none place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink disabled:opacity-50 max-sm:h-11 max-sm:w-11 touch-wide:h-11 touch-wide:w-11">✕</button>
          </div>

          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5">
            {step === 'file' ? (
              <>
                <ol className="flex list-decimal flex-col gap-4 ps-5 text-sm text-ink">
                  <li>
                    <p>{t('Download the template. It has this project’s columns, categories and team, with two sample rows.')}</p>
                    <Button type="button" variant="secondary" onClick={() => templateMut.mutate()} loading={templateMut.isPending} className={`mt-2 ${tall}`}>{t('Download the template')}</Button>
                  </li>
                  <li>
                    <label htmlFor="board-import-file">{t('Fill it in, save it, then choose it here.')}</label>
                    <input
                      id="board-import-file"
                      type="file"
                      accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                      disabled={busy}
                      aria-describedby="board-import-hint"
                      onChange={(e) => {
                        const chosen = e.target.files?.[0];
                        e.target.value = '';
                        if (chosen) readMut.mutate(chosen);
                      }}
                      className="mt-2 block w-full text-sm text-ink file:me-3 file:min-h-10 file:rounded-lg file:border file:border-line file:bg-surface file:px-3 file:py-2 file:text-sm file:font-semibold file:text-ink hover:file:border-brand disabled:opacity-60 max-sm:file:min-h-11"
                    />
                    <p id="board-import-hint" className="mt-1 text-xs text-ink-2">{t('An Excel (.xlsx) or CSV file, up to 1,000 rows. The first row holds the column names.')}</p>
                  </li>
                </ol>
                <p className="text-sm text-ink-2">{t('A task with the same title as one already in the project is skipped. Nothing is saved until you choose Import.')}</p>
                {busy ? <Notice tone="info">{t('Reading the file…')}</Notice> : null}
                {readMut.isError ? <Notice>{errorText(readMut.error)}</Notice> : null}
                {templateMut.isError ? <Notice>{errorText(templateMut.error)}</Notice> : null}
              </>
            ) : null}

            {step === 'match' && file ? (
              <MatchStep
                file={file}
                matches={matches}
                extraFields={fieldOptions}
                onChange={(i, key) => setMatches((m) => m.map((x, j) => (j === i ? key : x === key && key ? null : x)))}
                onBack={again}
                onPreview={() => previewMut.mutate({ f: file, m: matches })}
                busy={previewMut.isPending}
                error={previewMut.isError ? errorText(previewMut.error) : null}
              />
            ) : null}

            {step === 'preview' && preview ? (
              <>
                <Counts ready={preview.counts.ready} skipped={preview.counts.skipped} problems={preview.counts.problems} />
                <FilterChips value={filter} onChange={setFilter} />
                {filter === 'ready' ? <ByColumn rows={rows} columns={columns} /> : <RowsTable rows={rows} filter={filter} />}
                {runMut.isError ? <Notice>{errorText(runMut.error)}</Notice> : null}
                {problemsMut.isError ? <Notice>{errorText(problemsMut.error)}</Notice> : null}
              </>
            ) : null}

            {step === 'done' && outcome ? (
              <>
                <p role="status" className="text-sm text-ink">
                  {undone !== null
                    ? t('Import undone: {items} taken off the board.', { items: countOf(undone, 'tasks') })
                    : t('{added} added. {skipped} already here (skipped). {problems} with problems (not imported).', { added: countOf(outcome.counts.added, 'tasks'), skipped: num(outcome.counts.skipped), problems: num(outcome.counts.problems) })}
                </p>
                {undone === null ? (
                  <>
                    <FilterChips value={filter} onChange={setFilter} />
                    {filter === 'ready' ? <ByColumn rows={rows} columns={columns} /> : <RowsTable rows={rows} filter={filter} />}
                    {outcome.batch.canUndo ? <p className="text-sm text-ink-2">{t('Changed your mind? You can undo this import for 24 hours, here or on the Import page.')}</p> : null}
                  </>
                ) : null}
                {problemsMut.isError ? <Notice>{errorText(problemsMut.error)}</Notice> : null}
              </>
            ) : null}
          </div>

          {step === 'preview' && preview ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
              <Button type="button" variant="secondary" onClick={again} disabled={runMut.isPending} className={tall}>{t('Choose another file')}</Button>
              <Button type="button" variant="secondary" onClick={() => setMatching(true)} disabled={runMut.isPending} className={tall}>{t('Change columns')}</Button>
              {fixButton}
              <Button type="button" onClick={() => runMut.mutate()} loading={runMut.isPending} disabled={preview.counts.ready === 0} className={tall}>{t('Import {items}', { items: countOf(preview.counts.ready, 'tasks') })}</Button>
            </div>
          ) : null}
          {step === 'done' && outcome ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
              {undone === null && outcome.batch.canUndo ? <UndoButton batch={outcome.batch} kind="tasks" restores={restores} onUndone={setUndone} /> : null}
              {undone === null ? fixButton : null}
              <Button type="button" onClick={onClose} className={tall}>{t('Done', undefined, 'finish')}</Button>
            </div>
          ) : null}
        </div>
      </div>
    </ModalPortal>
  );
}
