import { useEffect, useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiFilesApi } from '../../api/ai-files';
import { invalidateTaskQueries } from '../../lib/task-cache';
import { TOUCH_TALL } from '../../lib/touch';
import { Button } from '../ui/Button';
import { aiProblem, untilDone } from './ai-job-poll';

interface FileFacts {
  amount: number | null;
  currency: string | null;
  invoiceNumber: string | null;
  poNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  supplier: string | null;
  customer: string | null;
  references: string[];
  summary: string | null;
}
interface Suggestion {
  fieldId: string;
  fieldName: string;
  display: string;
  currentDisplay: string | null;
  preselected: boolean;
}
type ReadAnswer = { status: 'done'; facts: FileFacts; found: boolean; method: string | null; readAt: string; suggestions: Suggestion[]; canFill: boolean } | { status: 'working' } | { status: 'none' };
type Done = Extract<ReadAnswer, { status: 'done' }>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : d;
};
const amountText = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });

/** The facts as rows people read ("Amount: 1,250.5 OMR"); only what was found. */
export function factRows(f: FileFacts): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  if (f.amount !== null) rows.push(['Amount', `${amountText(f.amount)}${f.currency ? ` ${f.currency}` : ''}`]);
  if (f.invoiceNumber) rows.push(['Invoice number', f.invoiceNumber]);
  if (f.poNumber) rows.push(['PO number', f.poNumber]);
  if (f.invoiceDate) rows.push(['Date', day(f.invoiceDate)]);
  if (f.dueDate) rows.push(['Due', day(f.dueDate)]);
  if (f.supplier) rows.push(['From', f.supplier]);
  if (f.customer) rows.push(['To', f.customer]);
  if (f.references.length) rows.push([f.references.length === 1 ? 'Reference' : 'References', f.references.join(', ')]);
  return rows;
}

/**
 * AI lane D: "Read this file" on a task's PDF or photo — only when pressed. "Found in this file" lists the key facts;
 * where a project field matches by name and type, the person ticks what to fill (a field that already has a value
 * starts unticked) and fills them in one click. Nothing is ever filled by itself.
 */
export default function FileFactsButton({ fileId, filename }: { fileId: string; filename: string; mimeType: string }) {
  const qc = useQueryClient();
  const headingId = useId();
  const [phase, setPhase] = useState<'idle' | 'working' | 'shown'>('idle');
  const [result, setResult] = useState<Done | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const [filled, setFilled] = useState<string | null>(null);
  const [filling, setFilling] = useState(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  async function read(again = false) {
    stop.current?.abort();
    const controller = new AbortController();
    stop.current = controller;
    const retry = !!problem;
    setPhase('working');
    setProblem(null);
    setFilled(null);
    try {
      const done = await untilDone(
        (first) => aiFilesApi(apiClient).read<ReadAnswer>(fileId, first ? { again, retry } : {}),
        controller.signal,
      );
      if (done.status !== 'done') throw new Error('Couldn’t read this file. Try again.');
      setResult(done);
      setTicked(new Set(done.suggestions.filter((s) => s.preselected).map((s) => s.fieldId)));
      setPhase('shown');
    } catch (err) {
      if (controller.signal.aborted) return;
      setPhase(result ? 'shown' : 'idle');
      setProblem(aiProblem(err, 'Couldn’t read this file.'));
    }
  }

  async function fill() {
    if (!result || ticked.size === 0) return;
    setFilling(true);
    setProblem(null);
    try {
      const out = await aiFilesApi(apiClient).fill(fileId, [...ticked]);
      setFilled(`Filled ${out.filled.join(', ')}.`);
      setResult({ ...result, suggestions: result.suggestions.filter((s) => !ticked.has(s.fieldId)) });
      setTicked(new Set());
      void invalidateTaskQueries(qc);
    } catch (err) {
      setProblem(aiProblem(err, 'Couldn’t fill the fields.'));
    } finally {
      setFilling(false);
    }
  }

  const link = `inline-flex min-h-8 items-center gap-1 rounded-md px-1 text-xs font-medium text-ink-2 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60 ${TOUCH_TALL}`;
  const rows = result ? factRows(result.facts) : [];
  return (
    <div data-ai-read-file className="ps-[3.125rem]" aria-live="polite">
      {phase !== 'shown' ? (
        <button type="button" className={link} onClick={() => void read()} disabled={phase === 'working'} aria-busy={phase === 'working'} aria-label={phase === 'working' ? `Reading ${filename}…` : `Read ${filename} with AI`}>
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
            <path d="M14 3v5h5M9 13h6M9 17h4" />
          </svg>
          {phase === 'working' ? 'Reading the file…' : 'Read this file'}
        </button>
      ) : null}
      {phase === 'shown' && result ? (
        <section aria-labelledby={headingId} className="mt-1 rounded-lg border border-line bg-ground/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 id={headingId} className="text-xs font-semibold uppercase tracking-wide text-ink-2">
              Found in this file
            </h4>
            <span className="text-[11px] text-ink-3">Found by AI — check before you use it</span>
          </div>
          {result.facts.summary ? (
            <p dir="auto" className="mt-1 text-start text-sm text-ink">
              {result.facts.summary}
            </p>
          ) : null}
          {rows.length ? (
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
              {rows.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-ink-3">{label}</dt>
                  <dd dir="auto" className="break-words text-start font-medium text-ink">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-2 text-sm text-ink-2">Nothing like an amount, invoice or PO number was found in this file.</p>
          )}
          {result.canFill && result.suggestions.length ? (
            <fieldset className="mt-3 border-t border-line pt-2">
              <legend className="text-xs font-semibold text-ink-2">Fill this task’s fields?</legend>
              <ul className="mt-1 flex flex-col gap-1">
                {result.suggestions.map((s) => (
                  <li key={s.fieldId}>
                    <label className={`flex min-h-8 cursor-pointer items-start gap-2 text-sm ${TOUCH_TALL}`}>
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 flex-none accent-[rgb(var(--c-brand))]"
                        checked={ticked.has(s.fieldId)}
                        onChange={(e) =>
                          setTicked((t) => {
                            const next = new Set(t);
                            if (e.target.checked) next.add(s.fieldId);
                            else next.delete(s.fieldId);
                            return next;
                          })
                        }
                      />
                      <span className="min-w-0">
                        <span className="font-medium text-ink">{s.fieldName}:</span> <bdi>{s.display}</bdi>{' '}
                        <span className="text-xs text-ink-3">{s.currentDisplay === null ? '(empty now)' : <>(now <bdi>{s.currentDisplay}</bdi>)</>}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="mt-2">
                <Button size="sm" onClick={() => void fill()} disabled={ticked.size === 0} loading={filling}>
                  {ticked.size === 1 ? 'Fill 1 field' : `Fill ${ticked.size} fields`}
                </Button>
              </div>
            </fieldset>
          ) : null}
          {filled ? <p className="mt-2 text-sm text-success">{filled}</p> : null}
          <div className="mt-2 flex flex-wrap gap-x-3">
            <button type="button" className={link} onClick={() => void read(true)}>
              Read again
            </button>
            <button type="button" className={link} onClick={() => setPhase('idle')}>
              Hide
            </button>
          </div>
        </section>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-1 text-xs text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
