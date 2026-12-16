import { describe, expect, it } from 'vitest';
import { peopleIn, ruleWordsIn, runsIn, testResultIn, waitIn } from './rule-words-lang';
import type { TestResult } from './rule-engine';

// Arabic version, stage E (Dec 2026): what an automatic rule did (kept in English) in the reader's language.

describe('automatic rule runs in the reader’s language', () => {
  it('English is returned exactly as kept', () => {
    const runs = [{ summary: 'Notified Sara Ali and Omar Said. Set the priority to Urgent.' }];
    expect(runsIn(runs, 'en')).toBe(runs);
    expect(ruleWordsIn('Notified Sara Ali.', 'en')).toBe('Notified Sara Ali.');
  });

  it('a run summary, sentence by sentence', () => {
    expect(ruleWordsIn('Notified Sara Ali and Omar Said. Set the priority to Urgent.', 'ar')).toBe('أُرسل إشعار إلى Sara Ali وOmar Said. غُيّرت الأولوية إلى عاجلة.');
    expect(ruleWordsIn('Set the due date to 4 Jan 2027.', 'ar')).toBe('عُيّن تاريخ الاستحقاق إلى 4 يناير 2027.');
    expect(ruleWordsIn('Added the tag “site”. Moved it to Waiting.', 'ar')).toBe('أُضيف الوسم «site». نُقلت إلى Waiting.');
    expect(ruleWordsIn('Text queued for 3 people.', 'ar')).toBe('جُهّزت رسالة لـ 3 أشخاص.');
    expect(ruleWordsIn('Cancelled after waiting 2 hours and 30 minutes: It isn’t done any more.', 'ar')).toBe('أُلغي بعد الانتظار ساعتين و30 دقيقة: لم تعد مكتملة.');
    expect(ruleWordsIn('Couldn’t do one of the actions.', 'ar')).toBe('تعذّر تنفيذ أحد الإجراءات.');
    // A sentence nobody translated yet stays English beside the translated ones.
    expect(ruleWordsIn('Did a new thing. Added a comment.', 'ar')).toBe('Did a new thing. أُضيف تعليق.');
  });

  it('names and waits', () => {
    expect(peopleIn('Sara Ali, Omar Said and Hana', 'ar')).toBe('Sara Ali وOmar Said وHana');
    expect(peopleIn('A, B, C and 2 more', 'ar')).toBe('A وB وC وشخصان آخران');
    expect(waitIn('1 day', 'ar')).toBe('يوم واحد');
    expect(waitIn('a while', 'ar')).toBe('مدة');
  });

  it('Test on a task', () => {
    const r: TestResult = { matches: true, reason: null, task: { id: 't1', key: 'ACME-1', title: 'Pump' }, steps: [{ words: 'Would notify Sara Ali.', status: 'done' }], later: '2 hours later' };
    expect(testResultIn(r, 'en')).toBe(r);
    expect(testResultIn(r, 'ar')).toMatchObject({ steps: [{ words: 'سيُرسل إشعار إلى Sara Ali.', status: 'done' }], later: 'بعد ساعتين' });
    const no: TestResult = { matches: false, reason: 'It is due in 3 days.', task: r.task, steps: [] };
    expect(testResultIn(no, 'ar').reason).toBe('تستحق بعد 3 أيام.');
    expect(testResultIn(no, 'ar')).not.toHaveProperty('later');
  });
});
