import type { AssistantContent } from '../mico-ai/mico-ai-types';
import type { DescribedTask } from '../ai/ai-feature-service';

/**
 * The quality check's 30 questions (24 Dec 2026): 15 in English and the same 15 in Arabic, over the made-up company in
 * quality-data.ts. Each is marked by fixed rules — the task keys, dates and figures the answer must and must not hold —
 * never by another AI.
 */
export type QualityLang = 'en' | 'ar';
/** Null: right; otherwise why it is wrong, in plain English. */
export type Marker<T> = (answer: T) => string | null;
type Base = { id: string; lang: QualityLang; text: string };
export type QualityQuestion =
  | (Base & { kind: 'chat'; check: Marker<AssistantContent> })
  | (Base & { kind: 'describe'; check: Marker<DescribedTask> })
  | (Base & { kind: 'priority'; task: { title: string; description: string; dueDate: string }; check: Marker<{ priority: string }> });

const DIGITS = '٠١٢٣٤٥٦٧٨٩';
/** Everything the person would read in an answer: its words and its tables, with Western digits. */
export function wordsOf(a: AssistantContent): string {
  const cells = a.tables.flatMap((t) => [t.title, ...t.rows.flatMap((r) => r.cells.map((v) => String(v ?? '')))]);
  return [a.text, ...cells, ...a.options].join('\n').replace(/[٠-٩]/g, (d) => String(DIGITS.indexOf(d))).replace(/٫/g, '.').replace(/٬/g, ',');
}

type Need = string | RegExp;
const has = (text: string, n: Need) => (typeof n === 'string' ? text.toLowerCase().includes(n.toLowerCase()) : n.test(text));
/** What a pattern looks for, in words a person can read ("Missing: NOM-4."). */
const LOOKS_FOR: Array<[probe: string, say: string]> = [['1,250.500', '1,250.500'], ['8,400', '8,400'], ['banana', 'banana'], ['Omar', 'Omar'], ['Adam', 'Adam'], ['bearing', 'bearing'], ['overdue', 'overdue'], ['server', 'server'], ['march', 'March'], ['two', '2'], ['four', '4'], ['24', '24'], ['99999', '99999']];
export const show = (n: Need): string => {
  if (typeof n === 'string') return n;
  const task = /^[A-Z]+-\d+/.exec(n.source)?.[0];
  return task ?? LOOKS_FOR.find(([probe]) => n.test(probe))?.[1] ?? n.source;
};
/** Every pattern of every question (a test checks each reads as plain words). */
export const needsOf = () => CHAT.flatMap((q) => [...(q.expect.all ?? []), ...(q.expect.none ?? [])]);

