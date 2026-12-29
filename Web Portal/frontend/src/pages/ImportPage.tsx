import { useProjectTaskFields } from '../lib/useProjectTaskFields';
import { datesInWords, fieldImportOptions, withFieldMatches } from '../lib/import-field-matches';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { projectsApi } from '../api/projects';
import { companiesApi } from '../api/companies';
import { IMPORT_BATCHES_KEY, importsApi, type ImportBatch, type ImportKind, type ImportOutcome, type ImportPreview, type ReadFile } from '../api/imports';
import { Counts, FilterChips, MatchStep, Notice, RowsTable, UndoButton, countOf, errorText, num, refreshImported, when, type Filter } from '../components/import/import-parts';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { FieldLabel, fieldClass } from '../components/ui/Field';
import { downloadBlob, fileNameOf } from '../lib/download';
import { useEffectiveAdmin } from '../lib/manager-view';
import { AdminOnlyPage } from '../components/AdminOnlyPage';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { msg, plural, t, useLanguage } from '../lib/i18n';
import { NameInText } from '../components/company/NameInText';

/**
 * Excel/CSV import (3 Dec 2026): upload a spreadsheet → match its columns → preview (ready / already here /
 * problems) → import. Tasks go into a project (administrators and whoever runs it); users, guest contacts and
 * projects are administrators'. Recent imports below, each with "Undo this import" for 24 hours.
 */
const api = importsApi(apiClient);

const KINDS: Array<{ kind: ImportKind; label: string; title: string; adminOnly: boolean }> = [
  { kind: 'tasks', label: msg('Tasks'), title: msg('Import tasks'), adminOnly: false },
  { kind: 'users', label: msg('Users'), title: msg('Import users'), adminOnly: true },
  { kind: 'guests', label: msg('Guest contacts'), title: msg('Import guest contacts'), adminOnly: true },
  { kind: 'projects', label: msg('Projects'), title: msg('Import projects'), adminOnly: true },
];
const kindInfo = (k: ImportKind) => KINDS.find((x) => x.kind === k)!;

type Step = 'upload' | 'match' | 'preview' | 'done';

function Steps({ step }: { step: Step }) {
  const all: Array<[Step, string]> = [
    ['upload', msg('Upload')],
    ['match', msg('Match columns')],
    ['preview', msg('Preview')],
    ['done', msg('Import')],
  ];
  const at = all.findIndex(([s]) => s === step);
  return (
    <ol className="mb-4 flex flex-wrap gap-2 text-xs font-semibold" aria-label={t('Steps')}>
      {all.map(([s, label], i) => (
        <li key={s} aria-current={i === at ? 'step' : undefined} className={`rounded-full px-3 py-1 ${i === at ? 'bg-brand-gradient text-white' : i < at ? 'bg-surface-2 text-ink' : 'border border-line text-ink-3'}`}>
          {i + 1}. {t(label)}
        </li>
      ))}
    </ol>
  );
}

