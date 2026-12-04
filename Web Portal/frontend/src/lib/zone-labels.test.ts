import { describe, it, expect } from 'vitest';
import { companyZoneChoice, gmtOffset, sortedZoneOptions, zoneClock, zoneHelp, zoneOffsetMinutes, zoneOptionLabel, zoneSummary } from './zone-labels';

// 1.29 (owner, 4 Dec 2026): a building's time zone reads as what it is — name, offset and the time there now.
// 02:42 UTC on 4 Dec 2026 is 6:42 AM in Muscat (UTC+4).
const DEC = new Date('2026-12-04T02:42:00Z');
const JUL = new Date('2026-07-04T02:42:00Z');

describe('zone offsets (for the day asked about — daylight saving included)', () => {
  it('reads the offset in minutes', () => {
    expect(zoneOffsetMinutes('Asia/Muscat', DEC)).toBe(240);
    expect(zoneOffsetMinutes('Asia/Kolkata', DEC)).toBe(330);
    expect(zoneOffsetMinutes('UTC', DEC)).toBe(0);
    expect(zoneOffsetMinutes('America/New_York', DEC)).toBe(-300);
    expect(zoneOffsetMinutes('America/New_York', JUL)).toBe(-240);
    expect(zoneOffsetMinutes('Europe/London', JUL)).toBe(60);
  });
  it('writes it as GMT±hh:mm', () => {
    expect(gmtOffset('Asia/Dubai', DEC)).toBe('GMT+04:00');
    expect(gmtOffset('Asia/Kolkata', DEC)).toBe('GMT+05:30');
    expect(gmtOffset('UTC', DEC)).toBe('GMT+00:00');
    expect(gmtOffset('America/St_Johns', DEC)).toBe('GMT-03:30');
  });
});

describe('labels', () => {
  it('an option: offset, city, then the zone’s name', () => {
    expect(zoneOptionLabel('Asia/Dubai', DEC)).toBe('(GMT+04:00) Dubai — Asia/Dubai');
    expect(zoneOptionLabel('America/Argentina/Buenos_Aires', DEC)).toBe('(GMT-03:00) Buenos Aires — America/Argentina/Buenos_Aires');
    expect(zoneOptionLabel('UTC', DEC)).toBe('(GMT+00:00) UTC — UTC');
  });
  it('options are sorted by offset, then by name', () => {
    const list = sortedZoneOptions(['Asia/Muscat', 'Europe/London', 'Asia/Dubai', 'America/New_York', 'Asia/Kolkata'], DEC);
    expect(list.map((o) => o.value)).toEqual(['America/New_York', 'Europe/London', 'Asia/Dubai', 'Asia/Muscat', 'Asia/Kolkata']);
    expect(list[2]).toEqual({ value: 'Asia/Dubai', label: '(GMT+04:00) Dubai — Asia/Dubai' });
  });
  it('the time there now, and a short summary', () => {
    expect(zoneClock('Asia/Muscat', DEC)).toBe('6:42 AM');
    expect(zoneSummary('Asia/Muscat', DEC)).toBe('Asia/Muscat (GMT+04:00)');
  });
  it('the help line under the select', () => {
    expect(zoneHelp('Asia/Dubai', DEC)).toBe('Rooms in this building will show times in Asia/Dubai (GMT+04:00) — it is 6:42 AM there now.');
  });
});

describe('the "same as the company" choice', () => {
  it('one zone: says which, with the time there now', () => {
    expect(companyZoneChoice([{ name: 'Contoso', timeZone: 'Asia/Muscat' }, { name: 'Fabrikam', timeZone: 'Asia/Muscat' }], DEC)).toEqual({
      label: 'Same as the company — Asia/Muscat (GMT+04:00), now 6:42 AM',
      help: 'Rooms in this building will show times in Asia/Muscat (GMT+04:00) — it is 6:42 AM there now.',
    });
  });
  it('companies in different zones: "Same as each company", listed in the help', () => {
    expect(companyZoneChoice([{ name: 'Contoso', timeZone: 'Asia/Muscat' }, { name: 'Fabrikam', timeZone: 'Europe/London' }], DEC)).toEqual({
      label: 'Same as each company',
      help: 'Rooms in this building will show times in each company’s time zone: Contoso — Asia/Muscat (GMT+04:00), now 6:42 AM; Fabrikam — Europe/London (GMT+00:00), now 2:42 AM.',
    });
  });
});
