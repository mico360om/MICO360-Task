import type { Stall } from './event-loop-watch';

/**
 * 1.34.2 (live Error log, 10 Dec 2026) — the server stuck on other work, written to the Error log.
 *
 * The server answers everyone on one thread; while one piece of work holds it, every other request waits
 * (the live log showed "waited 12 s before the server started answering; the server itself took 0.3 s").
 * A stretch of at least STALL_REPORT_MS becomes one "Server" row: how long, and what was running then —
 * the requests in progress and the background jobs, longest first (the one that had run longest is
 * usually the cause; the others were waiting behind it). Shorter stretches are only said in the answers
 * they held up (Server-Timing `busy` / `stall`).
 */
export const STALL_REPORT_MS = 3000;
const MAX_NAMED = 5;

export interface StallReportDeps {
  logger: { error(message: string, ctx?: Record<string, unknown>): void };
  /** The API requests in progress (request-timing's `running`). */
  requests: () => { what: string; ms: number }[];
  /** The background jobs running (job-lock's `runningJobs`). */
  jobs?: () => { name: string; ms: number }[];
  /** How long the server has been up (ms): a stretch soon after it started is said to be so. */
  uptimeMs?: () => number;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function reportStall(stall: Stall, deps: StallReportDeps): void {
  try {
    const ms = stall.end - stall.start;
    if (!(ms >= STALL_REPORT_MS)) return;
    const safe = <T,>(read: (() => T[]) | undefined): T[] => {
      try {
        return read?.() ?? [];
      } catch {
        return [];
      }
    };
    const items = [
      ...safe(deps.jobs).map((j) => ({ text: `job ${j.name}`, ms: j.ms })),
      ...safe(deps.requests).map((r) => ({ text: r.what, ms: r.ms })),
    ].sort((a, b) => b.ms - a.ms);
    const named = items.slice(0, MAX_NAMED).map((i) => `${i.text} (${seconds(i.ms)})`);
    if (items.length > MAX_NAMED) named.push(`and ${items.length - MAX_NAMED} more`);
    if (!named.length) named.push('no request or job (other work of the server)');
    let up: number | null = null;
    try {
      up = deps.uptimeMs ? deps.uptimeMs() : null;
    } catch {
      up = null;
    }
    // Soon after a start (an update), the server's own start-up work is the likely cause.
    if (up !== null && up < 5 * 60_000) named.push(`the server had started ${Math.round(up / 1000)} s before`);
    deps.logger.error(`The server was stuck on other work for ${seconds(ms)} and answered no one meanwhile`, {
      job: 'server-busy',
      stuckMs: Math.round(ms),
      running: named.join(' · '),
    });
  } catch {
    // Telling it is never a second problem.
  }
}
