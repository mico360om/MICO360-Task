import { performance } from 'node:perf_hooks';

/**
 * 1.34.2 (live Error log, 10 Dec 2026) — is the server stuck on other work?
 *
 * The server answers everyone on one thread. While one piece of work keeps that thread busy (a big
 * calculation, a large answer being built), no other request is read or answered: the live log showed
 * requests that "waited 12 s before the server started answering; the server itself took 0.3 s" and
 * "the server took 11.3 s · in the database 1.3 s", and nothing said why. The watch is a small timer that
 * should run every `everyMs`; when it runs `minStallMs` or more late, the server was stuck for that long.
 * The stretches are kept a while (`keepMs`) so a request's answer can say how much of them fell on it
 * (request-timing: Server-Timing `busy` and `stall`), and each one is told to `onStall` (the Error log).
 */
export interface Stall {
  /** When the timer was due (the server was stuck from then), on the `now` clock (ms). */
  start: number;
  /** When it ran (the server was free again). */
  end: number;
}

export interface EventLoopWatchOptions {
  /** The clock (ms; performance.now by default — the same one request-timing uses). */
  now?: () => number;
  /** How often the timer runs (default 250 ms). */
  everyMs?: number;
  /** Late by at least this much counts as stuck (default 1000 ms). */
  minStallMs?: number;
  /** How long stretches are kept (default 2 minutes). */
  keepMs?: number;
  /** Told of each stretch as it ends. Never in the watch's way. */
  onStall?: (stall: Stall) => void;
  /** Tests: false runs no timer (they call tick() themselves). */
  timers?: boolean;
}

export interface EventLoopWatch {
  start(): void;
  stop(): void;
  /** The timer's work (called by its interval; tests call it by hand). */
  tick(): void;
  /** Hear each stretch as it ends too (beside onStall); returns a stop. */
  listen(fn: (stall: Stall) => void): () => void;
  /** The stretches kept, oldest first. */
  stalls(): Stall[];
  /** How long the server was stuck between `from` and `to` (ms; stretches overlapping it, cut to it). */
  stuckBetween(from: number, to: number): number;
  /**
   * The longest stretch that ended at most `withinMs` before `at` (ms; 0 if none): a request that arrived
   * right as the server came free had been waiting behind it, before the server could even read it.
   */
  stuckJustBefore(at: number, withinMs: number): number;
}

const MAX_KEPT = 200;

export function createEventLoopWatch(opts: EventLoopWatchOptions = {}): EventLoopWatch {
  const now = opts.now ?? (() => performance.now());
  const everyMs = opts.everyMs ?? 250;
  const minStallMs = opts.minStallMs ?? 1000;
  const keepMs = opts.keepMs ?? 120_000;
  const kept: Stall[] = [];
  let last: number | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<(stall: Stall) => void>();

  function prune(at: number): void {
    while (kept.length && (kept[0]!.end < at - keepMs || kept.length > MAX_KEPT)) kept.shift();
  }

  function tick(): void {
    try {
      const at = now();
      if (last !== null) {
        const due = last + everyMs;
        if (at - due >= minStallMs) {
          const stall = { start: due, end: at };
          kept.push(stall);
          for (const fn of [opts.onStall, ...listeners]) {
            try {
              fn?.(stall);
            } catch {
              // Telling it is never the watch's problem.
            }
          }
        }
      }
      last = at;
      prune(at);
    } catch {
      // The watch never breaks the server.
    }
  }

  return {
    start() {
      if (last !== null) return;
      last = now();
      if (opts.timers === false) return;
      timer = setInterval(tick, everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      last = null;
    },
    tick,
    listen(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    stalls: () => kept.map((s) => ({ ...s })),
    stuckBetween(from, to) {
      let ms = 0;
      for (const s of kept) ms += Math.max(0, Math.min(s.end, to) - Math.max(s.start, from));
      return ms;
    },
    stuckJustBefore(at, withinMs) {
      let longest = 0;
      for (const s of kept) if (s.end <= at && s.end >= at - withinMs) longest = Math.max(longest, s.end - s.start);
      return longest;
    },
  };
}
