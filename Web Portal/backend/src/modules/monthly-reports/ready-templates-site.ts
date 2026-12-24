import { DECISIONS, RISK_MATRIX, achievements, challenges, col, matrix, performance, plan, type Ready } from './ready-template-parts';

/**
 * Nine more ready-made templates (owner, 25 Dec 2026, "Add more reports templates"): Construction site, Maintenance,
 * Vehicles and equipment, Warehouse and logistics, Training, Government relations, Tenders and estimation, Document
 * control, and Company or branch. Built like the others, each with a matrix whose rows and columns are filled in.
 */
export const SITE_KEYS = ['site', 'maintenance', 'fleet', 'warehouse', 'training', 'government', 'tenders', 'documents', 'branch'] as const;

const GOOD_BAD = ['Green is good, amber needs watching, red is a problem. Leave a box empty if it doesn’t apply.', 'الأخضر جيد، والكهرماني يحتاج إلى متابعة، والأحمر مشكلة. اتركوا الخانة فارغة إن لم تنطبق.'] as const;

export const SITE: Record<(typeof SITE_KEYS)[number], Ready> = {
  site: {
    name: ['Construction site monthly report', 'التقرير الشهري لموقع البناء'],
    about: ['Work on site, people, machines, materials, safety and delays.', 'الأعمال في الموقع، والعمالة، والآليات، والمواد، والسلامة، وأسباب التأخير.'],
    sections: [
      {
        id: 's_sit_work',
        title: ['Work on site', 'الأعمال في الموقع'],
        goesTo: 'projects',
        fields: [
          { id: 'f_sit_planned', type: 'PERCENT', label: ['Planned progress', 'نسبة الإنجاز المخططة'], help: ['Where the plan says the site should be at month end.', 'النسبة التي يجب بلوغها في نهاية الشهر حسب الخطة.'], required: true },
          { id: 'f_sit_actual', type: 'PERCENT', label: ['Actual progress', 'نسبة الإنجاز الفعلية'], help: ['Where the site really is at month end.', 'النسبة التي بلغها الموقع فعلًا في نهاية الشهر.'], required: true, better: 'HIGHER' },
          {
            id: 'f_sit_areas',
            type: 'TABLE',
            label: ['Progress by area', 'التقدم حسب المنطقة'],
            help: ['One row for each building, floor or part of the work.', 'صف واحد لكل مبنى أو طابق أو جزء من العمل.'],
            columns: [col('area', 'Area or work', 'المنطقة أو العمل'), col('planned', 'Planned %', 'المخطط %', true), col('actual', 'Actual %', 'الفعلي %', true), col('note', 'Note', 'ملاحظة')],
          },
          { id: 'f_sit_lost', type: 'NUMBER', label: ['Working days lost', 'أيام العمل المفقودة'], help: ['Days when most of the site could not work.', 'الأيام التي تعذر فيها العمل في معظم الموقع.'], better: 'LOWER' },
          {
            id: 'f_sit_causes',
            type: 'MULTI_CHOICE',
            label: ['Reasons for lost time', 'أسباب الوقت المفقود'],
            help: ['Choose every one that applies.', 'اختاروا كل ما ينطبق.'],
            options: [['Weather', 'الطقس'], ['Materials', 'المواد'], ['Too few people', 'نقص العمالة'], ['Machines', 'الآليات'], ['Drawings and approvals', 'المخططات والاعتمادات'], ['Access to the site', 'الدخول إلى الموقع'], ['Other', 'أسباب أخرى']],
          },
          { id: 'f_sit_photos', type: 'FILE', label: ['Photos of the site', 'صور الموقع'], help: ['A few photos that show the progress.', 'بعض الصور التي توضح التقدم.'] },
        ],
      },
      {
        id: 's_sit_resources',
        title: ['People, machines and materials', 'العمالة والآليات والمواد'],
        goesTo: 'operations',
        fields: [
          matrix(
            'f_sit_matrix',
            ['Site resources matrix', 'مصفوفة موارد الموقع'],
            ['What the site has and what it needs. Green is enough, amber is tight, red stops work.', 'المتوفر في الموقع والمطلوب. الأخضر كافٍ، والكهرماني بالكاد يكفي، والأحمر يوقف العمل.'],
            [['own', 'Our own people', 'موظفونا'], ['subcontract', 'Subcontractors', 'مقاولو الباطن'], ['machines', 'Machines', 'الآليات'], ['materials', 'Main materials', 'المواد الرئيسية']],
            [['have', 'On site', 'في الموقع', 'number'], ['need', 'Needed', 'المطلوب', 'number'], ['state', 'State', 'الحالة', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
          {
            id: 'f_sit_waiting',
            type: 'TABLE',
            label: ['Materials we are waiting for', 'المواد التي ننتظرها'],
            help: ['Only the ones that can hold work up.', 'فقط المواد التي قد تؤخر العمل.'],
            columns: [col('item', 'Material', 'المادة'), col('quantity', 'Quantity', 'الكمية'), col('needed', 'Needed by', 'مطلوبة قبل'), col('status', 'Status', 'الحالة')],
          },
        ],
      },
      {
        id: 's_sit_safety',
        title: ['Safety and quality on site', 'السلامة والجودة في الموقع'],
        goesTo: 'hse',
        fields: [
          { id: 'f_sit_incidents', type: 'NUMBER', label: ['Incidents', 'عدد الحوادث'], help: ['Write 0 if there were none. Don’t write the names of injured people.', 'اكتبوا 0 إن لم توجد، دون كتابة أسماء المصابين.'], required: true, target: 0, better: 'LOWER' },
          { id: 'f_sit_inspections', type: 'AUTO', label: ['Inspections this month', 'جولات التفتيش هذا الشهر'], block: 'inspections' },
          { id: 'f_sit_faults', type: 'NUMBER', label: ['Faults still to be put right', 'الملاحظات التي لم تُصحح بعد'], help: ['Found by us, the client or the consultant.', 'التي وجدناها نحن أو العميل أو الاستشاري.'], better: 'LOWER' },
        ],
      },
      achievements(['For example: a slab poured, a floor finished, an inspection passed.', 'مثل: صب سقف، أو إنهاء طابق، أو اجتياز فحص.']),
      challenges(['For example: late materials, hot weather, access, neighbours.', 'مثل: تأخر المواد، أو الطقس الحار، أو الدخول إلى الموقع، أو الجيران.'], [RISK_MATRIX]),
      DECISIONS,
      plan(['The work, deliveries and inspections planned on site next month.', 'الأعمال والتوريدات وأعمال الفحص المخطط لها في الموقع في الشهر القادم.']),
    ],
  },
  maintenance: {
    name: ['Maintenance monthly report', 'التقرير الشهري للصيانة'],
    about: ['Planned maintenance, repairs, breakdowns, spare parts and cost.', 'الصيانة الدورية، والإصلاحات، والأعطال، وقطع الغيار، والتكلفة.'],
    sections: [
      {
        id: 's_mnt_work',
        title: ['Maintenance work', 'أعمال الصيانة'],
        goesTo: 'operations',
        fields: [
          { id: 'f_mnt_planned', type: 'NUMBER', label: ['Planned maintenance due', 'أعمال الصيانة الدورية المستحقة'], help: ['Regular jobs that should have been done this month.', 'الأعمال الدورية التي كان يجب تنفيذها هذا الشهر.'], required: true },
          { id: 'f_mnt_done', type: 'NUMBER', label: ['Planned maintenance done', 'أعمال الصيانة الدورية المنفذة'], help: ['Of those, how many were done.', 'ما نُفذ منها فعلًا.'], required: true, better: 'HIGHER' },
          { id: 'f_mnt_calls', type: 'NUMBER', label: ['Breakdowns and repair requests', 'الأعطال وطلبات الإصلاح'], help: ['New ones this month.', 'الجديدة هذا الشهر.'], required: true, better: 'LOWER' },
          { id: 'f_mnt_hours', type: 'NUMBER', label: ['Average hours to repair', 'متوسط ساعات الإصلاح'], help: ['From the request to working again.', 'من وقت الطلب حتى عودة العمل.'], better: 'LOWER' },
          { id: 'f_mnt_open', type: 'NUMBER', label: ['Repairs still open', 'الإصلاحات المفتوحة'], help: ['Not finished by month end.', 'التي لم تنتهِ حتى نهاية الشهر.'], better: 'LOWER' },
        ],
      },
      {
        id: 's_mnt_equipment',
        title: ['Condition and breakdowns', 'الحالة والأعطال'],
        goesTo: 'operations',
        fields: [
          matrix(
            'f_mnt_matrix',
            ['Condition matrix', 'مصفوفة الحالة'],
            ['Green is good, amber needs attention, red needs action now.', 'الأخضر جيد، والكهرماني يحتاج إلى عناية، والأحمر يحتاج إلى إجراء فوري.'],
            [['cooling', 'Air conditioning', 'التكييف'], ['electric', 'Electrical systems', 'الأنظمة الكهربائية'], ['water', 'Water and drainage', 'المياه والصرف'], ['fire', 'Fire safety', 'أنظمة الحريق'], ['machines', 'Machines and generators', 'الآليات والمولدات'], ['buildings', 'Buildings', 'المباني']],
            [['condition', 'Condition', 'الحالة', 'rating'], ['serviced', 'Serviced this month', 'تمت صيانتها هذا الشهر', 'yesno'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
          {
            id: 'f_mnt_breakdowns',
            type: 'TABLE',
            label: ['Main breakdowns', 'أهم الأعطال'],
            help: ['One row for each breakdown that stopped work or came back.', 'صف واحد لكل عطل أوقف العمل أو تكرر.'],
            columns: [col('item', 'Equipment', 'المعدة'), col('cause', 'Cause', 'السبب'), col('hours', 'Hours stopped', 'ساعات التوقف', true), col('action', 'What was done', 'الإجراء المتخذ')],
          },
        ],
      },
      {
        id: 's_mnt_cost',
        title: ['Cost and spare parts', 'التكلفة وقطع الغيار'],
        goesTo: 'finance',
        fields: [
          { id: 'f_mnt_cost', type: 'MONEY', label: ['Maintenance cost', 'تكلفة الصيانة'], help: ['Labour, parts and outside companies.', 'العمالة وقطع الغيار والشركات الخارجية.'], better: 'LOWER' },
          { id: 'f_mnt_parts', type: 'LONG_TEXT', label: ['Spare parts needed', 'قطع الغيار المطلوبة'], help: ['Parts that are missing or running low.', 'القطع غير المتوفرة أو التي أوشكت على النفاد.'] },
        ],
      },
      achievements(['For example: an old machine repaired, fewer breakdowns, lower power use.', 'مثل: إصلاح آلة قديمة، أو أعطال أقل، أو خفض استهلاك الكهرباء.']),
      challenges(['For example: old equipment, parts that take long to arrive.', 'مثل: قِدم المعدات، أو قطع غيار يطول انتظارها.']),
      DECISIONS,
      plan(['The planned services, repairs and shutdowns for next month.', 'أعمال الصيانة والإصلاح والتوقفات المخطط لها في الشهر القادم.']),
    ],
  },
  fleet: {
    name: ['Vehicles and equipment monthly report', 'التقرير الشهري للمركبات والمعدات'],
    about: ['Use, fuel, repairs, accidents, and licences to renew.', 'الاستخدام، والوقود، والإصلاحات، والحوادث المرورية، والتراخيص المطلوب تجديدها.'],
    sections: [
      {
        id: 's_flt_use',
        title: ['Use and condition', 'الاستخدام والحالة'],
        goesTo: 'operations',
        fields: [
          { id: 'f_flt_total', type: 'NUMBER', label: ['Vehicles and machines', 'عدد المركبات والآليات'], help: ['Owned and rented, at month end.', 'المملوكة والمستأجرة في نهاية الشهر.'], required: true },
          { id: 'f_flt_off', type: 'NUMBER', label: ['Not working', 'المتوقفة عن العمل'], help: ['Waiting for repair at month end.', 'بانتظار الإصلاح في نهاية الشهر.'], required: true, better: 'LOWER' },
          { id: 'f_flt_use', type: 'PERCENT', label: ['In use', 'نسبة الاستخدام'], help: ['Days used ÷ working days, as a percentage.', 'أيام الاستخدام ÷ أيام العمل كنسبة مئوية.'], better: 'HIGHER' },
          matrix(
            'f_flt_matrix',
            ['Vehicles and equipment matrix', 'مصفوفة المركبات والمعدات'],
            ['How many there are, how many work, and their condition: green is good, amber needs attention, red needs action now.', 'العدد الكلي والعامل منها وحالتها: الأخضر جيد، والكهرماني يحتاج إلى عناية، والأحمر يحتاج إلى إجراء فوري.'],
            [['cars', 'Cars and pick-ups', 'السيارات وسيارات النقل الخفيف'], ['buses', 'Buses', 'الحافلات'], ['trucks', 'Trucks', 'الشاحنات'], ['lifting', 'Cranes and lifting', 'الرافعات ومعدات الرفع'], ['earth', 'Digging and earth moving', 'معدات الحفر ونقل التربة'], ['power', 'Generators and compressors', 'المولدات والضواغط']],
            [['total', 'Total', 'العدد', 'number'], ['working', 'Working', 'العاملة', 'number'], ['condition', 'Condition', 'الحالة', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
        ],
      },
      {
        id: 's_flt_cost',
        title: ['Fuel and repairs', 'الوقود والإصلاحات'],
        goesTo: 'finance',
        fields: [
          { id: 'f_flt_fuel', type: 'MONEY', label: ['Fuel cost', 'تكلفة الوقود'], help: ['All vehicles and machines this month.', 'جميع المركبات والآليات هذا الشهر.'], required: true, better: 'LOWER' },
          { id: 'f_flt_repairs', type: 'MONEY', label: ['Repairs and tyres', 'الإصلاحات والإطارات'], help: ['Workshops, parts and tyres.', 'الورش وقطع الغيار والإطارات.'], better: 'LOWER' },
          { id: 'f_flt_rent', type: 'MONEY', label: ['Rental cost', 'تكلفة التأجير'], help: ['Vehicles and machines rented from others.', 'المركبات والآليات المستأجرة من الغير.'], better: 'LOWER' },
        ],
      },
      {
        id: 's_flt_safety',
        title: ['Accidents and renewals', 'الحوادث المرورية والتجديدات'],
        goesTo: 'hse',
        fields: [
          { id: 'f_flt_accidents', type: 'NUMBER', label: ['Road accidents', 'الحوادث المرورية'], help: ['Write 0 if there were none. Don’t write drivers’ names.', 'اكتبوا 0 إن لم توجد، دون كتابة أسماء السائقين.'], required: true, target: 0, better: 'LOWER' },
          { id: 'f_flt_fines', type: 'NUMBER', label: ['Traffic fines', 'المخالفات المرورية'], help: ['The number of fines this month.', 'عدد المخالفات هذا الشهر.'], better: 'LOWER' },
          {
            id: 'f_flt_renewals',
            type: 'TABLE',
            label: ['Licences, insurance and tests to renew', 'التراخيص والتأمين والفحوصات المطلوب تجديدها'],
            help: ['One row for each one that ends within 60 days.', 'صف واحد لكل ما ينتهي خلال 60 يومًا.'],
            columns: [col('vehicle', 'Vehicle or machine', 'المركبة أو الآلية'), col('document', 'What ends', 'ما الذي ينتهي'), col('ends', 'Ends on', 'تاريخ الانتهاء'), col('status', 'Status', 'الحالة')],
          },
        ],
      },
      achievements(['For example: less fuel used, a repair done in our own workshop.', 'مثل: خفض استهلاك الوقود، أو إصلاح تم في ورشتنا.']),
      challenges(['For example: old vehicles, high rental cost, too few drivers.', 'مثل: قِدم المركبات، أو ارتفاع تكلفة التأجير، أو نقص السائقين.']),
      DECISIONS,
      plan(['The services, renewals and purchases planned for next month.', 'أعمال الصيانة والتجديد والشراء المخطط لها في الشهر القادم.']),
    ],
  },
  warehouse: {
    name: ['Warehouse and logistics monthly report', 'التقرير الشهري للمستودعات والنقل'],
    about: ['Goods in and out, deliveries, stock accuracy and slow items.', 'البضائع الواردة والصادرة، والتوصيل، ودقة المخزون، والأصناف الراكدة.'],
    sections: [
      {
        id: 's_whs_moves',
        title: ['Goods in and out', 'البضائع الواردة والصادرة'],
        goesTo: 'operations',
        fields: [
          { id: 'f_whs_in', type: 'NUMBER', label: ['Deliveries received', 'الشحنات المستلمة'], help: ['Deliveries that came in this month.', 'الشحنات التي وصلت هذا الشهر.'], required: true },
          { id: 'f_whs_out', type: 'NUMBER', label: ['Orders sent out', 'الطلبات المرسلة'], help: ['To sites, branches and customers.', 'إلى المواقع والفروع والعملاء.'], required: true },
          { id: 'f_whs_ontime', type: 'PERCENT', label: ['Sent on time', 'نسبة الإرسال في الموعد'], help: ['Orders sent on or before the date asked for, as a percentage.', 'نسبة الطلبات التي أُرسلت في الموعد المطلوب أو قبله.'], target: 95, better: 'HIGHER' },
          { id: 'f_whs_damaged', type: 'NUMBER', label: ['Damaged or missing items', 'الأصناف التالفة أو المفقودة'], help: ['Found this month, in the store or on the way.', 'التي اكتُشفت هذا الشهر في المستودع أو أثناء النقل.'], better: 'LOWER' },
          { id: 'f_whs_transport', type: 'MONEY', label: ['Transport cost', 'تكلفة النقل'], help: ['Our own vehicles and outside companies.', 'مركباتنا والشركات الخارجية.'], better: 'LOWER' },
        ],
      },
      {
        id: 's_whs_stock',
        title: ['Stock', 'المخزون'],
        goesTo: 'operations',
        fields: [
          { id: 'f_whs_value', type: 'MONEY', label: ['Stock value at month end', 'قيمة المخزون في نهاية الشهر'], help: ['All stores together.', 'جميع المستودعات معًا.'], required: true },
          { id: 'f_whs_accuracy', type: 'PERCENT', label: ['Stock accuracy', 'دقة المخزون'], help: ['Items whose count matched the records, as a percentage.', 'نسبة الأصناف التي طابق جردها السجلات.'], target: 98, better: 'HIGHER' },
          matrix(
            'f_whs_matrix',
            ['Stores matrix', 'مصفوفة المستودعات'],
            GOOD_BAD,
            [['main', 'Main store', 'المستودع الرئيسي'], ['site', 'Site stores', 'مخازن المواقع'], ['tools', 'Tools', 'العدد والأدوات'], ['hazard', 'Fuel and chemicals', 'الوقود والمواد الكيميائية']],
            [['order', 'Tidy and labelled', 'الترتيب ووضع الملصقات', 'rating'], ['safety', 'Safety', 'السلامة', 'rating'], ['counted', 'Counted this month', 'تم الجرد هذا الشهر', 'yesno'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
          {
            id: 'f_whs_slow',
            type: 'TABLE',
            label: ['Items that don’t move', 'الأصناف الراكدة'],
            help: ['The most valuable items not used for six months.', 'أعلى الأصناف قيمة مما لم يُستخدم منذ ستة أشهر.'],
            columns: [col('item', 'Item', 'الصنف'), col('quantity', 'Quantity', 'الكمية', true), col('value', 'Value', 'القيمة', true), col('action', 'What to do with it', 'المقترح')],
          },
        ],
      },
      achievements(['For example: a full count finished, faster deliveries, space freed.', 'مثل: إنهاء جرد كامل، أو توصيل أسرع، أو توفير مساحة.']),
      challenges(['For example: too little space, late trucks, wrong records.', 'مثل: ضيق المساحة، أو تأخر الشاحنات، أو أخطاء السجلات.']),
      DECISIONS,
      plan(['The counts, deliveries and changes planned for next month.', 'أعمال الجرد والتوصيل والتغييرات المخطط لها في الشهر القادم.']),
    ],
  },
  training: {
    name: ['Training monthly report', 'التقرير الشهري للتدريب'],
    about: ['Courses held, people trained, certificates and what is needed next.', 'الدورات المنفذة، والمتدربون، والشهادات، والاحتياجات القادمة.'],
    sections: [
      {
        id: 's_trn_courses',
        title: ['Courses and people', 'الدورات والمتدربون'],
        goesTo: 'hr',
        fields: [
          { id: 'f_trn_planned', type: 'NUMBER', label: ['Courses planned', 'الدورات المخططة'], help: ['Courses that should have been held this month.', 'الدورات التي كان يجب عقدها هذا الشهر.'], required: true },
          { id: 'f_trn_held', type: 'NUMBER', label: ['Courses held', 'الدورات المنفذة'], help: ['In a class, on site or online.', 'في القاعة أو في الموقع أو عن بُعد.'], required: true, better: 'HIGHER' },
          { id: 'f_trn_people', type: 'NUMBER', label: ['People trained', 'عدد المتدربين'], help: ['People who finished at least one course.', 'من أكملوا دورة واحدة على الأقل.'], required: true, better: 'HIGHER' },
          { id: 'f_trn_hours', type: 'NUMBER', label: ['Training hours', 'ساعات التدريب'], help: ['Hours of the course × people who attended.', 'ساعات الدورة × عدد الحاضرين.'], better: 'HIGHER' },
          { id: 'f_trn_cost', type: 'MONEY', label: ['Training cost', 'تكلفة التدريب'], help: ['Trainers, rooms, travel and material.', 'المدربون والقاعات والسفر والمواد التدريبية.'] },
          {
            id: 'f_trn_list',
            type: 'TABLE',
            label: ['Courses held this month', 'دورات هذا الشهر'],
            help: ['One row for each course.', 'صف واحد لكل دورة.'],
            columns: [col('course', 'Course', 'الدورة'), col('group', 'For whom', 'الفئة المستهدفة'), col('people', 'People', 'عدد المتدربين', true), col('result', 'Result', 'النتيجة')],
          },
        ],
      },
      {
        id: 's_trn_skills',
        title: ['Skills and certificates', 'المهارات والشهادات'],
        goesTo: 'hr',
        fields: [
          matrix(
            'f_trn_matrix',
            ['Skills matrix', 'مصفوفة المهارات'],
            ['Green: enough trained people. Amber: a few more needed. Red: work is at risk.', 'الأخضر: عدد المدربين كافٍ. الكهرماني: نحتاج إلى المزيد. الأحمر: العمل معرض للخطر.'],
            [['safety', 'Safety', 'السلامة'], ['technical', 'Technical skills', 'المهارات الفنية'], ['machines', 'Driving and machines', 'القيادة وتشغيل الآليات'], ['computer', 'Computer skills', 'مهارات الحاسوب'], ['leading', 'Leading people', 'القيادة الإدارية'], ['language', 'Languages', 'اللغات']],
            [['level', 'Level', 'المستوى', 'rating'], ['need', 'People to train', 'المطلوب تدريبهم', 'number'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
          { id: 'f_trn_expiring', type: 'NUMBER', label: ['Certificates that expire within 60 days', 'الشهادات التي تنتهي خلال 60 يومًا'], help: ['For example first aid, lifting or driving. The number only.', 'مثل الإسعافات الأولية أو الرفع أو القيادة. العدد فقط.'], better: 'LOWER' },
          { id: 'f_trn_rating', type: 'RATING', label: ['How useful was the training?', 'ما مدى فائدة التدريب؟'], help: ['The average of what people said: 1 is poor, 5 is excellent.', 'متوسط آراء المتدربين: 1 ضعيف، و5 ممتاز.'] },
        ],
      },
      achievements(['For example: a team certified, a new course, a trainer from our own staff.', 'مثل: حصول فريق على شهادة، أو دورة جديدة، أو مدرب من موظفينا.']),
      challenges(['For example: people who can’t leave work, few trainers, a small budget.', 'مثل: صعوبة تفريغ الموظفين، أو قلة المدربين، أو محدودية الميزانية.']),
      DECISIONS,
      plan(['The courses and renewals planned for next month.', 'الدورات وتجديد الشهادات المخطط لها في الشهر القادم.']),
    ],
  },
  government: {
    name: ['Government relations (PRO) monthly report', 'التقرير الشهري للعلاقات الحكومية'],
    about: ['Visas, permits, licences, municipality papers and government fees.', 'التأشيرات، والتصاريح، والتراخيص، ومعاملات البلدية، والرسوم الحكومية.'],
    sections: [
      {
        id: 's_gov_work',
        title: ['Applications and renewals', 'الطلبات والتجديدات'],
        goesTo: 'operations',
        fields: [
          { id: 'f_gov_sent', type: 'NUMBER', label: ['Applications sent', 'الطلبات المقدمة'], help: ['All government applications this month.', 'جميع الطلبات المقدمة إلى الجهات الحكومية هذا الشهر.'], required: true },
          { id: 'f_gov_done', type: 'NUMBER', label: ['Applications finished', 'الطلبات المنجزة'], help: ['Approved or issued this month.', 'التي اعتُمدت أو صدرت هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_gov_fees', type: 'MONEY', label: ['Government fees paid', 'الرسوم الحكومية المدفوعة'], help: ['Fees only, without fines.', 'الرسوم فقط دون الغرامات.'] },
          { id: 'f_gov_fines', type: 'MONEY', label: ['Fines paid', 'الغرامات المدفوعة'], help: ['For late or missing papers.', 'بسبب تأخر المعاملات أو نقصها.'], target: 0, better: 'LOWER' },
          matrix(
            'f_gov_matrix',
            ['Paperwork matrix', 'مصفوفة المعاملات'],
            ['Numbers for each kind of paper. Green is on time, amber needs watching, red is late.', 'أعداد كل نوع من المعاملات. الأخضر في الموعد، والكهرماني يحتاج إلى متابعة، والأحمر متأخر.'],
            [['visas', 'Visas and residence', 'التأشيرات والإقامة'], ['labour', 'Labour clearances', 'تصاريح العمل'], ['company', 'Company registration and licences', 'السجل التجاري والتراخيص'], ['municipality', 'Municipality permits', 'تصاريح البلدية'], ['vehicles', 'Vehicle papers', 'وثائق المركبات']],
            [['done', 'Finished', 'المنجزة', 'number'], ['open', 'Still open', 'المفتوحة', 'number'], ['state', 'State', 'الحالة', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
        ],
      },
      {
        id: 's_gov_soon',
        title: ['Papers that end soon', 'الوثائق التي تنتهي قريبًا'],
        goesTo: 'pending',
        fields: [
          { id: 'f_gov_expiring', type: 'NUMBER', label: ['Papers that expire within 60 days', 'الوثائق التي تنتهي خلال 60 يومًا'], help: ['Of the company and its people together.', 'وثائق الشركة وموظفيها معًا.'], required: true, better: 'LOWER' },
          {
            id: 'f_gov_papers',
            type: 'TABLE',
            label: ['Papers to renew', 'الوثائق المطلوب تجديدها'],
            help: ['One row for each kind. Don’t write names, passport or ID numbers.', 'صف واحد لكل نوع، دون كتابة أسماء أو أرقام جوازات أو بطاقات.'],
            columns: [col('paper', 'Paper', 'الوثيقة'), col('office', 'Government office', 'الجهة الحكومية'), col('ends', 'Ends on', 'تاريخ الانتهاء'), col('status', 'Status', 'الحالة')],
          },
        ],
      },
      achievements(['For example: licences renewed early, a permit received, no fines.', 'مثل: تجديد التراخيص مبكرًا، أو الحصول على تصريح، أو عدم وجود غرامات.']),
      challenges(['For example: new rules, missing papers, slow answers.', 'مثل: أنظمة جديدة، أو نقص المستندات، أو تأخر الردود.']),
      DECISIONS,
      plan(['The renewals and applications planned for next month.', 'التجديدات والطلبات المخطط لها في الشهر القادم.']),
    ],
  },
  tenders: {
    name: ['Tenders and estimation monthly report', 'التقرير الشهري للمناقصات والتسعير'],
    about: ['Tenders received, sent, won and lost, and the ones to come.', 'المناقصات المستلمة، والمقدمة، والفائزة، والخاسرة، والقادمة.'],
    sections: [
      {
        id: 's_ten_results',
        title: ['Tenders this month', 'مناقصات هذا الشهر'],
        goesTo: 'operations',
        fields: [
          { id: 'f_ten_received', type: 'NUMBER', label: ['Tenders received', 'المناقصات المستلمة'], help: ['Invitations and tenders bought this month.', 'الدعوات والمناقصات التي تم شراؤها هذا الشهر.'], required: true },
          { id: 'f_ten_sent', type: 'NUMBER', label: ['Tenders sent', 'المناقصات المقدمة'], help: ['Priced and sent this month.', 'التي سُعّرت وقُدمت هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_ten_value', type: 'MONEY', label: ['Value of tenders sent', 'قيمة المناقصات المقدمة'], help: ['The total of our prices.', 'مجموع أسعارنا المقدمة.'], required: true, better: 'HIGHER' },
          { id: 'f_ten_won', type: 'NUMBER', label: ['Tenders won', 'المناقصات الفائزة'], help: ['Awarded to us this month.', 'التي أُسندت إلينا هذا الشهر.'], better: 'HIGHER' },
          { id: 'f_ten_wonvalue', type: 'MONEY', label: ['Value of tenders won', 'قيمة المناقصات الفائزة'], help: ['The total of the contracts awarded.', 'مجموع قيمة العقود المسندة.'], better: 'HIGHER' },
          { id: 'f_ten_late', type: 'NUMBER', label: ['Closing dates missed', 'المواعيد النهائية الفائتة'], help: ['Tenders we wanted but could not send in time.', 'المناقصات التي أردناها ولم نتمكن من تقديمها في الموعد.'], target: 0, better: 'LOWER' },
        ],
      },
      {
        id: 's_ten_open',
        title: ['Tenders in hand', 'المناقصات القائمة'],
        goesTo: 'pending',
        fields: [
          {
            id: 'f_ten_list',
            type: 'TABLE',
            label: ['Tenders we are pricing or waiting for', 'المناقصات قيد التسعير أو بانتظار النتيجة'],
            help: ['One row for each important tender.', 'صف واحد لكل مناقصة مهمة.'],
            columns: [col('tender', 'Tender', 'المناقصة'), col('client', 'Client', 'العميل'), col('value', 'Value', 'القيمة', true), col('closing', 'Closing date', 'الموعد النهائي'), col('status', 'Status', 'الحالة')],
          },
          matrix(
            'f_ten_matrix',
            ['Tender matrix', 'مصفوفة المناقصات'],
            ['Numbers for each kind of work. For our chances: green is good, amber is fair, red is low.', 'الأعداد لكل نوع من الأعمال. لفرص الفوز: الأخضر جيدة، والكهرماني متوسطة، والأحمر ضعيفة.'],
            [['building', 'Buildings', 'المباني'], ['roads', 'Roads and outside works', 'الطرق والأعمال الخارجية'], ['services', 'Electrical and mechanical works', 'الأعمال الكهربائية والميكانيكية'], ['maintenance', 'Maintenance', 'الصيانة'], ['supply', 'Supply', 'التوريد']],
            [['sent', 'Sent', 'المقدمة', 'number'], ['won', 'Won', 'الفائزة', 'number'], ['chance', 'Our chances', 'فرص الفوز', 'rating'], ['note', 'Note', 'ملاحظة', 'text']],
          ),
          {
            id: 'f_ten_lost',
            type: 'MULTI_CHOICE',
            label: ['Why tenders were lost', 'أسباب خسارة المناقصات'],
            help: ['Choose every reason you know.', 'اختاروا كل الأسباب المعروفة.'],
            options: [['Price', 'السعر'], ['Time to finish', 'مدة التنفيذ'], ['Technical score', 'التقييم الفني'], ['Missing documents', 'نقص المستندات'], ['Tender cancelled', 'إلغاء المناقصة'], ['Not known', 'غير معروف']],
          },
        ],
      },
      achievements(['For example: a tender won, a new client, better prices from suppliers.', 'مثل: الفوز بمناقصة، أو عميل جديد، أو أسعار أفضل من الموردين.']),
      challenges(['For example: short closing dates, prices that change, strong competitors.', 'مثل: قِصر المواعيد، أو تغير الأسعار، أو قوة المنافسين.']),
      DECISIONS,
      plan(['The tenders you want to price and send next month.', 'المناقصات التي تنوون تسعيرها وتقديمها في الشهر القادم.']),
    ],
  },
  documents: {
    name: ['Document control monthly report', 'التقرير الشهري لضبط الوثائق'],
    about: ['Letters, drawings and submittals sent, answered and still waiting.', 'المراسلات والمخططات والتقديمات المرسلة، والتي تم الرد عليها، والمعلقة.'],
    sections: [
      {
        id: 's_doc_flow',
        title: ['Documents in and out', 'الوثائق الواردة والصادرة'],
        goesTo: 'operations',
        fields: [
          { id: 'f_doc_in', type: 'NUMBER', label: ['Documents received', 'الوثائق الواردة'], help: ['Letters, drawings and replies this month.', 'الخطابات والمخططات والردود هذا الشهر.'], required: true },
          { id: 'f_doc_out', type: 'NUMBER', label: ['Documents sent', 'الوثائق الصادرة'], help: ['Everything sent out this month.', 'كل ما أُرسل هذا الشهر.'], required: true },
          { id: 'f_doc_late', type: 'NUMBER', label: ['Replies that are late', 'الردود المتأخرة'], help: ['Past their date at month end, ours and theirs.', 'التي تجاوزت موعدها في نهاية الشهر، منا ومن الأطراف الأخرى.'], required: true, better: 'LOWER' },
          matrix(
            'f_doc_matrix',
            ['Documents matrix', 'مصفوفة الوثائق'],
            ['Numbers for each kind of document. Green is on time, amber needs watching, red is late.', 'الأعداد لكل نوع من الوثائق. الأخضر في الموعد، والكهرماني يحتاج إلى متابعة، والأحمر متأخر.'],
            [['drawings', 'Drawings', 'المخططات'], ['materials', 'Material submittals', 'تقديمات المواد'], ['methods', 'Method statements', 'بيانات طريقة العمل'], ['questions', 'Technical questions', 'الاستفسارات الفنية'], ['letters', 'Letters', 'الخطابات']],
            [['sent', 'Sent', 'المرسلة', 'number'], ['approved', 'Approved', 'المعتمدة', 'number'], ['waiting', 'Waiting', 'بانتظار الرد', 'number'], ['state', 'State', 'الحالة', 'rating']],
          ),
        ],
      },
      {
        id: 's_doc_waiting',
        title: ['Waiting for an answer', 'بانتظار الرد'],
        goesTo: 'pending',
        fields: [
          {
            id: 'f_doc_waiting',
            type: 'TABLE',
            label: ['Documents that hold work up', 'الوثائق التي تؤخر العمل'],
            help: ['One row for each one.', 'صف واحد لكل وثيقة.'],
            columns: [col('document', 'Document', 'الوثيقة'), col('with', 'Waiting for', 'بانتظار'), col('days', 'Days waiting', 'أيام الانتظار', true), col('effect', 'Effect on the work', 'الأثر على العمل')],
          },
          { id: 'f_doc_checked', type: 'YES_NO', label: ['Does everyone use the latest drawings?', 'هل يستخدم الجميع أحدث المخططات؟'], help: ['Checked on site and in the office this month.', 'بعد التحقق في الموقع والمكتب هذا الشهر.'] },
        ],
      },
      achievements(['For example: a project file closed, faster approvals.', 'مثل: إغلاق ملف مشروع، أو اعتمادات أسرع.']),
      challenges(['For example: late replies, wrong versions, missing signatures.', 'مثل: تأخر الردود، أو نسخ خاطئة، أو نقص التواقيع.']),
      DECISIONS,
      plan(['The submittals and close-out files planned for next month.', 'التقديمات وملفات الإغلاق المخطط لها في الشهر القادم.']),
    ],
  },
  branch: {
    name: ['Company or branch monthly report', 'التقرير الشهري للشركة أو الفرع'],
    about: ['One page on a whole company or branch: money, people, work and risks.', 'ملخص عن الشركة أو الفرع: المال، والموظفون، والأعمال، والمخاطر.'],
    sections: [
      {
        id: 's_brn_overview',
        title: ['The month in short', 'ملخص الشهر'],
        goesTo: 'operations',
        fields: [
          { id: 'f_brn_status', type: 'CHOICE', label: ['How was the month overall?', 'كيف كان الشهر بشكل عام؟'], help: ['Compared with what was planned.', 'مقارنة بما كان مخططًا.'], required: true, options: [['Better than planned', 'أفضل من المخطط'], ['As planned', 'كما هو مخطط'], ['Below plan', 'أقل من المخطط']] },
          { id: 'f_brn_overview', type: 'LONG_TEXT', label: ['What mattered most', 'أهم ما حدث'], help: ['Three or four sentences.', 'ثلاث أو أربع جمل.'], required: true },
          performance('f_brn_matrix', [['projects', 'Projects', 'المشاريع'], ['sales', 'Sales and tenders', 'المبيعات والمناقصات'], ['people', 'People', 'الموظفون'], ['clients', 'Clients', 'العملاء'], ['suppliers', 'Suppliers', 'الموردون']]),
          { id: 'f_brn_tasks', type: 'AUTO', label: ['Tasks this month', 'مهام هذا الشهر'], block: 'tasks' },
        ],
      },
      {
        id: 's_brn_money',
        title: ['Money', 'المال'],
        goesTo: 'finance',
        fields: [
          { id: 'f_brn_income', type: 'MONEY', label: ['Income', 'الإيرادات'], help: ['Invoiced this month.', 'المفوتر هذا الشهر.'], required: true, better: 'HIGHER' },
          { id: 'f_brn_costs', type: 'MONEY', label: ['Costs', 'التكاليف'], help: ['All costs this month.', 'جميع التكاليف هذا الشهر.'], required: true, better: 'LOWER' },
          { id: 'f_brn_collected', type: 'MONEY', label: ['Collected from customers', 'المحصل من العملاء'], help: ['Money received this month.', 'المبالغ المستلمة هذا الشهر.'], better: 'HIGHER' },
          { id: 'f_brn_orders', type: 'MONEY', label: ['Work still to do', 'قيمة الأعمال المتبقية'], help: ['The value of signed contracts not finished yet.', 'قيمة العقود الموقعة التي لم تنتهِ بعد.'], better: 'HIGHER' },
        ],
      },
      {
        id: 's_brn_people',
        title: ['People and safety', 'الموظفون والسلامة'],
        goesTo: 'hr',
        fields: [
          { id: 'f_brn_headcount', type: 'NUMBER', label: ['People at month end', 'عدد الموظفين في نهاية الشهر'], help: ['Everyone employed on the last day of the month.', 'جميع الموظفين على رأس العمل في آخر يوم من الشهر.'], required: true },
          { id: 'f_brn_open', type: 'NUMBER', label: ['Open vacancies', 'عدد الوظائف الشاغرة'], help: ['Positions still to be filled.', 'الوظائف التي لم تُشغل بعد.'], better: 'LOWER' },
          { id: 'f_brn_incidents', type: 'NUMBER', label: ['Safety incidents', 'حوادث السلامة'], help: ['Write 0 if there were none.', 'اكتبوا 0 إن لم توجد.'], target: 0, better: 'LOWER' },
        ],
      },
      achievements(['For example: a contract signed, a project handed over, a new client.', 'مثل: توقيع عقد، أو تسليم مشروع، أو عميل جديد.']),
      challenges(['For example: late payments, too few people, rising costs.', 'مثل: تأخر الدفعات، أو نقص الموظفين، أو ارتفاع التكاليف.'], [RISK_MATRIX]),
      DECISIONS,
      plan(['The most important aims of the company or branch for next month.', 'أهم أهداف الشركة أو الفرع في الشهر القادم.']),
    ],
  },
};
