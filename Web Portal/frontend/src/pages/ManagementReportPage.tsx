import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi, type ManagementReportDetail, type ManagementSendResult, type SummaryItem, type SummaryPart, type TemplateLang } from '../api/monthly-reports';
import { SendHistory, VersionList } from '../components/monthly-reports/management/History';
import { NotesDialog } from '../components/monthly-reports/management/NotesDialog';
import { PlanDialog } from '../components/monthly-reports/management/PlanDialog';
import { PrintPdfButton } from '../components/monthly-reports/management/PrintPdfButton';
import { CondensedList, KpiGrid, KpiTiles, MissingList, MonthOnMonth } from '../components/monthly-reports/management/ReportContent';
import { ReportSections, SectionLinks } from '../components/monthly-reports/management/ReportSections';
import { StatusCard } from '../components/monthly-reports/management/StatusCard';
import { SummarySection } from '../components/monthly-reports/management/SummarySection';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DownloadPdfButton } from '../components/ui/DownloadPdfButton';
import { PageHeader } from '../components/ui/PageHeader';
import { PageProblem, isMissing } from '../components/ui/PageProblem';
import { ApiError } from '../lib/api-client';
import { useCompanyTimeZone } from '../lib/company-clock';
import { dateTimeText } from '../lib/i18n/day-words-l10n';
import { plural, t } from '../lib/i18n';
import { fmtNumber } from '../lib/i18n/format';
import { sectionNumber, sectionTitle } from '../lib/report-sections';
import { sameSummary, scopeWord, summaryBody } from '../lib/management-reports';
import { monthLabel } from '../lib/monthly-reports';

const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));
/** How long the page looks for the AI's wording after a build or a regeneration left the plain summary. */
const AI_WAIT_MS = 3 * 60_000;
const AI_POLL_MS = 15_000;

/**
 * One consolidated monthly management report (design "Consolidated monthly management report", "AI summary",
 * "Distribution"): the cover, the summary, KPIs at a glance, the projects' and departments' approved reports
 * condensed, month on month and what is missing; its versions and when it was sent. Since 21 Dec 2026 its content
 * stands in 12 sections (a report built before keeps its old layout). Administrators edit a draft's summary and note,
 * approve it (it is then locked), build a new version, and send an approved one to management after looking at the
 * distribution preview. A company's Manager does the same for their company, except approving: they ask for it. Everyone who may see it downloads or prints the PDF. The server decides who may do what (`can`).
 */
export function ManagementReportPage() {
  const { id = '' } = useParams();
  // One page per report: following a notice from one report to another starts afresh.
  return <ManagementReportView key={id} id={id} />;
}

