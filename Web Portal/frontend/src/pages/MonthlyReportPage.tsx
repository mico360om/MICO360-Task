import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi, type LockedDetails, type MonthlyReportDetail, type ReportFile, type TemplateField } from '../api/monthly-reports';
import { FieldCommentsDialog, CommentsPanel } from '../components/monthly-reports/CommentsPanel';
import { ReportField } from '../components/monthly-reports/ReportField';
import { ReportHistory } from '../components/monthly-reports/ReportHistory';
import { ReportTrends } from '../components/monthly-reports/ReportTrends';
import { OverdueChip } from '../components/monthly-reports/ReportChips';
import { ReviewBar, type ReviewAction } from '../components/monthly-reports/ReviewBar';
import { Badge } from '../components/ui/Badge';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { PageProblem, isMissing } from '../components/ui/PageProblem';
import { ApiError } from '../lib/api-client';
import { useCompanyTimeZone } from '../lib/company-clock';
import { downloadBlob } from '../lib/download';
import { dayText } from '../lib/i18n/day-words-l10n';
import { fmtDate } from '../lib/i18n/format';
import { t } from '../lib/i18n';
import { AUTOSAVE_MS, approveState, clearDraft, isPartMonth, draftToRestore, figuresNoteText, lockText, readDraft, sameAnswers, writeDraft } from '../lib/monthly-report-page';
import { monthLabel, statusTone, statusWord } from '../lib/monthly-reports';
import { useAuthStore } from '../stores/auth-store';

type Tab = 'report' | 'history' | 'trends';
const TABS: Tab[] = ['report', 'history', 'trends'];
const tabLabel = (x: Tab) => (x === 'report' ? t('Report') : x === 'history' ? t('History') : t('Trends'));
/** Answers that need the whole width of a section; the others stand two in a row on a wide screen. */
const WIDE_FIELDS: ReadonlySet<string> = new Set(['TABLE', 'MATRIX', 'AUTO']);
const TOUCH = 'touch-wide:!min-h-11';

type SaveState = { state: 'idle' } | { state: 'saving' } | { state: 'saved'; at: string } | { state: 'unsaved' } | { state: 'offline' } | { state: 'error'; problem: string };
/** `stale`: an approve or return named a copy that is no longer the newest (someone changed it since it was opened). */
type Conflict = { kind: 'version' } | { kind: 'stale' } | { kind: 'locked'; holder: string; until: string | null } | null;

const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));
const isOffline = (err: unknown) => err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
const lockedOf = (err: unknown): Conflict => {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  if (err.code === 'REPORT_VERSION') return { kind: 'version' };
  if (err.code === 'REPORT_LOCKED') {
    const d = (err.details ?? {}) as Partial<LockedDetails>;
    return { kind: 'locked', holder: d.holder?.name || t('Someone else'), until: d.until ?? null };
  }
  return null;
};
const WAITING = ['SUBMITTED', 'UNDER_REVIEW'];

/**
 * One monthly report (design "Submitting", "Statuses", "Automatic data", "Historical comparison", "History and access"):
 * its writers fill it in — saved by itself two seconds after typing stops, one person at a time (the 5-minute lock,
 * with Take over), kept in this browser until the server has it — and submit it; its reviewers read it, comment on
 * fields, return or approve it. Tabs: Report · History · Trends. The server decides who may do what (`can`).
 */
export function MonthlyReportPage({ autosaveMs = AUTOSAVE_MS }: { autosaveMs?: number }) {
  const { id = '' } = useParams();
  // One page per report: going from one report to another (a notice's link) starts afresh — the first one's
  // waiting save goes out on its own way out, with its own id, answers and version.
  return <ReportView key={id} id={id} autosaveMs={autosaveMs} />;
}

