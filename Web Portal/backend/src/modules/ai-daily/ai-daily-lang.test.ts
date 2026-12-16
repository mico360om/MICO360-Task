import { describe, expect, it } from 'vitest';
import { plainCatchUp, type CatchUpFacts } from './ai-daily-facts';
import { noteIn } from './ai-daily-routes';

// Arabic version, stage E (Dec 2026): the facts-only answers in the reader's language. The AI's own words already
// follow the person (ai-daily-service languageOf: User.locale 'ar' → Modern Standard Arabic).

const facts = (over: Partial<CatchUpFacts> = {}): CatchUpFacts => ({
  key: 'ACME-12',
  title: 'Pump check',
  status: 'In progress',
  priority: 'HIGH',
  due: '2026-12-14',
  late: 2,
  assignees: null,
  progress: 40,
  description: null,
  checklist: { open: [], done: 1, total: 3 },
  comments: [{ by: 'Sara Ali', at: '2026-12-15 09:00', text: 'Any news?' }],
  history: [],
  blockedBy: [{ key: 'ACME-3', title: 'Order parts', status: 'To do' }],
  meeting: null,
  ...over,
});

describe('Your day / Catch me up without AI, in the reader’s language', () => {
  it('English word for word as before', () => {
    expect(plainCatchUp(facts())).toEqual({
      where: 'ACME-12 is In progress (40%) · due 2026-12-14, 2 days late · checklist 1 of 3 done',
      next: ['Answer the latest comment from Sara Ali: “Any news?”'],
      risks: ['Overdue by 2 days', 'Waiting on ACME-3 Order parts', 'Nobody is assigned'],
    });
    expect(plainCatchUp(facts({ status: null, progress: null, due: null, late: null, checklist: { open: [], done: 0, total: 0 } })).where).toBe('ACME-12 is open · no due date');
  });

  it('Arabic: the status, the day and the counts in Arabic; names, titles and comments as written', () => {
    expect(plainCatchUp(facts(), 'ar')).toEqual({
      where: 'ACME-12: قيد التنفيذ (40%) · تستحق في 14 ديسمبر 2026، متأخرة يومين · قائمة التحقق: اكتمل 1 من أصل 3',
      next: ['رُدّ على آخر تعليق من Sara Ali: «Any news?»'],
      risks: ['متأخرة يومين', 'بانتظار ACME-3 Order parts', 'غير مسندة لأحد'],
    });
    expect(plainCatchUp(facts({ status: null, progress: null, due: null, late: null }), 'ar').where).toBe('ACME-12: مفتوحة · بلا تاريخ استحقاق · قائمة التحقق: اكتمل 1 من أصل 3');
  });

  it('the notes beside the facts', () => {
    expect(noteIn('AI isn’t set up — here are the facts.', 'en')).toBe('AI isn’t set up — here are the facts.');
    expect(noteIn('AI isn’t set up — here are the facts.', 'ar')).toBe('لم يُعدّ الذكاء الاصطناعي بعد — إليك المعطيات.');
    expect(noteIn('AI took too long — write your reply.', 'ar')).toBe('استغرق الذكاء الاصطناعي وقتًا طويلًا — اكتب ردك بنفسك.');
    expect(noteIn('AI found no tasks in it — each line became a task instead. Check them before creating.', 'ar')).toBe('لم يجد الذكاء الاصطناعي مهام فيه — صار كل سطر مهمة. راجعها قبل الإنشاء.');
    expect(noteIn('Stopped.', 'ar')).toBe('توقّف.');
    expect(noteIn(null, 'ar')).toBeNull();
    expect(noteIn('Something new.', 'ar')).toBe('Something new.');
  });
});
