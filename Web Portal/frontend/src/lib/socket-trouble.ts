import type { ErrorReport } from './error-reporter';

/**
 * 15 Dec 2026 (live Error log: "The live connection couldn't connect for over a minute", 36 times, 4 people, mostly
 * on a board left open; back again in 1.39.0) — whose was it?
 *
 * Each update restarts the server, and while the hosting builds and starts the new version the live connection
 * can't connect for a minute or more: that was counted as the person's network. Before it is told, the server is
 * asked how long it has been up (/health):
 *  - started after the trouble began → the update's restart: not told ('restart');
 *  - no answer either (the server still down for the update, or the whole way to the site) → not known yet: not told,
 *    asked again later ('unknown') — a request that can't get through is told on its own (request-watch);
 *  - up all along → the person's network, a VPN or a firewall: told ('reported').
 */
export type SocketTroubleResult = 'reported' | 'restart' | 'unknown';

/** /health says its uptime in whole seconds: a server started this little before the trouble still counts as after. */
export const RESTART_SLACK_MS = 2000;

export async function checkSocketTrouble(
  /** When the live connection began failing (wall clock, ms). */
  since: number,
  deps: { uptimeMs: () => Promise<number | null>; now: () => number; report: (r: ErrorReport) => void },
): Promise<SocketTroubleResult> {
  try {
    const up = await deps.uptimeMs();
    if (up === null || !Number.isFinite(up) || up < 0) return 'unknown';
    const startedAt = deps.now() - up;
    if (startedAt > since - RESTART_SLACK_MS) return 'restart';
    deps.report({ kind: 'NETWORK', detail: 'socket' });
    return 'reported';
  } catch {
    return 'unknown';
  }
}
