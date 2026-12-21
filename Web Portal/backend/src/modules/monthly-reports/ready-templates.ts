import type { GoesTo } from './section-targets';
import type { FieldType, TemplateField, TemplateSection } from './template-rules';

/**
 * Ready-made report templates (owner, 21 Dec 2026: "ready to import and use"): HR, Finance, IT, Operations, Projects,
 * HSE and Management, in English and Arabic. Each is complete — questions, help, what is required, choices, table
 * columns and where every section goes in the management report — and is published the moment it is imported.
 *
 * Both languages are built from the same list, so their ids (and with them the figures compared month to month) match.
 */
export const READY_KEYS = ['hr', 'finance', 'it', 'operations', 'projects', 'hse', 'management'] as const;
export type ReadyKey = (typeof READY_KEYS)[number];
type Lang = 'en' | 'ar';
/** English, Arabic. */
type Two = readonly [string, string];

interface Col {
  id: string;
  label: Two;
  number?: true;
}
interface Def {
  id: string;
  type: FieldType;
  label: Two;
  help?: Two;
  required?: true;
  target?: number;
  better?: 'HIGHER' | 'LOWER';
  options?: readonly Two[];
  columns?: readonly Col[];
  block?: TemplateField['block'];
}
interface Sec {
  id: string;
  title: Two;
  goesTo: GoesTo;
  fields: readonly Def[];
}
interface Ready {
  name: Two;
  about: Two;
  sections: readonly Sec[];
}

const col = (id: string, en: string, ar: string, number?: true): Col => ({ id, label: [en, ar], ...(number ? { number } : {}) });

const LEVELS: readonly Two[] = [['Low', 'منخفض'], ['Medium', 'متوسط'], ['High', 'مرتفع']];

const achievements = (help: Two): Sec => ({
  id: 's_achievements',
  title: ['Achievements', 'الإنجازات'],
  goesTo: 'achievements',
  fields: [{ id: 'f_achievements', type: 'LONG_TEXT', label: ['What was achieved this month', 'ما تم إنجازه هذا الشهر'], help, required: true }],
});
const challenges = (help: Two): Sec => ({
  id: 's_challenges',
  title: ['Challenges and risks', 'التحديات والمخاطر'],
  goesTo: 'challenges',
  fields: [
    { id: 'f_challenges', type: 'LONG_TEXT', label: ['Problems and risks this month', 'المشكلات والمخاطر هذا الشهر'], help, required: true },
    { id: 'f_risk_level', type: 'CHOICE', label: ['Overall risk level', 'مستوى المخاطر العام'], help: ['How worried should management be?', 'ما مدى أهمية هذه المخاطر للإدارة؟'], options: LEVELS },
  ],
});
const DECISIONS: Sec = {
  id: 's_decisions',
  title: ['Management decisions required', 'القرارات المطلوبة من الإدارة'],
  goesTo: 'decisions',
  fields: [
    { id: 'f_decisions', type: 'LONG_TEXT', label: ['Decisions you need from management', 'القرارات التي تحتاجونها من الإدارة'], help: ['Write each decision, why it is needed and what happens if it waits. Leave this empty if there are none.', 'اكتبوا كل قرار وسبب الحاجة إليه وما يترتب على تأخيره. اتركوا الحقل فارغًا إن لم توجد قرارات.'] },
    { id: 'f_decisions_by', type: 'DATE', label: ['Needed by', 'مطلوب قبل تاريخ'], help: ['The earliest date one of these decisions is needed.', 'أقرب تاريخ نحتاج فيه إلى أحد هذه القرارات.'] },
  ],
};
const plan = (help: Two): Sec => ({
  id: 's_next-plan',
  title: ['Plan for next month', 'خطة الشهر القادم'],
  goesTo: 'plans',
  fields: [{ id: 'f_next-plan', type: 'LONG_TEXT', label: ['Priorities for next month', 'أولويات الشهر القادم'], help, required: true }],
});

