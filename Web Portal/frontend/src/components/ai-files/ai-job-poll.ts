import { ApiError } from '../../lib/api-client';
import { t } from '../../lib/i18n';

/** How often a page asks again while the AI works, and for how long at most (the AI may take a few minutes). */
export const POLL_EVERY_MS = 2_000;
export const POLL_FOR_MS = 8 * 60_000;

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('stopped', 'AbortError'));
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('stopped', 'AbortError'));
    });
  });

/**
 * Ask until the answer is ready: `ask(first)` returns `{ status: 'working' }` while an AI job runs. The first ask may
 * carry `retry` (try a failure again); the next ones only look.
 */
export async function untilDone<T extends { status: string }>(ask: (first: boolean) => Promise<T>, signal: AbortSignal, opts: { every?: number; for?: number } = {}): Promise<T> {
  const end = Date.now() + (opts.for ?? POLL_FOR_MS);
  let answer = await ask(true);
  while (answer.status === 'working') {
    if (Date.now() > end) throw new Error(t('The AI is taking longer than usual. Try again in a few minutes.'));
    await wait(opts.every ?? POLL_EVERY_MS, signal);
    answer = await ask(false);
  }
  return answer;
}

/** A failure in plain words. */
export function aiProblem(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.message && !/^Request failed/.test(err.message)) {
    if (err.status === 429) return err.message || t('You’ve used the AI a lot just now. Try again in a minute.');
    return err.message;
  }
  if (err instanceof TypeError) return t('{problem} Check your connection and try again.', { problem: fallback });
  if (err instanceof Error && err.message && !(err instanceof ApiError)) return err.message;
  return fallback;
}