function ManagementReportView({ id }: { id: string }) {
  const api = monthlyReportsApi(apiClient);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const timeZone = useCompanyTimeZone();
  const key = MONTHLY_REPORT_KEYS.managementReport(id);
  const location = useLocation();
  // Just built here: the AI's wording may follow.
  const [aiUntil, setAiUntil] = useState(() => ((location.state as { builtNow?: boolean } | null)?.builtNow ? Date.now() + AI_WAIT_MS : 0));
  const [asking, setAsking] = useState<'send' | 'build' | 'approve' | 'notes' | null>(null);
  /** The copy the open window was opened on: a save or an approval is of that one, whatever the page reads meanwhile. */
  const [opened, setOpened] = useState<ManagementReportDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const paused = asking !== null || editing;
  // While a window or the editor is open the page doesn't look for the AI's wording; the time left goes on after.
  useEffect(() => {
    if (!paused) return;
    const from = Date.now();
    return () => setAiUntil((until) => (until > from ? until + (Date.now() - from) : until));
  }, [paused]);
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.managementReport(id),
    enabled: !!id,
    // After a build or regeneration, the AI's wording may follow as a background job: look again for a few minutes.
    refetchInterval: (query) => (!paused && aiUntil > Date.now() && query.state.data?.summarySource === 'plain' ? AI_POLL_MS : false),
  });
  const versions = useQuery({ queryKey: MONTHLY_REPORT_KEYS.managementVersions(id), queryFn: () => api.managementVersions(id), enabled: !!q.data });
  const d = q.data;

  const [summaryBusy, setSummaryBusy] = useState<'save' | TemplateLang | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryNote, setSummaryNote] = useState<string | null>(null);
  /** The summary's save was refused: somebody changed the report since the editor opened. */
  const [summaryChanged, setSummaryChanged] = useState(false);
  const [approveProblem, setApproveProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<ManagementSendResult | null>(null);
  const [printProblem, setPrintProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const put = (next: ManagementReportDetail) => {
    qc.setQueryData(key, next);
    // The lists and versions show 'Prepared with AI'; this report itself is already the server's answer.
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.managementLists });
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.managementVersions(id) });
  };
  const isChanged = (err: unknown) => err instanceof ApiError && err.code === 'REPORT_CHANGED';
  /** Someone else changed or approved it: show it as it is now (the server's words say what happened). */
  const movedOn = (err: unknown): boolean => {
    if (!(err instanceof ApiError) || !['REPORT_CHANGED', 'REPORT_LOCKED', 'ALREADY_APPROVED', 'ALREADY_ASKED'].includes(err.code ?? '')) return false;
    void qc.invalidateQueries({ queryKey: key });
    return true;
  };
  /** The report as it is now (null: it couldn't be read). */
  const newest = async () => {
    const x = await q.refetch();
    return x.isError ? null : (x.data ?? null);
  };

  async function saveSummary(s: Record<SummaryPart, SummaryItem[]>, rev: number) {
    setSummaryBusy('save');
    setSummaryError(null);
    setSummaryNote(null);
    try {
      put(await api.editSummary(id, summaryBody(s), rev));
    } catch (err) {
      movedOn(err);
      setSummaryChanged(isChanged(err));
      setSummaryError(problemOf(err));
      throw err;
    } finally {
      setSummaryBusy(null);
    }
  }

  async function regenerate(lang: TemplateLang) {
    if (!d) return;
    setSummaryBusy(lang);
    setSummaryError(null);
    setSummaryNote(null);
    try {
      const next = await api.regenerate(id, lang);
      put(next);
      // A plain summary back: the server has asked the AI again (when it is on) — look for its wording.
      if (next.summarySource === 'plain') {
        setSummaryNote(t('The plain summary is shown now. When AI is switched on, its wording replaces it in a minute or two.'));
        setAiUntil(Date.now() + AI_WAIT_MS);
      } else if (next.summaryLang === d.summaryLang && next.summarySource === d.summarySource && sameSummary(next.summary, d.summary)) {
        // The same facts in the same language give the same (cached) AI wording: say so rather than seem to do nothing.
        setSummaryNote(t('Nothing changed: the figures and the language are the same, so the same wording was kept.'));
      }
    } catch (err) {
      movedOn(err);
      setSummaryError(problemOf(err));
    } finally {
      setSummaryBusy(null);
    }
  }

  // Who gets it, asked again each time the window opens: the same list the server then sends to.
  const preview = useMutation({ mutationFn: () => api.sendPreview(id) });
  const send = useMutation({
    mutationFn: (planKey: string) => api.send(id, planKey),
    onSuccess: (r) => {
      setSent(r);
      setAsking(null);
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.managementLists });
    },
    onError: (err) => {
      // The list changed since it was shown: show it as it is now, to look at again.
      if (err instanceof ApiError && err.code === 'DISTRIBUTION_CHANGED') preview.mutate();
    },
  });
  const approve = useMutation({
    mutationFn: (rev: number) => api.approveManagement(id, rev),
    onSuccess: (next) => {
      setAsking(null);
      setSaved(t('Approved. This version is locked and can be sent to management.'));
      put(next);
    },
    // Not the copy that was read any more: the question closes, so it is read before it is asked again.
    onError: (err) => {
      if (!movedOn(err)) return;
      setAsking(null);
      setApproveProblem(problemOf(err));
    },
  });
  const askApproval = useMutation({
    mutationFn: () => api.askApproval(id),
    onMutate: () => {
      setSaved(null);
      setApproveProblem(null);
    },
    onSuccess: (next) => {
      setSaved(t('The administrators were asked to approve this version.'));
      put(next);
    },
    onError: (err) => {
      movedOn(err);
      setApproveProblem(problemOf(err));
    },
  });
  const notes = useMutation({
    mutationFn: (x: { note: string; decisions: string; rev: number }) => api.editNotes(id, { note: x.note.trim() || null, decisions: x.decisions.trim() || null, rev: x.rev }),
    onSuccess: (next) => {
      setAsking(null);
      setSaved(t('Saved.'));
      put(next);
    },
    onError: (err) => void movedOn(err),
  });
  const build = useMutation({
    mutationFn: () => api.build(d!.scopeKey, d!.month),
    onSuccess: (next) => {
      setAsking(null);
      // Every version of this scope and month now has a newer one: read them all again.
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.management });
      qc.setQueryData(MONTHLY_REPORT_KEYS.managementReport(next.id), next);
      navigate(`/management-reports/${encodeURIComponent(next.id)}`, { state: { builtNow: true } });
    },
  });

  // A later read that fails keeps the page (and what is being typed), unless the report is gone.
  if ((q.isError && (!d || isMissing(q.error))) || (!q.isLoading && !d)) {
    return isMissing(q.error) ? (
      <PageProblem title={t('This management report isn’t available')} message={t('It doesn’t exist, or you aren’t on its distribution list.')} backTo="/management-reports" backLabel={t('Back to Management reports')} />
    ) : (
      <PageProblem title={t('The management report couldn’t be loaded')} message={problemOf(q.error)} backTo="/management-reports" backLabel={t('Back to Management reports')} onRetry={() => void q.refetch()} retrying={q.isFetching} />
    );
  }
  if (!d) {
    return (
      <div className="flex w-full flex-col gap-4" aria-hidden="true">
        <div className="skeleton h-10 w-2/3 rounded-lg" />
        <div className="skeleton h-24 rounded-xl" />
        <div className="skeleton h-64 rounded-xl" />
      </div>
    );
  }

  const scope = scopeWord(d.scopeKey, d.scopeName);
  const c = d.content;
  const older = d.version < d.newestVersion;
  const sections = !!c.sections;
  const link = d.can.openReports ?? d.can.build;
  // Whoever runs it without being an administrator: a company's Manager.
  const managerRuns = d.can.build && d.can.openReports === false;
  const open = (what: 'approve' | 'notes') => {
    setSaved(null);
    setApproveProblem(null);
    setOpened(d);
    setAsking(what);
  };
  const went = preview.data?.lastSent;
  const openSend = () => {
    send.reset();
    setSent(null);
    setAsking('send');
    preview.mutate();
  };

  return (
    <div className="flex w-full flex-col gap-4" data-management-report-page>
      <div>
        <Breadcrumbs items={[{ label: t('Management reports'), to: '/management-reports' }, { label: <><bdi>{scope}</bdi> · {monthLabel(d.month)}</> }]} />
        <PageHeader
          wrap
          eyebrow={t('Management report')}
          title={<><bdi>{scope}</bdi> · <span className="whitespace-nowrap">{monthLabel(d.month)}</span></>}
          actions={
            <>
              <DownloadPdfButton make={() => api.pdf(id)} fallbackName={`management-report-${d.month}-v${d.version}.pdf`} />
              <PrintPdfButton make={() => { setPrintProblem(null); return api.pdf(id); }} onProblem={(err) => setPrintProblem(problemOf(err))} />
              {d.can.build ? (
                <Button variant="secondary" onClick={() => { build.reset(); setAsking('build'); }}>{t('Build a new version')}</Button>
              ) : null}
              {d.can.send ? (
                <Button onClick={openSend}>{t('Send to management')}</Button>
              ) : null}
            </>
          }
        />
      </div>

      {printProblem ? <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{t('Couldn’t make the PDF: {reason}', { reason: printProblem })}</p> : null}
      {approveProblem ? <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" data-approve-problem>{approveProblem}</p> : null}
      {saved && !sent ? <p role="status" className="rounded-xl bg-success-soft px-3 py-2 text-sm text-ink" data-saved>{saved}</p> : null}
      {older ? (
        <p role="note" className="rounded-xl border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-ink" data-older-version>
          {t('This is version {version}. A newer version ({newest}) exists.', { version: d.version, newest: d.newestVersion })}
        </p>
      ) : null}
      {sent ? (
        <p role="status" className="rounded-xl bg-success-soft px-3 py-2 text-sm text-ink" data-sent>
          {plural(sent.recipients, { one: 'Version {version} was sent to {count} person.', other: 'Version {version} was sent to {count} people.' }, { version: sent.version })}
          {sent.failed ? ` ${plural(sent.failed, { one: '{count} email couldn’t go; that person still got the notice.', other: '{count} emails couldn’t go; those people still got the notice.' })}` : ''}
        </p>
      ) : null}

      <StatusCard
        d={d}
        timeZone={timeZone}
        actions={
          d.can.edit || d.can.approve || d.can.askApproval ? (
            <>
              {d.can.edit ? <Button variant="secondary" onClick={() => { notes.reset(); open('notes'); }} disabled={!!summaryBusy || editing}>{d.note || d.decisions ? t('Edit note and decisions') : t('Add note and decisions')}</Button> : null}
              {d.can.approve ? <Button onClick={() => { approve.reset(); open('approve'); }} disabled={!!summaryBusy || editing}>{t('Approve')}</Button> : null}
              {d.can.askApproval ? <Button onClick={() => askApproval.mutate()} loading={askApproval.isPending} disabled={!!summaryBusy || editing}>{t('Ask for approval')}</Button> : null}
              {editing ? <span className="text-xs text-ink-2 max-sm:basis-full" data-finish-first>{t('Save or cancel the summary first.')}</span> : null}
            </>
          ) : null
        }
      />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] 2xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {sections ? <SectionLinks missing={c.missing.length} side={false} /> : null}
          <SummarySection
            d={d}
            onSave={saveSummary}
            onRegenerate={regenerate}
            busy={summaryBusy}
            error={summaryError}
            note={summaryNote}
            changed={summaryChanged}
            onNewest={newest}
            onEditStart={() => { setSummaryError(null); setSummaryChanged(false); setSummaryNote(null); setSaved(null); setApproveProblem(null); setEditing(true); }}
            onEditEnd={() => { setSummaryError(null); setSummaryChanged(false); setEditing(false); }}
            {...(sections ? { title: <><span className="tabular-nums text-ink-2">{fmtNumber(sectionNumber('summary'))}.</span> {sectionTitle('summary')}</> } : {})}
          >
            {d.note ? (
              <div className="mb-4 rounded-xl border border-brand/30 bg-brand/5 p-3" data-note>
                <h3 className="mb-1 text-sm font-semibold text-ink">{t('Management note')}</h3>
                <p className="max-w-[75ch] whitespace-pre-line text-sm text-ink [overflow-wrap:anywhere]" dir="auto">{d.note}</p>
              </div>
            ) : null}
            {sections ? <div className="mb-4" data-kpis><KpiGrid content={c} /></div> : null}
          </SummarySection>
          {sections ? (
            <ReportSections d={d} />
          ) : (
            <>
              <KpiTiles content={c} />
              <CondensedList id="mr-projects" title={t('Projects')} empty={t('No approved project reports this month.')} reports={c.projects} linkReports={link} />
              <CondensedList id="mr-departments" title={t('Departments')} empty={t('No approved department reports this month.')} reports={c.departments} linkReports={link} />
              <MonthOnMonth rows={c.monthOnMonth} month={d.month} />
            </>
          )}
          <MissingList missing={c.missing} linkReports={link} />
        </div>
        <aside className="flex min-w-0 flex-col gap-4 xl:sticky xl:top-4 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto" aria-label={t('Versions and history')}>
          {sections ? <SectionLinks missing={c.missing.length} side /> : null}
          <VersionList id={d.id} versions={versions.data ?? []} loading={versions.isLoading} failed={versions.isError} onRetry={() => void versions.refetch()} timeZone={timeZone} />
          <SendHistory d={d} timeZone={timeZone} />
        </aside>
      </div>

      {asking === 'send' ? (
        <PlanDialog
          title={t('Send to management?')}
          facts={[
            [t('Report'), <><bdi>{scope}</bdi> · {monthLabel(d.month)}</>],
            [t('Version'), fmtNumber(d.version)],
            [t('When'), t('Now')],
          ]}
          note={
            went
              ? went.sending
                ? t('This version is being sent right now. Wait until that is finished before sending it again.')
                : plural(went.recipients, { one: 'Already sent on {when} to {count} person.', other: 'Already sent on {when} to {count} people.' }, { when: dateTimeText(went.at, timeZone) })
              : null
          }
          blocked={!!went?.sending}
          plan={preview.data}
          loading={preview.isPending}
          problem={send.isError ? problemOf(send.error) : preview.isError ? problemOf(preview.error) : preview.data && !preview.data.people.length ? (managerRuns ? t('Nobody is on this report’s distribution list yet. An administrator can add people.') : t('Nobody is on this report’s distribution list yet. Add people in Monthly reports setup, under Settings & distribution.')) : null}
          confirmLabel={t('Send')}
          busy={send.isPending}
          onConfirm={() => preview.data && send.mutate(preview.data.key)}
          onClose={() => setAsking(null)}
          onRetry={() => preview.mutate()}
        />
      ) : null}
      {asking === 'notes' && opened ? (
        <NotesDialog
          d={opened}
          busy={notes.isPending}
          error={notes.isError ? problemOf(notes.error) : null}
          changed={notes.isError && isChanged(notes.error)}
          onSave={(note, decisions) => notes.mutate({ note, decisions, rev: opened.rev })}
          onReload={async () => {
            const x = await newest();
            if (x) {
              notes.reset();
              setOpened(x);
            }
            return x;
          }}
          onClose={() => setAsking(null)}
        />
      ) : null}
      {asking === 'approve' && opened ? (
        <ConfirmDialog
          title={t('Approve this report?')}
          tone="primary"
          confirmLabel={t('Approve')}
          keepLabel={t('Cancel')}
          busy={approve.isPending}
          error={approve.isError ? problemOf(approve.error) : null}
          onConfirm={() => approve.mutate(opened.rev)}
          onClose={() => setAsking(null)}
        >
          {t('Version {version} is locked after this: its text can’t be edited or written again. A correction is made in a new version.', { version: d.version })}{' '}
          {c.cover.missing ? plural(c.cover.missing, { one: '{count} report is still missing and is not part of it.', other: '{count} reports are still missing and are not part of it.' }) : ''}
        </ConfirmDialog>
      ) : null}
      {asking === 'build' ? (
        <ConfirmDialog
          title={t('Build a new version?')}
          tone="primary"
          confirmLabel={t('Build')}
          keepLabel={t('Cancel')}
          busy={build.isPending}
          error={build.isError ? problemOf(build.error) : null}
          onConfirm={() => build.mutate()}
          onClose={() => setAsking(null)}
        >
          {t('It is made from the reports approved now, as version {version}. It starts as a draft: until it is approved, management keeps seeing the last approved version.', { version: d.newestVersion + 1 })}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
