import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { ASK_MAX, trainingAskApi, type AskLink } from '../../api/training-ask';
import { t } from '../../lib/i18n';
import { Button } from '../ui/Button';
import { failureMessage } from '../task-drawer/save-state';
import type { ChangeHelper, HelperState } from './CourseHelper';
import { TOUCH_MIN } from './training-ui';

/**
 * "Ask about this course": a question, a short answer from the course's own lessons, and links to where it says so.
 * It sits under the lesson, closed until opened, and never covers it. The last answer stays while the person moves
 * about the course; nothing is kept once the page closes. Leaving the lesson stops a question on its way.
 */
export default function CourseHelperPanel({ lessonId, state, onChange }: { lessonId: string; state: HelperState; onChange: ChangeHelper }) {
  const id = useId();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const asking = useRef<AbortController | null>(null);
  useEffect(() => () => asking.current?.abort(), []);

  const { open, last } = state;
  const toggle = () => onChange((s) => ({ ...s, open: !s.open }));

  const ask = async () => {
    const q = question.trim();
    if (!q || busy) return;
    const mine = new AbortController();
    asking.current = mine;
    setBusy(true);
    setProblem(null);
    onChange((s) => ({ ...s, last: null }));
    try {
      const answer = await trainingAskApi(apiClient).ask(lessonId, q, mine.signal);
      if (mine.signal.aborted) return;
      onChange((s) => ({ ...s, last: { question: q, answer } }));
      // A next question typed meanwhile stays.
      setQuestion((now) => (now.trim() === q ? '' : now));
    } catch (err) {
      // Stopped, or the page was left: nothing to say.
      if (!mine.signal.aborted) setProblem(err instanceof TypeError ? t('The helper couldn’t answer this time. Please try again.') : failureMessage(err));
    } finally {
      if (asking.current === mine) {
        asking.current = null;
        setBusy(false);
      }
    }
  };
  const stop = () => {
    asking.current?.abort();
    asking.current = null;
    setBusy(false);
    box.current?.focus();
  };

  return (
    <section data-course-helper aria-labelledby={`${id}-h`} className="card min-w-0">
      <h2 id={`${id}-h`} className="text-sm">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={`${id}-body`}
          className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-4 py-2.5 text-start font-semibold text-ink outline-none hover:bg-ground focus-visible:ring-2 focus-visible:ring-brand/40"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none text-brand">
            <path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z" />
            <path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
          </svg>
          <span className="min-w-0 flex-1">{t('Ask about this course')}</span>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-none text-ink-2 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}>
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </h2>
      <div id={`${id}-body`} hidden={!open} className="border-t border-line px-4 pb-4 pt-3">
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
        >
          <label htmlFor={`${id}-q`} className="text-sm font-semibold text-ink">
            {t('Your question')}
          </label>
          <textarea
            id={`${id}-q`}
            ref={box}
            rows={2}
            dir="auto"
            value={question}
            maxLength={ASK_MAX}
            enterKeyHint="send"
            aria-describedby={`${id}-hint`}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask();
              }
            }}
            className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/30"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p id={`${id}-hint`} className="min-w-0 flex-1 basis-56 text-xs text-ink-2">
              {t('Written by AI, only from the lessons of this course you can open. Your questions and the answers aren’t kept.')}
            </p>
            {busy ? (
              <Button key="stop" type="button" variant="secondary" className={`flex-none ${TOUCH_MIN}`} onClick={stop}>
                {t('Stop')}
              </Button>
            ) : (
              <Button key="ask" type="submit" className={`flex-none ${TOUCH_MIN}`} disabled={!question.trim()}>
                {t('Ask')}
              </Button>
            )}
          </div>
        </form>
        {problem ? (
          <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {problem}
          </p>
        ) : null}
        {/* Always there, so what appears in it is read out. */}
        <div role="status" className="text-sm">
          {busy ? <p className="mt-3 animate-pulse text-ink-2 motion-reduce:animate-none">{t('Looking through the course…')}</p> : null}
          {!busy && last ? (
            <div data-helper-answer className="mt-3 flex flex-col gap-2 rounded-xl bg-ground px-3 py-3">
              <p dir="auto" className="break-words font-semibold text-ink">
                {last.question}
              </p>
              {last.answer.found ? (
                <p dir="auto" className="whitespace-pre-line break-words text-ink">
                  {last.answer.answer}
                </p>
              ) : (
                <p className="text-ink">{t('This course doesn’t say.')}</p>
              )}
              {last.answer.links.length ? (
                <>
                  <p className="text-xs font-semibold text-ink-2">{last.answer.found ? t('Where the course says so') : t('The closest lesson')}</p>
                  <ul className="flex flex-col items-start gap-1">
                    {last.answer.links.map((l) => (
                      <li key={l.path} className="min-w-0 max-w-full">
                        <Link to={l.path} className="inline-flex min-h-6 max-w-full items-center break-words font-semibold text-brand underline underline-offset-2 touch-wide:!min-h-11">
                          <LinkWords link={l} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** "Your tasks · Step 2: Give it to someone". */
function LinkWords({ link }: { link: AskLink }) {
  return (
    <span className="min-w-0">
      <bdi>{link.lessonTitle}</bdi>
      {link.stepNumber ? (
        <>
          <span aria-hidden="true"> · </span>
          <span className="sr-only">, </span>
          <bdi>{link.stepTitle ? t('Step {n}: {title}', { n: link.stepNumber, title: link.stepTitle }) : t('Step {n}', { n: link.stepNumber })}</bdi>
        </>
      ) : null}
    </span>
  );
}
