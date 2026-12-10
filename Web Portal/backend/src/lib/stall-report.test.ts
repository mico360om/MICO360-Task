import { describe, it, expect, vi } from 'vitest';
import { reportStall, STALL_REPORT_MS } from './stall-report';

// 1.34.2 (live Error log, 10 Dec 2026): when the server is stuck on other work long enough to hold people up,
// the Error log gets one row ("Server") saying how long, and which requests and jobs were running then —
// the one that had run longest is usually the cause.

describe('reportStall', () => {
  it('a long stretch: one error line with how long, and what was running (longest first)', () => {
    const error = vi.fn();
    reportStall(
      { start: 0, end: 10_234 },
      {
        logger: { error },
        requests: () => [
          { what: 'GET /api/v1/users/me', ms: 10_100 },
          { what: 'GET /api/v1/tasks', ms: 11_900 },
        ],
        jobs: () => [{ name: 'search-index-heal-all', ms: 12_000 }],
        uptimeMs: () => 3_600_000,
      },
    );
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith('The server was stuck on other work for 10.2 s and answered no one meanwhile', {
      job: 'server-busy',
      stuckMs: 10_234,
      running: 'job search-index-heal-all (12.0 s) · GET /api/v1/tasks (11.9 s) · GET /api/v1/users/me (10.1 s)',
    });
  });

  it('says when nothing timed was running, and when the server had only just started', () => {
    const error = vi.fn();
    reportStall({ start: 0, end: 4000 }, { logger: { error }, requests: () => [], jobs: () => [], uptimeMs: () => 45_000 });
    expect(error.mock.calls[0]![1]).toMatchObject({ running: 'no request or job (other work of the server) · the server had started 45 s before' });
  });

  it('a short stretch is not written (the answers still say it)', () => {
    const error = vi.fn();
    reportStall({ start: 0, end: STALL_REPORT_MS - 1 }, { logger: { error }, requests: () => [], jobs: () => [] });
    expect(error).not.toHaveBeenCalled();
  });

  it('at most five things are named; a broken list never throws', () => {
    const error = vi.fn();
    const many = Array.from({ length: 9 }, (_, i) => ({ what: `GET /api/v1/r${i}`, ms: 5000 + i }));
    reportStall({ start: 0, end: 5000 }, { logger: { error }, requests: () => many, jobs: () => { throw new Error('x'); } });
    const running = String(error.mock.calls[0]![1].running);
    expect(running.split(' · ')).toHaveLength(6); // five, then "and 4 more"
    expect(running.endsWith('and 4 more')).toBe(true);
    expect(() => reportStall({ start: 0, end: 5000 }, { logger: { error: () => { throw new Error('y'); } }, requests: () => [] })).not.toThrow();
  });
});