const LIBRARY: Record<ReadyKey, Ready> = {
  hr: {
    name: ['HR monthly report', 'التقرير الشهري للموارد البشرية'],
    about: ['Headcount, joiners and leavers, absence, vacancies and training.', 'عدد الموظفين، والمنضمون والمغادرون، والغياب، والوظائف الشاغرة، والتدريب.'],
    sections: [
      {
        id: 's_hr_people',
        title: ['Headcount and attendance', 'عدد الموظفين والحضور'],
        goesTo: 'hr',
        fields: [
          { id: 'f_hr_headcount', type: 'NUMBER', label: ['Headcount at month end', 'عدد الموظفين في نهاية الشهر'], help: ['Everyone employed on the last day of the month.', 'جميع الموظفين على رأس العمل في آخر يوم من الشهر.'], required: true },
          { id: 'f_hr_joiners', type: 'NUMBER', label: ['Joiners', 'الموظفون الجدد'], help: ['People who started this month.', 'من بدأوا العمل خلال هذا الشهر.'], required: true },
          { id: 'f_hr_leavers', type: 'NUMBER', label: ['Leavers', 'الموظفون المغادرون'], help: ['People whose last working day was this month.', 'من كان آخر يوم عمل لهم خلال هذا الشهر.'], required: true, better: 'LOWER' },
          { id: 'f_hr_absence', type: 'PERCENT', label: ['Absence', 'نسبة الغياب'], help: ['Days absent ÷ working days, as a percentage. Leave out approved annual leave.', 'أيام الغياب ÷ أيام العمل كنسبة مئوية، دون احتساب الإجازات السنوية المعتمدة.'], required: true, better: 'LOWER' },
          { id: 'f_hr_overtime', type: 'NUMBER', label: ['Overtime hours', 'ساعات العمل الإضافية'], help: ['Total for the month.', 'المجموع خلال الشهر.'], better: 'LOWER' },
        ],
      },
      {
        id: 's_hr_vacancies',
        title: ['Vacancies and recruitment', 'الوظائف الشاغرة والتوظيف'],
        goesTo: 'hr',
        fields: [
          { id: 'f_hr_open', type: 'NUMBER', label: ['Open vacancies', 'عدد الوظائف الشاغرة'], help: ['Positions still to be filled at month end.', 'الوظائف التي لم تُشغل حتى نهاية الشهر.'], required: true, better: 'LOWER' },
          {
            id: 'f_hr_vacancies',
            type: 'TABLE',
            label: ['Vacancies', 'قائمة الوظائف الشاغرة'],
            help: ['One row for each job. Don’t write the names of candidates.', 'صف واحد لكل وظيفة، دون كتابة أسماء المتقدمين.'],
            columns: [col('job', 'Job title', 'المسمى الوظيفي'), col('department', 'Department', 'القسم'), col('openings', 'Openings', 'العدد المطلوب', true), col('stage', 'Stage', 'المرحلة')],
          },
        ],
      },
      {
        id: 's_hr_training',
        title: ['Training and development', 'التدريب والتطوير'],
        goesTo: 'hr',
        fields: [
          { id: 'f_hr_trained', type: 'NUMBER', label: ['People trained', 'عدد المتدربين'], help: ['People who finished at least one course this month.', 'من أكملوا دورة واحدة على الأقل خلال هذا الشهر.'], better: 'HIGHER' },
          { id: 'f_hr_training', type: 'LONG_TEXT', label: ['Training held', 'الدورات المنفذة'], help: ['The courses, and what they were for.', 'الدورات التي نُفذت والغرض منها.'] },
        ],
      },
      achievements(['For example: positions filled, a new policy, a welfare activity.', 'مثل: وظائف تم شغلها، أو سياسة جديدة، أو نشاط للموظفين.']),
      challenges(['For example: jobs that are hard to fill, visas, high absence.', 'مثل: وظائف يصعب شغلها، أو التأشيرات، أو ارتفاع الغياب.']),
      DECISIONS,
      plan(['Hiring, renewals, training and policies planned for next month.', 'التوظيف والتجديدات والتدريب والسياسات المخطط لها في الشهر القادم.']),
    ],
  },
  finance: {
    name: ['Finance monthly report', 'التقرير الشهري للمالية'],
    about: ['Budget and spending, invoices and collections, and overdue payments.', 'الميزانية والمصروفات، والفواتير والتحصيل، والمدفوعات المتأخرة.'],
    sections: [
      {
        id: 's_fin_budget',
        title: ['Budget and spending', 'الميزانية والمصروفات'],
        goesTo: 'finance',
        fields: [
          { id: 'f_fin_budget', type: 'MONEY', label: ['Budget for the month', 'ميزانية الشهر'], help: ['The approved budget.', 'الميزانية المعتمدة.'], required: true },
          { id: 'f_fin_spent', type: 'MONEY', label: ['Spent', 'المصروف الفعلي'], help: ['What was really spent this month.', 'ما تم صرفه فعليًا هذا الشهر.'], required: true, better: 'LOWER' },
          { id: 'f_fin_why', type: 'LONG_TEXT', label: ['Reasons for differences', 'أسباب الفروقات'], help: ['If spending was well above or below the budget, say why.', 'إذا زاد الصرف كثيرًا عن الميزانية أو قل عنها، فاذكروا السبب.'] },
        ],
      },
      {
        id: 's_fin_income',
        title: ['Invoices and collections', 'الفواتير والتحصيل'],
        goesTo: 'finance',
        fields: [
          { id: 'f_fin_invoiced', type: 'MONEY', label: ['Invoiced', 'قيمة الفواتير الصادرة'], help: ['Total of the invoices sent this month.', 'مجموع الفواتير المرسلة هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_fin_collected', type: 'MONEY', label: ['Collected', 'المبالغ المحصلة'], help: ['Money received from customers this month.', 'المبالغ المستلمة من العملاء هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_fin_outstanding', type: 'MONEY', label: ['Still to collect', 'المبالغ غير المحصلة'], help: ['Everything customers still owe at month end.', 'كل ما بقي على العملاء في نهاية الشهر.'], better: 'LOWER' },
        ],
      },
      {
        id: 's_fin_overdue',
        title: ['Overdue payments', 'المدفوعات المتأخرة'],
        goesTo: 'finance',
        fields: [
          {
            id: 'f_fin_overdue',
            type: 'TABLE',
            label: ['Overdue payments', 'قائمة المدفوعات المتأخرة'],
            help: ['One row for each payment past its due date. Leave it empty if there are none.', 'صف واحد لكل دفعة تجاوزت موعدها. اتركوا الجدول فارغًا إن لم توجد.'],
            columns: [col('customer', 'Customer', 'العميل'), col('invoice', 'Invoice number', 'رقم الفاتورة'), col('amount', 'Amount', 'المبلغ', true), col('days', 'Days overdue', 'أيام التأخير', true)],
          },
          { id: 'f_fin_files', type: 'FILE', label: ['Supporting files', 'ملفات مرفقة'], help: ['For example the month’s statement.', 'مثل كشف حساب الشهر.'] },
        ],
      },
      achievements(['For example: money collected, savings made, the audit finished.', 'مثل: مبالغ تم تحصيلها، أو وفورات تحققت، أو انتهاء التدقيق.']),
      challenges(['For example: late customers, rising costs, cash flow.', 'مثل: تأخر العملاء في السداد، أو ارتفاع التكاليف، أو السيولة النقدية.']),
      DECISIONS,
      plan(['Payments, collections and closing work planned for next month.', 'المدفوعات والتحصيل وأعمال الإقفال المخطط لها في الشهر القادم.']),
    ],
  },
  it: {
    name: ['IT monthly report', 'التقرير الشهري لتقنية المعلومات'],
    about: ['Support requests, systems and security, and IT projects.', 'طلبات الدعم، والأنظمة والأمن، ومشاريع تقنية المعلومات.'],
    sections: [
      {
        id: 's_it_support',
        title: ['Support requests', 'طلبات الدعم الفني'],
        goesTo: 'operations',
        fields: [
          { id: 'f_it_received', type: 'NUMBER', label: ['Requests received', 'الطلبات المستلمة'], help: ['New support requests this month.', 'طلبات الدعم الجديدة هذا الشهر.'], required: true },
          { id: 'f_it_solved', type: 'NUMBER', label: ['Requests solved', 'الطلبات المنجزة'], help: ['Requests closed this month.', 'الطلبات التي أُغلقت هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_it_hours', type: 'NUMBER', label: ['Average hours to solve', 'متوسط ساعات الحل'], help: ['From the request to the solution.', 'من وقت الطلب حتى الحل.'], better: 'LOWER' },
          { id: 'f_it_rating', type: 'RATING', label: ['How satisfied were users?', 'ما مدى رضا المستخدمين؟'], help: ['1 is poor, 5 is excellent.', '1 ضعيف، و5 ممتاز.'] },
        ],
      },
      {
        id: 's_it_systems',
        title: ['Systems and security', 'الأنظمة والأمن'],
        goesTo: 'operations',
        fields: [
          { id: 'f_it_uptime', type: 'PERCENT', label: ['Systems available', 'نسبة توفر الأنظمة'], help: ['Time the main systems were working, as a percentage.', 'نسبة الوقت الذي كانت فيه الأنظمة الرئيسية تعمل.'], required: true, target: 99, better: 'HIGHER' },
          { id: 'f_it_security', type: 'NUMBER', label: ['Security incidents', 'الحوادث الأمنية'], help: ['For example a stolen password, a virus or data sent to the wrong person.', 'مثل كلمة مرور مسروقة، أو فيروس، أو بيانات أُرسلت إلى الشخص الخطأ.'], required: true, target: 0, better: 'LOWER' },
          { id: 'f_it_backup', type: 'YES_NO', label: ['Was a backup restored as a test this month?', 'هل تم اختبار استعادة نسخة احتياطية هذا الشهر؟'], help: ['A backup counts only when it has been tested.', 'لا يُعتمد على النسخة الاحتياطية إلا بعد اختبارها.'], required: true },
        ],
      },
      {
        id: 's_it_projects',
        title: ['IT projects', 'مشاريع تقنية المعلومات'],
        goesTo: 'projects',
        fields: [
          {
            id: 'f_it_projects',
            type: 'TABLE',
            label: ['Projects and changes', 'المشاريع والتغييرات'],
            help: ['One row for each project or large change.', 'صف واحد لكل مشروع أو تغيير كبير.'],
            columns: [col('name', 'Project', 'المشروع'), col('done', 'Done %', 'نسبة الإنجاز %', true), col('finish', 'Expected finish', 'موعد الانتهاء المتوقع'), col('note', 'Note', 'ملاحظة')],
          },
        ],
      },
      achievements(['For example: a new system, faster support, equipment replaced.', 'مثل: نظام جديد، أو دعم أسرع، أو أجهزة تم استبدالها.']),
      challenges(['For example: old equipment, licences ending, security risks.', 'مثل: أجهزة قديمة، أو تراخيص على وشك الانتهاء، أو مخاطر أمنية.']),
      DECISIONS,
      plan(['Updates, projects and purchases planned for next month.', 'التحديثات والمشاريع والمشتريات المخطط لها في الشهر القادم.']),
    ],
  },
  operations: {
    name: ['Operations monthly report', 'التقرير الشهري للعمليات'],
    about: ['Work planned and finished, equipment, quality and reasons for delay.', 'الأعمال المخططة والمنجزة، والمعدات، والجودة، وأسباب التأخير.'],
    sections: [
      {
        id: 's_ops_work',
        title: ['Work done', 'الأعمال المنفذة'],
        goesTo: 'operations',
        fields: [
          { id: 'f_ops_planned', type: 'NUMBER', label: ['Jobs planned', 'الأعمال المخططة'], help: ['Jobs that should have finished this month.', 'الأعمال التي كان يجب أن تنتهي هذا الشهر.'], required: true },
          { id: 'f_ops_done', type: 'NUMBER', label: ['Jobs finished', 'الأعمال المنجزة'], help: ['Jobs that did finish this month.', 'الأعمال التي انتهت فعلًا هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_ops_ontime', type: 'PERCENT', label: ['Finished on time', 'نسبة الإنجاز في الموعد'], help: ['Jobs finished on or before their date, as a percentage.', 'نسبة الأعمال التي انتهت في موعدها أو قبله.'], target: 90, better: 'HIGHER' },
          { id: 'f_ops_tasks', type: 'AUTO', label: ['Tasks this month', 'مهام هذا الشهر'], block: 'tasks' },
        ],
      },
      {
        id: 's_ops_equipment',
        title: ['Equipment and resources', 'المعدات والموارد'],
        goesTo: 'operations',
        fields: [
          { id: 'f_ops_downtime', type: 'NUMBER', label: ['Equipment downtime (hours)', 'ساعات توقف المعدات'], help: ['Total hours equipment could not be used.', 'مجموع الساعات التي تعذر فيها استخدام المعدات.'], better: 'LOWER' },
          {
            id: 'f_ops_equipment',
            type: 'TABLE',
            label: ['Equipment problems', 'أعطال المعدات'],
            help: ['One row for each problem that stopped work.', 'صف واحد لكل عطل أوقف العمل.'],
            columns: [col('item', 'Equipment', 'المعدة'), col('problem', 'Problem', 'العطل'), col('hours', 'Hours lost', 'الساعات المفقودة', true), col('action', 'What was done', 'الإجراء المتخذ')],
          },
        ],
      },
      {
        id: 's_ops_quality',
        title: ['Quality and delays', 'الجودة والتأخير'],
        goesTo: 'operations',
        fields: [
          { id: 'f_ops_complaints', type: 'NUMBER', label: ['Complaints received', 'الشكاوى المستلمة'], help: ['From clients or other departments.', 'من العملاء أو من الأقسام الأخرى.'], required: true, better: 'LOWER' },
          {
            id: 'f_ops_causes',
            type: 'MULTI_CHOICE',
            label: ['Main reasons for delay', 'أهم أسباب التأخير'],
            help: ['Choose every one that held work up.', 'اختاروا كل ما تسبب في تأخير العمل.'],
            options: [['Weather', 'الطقس'], ['Materials', 'المواد'], ['Manpower', 'نقص العمالة'], ['Equipment', 'المعدات'], ['Permits and approvals', 'التصاريح والموافقات'], ['Client changes', 'تغييرات العميل'], ['Other', 'أسباب أخرى']],
          },
        ],
      },
      achievements(['For example: work finished early, a better process, a client’s thanks.', 'مثل: إنجاز عمل قبل موعده، أو تحسين طريقة العمل، أو شكر من عميل.']),
      challenges(['For example: late materials, breakdowns, too few people.', 'مثل: تأخر المواد، أو الأعطال، أو نقص العمالة.']),
      DECISIONS,
      plan(['The main jobs, equipment and people needed next month.', 'أهم الأعمال والمعدات والعمالة المطلوبة في الشهر القادم.']),
    ],
  },
  projects: {
    name: ['Project monthly report', 'التقرير الشهري للمشروع'],
    about: ['Progress against the plan, milestones and project cost.', 'التقدم مقارنة بالخطة، والمراحل الرئيسية، وتكلفة المشروع.'],
    sections: [
      {
        id: 's_prj_progress',
        title: ['Progress against the plan', 'التقدم مقارنة بالخطة'],
        goesTo: 'projects',
        fields: [
          { id: 'f_prj_status', type: 'CHOICE', label: ['Project status', 'حالة المشروع'], help: ['Your own view of the project today.', 'تقديركم لحالة المشروع اليوم.'], required: true, options: [['On track', 'على المسار الصحيح'], ['Small delay', 'تأخير بسيط'], ['Serious delay', 'تأخير كبير']] },
          { id: 'f_prj_planned', type: 'PERCENT', label: ['Planned progress', 'نسبة الإنجاز المخططة'], help: ['Where the plan says the project should be at month end.', 'النسبة التي يجب بلوغها في نهاية الشهر حسب الخطة.'], required: true },
          { id: 'f_prj_actual', type: 'PERCENT', label: ['Actual progress', 'نسبة الإنجاز الفعلية'], help: ['Where the project really is at month end.', 'النسبة التي بلغها المشروع فعلًا في نهاية الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_prj_note', type: 'LONG_TEXT', label: ['Work done this month', 'الأعمال المنفذة هذا الشهر'], help: ['The main work, and the reason for any delay.', 'أهم الأعمال المنفذة، وسبب أي تأخير.'], required: true },
        ],
      },
      {
        id: 's_prj_milestones',
        title: ['Milestones and figures', 'المراحل الرئيسية والأرقام'],
        goesTo: 'projects',
        fields: [
          { id: 'f_prj_milestones', type: 'AUTO', label: ['Milestones this month', 'مراحل هذا الشهر'], block: 'milestones' },
          { id: 'f_prj_tasks', type: 'AUTO', label: ['Tasks this month', 'مهام هذا الشهر'], block: 'tasks' },
          { id: 'f_prj_health', type: 'AUTO', label: ['Project health', 'سلامة المشروع'], block: 'health' },
        ],
      },
      {
        id: 's_prj_cost',
        title: ['Project cost', 'تكلفة المشروع'],
        goesTo: 'finance',
        fields: [
          { id: 'f_prj_budget', type: 'MONEY', label: ['Project budget', 'ميزانية المشروع'], help: ['The whole approved budget, with approved changes.', 'كامل الميزانية المعتمدة مع التغييرات المعتمدة.'] },
          { id: 'f_prj_spent', type: 'MONEY', label: ['Spent to date', 'المصروف حتى الآن'], help: ['Everything spent on the project so far.', 'كل ما صُرف على المشروع حتى الآن.'], better: 'LOWER' },
        ],
      },
      achievements(['For example: a floor handed over, a permit received.', 'مثل: تسليم طابق، أو الحصول على تصريح.']),
      challenges(['For example: late drawings, materials, changes from the client.', 'مثل: تأخر المخططات، أو المواد، أو تغييرات من العميل.']),
      DECISIONS,
      plan(['The work and milestones planned for next month.', 'الأعمال والمراحل المخطط لها في الشهر القادم.']),
    ],
  },
  hse: {
    name: ['HSE monthly report', 'التقرير الشهري للصحة والسلامة والبيئة'],
    about: ['Incidents, near misses, inspections and corrective actions.', 'الحوادث، والحوادث الوشيكة، وجولات التفتيش، والإجراءات التصحيحية.'],
    sections: [
      {
        id: 's_hse_incidents',
        title: ['Incidents', 'الحوادث'],
        goesTo: 'hse',
        fields: [
          { id: 'f_hse_incidents', type: 'NUMBER', label: ['Incidents', 'عدد الحوادث'], help: ['Every incident that hurt someone or caused damage. Write 0 if there were none.', 'كل حادث أدى إلى إصابة أو ضرر. اكتبوا 0 إن لم يقع أي حادث.'], required: true, target: 0, better: 'LOWER' },
          { id: 'f_hse_near', type: 'NUMBER', label: ['Near misses reported', 'الحوادث الوشيكة المبلغ عنها'], help: ['Events that could have hurt someone. Reporting them is good.', 'أحداث كادت أن تؤدي إلى إصابة. الإبلاغ عنها أمر جيد.'], required: true },
          { id: 'f_hse_lti', type: 'NUMBER', label: ['Lost-time injuries', 'الإصابات المضيعة للوقت'], help: ['Injuries that kept someone away from work for a day or more.', 'الإصابات التي منعت شخصًا من العمل يومًا أو أكثر.'], required: true, target: 0, better: 'LOWER' },
          { id: 'f_hse_hours', type: 'NUMBER', label: ['Hours worked', 'ساعات العمل'], help: ['Total hours worked by everyone this month.', 'مجموع ساعات عمل الجميع هذا الشهر.'] },
          { id: 'f_hse_what', type: 'LONG_TEXT', label: ['What happened', 'ما الذي حدث'], help: ['Describe each incident and its cause. Don’t write the names of injured people.', 'صفوا كل حادث وسببه، دون كتابة أسماء المصابين.'] },
        ],
      },
      {
        id: 's_hse_inspections',
        title: ['Inspections and training', 'جولات التفتيش والتدريب'],
        goesTo: 'hse',
        fields: [
          { id: 'f_hse_inspections', type: 'AUTO', label: ['Inspections this month', 'جولات التفتيش هذا الشهر'], block: 'inspections' },
          { id: 'f_hse_talks', type: 'NUMBER', label: ['Toolbox talks', 'محاضرات السلامة القصيرة'], help: ['Short safety talks held on site.', 'محاضرات السلامة القصيرة التي عُقدت في الموقع.'], better: 'HIGHER' },
          { id: 'f_hse_inducted', type: 'NUMBER', label: ['People inducted', 'من تلقوا التعريف بالسلامة'], help: ['New people who had the safety induction this month.', 'الأشخاص الجدد الذين تلقوا التعريف بالسلامة هذا الشهر.'] },
        ],
      },
      {
        id: 's_hse_actions',
        title: ['Corrective actions', 'الإجراءات التصحيحية'],
        goesTo: 'hse',
        fields: [
          {
            id: 'f_hse_actions',
            type: 'TABLE',
            label: ['Corrective actions', 'قائمة الإجراءات التصحيحية'],
            help: ['One row for each action still open or closed this month.', 'صف واحد لكل إجراء ما زال مفتوحًا أو أُغلق هذا الشهر.'],
            columns: [col('action', 'Action', 'الإجراء'), col('team', 'Responsible team', 'الفريق المسؤول'), col('due', 'Due date', 'تاريخ الاستحقاق'), col('status', 'Status', 'الحالة')],
          },
          { id: 'f_hse_closed', type: 'YES_NO', label: ['Were all actions closed on time?', 'هل أُغلقت جميع الإجراءات في موعدها؟'], help: ['Only the actions that were due this month.', 'الإجراءات المستحقة هذا الشهر فقط.'] },
          { id: 'f_hse_files', type: 'FILE', label: ['Photos and reports', 'صور وتقارير'], help: ['Attach them only if people can’t be recognised.', 'أرفقوها فقط إذا كان لا يمكن التعرف على الأشخاص فيها.'] },
        ],
      },
      achievements(['For example: days without an incident, a site made safer.', 'مثل: أيام دون حوادث، أو تحسين السلامة في موقع.']),
      challenges(['For example: hot weather, work at height, repeated findings.', 'مثل: الطقس الحار، أو العمل على ارتفاعات، أو ملاحظات متكررة.']),
      DECISIONS,
      plan(['Inspections, drills and training planned for next month.', 'جولات التفتيش والتمارين والتدريب المخطط لها في الشهر القادم.']),
    ],
  },
  management: {
    name: ['Management monthly report', 'التقرير الشهري للإدارة'],
    about: ['Overall performance, goals, pending matters and decisions.', 'الأداء العام، والأهداف، والأمور المعلقة، والقرارات.'],
    sections: [
      {
        id: 's_mgt_overview',
        title: ['Overall performance', 'الأداء العام'],
        goesTo: 'operations',
        fields: [
          { id: 'f_mgt_status', type: 'CHOICE', label: ['How was the month overall?', 'كيف كان الشهر بشكل عام؟'], help: ['Compared with what was planned.', 'مقارنة بما كان مخططًا.'], required: true, options: [['Better than planned', 'أفضل من المخطط'], ['As planned', 'كما هو مخطط'], ['Below plan', 'أقل من المخطط']] },
          { id: 'f_mgt_overview', type: 'LONG_TEXT', label: ['The month in short', 'ملخص الشهر'], help: ['Three or four sentences on what mattered most.', 'ثلاث أو أربع جمل عن أهم ما حدث.'], required: true },
          { id: 'f_mgt_tasks', type: 'AUTO', label: ['Tasks this month', 'مهام هذا الشهر'], block: 'tasks' },
        ],
      },
      {
        id: 's_mgt_goals',
        title: ['Goals', 'الأهداف'],
        goesTo: 'operations',
        fields: [
          {
            id: 'f_mgt_goals',
            type: 'TABLE',
            label: ['Goals and results', 'الأهداف والنتائج'],
            help: ['One row for each goal of the department.', 'صف واحد لكل هدف من أهداف القسم.'],
            columns: [col('goal', 'Goal', 'الهدف'), col('target', 'Target', 'المستهدف', true), col('result', 'Result', 'النتيجة', true), col('note', 'Note', 'ملاحظة')],
          },
          { id: 'f_mgt_kpis', type: 'AUTO', label: ['Key figures', 'الأرقام الرئيسية'], block: 'kpis' },
        ],
      },
      achievements(['For example: a contract signed, a target reached.', 'مثل: توقيع عقد، أو بلوغ هدف.']),
      challenges(['For example: costs, clients, staff, new rules.', 'مثل: التكاليف، أو العملاء، أو الموظفون، أو الأنظمة الجديدة.']),
      {
        id: 's_pending',
        title: ['Pending matters', 'الأمور المعلقة'],
        goesTo: 'pending',
        fields: [{ id: 'f_pending', type: 'LONG_TEXT', label: ['Matters still pending', 'الأمور التي ما زالت معلقة'], help: ['What is waiting, and for whom.', 'ما الذي ينتظر، ومن الجهة المطلوب ردها.'] }],
      },
      DECISIONS,
      plan(['The most important aims for next month.', 'أهم ما نسعى إليه في الشهر القادم.']),
    ],
  },
};

export interface ReadyTemplate {
  key: ReadyKey;
  lang: Lang;
  name: string;
  about: string;
  sections: TemplateSection[];
}

/** What a template imported from it keeps in readyKey ("hr:en"). */
export const readyId = (key: ReadyKey, lang: Lang): string => `${key}:${lang}`;

/** One ready-made template in a language (a fresh copy every time). */
export function readyTemplate(key: ReadyKey, lang: Lang): ReadyTemplate {
  const r = LIBRARY[key];
  const w = (two: Two) => two[lang === 'ar' ? 1 : 0];
  return {
    key,
    lang,
    name: w(r.name),
    about: w(r.about),
    sections: r.sections.map((s) => ({
      id: s.id,
      title: w(s.title),
      goesTo: s.goesTo,
      fields: s.fields.map((f) => ({
        id: f.id,
        type: f.type,
        label: w(f.label),
        required: f.required === true,
        ...(f.help ? { help: w(f.help) } : {}),
        ...(f.target !== undefined ? { target: f.target } : {}),
        ...(f.better ? { better: f.better } : {}),
        ...(f.type === 'MONEY' ? { currency: 'OMR' } : {}),
        ...(f.options ? { options: f.options.map(w) } : {}),
        ...(f.columns ? { columns: f.columns.map((c) => ({ id: c.id, label: w(c.label), type: c.number ? ('number' as const) : ('text' as const) })) } : {}),
        ...(f.block ? { block: f.block } : {}),
      })),
    })),
  };
}
