/**
 * 1.51.1: failures the AI connection has already written to the Error log (MICO360 AI's "… failed" rows), so the
 * feature that asked does not write the same failure again. Held weakly: nothing is kept once the error is gone.
 */
const reported = new WeakSet<object>();

export function markAiErrorReported(err: unknown): void {
  if (err && typeof err === 'object') reported.add(err);
}

export function aiErrorReported(err: unknown): boolean {
  return !!err && typeof err === 'object' && reported.has(err);
}
