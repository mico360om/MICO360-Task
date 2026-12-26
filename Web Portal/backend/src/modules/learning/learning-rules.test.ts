import { describe, expect, it } from 'vitest';
import type { WorkCalendar } from '../../lib/working-days';
import { creditSeconds, enoughOn, firstWorkingDayOfWeek, highestStep, learnedOn, pickCourse, reminderDue, reminderWords, streakOf, COURSE_STEPS, type LearningCourse, type LearningDay, type ReminderFacts } from './learning-rules';

// Sunday to Thursday. 3 Jan 2027 is a Sunday; 13 Jan is a holiday.
const CAL: WorkCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: [{ day: '2027-01-13', name: 'Holiday', recurring: false }] } as WorkCalendar;
const at = (s: string) => new Date(`2027-01-04T${s}Z`);

describe('creditSeconds', () => {
  it('adds what the page counted, up to a minute', () => {
    expect(creditSeconds(30, null, at('08:00:00'))).toBe(30);
    expect(creditSeconds(30, at('07:59:30'), at('08:00:00'))).toBe(30);
    expect(creditSeconds(5000, at('01:00:00'), at('08:00:00'))).toBe(60);
  });
  it('two tabs at once count once', () => {
    expect(creditSeconds(30, at('07:59:58'), at('08:00:00'))).toBe(2);
    expect(creditSeconds(30, at('08:00:00'), at('08:00:00'))).toBe(0);
  });
  it('a clock that went back, or a wrong number, adds nothing', () => {
    expect(creditSeconds(30, at('08:00:10'), at('08:00:00'))).toBe(0);
    expect(creditSeconds(-5, null, at('08:00:00'))).toBe(0);
  });
  it('a PDF lesson may add its own length', () => expect(creditSeconds(500, at('07:00:00'), at('08:00:00'), 240)).toBe(240));
});

const day = (key: string, minutes: number, goal: number | null = 10, lessons = 0): [string, LearningDay] => [key, { day: key, seconds: minutes * 60, goalMinutes: goal, lessons }];

describe('streakOf', () => {
  it('counts working days in a row; the weekend and a holiday never break it', () => {
    const days = new Map([day('2027-01-06', 10), day('2027-01-07', 12), day('2027-01-10', 10), day('2027-01-11', 10), day('2027-01-12', 10), day('2027-01-14', 10)]);
    expect(streakOf(days, '2027-01-14', CAL)).toEqual({ length: 6, firstDay: '2027-01-06', brokenOn: '2027-01-05' });
    // Only the days read are judged: a run reaching their edge has no known break.
    expect(streakOf(days, '2027-01-14', CAL, '2027-01-06').brokenOn).toBeNull();
  });
  it('today not met yet does not break it; a missed day does', () => {
    const days = new Map([day('2027-01-04', 10), day('2027-01-05', 10)]);
    expect(streakOf(days, '2027-01-06', CAL).length).toBe(2);
    expect(streakOf(days, '2027-01-07', CAL).length).toBe(0);
  });
  it('each day keeps its own goal; a day with the goal off ends it', () => {
    expect(streakOf(new Map([day('2027-01-04', 10, 20), day('2027-01-05', 10, 10)]), '2027-01-05', CAL).length).toBe(1);
    expect(streakOf(new Map([day('2027-01-04', 30, null), day('2027-01-05', 10)]), '2027-01-05', CAL).length).toBe(1);
  });
});

describe('enough learning', () => {
  it('goal on: the goal; goal off: any learning', () => {
    expect(enoughOn(day('d', 9)[1])).toBe(false);
    expect(enoughOn(day('d', 10)[1])).toBe(true);
    expect(enoughOn(day('d', 1, null)[1])).toBe(true);
    expect(enoughOn(undefined)).toBe(false);
  });
  it('a finished lesson is learning, a few seconds are not', () => {
    expect(learnedOn({ seconds: 20, lessons: 0 })).toBe(false);
    expect(learnedOn({ seconds: 0, lessons: 1 })).toBe(true);
  });
});

const facts = (o: Partial<ReminderFacts>): ReminderFacts => ({ frequency: 'SMART', today: '2027-01-06', sinceDay: '2026-12-01', lastLearnedDay: null, lastReminderDay: null, unanswered: 0, enoughToday: false, weekStart: 0, ...o });

