import type { MORE_KEYS } from './ready-templates-more';
import { col, matrix, type Def, type Ready } from './ready-template-parts';

/**
 * What the first fifteen ready-made templates gained (owner, 25 Dec 2026: "improve existing"): the figures management
 * asks for next, and a filled-in matrix in the ones that had none. Every one of these questions may be left empty, and
 * no question that was there changed its id, so months written on the older form still compare with the new one.
 * A template imported before keeps the form it had; importing it again gives this one.
 */
type FirstKey = 'hr' | 'finance' | 'it' | 'operations' | 'projects' | 'hse' | 'management' | (typeof MORE_KEYS)[number];

/** Template → section id → the questions added at its end. */
const EXTRAS: Record<FirstKey, Record<string, readonly Def[]>> = {
  hr: {
    s_hr_people: [
      { id: 'f_hr_omani', type: 'PERCENT', label: ['Omani employees', 'نسبة التعمين'], help: ['Omani employees ÷ all employees, as a percentage.', 'الموظفون العمانيون ÷ جميع الموظفين كنسبة مئوية.'], better: 'HIGHER' },
      { id: 'f_hr_expiring', type: 'NUMBER', label: ['Visas, contracts and permits that expire within 60 days', 'التأشيرات والعقود والتصاريح التي تنتهي خلال 60 يومًا'], help: ['The number only. Don’t write names or ID numbers.', 'العدد فقط، دون كتابة أسماء أو أرقام بطاقات.'], better: 'LOWER' },
      matrix(
        'f_hr_matrix',
        ['Manpower matrix', 'مصفوفة القوى العاملة'],
        ['The people you have and the people you need. For absence: green is low, amber needs watching, red is a problem.', 'العدد المتوفر والعدد المطلوب. للغياب: الأخضر منخفض، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة.'],
        [['office', 'Office staff', 'موظفو المكاتب'], ['site', 'Site staff', 'موظفو المواقع'], ['operators', 'Drivers and operators', 'السائقون ومشغلو المعدات'], ['hired', 'Hired labour', 'العمالة المستأجرة']],
        [['have', 'We have', 'المتوفر', 'number'], ['need', 'We need', 'المطلوب', 'number'], ['absence', 'Absence', 'الغياب', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
      ),
    ],
    s_hr_vacancies: [{ id: 'f_hr_filled', type: 'NUMBER', label: ['Positions filled', 'الوظائف التي تم شغلها'], help: ['Vacancies filled this month.', 'الوظائف الشاغرة التي شُغلت هذا الشهر.'], better: 'HIGHER' }],
  },
  finance: {
    s_fin_budget: [
      { id: 'f_fin_result', type: 'MONEY', label: ['Profit or loss for the month', 'الربح أو الخسارة لهذا الشهر'], help: ['Income minus costs. Write a loss with a minus sign.', 'الإيرادات ناقص التكاليف. اكتبوا الخسارة بإشارة ناقص.'], better: 'HIGHER' },
      { id: 'f_fin_cash', type: 'MONEY', label: ['Cash and bank balance', 'الرصيد النقدي والبنكي'], help: ['All accounts together on the last day of the month.', 'جميع الحسابات معًا في آخر يوم من الشهر.'], better: 'HIGHER' },
    ],
    s_fin_overdue: [
      { id: 'f_fin_payable', type: 'MONEY', label: ['Owed to suppliers', 'المستحق للموردين'], help: ['Everything still to be paid at month end.', 'كل ما لم يُدفع حتى نهاية الشهر.'], better: 'LOWER' },
      matrix(
        'f_fin_matrix',
        ['Age of what is owed', 'أعمار المبالغ المستحقة'],
        ['The amounts, by how long ago they were due.', 'المبالغ حسب المدة التي مضت على موعد استحقاقها.'],
        [['due', 'Not due yet', 'لم يحن موعدها'], ['d30', '1–30 days late', 'متأخرة 1–30 يومًا'], ['d60', '31–60 days late', 'متأخرة 31–60 يومًا'], ['d90', '61–90 days late', 'متأخرة 61–90 يومًا'], ['more', 'More than 90 days late', 'متأخرة أكثر من 90 يومًا']],
        [['customers', 'Customers owe us', 'مستحق لنا على العملاء', 'number'], ['suppliers', 'We owe suppliers', 'مستحق علينا للموردين', 'number'], ['note', 'Note', 'ملاحظة', 'text']],
      ),
    ],
  },
  it: {
    s_it_support: [{ id: 'f_it_open', type: 'NUMBER', label: ['Requests still open', 'الطلبات المفتوحة'], help: ['Not solved by month end.', 'الطلبات التي لم تُحل حتى نهاية الشهر.'], better: 'LOWER' }],
    s_it_systems: [
      matrix(
        'f_it_matrix',
        ['Systems matrix', 'مصفوفة الأنظمة'],
        ['Green is good, amber needs watching, red is a problem.', 'الأخضر جيد، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة.'],
        [['email', 'Email', 'البريد الإلكتروني'], ['network', 'Internet and network', 'الإنترنت والشبكة'], ['servers', 'Servers and backups', 'الخوادم والنسخ الاحتياطية'], ['business', 'Business systems', 'أنظمة العمل'], ['devices', 'Computers and phones', 'أجهزة الحاسوب والهواتف']],
        [['working', 'Working well', 'جودة العمل', 'rating'], ['security', 'Security', 'الأمن', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
      ),
      {
        id: 'f_it_renewals',
        type: 'TABLE',
        label: ['Licences and services to renew', 'التراخيص والخدمات المطلوب تجديدها'],
        help: ['One row for each one that ends within 90 days. Never write a password.', 'صف واحد لكل ما ينتهي خلال 90 يومًا، دون كتابة أي كلمة مرور.'],
        columns: [col('name', 'Licence or service', 'الترخيص أو الخدمة'), col('ends', 'Ends on', 'تاريخ الانتهاء'), col('cost', 'Cost', 'التكلفة', true), col('status', 'Status', 'الحالة')],
      },
    ],
  },
  operations: {
    s_ops_work: [
      { id: 'f_ops_backlog', type: 'NUMBER', label: ['Jobs carried over', 'الأعمال المرحّلة'], help: ['Unfinished jobs that move to next month.', 'الأعمال غير المنتهية التي تنتقل إلى الشهر القادم.'], better: 'LOWER' },
      { id: 'f_ops_people', type: 'NUMBER', label: ['People at work (daily average)', 'عدد العاملين (المتوسط اليومي)'], help: ['Your own people and subcontractors together.', 'موظفوكم ومقاولو الباطن معًا.'] },
    ],
    s_ops_equipment: [{ id: 'f_ops_use', type: 'PERCENT', label: ['Equipment in use', 'نسبة استخدام المعدات'], help: ['Hours used ÷ hours available, as a percentage.', 'ساعات الاستخدام ÷ الساعات المتاحة كنسبة مئوية.'], better: 'HIGHER' }],
  },
  projects: {
    s_prj_progress: [
      { id: 'f_prj_finish', type: 'DATE', label: ['Expected finish', 'موعد الانتهاء المتوقع'], help: ['The date you expect today, not the date in the contract.', 'الموعد الذي تتوقعونه اليوم، وليس الموعد المذكور في العقد.'] },
      { id: 'f_prj_people', type: 'NUMBER', label: ['People on site (daily average)', 'عدد العاملين في الموقع (المتوسط اليومي)'], help: ['Your own people and subcontractors together.', 'موظفوكم ومقاولو الباطن معًا.'] },
    ],
    s_prj_cost: [
      { id: 'f_prj_invoiced', type: 'MONEY', label: ['Invoiced to date', 'قيمة الفواتير حتى الآن'], help: ['All invoices sent to the client so far.', 'جميع الفواتير المرسلة إلى العميل حتى الآن.'], better: 'HIGHER' },
      { id: 'f_prj_received', type: 'MONEY', label: ['Received to date', 'المبالغ المستلمة حتى الآن'], help: ['All money received from the client so far.', 'جميع المبالغ المستلمة من العميل حتى الآن.'], better: 'HIGHER' },
      {
        id: 'f_prj_changes',
        type: 'TABLE',
        label: ['Changes to the contract', 'التغييرات على العقد'],
        help: ['One row for each change asked for or approved.', 'صف واحد لكل تغيير مطلوب أو معتمد.'],
        columns: [col('change', 'Change', 'التغيير'), col('value', 'Value', 'القيمة', true), col('days', 'Extra days', 'الأيام الإضافية', true), col('status', 'Status', 'الحالة')],
      },
    ],
  },
  hse: {
    s_hse_incidents: [
      { id: 'f_hse_firstaid', type: 'NUMBER', label: ['First-aid cases', 'حالات الإسعافات الأولية'], help: ['Small injuries treated on site.', 'الإصابات البسيطة التي عولجت في الموقع.'], better: 'LOWER' },
      { id: 'f_hse_days', type: 'NUMBER', label: ['Days since the last lost-time injury', 'الأيام منذ آخر إصابة مضيعة للوقت'], help: ['Counted to the last day of the month.', 'محسوبة حتى آخر يوم من الشهر.'], better: 'HIGHER' },
      { id: 'f_hse_spills', type: 'NUMBER', label: ['Spills and environmental incidents', 'حالات الانسكاب والحوادث البيئية'], help: ['For example oil, fuel, chemicals or waste. Write 0 if there were none.', 'مثل الزيوت أو الوقود أو المواد الكيميائية أو النفايات. اكتبوا 0 إن لم توجد.'], target: 0, better: 'LOWER' },
    ],
    s_hse_inspections: [
      matrix(
        'f_hse_matrix',
        ['Safety risk matrix', 'مصفوفة مخاطر السلامة'],
        ['Green is low, amber is medium, red is high.', 'الأخضر منخفض، والكهرماني متوسط، والأحمر مرتفع.'],
        [['height', 'Work at height', 'العمل على ارتفاعات'], ['lifting', 'Lifting', 'أعمال الرفع'], ['electric', 'Electrical work', 'الأعمال الكهربائية'], ['vehicles', 'Vehicles and machines', 'المركبات والآليات'], ['heat', 'Heat', 'الحرارة'], ['tidy', 'Tidy site and protective equipment', 'نظافة الموقع ومعدات الوقاية']],
        [['risk', 'Risk', 'الخطورة', 'rating'], ['checked', 'Checked this month', 'تم التحقق هذا الشهر', 'yesno'], ['action', 'What we are doing', 'الإجراء المتخذ', 'text']],
      ),
    ],
  },
  management: {
    s_mgt_overview: [
      { id: 'f_mgt_income', type: 'MONEY', label: ['Income this month', 'إيرادات هذا الشهر'], help: ['Leave it empty if Finance reports it.', 'اتركوه فارغًا إذا كانت المالية ترفعه في تقريرها.'], better: 'HIGHER' },
      { id: 'f_mgt_costs', type: 'MONEY', label: ['Costs this month', 'تكاليف هذا الشهر'], help: ['Leave it empty if Finance reports it.', 'اتركوه فارغًا إذا كانت المالية ترفعه في تقريرها.'], better: 'LOWER' },
    ],
    s_pending: [
      {
        id: 'f_pending_list',
        type: 'TABLE',
        label: ['Pending matters, one by one', 'قائمة الأمور المعلقة'],
        help: ['One row for each matter that needs an answer.', 'صف واحد لكل أمر يحتاج إلى رد.'],
        columns: [col('matter', 'Matter', 'الأمر'), col('with', 'Waiting for', 'بانتظار'), col('since', 'Since', 'منذ'), col('effect', 'Effect of the delay', 'أثر التأخير')],
      },
    ],
  },
  procurement: {
    s_prc_orders: [
      { id: 'f_prc_open', type: 'NUMBER', label: ['Orders not delivered yet', 'الأوامر التي لم تُورَّد بعد'], help: ['Still open at month end.', 'التي ما زالت مفتوحة في نهاية الشهر.'], better: 'LOWER' },
      { id: 'f_prc_days', type: 'NUMBER', label: ['Average days from request to order', 'متوسط الأيام من الطلب إلى أمر الشراء'], help: ['For the orders issued this month.', 'للأوامر الصادرة هذا الشهر.'], better: 'LOWER' },
    ],
  },
  sales: {
    s_sal_pipeline: [
      { id: 'f_sal_quoted', type: 'MONEY', label: ['Value of quotations sent', 'قيمة العروض المرسلة'], help: ['The total of the quotations and tenders sent this month.', 'مجموع قيمة العروض والمناقصات المرسلة هذا الشهر.'], better: 'HIGHER' },
      {
        id: 'f_sal_lost',
        type: 'MULTI_CHOICE',
        label: ['Why quotations were lost', 'أسباب خسارة العروض'],
        help: ['Choose every reason the clients gave.', 'اختاروا كل الأسباب التي ذكرها العملاء.'],
        options: [['Price', 'السعر'], ['Delivery time', 'مدة التنفيذ'], ['Specification', 'المواصفات'], ['Payment terms', 'شروط الدفع'], ['Work cancelled', 'إلغاء العمل'], ['No reason given', 'لم يُذكر سبب']],
      },
    ],
  },
  marketing: {
    s_mkt_results: [
      { id: 'f_mkt_quotes', type: 'NUMBER', label: ['Enquiries that became quotations', 'الاستفسارات التي تحولت إلى عروض أسعار'], help: ['Ask Sales for this number.', 'اطلبوا هذا الرقم من قسم المبيعات.'], better: 'HIGHER' },
      { id: 'f_mkt_each', type: 'MONEY', label: ['Cost of each enquiry', 'تكلفة كل استفسار'], help: ['Marketing spend ÷ new enquiries.', 'الإنفاق على التسويق ÷ الاستفسارات الجديدة.'], better: 'LOWER' },
    ],
  },
  customers: {
    s_cus_requests: [{ id: 'f_cus_open', type: 'NUMBER', label: ['Requests still open', 'الطلبات المفتوحة'], help: ['Not answered in full by month end.', 'التي لم ينتهِ الرد عليها حتى نهاية الشهر.'], better: 'LOWER' }],
    s_cus_quality: [
      {
        id: 'f_cus_main',
        type: 'TABLE',
        label: ['Main complaints', 'أهم الشكاوى'],
        help: ['One row for each important complaint. Don’t write private details about customers.', 'صف واحد لكل شكوى مهمة، دون كتابة بيانات خاصة عن العملاء.'],
        columns: [col('complaint', 'Complaint', 'الشكوى'), col('cause', 'Cause', 'السبب'), col('action', 'What was done', 'الإجراء المتخذ'), col('status', 'Status', 'الحالة')],
      },
    ],
  },
  quality: {
    s_qua_checks: [{ id: 'f_qua_tools', type: 'NUMBER', label: ['Measuring tools past their calibration date', 'أجهزة القياس التي انتهت معايرتها'], help: ['Write 0 if every tool is in date.', 'اكتبوا 0 إذا كانت معايرة جميع الأجهزة سارية.'], target: 0, better: 'LOWER' }],
    s_qua_faults: [{ id: 'f_qua_rework', type: 'MONEY', label: ['Cost of doing work again', 'تكلفة إعادة العمل'], help: ['Labour and materials used to put faults right.', 'العمالة والمواد المستخدمة لتصحيح الملاحظات.'], better: 'LOWER' }],
  },
  engineering: {
    s_eng_drawings: [
      { id: 'f_eng_first', type: 'PERCENT', label: ['Approved the first time', 'نسبة الاعتماد من المرة الأولى'], help: ['Approved without having to send them again, as a percentage.', 'نسبة ما اعتُمد دون الحاجة إلى إعادة الإرسال.'], better: 'HIGHER' },
      {
        id: 'f_eng_late',
        type: 'TABLE',
        label: ['Approvals that hold work up', 'الاعتمادات التي تؤخر العمل'],
        help: ['One row for each drawing or document.', 'صف واحد لكل مخطط أو وثيقة.'],
        columns: [col('document', 'Drawing or document', 'المخطط أو الوثيقة'), col('with', 'Waiting for', 'بانتظار'), col('days', 'Days waiting', 'أيام الانتظار', true), col('effect', 'Effect on the work', 'الأثر على العمل')],
      },
    ],
  },
  admin: {
    s_adm_services: [
      { id: 'f_adm_housing', type: 'PERCENT', label: ['Accommodation in use', 'نسبة إشغال السكن'], help: ['Beds in use ÷ beds available, as a percentage.', 'الأسرّة المشغولة ÷ الأسرّة المتاحة كنسبة مئوية.'] },
      { id: 'f_adm_vehicles', type: 'NUMBER', label: ['Vehicles off the road', 'المركبات المتوقفة'], help: ['Waiting for repair or renewal at month end.', 'بانتظار الإصلاح أو التجديد في نهاية الشهر.'], better: 'LOWER' },
    ],
  },
  legal: {
    s_leg_claims: [
      { id: 'f_leg_closed', type: 'NUMBER', label: ['Claims and cases closed', 'المطالبات والقضايا المغلقة'], help: ['Settled or decided this month.', 'التي سُوّيت أو صدر فيها قرار هذا الشهر.'], better: 'HIGHER' },
      {
        id: 'f_leg_rules',
        type: 'TABLE',
        label: ['New laws and rules', 'القوانين والأنظمة الجديدة'],
        help: ['One row for each one that affects the company.', 'صف واحد لكل ما يؤثر على الشركة.'],
        columns: [col('rule', 'Law or rule', 'القانون أو النظام'), col('from', 'Starts on', 'تاريخ السريان'), col('effect', 'What it means for us', 'أثره علينا'), col('action', 'What we must do', 'المطلوب منا')],
      },
    ],
  },
};

/** The first fifteen with their added questions; a section named here that the template doesn't have is a mistake. */
export function withExtras<K extends string>(library: Record<K, Ready>): Record<K, Ready> {
  const out = { ...library };
  for (const [key, bySection] of Object.entries(EXTRAS) as [K, Record<string, readonly Def[]>][]) {
    const ready = library[key];
    for (const id of Object.keys(bySection)) if (!ready.sections.some((s) => s.id === id)) throw new Error(`${key} has no section ${id}`);
    out[key] = { ...ready, sections: ready.sections.map((s) => (bySection[s.id] ? { ...s, fields: [...s.fields, ...bySection[s.id]!] } : s)) };
  }
  return out;
}
