import { describe, expect, it } from 'vitest';
import { acceptPlan, lengthFrom, nameFrom, plainPlan, planFrame, startFrom } from './plan';
import type { WorkCalendar } from '../../lib/working-days';

// Sunday to Thursday, with a holiday on Sunday 10 Jan 2027.
const cal: WorkCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: [{ day: '2027-01-10', name: 'Holiday' }] };
const TODAY = '2026-12-16'; // a Wednesday

describe('reading the sentence', () => {
  it('finds the start in many ways', () => {
    expect(startFrom('Office fit-out, 6 weeks, start 1 Jan', TODAY)).toBe('2027-01-01');
    expect(startFrom('from 2027-02-07', TODAY)).toBe('2027-02-07');
    expect(startFrom('starting Jan 4th 2027', TODAY)).toBe('2027-01-04');
    expect(startFrom('begins 04/01/2027', TODAY)).toBe('2027-01-04');
    expect(startFrom('start 20 December', TODAY)).toBe('2026-12-20');
    expect(startFrom('start next Sunday', TODAY)).toBe('2026-12-20');
    expect(startFrom('tomorrow', TODAY)).toBe('2026-12-17');
    expect(startFrom('a fit-out', TODAY)).toBeNull();
    expect(startFrom('start 31 Feb 2027', TODAY)).toBeNull();
  });

  it('finds the length (Arabic digits and words too)', () => {
    expect(lengthFrom('6 weeks')).toEqual({ n: 6, unit: 'weeks' });
    expect(lengthFrom('in 15 working days')).toEqual({ n: 15, unit: 'working-days' });
    expect(lengthFrom('2 months')).toEqual({ n: 2, unit: 'months' });
    expect(lengthFrom('٣ أسابيع')).toEqual({ n: 3, unit: 'weeks' });
    expect(lengthFrom('no length')).toBeNull();
  });

  it('names the project from the first part', () => {
    expect(nameFrom('Office fit-out, 6 weeks, start 1 Jan')).toBe('Office fit-out');
    expect(nameFrom('تجهيز المكتب، ٦ أسابيع')).toBe('تجهيز المكتب، ٦ أسابيع');
  });

  it('the frame: start snapped to a working day, end the last working day, holidays left out', () => {
    expect(planFrame('Office fit-out, 6 weeks, start 1 Jan', TODAY, cal)).toEqual({
      name: 'Office fit-out',
      start: '2027-01-03',
      end: '2027-02-11', // 6 weeks of Sun–Thu days less the holiday: 29 working days
      workingDays: 29,
      said: { start: true, length: true },
    });
    const plain = planFrame('Warehouse racking', TODAY, cal);
    expect(plain.said).toEqual({ start: false, length: false });
    expect(plain.start).toBe('2026-12-17');
  });
});

describe('the plain plan', () => {
  it('four phases with two tasks each, all dated on working days inside the plan', () => {
    const frame = planFrame('Office fit-out, 6 weeks, start 1 Jan', TODAY, cal);
    const d = plainPlan(frame, cal);
    expect(d.items.filter((i) => i.kind === 'milestone').map((i) => i.title)).toEqual(['Plan and design done', 'Prepare done', 'Do the work done', 'Check and hand over done']);
    expect(d.items).toHaveLength(12);
    for (const i of d.items) {
      expect(i.start >= frame.start && i.due <= frame.end && i.start <= i.due).toBe(true);
      expect(i.due).not.toBe('2027-01-10');
    }
    expect(d.items.at(-1)!.due).toBe(frame.end);
  });

  it('in Arabic for an Arabic reader', () => {
    const d = plainPlan(planFrame('تجهيز المكتب، ٦ أسابيع', TODAY, cal), cal, 'ar');
    expect(d.items[2]!.title).toBe('اكتمال التخطيط والتصميم');
  });

  it('a one-day plan still works', () => {
    const frame = planFrame('Move the printer, 1 working day, start 2027-01-04', TODAY, cal);
    expect(frame.workingDays).toBe(1);
    expect(plainPlan(frame, cal).items.every((i) => i.start === '2027-01-04' && i.due === '2027-01-04')).toBe(true);
  });
});

describe("the AI's plan", () => {
  const text = 'Office fit-out, 6 weeks, start 1 Jan';
  const frame = planFrame(text, TODAY, cal);

  it('turns working-day numbers into dates, cuts work at the plan end and drops what starts after it', () => {
    const d = acceptPlan(
      {
        phases: [
          { title: 'Design', startDay: 0, days: 5, tasks: [{ title: 'Measure the site', description: 'Walk the floor.', startDay: 0, days: 2, priority: 'HIGH' }] },
          { title: 'Build', startDay: 25, days: 20, tasks: [{ title: 'Install partitions', description: '', startDay: 40, days: 3, priority: 'SUPER_URGENT' }] },
        ],
      },
      text,
      frame,
      cal,
    )!;
    expect(d.items.map((i) => [i.kind, i.title, i.start, i.due, i.priority])).toEqual([
      ['task', 'Measure the site', '2027-01-03', '2027-01-04', 'HIGH'],
      ['milestone', 'Design done', '2027-01-03', '2027-01-07', 'HIGH'],
      // A task starting after the plan's last day is dropped; the phase is cut at the plan's end.
      ['milestone', 'Build done', '2027-02-08', '2027-02-11', 'HIGH'],
    ]);
  });

  it('leaves out names with numbers the request never said', () => {
    const d = acceptPlan(
      { phases: [{ title: 'Build', startDay: 0, days: 5, tasks: [{ title: 'Install 40 desks', startDay: 0, days: 1 }, { title: 'Paint the walls', description: 'Two coats, 3 colours.', startDay: 1, days: 1 }, { title: 'Week 6 snag list', startDay: 2, days: 1 }] }] },
      text,
      frame,
      cal,
    )!;
    expect(d.items.map((i) => i.title)).toEqual(['Paint the walls', 'Week 6 snag list', 'Build done']);
    expect(d.items[0]!.description).toBeNull();
  });

  it('nothing usable: null (the plain plan stays)', () => {
    expect(acceptPlan({}, text, frame, cal)).toBeNull();
    expect(acceptPlan({ phases: [{ title: 'X', startDay: 99, days: 1 }] }, text, frame, cal)).toBeNull();
  });
});