describe('reminderDue: Smart', () => {
  const due = (o: Partial<ReminderFacts>) => reminderDue(facts(o), CAL);
  it('after two whole working days without learning', () => {
    expect(due({ lastLearnedDay: '2027-01-03', today: '2027-01-05' })).toBe(false);
    expect(due({ lastLearnedDay: '2027-01-03', today: '2027-01-06' })).toBe(true);
    // Wednesday; the weekend does not count: Thursday and Sunday are the two days.
    expect(due({ lastLearnedDay: '2027-01-06', today: '2027-01-10' })).toBe(false);
    expect(due({ lastLearnedDay: '2027-01-06', today: '2027-01-11' })).toBe(true);
  });
  it('counts from the release day at the earliest', () => {
    expect(due({ sinceDay: '2027-01-04', today: '2027-01-05' })).toBe(false);
    expect(due({ sinceDay: '2027-01-04', today: '2027-01-07' })).toBe(true);
  });
  it('then every three working days, weekly after three, and over again after learning', () => {
    const o = { lastLearnedDay: '2027-01-03', lastReminderDay: '2027-01-06' };
    expect(due({ ...o, unanswered: 1, today: '2027-01-10' })).toBe(false);
    expect(due({ ...o, unanswered: 1, today: '2027-01-11' })).toBe(true);
    expect(due({ ...o, unanswered: 3, today: '2027-01-12' })).toBe(false);
    expect(due({ ...o, unanswered: 3, lastReminderDay: '2027-01-05', today: '2027-01-12' })).toBe(true);
    expect(due({ lastLearnedDay: '2027-01-10', lastReminderDay: '2027-01-06', unanswered: 3, today: '2027-01-12' })).toBe(false);
  });
  it('never on a day off, twice a day, or when enough was learned', () => {
    expect(due({ lastLearnedDay: '2026-12-20', today: '2027-01-08' })).toBe(false);
    expect(due({ lastLearnedDay: '2026-12-20', today: '2027-01-13' })).toBe(false);
    expect(due({ lastLearnedDay: '2026-12-20', lastReminderDay: '2027-01-06' })).toBe(false);
    expect(due({ lastLearnedDay: '2026-12-20', enoughToday: true })).toBe(false);
  });
});

describe('reminderDue: the other choices', () => {
  it('daily: every working day until enough', () => {
    expect(reminderDue(facts({ frequency: 'DAILY' }), CAL)).toBe(true);
    expect(reminderDue(facts({ frequency: 'DAILY', enoughToday: true }), CAL)).toBe(false);
    expect(reminderDue(facts({ frequency: 'DAILY', today: '2027-01-08' }), CAL)).toBe(false);
  });
  it('weekly: the first working day of the week, whatever the week start', () => {
    expect(reminderDue(facts({ frequency: 'WEEKLY', today: '2027-01-03' }), CAL)).toBe(true);
    expect(reminderDue(facts({ frequency: 'WEEKLY', today: '2027-01-04' }), CAL)).toBe(false);
    expect(firstWorkingDayOfWeek('2027-01-03', 6, CAL)).toBe(true);
    expect(firstWorkingDayOfWeek('2027-01-04', 1, CAL)).toBe(true);
  });
  it('off: never; and never on the release day itself', () => {
    expect(reminderDue(facts({ frequency: 'OFF', lastLearnedDay: '2026-12-01' }), CAL)).toBe(false);
    expect(reminderDue(facts({ frequency: 'DAILY', sinceDay: '2027-01-06' }), CAL)).toBe(false);
  });
});

const course = (o: Partial<LearningCourse>): LearningCourse => ({ courseId: 'c', title: 'Tasks', status: 'IN_PROGRESS', progressPct: 60, dueDay: null, overdue: false, lastActivityAt: null, next: { lessonId: 'l', title: 'Kanban board', minutes: 3 }, reviewLeft: 0, ...o });

describe('one reminder for several courses, and its words', () => {
  it('the nearest due date, else the last one opened', () => {
    const a = course({ courseId: 'a', lastActivityAt: new Date(2) });
    const b = course({ courseId: 'b', lastActivityAt: new Date(1), dueDay: '2027-02-01' });
    const c = course({ courseId: 'c', dueDay: '2027-01-20' });
    expect(pickCourse([a, b, c])!.courseId).toBe('c');
    expect(pickCourse([course({ courseId: 'x', lastActivityAt: new Date(1) }), a])!.courseId).toBe('a');
    expect(pickCourse([])).toBeNull();
  });
  it('says progress, days away and the next lesson', () => {
    const w = (c: Partial<LearningCourse>, daysAway: number | null = null, frequency: ReminderFacts['frequency'] = 'SMART') => reminderWords(course(c), { frequency, daysAway, weekMinutes: 1 }).body;
    expect(w({})).toBe('You are 60% through. Next: Kanban board (3 min).');
    expect(w({}, 5)).toBe('It has been 5 days. You are 60% through. Next: Kanban board (3 min).');
    expect(w({ progressPct: 0 }, 5)).toBe('A few minutes a day is enough to finish it. Next: Kanban board (3 min).');
    expect(w({ status: 'REVIEW', progressPct: 100, reviewLeft: 2, next: null })).toBe('2 changed lessons to review.');
    expect(w({}, null, 'WEEKLY')).toBe('You learned for 1 min last week and are 60% through. Next: Kanban board (3 min).');
  });
  it('only the highest step reached', () => {
    expect(highestStep(COURSE_STEPS, 24)).toBeNull();
    expect(highestStep(COURSE_STEPS, 60)).toBe(50);
  });
});
