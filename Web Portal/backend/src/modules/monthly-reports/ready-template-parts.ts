import type { GoesTo } from './section-targets';
import type { FieldType, MatrixKind, TemplateField } from './template-rules';

/** What the ready-made templates are built from: both languages side by side, and the parts most of them share. */

/** English, Arabic. */
export type Two = readonly [string, string];

export interface Col {
  id: string;
  label: Two;
  number?: true;
  /** A matrix column's kind of cell. */
  kind?: MatrixKind;
}
export interface Def {
  id: string;
  type: FieldType;
  label: Two;
  help?: Two;
  required?: true;
  target?: number;
  better?: 'HIGHER' | 'LOWER';
  options?: readonly Two[];
  columns?: readonly Col[];
  /** MATRIX: its rows. */
  rows?: readonly { id: string; label: Two }[];
  block?: TemplateField['block'];
}
export interface Sec {
  id: string;
  title: Two;
  goesTo: GoesTo;
  fields: readonly Def[];
}
export interface Ready {
  name: Two;
  about: Two;
  sections: readonly Sec[];
}

export const col = (id: string, en: string, ar: string, number?: true): Col => ({ id, label: [en, ar], ...(number ? { number } : {}) });

/** A matrix: its rows and columns are filled in, the cells are for the writer. */
export const matrix = (id: string, label: Two, help: Two, rows: readonly (readonly [string, string, string])[], columns: readonly (readonly [string, string, string, MatrixKind])[]): Def => ({
  id,
  type: 'MATRIX',
  label,
  help,
  rows: rows.map(([rid, en, ar]) => ({ id: rid, label: [en, ar] })),
  columns: columns.map(([cid, en, ar, kind]) => ({ id: cid, label: [en, ar], kind })),
});
export const RISK_MATRIX = matrix(
  'f_risk_matrix',
  ['Risk matrix', 'مصفوفة المخاطر'],
  ['Green is low, amber is medium, red is high.', 'الأخضر منخفض، والكهرماني متوسط، والأحمر مرتفع.'],
  [['time', 'Time', 'الوقت'], ['cost', 'Cost', 'التكلفة'], ['quality', 'Quality', 'الجودة'], ['safety', 'Safety', 'السلامة'], ['people', 'People', 'الأفراد'], ['suppliers', 'Suppliers', 'الموردون']],
  [['chance', 'How likely', 'احتمال الحدوث', 'rating'], ['effect', 'How serious', 'مدى التأثير', 'rating'], ['action', 'What we are doing', 'الإجراء المتخذ', 'text']],
);
/** Areas of work (its rows) rated on time, cost, quality and safety. */
export const performance = (id: string, rows: readonly (readonly [string, string, string])[]): Def =>
  matrix(
    id,
    ['Performance matrix', 'مصفوفة الأداء'],
    ['Green is good, amber needs watching, red is a problem. Leave a box empty if it doesn’t apply.', 'الأخضر جيد، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة. اتركوا الخانة فارغة إن لم تنطبق.'],
    rows,
    [['time', 'Time', 'الوقت', 'rating'], ['cost', 'Cost', 'التكلفة', 'rating'], ['quality', 'Quality', 'الجودة', 'rating'], ['safety', 'Safety', 'السلامة', 'rating']],
  );
export const RACI_LABEL: Two = ['Responsibility matrix', 'مصفوفة المسؤوليات'];
export const RACI_HELP: Two = ['Write R for who does the work, A for who answers for it, C for who is asked, and I for who is told.', 'اكتبوا «ن» لمن ينفذ العمل، و«م» للمسؤول عنه، و«ش» لمن يُستشار، و«ع» لمن يُبلَّغ.'];

export const LEVELS: readonly Two[] = [['Low', 'منخفض'], ['Medium', 'متوسط'], ['High', 'مرتفع']];

export const achievements = (help: Two): Sec => ({
  id: 's_achievements',
  title: ['Achievements', 'الإنجازات'],
  goesTo: 'achievements',
  fields: [{ id: 'f_achievements', type: 'LONG_TEXT', label: ['What was achieved this month', 'ما تم إنجازه هذا الشهر'], help, required: true }],
});
export const challenges = (help: Two, more: readonly Def[] = []): Sec => ({
  id: 's_challenges',
  title: ['Challenges and risks', 'التحديات والمخاطر'],
  goesTo: 'challenges',
  fields: [
    { id: 'f_challenges', type: 'LONG_TEXT', label: ['Problems and risks this month', 'المشكلات والمخاطر هذا الشهر'], help, required: true },
    { id: 'f_risk_level', type: 'CHOICE', label: ['Overall risk level', 'مستوى المخاطر العام'], help: ['How worried should management be?', 'ما مدى أهمية هذه المخاطر للإدارة؟'], options: LEVELS },
    { id: 'f_risk_actions', type: 'LONG_TEXT', label: ['What is being done about them', 'ما يجري عمله لمعالجتها'], help: ['The steps taken or planned, and the help you need.', 'الخطوات المتخذة أو المخطط لها، والدعم الذي تحتاجونه.'] },
    ...more,
  ],
});
export const DECISIONS: Sec = {
  id: 's_decisions',
  title: ['Management decisions required', 'القرارات المطلوبة من الإدارة'],
  goesTo: 'decisions',
  fields: [
    { id: 'f_decisions', type: 'LONG_TEXT', label: ['Decisions you need from management', 'القرارات التي تحتاجونها من الإدارة'], help: ['Write each decision, why it is needed and what happens if it waits. Leave this empty if there are none.', 'اكتبوا كل قرار وسبب الحاجة إليه وما يترتب على تأخيره. اتركوا الحقل فارغًا إن لم توجد قرارات.'] },
    { id: 'f_decisions_by', type: 'DATE', label: ['Needed by', 'مطلوب قبل تاريخ'], help: ['The earliest date one of these decisions is needed.', 'أقرب تاريخ نحتاج فيه إلى أحد هذه القرارات.'] },
  ],
};
/** Next month's plan as a list, so it can be followed up one by one. */
const PLAN_ACTIONS: Def = {
  id: 'f_plan_actions',
  type: 'TABLE',
  label: ['Action list', 'قائمة الإجراءات'],
  help: ['One row for each action, with the team that will do it.', 'صف واحد لكل إجراء مع الفريق الذي سينفذه.'],
  columns: [col('action', 'Action', 'الإجراء'), col('team', 'Responsible team', 'الفريق المسؤول'), col('due', 'Finish by', 'ينتهي قبل')],
};
export const plan = (help: Two, more: readonly Def[] = []): Sec => ({
  id: 's_next-plan',
  title: ['Plan for next month', 'خطة الشهر القادم'],
  goesTo: 'plans',
  fields: [{ id: 'f_next-plan', type: 'LONG_TEXT', label: ['Priorities for next month', 'أولويات الشهر القادم'], help, required: true }, PLAN_ACTIONS, ...more],
});
