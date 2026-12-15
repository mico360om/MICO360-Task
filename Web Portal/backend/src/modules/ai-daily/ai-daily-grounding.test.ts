import { describe, expect, it } from 'vitest';
import { groundsOf, isGrounded, numbersIn, taskKeysIn, ungrounded, westernDigits } from './ai-daily-grounding';

describe('AI words keep to the numbers they were given', () => {
  const grounds = groundsOf(['Today 2026-12-16. Due today: 2 (ACME-41 Send the quote; ACME-7 Book the crane). Meetings: 09:30 Site walk.']);

  it('finds numbers and task numbers, Arabic digits included', () => {
    expect(taskKeysIn('Finish acme-41 and ACME-7.')).toEqual(['ACME-41', 'ACME-7']);
    expect(numbersIn('1,250 riyals, 2.5 hours, task ACME-9, ٣ items')).toEqual(['1250', '2.5', '3']);
    expect(westernDigits('٠١٢۳')).toBe('0123');
  });

  it('accepts words whose numbers all come from the facts', () => {
    expect(isGrounded('You have 2 tasks due today, ACME-41 first, and a site walk at 09:30.', grounds)).toBe(true);
    expect(isGrounded('Task 41 comes first on 16 December.', grounds)).toBe(true);
    expect(isGrounded('لديك ٢ مهام اليوم', grounds)).toBe(true);
  });

  it('names what the facts never had', () => {
    expect(ungrounded('You have 3 tasks due, ACME-99 is late.', grounds)).toEqual(['ACME-99', '3']);
    expect(isGrounded('Budget 4,000 OMR', grounds)).toBe(false);
  });
});
