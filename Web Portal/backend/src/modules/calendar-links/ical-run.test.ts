import { describe, expect, it, vi } from 'vitest';
import { IcalBusy, IcalError, IcalTooBig } from './ical-parse';
import { createParsePool, PARSE_LIMITS, parseIcalOffThread } from './ical-run';

// Calendar integration (review, 18 Dec 2026): a pasted calendar is read in a worker thread with a hard time limit.
const REQ = { from: new Date('2027-01-01T00:00:00Z'), to: new Date('2027-02-01T00:00:00Z'), defaultTimeZone: 'Asia/Muscat' };
const cal = (...body: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...body, 'END:VCALENDAR'].join('\r\n');

describe('parseIcalOffThread', () => {
  it('reads the events in a worker, with their dates', async () => {
    const out = await parseIcalOffThread(cal('BEGIN:VEVENT', 'UID:a', 'SUMMARY:Contoso visit', 'DTSTART:20270115T060000Z', 'END:VEVENT'), REQ);
    expect(out).toEqual([{ uid: 'a', title: 'Contoso visit', location: null, allDay: false, startAt: new Date('2027-01-15T06:00:00Z'), endAt: new Date('2027-01-15T06:00:00Z') }]);
  }, 30000);

  it('text that isn’t a calendar → IcalError', async () => {
    await expect(parseIcalOffThread('<html>Sign in</html>', REQ)).rejects.toBeInstanceOf(IcalError);
  }, 30000);

  it('a reader that runs past the time limit is stopped and counts as too big', async () => {
    const body = Array.from({ length: 2000 }, (_, i) => ['BEGIN:VEVENT', `UID:s${i}`, 'SUMMARY:S', 'DTSTART:20270101T090000Z', 'RRULE:FREQ=DAILY', 'END:VEVENT'].join('\r\n'));
    await expect(parseIcalOffThread(cal(...body), REQ, 1)).rejects.toBeInstanceOf(IcalTooBig);
  }, 30000);
});

describe('the reader pool (re-review, 18 Dec 2026)', () => {
  const small = cal('BEGIN:VEVENT', 'UID:a', 'SUMMARY:Fabrikam', 'DTSTART:20270115T060000Z', 'END:VEVENT');

  it('runs at most 2 readers at once; the rest wait their turn', async () => {
    const pool = createParsePool({ size: 2, queueWaitMs: 60_000, maxQueued: 10 });
    const out = await Promise.all(Array.from({ length: 6 }, () => pool.parse(small, REQ)));
    expect(out.every((e) => e.length === 1)).toBe(true);
    // A slot is free again once its worker has fully stopped.
    await vi.waitFor(() => expect(pool.stats()).toEqual({ running: 0, queued: 0, peak: 2 }));
  }, 60000);

  it('a full queue, or a wait that runs out, answers busy (try again shortly)', async () => {
    const pool = createParsePool({ size: 1, queueWaitMs: 60_000, maxQueued: 0 });
    const first = pool.parse(small, REQ);
    await expect(pool.parse(small, REQ)).rejects.toBeInstanceOf(IcalBusy);
    await first;
    const short = createParsePool({ size: 1, queueWaitMs: 1, maxQueued: 5 });
    const one = short.parse(small, REQ);
    await expect(short.parse(small, REQ)).rejects.toBeInstanceOf(IcalBusy);
    await one;
    expect(short.stats().queued).toBe(0);
  }, 60000);

  it('a reader that runs out of memory counts as too big (not "couldn’t reach")', async () => {
    const pool = createParsePool({ resourceLimits: { maxOldGenerationSizeMb: 8, maxYoungGenerationSizeMb: 4, stackSizeMb: 4 } });
    const big = cal(...Array.from({ length: 60_000 }, (_, i) => ['BEGIN:VEVENT', `UID:u${i}`, 'SUMMARY:Northwind', 'DTSTART:20270115T060000Z', 'END:VEVENT'].join('\r\n')));
    await expect(pool.parse(big, REQ)).rejects.toBeInstanceOf(IcalTooBig);
    await vi.waitFor(() => expect(pool.stats().running).toBe(0));
  }, 60000);

  it('each reader is small: 96 MB old space, 16 MB young space, a set stack', () => {
    expect(PARSE_LIMITS).toEqual({ maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 });
  });
});
