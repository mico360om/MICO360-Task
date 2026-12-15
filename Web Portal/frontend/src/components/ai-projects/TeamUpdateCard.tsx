import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../api/client';
import { aiProjectsApi, waitForJob, type StatusAnswer, type StatusReport } from '../../api/ai-projects';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { Sparkle } from './parts';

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
          setNote(j?.error?.message ?? 'The AI is taking longer than usual. This is the plain version.');
        }
      } else {
        setAiState('plain');
        setNote(a.ai === 'off' ? 'AI is not set up, so this is the plain version from the project’s figures.' : a.ai === 'limit' ? 'Your AI limit is used up for now, so this is the plain version.' : null);
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setPhase(report ? 'shown' : 'idle');
        setError(err instanceof Error ? err.message : 'The update could not be made right now.');
      }
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNote('Copied.');
    } catch {
      setNote('Copy didn’t work here. Select the text and copy it.');
    }
  }

  async function pdf() {
    if (!report) return;
    setBusyPdf(true);
    try {
      const blob = await api.statusPdf(projectId, report, aiState === 'done');
      downloadBlob(fileNameOf(blob) ?? 'Team update.pdf', blob);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The PDF could not be made.');
    } finally {
      setBusyPdf(false);
    }
  }

  const rtl = answer?.lang === 'ar';
  const btn = 'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-brand transition-colors hover:border-brand disabled:opacity-50 touch-wide:!min-h-11';
  return (
    <section aria-labelledby="ai-team-update" data-ai-team-update className="card card-pad sm:p-5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 id="ai-team-update" className="eyebrow flex items-center gap-1.5 text-brand"><Sparkle />Team update</h2>
        <span className="rounded-full bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-2">For the team — not for clients</span>
        <div className="ms-auto flex flex-wrap gap-2">
          {report ? (
            <>
              <button type="button" className={btn} onClick={() => void copy()}>Copy</button>
              <button type="button" className={btn} onClick={() => void pdf()} disabled={busyPdf}>{busyPdf ? 'Making PDF…' : 'Download PDF'}</button>
            </>
          ) : null}
          <button type="button" className={btn} onClick={() => void generate()} disabled={phase === 'loading'} data-generate-update>
            {phase === 'loading' ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand/30 border-t-brand" aria-hidden /> : <Sparkle />}
            {phase === 'loading' ? 'Working…' : report ? 'Refresh' : 'Generate update'}
          </button>
        </div>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      {report ? (
        <div dir={rtl ? 'rtl' : undefined} className="space-y-3 text-sm text-ink-2" aria-live="polite">
          <p data-update-headline dir="auto" className="font-semibold text-ink">{report.headline}</p>
          <p dir="auto">{report.progress}</p>
          <Part title={rtl ? 'المخاطر' : 'Risks'} items={report.risks} />
          <Part title={rtl ? 'المتأخر' : 'Late'} items={report.late} empty={rtl ? 'لا يوجد شيء متأخر.' : 'Nothing is late.'} />
          <Part title={rtl ? 'الخطوات التالية' : 'Next steps'} items={report.nextSteps} />
        </div>
      ) : phase === 'loading' ? (
        <div role="status" aria-label="Making the update" className="skeleton h-20 rounded-lg" />
      ) : (
        <p className="text-sm text-ink-3">Progress, risks, late items and next steps in plain words, ready to copy or download.</p>
      )}
      <p className="mt-3 text-xs text-ink-3" data-ai-state={aiState ?? ''}>
        {aiState === 'writing' ? 'The AI is wording a clearer version — this can take a minute or two. You can keep working.' : aiState === 'done' ? 'Worded by AI from the project’s figures; every number was checked.' : note ?? ''}
        {aiState !== 'writing' && note && aiState === 'done' ? ` ${note}` : ''}
      </p>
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
