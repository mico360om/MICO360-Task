import { describe, it, expect, vi } from 'vitest';
import { checkSocketTrouble, RESTART_SLACK_MS } from './socket-trouble';

// 15 Dec 2026 (live Error log: "The live connection couldn't connect for over a minute", 36 times, 4 people, mostly on a
// board left open, back again in 1.39.0): an update restarts the server, and while the hosting builds and starts the new
// version the live connection can't connect for a minute or more — that was counted as the person's network. Before it
// is told, the server is asked how long it has been up: started after the trouble began → the update's restart, not
// told; no answer at all → not known yet (asked again later); up all along → the person's network: told.
describe('a live connection that couldn’t connect for over a minute', () => {
  const at = Date.parse('2026-12-14T09:00:00Z');
  const run = async (uptimeMs: number | null, now = at + 70_000) => {
    const report = vi.fn();
    const result = await checkSocketTrouble(at, { uptimeMs: async () => uptimeMs, now: () => now, report });
    return { result, report };
  };

  it('the server up all along: the person’s network — told', async () => {
    const { result, report } = await run(3 * 3600_000);
    expect(result).toBe('reported');
    expect(report).toHaveBeenCalledWith({ kind: 'NETWORK', detail: 'socket' });
  });

  it('the server started after the trouble began (an update restart): not told', async () => {
    const { result, report } = await run(20_000);
    expect(result).toBe('restart');
    expect(report).not.toHaveBeenCalled();
  });

  it('started just before the trouble was first seen counts as the restart too (uptime is said in whole seconds)', async () => {
    const { result } = await run(70_000 + RESTART_SLACK_MS - 500);
    expect(result).toBe('restart');
  });

  it('the server doesn’t answer either (down for the update, or the whole way to the site): not known yet — not told', async () => {
    const { result, report } = await run(null);
    expect(result).toBe('unknown');
    expect(report).not.toHaveBeenCalled();
  });

  it('a check that throws is “not known” (never in the connection’s way)', async () => {
    const report = vi.fn();
    expect(await checkSocketTrouble(at, { uptimeMs: async () => { throw new Error('x'); }, now: () => at, report })).toBe('unknown');
    expect(report).not.toHaveBeenCalled();
  });
});