/** Step 1: what to import, where, and the file. */
function UploadStep(props: {
  kind: ImportKind;
  admin: boolean;
  onKind: (k: ImportKind) => void;
  target: string;
  onTarget: (id: string) => void;
  onRead: (file: ReadFile) => void;
}) {
  const { kind, admin, target, onTarget } = props;
  const fileId = useId();
  const [error, setError] = useState<string | null>(null);
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list(), enabled: kind === 'tasks' });
  const companiesQ = useQuery({ queryKey: ['companies'], queryFn: () => companiesApi(apiClient).list(), enabled: kind === 'guests' && admin });
  const projects = (Array.isArray(projectsQ.data) ? projectsQ.data : []).filter((p) => (admin || p.canManage) && p.status !== 'ARCHIVED');
  const companies = (Array.isArray(companiesQ.data) ? companiesQ.data : []).filter((c) => c.status === 'ACTIVE');
  // One company: it is the one.
  useEffect(() => {
    if (kind === 'guests' && !target && companies.length === 1) onTarget(companies[0]!.id);
  }, [kind, target, companies, onTarget]);
  const readMut = useMutation({ mutationFn: (file: File) => api.read(kind, file), onSuccess: (f) => props.onRead(f), onError: (e) => setError(errorText(e)) });
  const templateMut = useMutation({
    mutationFn: (format: 'xlsx' | 'csv') => api.template(kind, format),
    onSuccess: (blob, format) => downloadBlob(fileNameOf(blob) ?? `MICO360 ${kind} import template.${format}`, blob),
    onError: (e) => setError(errorText(e)),
  });
  const needsTarget = kind === 'tasks' || kind === 'guests';
  const ready = !needsTarget || Boolean(target);
  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-5">
      {admin ? (
        <div role="radiogroup" aria-label={t('What to import')} className="flex flex-wrap gap-2">
          {KINDS.map((k) => (
            <label key={k.kind} className={`flex min-h-9 cursor-pointer items-center rounded-lg border px-3 text-sm font-medium focus-within:ring-2 focus-within:ring-brand/40 touch-wide:min-h-11 ${kind === k.kind ? 'border-brand bg-brand/5 text-brand' : 'border-line text-ink-2 hover:text-ink'}`}>
              <input type="radio" name="import-kind" className="sr-only" checked={kind === k.kind} onChange={() => props.onKind(k.kind)} />
              {t(k.label)}
            </label>
          ))}
        </div>
      ) : null}
      {kind === 'tasks' ? (
        <div className="flex max-w-md flex-col gap-1.5">
          <FieldLabel htmlFor="imp-project" required>{t('Project')}</FieldLabel>
          <select id="imp-project" value={target} onChange={(e) => props.onTarget(e.target.value)} className={fieldClass(false)}>
            <option value="">{t('Choose a project')}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{`${p.name} (${p.code})`}</option>
            ))}
          </select>
          <p className="text-xs text-ink-2">{t('The projects you run. Tasks with the same title as one already in the project are skipped.')}</p>
        </div>
      ) : null}
      {kind === 'guests' ? (
        <div className="flex max-w-md flex-col gap-1.5">
          <FieldLabel htmlFor="imp-company" required>{t('Company')}</FieldLabel>
          <select id="imp-company" value={target} onChange={(e) => props.onTarget(e.target.value)} className={fieldClass(false)}>
            <option value="">{t('Choose a company')}</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id} dir="auto">{c.name}</option>
            ))}
          </select>
          <p className="text-xs text-ink-2">{t('The company whose guest list they join. Guests with the same email or phone already on it are skipped.')}</p>
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <FieldLabel htmlFor={fileId}>{t('Choose a file')}</FieldLabel>
        <input
          id={fileId}
          type="file"
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          disabled={!ready || readMut.isPending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            setError(null);
            if (file) readMut.mutate(file);
          }}
          className="block w-full max-w-md text-sm text-ink file:me-3 file:rounded-lg file:border file:border-line file:bg-surface file:px-3 file:py-2 file:text-sm file:font-semibold file:text-ink hover:file:border-brand disabled:opacity-60"
        />
        <p className="text-xs text-ink-2">
          {t('An Excel (.xlsx) or CSV file, up to 1,000 rows. The first row holds the column names.')}{!ready ? ` ${kind === 'tasks' ? t('Choose the project first.') : t('Choose the company first.')}` : ''}
          {readMut.isPending ? ` ${t('Reading the file…')}` : ''}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ink-2">{t('Start from a template:')}</span>
        <Button type="button" variant="secondary" size="sm" onClick={() => templateMut.mutate('xlsx')} className="touch-wide:!min-h-11">{t('Excel template')}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => templateMut.mutate('csv')} className="touch-wide:!min-h-11">{t('CSV template')}</Button>
      </div>
      {error ? <Notice>{error}</Notice> : null}
    </Card>
  );
}

/** Where to see what was imported. */
function targetLink(kind: ImportKind, batch: ImportBatch): { to: string; label: string } {
  if (kind === 'tasks' && batch.target) return { to: `/projects/${encodeURIComponent(batch.target.id)}`, label: t('Open {name}', { name: batch.target.name }) };
  if (kind === 'users') return { to: '/admin/users', label: t('Open User Management') };
  if (kind === 'guests') return { to: '/admin/guests', label: t('Open Guest contacts') };
  return { to: '/projects', label: t('Open Projects') };
}