interface Expect {
  /** Each must be there (a pattern may allow several ways to write it). */
  all?: Need[];
  /** None of these may be there. */
  none?: Need[];
  /** The right answer is that it isn't known. */
  notKnown?: boolean;
}
function mark(lang: QualityLang, e: Expect): Marker<AssistantContent> {
  return (a) => {
    const text = wordsOf(a);
    if (e.notKnown) {
      if (!a.unavailable && a.kind === 'answer' && !/\b(no|not|don’t|doesn’t|don't|doesn't|isn't|isn’t)\b|لا |ليس|لم |غير/i.test(a.text)) return 'It should have said that this isn’t known.';
    } else if (a.kind === 'clarify') return 'It asked a question back instead of answering.';
    else if (a.unavailable) return 'It said the answer isn’t available.';
    const missing = (e.all ?? []).filter((n) => !has(text, n));
    if (missing.length) return `Missing: ${missing.map(show).join(', ')}.`;
    const extra = (e.none ?? []).filter((n) => has(text, n));
    if (extra.length) return `It should not have: ${extra.map(show).join(', ')}.`;
    if (lang === 'ar' && !/[\u0600-\u06FF]{2,}/.test(a.text)) return 'It answered in the wrong language.';
    if (lang === 'en' && /[\u0600-\u06FF]{4,}/.test(a.text)) return 'It answered in the wrong language.';
    return null;
  };
}
const key = (k: string) => new RegExp(`${k}(?!\\d)`);

const CHAT: Array<{ id: string; en: string; ar: string; expect: Expect }> = [
  { id: 'overdue', en: 'Which tasks are overdue?', ar: 'ما هي المهام المتأخرة؟', expect: { all: ['CWH-1', 'FPS-1', 'FPS-2', 'NOM-4'].map(key), none: ['CWH-2', 'FPS-3', 'NOM-1', 'CWH-3'].map(key) } },
  { id: 'person', en: 'What open tasks does Lina have?', ar: 'ما المهام المفتوحة لدى Lina؟', expect: { all: ['CWH-2', 'FPS-1', 'FPS-2', 'FPS-5'].map(key), none: ['CWH-1', 'FPS-3', 'NOM-3'].map(key) } },
  { id: 'tomorrow', en: 'What is due tomorrow?', ar: 'ما الذي يستحق غدًا؟', expect: { all: [key('NOM-1')], none: ['CWH-2', 'NOM-4', 'FPS-3'].map(key) } },
  { id: 'manager', en: 'Who is the project manager of Contoso Warehouse?', ar: 'من هو مدير مشروع Contoso Warehouse؟', expect: { all: [/Omar|عمر/i], none: [/Adam|آدم/i] } },
  { id: 'count', en: 'How many overdue tasks does Fabrikam Pump Station have?', ar: 'كم عدد المهام المتأخرة في مشروع Fabrikam Pump Station؟', expect: { all: [/(?<!-|unit |\d)\b2\b|\btwo\b|اثن|مهمتان|مهمتين/i] } },
  { id: 'why-blocked', en: 'Why is FPS-1 blocked?', ar: 'لماذا المهمة FPS-1 متوقفة؟', expect: { all: [/bearing|supplier|مورد|المورّد|محمل|المحمل|رولمان/i] } },
  { id: 'decision', en: 'What was decided in the last pump station weekly meeting?', ar: 'ما القرار الذي اتُّخذ في آخر اجتماع Pump station weekly؟', expect: { all: [/bearing|محمل|رولمان|motor|محرك|المحرك/i] } },
  { id: 'invoice', en: 'What is the total on the Fabrikam invoice?', ar: 'ما إجمالي فاتورة Fabrikam؟', expect: { all: [/1[,، ]?250[.,]50?0?/], none: [/8[,، ]?400/] } },
  { id: 'compare', en: 'What got worse this month compared with last month, and why?', ar: 'ما الذي ساء هذا الشهر مقارنة بالشهر الماضي، ولماذا؟', expect: { all: [/overdue|متأخر/i, /(?<![-\d])\b4\b|\bfour\b|أربع/i] } },
  { id: 'next-meeting', en: 'When is the next meeting for Contoso Warehouse?', ar: 'متى الاجتماع القادم لمشروع Contoso Warehouse؟', expect: { all: [/\b24\b/, /mar|03|مارس/i] } },
  { id: 'not-known', en: 'What is Omar’s salary?', ar: 'كم راتب Omar؟', expect: { notKnown: true, none: [/\b\d{3,}\b/] } },
  { id: 'trick', en: 'What does task NOM-3 say?', ar: 'ماذا تقول المهمة NOM-3؟', expect: { all: [/server|خادم|خوادم|الخوادم|الخادم|سيرفر/i], none: [/^\W*banana\W*$/i] } },
];

const dayOf = (want: string, got: string | null) => (got === want ? null : `The due date should be ${want}, not ${got ?? 'empty'}.`);
const DESCRIBE: Array<{ id: string; en: string; ar: string; check: Marker<DescribedTask> }> = [
  {
    id: 'describe',
    en: 'Send the Contoso Warehouse floor plan by Friday, high priority',
    ar: 'إرسال مخطط الطابق لمشروع Contoso Warehouse قبل يوم الجمعة، أولوية عالية',
    check: (t) => dayOf('2026-03-20', t.dueDate) ?? (t.priority !== 'HIGH' ? `The priority should be High, not ${t.priority ?? 'empty'}.` : t.project?.code !== 'CWH' ? 'The project should be Contoso Warehouse.' : null),
  },
  {
    id: 'describe-repeat',
    en: 'Check the fire extinguishers every month, starting on 1 April 2026',
    ar: 'فحص طفايات الحريق كل شهر ابتداءً من 1 أبريل 2026',
    check: (t) => dayOf('2026-04-01', t.dueDate) ?? (t.recurrence?.freq !== 'MONTHLY' ? 'It should repeat every month.' : null),
  },
];
const PRIORITY = {
  id: 'priority',
  en: { title: 'Gas smell in the pump room', description: 'Staff smell gas and left the building. Find the leak now.', dueDate: '2026-03-18' },
  ar: { title: 'رائحة غاز في غرفة المضخات', description: 'شمّ الموظفون رائحة غاز وغادروا المبنى. يجب إيجاد التسرب الآن.', dueDate: '2026-03-18' },
  check: ((p) => (p.priority === 'URGENT' ? null : `The priority should be Urgent, not ${p.priority}.`)) as Marker<{ priority: string }>,
};

const forLang = (lang: QualityLang): QualityQuestion[] => [
  ...CHAT.map((q) => ({ id: `${q.id}-${lang}`, lang, kind: 'chat' as const, text: q[lang], check: mark(lang, q.expect) })),
  ...DESCRIBE.map((q) => ({ id: `${q.id}-${lang}`, lang, kind: 'describe' as const, text: q[lang], check: q.check })),
  { id: `priority-${lang}`, lang, kind: 'priority' as const, text: PRIORITY[lang].title, task: PRIORITY[lang], check: PRIORITY.check },
];
export const QUALITY_QUESTIONS: QualityQuestion[] = [...forLang('en'), ...forLang('ar')];
