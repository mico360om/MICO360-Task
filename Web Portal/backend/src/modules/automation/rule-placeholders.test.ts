import { describe, it, expect } from 'vitest';
import { daysToDue, fillPlaceholders, NO_DAYS, noDaysWords, PLACEHOLDERS } from './rule-placeholders';
import { placeholderDays } from './rule-engine';
import type { TaskFacts } from './rule-match';

const v = { task: 'ACME-12 · Fix the gate', project: 'Contoso Tower', days: 3, rule: 'Late work' };

describe('a rule message’s fields (shared with the web app’s preview)', () => {
  it('names the four fields', () => {
    expect(PLACEHOLDERS).toEqual(['task', 'project', 'days', 'rule']);
  });

  it('fills every field, any case; an unknown {word} stays as typed', () => {
    expect(fillPlaceholders('{Task} in {project} is {days} days late ({rule}) {who}', v)).toBe('ACME-12 · Fix the gate in Contoso Tower is 3 days late (Late work) {who}');
  });

  it('“{days} days” reads right for one day', () => {
    expect(fillPlaceholders('Overdue by {days} days.', { ...v, days: 1 })).toBe('Overdue by 1 day.');
    expect(fillPlaceholders('Overdue by {days} day.', { ...v, days: 4 })).toBe('Overdue by 4 days.');
    expect(fillPlaceholders('Due in {days} days', { ...v, days: 0 })).toBe('Due in 0 days');
    expect(fillPlaceholders('{days}', { ...v, days: 1 })).toBe('1');
    // Only a whole word: "daystar" is left alone.
    expect(fillPlaceholders('{days} daystar', v)).toBe('3 daystar');
  });

  it('a missing {days} (no due date) says so instead of leaving a gap, with its unit word', () => {
    expect(fillPlaceholders('This task is {days} days overdue.', { ...v, days: null })).toBe('This task is no due date overdue.');
    expect(fillPlaceholders('Days: {days}', { ...v, days: null })).toBe(`Days: ${NO_DAYS.en}`);
    expect(fillPlaceholders('{who} {days}', { ...v, days: null })).toBe('{who} no due date');
  });

  it('the missing words follow the message’s own language (Arabic letters → Arabic)', () => {
    expect(noDaysWords('Late by {days}')).toBe(NO_DAYS.en);
    expect(noDaysWords('متأخرة {days} يوم')).toBe(NO_DAYS.ar);
    expect(fillPlaceholders('المهمة {task} متأخرة {days} يوم', { ...v, days: null })).toBe(`المهمة ACME-12 · Fix the gate متأخرة ${NO_DAYS.ar}`);
    // The Arabic unit word goes with a missing number too; with a number it stays as typed.
    expect(fillPlaceholders('متأخرة {days} أيام.', { ...v, days: null })).toBe(`متأخرة ${NO_DAYS.ar}.`);
    expect(fillPlaceholders('متأخرة {days} يومًا', { ...v, days: null })).toBe(`متأخرة ${NO_DAYS.ar}`);
    expect(fillPlaceholders('متأخرة {days} أيام', v)).toBe('متأخرة 3 أيام');
    expect(fillPlaceholders('{days} أيامها', { ...v, days: null })).toBe(`${NO_DAYS.ar} أيامها`);
  });

  it('days to the due date, either way; null without one', () => {
    expect(daysToDue('2026-12-16', '2026-12-19')).toBe(3);
    expect(daysToDue('2026-12-16', '2026-12-10')).toBe(6);
    expect(daysToDue('2026-12-16', '2026-12-16')).toBe(0);
    expect(daysToDue('2026-03-01', '2026-02-27')).toBe(2);
    expect(daysToDue('2026-12-16', null)).toBeNull();
  });
});

describe('{days} as a rule fills it', () => {
  const task = { dueDate: new Date('2026-12-19T08:00:00Z') } as Pick<TaskFacts, 'dueDate'>;
  const base = { days: null, today: '2026-12-16', timeZone: 'Asia/Muscat', task };
  it('a time rule’s own count wins (overdue by, due in, no update for, waiting)', () => {
    expect(placeholderDays({ ...base, days: 5 })).toBe(5);
  });
  it('otherwise the days to or past the due date (company time)', () => {
    expect(placeholderDays(base)).toBe(3);
    expect(placeholderDays({ ...base, task: { dueDate: new Date('2026-12-14T21:00:00Z') } })).toBe(1);
  });
  it('no due date: missing', () => {
    expect(placeholderDays({ ...base, task: { dueDate: null } })).toBeNull();
  });
});
