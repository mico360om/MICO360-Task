import { describe, expect, it } from 'vitest';
import { IcalError, IcalTooBig, parseIcal, resolveZone, zonedToUtc } from './ical-parse';

// Calendar integration: the pasted Google / Outlook calendar's events. Local text only — never a real address.
const WINDOW = { from: new Date('2027-01-01T00:00:00Z'), to: new Date('2027-07-01T00:00:00Z'), defaultTimeZone: 'Asia/Muscat' };
const cal = (...body: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Acme//Test//EN', ...body, 'END:VCALENDAR'].join('\r\n');
const ev = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');
const iso = (d: Date) => d.toISOString();

describe('zonedToUtc / resolveZone', () => {
  it('turns a wall time in a zone into the instant (with and without summer time)', () => {
    expect(iso(zonedToUtc({ y: 2027, mo: 3, d: 10, h: 9, mi: 0, s: 0 }, 'Asia/Muscat'))).toBe('2027-03-10T05:00:00.000Z');
    expect(iso(zonedToUtc({ y: 2027, mo: 1, d: 10, h: 9, mi: 0, s: 0 }, 'Europe/London'))).toBe('2027-01-10T09:00:00.000Z');
    expect(iso(zonedToUtc({ y: 2027, mo: 6, d: 10, h: 9, mi: 0, s: 0 }, 'Europe/London'))).toBe('2027-06-10T08:00:00.000Z');
    expect(iso(zonedToUtc({ y: 2027, mo: 6, d: 10, h: 9, mi: 0, s: 0 }, 'UTC'))).toBe('2027-06-10T09:00:00.000Z');
    expect(iso(zonedToUtc({ y: 2027, mo: 6, d: 10, h: 9, mi: 0, s: 0 }, { offsetMinutes: 180 }))).toBe('2027-06-10T06:00:00.000Z');
  });

  it('reads IANA, Windows and prefixed zone names, a VTIMEZONE offset, else the default', () => {
    expect(resolveZone('Asia/Muscat', new Map(), 'UTC')).toBe('Asia/Muscat');
    expect(resolveZone('Arabian Standard Time', new Map(), 'UTC')).toBe('Asia/Dubai');
    expect(resolveZone('"Pacific Standard Time"', new Map(), 'UTC')).toBe('America/Los_Angeles');
    expect(resolveZone('/mozilla.org/20070129_1/Europe/London', new Map(), 'UTC')).toBe('Europe/London');
    expect(resolveZone('Acme Odd Zone', new Map([['Acme Odd Zone', { offsetMinutes: 330 }]]), 'UTC')).toEqual({ offsetMinutes: 330 });
    expect(resolveZone('Nowhere', new Map(), 'Asia/Muscat')).toBe('Asia/Muscat');
  });
});

describe('parseIcal', () => {
  it('reads folded lines, escaped text, a timed UTC event and an all-day event', () => {
    const text = cal(
      ev('UID:a1@acme', 'SUMMARY:Site walk\\, block B', ' with Contoso', 'LOCATION:Gate 3\\; north', 'DTSTART:20270115T060000Z', 'DTEND:20270115T073000Z'),
      ev('UID:a2@acme', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20270120', 'DTEND;VALUE=DATE:20270122'),
    ).replace('Site walk\\, block B\r\n with', 'Site walk\\, block B\r\n  with');
    const out = parseIcal(text, WINDOW);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ uid: 'a1@acme', title: 'Site walk, block B with Contoso', location: 'Gate 3; north', allDay: false, startAt: new Date('2027-01-15T06:00:00Z'), endAt: new Date('2027-01-15T07:30:00Z') });
    // All day: the first and the last day (inclusive) at UTC midnight.
    expect(out[1]).toMatchObject({ uid: 'a2@acme', allDay: true, startAt: new Date('2027-01-20T00:00:00Z'), endAt: new Date('2027-01-21T00:00:00Z') });
  });

  it('places TZID times, Windows names, floating times (X-WR-TIMEZONE, else the default) and DURATION', () => {
    const text = cal(
      'X-WR-TIMEZONE:Europe/London',
      ev('UID:t1', 'SUMMARY:Muscat', 'DTSTART;TZID=Asia/Muscat:20270210T090000', 'DTEND;TZID=Asia/Muscat:20270210T100000'),
      ev('UID:t2', 'SUMMARY:Outlook', 'DTSTART;TZID=Arabian Standard Time:20270210T090000', 'DURATION:PT45M'),
      ev('UID:t3', 'SUMMARY:Floating', 'DTSTART:20270610T090000', 'DTEND:20270610T100000'),
    );
    const out = parseIcal(text, WINDOW);
    expect(out.map((e) => [e.uid, iso(e.startAt), iso(e.endAt)])).toEqual([
      ['t1', '2027-02-10T05:00:00.000Z', '2027-02-10T06:00:00.000Z'],
      ['t2', '2027-02-10T05:00:00.000Z', '2027-02-10T05:45:00.000Z'],
      ['t3', '2027-06-10T08:00:00.000Z', '2027-06-10T09:00:00.000Z'],
    ]);
    const plain = parseIcal(cal(ev('UID:f', 'SUMMARY:F', 'DTSTART:20270610T090000')), WINDOW);
    expect(iso(plain[0]!.startAt)).toBe('2027-06-10T05:00:00.000Z');
  });

  it('uses a VTIMEZONE offset for a zone name it does not know', () => {
    const text = cal(
      'BEGIN:VTIMEZONE', 'TZID:Acme Site Time', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0300', 'TZOFFSETTO:+0300', 'END:STANDARD', 'END:VTIMEZONE',
      ev('UID:v1', 'SUMMARY:V', 'DTSTART;TZID=Acme Site Time:20270301T120000', 'DTEND;TZID=Acme Site Time:20270301T130000'),
    );
    expect(iso(parseIcal(text, WINDOW)[0]!.startAt)).toBe('2027-03-01T09:00:00.000Z');
  });

  it('drops cancelled events and events outside the window', () => {
    const text = cal(
      ev('UID:c1', 'SUMMARY:Off', 'STATUS:CANCELLED', 'DTSTART:20270115T060000Z'),
      ev('UID:old', 'SUMMARY:Old', 'DTSTART:20260115T060000Z', 'DTEND:20260115T070000Z'),
      ev('UID:late', 'SUMMARY:Late', 'DTSTART;VALUE=DATE:20270801'),
      ev('UID:ok', 'SUMMARY:Ok', 'DTSTART;VALUE=DATE:20270101'),
    );
    expect(parseIcal(text, WINDOW).map((e) => e.uid)).toEqual(['ok']);
  });

  it('repeats: DAILY with COUNT, WEEKLY by days with INTERVAL and UNTIL, EXDATE removes one', () => {
    const daily = parseIcal(cal(ev('UID:d', 'SUMMARY:D', 'DTSTART:20270105T060000Z', 'DTEND:20270105T063000Z', 'RRULE:FREQ=DAILY;COUNT=3')), WINDOW);
    expect(daily.map((e) => iso(e.startAt))).toEqual(['2027-01-05T06:00:00.000Z', '2027-01-06T06:00:00.000Z', '2027-01-07T06:00:00.000Z']);
    expect(new Set(daily.map((e) => e.uid)).size).toBe(3);

    // Every other week on Sunday and Tuesday, 09:00 Muscat, until 31 Jan; 12 Jan (Tue) skipped (WKST Monday: the weeks of 28 Dec, 11 Jan, 25 Jan).
    const weekly = parseIcal(
      cal(ev('UID:w', 'SUMMARY:W', 'DTSTART;TZID=Asia/Muscat:20270103T090000', 'DTEND;TZID=Asia/Muscat:20270103T100000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,TU;UNTIL=20270131T235959Z', 'EXDATE;TZID=Asia/Muscat:20270112T090000')),
      WINDOW,
    );
    expect(weekly.map((e) => iso(e.startAt).slice(0, 10))).toEqual(['2027-01-03', '2027-01-17', '2027-01-26', '2027-01-31']);
    expect(iso(weekly[0]!.startAt)).toBe('2027-01-03T05:00:00.000Z');
  });

  it('repeats: MONTHLY on the last Friday and on a month day, YEARLY; only inside the window', () => {
    const lastFri = parseIcal(cal(ev('UID:m', 'SUMMARY:M', 'DTSTART;VALUE=DATE:20261127', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR')), WINDOW);
    expect(lastFri.map((e) => iso(e.startAt).slice(0, 10))).toEqual(['2027-01-29', '2027-02-26', '2027-03-26', '2027-04-30', '2027-05-28', '2027-06-25']);
    const day15 = parseIcal(cal(ev('UID:m2', 'SUMMARY:M2', 'DTSTART:20270115T060000Z', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=15;COUNT=2')), WINDOW);
    expect(day15.map((e) => iso(e.startAt).slice(0, 10))).toEqual(['2027-01-15', '2027-02-15']);
    const yearly = parseIcal(cal(ev('UID:y', 'SUMMARY:Y', 'DTSTART;VALUE=DATE:20200301', 'RRULE:FREQ=YEARLY')), WINDOW);
    expect(yearly.map((e) => iso(e.startAt).slice(0, 10))).toEqual(['2027-03-01']);
  });

  it('a changed occurrence (RECURRENCE-ID) replaces its day; a cancelled one removes it', () => {
    const text = cal(
      ev('UID:r', 'SUMMARY:Standup', 'DTSTART:20270104T060000Z', 'DTEND:20270104T061500Z', 'RRULE:FREQ=DAILY;COUNT=3'),
      ev('UID:r', 'RECURRENCE-ID:20270105T060000Z', 'SUMMARY:Standup (moved)', 'DTSTART:20270105T080000Z', 'DTEND:20270105T081500Z'),
      ev('UID:r', 'RECURRENCE-ID:20270106T060000Z', 'STATUS:CANCELLED', 'DTSTART:20270106T060000Z'),
    );
    const out = parseIcal(text, WINDOW);
    expect(out.map((e) => [iso(e.startAt), e.title])).toEqual([
      ['2027-01-04T06:00:00.000Z', 'Standup'],
      ['2027-01-05T08:00:00.000Z', 'Standup (moved)'],
    ]);
  });

  it('caps a series and the whole calendar, and refuses text that is not a calendar', () => {
    const many = parseIcal(cal(ev('UID:x', 'SUMMARY:X', 'DTSTART:20270101T000000Z', 'RRULE:FREQ=DAILY')), { ...WINDOW, maxEvents: 50 });
    expect(many).toHaveLength(50);
    expect(() => parseIcal('<html>Sign in</html>', WINDOW)).toThrow(IcalError);
    expect(() => parseIcal('', WINDOW)).toThrow(IcalError);
    // A bad line or a broken date is skipped, never a crash.
    const odd = parseIcal(cal(ev('UID:bad', 'SUMMARY:Bad', 'DTSTART:2027XX01'), 'garbage line without colon', ev('UID:good', 'SUMMARY:Good', 'DTSTART;VALUE=DATE:20270201')), WINDOW);
    expect(odd.map((e) => e.uid)).toEqual(['good']);
  });

  it('keeps titles and places to their column sizes and names an untitled event', () => {
    const out = parseIcal(cal(ev('UID:' + 'u'.repeat(300), 'SUMMARY:' + 'T'.repeat(400), 'LOCATION:' + 'L'.repeat(400), 'DTSTART;VALUE=DATE:20270201'), ev('UID:n', 'DTSTART;VALUE=DATE:20270202')), WINDOW);
    expect(out[0]!.title).toHaveLength(300);
    expect(out[0]!.location).toHaveLength(300);
    expect(out[0]!.uid.length).toBeLessThanOrEqual(191);
    expect(out[1]!.title).toBe('(No title)');
  });

  // Review, 18 Dec 2026: repeats that began long ago are jumped to the window, never walked day by day.
  it('a series that began long ago is cheap: 20 daily repeats from 1900 finish fast and show in the window', () => {
    const body = Array.from({ length: 20 }, (_, i) => ev(`UID:old${i}`, 'SUMMARY:Old daily', 'DTSTART;TZID=Asia/Muscat:19000101T090000', 'DTEND;TZID=Asia/Muscat:19000101T100000', 'RRULE:FREQ=DAILY'));
    const t0 = Date.now();
    const out = parseIcal(cal(...body), { ...WINDOW, to: new Date('2027-01-08T00:00:00Z') });
    expect(Date.now() - t0).toBeLessThan(500);
    expect(out).toHaveLength(20 * 7);
    expect(out[0]).toMatchObject({ startAt: new Date('2027-01-01T05:00:00Z'), endAt: new Date('2027-01-01T06:00:00Z') });
  });

  it('weekly, monthly and yearly repeats (with INTERVAL) from long ago land on the right days', () => {
    const out = parseIcal(
      cal(
        ev('UID:w', 'SUMMARY:W', 'DTSTART:19500102T080000Z', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE'),
        ev('UID:m', 'SUMMARY:M', 'DTSTART;VALUE=DATE:19500131', 'RRULE:FREQ=MONTHLY;INTERVAL=3'),
        ev('UID:y', 'SUMMARY:Y', 'DTSTART;VALUE=DATE:19000315', 'RRULE:FREQ=YEARLY'),
        ev('UID:c', 'SUMMARY:C', 'DTSTART:19700101T080000Z', 'RRULE:FREQ=DAILY;COUNT=21000'),
      ),
      { ...WINDOW, to: new Date('2027-02-01T00:00:00Z') },
    );
    const days = (uid: string) => out.filter((e) => e.uid.startsWith(uid + '/')).map((e) => iso(e.startAt).slice(0, 10));
    // 1950-01-02 is a Monday; every other week → the weeks of 4 Jan 2027 and 18 Jan 2027 (4018 weeks on, even; 28 Dec is 4017, odd).
    expect(days('w')).toEqual(['2027-01-04', '2027-01-06', '2027-01-18', '2027-01-20']);
    // Every third month from Jan 1950: Jan 2027 is 924 months later (a multiple of 3) → 31 Jan 2027.
    expect(days('m')).toEqual(['2027-01-31']);
    expect(days('y')).toEqual([]);
    // COUNT=21000 days from 1 Jan 1970 ends on 30 Jun 2027: January 2027 is all there.
    expect(days('c')).toHaveLength(31);
  });

  it('a calendar that would take too long is refused as too big, not read for minutes', () => {
    const body = Array.from({ length: 30 }, (_, i) => ev(`UID:slow${i}`, 'SUMMARY:Slow', 'DTSTART:19000101T090000Z', 'RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=100000'));
    const t0 = Date.now();
    expect(() => parseIcal(cal(...body), WINDOW)).toThrow(IcalTooBig);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('an all-day EXDATE on a timed series takes out that local day', () => {
    const out = parseIcal(cal(ev('UID:x', 'SUMMARY:Standup', 'DTSTART;TZID=Asia/Muscat:20270104T090000', 'RRULE:FREQ=DAILY;COUNT=3', 'EXDATE;VALUE=DATE:20270105')), WINDOW);
    expect(out.map((e) => iso(e.startAt))).toEqual(['2027-01-04T05:00:00.000Z', '2027-01-06T05:00:00.000Z']);
  });

  it('over the limit, the events nearest today are kept (not the first in the file)', () => {
    const far = Array.from({ length: 5 }, (_, i) => ev(`UID:far${i}`, 'SUMMARY:Far', `DTSTART;VALUE=DATE:2027060${i + 1}`));
    const near = ev('UID:near', 'SUMMARY:Near', 'DTSTART;VALUE=DATE:20270110');
    const out = parseIcal(cal(...far, near), { ...WINDOW, maxEvents: 3, now: new Date('2027-01-09T00:00:00Z') });
    expect(out.map((e) => e.uid)).toEqual(['near', 'far0', 'far1']);
  });
});


describe('parseIcal — hostile repeat rules (re-review, 18 Dec 2026)', () => {
  const rep = (s: string, n: number) => Array.from({ length: n }, () => s).join(',');
  const OLD = 'DTSTART:19000101T090000Z';
  const timed = (rule: string) => {
    const t0 = performance.now();
    let result: 'ok' | 'too big';
    try {
      parseIcal(cal(ev('UID:h', 'SUMMARY:H', OLD, `RRULE:${rule}`)), { ...WINDOW, now: new Date('2027-01-10T00:00:00Z') });
      result = 'ok';
    } catch (err) {
      if (!(err instanceof IcalTooBig)) throw err;
      result = 'too big';
    }
    return { result, ms: performance.now() - t0 };
  };

  it.each([
    ['WEEKLY, BYDAY=MO 300,000 times', `FREQ=WEEKLY;COUNT=100000;BYDAY=${rep('MO', 300_000)}`],
    ['MONTHLY, BYDAY=-1FR 200,000 times', `FREQ=MONTHLY;COUNT=100000;BYDAY=${rep('-1FR', 200_000)}`],
    ['MONTHLY, BYDAY and BYMONTHDAY 50,000 each', `FREQ=MONTHLY;COUNT=100000;BYDAY=${rep('MO', 50_000)};BYMONTHDAY=${rep('1', 50_000)}`],
    ['WEEKLY, BYSETPOS 300,000 times', `FREQ=WEEKLY;COUNT=100000;BYDAY=MO,TU,WE,TH,FR,SA,SU;BYSETPOS=${rep('1', 300_000)}`],
    ['YEARLY, BYMONTH 180,000 times', `FREQ=YEARLY;COUNT=100000;BYMONTH=${rep('1,2,3,4,5,6,7,8,9,10,11,12', 15_000)};BYDAY=MO`],
  ])('%s: read or refused well under a second', (_name, rule) => {
    expect(timed(rule).ms).toBeLessThan(1000);
  });

  it('repeated BY… values mean the same as one (the rule still reads right)', () => {
    const once = parseIcal(cal(ev('UID:a', 'SUMMARY:A', 'DTSTART:20270104T090000Z', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4')), WINDOW);
    const many = parseIcal(cal(ev('UID:a', 'SUMMARY:A', 'DTSTART:20270104T090000Z', `RRULE:FREQ=WEEKLY;BYDAY=${rep('MO', 500)};COUNT=4`)), WINDOW);
    expect(many.map((e) => iso(e.startAt))).toEqual(once.map((e) => iso(e.startAt)));
    expect(once).toHaveLength(4);
    const lastFri = parseIcal(cal(ev('UID:f', 'SUMMARY:F', 'DTSTART:20270129T090000Z', `RRULE:FREQ=MONTHLY;BYDAY=${rep('-1FR', 300)};COUNT=2`)), WINDOW);
    expect(lastFri.map((e) => iso(e.startAt))).toEqual(['2027-01-29T09:00:00.000Z', '2027-02-26T09:00:00.000Z']);
  });

  it('many daily series do not push out a meeting today (the list is cut nearest today as it grows)', () => {
    const body = [...Array.from({ length: 100 }, (_, i) => ev(`UID:d${i}`, 'SUMMARY:D', 'DTSTART:20250101T090000Z', 'RRULE:FREQ=DAILY')), ev('UID:TODAY-MEETING', 'SUMMARY:Contoso', 'DTSTART:20261218T100000Z')];
    const out = parseIcal(cal(...body), { from: new Date('2026-09-18T00:00:00Z'), to: new Date('2027-06-19T00:00:00Z'), now: new Date('2026-12-18T00:00:00Z'), defaultTimeZone: 'UTC' });
    expect(out).toHaveLength(3000);
    expect(out.some((e) => e.uid === 'TODAY-MEETING')).toBe(true);
  });
});

describe('parseIcal — many zone names, many series (third review, 18 Dec 2026)', () => {
  const REQ9 = { from: new Date('2026-09-18T00:00:00Z'), to: new Date('2027-06-19T00:00:00Z'), now: new Date('2026-12-18T00:00:00Z'), defaultTimeZone: 'Asia/Muscat' };
  const E = (uid: string, ...lines: string[]) => ev(`UID:${uid}`, 'SUMMARY:x', ...lines);
  const run = (text: string) => {
    const t0 = performance.now();
    let result: ParsedEventLike[] | 'too big';
    try {
      result = parseIcal(text, REQ9);
    } catch (err) {
      if (!(err instanceof IcalTooBig)) throw err;
      result = 'too big';
    }
    return { result, ms: performance.now() - t0 };
  };
  type ParsedEventLike = ReturnType<typeof parseIcal>[number];

  it('600 made-up zones, then 199,000 EXDATEs each with a made-up zone: well under a second', () => {
    const warm = Array.from({ length: 600 }, (_, i) => E(`w${i}`, `DTSTART;TZID=Bogus/Warm${i}:20270101T090000`));
    const big = Array.from({ length: 199 }, (_, j) => `EXDATE;TZID=Fake/Zone_${j}:${Array.from({ length: 1000 }, () => '20270102T090000').join(',')}`);
    expect(run(cal(...warm, E('s', 'DTSTART:20270101T090000Z', 'RRULE:FREQ=DAILY', ...big))).ms).toBeLessThan(1000);
  });

  it('20,000 events each with their own made-up zones on three dates: well under a second', () => {
    const body = Array.from({ length: 20_000 }, (_, i) => E(`d${i}`, `RECURRENCE-ID;TZID=Bogus/R${i}:20270101T090000`, `DTSTART;TZID=Bogus/S${i}:20270101T090000`, `DTEND;TZID=Bogus/E${i}:20270101T100000`));
    expect(run(cal(...body)).ms).toBeLessThan(1000);
  });

  it('past 50 unknown zone names a calendar uses its own zone without looking them up; known names still read', () => {
    const body = [...Array.from({ length: 60 }, (_, i) => E(`b${i}`, `DTSTART;TZID=Bogus/Z${i}:20270105T090000`)), E('known', 'DTSTART;TZID=Europe/London:20270105T090000')];
    const out = parseIcal(cal(...body), WINDOW);
    expect(out.find((e) => e.uid === 'b59')!.startAt.toISOString()).toBe('2027-01-05T05:00:00.000Z'); // Muscat, the default
    expect(out.find((e) => e.uid === 'known')!.startAt.toISOString()).toBe('2027-01-05T09:00:00.000Z');
  });

  it('2,000 daily series in a zone (9-month window) still read: the 3,000 nearest today', () => {
    const body = Array.from({ length: 2000 }, (_, i) => E(`o${i}`, 'DTSTART;TZID=Asia/Dubai:20250101T090000', 'RRULE:FREQ=DAILY'));
    const { result, ms } = run(cal(...body));
    expect(result).not.toBe('too big');
    expect((result as ParsedEventLike[]).length).toBe(3000);
    expect(ms).toBeLessThan(4000);
  });

  it('4,800 weekly series still read; hostile rules are still refused quickly', () => {
    const weekly = run(cal(...Array.from({ length: 4800 }, (_, i) => E(`w${i}`, 'DTSTART:20250106T090000Z', 'RRULE:FREQ=WEEKLY'))));
    expect(weekly.result).not.toBe('too big');
    const ords: string[] = [];
    for (let n = -53; n <= 53; n++) if (n) for (const d of ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']) ords.push(`${n}${d}`);
    const pos = Array.from({ length: 366 }, (_, i) => `${i + 1},-${i + 1}`).join(',');
    const md = Array.from({ length: 31 }, (_, i) => `${i + 1},-${i + 1}`).join(',');
    const yearly = run(cal(...Array.from({ length: 50 }, (_, i) => E(`y${i}`, 'DTSTART:19000101T090000Z', `RRULE:FREQ=YEARLY;COUNT=100000;BYMONTH=1,2,3,4,5,6,7,8,9,10,11,12;BYDAY=${ords.join(',')};BYMONTHDAY=${md};BYSETPOS=${pos}`))));
    expect(yearly.ms).toBeLessThan(3000);
    const sevenDays = run(cal(...Array.from({ length: 3000 }, (_, i) => E(`s${i}`, 'DTSTART;TZID=Asia/Dubai:19000101T090000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU'))));
    expect(sevenDays.ms).toBeLessThan(3000);
  });
});

describe('zone offsets — cached by day, right on change-over days (final review, 18 Dec 2026)', () => {
  const W = (y: number, mo: number, d: number, h: number, mi: number) => ({ y, mo, d, h, mi, s: 0 });

  it('Europe/London around the March and October changes, asked in any order', () => {
    expect(iso(zonedToUtc(W(2027, 3, 28, 9, 0), 'Europe/London'))).toBe('2027-03-28T08:00:00.000Z');
    expect(iso(zonedToUtc(W(2027, 3, 28, 0, 30), 'Europe/London'))).toBe('2027-03-28T00:30:00.000Z');
    expect(iso(zonedToUtc(W(2027, 3, 28, 2, 30), 'Europe/London'))).toBe('2027-03-28T01:30:00.000Z');
    expect(iso(zonedToUtc(W(2027, 3, 27, 9, 0), 'Europe/London'))).toBe('2027-03-27T09:00:00.000Z');
    expect(iso(zonedToUtc(W(2027, 10, 31, 0, 30), 'Europe/London'))).toBe('2027-10-30T23:30:00.000Z');
    expect(iso(zonedToUtc(W(2027, 10, 31, 9, 0), 'Europe/London'))).toBe('2027-10-31T09:00:00.000Z');
  });

  it('America/New_York around the March and November changes', () => {
    expect(iso(zonedToUtc(W(2027, 3, 14, 9, 0), 'America/New_York'))).toBe('2027-03-14T13:00:00.000Z');
    expect(iso(zonedToUtc(W(2027, 3, 14, 1, 30), 'America/New_York'))).toBe('2027-03-14T06:30:00.000Z');
    expect(iso(zonedToUtc(W(2027, 3, 14, 3, 30), 'America/New_York'))).toBe('2027-03-14T07:30:00.000Z');
    expect(iso(zonedToUtc(W(2027, 3, 13, 9, 0), 'America/New_York'))).toBe('2027-03-13T14:00:00.000Z');
    expect(iso(zonedToUtc(W(2027, 11, 7, 9, 0), 'America/New_York'))).toBe('2027-11-07T14:00:00.000Z');
    expect(iso(zonedToUtc(W(2027, 11, 6, 21, 0), 'America/New_York'))).toBe('2027-11-07T01:00:00.000Z');
    expect(iso(zonedToUtc(W(2027, 11, 7, 23, 30), 'America/New_York'))).toBe('2027-11-08T04:30:00.000Z');
  });

  it('a daily London series keeps 9:00 local across the change', () => {
    const out = parseIcal(cal(ev('UID:l', 'SUMMARY:L', 'DTSTART;TZID=Europe/London:20270326T090000', 'RRULE:FREQ=DAILY;COUNT=4')), WINDOW);
    expect(out.map((e) => iso(e.startAt))).toEqual(['2027-03-26T09:00:00.000Z', '2027-03-27T09:00:00.000Z', '2027-03-28T08:00:00.000Z', '2027-03-29T08:00:00.000Z']);
  });

  const ZONES = Intl.supportedValuesOf('timeZone');
  const q = (i: number) => `${String(Math.floor((i % 96) / 4)).padStart(2, '0')}${String((i % 4) * 15).padStart(2, '0')}00`;
  const thrash = (n: number, rule: string) =>
    cal(...Array.from({ length: n }, (_, i) => ev(`UID:c${i}`, 'SUMMARY:x', `DTSTART;TZID=${ZONES[i % 200]}:20250101T${q(Math.floor(i / 200) * 7 + i)}`, `RRULE:${rule}`)));
  const timed = (text: string) => {
    const t0 = performance.now();
    try {
      parseIcal(text, { from: new Date('2026-09-18T00:00:00Z'), to: new Date('2027-06-19T00:00:00Z'), now: new Date('2026-12-18T00:00:00Z'), defaultTimeZone: 'Asia/Muscat' });
    } catch (err) {
      if (!(err instanceof IcalTooBig)) throw err;
    }
    return performance.now() - t0;
  };

  // About 1.5 s each on their own (10–12 s before); the limit leaves room for a loaded test machine.
  it('6,000 daily series over 200 zones, each at its own quarter hour: read or refused in seconds, not 12', () => {
    expect(timed(thrash(6000, 'FREQ=DAILY'))).toBeLessThan(4000);
  });

  it('20,000 seven-day weekly series over 200 zones: read or refused in seconds, not 10', () => {
    expect(timed(thrash(20_000, 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU'))).toBeLessThan(4000);
  });
});
