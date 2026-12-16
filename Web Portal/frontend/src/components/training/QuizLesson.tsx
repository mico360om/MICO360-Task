import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { AttemptPaper, AttemptResult, AttemptResultQuestion, LessonDone, LessonView, PaperQuestion } from '../../api/training';
import { ApiError } from '../../lib/api-client';
import { Button, buttonClass } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { CourseFinished } from './CourseFinished';
import { LessonControls } from './LessonNav';
import { ProgressRing } from './ProgressRing';
import { useLearner } from './learner';
import { sideKeys } from './training-queries';
import { ClockIcon, TOUCH_MIN, TickIcon, trainingProblem } from './training-ui';
import { clockLeft, quizFacts } from './training-words';
import { plural, t as tx } from '../../lib/i18n';

/** How soon after a change the answers are saved (and again every few seconds while some are unsaved). */
export const ANSWERS_SAVE_MS = 1_500;
/** The countdown says so when this much time is left. */
const LAST_MINUTE_MS = 60_000;
/** 1.34.1 (row 13): refused as early with no time given, the countdown tries again this much later. */
const EARLY_RETRY_MS = 5_000;

type Answers = Record<string, string[]>;

/** The answers to start from: the saved draft; an ORDER question starts in the order shown (it is always answered). */
export function startingAnswers(paper: AttemptPaper): Answers {
  const out: Answers = {};
  for (const q of paper.questions) out[q.id] = paper.answers[q.id]?.length ? [...paper.answers[q.id]!] : q.kind === 'ORDER' ? q.options.map((o) => o.id) : [];
  return out;
}

export const unansweredOf = (paper: AttemptPaper, answers: Answers) => paper.questions.filter((q) => q.kind !== 'ORDER' && !(answers[q.id]?.length ?? 0));

/** "2 tries left", "no tries left", "try as often as you like". */
const triesText = (left: number | null) => (left === null ? tx('try as often as you like') : left === 0 ? tx('no tries left') : plural(left, { one: '{count} try left', other: '{count} tries left' }));

/**
 * A quiz lesson (owner answer 5; 12 Nov §5; 1.23.36 look). The start page says what to expect — the questions, the
 * pass mark, the tries, the minutes — and what the quiz covers (`covers`: the lessons before it in its module), then
 * Start quiz; then one question a page with Back / Next, Hand in on the last one or once all are answered, a countdown
 * when there is a time limit (handed in by itself at 0); then the result: a ring with the score (no mark on it),
 * "4 of 4 right · pass mark 70%", "Course completed" with the certificate when this finished the course (and Next, to
 * My learning), and the answers — the wrong ones first and open, the right ones folded under "Show the N you got
 * right"; not passed and the answers not shown yet (review M9): which questions were wrong, and Try again. The way
 * on is the lesson page's main button (the panel beside it, the bar on a phone); the questions' Back / Next / Hand in
 * sit in that bar on a phone. `onActivity`: the person did something here (the page's "… done." note goes).
 */
