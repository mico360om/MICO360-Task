import { apiClient } from '../../api/client';
import { useState } from 'react';
import { aiDailyApi, type CatchUp } from '../../api/ai-daily';
import { AnswerFeedback } from '../ai-feedback/AnswerFeedback';
import { failureMessage } from '../task-drawer/save-state';
import { t } from '../../lib/i18n';

/**
 * Dec 2026 "Catch me up": one button under the description — "Where are we and what's next?" from the task's own
 * history (what the person may see). Reading only; nothing is saved. When the AI is off or slow, the plain facts.
 */
export function CatchUpPanel({ taskId }: { taskId: string }) {
  const [answer, setAnswer] = useState<CatchUp | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      setAnswer(await aiDailyApi(apiClient).catchUp(taskId));
      setRound((n) => n + 1);
    } catch (err) {
      setProblem(failureMessage(err, t('Couldn’t catch you up just now.')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={answer ? 'w-full' : undefined} data-testid="catch-up">
      {answer ? null : (
        <button type="button" onClick={() => void run()} disabled={busy} className="tap inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-brand hover:bg-ground disabled:opacity-60 touch-wide:min-h-11">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z" />
            <path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
          </svg>
          {busy ? t('Catching you up…') : t('Catch me up')}
        </button>
      )}
      {problem ? <p role="alert" className="mt-1 rounded-md bg-danger-soft px-2.5 py-1.5 text-xs text-danger">{problem}</p> : null}
      {answer ? (
        <section aria-label={t('Catch me up')} className="rounded-lg border border-line bg-ground/60 p-3 text-sm" dir="auto">
          <h4 className="mb-1 text-xs font-semibold text-ink-2">{t('Where we are')}{answer.source === 'ai' ? t(' · written by AI') : ''}</h4>
          <p className="text-ink">{answer.where}</p>
          {answer.next.length ? (
            <>
              <h4 className="mb-1 mt-2 text-xs font-semibold text-ink-2">{t('What’s next')}</h4>
              <ul className="list-disc ps-5 text-ink">{answer.next.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </>
          ) : null}
          {answer.risks.length ? (
            <>
              <h4 className="mb-1 mt-2 text-xs font-semibold text-warning">{t('Watch out')}</h4>
              <ul className="list-disc ps-5 text-ink">{answer.risks.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </>
          ) : null}
          {answer.note ? <p className="mt-2 text-xs text-ink-2">{answer.note}</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
            <button type="button" onClick={() => void run()} disabled={busy} className="tap font-semibold text-brand hover:underline disabled:opacity-60">{busy ? t('Catching you up…') : t('Again')}</button>
            <button type="button" onClick={() => setAnswer(null)} className="tap text-ink-2 hover:underline">{t('Close')}</button>
            {answer.source === 'ai' ? <AnswerFeedback key={round} feature="catch me up" subjectId={taskId} answer={[answer.where, ...answer.next, ...answer.risks].join('\n')} /> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default CatchUpPanel;