function RecentImports() {
  const q = useQuery({ queryKey: IMPORT_BATCHES_KEY, queryFn: () => api.batches() });
  const timeZone = useCompanyTimeZone();
  const batches = Array.isArray(q.data) ? q.data : [];
  // Board Excel (30 Dec 2026): a team member undoes their own import too, but the Recycle Bin is for whoever runs the project.
  const admin = useEffectiveAdmin();
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list(), enabled: batches.some((b) => b.kind === 'tasks' && b.canUndo) });
  const runs = (b: ImportBatch) => admin || b.kind !== 'tasks' || (Array.isArray(projectsQ.data) ? projectsQ.data : []).some((p) => p.id === b.target?.id && p.canManage);
  return (
    <section aria-labelledby="imp-recent" className="mt-8">
      <h2 id="imp-recent" className="mb-2 font-display text-lg font-bold text-ink">{t('Recent imports')}</h2>
      {q.isError ? <Notice>{errorText(q.error)}</Notice> : null}
      {q.isSuccess && batches.length === 0 ? <p className="text-sm text-ink-2">{t('Your imports of the last 30 days appear here, each with Undo for 24 hours.')}</p> : null}
      <ul className="flex flex-col gap-2">
        {batches.map((b) => (
          <li key={b.id}>
            <Card className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-ink [overflow-wrap:anywhere]" dir="auto">
                  {b.target ? t('{kind} → {target}', { kind: t(kindInfo(b.kind).label), target: b.target.name }) : t(kindInfo(b.kind).label)} · <bdi>{b.fileName}</bdi>
                </p>
                <p className="text-ink-2">
                  {t('{when} · {added} added · {skipped} already here · {problems} with problems', { when: when(b.createdAt, timeZone), added: countOf(b.added, b.kind), skipped: num(b.skipped), problems: num(b.problems) })}
                </p>
                {b.undone ? (
                  <div className="text-ink-2">
                    <p>
                      {b.undone.kept.length
                        ? t('Undone {when}: {removed} removed; {kept} kept:', { when: when(b.undone.at, timeZone), removed: countOf(b.undone.removed, b.kind), kept: num(b.undone.kept.length) })
                        : t('Undone {when}: {removed} removed.', { when: when(b.undone.at, timeZone), removed: countOf(b.undone.removed, b.kind) })}
                    </p>
                    {b.undone.kept.length ? (
                      <ul className="list-disc ps-5">
                        {b.undone.kept.map((k, i) => (
                          <li key={i} dir="auto">{`${k.label} — ${k.reason}`}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : b.canUndo ? (
                  <p className="text-ink-2">{t('Undo is possible until {when}.', { when: when(b.undoUntil, timeZone) })}</p>
                ) : null}
              </div>
              {b.canUndo ? <UndoButton batch={b} kind={b.kind} restores={runs(b)} /> : null}
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ImportPage() {
  const admin = useEffectiveAdmin();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const asked = (params.get('kind') ?? 'tasks') as ImportKind;
  const kind: ImportKind = KINDS.some((k) => k.kind === asked) ? asked : 'tasks';
  const refused = kindInfo(kind).adminOnly && !admin;
  const [target, setTarget] = useState(params.get(kind === 'guests' ? 'company' : 'project') ?? '');
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<ReadFile | null>(null);
  const [matches, setMatches] = useState<Array<string | null>>([]);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [sendWelcome, setSendWelcome] = useState(true);
  // Department Management (shared with Birthdays): fill in only empty details of people already here.
  const [fillMissing, setFillMissing] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  // Custom task fields (15 Dec 2026): the project's fields are columns to match too; one named like a field is matched to it.
  const projectFields = useProjectTaskFields(kind === 'tasks' && target ? target : undefined, kind === 'tasks');
  const liveFields = useMemo(() => (projectFields?.fields ?? []).filter((f) => !f.archived), [projectFields]);
  const lang = useLanguage(); // the options' words are in the language in force
  const fieldOptions = useMemo(() => fieldImportOptions(liveFields), [liveFields, lang]);
  const fieldsMatchedFor = useRef<{ file: ReadFile; target: string } | null>(null);
  useEffect(() => {
    if (!file || !projectFields || (fieldsMatchedFor.current?.file === file && fieldsMatchedFor.current.target === target)) return;
    fieldsMatchedFor.current = { file, target };
    // Another project chosen: a column matched to the first one's field goes back to what its name says.
    const known = new Set(liveFields.map((f) => `field:${f.id}`));
    setMatches((m) => withFieldMatches(liveFields, file.headers, m.map((x, i) => (x?.startsWith('field:') && !known.has(x) ? (file.matches[i] ?? null) : x)), file.listOnly));
  }, [file, target, projectFields, liveFields]);

  const request = useMemo(
    () =>
      file
        ? {
            kind,
            ...(kind === 'tasks' ? { projectId: target } : {}),
            ...(kind === 'guests' ? { companyId: target } : {}),
            fileName: file.fileName,
            headers: file.headers,
            matches,
            rows: file.rows,
            ...(kind === 'users' ? { sendWelcome, ...(fillMissing ? { fillMissing } : {}) } : {}),
          }
        : null,
    [file, kind, target, matches, sendWelcome, fillMissing],
  );

  const reset = () => {
    setStep('upload');
    setFile(null);
    setPreview(null);
    setOutcome(null);
    setFilter('all');
  };
  const chooseKind = (k: ImportKind) => {
    reset();
    setTarget('');
    setParams({ kind: k }, { replace: true });
  };

  const previewMut = useMutation({
    mutationFn: () => api.preview(request!),
    onSuccess: (p) => {
      setPreview(p);
      setSendWelcome(p.welcome?.available !== false);
      setFilter('all');
      setStep('preview');
    },
  });
  const runMut = useMutation({
    mutationFn: () => api.run(request!),
    onSuccess: (o) => {
      setOutcome(o);
      setStep('done');
      refreshImported(qc, kind);
    },
  });
  const problemsMut = useMutation({
    mutationFn: () => {
      const byRow = new Map(file!.rows.map((r) => [r.rowNumber, r]));
      const rows = (outcome?.rows ?? preview!.rows)
        .filter((r) => r.status === 'problem')
        .map((r) => ({ rowNumber: r.rowNumber, cells: datesInWords(liveFields, matches, byRow.get(r.rowNumber)?.cells ?? []), problems: r.problems ?? [] }));
      return api.problems(kind, file!.headers, rows);
    },
    onSuccess: (blob) => downloadBlob(fileNameOf(blob) ?? `MICO360 ${kind} to fix.xlsx`, blob),
  });

  const info = kindInfo(kind);
  const title = t(info.title);

  if (refused) return <AdminOnlyPage />;

  const problemCount = outcome ? outcome.counts.problems : (preview?.counts.problems ?? 0);
  return (
    <div>
      <PageHeader eyebrow={t('Import')} title={title} subtitle={t('Bring rows in from an Excel or CSV file. Rows that match something already here are skipped — nothing existing is changed.')} />
      <Steps step={step} />
      {step === 'upload' ? (
        <UploadStep
          kind={kind}
          admin={admin}
          onKind={chooseKind}
          target={target}
          onTarget={setTarget}
          onRead={(f) => {
            setFile(f);
            setMatches(f.matches);
            previewMut.reset();
            setStep('match');
          }}
        />
      ) : null}
      {step === 'match' && file ? (
        <MatchStep
          file={file}
          matches={matches}
          extraFields={kind === 'tasks' ? fieldOptions : []}
          onChange={(i, key) => setMatches((m) => m.map((x, j) => (j === i ? key : x === key && key ? null : x)))}
          onBack={reset}
          onPreview={() => previewMut.mutate()}
          busy={previewMut.isPending}
          error={previewMut.isError ? errorText(previewMut.error) : null}
        >
          {kind === 'users' ? (
            // Design pass: the whole row (words and hint) is the tick box's target, finger-sized on a touch screen.
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg text-sm text-ink" data-fill-missing>
              <input id="imp-fill" type="checkbox" aria-labelledby="imp-fill-title" aria-describedby="imp-fill-hint" className="mt-0.5 h-4 w-4 flex-none accent-brand touch-wide:h-6 touch-wide:w-6" checked={fillMissing} onChange={(e) => setFillMissing(e.target.checked)} />
              <span className="min-w-0">
                <span id="imp-fill-title" className="block font-medium">{t('Fill in missing details for people already here')}</span>
                <span id="imp-fill-hint" className="block text-xs text-ink-2">{t('For someone already here (same email), an empty detail such as Department or Birthday is filled in from the file. Nothing they already have is changed, and undo never removes them.')}</span>
              </span>
            </label>
          ) : null}
        </MatchStep>
      ) : null}
      {step === 'preview' && preview ? (
        <Card className="flex flex-col gap-4 p-4 sm:p-5">
          <div>
            <h2 className="font-display text-lg font-bold text-ink">{t('Preview')}</h2>
            <p className="text-sm text-ink-2">{preview.target ? <><NameInText text={t('Into {name}.')} name={preview.target.name} />{' '}</> : ''}{t('Nothing is saved until you choose Import.')}</p>
          </div>
          <Counts ready={preview.counts.ready} skipped={preview.counts.skipped} problems={preview.counts.problems} />
          {preview.counts.fill ? <p data-fill-count className="text-sm text-ink-2">{plural(preview.counts.fill, { one: 'Of these, {count} person already here gets missing details filled in.', other: 'Of these, {count} people already here get missing details filled in.' }, { count: num(preview.counts.fill) })}</p> : null}
          <FilterChips value={filter} onChange={setFilter} />
          <RowsTable rows={preview.rows} filter={filter} />
          {kind === 'users' ? (
            <div className="flex items-start gap-2 text-sm text-ink">
              <input id="imp-welcome" type="checkbox" aria-describedby="imp-welcome-hint" className="mt-0.5 h-4 w-4 touch-wide:h-6 touch-wide:w-6" checked={sendWelcome} disabled={preview.welcome?.available === false} onChange={(e) => setSendWelcome(e.target.checked)} />
              <div>
                <label htmlFor="imp-welcome" className="font-medium">{t('Send welcome emails now')}</label>
                <p id="imp-welcome-hint" className="text-xs text-ink-2">
                  {preview.welcome?.available === false
                    ? t('Email isn’t set up on this server, so welcome emails can’t be sent now. Send them later from User Management.')
                    : t('Each new person gets a link to set their password. Untick to send them later from User Management.')}
                </p>
              </div>
            </div>
          ) : null}
          {runMut.isError ? <Notice>{errorText(runMut.error)}</Notice> : null}
          {problemsMut.isError ? <Notice>{errorText(problemsMut.error)}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setStep('match')} className="touch-wide:!min-h-11">{t('Back')}</Button>
            {problemCount ? (
              <Button type="button" variant="secondary" onClick={() => problemsMut.mutate()} loading={problemsMut.isPending} className="touch-wide:!min-h-11">{t('Download the rows with problems')}</Button>
            ) : null}
            <Button type="button" onClick={() => runMut.mutate()} loading={runMut.isPending} disabled={preview.counts.ready === 0} className="touch-wide:!min-h-11">
              {t('Import {items}', { items: countOf(preview.counts.ready, kind) })}
            </Button>
          </div>
        </Card>
      ) : null}
      {step === 'done' && outcome ? (
        <Card className="flex flex-col gap-4 p-4 sm:p-5">
          <div role="status">
            <h2 className="font-display text-lg font-bold text-ink">{t('Import finished')}</h2>
            <p className="text-sm text-ink">
              {t('{added} added. {skipped} already here (skipped). {problems} with problems (not imported).', { added: countOf(outcome.counts.added, kind), skipped: num(outcome.counts.skipped), problems: num(outcome.counts.problems) })}
            </p>
            {outcome.counts.filled ? <p data-filled-count className="text-sm text-ink">{plural(outcome.counts.filled, { one: 'Missing details filled in for {count} person already here.', other: 'Missing details filled in for {count} people already here.' }, { count: num(outcome.counts.filled) })}</p> : null}
            {outcome.welcome ? <p className="text-sm text-ink-2">{plural(outcome.welcome.sending, { one: 'Welcome emails are being sent to {count} person.', other: 'Welcome emails are being sent to {count} people.' }, { count: num(outcome.welcome.sending) })}</p> : null}
            {outcome.counts.added ? <p className="text-sm text-ink-2">{t('Changed your mind? “Undo this import” below works for 24 hours.')}</p> : null}
          </div>
          <FilterChips value={filter} onChange={setFilter} />
          <RowsTable rows={outcome.rows} filter={filter} />
          {problemsMut.isError ? <Notice>{errorText(problemsMut.error)}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            {outcome.counts.problems ? (
              <Button type="button" variant="secondary" onClick={() => problemsMut.mutate()} loading={problemsMut.isPending} className="touch-wide:!min-h-11">{t('Download the rows with problems')}</Button>
            ) : null}
            <Link to={targetLink(kind, outcome.batch).to} className="inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm font-semibold text-ink hover:border-brand hover:text-brand touch-wide:min-h-11">
              {targetLink(kind, outcome.batch).label}
            </Link>
            <Button type="button" variant="ghost" onClick={reset} className="touch-wide:!min-h-11">{t('Import another file')}</Button>
          </div>
        </Card>
      ) : null}
      <RecentImports />
    </div>
  );
}
