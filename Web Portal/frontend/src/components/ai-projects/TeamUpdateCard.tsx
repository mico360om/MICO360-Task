import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../api/client';
import { aiProjectsApi, waitForJob, type StatusAnswer, type StatusReport } from '../../api/ai-projects';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { AnswerFeedback } from '../ai-feedback/AnswerFeedback';
import { Sparkle } from './parts';
import { t } from '../../lib/i18n';

type Phase = 'idle' | 'loading' | 'shown';

/**
 * AI for projects · Team update: one click gives a plain-English update for the team — progress, risks, late items and
 * next steps — worked out by the server, worded by the AI in the background (the plain version shows at once and is
 * replaced when the AI's is ready). Copy as text or download a PDF. For the team only, never sent to clients.
 */
export default function TeamUpdateCard({ projectId }: { projectId: string }) {
  const api = aiProjectsApi(apiClient);
  const [phase, setPhase] = useState<Phase>('idle');
  const [answer, setAnswer] = useState<StatusAnswer | null>(null);
  const [report, setReport] = useState<StatusReport | null>(null);
  const [text, setText] = useState('');
  const [aiState, setAiState] = useState<'writing' | 'done' | 'plain' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyPdf, setBusyPdf] = useState(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  async function generate() {
    stop.current?.abort();
    const ctrl = new AbortController();
    stop.current = ctrl;
    setPhase('loading');
    setError(null);
    setNote(null);
    try {
      const a = await api.status(projectId);
      if (ctrl.signal.aborted) return;
      setAnswer(a);
      setReport(a.report);
      setText(a.text);
      setPhase('shown');
      if (a.ai === 'queued' && a.jobId) {
        setAiState('writing');
        const j = await waitForJob(api, a.jobId, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        if (j?.status === 'DONE' && j.report) {
          setReport(j.report);
          setText(j.text ?? a.text);
          setAiState('done');
        } else {
          setAiState('plain');
          setNote(j?.error?.message ?? t('The AI is taking longer than usual. This is the plain version.'));
        }
      } else {
        setAiState('plain');
        setNote(a.ai === 'off' ? t('AI is not set up, so this is the plain version from the project’s figures.') : a.ai === 'limit' ? t('Your AI limit is used up for now, so this is the plain version.') : null);
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setPhase(report ? 'shown' : 'idle');
        setError(err instanceof Error ? err.message : t('The update could not be made right now.'));
      }
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNote(t('Copied.'));
    } catch {
      setNote(t('Copy didn’t work here. Select the text and copy it.'));
    }
  }

  async function pdf() {
    if (!report) return;
    setBusyPdf(true);
    try {
      const blob = await api.statusPdf(projectId, report, aiState === 'done');
      downloadBlob(fileNameOf(blob) ?? t('Team update.pdf'), blob);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('The PDF could not be made.'));
    } finally {
      setBusyPdf(false);
    }
  }

  const rtl = answer?.lang === 'ar';
  // The report's own language (the server wrote it in Arabic or English), not the page's.
  const heads = rtl
    ? { risks: 'المخاطر', late: 'المتأخر', nothingLate: 'لا يوجد شيء متأخر.', next: 'الخطوات التالية' }
    : { risks: 'Risks', late: 'Late', nothingLate: 'Nothing is late.', next: 'Next steps' };
  const btn = 'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-brand transition-colors hover:border-brand disabled:opacity-50 touch-wide:!min-h-11';
  return (
    <section aria-labelledby="ai-team-update" data-ai-team-update className="card card-pad sm:p-5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 id="ai-team-update" className="eyebrow flex items-center gap-1.5 text-brand"><Sparkle />{t('Team update')}</h2>
        <span className="rounded-full bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-2">{t('For the team — not for clients')}</span>
        <div className="ms-auto flex flex-wrap gap-2">
          {report ? (
            <>
              <button type="button" className={btn} onClick={() => void copy()}>{t('Copy')}</button>
              <button type="button" className={btn} onClick={() => void pdf()} disabled={busyPdf}>{busyPdf ? t('Making PDF…') : t('Download PDF')}</button>
            </>
          ) : null}
          <button type="button" className={btn} onClick={() => void generate()} disabled={phase === 'loading'} data-generate-update>
            {phase === 'loading' ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand/30 border-t-brand" aria-hidden /> : <Sparkle />}
            {phase === 'loading' ? t('Working…') : report ? t('Refresh') : t('Generate update')}
          </button>
        </div>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      {report ? (
        <div dir={rtl ? 'rtl' : undefined} className="space-y-3 text-sm text-ink-2" aria-live="polite">
          <p data-update-headline dir="auto" className="font-semibold text-ink">{report.headline}</p>
          <p dir="auto">{report.progress}</p>
          <Part title={heads.risks} items={report.risks} />
          <Part title={heads.late} items={report.late} empty={heads.nothingLate} />
          <Part title={heads.next} items={report.nextSteps} />
        </div>
      ) : phase === 'loading' ? (
        <div role="status" aria-label={t('Making the update')} className="skeleton h-20 rounded-lg" />
      ) : (
        <p className="text-sm text-ink-3">{t('Progress, risks, late items and next steps in plain words, ready to copy or download.')}</p>
      )}
      <p className="mt-3 text-xs text-ink-3" data-ai-state={aiState ?? ''}>
        {aiState === 'writing' ? t('The AI is wording a clearer version — this can take a minute or two. You can keep working.') : aiState === 'done' ? t('Worded by AI from the project’s figures; every number was checked.') : note ?? ''}
        {aiState !== 'writing' && note && aiState === 'done' ? ` ${note}` : ''}
      </p>
      {aiState === 'done' ? <div className="mt-1"><AnswerFeedback key={text} feature="Team update" subjectId={projectId} answer={text} /></div> : null}
    </section>
  );
}

function Part({ title, items, empty }: { title: string; items: string[]; empty?: string }) {
  if (!items.length && !empty) return null;
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-3">{title}</h3>
      {items.length ? (
        <ul className="list-disc space-y-0.5 ps-5">
          {items.map((i, n) => <li key={n} dir="auto">{i}</li>)}
        </ul>
      ) : (
        <p>{empty}</p>
      )}
    </div>
  );
}
