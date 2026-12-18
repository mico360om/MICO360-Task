import { describe, expect, it } from 'vitest';
import { IcalError, IcalTooBig } from './ical-parse';
import { parseIcalOffThread } from './ical-run';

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
