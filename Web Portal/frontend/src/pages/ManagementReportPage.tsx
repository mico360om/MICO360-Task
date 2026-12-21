import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi, type ManagementReportDetail, type ManagementSendResult, type SummaryItem, type SummaryPart, type TemplateLang } from '../api/monthly-reports';
import { CondensedList, KpiTiles, MissingList, MonthOnMonth } from '../components/monthly-reports/management/ReportContent';
import { SummarySection } from '../components/monthly-reports/management/SummarySection';
import { Badge } from '../components/ui/Badge';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DownloadPdfButton } from '../components/ui/DownloadPdfButton';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { PageProblem, isMissing } from '../components/ui/PageProblem';
import { ApiError } from '../lib/api-client';
import { useCompanyTimeZone } from '../lib/company-clock';
import { dateTimeText, dayText } from '../lib/i18n/day-words-l10n';
import { plural, t } from '../lib/i18n';
import { sameSummary, scopeWord, summaryBody } from '../lib/management-reports';
import { monthLabel } from '../lib/monthly-reports';

const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));
/** How long the page looks for the AI's wording after a build or a regeneration left the plain summary. */
const AI_WAIT_MS = 3 * 60_000;
const AI_POLL_MS = 15_000;

/**
 * One consolidated monthly management report (design "Consolidated monthly management report", "AI summary",
 * "Distribution"): the cover, the summary, KPIs at a glance, the projects' and departments' approved reports
 * condensed, month on month and what is missing; its versions and when it was sent. Administrators edit the summary
 * or have it written again, build a new version, and send it to management (a confirm with the number of people
 * first). Everyone who may see it downloads the PDF. The server decides who may do what (`can`).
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
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.managementReport(id),
    enabled: !!id,
    // After a build or regeneration, the AI's wording may follow as a background job: look again for a few minutes.
    refetchInterval: (query) => (aiUntil > Date.now() && query.state.data?.summarySource === 'plain' ? AI_POLL_MS : false),
  });
  const versions = useQuery({ queryKey: MONTHLY_REPORT_KEYS.managementVersions(id), queryFn: () => api.managementVersions(id), enabled: !!q.data });
  const d = q.data;

  const [summaryBusy, setSummaryBusy] = useState<'save' | TemplateLang | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryNote, setSummaryNote] = useState<string | null>(null);
  const [asking, setAsking] = useState<'send' | 'build' | null>(null);
  const [sent, setSent] = useState<ManagementSendResult | null>(null);

  const put = (next: ManagementReportDetail) => {
    qc.setQueryData(key, next);
    // The lists and versions show 'Prepared with AI'; this report itself is already the server's answer.
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.managementLists });
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.managementVersions(id) });
  };

  async function saveSummary(s: Record<SummaryPart, SummaryItem[]>) {
    setSummaryBusy('save');
    setSummaryError(null);
    setSummaryNote(null);
    try {
      put(await api.editSummary(id, summaryBody(s)));
    } catch (err) {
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
      setSummaryError(problemOf(err));
    } finally {
      setSummaryBusy(null);
    }
  }

  const send = useMutation({
    mutationFn: () => api.send(id),
    onSuccess: (r) => {
      setSent(r);
      setAsking(null);
      void qc.invalidateQueries({ queryKey: key });
    },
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

  if (q.isError || (!q.isLoading && !d)) {
    return isMissing(q.error) ? (
      <PageProblem title={t('This management report isn’t available')} message={t('It doesn’t exist, or you aren’t on its distribution list.')} backTo="/management-reports" backLabel={t('Back to Management reports')} />
    ) : (
      <PageProblem title={t('The management report couldn’t be loaded')} message={problemOf(q.error)} backTo="/management-reports" backLabel={t('Back to Management reports')} onRetry={() => void q.refetch()} retrying={q.isFetching} />
    );
  }
  if (!d) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4" aria-hidden="true">
        <div className="skeleton h-10 w-2/3 rounded-lg" />
        <div className="skeleton h-24 rounded-xl" />
        <div className="skeleton h-64 rounded-xl" />
      </div>
    );
  }

  const scope = scopeWord(d.scopeKey, d.scopeName);
  const c = d.content;
  const older = d.version < d.newestVersion;
  const count = d.recipientCount ?? 0;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4" data-management-report-page>
      <div>
        <Breadcrumbs items={[{ label: t('Management reports'), to: '/management-reports' }, { label: <><bdi>{scope}</bdi> · {monthLabel(d.month)}</> }]} />
        <PageHeader
          wrap
          eyebrow={t('Management report')}
          title={<><bdi>{scope}</bdi> · <span className="whitespace-nowrap">{monthLabel(d.month)}</span></>}
          actions={
            <>
              <DownloadPdfButton make={() => api.pdf(id)} fallbackName={`management-report-${d.month}-v${d.version}.pdf`} />
              {d.can.build ? (
                <Button variant="secondary" onClick={() => { build.reset(); setAsking('build'); }}>{t('Build a new version')}</Button>
              ) : null}
              {d.can.send ? (
                <Button onClick={() => { send.reset(); setSent(null); setAsking('send'); void q.refetch(); }}>{t('Send to management')}</Button>
              ) : null}
            </>
          }
        />
      </div>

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

      <section className="card card-pad" aria-labelledby="mr-cover" data-cover>
        <h2 id="mr-cover" className="sr-only">{t('Cover')}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral">{t('Version {version}', { version: d.version })}</Badge>
          <Badge tone={c.cover.missing ? 'neutral' : 'success'} dot>{t('{approved} of {total} reports approved', { approved: c.cover.approved, total: c.cover.reports })}</Badge>
          {c.cover.missing ? <Badge tone="warning" dot>{plural(c.cover.missing, { one: '{count} report missing', other: '{count} reports missing' })}</Badge> : null}
        </div>
        <p className="mt-2 text-sm text-ink-2">
          {d.builtAuto
            ? t('Built automatically on {when}. Figures as at {date}.', { when: dateTimeText(d.builtAt, timeZone), date: dayText(c.cover.builtOn) })
            : t('Built by {name} on {when}. Figures as at {date}.', { name: d.builtBy ?? t('Removed person'), when: dateTimeText(d.builtAt, timeZone), date: dayText(c.cover.builtOn) })}
        </p>
      </section>

      <SummarySection d={d} onSave={saveSummary} onRegenerate={regenerate} busy={summaryBusy} error={summaryError} note={summaryNote} onEditStart={() => { setSummaryError(null); setSummaryNote(null); }} />
      <KpiTiles content={c} />
      <CondensedList id="mr-projects" title={t('Projects')} empty={t('No approved project reports this month.')} reports={c.projects} linkReports={d.can.build} />
      <CondensedList id="mr-departments" title={t('Departments')} empty={t('No approved department reports this month.')} reports={c.departments} linkReports={d.can.build} />
      <MonthOnMonth rows={c.monthOnMonth} month={d.month} />
      <MissingList missing={c.missing} linkReports={d.can.build} />

      <div className="grid gap-4 md:grid-cols-2">
        <section className="card card-pad" aria-labelledby="mr-versions" data-versions>
          <h2 id="mr-versions" className="mb-2 font-display text-base font-semibold text-ink">{t('Versions')}</h2>
          {versions.isError ? <LoadError what={t('the versions')} onRetry={() => void versions.refetch()} /> : null}
          {versions.isLoading ? <div className="skeleton h-16 rounded-lg" aria-hidden="true" /> : null}
          <ul className="flex flex-col gap-1">
            {(versions.data ?? []).map((v) => (
              <li key={v.id} className="text-sm">
                <Link
                  to={`/management-reports/${encodeURIComponent(v.id)}`}
                  aria-current={v.id === d.id ? 'page' : undefined}
                  className={`flex flex-wrap items-center gap-x-2 rounded-lg px-2 py-1.5 hover:bg-ground ${v.id === d.id ? 'bg-ground font-semibold text-ink' : 'text-ink-2'}`}
                >
                  <span>{t('Version {version}', { version: v.version })}</span>
                  <span className="text-xs">· {dateTimeText(v.builtAt, timeZone)}</span>
                  {v.builtAuto ? <span className="text-xs">· {t('Automatic')}</span> : null}
                  {v.aiMarked ? <span className="text-xs">· {t('Prepared with AI')}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="card card-pad" aria-labelledby="mr-sends" data-sends>
          <h2 id="mr-sends" className="mb-2 font-display text-base font-semibold text-ink">{t('Sent to management')}</h2>
          {d.sends.length ? (
            <ul className="flex flex-col gap-1.5 text-sm">
              {d.sends.map((s, n) => (
                <li key={n} className="text-ink">
                  {dateTimeText(s.sentAt, timeZone)} · {s.auto ? t('Automatic') : <bdi>{s.by ?? t('Removed person')}</bdi>} · {plural(s.recipients, { one: '{count} person', other: '{count} people' })} · {t('Version {version}', { version: s.version })}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">{t('This version hasn’t been sent yet.')}</p>
          )}
        </section>
      </div>

      {asking === 'send' ? (
        <ConfirmDialog
          title={t('Send to management?')}
          tone="primary"
          confirmLabel={t('Send')}
          keepLabel={t('Cancel')}
          busy={send.isPending}
          error={send.isError ? problemOf(send.error) : count === 0 ? t('Nobody is on this report’s distribution list yet. Add people in Monthly reports setup, under Settings & distribution.') : null}
          // Read again as the dialog opens: the count must be the list as it is now.
          confirmDisabled={count === 0 || q.isFetching}
          onConfirm={() => send.mutate()}
          onClose={() => setAsking(null)}
        >
          <span data-recipient-count={count}>
            {plural(count, { one: 'Version {version} goes to {count} person on the distribution list: an email with a sign-in link, and a notice.', other: 'Version {version} goes to {count} people on the distribution list: an email with a sign-in link, and a notice each.' }, { version: d.version })}
          </span>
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
          {t('It is made from the reports approved now, as version {version}. The versions before it are kept.', { version: d.newestVersion + 1 })}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
