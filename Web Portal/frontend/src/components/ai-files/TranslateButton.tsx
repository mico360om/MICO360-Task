import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../api/client';
import { aiFilesApi } from '../../api/ai-files';
import { TOUCH_TALL } from '../../lib/touch';
import { aiProblem, untilDone } from './ai-job-poll';
import { currentLang, msg, t } from '../../lib/i18n';

/**
 * The button's words in both languages (an English reader may want Arabic and the other way round). In Arabic the
 * Arabic alone (its catalog entry is the same words).
 */
function Both({ ar, en }: { ar: string; en: string }) {
  if (currentLang() === 'ar') return <span>{t(en)}</span>;
  return (
    <span>
      <span lang="ar" dir="rtl">{ar}</span> · {en}
    </span>
  );
}
const WORDS = {
  translatedByAi: msg('Translated by AI'),
  showOriginal: msg('Show original'),
  translating: msg('Translating…'),
  translate: msg('Translate'),
};


/**
 * AI lane D: "Translate" — only when pressed. The translation shows under the original (never instead of it), marked
 * "Translated by AI", with "Show original" to hide it again. Arabic reads right to left (dir="auto"). Repeats are
 * answered from the server's kept translations at once.
 */
export default function TranslateButton({ kind, id, className = '' }: { kind: 'comment' | 'task' | 'note'; id: string; className?: string }) {
  const [state, setState] = useState<{ phase: 'idle' | 'working' | 'shown'; text?: string; target?: 'en' | 'ar'; problem?: string }>({ phase: 'idle' });
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  async function translate() {
    stop.current?.abort();
    const controller = new AbortController();
    stop.current = controller;
    const retry = !!state.problem;
    setState({ phase: 'working' });
    try {
      const done = await untilDone(
        (first) => aiFilesApi(apiClient).translate(kind, id, { retry: first && retry }),
        controller.signal,
      );
      if (done.status === 'done') setState({ phase: 'shown', text: done.text, target: done.target });
    } catch (err) {
      if (controller.signal.aborted) return;
      setState({ phase: 'idle', problem: aiProblem(err, t('Couldn’t translate this.')) });
    }
  }

  const link = `inline-flex min-h-8 items-center gap-1 rounded-md px-1 text-xs font-medium text-ink-2 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${TOUCH_TALL}`;
  return (
    <div data-ai-translate aria-live="polite" className={`mt-1 ${className}`}>
      {state.phase === 'shown' ? (
        <div className="rounded-lg border border-line bg-ground/60 px-3 py-2">
          <p dir="auto" lang={state.target} data-translation className="whitespace-pre-wrap break-words text-start text-sm leading-relaxed text-ink">
            {state.text}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-ink-3">
            <Both ar="مترجم بالذكاء الاصطناعي" en={WORDS.translatedByAi} />
            <button type="button" className={link} onClick={() => setState({ phase: 'idle' })}>
              <Both ar="إظهار الأصل فقط" en={WORDS.showOriginal} />
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={link} onClick={() => void translate()} disabled={state.phase === 'working'} aria-busy={state.phase === 'working'}>
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 5h8M8 3v2m2 0c-.6 3.6-2.8 6.6-6 8m2-4c1.2 2 3 3.6 5 4.5M13 21l4-9 4 9m-6.8-3h5.6" />
          </svg>
          {state.phase === 'working' ? (
            <Both ar="جارٍ الترجمة…" en={WORDS.translating} />
          ) : (
            <Both ar="ترجمة" en={WORDS.translate} />
          )}
        </button>
      )}
      {state.problem ? (
        <p role="alert" className="mt-1 text-xs text-danger">
          {state.problem}
        </p>
      ) : null}
    </div>
  );
}
