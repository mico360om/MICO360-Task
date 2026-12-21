import { DECISIONS, RACI_HELP, RACI_LABEL, RISK_MATRIX, achievements, challenges, col, matrix, plan, type Ready } from './ready-template-parts';

/**
 * Eight more ready-made templates (owner, 21 Dec 2026, "add more Ready-made templates also"): Procurement and stores,
 * Sales, Marketing, Customer service, Quality, Engineering, Administration and Legal. Built like the first seven
 * (ready-templates.ts), each with a matrix whose rows and columns are already filled in.
 */
export const MORE_KEYS = ['procurement', 'sales', 'marketing', 'customers', 'quality', 'engineering', 'admin', 'legal'] as const;

export const MORE: Record<(typeof MORE_KEYS)[number], Ready> = {
  procurement: {
    name: ['Procurement and stores monthly report', 'التقرير الشهري للمشتريات والمخازن'],
    about: ['Orders, deliveries, savings, suppliers and stock.', 'أوامر الشراء، والتوريدات، والوفورات، والموردون، والمخزون.'],
    sections: [
      {
        id: 's_prc_orders',
        title: ['Orders and deliveries', 'أوامر الشراء والتوريدات'],
        goesTo: 'operations',
        fields: [
          { id: 'f_prc_requests', type: 'NUMBER', label: ['Purchase requests received', 'طلبات الشراء المستلمة'], help: ['New requests from all departments this month.', 'الطلبات الجديدة من جميع الأقسام هذا الشهر.'], required: true },
          { id: 'f_prc_orders', type: 'NUMBER', label: ['Purchase orders issued', 'أوامر الشراء الصادرة'], help: ['Orders sent to suppliers this month.', 'الأوامر التي أُرسلت إلى الموردين هذا الشهر.'], required: true },
          { id: 'f_prc_value', type: 'MONEY', label: ['Value of orders', 'قيمة أوامر الشراء'], help: ['The total of the orders issued this month.', 'مجموع قيمة الأوامر الصادرة هذا الشهر.'], required: true },
          { id: 'f_prc_ontime', type: 'PERCENT', label: ['Delivered on time', 'نسبة التوريد في الموعد'], help: ['Deliveries that arrived on or before the agreed date, as a percentage.', 'نسبة التوريدات التي وصلت في الموعد المتفق عليه أو قبله.'], target: 90, better: 'HIGHER' },
          { id: 'f_prc_savings', type: 'MONEY', label: ['Savings from negotiation', 'الوفورات من التفاوض'], help: ['The first price minus the final price.', 'السعر الأول ناقص السعر النهائي.'], better: 'HIGHER' },
        ],
      },
      {
        id: 's_prc_suppliers',
        title: ['Suppliers', 'الموردون'],
        goesTo: 'operations',
        fields: [
          {
            id: 'f_prc_late',
            type: 'TABLE',
            label: ['Late or missing deliveries', 'التوريدات المتأخرة أو الناقصة'],
            help: ['One row for each delivery that holds work up.', 'صف واحد لكل توريد يؤخر العمل.'],
            columns: [col('supplier', 'Supplier', 'المورد'), col('item', 'Item', 'الصنف'), col('days', 'Days late', 'أيام التأخير', true), col('action', 'What is being done', 'الإجراء المتخذ')],
          },
          matrix(
            'f_prc_matrix',
            ['Supplier performance matrix', 'مصفوفة أداء الموردين'],
            ['Rate each kind of supply: green is good, amber needs watching, red is a problem.', 'قيّموا كل نوع من التوريدات: الأخضر جيد، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة.'],
            [['materials', 'Materials', 'المواد'], ['equipment', 'Equipment and rental', 'المعدات والتأجير'], ['subcontract', 'Subcontractors', 'مقاولو الباطن'], ['services', 'Services', 'الخدمات']],
            [['time', 'Delivery time', 'موعد التسليم', 'rating'], ['quality', 'Quality', 'الجودة', 'rating'], ['price', 'Price', 'السعر', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
        ],
      },
      {
        id: 's_prc_stock',
        title: ['Stores and stock', 'المخازن والمخزون'],
        goesTo: 'operations',
        fields: [
          { id: 'f_prc_stock', type: 'MONEY', label: ['Stock value at month end', 'قيمة المخزون في نهاية الشهر'], help: ['The value of everything in the stores.', 'قيمة كل ما هو موجود في المخازن.'] },
          { id: 'f_prc_out', type: 'NUMBER', label: ['Items out of stock', 'الأصناف غير المتوفرة'], help: ['Items people asked for that were not in the stores.', 'الأصناف التي طُلبت ولم تكن متوفرة في المخازن.'], better: 'LOWER' },
          { id: 'f_prc_count', type: 'YES_NO', label: ['Was a stock count done?', 'هل تم جرد المخزون؟'], help: ['A full or partial count this month.', 'جرد كامل أو جزئي خلال هذا الشهر.'] },
        ],
      },
      achievements(['For example: a new supply agreement, a lower price, a faster delivery.', 'مثل: اتفاقية توريد جديدة، أو سعر أقل، أو توريد أسرع.']),
      challenges(['For example: price rises, late suppliers, items hard to find.', 'مثل: ارتفاع الأسعار، أو تأخر الموردين، أو أصناف يصعب توفيرها.']),
      DECISIONS,
      plan(['The main orders, agreements and stock work for next month.', 'أهم أوامر الشراء والاتفاقيات وأعمال المخزون في الشهر القادم.']),
    ],
  },
  sales: {
    name: ['Sales monthly report', 'التقرير الشهري للمبيعات'],
    about: ['Sales against the target, new clients, quotations and tenders.', 'المبيعات مقارنة بالمستهدف، والعملاء الجدد، وعروض الأسعار، والمناقصات.'],
    sections: [
      {
        id: 's_sal_results',
        title: ['Sales results', 'نتائج المبيعات'],
        goesTo: 'finance',
        fields: [
          { id: 'f_sal_value', type: 'MONEY', label: ['Sales this month', 'مبيعات هذا الشهر'], help: ['Orders and contracts signed this month.', 'الطلبات والعقود الموقعة هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_sal_target', type: 'MONEY', label: ['Sales target', 'المبيعات المستهدفة'], help: ['The target set for this month.', 'المستهدف المحدد لهذا الشهر.'], required: true },
          { id: 'f_sal_clients', type: 'NUMBER', label: ['New clients', 'العملاء الجدد'], help: ['Clients who bought for the first time.', 'العملاء الذين اشتروا لأول مرة.'], better: 'HIGHER' },
        ],
      },
      {
        id: 's_sal_pipeline',
        title: ['Quotations and tenders', 'عروض الأسعار والمناقصات'],
        goesTo: 'operations',
        fields: [
          { id: 'f_sal_quotes', type: 'NUMBER', label: ['Quotations sent', 'عروض الأسعار المرسلة'], help: ['Quotations and tenders sent this month.', 'العروض والمناقصات المرسلة هذا الشهر.'], required: true },
          { id: 'f_sal_won', type: 'PERCENT', label: ['Quotations won', 'نسبة العروض الفائزة'], help: ['Won ÷ all that were decided this month, as a percentage.', 'العروض الفائزة ÷ جميع العروض التي حُسمت هذا الشهر كنسبة مئوية.'], better: 'HIGHER' },
          {
            id: 'f_sal_open',
            type: 'TABLE',
            label: ['Main opportunities', 'أهم الفرص'],
            help: ['One row for each important quotation still open.', 'صف واحد لكل عرض مهم ما زال قائمًا.'],
            columns: [col('client', 'Client', 'العميل'), col('work', 'Work', 'العمل'), col('value', 'Value', 'القيمة', true), col('next', 'Next step', 'الخطوة التالية')],
          },
          matrix(
            'f_sal_matrix',
            ['Sales performance matrix', 'مصفوفة أداء المبيعات'],
            ['Rate each kind of client: green is good, amber needs watching, red is a problem.', 'قيّموا كل فئة من العملاء: الأخضر جيد، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة.'],
            [['new', 'New clients', 'العملاء الجدد'], ['current', 'Current clients', 'العملاء الحاليون'], ['government', 'Government', 'الجهات الحكومية'], ['private', 'Private companies', 'الشركات الخاصة']],
            [['sales', 'Sales', 'المبيعات', 'rating'], ['quotes', 'Quotations', 'عروض الأسعار', 'rating'], ['payment', 'Payment', 'السداد', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
        ],
      },
      achievements(['For example: a contract signed, a client who came back.', 'مثل: توقيع عقد، أو عودة عميل سابق.']),
      challenges(['For example: lower prices from competitors, slow decisions.', 'مثل: أسعار المنافسين الأقل، أو تأخر قرارات العملاء.']),
      DECISIONS,
      plan(['The clients, tenders and visits planned for next month.', 'العملاء والمناقصات والزيارات المخطط لها في الشهر القادم.']),
    ],
  },
  marketing: {
    name: ['Marketing monthly report', 'التقرير الشهري للتسويق'],
    about: ['Campaigns, enquiries, social media, events and spending.', 'الحملات، والاستفسارات، ووسائل التواصل، والفعاليات، والإنفاق.'],
    sections: [
      {
        id: 's_mkt_results',
        title: ['Marketing results', 'نتائج التسويق'],
        goesTo: 'operations',
        fields: [
          { id: 'f_mkt_leads', type: 'NUMBER', label: ['New enquiries', 'الاستفسارات الجديدة'], help: ['People or companies who asked about your work this month.', 'الأشخاص أو الشركات الذين استفسروا عن أعمالكم هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_mkt_visits', type: 'NUMBER', label: ['Website visits', 'زيارات الموقع الإلكتروني'], help: ['Total visits this month.', 'مجموع الزيارات هذا الشهر.'], better: 'HIGHER' },
          { id: 'f_mkt_followers', type: 'NUMBER', label: ['New followers', 'المتابعون الجدد'], help: ['On all social media accounts together.', 'في جميع حسابات التواصل الاجتماعي معًا.'], better: 'HIGHER' },
          { id: 'f_mkt_spend', type: 'MONEY', label: ['Marketing spend', 'الإنفاق على التسويق'], help: ['Advertising, printing, events and agencies.', 'الإعلانات والطباعة والفعاليات والوكالات.'], better: 'LOWER' },
        ],
      },
      {
        id: 's_mkt_campaigns',
        title: ['Campaigns and events', 'الحملات والفعاليات'],
        goesTo: 'operations',
        fields: [
          {
            id: 'f_mkt_campaigns',
            type: 'TABLE',
            label: ['Campaigns this month', 'حملات هذا الشهر'],
            help: ['One row for each campaign or event.', 'صف واحد لكل حملة أو فعالية.'],
            columns: [col('name', 'Campaign or event', 'الحملة أو الفعالية'), col('cost', 'Cost', 'التكلفة', true), col('leads', 'Enquiries', 'الاستفسارات', true), col('result', 'Result', 'النتيجة')],
          },
          matrix(
            'f_mkt_matrix',
            ['Channel performance matrix', 'مصفوفة أداء القنوات'],
            ['Rate each channel: green is good, amber needs watching, red is a problem.', 'قيّموا كل قناة: الأخضر جيد، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة.'],
            [['website', 'Website', 'الموقع الإلكتروني'], ['social', 'Social media', 'وسائل التواصل الاجتماعي'], ['email', 'Email', 'البريد الإلكتروني'], ['events', 'Events and exhibitions', 'الفعاليات والمعارض']],
            [['reach', 'Reach', 'الوصول', 'rating'], ['leads', 'Enquiries', 'الاستفسارات', 'rating'], ['cost', 'Cost', 'التكلفة', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
          { id: 'f_mkt_files', type: 'FILE', label: ['Samples of the work', 'نماذج من الأعمال'], help: ['Designs, posts or photos you want management to see.', 'تصاميم أو منشورات أو صور تودون عرضها على الإدارة.'] },
        ],
      },
      achievements(['For example: a campaign that worked well, a new design.', 'مثل: حملة ناجحة، أو تصميم جديد.']),
      challenges(['For example: few enquiries, late designs, a small budget.', 'مثل: قلة الاستفسارات، أو تأخر التصاميم، أو محدودية الميزانية.']),
      DECISIONS,
      plan(['The campaigns and events planned for next month.', 'الحملات والفعاليات المخطط لها في الشهر القادم.']),
    ],
  },
  customers: {
    name: ['Customer service monthly report', 'التقرير الشهري لخدمة العملاء'],
    about: ['Requests, complaints, reply times and how satisfied customers are.', 'الطلبات، والشكاوى، وسرعة الرد، ومدى رضا العملاء.'],
    sections: [
      {
        id: 's_cus_requests',
        title: ['Requests and replies', 'الطلبات والردود'],
        goesTo: 'operations',
        fields: [
          { id: 'f_cus_received', type: 'NUMBER', label: ['Requests received', 'الطلبات المستلمة'], help: ['By phone, email, message and in person.', 'عبر الهاتف والبريد والرسائل والحضور الشخصي.'], required: true },
          { id: 'f_cus_closed', type: 'NUMBER', label: ['Requests closed', 'الطلبات المنجزة'], help: ['Requests fully answered this month.', 'الطلبات التي انتهى الرد عليها هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_cus_reply', type: 'NUMBER', label: ['Average first reply (hours)', 'متوسط أول رد (بالساعات)'], help: ['From the request to the first reply, in working hours.', 'من وقت الطلب إلى أول رد، بساعات العمل.'], better: 'LOWER' },
        ],
      },
      {
        id: 's_cus_quality',
        title: ['Complaints and satisfaction', 'الشكاوى والرضا'],
        goesTo: 'operations',
        fields: [
          { id: 'f_cus_complaints', type: 'NUMBER', label: ['Complaints', 'عدد الشكاوى'], help: ['New complaints this month.', 'الشكاوى الجديدة هذا الشهر.'], required: true, better: 'LOWER' },
          { id: 'f_cus_satisfied', type: 'PERCENT', label: ['Satisfied customers', 'نسبة العملاء الراضين'], help: ['From your survey or calls, as a percentage.', 'من الاستبيان أو المكالمات، كنسبة مئوية.'], target: 90, better: 'HIGHER' },
          matrix(
            'f_cus_matrix',
            ['Service performance matrix', 'مصفوفة أداء الخدمة'],
            ['Rate each part of the service: green is good, amber needs watching, red is a problem.', 'قيّموا كل جانب من الخدمة: الأخضر جيد، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة.'],
            [['phone', 'Phone calls', 'المكالمات الهاتفية'], ['email', 'Email and messages', 'البريد والرسائل'], ['visits', 'Visits', 'الزيارات'], ['after', 'After-sales service', 'خدمة ما بعد البيع']],
            [['speed', 'Speed', 'السرعة', 'rating'], ['quality', 'Quality', 'الجودة', 'rating'], ['complaints', 'Complaints', 'الشكاوى', 'number'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
        ],
      },
      achievements(['For example: faster replies, a customer’s thanks.', 'مثل: ردود أسرع، أو شكر من عميل.']),
      challenges(['For example: repeated complaints, busy times, missing information.', 'مثل: شكاوى متكررة، أو أوقات ضغط، أو نقص المعلومات.']),
      DECISIONS,
      plan(['What will make the service better next month.', 'ما الذي سيحسّن الخدمة في الشهر القادم.']),
    ],
  },
  quality: {
    name: ['Quality (QA/QC) monthly report', 'التقرير الشهري للجودة'],
    about: ['Checks, faults found, corrective actions and documents.', 'أعمال الفحص، والملاحظات، والإجراءات التصحيحية، والوثائق.'],
    sections: [
      {
        id: 's_qua_checks',
        title: ['Checks and results', 'أعمال الفحص والنتائج'],
        goesTo: 'operations',
        fields: [
          { id: 'f_qua_checks', type: 'NUMBER', label: ['Checks done', 'أعمال الفحص المنفذة'], help: ['Inspections and tests finished this month.', 'أعمال الفحص والاختبارات المنتهية هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_qua_passed', type: 'PERCENT', label: ['Passed the first time', 'نسبة النجاح من المرة الأولى'], help: ['Checks passed at the first try, as a percentage.', 'نسبة أعمال الفحص التي نجحت من المحاولة الأولى.'], required: true, target: 95, better: 'HIGHER' },
          { id: 'f_qua_inspections', type: 'AUTO', label: ['Inspections this month', 'جولات التفتيش هذا الشهر'], block: 'inspections' },
          matrix(
            'f_qua_matrix',
            ['Quality performance matrix', 'مصفوفة أداء الجودة'],
            ['Rate each area: green is good, amber needs watching, red is a problem.', 'قيّموا كل مجال: الأخضر جيد، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة.'],
            [['materials', 'Materials received', 'المواد المستلمة'], ['work', 'Work on site', 'العمل في الموقع'], ['documents', 'Documents and records', 'الوثائق والسجلات'], ['subcontract', 'Subcontractors', 'مقاولو الباطن']],
            [['result', 'Result', 'النتيجة', 'rating'], ['checks', 'Checks', 'أعمال الفحص', 'number'], ['failed', 'Failed', 'غير مطابق', 'number'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
        ],
      },
      {
        id: 's_qua_faults',
        title: ['Faults and corrective actions', 'الملاحظات والإجراءات التصحيحية'],
        goesTo: 'operations',
        fields: [
          { id: 'f_qua_open', type: 'NUMBER', label: ['Non-conformities still open', 'حالات عدم المطابقة المفتوحة'], help: ['All that are not closed at month end.', 'جميع الحالات التي لم تُغلق حتى نهاية الشهر.'], required: true, better: 'LOWER' },
          { id: 'f_qua_closed', type: 'NUMBER', label: ['Non-conformities closed', 'حالات عدم المطابقة المغلقة'], help: ['Closed this month.', 'التي أُغلقت هذا الشهر.'], better: 'HIGHER' },
          {
            id: 'f_qua_actions',
            type: 'TABLE',
            label: ['Main faults', 'أهم الملاحظات'],
            help: ['One row for each important fault.', 'صف واحد لكل ملاحظة مهمة.'],
            columns: [col('fault', 'Fault', 'الملاحظة'), col('cause', 'Cause', 'السبب'), col('action', 'Corrective action', 'الإجراء التصحيحي'), col('due', 'Due date', 'تاريخ الاستحقاق')],
          },
        ],
      },
      achievements(['For example: an audit passed, fewer repeated faults.', 'مثل: اجتياز تدقيق، أو انخفاض الملاحظات المتكررة.']),
      challenges(['For example: repeated faults, late test results.', 'مثل: ملاحظات متكررة، أو تأخر نتائج الاختبارات.']),
      DECISIONS,
      plan(['The audits, checks and training planned for next month.', 'أعمال التدقيق والفحص والتدريب المخطط لها في الشهر القادم.']),
    ],
  },
  engineering: {
    name: ['Engineering monthly report', 'التقرير الشهري للهندسة'],
    about: ['Drawings, approvals, technical questions and the work ahead.', 'المخططات، والاعتمادات، والاستفسارات الفنية، والأعمال القادمة.'],
    sections: [
      {
        id: 's_eng_drawings',
        title: ['Drawings and submittals', 'المخططات والتقديمات'],
        goesTo: 'operations',
        fields: [
          { id: 'f_eng_sent', type: 'NUMBER', label: ['Drawings and documents sent', 'المخططات والوثائق المرسلة'], help: ['Sent for approval this month.', 'المرسلة للاعتماد هذا الشهر.'], required: true },
          { id: 'f_eng_approved', type: 'NUMBER', label: ['Approved', 'المعتمدة'], help: ['Approved this month, with or without comments.', 'المعتمدة هذا الشهر، بملاحظات أو من دونها.'], required: true, better: 'HIGHER' },
          { id: 'f_eng_waiting', type: 'NUMBER', label: ['Still waiting for approval', 'بانتظار الاعتماد'], help: ['Sent, but not answered by month end.', 'المرسلة التي لم يصل الرد عليها حتى نهاية الشهر.'], better: 'LOWER' },
          { id: 'f_eng_questions', type: 'NUMBER', label: ['Technical questions still open', 'الاستفسارات الفنية المفتوحة'], help: ['Questions to the client or consultant with no answer yet.', 'الاستفسارات المرسلة إلى العميل أو الاستشاري دون رد حتى الآن.'], better: 'LOWER' },
          { id: 'f_eng_tasks', type: 'AUTO', label: ['Tasks this month', 'مهام هذا الشهر'], block: 'tasks' },
        ],
      },
      {
        id: 's_eng_roles',
        title: ['Who does what', 'توزيع المسؤوليات'],
        goesTo: 'plans',
        fields: [
          matrix(
            'f_eng_raci',
            RACI_LABEL,
            RACI_HELP,
            [['design', 'Design and calculations', 'التصميم والحسابات'], ['drawings', 'Shop drawings', 'المخططات التنفيذية'], ['approval', 'Approval of materials', 'اعتماد المواد'], ['site', 'Technical support on site', 'الدعم الفني في الموقع'], ['asbuilt', 'As-built drawings', 'مخططات ما بعد التنفيذ']],
            [['lead', 'Lead engineer', 'كبير المهندسين', 'text'], ['design', 'Design team', 'فريق التصميم', 'text'], ['site', 'Site team', 'فريق الموقع', 'text'], ['client', 'Client or consultant', 'العميل أو الاستشاري', 'text']],
          ),
        ],
      },
      achievements(['For example: a design approved, a better or cheaper method.', 'مثل: اعتماد تصميم، أو طريقة أفضل أو أقل تكلفة.']),
      challenges(['For example: late approvals, design changes, missing information.', 'مثل: تأخر الاعتمادات، أو تغييرات التصميم، أو نقص المعلومات.'], [RISK_MATRIX]),
      DECISIONS,
      plan(['The drawings, approvals and studies planned for next month.', 'المخططات والاعتمادات والدراسات المخطط لها في الشهر القادم.']),
    ],
  },
  admin: {
    name: ['Administration and facilities monthly report', 'التقرير الشهري للشؤون الإدارية والمرافق'],
    about: ['Buildings, vehicles, government paperwork, accommodation and services.', 'المباني، والمركبات، والمعاملات الحكومية، والسكن، والخدمات.'],
    sections: [
      {
        id: 's_adm_services',
        title: ['Services and facilities', 'الخدمات والمرافق'],
        goesTo: 'operations',
        fields: [
          { id: 'f_adm_requests', type: 'NUMBER', label: ['Service requests received', 'طلبات الخدمة المستلمة'], help: ['Repairs, cleaning, transport, supplies and so on.', 'الصيانة والنظافة والنقل والمستلزمات وغيرها.'], required: true },
          { id: 'f_adm_done', type: 'NUMBER', label: ['Service requests finished', 'طلبات الخدمة المنجزة'], help: ['Finished this month.', 'المنجزة خلال هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_adm_cost', type: 'MONEY', label: ['Running costs', 'التكاليف التشغيلية'], help: ['Rent, electricity, water, phones and repairs.', 'الإيجار والكهرباء والماء والهاتف والصيانة.'], better: 'LOWER' },
          matrix(
            'f_adm_matrix',
            ['Facilities condition matrix', 'مصفوفة حالة المرافق'],
            ['Rate each one: green is good, amber needs attention, red needs action now.', 'قيّموا كل بند: الأخضر جيد، والكهرماني يحتاج إلى عناية، والأحمر يحتاج إلى إجراء فوري.'],
            [['office', 'Offices', 'المكاتب'], ['housing', 'Staff accommodation', 'سكن الموظفين'], ['vehicles', 'Vehicles', 'المركبات'], ['stores', 'Stores and workshops', 'المخازن والورش']],
            [['condition', 'Condition', 'الحالة', 'rating'], ['safety', 'Safety', 'السلامة', 'rating'], ['repair', 'Repair needed', 'تحتاج إلى صيانة', 'yesno'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
        ],
      },
      {
        id: 's_adm_papers',
        title: ['Licences, contracts and government paperwork', 'التراخيص والعقود والمعاملات الحكومية'],
        goesTo: 'pending',
        fields: [
          { id: 'f_adm_expiring', type: 'NUMBER', label: ['Documents that expire within 60 days', 'الوثائق التي تنتهي خلال 60 يومًا'], help: ['Licences, registrations, insurance and rental contracts.', 'التراخيص والسجلات والتأمين وعقود الإيجار.'], required: true, better: 'LOWER' },
          {
            id: 'f_adm_papers',
            type: 'TABLE',
            label: ['Documents to renew', 'الوثائق المطلوب تجديدها'],
            help: ['One row for each document. Don’t write passport or ID numbers.', 'صف واحد لكل وثيقة، دون كتابة أرقام الجوازات أو البطاقات.'],
            columns: [col('document', 'Document', 'الوثيقة'), col('expires', 'Expires on', 'تاريخ الانتهاء'), col('cost', 'Cost', 'التكلفة', true), col('status', 'Status', 'الحالة')],
          },
        ],
      },
      achievements(['For example: licences renewed early, lower costs, a better office.', 'مثل: تجديد التراخيص مبكرًا، أو خفض التكاليف، أو تحسين المكتب.']),
      challenges(['For example: vehicle breakdowns, slow paperwork, old equipment.', 'مثل: أعطال المركبات، أو تأخر المعاملات، أو قِدم المعدات.']),
      DECISIONS,
      plan(['The repairs, renewals and purchases planned for next month.', 'أعمال الصيانة والتجديد والشراء المخطط لها في الشهر القادم.']),
    ],
  },
  legal: {
    name: ['Legal and contracts monthly report', 'التقرير الشهري للشؤون القانونية والعقود'],
    about: ['Contracts, claims, cases and rules to follow.', 'العقود، والمطالبات، والقضايا، والأنظمة الواجب اتباعها.'],
    sections: [
      {
        id: 's_leg_contracts',
        title: ['Contracts', 'العقود'],
        goesTo: 'operations',
        fields: [
          { id: 'f_leg_signed', type: 'NUMBER', label: ['Contracts signed', 'العقود الموقعة'], help: ['New contracts and renewals this month.', 'العقود الجديدة والمجددة هذا الشهر.'], required: true },
          { id: 'f_leg_review', type: 'NUMBER', label: ['Contracts being reviewed', 'العقود قيد المراجعة'], help: ['Not signed yet at month end.', 'التي لم توقع حتى نهاية الشهر.'], required: true },
          {
            id: 'f_leg_expiring',
            type: 'TABLE',
            label: ['Contracts that end soon', 'العقود التي تنتهي قريبًا'],
            help: ['One row for each contract that ends within 90 days.', 'صف واحد لكل عقد ينتهي خلال 90 يومًا.'],
            columns: [col('contract', 'Contract', 'العقد'), col('party', 'Other party', 'الطرف الآخر'), col('ends', 'Ends on', 'تاريخ الانتهاء'), col('action', 'Next step', 'الخطوة التالية')],
          },
        ],
      },
      {
        id: 's_leg_claims',
        title: ['Claims, cases and rules', 'المطالبات والقضايا والأنظمة'],
        goesTo: 'challenges',
        fields: [
          { id: 'f_leg_open', type: 'NUMBER', label: ['Open claims and cases', 'المطالبات والقضايا المفتوحة'], help: ['By the company and against it, together.', 'المرفوعة من الشركة وعليها معًا.'], required: true, better: 'LOWER' },
          { id: 'f_leg_value', type: 'MONEY', label: ['Value of open claims', 'قيمة المطالبات المفتوحة'], help: ['The total asked for.', 'مجموع المبالغ المطالب بها.'] },
          matrix(
            'f_leg_matrix',
            ['Legal risk matrix', 'مصفوفة المخاطر القانونية'],
            ['Green is low, amber is medium, red is high.', 'الأخضر منخفض، والكهرماني متوسط، والأحمر مرتفع.'],
            [['contracts', 'Contract terms', 'شروط العقود'], ['claims', 'Claims and disputes', 'المطالبات والنزاعات'], ['labour', 'Labour law', 'قانون العمل'], ['licences', 'Licences and permits', 'التراخيص والتصاريح']],
            [['chance', 'How likely', 'احتمال الحدوث', 'rating'], ['effect', 'How serious', 'مدى التأثير', 'rating'], ['action', 'What we are doing', 'الإجراء المتخذ', 'text']],
          ),
        ],
      },
      achievements(['For example: a claim settled, better terms in a contract.', 'مثل: تسوية مطالبة، أو شروط أفضل في عقد.']),
      challenges(['For example: disputes, new rules, contracts ending soon. Don’t write confidential details.', 'مثل: النزاعات، أو الأنظمة الجديدة، أو العقود التي تنتهي قريبًا، دون كتابة تفاصيل سرية.']),
      DECISIONS,
      plan(['The contracts, hearings and reviews planned for next month.', 'العقود والجلسات والمراجعات المخطط لها في الشهر القادم.']),
    ],
  },
};