export function QuizLesson({ lesson, onDone, covers = [], onActivity }: { lesson: LessonView; onDone: (done: LessonDone) => void; covers?: string[]; onActivity?: () => void }) {
  const side = useLearner();
  const qc = useQueryClient();
  const quiz = lesson.quiz;
  const [paper, setPaper] = useState<AttemptPaper | null>(null);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [fresh, setFresh] = useState(false);
  // Finished before this visit (read once: the lesson is read again at 100% right after the course is finished here).
  const [finishedBefore] = useState(() => lesson.courseProgressPct >= 100);
  const [busy, setBusy] = useState<'start' | 'last' | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!quiz) return <p className="card card-pad text-sm text-ink-2">{tx('This quiz isn’t ready yet.')}</p>;

  const start = async () => {
    onActivity?.();
    setBusy('start');
    setError(null);
    try {
      const p = await side.api.startAttempt(lesson.id);
      setResult(null);
      setPaper(p);
    } catch (err) {
      setError(trainingProblem(err, tx('Couldn’t start the quiz.')));
    } finally {
      setBusy(null);
    }
  };

  const showLast = async () => {
    if (!quiz.lastAttemptId) return;
    onActivity?.();
    setBusy('last');
    setError(null);
    try {
      setFresh(false);
      setResult(await side.api.result(quiz.lastAttemptId));
    } catch (err) {
      setError(trainingProblem(err, tx('Couldn’t load your last result.')));
    } finally {
      setBusy(null);
    }
  };

  const handedIn = (r: AttemptResult) => {
    onActivity?.();
    setPaper(null);
    setFresh(true);
    setResult(r);
    // The lesson's attempts and best score change: read it again for the start.
    void qc.invalidateQueries({ queryKey: sideKeys.lesson(side, lesson.id), exact: true });
    // Passed: the lesson is done (the course may be finished, a certificate ready).
    if (r.passed) onDone({ courseProgressPct: lesson.courseProgressPct, courseCompleted: r.courseCompleted, certificateId: r.certificateId, nextLessonId: lesson.nextLessonId, moduleDone: null });
  };

  if (paper) return <QuizPaper paper={paper} onResult={handedIn} />;
  if (result) {
    const again = !result.passed && (result.attemptsLeft === null || result.attemptsLeft > 0);
    // Course completed is said when this hand-in finished it (not when an old result is read again).
    const finished = fresh && result.passed && result.courseCompleted && !finishedBefore;
    return (
      <QuizResultView
        result={result}
        courseTitle={lesson.courseTitle}
        finished={finished}
        home={side.base}
        canTryAgain={again}
        busy={busy === 'start'}
        error={error}
        onTryAgain={() => void start()}
      />
    );
  }

  const passed = quiz.best?.passed === true;
  return (
    <section aria-label={tx('Quiz')} className="card card-pad flex flex-col gap-4">
      {passed ? (
        <p className="inline-flex items-center gap-2 font-semibold text-success">
          <TickIcon />
          {tx('You passed with {score}%.', { score: quiz.best!.scorePct })}
        </p>
      ) : (
        <>
          <ul aria-label={tx('About this quiz')} className="flex flex-wrap gap-2">
            {quizFacts(quiz, lesson.minutes).map((f, i) => (
              <li key={i} className="inline-flex items-center gap-1.5 rounded-lg bg-ground px-2.5 py-1.5 text-sm font-semibold text-ink">
                {f}
              </li>
            ))}
          </ul>
          {covers.length ? (
            <div>
              <p className="text-sm font-semibold text-ink">{tx('This quiz covers:')}</p>
              <ul aria-label={tx('This quiz covers')} className="mt-1 list-disc space-y-0.5 ps-5 text-sm text-ink-2">
                {covers.map((title, i) => (
                  <li key={i} className="break-words">
                    <bdi>{title}</bdi>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {quiz.best ? <p className="text-sm text-ink-2">{tx('Your best so far: {score}%.', { score: quiz.best.scorePct })}</p> : null}
          {quiz.timeLimitMinutes ? (
            <p className="inline-flex items-start gap-1.5 text-xs text-ink-2">
              <ClockIcon />
              {tx('The clock starts when you start. When the time is up, your answers are handed in by themselves.')}</p>
          ) : null}
          {!quiz.canStart && quiz.reason ? <p className="text-sm text-ink-2">{quiz.reason}</p> : null}
        </>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {passed ? (
          quiz.lastAttemptId ? (
            <Button variant="secondary" className={TOUCH_MIN} loading={busy === 'last'} onClick={() => void showLast()}>
              {tx('See your answers')}</Button>
          ) : null
        ) : quiz.openAttemptId ? (
          <Button className={TOUCH_MIN} loading={busy === 'start'} onClick={() => void start()}>
            {tx('Resume quiz')}</Button>
        ) : quiz.canStart ? (
          <Button className={TOUCH_MIN} loading={busy === 'start'} onClick={() => void start()}>
            {quiz.attemptsUsed > 0 ? tx('Try again') : tx('Start quiz')}
          </Button>
        ) : null}
        {!passed && quiz.lastAttemptId ? (
          <Button variant="ghost" className={TOUCH_MIN} loading={busy === 'last'} onClick={() => void showLast()}>
            {tx('See your last result')}</Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** The attempt: questions, answers saved as they go, the countdown, Hand in. */
function QuizPaper({ paper, onResult }: { paper: AttemptPaper; onResult: (r: AttemptResult) => void }) {
  const { api } = useLearner();
  const [answers, setAnswers] = useState<Answers>(() => startingAnswers(paper));
  const [at, setAt] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'failed'>('saved');
  const [now, setNow] = useState(() => Date.now());
  const [said, setSaid] = useState('');
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const dirty = useRef(false);
  const handingIn = useRef(false);
  const lastMinuteSaid = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  // 1.34.1 (review 7 Dec 2026, row 13): the countdown runs from the server's seconds left, on this page's clock from
  // when the paper arrived. Set against this PC's clock, `deadlineAt` handed the quiz in at once (often empty) when
  // the PC's clock ran fast, and used up an attempt. (An older server sends no seconds left: its deadline then.)
  const [deadline, setDeadline] = useState<number | null>(() =>
    typeof paper.secondsLeft === 'number' ? Date.now() + paper.secondsLeft * 1000 : paper.deadlineAt ? Date.parse(paper.deadlineAt) : null,
  );
  const left = deadline === null ? null : deadline - now;

  const saveNow = async () => {
    if (!dirty.current || handingIn.current) return;
    dirty.current = false;
    setSaveState('saving');
    try {
      await api.saveAnswers(paper.id, answersRef.current);
      setSaveState(dirty.current ? 'unsaved' : 'saved');
    } catch {
      dirty.current = true;
      setSaveState('failed');
    }
  };
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;

  // Saved shortly after each change, and again every few seconds while something is unsaved.
  useEffect(() => {
    const t = window.setInterval(() => void saveRef.current(), ANSWERS_SAVE_MS * 3);
    return () => {
      window.clearInterval(t);
      void saveRef.current();
    };
  }, []);

  const change = (qid: string, value: string[]) => {
    setAnswers((a) => ({ ...a, [qid]: value }));
    dirty.current = true;
    setSaveState('unsaved');
  };
  useEffect(() => {
    if (!dirty.current) return;
    const t = window.setTimeout(() => void saveRef.current(), ANSWERS_SAVE_MS);
    return () => window.clearTimeout(t);
  }, [answers]);

  /** `timeUp`: handed in by the countdown (the server refuses it while time is left by its clock). */
  const handIn = async (timeUp = false) => {
    if (handingIn.current) return;
    handingIn.current = true;
    setConfirming(false);
    setBusy(true);
    setError(null);
    try {
      onResult(await (timeUp ? api.submit(paper.id, answersRef.current, true) : api.submit(paper.id, answersRef.current)));
    } catch (err) {
      // Row 13: this PC's clock ran fast — time is left by the server's: the quiz goes on, counting from its time.
      if (timeUp && err instanceof ApiError && err.status === 409 && err.code === 'TIME_NOT_UP') {
        const s = (err.details as { secondsLeft?: unknown } | undefined)?.secondsLeft;
        const at = Date.now();
        setDeadline(at + (typeof s === 'number' && s > 0 ? s * 1000 : EARLY_RETRY_MS));
        setNow(at);
        setSaid('');
        handingIn.current = false;
        return;
      }
      // Handed in already (by the server, when the time ran out): its result.
      if (err instanceof ApiError && err.status === 409 && (err.code === 'TIME_UP' || err.code === 'SUBMITTED')) {
        try {
          onResult(await api.result(paper.id));
          return;
        } catch {
          /* fall through to the message */
        }
      }
      handingIn.current = false;
      setError(trainingProblem(err, tx('Couldn’t hand in your answers.')));
    } finally {
      setBusy(false);
    }
  };
  const handInRef = useRef(handIn);
  handInRef.current = handIn;

  // The countdown: a second at a time; said at one minute; handed in by itself at 0.
  useEffect(() => {
    if (deadline === null) return;
    const t = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(t);
  }, [deadline]);
  useEffect(() => {
    if (left === null) return;
    if (left <= LAST_MINUTE_MS && left > 0 && !lastMinuteSaid.current) {
      lastMinuteSaid.current = true;
      setSaid(tx('One minute left.'));
    }
    if (left <= 0 && !handingIn.current) {
      setSaid(tx('Time is up. Your answers are being handed in.'));
      void handInRef.current(true);
    }
  }, [left]);

  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [at]);

  const questions = paper.questions;
  const unanswered = unansweredOf(paper, answers);
  const goTo = (i: number) => {
    moved.current = true;
    setAt(Math.min(Math.max(0, i), questions.length - 1));
  };
  const shown = questions[at] ? [{ q: questions[at]!, i: at }] : [];
  const last = at === questions.length - 1;

  return (
    <section aria-label={tx('Quiz')} className="flex flex-col gap-4">
      <div className="card card-pad flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <ol aria-label={tx('Questions')} className="flex flex-wrap gap-1.5">
            {questions.map((q, i) => {
              const done = q.kind === 'ORDER' || (answers[q.id]?.length ?? 0) > 0;
              return (
                <li key={q.id}>
                  <button
                    type="button"
                    onClick={() => goTo(i)}
                    aria-label={done ? tx('Question {n}, answered', { n: i + 1 }) : tx('Question {n}, not answered', { n: i + 1 })}
                    aria-current={i === at ? 'step' : undefined}
                    className={`grid h-7 w-7 place-items-center rounded-full text-xs font-semibold transition-colors touch-wide:h-11 touch-wide:w-11 ${
                      i === at ? 'bg-brand text-white' : done ? 'bg-brand/15 text-brand' : 'border border-line bg-surface text-ink-2 hover:bg-ground'
                    }`}
                  >
                    {i + 1}
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="text-xs text-ink-2" aria-live="polite">
            {saveState === 'saving' ? tx('Saving your answers…') : saveState === 'failed' ? tx('Your answers couldn’t be saved just now — trying again.') : saveState === 'unsaved' ? tx('Saving soon…') : tx('Your answers are saved as you go.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {left !== null ? (
            <span data-quiz-clock className={`rounded-lg px-3 py-1.5 font-mono text-sm font-semibold tabular-nums ${left <= LAST_MINUTE_MS ? 'bg-danger-soft text-danger' : 'bg-ground text-ink'}`}>
              <span className="sr-only">{tx('Time left:')}{' '}</span>
              {clockLeft(left)}
            </span>
          ) : null}
        </div>
      </div>
      <p className="sr-only" role="status" aria-live="assertive">
        {said}
      </p>

      {shown.map(({ q, i }) => (
        <QuestionCard
          key={q.id}
          q={q}
          index={i}
          total={questions.length}
          value={answers[q.id] ?? []}
          onChange={(v) => change(q.id, v)}
          headingRef={i === at ? heading : undefined}
        />
      ))}

      <LessonControls inline={(c) => <div data-quiz-controls className="card flex flex-wrap items-center gap-2 px-3 py-2.5 sm:px-4">{c}</div>}>
        {at > 0 ? (
          <Button variant="secondary" className={`flex-none ${TOUCH_MIN}`} onClick={() => goTo(at - 1)}>
            {tx('Back')}</Button>
        ) : null}
        <span className="ms-auto flex flex-wrap items-center justify-end gap-2">
          {!last ? (
            <Button variant={unanswered.length ? 'primary' : 'secondary'} className={TOUCH_MIN} onClick={() => goTo(at + 1)}>
              {tx('Next')}</Button>
          ) : null}
          {last || unanswered.length === 0 ? (
            <Button className={TOUCH_MIN} loading={busy} onClick={() => (unanswered.length ? setConfirming(true) : void handIn())}>
              {tx('Hand in')}</Button>
          ) : null}
        </span>
      </LessonControls>
      {error ? (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title={plural(unanswered.length, { one: 'Hand in with {count} question unanswered?', other: 'Hand in with {count} questions unanswered?' })}
          confirmLabel={tx('Hand in')}
          keepLabel={tx('Keep answering')}
          tone="primary"
          onConfirm={() => void handIn()}
          onClose={() => setConfirming(false)}
        >
          {tx('An unanswered question counts as wrong.')}</ConfirmDialog>
      ) : null}
    </section>
  );
}

/** One question: radios (one answer, true or false), checkboxes (all that apply), or an order to put right. */
function QuestionCard({
  q,
  index,
  total,
  value,
  onChange,
  headingRef,
}: {
  q: PaperQuestion;
  index: number;
  total: number;
  value: string[];
  onChange: (v: string[]) => void;
  headingRef?: RefObject<HTMLHeadingElement>;
}) {
  const name = `answer-${q.id}`;
  const hint = q.kind === 'MULTIPLE' ? tx('Choose all that apply.') : q.kind === 'ORDER' ? tx('Put these in the right order with the Move up and Move down buttons.') : null;
  return (
    <section id={`question-${q.id}`} aria-labelledby={`${name}-title`} className="card card-pad flex scroll-mt-20 flex-col gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">
          {tx('Question {n} of {total}', { n: index + 1, total })}
        </p>
        <h2 id={`${name}-title`} ref={headingRef} tabIndex={-1} dir="auto" className="mt-1 whitespace-pre-line break-words font-display text-base font-bold text-ink outline-none">
          {q.prompt}
        </h2>
        {hint ? <p className="mt-1 text-xs text-ink-2">{hint}</p> : null}
      </div>
      {q.kind === 'ORDER' ? (
        <OrderAnswer q={q} value={value} onChange={onChange} />
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{q.prompt}</legend>
          {q.options.map((o) => {
            const checked = value.includes(o.id);
            const multiple = q.kind === 'MULTIPLE';
            return (
              <label
                key={o.id}
                className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors ${checked ? 'border-brand bg-brand/5 text-ink' : 'border-line bg-surface text-ink hover:bg-ground'}`}
              >
                <input
                  type={multiple ? 'checkbox' : 'radio'}
                  name={name}
                  value={o.id}
                  checked={checked}
                  onChange={() => onChange(multiple ? (checked ? value.filter((v) => v !== o.id) : [...value, o.id]) : [o.id])}
                  className="mt-0.5 h-4 w-4 flex-none accent-brand"
                />
                <span className="min-w-0 break-words">{o.text}</span>
              </label>
            );
          })}
        </fieldset>
      )}
    </section>
  );
}

/** Put the steps in order: Move up / Move down on each (keyboard and touch; no dragging needed). */
function OrderAnswer({ q, value, onChange }: { q: PaperQuestion; value: string[]; onChange: (v: string[]) => void }) {
  const text = new Map(q.options.map((o) => [o.id, o.text]));
  const order = value.length === q.options.length ? value : q.options.map((o) => o.id);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const [said, setSaid] = useState('');
  const [focus, setFocus] = useState<string | null>(null);

  useEffect(() => {
    if (!focus) return;
    buttons.current.get(focus)?.focus();
    setFocus(null);
  }, [focus, order]);

  const move = (id: string, by: -1 | 1) => {
    const i = order.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    const next = [...order];
    next[i] = order[j]!;
    next[j] = id;
    onChange(next);
    setSaid(tx('Moved “{item}” to place {place} of {total}.', { item: text.get(id) ?? '', place: j + 1, total: order.length }));
    // Keep the focus on the moved item: the same button, or the other one at the end of the list.
    const edge = (by === -1 && j === 0) || (by === 1 && j === order.length - 1);
    setFocus(`${id}:${edge ? (by === -1 ? 'down' : 'up') : by === -1 ? 'up' : 'down'}`);
  };

  return (
    <div>
      <ol className="flex flex-col gap-2">
        {order.map((id, i) => (
          <li key={id} className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm">
            <span className="w-6 flex-none text-end font-semibold tabular-nums text-ink-2">{i + 1}.</span>
            <span className="min-w-0 flex-1 break-words text-ink">{text.get(id)}</span>
            <span className="flex flex-none gap-1">
              <button
                type="button"
                ref={(el) => void buttons.current.set(`${id}:up`, el)}
                onClick={() => move(id, -1)}
                disabled={i === 0}
                aria-label={tx('Move “{item}” up', { item: text.get(id) ?? '' })}
                className="grid h-9 w-9 place-items-center rounded-lg border border-line text-ink-2 transition-colors hover:bg-ground hover:text-ink disabled:opacity-40 touch-wide:h-11 touch-wide:w-11"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m18 15-6-6-6 6" />
                </svg>
              </button>
              <button
                type="button"
                ref={(el) => void buttons.current.set(`${id}:down`, el)}
                onClick={() => move(id, 1)}
                disabled={i === order.length - 1}
                aria-label={tx('Move “{item}” down', { item: text.get(id) ?? '' })}
                className="grid h-9 w-9 place-items-center rounded-lg border border-line text-ink-2 transition-colors hover:bg-ground hover:text-ink disabled:opacity-40 touch-wide:h-11 touch-wide:w-11"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
            </span>
          </li>
        ))}
      </ol>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </div>
  );
}

/**
 * The result (12 Nov §5; 1.23.36 look): a ring with the score — its track and arc only, no mark — "You passed — 100%"
 * and "4 of 4 right · pass mark 70%". "Course completed" with the certificate (when this finished the course) and Next
 * to My learning. The answers, when they may be seen (passed, or no tries left — review M9): the wrong ones first and
 * open, then the right ones folded under "Show the N you got right" (one click opens them all); each keeps its number
 * and its "Why". Not passed and not shown yet: the questions that were wrong, and Try again.
 */
function QuizResultView({
  result,
  courseTitle,
  finished,
  home,
  canTryAgain,
  busy,
  error,
  onTryAgain,
}: {
  result: AttemptResult;
  courseTitle: string;
  finished: boolean;
  home: string;
  canTryAgain: boolean;
  busy: boolean;
  error: string | null;
  onTryAgain: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [showRight, setShowRight] = useState(false);
  const rightId = useId();
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const numbered = result.questions.map((q, i) => ({ q, i }));
  const right = numbered.filter(({ q }) => q.right);
  const wrong = numbered.filter(({ q }) => !q.right);
  const canSee = result.passed || result.answersShown;
  const n = right.length;
  return (
    <section aria-labelledby="quiz-result" className="flex flex-col gap-4">
      <div className={`card card-pad flex flex-col gap-2 border-s-4 ${result.passed ? 'border-success' : 'border-danger'}`}>
        <div className="flex items-center gap-4">
          <ProgressRing done={result.scorePct} total={100} size={64} text={`${result.scorePct}%`} tone={result.passed ? 'success' : 'danger'} label={tx('Score {score}%, pass mark {mark}%', { score: result.scorePct, mark: result.passMark })} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 id="quiz-result" ref={heading} tabIndex={-1} className="font-display text-xl font-bold text-ink outline-none">
              {result.passed ? tx('You passed — {score}%', { score: result.scorePct }) : tx('Not passed this time — {score}%', { score: result.scorePct })}
            </h2>
            <p className="text-sm text-ink-2">{result.passed
                ? tx('{right} of {total} right · pass mark {mark}%', { right: n, total: result.questions.length, mark: result.passMark })
                : tx('{right} of {total} right · pass mark {mark}% · {tries}', { right: n, total: result.questions.length, mark: result.passMark, tries: triesText(result.attemptsLeft) })}</p>
          </div>
        </div>
        {result.timedOut ? <p className="text-sm text-warning">{tx('Time ran out — your saved answers were handed in.')}</p> : null}
        {!canSee && wrong.length ? (
          <div>
            <p className="text-sm font-semibold text-ink">{tx('Wrong:')}</p>
            <ul aria-label={tx('Wrong answers')} className="mt-1 list-disc space-y-0.5 ps-5 text-sm text-ink">
              {wrong.map(({ q }) => (
                <li key={q.id} className="whitespace-pre-line break-words">
                  {q.prompt}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {canTryAgain ? (
          <div>
            <Button className={TOUCH_MIN} loading={busy} onClick={onTryAgain}>
              {tx('Try again')}</Button>
          </div>
        ) : null}
      </div>
      {finished ? (
        <>
          <CourseFinished title={courseTitle} certificateId={result.certificateId} focus={false} />
          <div>
            <Link to={home} className={buttonClass('primary', 'lg', '!min-h-[44px]')}>
              {tx('Next')}</Link>
          </div>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {canSee ? (
        <div data-quiz-review className="flex flex-col gap-3">
          {wrong.length ? (
            <ol aria-label={tx('Answers you got wrong')} className="flex flex-col gap-3">
              {wrong.map(({ q, i }) => (
                <li key={q.id}>
                  <ResultQuestion q={q} index={i} shown={result.answersShown} />
                </li>
              ))}
            </ol>
          ) : null}
          {n ? (
            <button
              type="button"
              aria-expanded={showRight}
              aria-controls={showRight ? rightId : undefined}
              onClick={() => setShowRight((v) => !v)}
              className={`inline-flex items-center gap-1.5 self-start rounded text-sm font-semibold text-brand underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH_MIN}`}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-none transition-transform motion-reduce:transition-none ${showRight ? 'rotate-180' : ''}`}>
                <path d="m6 9 6 6 6-6" />
              </svg>
              {showRight ? plural(n, { one: 'Hide the {count} you got right', other: 'Hide the {count} you got right' }) : plural(n, { one: 'Show the {count} you got right', other: 'Show the {count} you got right' })}
            </button>
          ) : null}
          {showRight && n ? (
            <ol id={rightId} aria-label={tx('Answers you got right')} className="flex flex-col gap-3">
              {right.map(({ q, i }) => (
                <li key={q.id}>
                  <ResultQuestion q={q} index={i} shown={result.answersShown} />
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function ResultQuestion({ q, index, shown }: { q: AttemptResultQuestion; index: number; shown: boolean }) {
  const byId = new Map(q.options.map((o) => [o.id, o]));
  return (
    <article aria-labelledby={`result-${q.id}`} className="card card-pad flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <span
          aria-hidden="true"
          className={`mt-0.5 grid h-6 w-6 flex-none place-items-center rounded-full text-xs font-bold ${q.right ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}
        >
          {q.right ? '✓' : '✗'}
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">
            {tx('Question {n}', { n: index + 1 })} · <span className={q.right ? 'text-success' : 'text-danger'}>{q.right ? tx('Right') : tx('Wrong')}</span>
          </p>
          <h3 id={`result-${q.id}`} className="whitespace-pre-line break-words font-semibold text-ink">
            {q.prompt}
          </h3>
        </div>
      </div>
      {q.kind === 'ORDER' ? (
        <div className={`grid gap-3 ${shown ? 'sm:grid-cols-2' : ''}`}>
          <div>
            <p className="text-xs font-semibold text-ink-2">{tx('Your order')}</p>
            <ol className="mt-1 list-decimal space-y-0.5 ps-5 text-sm text-ink">
              {(q.chosen.length ? q.chosen : []).map((id) => (
                <li key={id}>{byId.get(id)?.text ?? ''}</li>
              ))}
            </ol>
            {q.chosen.length === 0 ? <p className="text-sm text-ink-2">{tx('Not answered.')}</p> : null}
          </div>
          {shown ? (
            <div>
              <p className="text-xs font-semibold text-ink-2">{tx('The right order')}</p>
              <ol className="mt-1 list-decimal space-y-0.5 ps-5 text-sm text-ink">
                {[...q.options]
                  .sort((a, b) => a.position - b.position)
                  .map((o) => (
                    <li key={o.id}>{o.text}</li>
                  ))}
              </ol>
            </div>
          ) : null}
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {q.options.map((o) => {
            const chosen = q.chosen.includes(o.id);
            // Before the answers are shown: only "your answer" is marked (the question's right/wrong says the rest).
            const tone = shown ? (o.correct ? 'border-success/50 bg-success-soft/40' : chosen ? 'border-danger/50 bg-danger-soft/40' : 'border-line') : chosen ? 'border-brand/40 bg-brand/5' : 'border-line';
            return (
              <li key={o.id} className={`rounded-xl border px-3 py-2 text-sm ${tone}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words text-ink">{o.text}</span>
                  {chosen ? <span className="rounded-md bg-ground px-1.5 py-0.5 text-[11px] font-semibold text-ink-2">{tx('Your answer')}</span> : null}
                  {shown && o.correct ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-success-soft px-1.5 py-0.5 text-[11px] font-semibold text-success">
                      <TickIcon size={12} />
                      {tx('Right answer')}</span>
                  ) : null}
                </div>
                {o.feedback && (chosen || (shown && o.correct)) ? <p className="mt-1 text-xs text-ink-2">{o.feedback}</p> : null}
              </li>
            );
          })}
          {q.chosen.length === 0 ? <li className="text-sm text-ink-2">{tx('Not answered.')}</li> : null}
        </ul>
      )}
      {shown && q.explanation ? (
        <p className="rounded-lg bg-ground px-3 py-2 text-sm text-ink">
          <span className="font-semibold">{tx('Why:')}{' '}</span>
          {q.explanation}
        </p>
      ) : null}
    </article>
  );
}