function ReportView({ id, autosaveMs }: { id: string; autosaveMs: number }) {
  const api = monthlyReportsApi(apiClient);
  const qc = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const timeZone = useCompanyTimeZone();
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : 'report';
  const key = MONTHLY_REPORT_KEYS.report(id);
  const q = useQuery({ queryKey: key, queryFn: () => api.report(id), enabled: !!id, refetchOnWindowFocus: false });
  const d = q.data;

  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const answersRef = useRef(answers);
  const versionRef = useRef(0);
  const dirtyRef = useRef(false);
  const [save, setSave] = useState<SaveState>({ state: 'idle' });
  const [conflict, setConflict] = useState<Conflict>(null);
  const conflictRef = useRef<Conflict>(null);
  conflictRef.current = conflict;
  const [notice, setNotice] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [busy, setBusy] = useState<ReviewAction | null>(null);
  const [actionProblem, setActionProblem] = useState<string | null>(null);
  const [commentField, setCommentField] = useState<TemplateField | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [seed, setSeed] = useState(0);
  const seeded = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const inFlight = useRef<Promise<boolean> | null>(null);
  /** A file being removed: saves wait for it, so they never list a file that is going (a 400). */
  const removing = useRef<Promise<void> | null>(null);

  // The page's copy of the answers: the server's, or this browser's when it is newer (typed on the copy the server still has).
  useEffect(() => {
    if (!d) return;
    if (seeded.current === seed) {
      // Someone else's save reached us (a refresh) while nothing is waiting here: show it.
      if (d.report.version !== versionRef.current && !dirtyRef.current && !inFlight.current) setSeed((s) => s + 1);
      return;
    }
    seeded.current = seed;
    versionRef.current = d.report.version;
    const kept = readDraft(userId, id);
    const restore = d.can.edit ? draftToRestore(kept, { version: d.report.version, answers: d.answers }) : null;
    if (restore) {
      answersRef.current = restore.answers;
      setAnswers(restore.answers);
      dirtyRef.current = true;
      setSave({ state: 'unsaved' });
      setNotice(t('Your changes that hadn’t reached the server were put back from this browser.'));
      timer.current = window.setTimeout(() => void saveRef.current(), autosaveMs);
      return;
    }
    if (kept) {
      clearDraft(userId, id);
      if (kept.version !== d.report.version && !sameAnswers(kept.answers, d.answers)) setNotice(t('Someone saved a newer copy since your last visit, so the changes kept in this browser weren’t put back.'));
    }
    answersRef.current = d.answers;
    setAnswers(d.answers);
    dirtyRef.current = false;
    // Seeded once per load (seed); autosaveMs is fixed for the page.
  }, [d, seed, id, userId]);

  const saveNow = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    // Wait for every save already on its way (and a file being removed), so two callers never send the same version.
    while (inFlight.current || removing.current) await (inFlight.current ?? removing.current);
    if (!dirtyRef.current) return true;
    if (conflictRef.current) return false;
    const sent = answersRef.current;
    const version = versionRef.current;
    setSave({ state: 'saving' });
    const run = (async () => {
      try {
        const r = await monthlyReportsApi(apiClient).saveAnswers(id, sent, version);
        versionRef.current = r.version;
        if (answersRef.current === sent) {
          dirtyRef.current = false;
          clearDraft(userId, id);
        } else {
          writeDraft(userId, id, { version: r.version, answers: answersRef.current, at: Date.now() });
        }
        setSave({ state: 'saved', at: r.savedAt });
        qc.setQueryData<MonthlyReportDetail>(key, (old) => (old ? { ...old, report: { ...old.report, version: r.version, status: r.status }, lock: { holder: { id: userId, name: '' }, until: r.lock.until, mine: true } } : old));
        return true;
      } catch (err) {
        const c = lockedOf(err);
        if (c) {
          setConflict(c);
          setSave({ state: 'unsaved' });
        } else if (isOffline(err)) {
          setSave({ state: 'offline' });
        } else {
          setSave({ state: 'error', problem: problemOf(err) });
        }
        return false;
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run;
  }, [id, userId, qc]);
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;

  // Nothing is lost when the page closes: a save on the way out (and the browser's copy in any case).
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (dirtyRef.current && !conflictRef.current) void saveRef.current();
    },
    [],
  );
  // Back online: save what waited.
  useEffect(() => {
    const back = () => {
      if (dirtyRef.current && !conflictRef.current) void saveRef.current();
    };
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, []);

  const change = (fieldId: string, value: unknown) => {
    const next = { ...answersRef.current, [fieldId]: value };
    answersRef.current = next;
    setAnswers(next);
    dirtyRef.current = true;
    writeDraft(userId, id, { version: versionRef.current, answers: next, at: Date.now() });
    setSave({ state: 'unsaved' });
    setMissing((m) => (m.length ? m.filter((x) => x !== d?.structure.flatMap((s) => s.fields).find((f) => f.id === fieldId)?.label) : m));
    window.clearTimeout(timer.current);
    if (!conflictRef.current) timer.current = window.setTimeout(() => void saveRef.current(), autosaveMs);
  };

  const reload = async () => {
    window.clearTimeout(timer.current);
    clearDraft(userId, id);
    dirtyRef.current = false;
    setConflict(null);
    setNotice(null);
    setSave({ state: 'idle' });
    await q.refetch();
    setSeed((s) => s + 1);
  };

  const takeOver = useMutation({
    mutationFn: () => api.lock(id, true),
    onSuccess: (lock) => {
      setConflict(null);
      conflictRef.current = null;
      qc.setQueryData<MonthlyReportDetail>(key, (old) => (old ? { ...old, lock } : old));
      if (dirtyRef.current) void saveRef.current();
    },
    onError: (err) => setNotice(problemOf(err)),
  });

  const after = (next: MonthlyReportDetail) => {
    qc.setQueryData(key, next);
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.history(id) });
    void qc.invalidateQueries({ queryKey: ['monthly-reports', 'list'] });
  };

  /**
   * Move the report. Submit, return and approve name the copy on the screen (its version — after Submit's own save,
   * the copy that save made): when someone changed it meanwhile the server refuses (409 REPORT_VERSION) and the page
   * offers Reload, so nobody approves or returns words they never saw. True: done (or an approve refused that way), the
   * dialog closes; a stale Return keeps its dialog and the reviewer's reason.
   */
  const act = async (action: ReviewAction, reason?: string): Promise<boolean> => {
    setActionProblem(null);
    if (action === 'submit' && dirtyRef.current && !(await saveNow())) {
      setActionProblem(t('Your latest changes aren’t saved yet, so the report wasn’t submitted.'));
      return false;
    }
    setBusy(action);
    try {
      const next =
        action === 'submit' ? await api.submit(id, versionRef.current)
        : action === 'recall' ? await api.recall(id)
        : action === 'startReview' ? await api.startReview(id)
        : action === 'return' ? await api.returnReport(id, reason ?? '', versionRef.current)
        : action === 'approve' ? await api.approve(id, versionRef.current)
        : await api.reopen(id, reason ?? '');
      after(next);
      clearDraft(userId, id);
      dirtyRef.current = false;
      setMissing([]);
      setSeed((s) => s + 1);
      setNotice(
        action === 'submit' ? t('Submitted. Its reviewers have been told.')
        : action === 'recall' ? t('Recalled: it is a Draft again.')
        : action === 'startReview' ? t('Review started.')
        : action === 'return' ? t('Returned to its writers with your reason.')
        : action === 'approve' ? t('Approved. Its figures are now final.')
        : t('Reopened: it is back with its writers as Returned.'),
      );
      return true;
    } catch (err) {
      const list = err instanceof ApiError && err.status === 400 ? (err.details as { missing?: unknown } | undefined)?.missing : undefined;
      if (Array.isArray(list)) setMissing(list.filter((x): x is string => typeof x === 'string'));
      const c = lockedOf(err);
      if (c?.kind === 'locked') setConflict(c);
      if (c?.kind === 'version') {
        // A writer's submit: the same banner as a save on an old copy. A reviewer's approve or return: read it again first.
        // Return keeps its dialog open (with the reason as typed), which then says so and offers Reload itself.
        if (action === 'submit') setConflict(c);
        else {
          setConflict({ kind: 'stale' });
          return action !== 'return';
        }
      }
      setActionProblem(problemOf(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const comment = useMutation({
    mutationFn: (v: { body: string; fieldId: string | null }) => api.comment(id, v.body, v.fieldId),
    onSuccess: (next) => {
      // A comment can move the report to Under review: take the new status, keep the answers on the page.
      qc.setQueryData<MonthlyReportDetail>(key, (old) => (old ? { ...next, report: { ...next.report, version: old.report.version } } : next));
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.history(id) });
    },
  });
  const sendComment = (fieldId: string | null) => (body: string) => comment.mutateAsync({ body, fieldId });

  const upload = async (field: TemplateField, file: File) => {
    setUploading(field.id);
    setNotice(null);
    try {
      const f = await api.uploadFile(id, field.id, file);
      const ids = Array.isArray(answersRef.current[field.id]) ? (answersRef.current[field.id] as string[]) : [];
      change(field.id, [...ids, f.id]);
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      const c = lockedOf(err);
      if (c?.kind === 'locked') setConflict(c);
      else setNotice(problemOf(err));
    } finally {
      setUploading(null);
    }
  };
  const removeFile = async (f: ReportFile) => {
    setNotice(null);
    window.clearTimeout(timer.current);
    const run = (async () => {
      try {
        await api.removeFile(id, f.id);
        const ids = Array.isArray(answersRef.current[f.fieldId]) ? (answersRef.current[f.fieldId] as string[]) : [];
        change(f.fieldId, ids.filter((x) => x !== f.id));
      } catch (err) {
        const c = lockedOf(err);
        if (c?.kind === 'locked') setConflict(c);
        else setNotice(problemOf(err));
        // Whatever waited goes out now (the file is still there, so listing it is fine).
        if (dirtyRef.current && !conflictRef.current) timer.current = window.setTimeout(() => void saveRef.current(), autosaveMs);
      } finally {
        removing.current = null;
      }
    })();
    removing.current = run;
    await run;
    await qc.invalidateQueries({ queryKey: key });
  };
  const download = async (f: ReportFile) => {
    try {
      downloadBlob(f.name, await api.file(id, f.id));
    } catch (err) {
      setNotice(problemOf(err));
    }
  };

  const pick = (next: Tab) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (next === 'report') n.delete('tab');
        else n.set('tab', next);
        return n;
      },
      { replace: true },
    );
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.indexOf(tab);
    const step = document.documentElement.dir === 'rtl' ? -1 : 1;
    const to = ({ ArrowRight: at + step, ArrowLeft: at - step, Home: 0, End: TABS.length - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = TABS[(to + TABS.length) % TABS.length]!;
    pick(next);
    document.getElementById(`mrp-tab-${next}`)?.focus();
  };

  if (q.isError) {
    return isMissing(q.error) ? (
      <PageProblem title={t('This report isn’t available')} message={t('It doesn’t exist, or it isn’t one of the reports you write or review.')} backTo="/monthly-reports" backLabel={t('Back to Monthly reports')} />
    ) : (
      <PageProblem title={t('The report couldn’t be loaded')} message={problemOf(q.error)} backTo="/monthly-reports" backLabel={t('Back to Monthly reports')} onRetry={() => void q.refetch()} retrying={q.isFetching} />
    );
  }
  if (!d) {
    return (
      <div className="flex w-full flex-col gap-3" aria-hidden="true">
        <div className="skeleton h-10 w-2/3 rounded-lg" />
        <div className="skeleton h-10 w-64 rounded-full" />
        <div className="skeleton h-56 rounded-xl" />
        <div className="skeleton h-40 rounded-xl" />
      </div>
    );
  }

  const r = d.report;
  const liveLock = d.lock && !d.lock.mine && Date.parse(d.lock.until) > Date.now() ? d.lock : null;
  const lockedBy = conflict?.kind === 'locked' ? { name: conflict.holder, until: conflict.until } : liveLock ? { name: liveLock.holder.name, until: liveLock.until } : null;
  const editable = d.can.edit && !lockedBy && conflict?.kind !== 'version';
  const running = d.figuresNote.kind === 'running';
  const partMonth = isPartMonth(d, timeZone);
  const fields = d.structure.flatMap((s) => s.fields);
  const canComment = d.can.comment;
  const hasActions = d.can.submit || d.can.recall || d.can.startReview || d.can.return || d.can.reopen || approveState(d).show;
  const saveWords =
    save.state === 'saving' ? t('Saving…')
    : save.state === 'saved' ? t('Saved · {time}', { time: fmtDate(save.at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }) })
    : save.state === 'unsaved' ? t('Not saved yet')
    : save.state === 'offline' ? t('Offline: your changes are kept in this browser and saved when you’re back online.')
    : save.state === 'error' ? save.problem
    : '';

  return (
    <div className="flex w-full flex-col gap-3" data-monthly-report-page>
      <Breadcrumbs items={[{ label: t('Monthly reports'), to: '/monthly-reports' }, { label: <bdi>{r.name}</bdi> }]} />
      <header className="flex flex-col gap-2">
        <PageHeader wrap title={<><bdi>{r.name || t('Monthly report')}</bdi> · <span className="whitespace-nowrap">{monthLabel(r.month)}</span></>} />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={statusTone(r.status)} dot>{statusWord(r.status)}</Badge>
          {r.overdue ? <OverdueChip /> : null}
          {partMonth ? <Badge tone="info">{t('Part-month')}</Badge> : null}
          <span className="text-ink-2">{r.kind === 'PROJECT' ? t('Project') : t('Department')}</span>
          <span className="text-ink-2">· {t('Due {date}', { date: dayText(r.dueOn) })}</span>
          {d.can.edit ? (
            <span role="status" aria-live="polite" className={`ms-auto text-xs ${save.state === 'error' ? 'text-danger' : 'text-ink-2'}`} data-save-state={save.state}>
              {saveWords}
              {save.state === 'error' ? (
                <button type="button" className="ms-2 font-medium text-brand hover:underline" onClick={() => void saveNow()}>{t('Try again')}</button>
              ) : null}
            </span>
          ) : null}
        </div>
      </header>

      {conflict?.kind === 'version' ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-ink" data-conflict-banner>
          <p className="min-w-0 flex-1">{t('Someone saved a newer copy of this report while you were typing. Reload to see it — your changes since your last save are not kept.')}</p>
          <Button size="sm" variant="secondary" onClick={() => void reload()} className={TOUCH}>{t('Reload')}</Button>
        </div>
      ) : null}
      {conflict?.kind === 'stale' ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-ink" data-stale-banner>
          <p className="min-w-0 flex-1">{t('This report changed since you opened it. Reload to read the latest copy before you approve or return it.')}</p>
          <Button size="sm" variant="secondary" onClick={() => void reload()} className={TOUCH}>{t('Reload')}</Button>
        </div>
      ) : null}
      {lockedBy && d.can.edit ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-info/40 bg-info-soft px-3 py-2 text-sm text-ink" data-lock-banner>
          <p className="min-w-0 flex-1">
            {lockText(lockedBy.name, lockedBy.until, timeZone)} {t('You can read it meanwhile.')}
          </p>
          <Button size="sm" variant="secondary" onClick={() => takeOver.mutate()} loading={takeOver.isPending} className={TOUCH}>{t('Take over')}</Button>
        </div>
      ) : null}
      {running ? (
        <p className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink" data-part-month>
          <span className="font-medium">{figuresNoteText(d.figuresNote, timeZone)}.</span>{' '}
          <span className="text-ink-2">{t('You can submit before the month ends: the report is marked part-month and its figures keep updating until it is approved.')}</span>
        </p>
      ) : null}
      {notice ? <p role="status" className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink">{notice}</p> : null}

      <div role="tablist" aria-label={t('Monthly report')} onKeyDown={onTabKey} className="flex flex-wrap gap-1.5">
        {TABS.map((x) => (
          <button
            key={x}
            id={`mrp-tab-${x}`}
            role="tab"
            type="button"
            aria-selected={tab === x}
            aria-controls="mrp-panel"
            tabIndex={tab === x ? 0 : -1}
            onClick={() => pick(x)}
            className={`min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH} ${tab === x ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink hover:border-brand/40'}`}
          >
            {tabLabel(x)}
          </button>
        ))}
      </div>

      <section id="mrp-panel" role="tabpanel" aria-labelledby={`mrp-tab-${tab}`} className="flex flex-col gap-3">
        {tab === 'report' ? (
          <div className="grid items-start gap-3 2xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-3">
            {!d.can.edit ? (
              <p className={`rounded-lg border px-3 py-2 text-sm text-ink ${r.status === 'APPROVED' ? 'border-success/30 bg-success-soft' : 'border-line bg-surface'}`} data-read-only>
                {r.status === 'APPROVED' ? t('Approved: this report is final.') : WAITING.includes(r.status) ? (d.can.recall ? t('Submitted: recall it to make changes, while no one has started reviewing it.') : t('Read only: you review this report; its writers change it.')) : t('Read only: only its writers change it.')}
              </p>
            ) : null}
            <div lang={r.lang} dir={r.lang === 'ar' ? 'rtl' : 'ltr'} className="flex flex-col gap-3">
              {d.structure.map((s) => (
                <section key={s.id} className="card card-pad grid gap-4 xl:grid-cols-2 xl:gap-x-6" aria-labelledby={`mrs-${s.id}`}>
                  <h2 id={`mrs-${s.id}`} className="font-display text-base font-semibold text-ink xl:col-span-2"><bdi>{s.title}</bdi></h2>
                  {s.fields.map((f) => (
                    <div key={f.id} className={`min-w-0 ${s.fields.length === 1 || WIDE_FIELDS.has(f.type) ? 'xl:col-span-2' : ''}`}>
                    <ReportField
                      field={f}
                      value={answers[f.id]}
                      onChange={(v) => change(f.id, v)}
                      readOnly={!editable}
                      last={d.last?.answers[f.id]}
                      figures={d.figures}
                      lastFigures={d.last?.figures ?? null}
                      files={d.files}
                      comments={d.comments}
                      onComment={canComment ? () => setCommentField(f) : null}
                      onUpload={(file) => void upload(f, file)}
                      onDownload={(file) => void download(file)}
                      onRemoveFile={(file) => void removeFile(file)}
                      uploading={uploading === f.id}
                      missing={missing.includes(f.label)}
                    />
                    </div>
                  ))}
                </section>
              ))}
            </div>
            {hasActions ? (
              <div className="card card-pad sticky bottom-2 z-10">
                <ReviewBar detail={d} busy={busy} problem={actionProblem} onAction={act} onProblemSeen={() => setActionProblem(null)} stale={conflict?.kind === 'stale'} onReload={() => void reload()} />
              </div>
            ) : null}
          </div>
          <div className="min-w-0 2xl:sticky 2xl:top-20">
            <CommentsPanel comments={d.comments} canComment={canComment} onSend={sendComment(null)} busy={comment.isPending && !commentField} problem={!commentField && comment.isError ? problemOf(comment.error) : null} timeZone={timeZone} />
          </div>
          </div>
        ) : tab === 'history' ? (
          <ReportHistory reportId={r.id} structure={d.structure} timeZone={timeZone} />
        ) : (
          <ReportTrends targetKey={r.targetKey} structure={d.structure} />
        )}
      </section>

      {commentField ? (
        <FieldCommentsDialog
          label={commentField.label}
          comments={d.comments.filter((c) => c.fieldId === commentField.id)}
          canComment={canComment}
          onSend={sendComment(commentField.id)}
          busy={comment.isPending}
          problem={comment.isError ? problemOf(comment.error) : null}
          onClose={() => {
            setCommentField(null);
            comment.reset();
          }}
          timeZone={timeZone}
        />
      ) : null}
      {fields.length === 0 ? <p className="text-sm text-ink-2">{t('This report has no fields.')}</p> : null}
    </div>
  );
}
