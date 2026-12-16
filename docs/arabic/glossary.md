# MICO360 Tasks — Arabic glossary (draft for the owner's review)

Arabic version, stage A (Dec 2026). Modern Standard Arabic, short and plain, the same tone as the English ("plain
English" → plain Arabic). Drafted by Claude; **to be reviewed by the owner** (or an Arabic-speaking staff member he
names). Change a term here first, then in the catalogs (`Web Portal/frontend/src/locales/ar/*.json`).

Rules
- Brand names stay in Latin letters: **MICO360 Tasks**, **MICO360**, **MICO AI**, Microsoft Teams, Android.
- Western digits 0–9 (owner question 1 pending; one switch: `ARABIC_DIGITS` in `lib/i18n/core.ts`).
- Address the reader directly and politely (أنت, imperative for buttons: احفظ / حفظ — buttons use the verbal noun
  (مصدر): حفظ، إلغاء، حذف، فتح).
- Task keys (MICO-143), email addresses, phone numbers, file names and URLs stay as written (left-to-right islands).
- Anything people type (task titles, comments, project names, notes) is never translated.

| English | Arabic | Notes |
|---|---|---|
| Task / Tasks | مهمة / مهام | |
| Project / Projects | مشروع / مشاريع | |
| Board (Kanban) | لوحة المهام (كانبان) | "Board" alone in the menu: لوحة المهام |
| Dashboard | لوحة المعلومات | |
| My Tasks | مهامي | |
| Assignee | المكلَّف | |
| Assign | إسناد | |
| Due date | تاريخ الاستحقاق | |
| Overdue | متأخرة | |
| Due soon | تستحق قريبًا | |
| Watcher | متابِع | |
| Checklist | قائمة التحقق | |
| Approval / Approve | موافقة / اعتماد | |
| Send back | إعادة للتعديل | |
| Priority | الأولوية | |
| Urgent / Super Urgent | عاجل / عاجل جدًا | |
| Status | الحالة | |
| To do / In progress / Done | للتنفيذ / قيد التنفيذ / مكتملة | |
| Comment / Reply | تعليق / رد | |
| Attachment | مرفق | |
| Repeat (recurring) | تكرار | |
| Bookmark | إشارة مرجعية | |
| Archive | الأرشيف | |
| Admin / Administrator | مسؤول النظام | |
| Manager | مدير | |
| Employee | موظف | |
| Meeting / Meetings | اجتماع / الاجتماعات | |
| Minutes of Meeting (MOM) | محضر الاجتماع | |
| Agenda | جدول الأعمال | |
| Action item | بند إجراء | |
| Invitee / Organiser | مدعو / منظِّم | |
| Room booking / Meeting room | حجز قاعة / قاعة اجتماعات | |
| Door screen | شاشة الباب | |
| Calendar | التقويم | |
| Timeline / Workload | المخطط الزمني / عبء العمل | |
| Chat | المحادثات | |
| Notifications | الإشعارات | |
| Settings / System Settings | الإعدادات / إعدادات النظام | |
| Company / Team | الشركة / الفريق | |
| Client / Client portal | العميل / بوابة العملاء | |
| Guest | ضيف | |
| Learning Hub | مركز التعلّم | |
| Certificate | شهادة | |
| Inspection | فحص | |
| Template | قالب | |
| Milestone | مرحلة رئيسية | |
| Recycle Bin | سلة المحذوفات | |
| Appreciation | تقدير | |
| Sign in / Log out | تسجيل الدخول / تسجيل الخروج | |
| Two-step sign-in | التحقق بخطوتين | |
| Password | كلمة المرور | |
| Search | بحث | |
| Save / Cancel / Delete / Close | حفظ / إلغاء / حذف / إغلاق | |
| Undo | تراجع | |
| Open (button) / Open (status) | فتح / مفتوحة | context `status` |
| Error log / Audit log | سجل الأخطاء / سجل التدقيق | |
| Reports | التقارير | |
| Management | الإدارة | the Management page |
| Language | اللغة | |
| Arabic (preview) | العربية (معاينة) | |

## Terms added in stages B to G (1.42.0)

Merged from the lane glossaries (glossary-b1 … glossary-g, now removed): a term listed earlier in this file is not repeated.

### B1: lane b1 (Dashboard, My Tasks, task panel, task form, Bookmarks, Recycle Bin, Notifications, Search)

| English | Arabic | Notes |
|---|---|---|
| Category / Categories | الفئة / الفئات | retired category: متوقفة |
| Retire (a category) | إيقاف الاستخدام | |
| Blocker / Blocked by / Blocks | عائق / متوقفة بسبب / تعيق | |
| Watching | متابَعة | |
| Duplicate (action) | إنشاء نسخة | |
| Sub-item / Step | بند فرعي / خطوة | |
| Tick / Untick | أشّر على / ألغى التأشير على | |
| Remarks | ملاحظات | |
| Designation | المسمى الوظيفي | |
| Planned time | الوقت المخطط | |
| Carried forward | رُحّلت | |
| Unarchive / Archived | إلغاء الأرشفة / مؤرشفة | |
| Merge | دمج | |
| Client sign-off | اعتماد العميل | |
| Weight / points | الوزن / نقاط | |
| Dependencies | الاعتماديات | |
| Task fields / Dropdown | حقول المهمة / قائمة منسدلة | |
| PO number / Invoice number | رقم أمر الشراء / رقم الفاتورة | |
| Indent / Outdent | زيادة / إنقاص المسافة البادئة | |
| Mention someone | الإشارة إلى شخص | |
| Translated by AI | مترجم بالذكاء الاصطناعي | the small "AI" button stays Latin |
| Show to client / Visible to client | إظهار للعميل / ظاهر للعميل | |
| Column (board column) | العمود | |
| Internal user | مستخدم داخلي | |
| Inspection form | نموذج الفحص | |
| Describe it in plain English | صِفها بلغة بسيطة | |
| Does not repeat | بلا تكرار | |
| Daily / Weekly / Monthly / Quarterly / Yearly | يوميًا / أسبوعيًا / شهريًا / كل ربع سنة / سنويًا | |
| Pause / Resume series | إيقاف السلسلة مؤقتًا / استئناف السلسلة | |
| Widget | أداة | |
| Customize dashboard | تخصيص لوحة المعلومات | |
| My Priorities Today | أولوياتي اليوم | |
| Your day | يومك | |
| Catch me up | أطلعني على المستجدات | |
| Reschedule | إعادة الجدولة | |
| Upcoming | القادمة | |
| Small / Wide (widget) | صغير / عريض | |
| Grid / List / Table view | عرض الشبكة / القائمة / الجدول | |
| Filters / Clear filters | عوامل التصفية / مسح عوامل التصفية | |
| Restore / Delete forever | استعادة / حذف نهائي | |
| Mentions (notification type) | الإشارات إليك | |
| Mark read / unread | تعليم كمقروء / كغير مقروء | |
| Saved search / Pin / Unpin | بحث محفوظ / تثبيت / إلغاء تثبيت | |
| Close match | مطابقة قريبة | |
| Escalation / Daily digest | تصعيد / الملخص اليومي | |
| Tags / History | الوسوم / السجل | |
| Month and weekday names | يناير … ديسمبر / الأحد … السبت | ar-OM names; no short forms in Arabic |

### B2: Arabic glossary — lane b2 additions (Board, Projects, Calendar, Timeline, Workload, KPIs)

| English | Arabic | Notes |
|---|---|---|
| Card (board card) | بطاقة | a task as shown on the board |
| Bulk actions | الإجراءات الجماعية | |
| Select mode / Select | وضع التحديد / تحديد | picking several tasks |
| Skipped | متخطّاة / تُتخطّى | tasks a bulk change leaves out |
| Unarchive | إلغاء الأرشفة | |
| Reassign / Unassign | إعادة الإسناد / إلغاء الإسناد | |
| Weight (task points) | الوزن | already in shell as "Weight" |
| Drop (drag and drop) | أفلت / أُفلتت | |
| Pick up (keyboard drag) | التقاط | screen-reader board instructions |
| Column width: Narrow / Wide | ضيق / عريض | |
| Side menu: Full / Icons only | كاملة / الأيقونات فقط | |
| Tags | الوسوم | |
| Done (finish button, ctx "finish") | تم | vs status Done = مكتملة |
| Health (project health) | الحالة الصحية | badge heading; "Health · Amber" → الحالة الصحية · كهرماني |
| Red / Amber / Green (health) | أحمر / كهرماني / أخضر | context `health` |
| Risk / Risks | خطر / المخاطر | |
| Accountable / Accountable owners | المسؤول / المسؤولون | |
| Target date | التاريخ المستهدف | |
| Work done / Completion | العمل المنجز / نسبة الإنجاز | |
| Next actions | الإجراءات التالية | |
| On hold / Planning (project status) | معلّق / قيد التخطيط | |
| Live (real-time) | مباشر | |
| Owner (project) | المالك | |
| Code (project code) | الرمز | the icon named "Code" is `icon|Code` = برمجة |
| Project number | رقم المشروع | |
| Carry forward (unfinished tasks) | ترحيل | |
| Retire (a category) / retired | إيقاف / موقوفة | "Use again" = استخدام مجددًا |
| Weight (completion by weight) / point | الوزن / نقطة | |
| Early warnings | إنذارات مبكرة | |
| Team update | تحديث الفريق | |
| Workload suggestions | اقتراحات عبء العمل | |
| Handover / cover | تسليم / بديل | |
| Plan with AI | التخطيط بالذكاء الاصطناعي | MICO AI stays Latin; "AI" alone = الذكاء الاصطناعي |
| Share with client | المشاركة مع العميل | |
| Shared project | مشروع مُشارَك | |
| Resend (a link) | إعادة الإرسال | |
| Project status (masculine, مشروع) | التخطيط / نشط / متوقف مؤقتًا / مكتمل / مؤرشف | keys `project|Planning`… |
| Client-page statuses | مكتملة / قيد التنفيذ / قيد المراجعة / متوقفة مؤقتًا / لم تبدأ | keys `client|…` |
| Split / Full (calendar layout) | مقسوم / كامل | |
| Legend | دليل الرموز | |
| Occurrence (of a repeating task) | تكرار | "This occurrence" = هذا التكرار |
| Copy (of a repeating task) | نسخة | |
| Remind me / Reminder | ذكّرني / تذكير | |
| Mute / Snooze | كتم / تأجيل | |
| Day off | يوم عطلة | |
| All day | طوال اليوم | |
| Under way | جارية | (b2-projects has جارٍ الآن for the same key — one should win) |
| Going / Maybe / Not going (RSVP) | سأحضر / ربما / لن أحضر | |
| Quiet / Busy (activity shading) | هادئ / مزدحم | |
| min / h (lengths) | د / س | "{h} h {m} min" = {h} س {m} د |
| Activity verbs | أنشأ، نقل، أكمل، أعاد فتح، أسند، اعتمد، أعاد للتعديل، حذف، استعاد | follow the actor's name |
| On track (project health) | على المسار | |
| At risk | معرّض للخطر | |
| Late (project) | متأخر | tasks: متأخرة (glossary "Overdue") |
| No target | بلا مستهدف | |
| Target / Target date | المستهدف / التاريخ المستهدف | KPI target and project target date |
| KPI / KPIs | المؤشر / مؤشرات الأداء | |
| Amber band | هامش التحذير | the "close to target" band |
| On plan / Ahead by / Behind by | وفق الخطة / متقدم بنسبة / متأخر بنسبة | progress vs time |
| Performance (My performance) | الأداء | "My performance" kept from shell.json |
| Daily limit | الحد اليومي | Workload |
| Busy weeks | الأسابيع المزدحمة | Timeline |
| working days / working hours | أيام عمل / ساعات عمل | |
| Decision (approval turnaround list) | قرار | |
| {start} → {end} | {start} ← {end} | arrows point the reading way in Arabic; also → name = ← name, ◂/▸ swapped |

### C: Arabic glossary — lane C additions (meetings, chat, rooms, appreciations, MICO AI, inspections, templates)

| English | Arabic | Notes |
|---|---|---|
| Minutes | المحضر | short for محضر الاجتماع |
| Final MOM | المحضر النهائي | |
| Live notes | الملاحظات المباشرة | |
| Key point | نقطة رئيسية | |
| Discussion / Decision / Issue / Question / Information (note types) | نقاش / قرار / مشكلة / سؤال / معلومة | |
| Prep brief | موجز التحضير | |
| Series (of meetings) | سلسلة الاجتماعات (السلسلة) | |
| Standalone meeting | اجتماع مستقل | |
| Co-organizer | منظِّم مشارك | |
| Presenter (agenda) | مقدِّم | |
| Attendee | حاضر | |
| RSVP / Your response | ردّك | |
| Accept / Maybe / Decline (RSVP) | قبول / ربما / رفض | |
| Accepted / Declined | تم القبول / تم الرفض | shared by RSVP, appreciations, room approvals |
| Present / Absent / Late / Excused | حاضر / غائب / متأخر / معذور | attendance |
| Up next | التالي | |
| Free times | الأوقات المتاحة | |
| Find a time | إيجاد موعد | |
| To / Cc | إلى / نسخة | minutes email |
| Online (meeting place) / Online (device) | عبر الإنترنت / متصل | key `meeting|Online` for the meeting |
| Channel / Project channel | قناة / قناة المشروع | chat |
| Direct message | رسالة مباشرة | |
| Reaction | تفاعل | |
| Mute / Unmute | كتم / إلغاء كتم | |
| Favorites | المفضلة | |
| Delivered / Read | وصلت / مقروءة | message receipts |
| Building / Floor / Floor plan | مبنى / الطابق / مخطط الطابق | |
| Seats / Seating style | مقاعد / ترتيب المقاعد | |
| Facilities | المرافق | |
| Booked (room) | محجوزة | |
| Release (a room) | تحرير | |
| Check in | تسجيل الحضور | |
| No-show | عدم الحضور | |
| Tablet / Pair / Pairing code | جهاز لوحي / إقران / رمز الإقران | |
| Insights | الرؤى | |
| Earlier (timeline button) | أبكر | key `time|Earlier`; "Earlier" (list group) السابقة |
| Appreciated today | مُقدَّر اليوم | |
| Withdraw | سحب | |
| Built-in (template) | مدمج | |
| Colour theme / Animation | سمة الألوان / الحركة | |
| Colleague | زميل | |
| Inspector / Supervisor / Signer | مفتش / مشرف / الموقِّع | |
| Inspection form / Form / Section / Item | نموذج الفحص / نموذج / قسم / بند | |
| Reading (measured value) | قراءة | |
| Pass / Fail / N/A | ناجح / فاشل / لا ينطبق | key `inspection|{count} failed` for failed items |
| Signature / Sign and finish | توقيع / التوقيع والإنهاء | |
| Take over / Reopen | تولّي / إعادة فتح | |
| Follow-up task | مهمة متابعة | |
| Check (one scheduled inspection) | فحص | |
| Role / Stage (template) | دور / مرحلة | |
| Backlog / Blocked / Review (stage) | قائمة الانتظار / معطَّلة / المراجعة | |
| Unassigned | غير مُسند | |
| Project template / Task template | قالب مشروع / قالب مهمة | |
| Bold / Italic / Underline / Highlight / Heading | غامق / مائل / تسطير / تظليل / عنوان | rich-text toolbar |
| Bulleted list / Numbered list / Link | قائمة نقطية / قائمة مرقّمة / رابط | |

### D: stage D (admin + settings)

| English | Arabic | Notes |
|---|---|---|
| Access token (Meta) | رمز الوصول | |
| Allowed countries | الدول المسموح بها | |
| API key | مفتاح الواجهة البرمجية | |
| App secret (Meta) | سرّ التطبيق (App secret) | Meta's own field name kept in brackets |
| Audit verbs (context `audit`) | past-tense verbs: أنشأ، حدّث، حذف… | `audit|Created` etc., not status words |
| Automatic rule / rules | قاعدة تلقائية / القواعد التلقائية | |
| Backup / Back up now | نسخة احتياطية / نسخ احتياطي الآن | |
| Burndown | العمل المتبقي | |
| Calendar feed / calendar link | رابط التقويم | |
| Carry-forward (task) | ترحيل المهام | System Settings card |
| Channels | القنوات | |
| Check connection | فحص الاتصال | |
| Column width: Narrow / Normal / Wide | عرض الأعمدة: ضيق / عادي / عريض | |
| Connect / Disconnect (an account) | ربط / إلغاء الربط | Microsoft Teams |
| Custom field | حقل مخصص | |
| Daily email | البريد اليومي | the morning task email |
| Danger zone | منطقة الخطر | |
| Data keeping | الاحتفاظ بالبيانات | |
| Day off / Public holiday | يوم عطلة / عطلة رسمية | |
| Deactivate / Reactivate / Suspend | إلغاء التفعيل / إعادة التفعيل / تعليق | statuses: غير مفعّل / معلّق |
| Delivery reports | تقارير التسليم | |
| Email log | سجل البريد الإلكتروني | |
| Email sender name | اسم مُرسِل البريد الإلكتروني | |
| Email verified | البريد الإلكتروني مُتحقَّق منه | |
| Embeddings / Vision / OCR | التضمينات / الرؤية / التعرّف الضوئي على النصوص (OCR) | AI capabilities |
| Escalation | تصعيد | |
| Follow-up (task) | متابعة / مهمة متابعة | |
| Former user | مستخدم سابق | data policy |
| Guest contacts | جهات اتصال الضيوف | |
| Import / Undo this import | الاستيراد / التراجع عن هذا الاستيراد | |
| Inactivity | الخمول | Notification & Scheduling tab |
| Installed app | التطبيق المثبّت | PWA |
| Invitation / Invite | دعوة | Send / Resend invitation: إرسال الدعوة / إعادة إرسال الدعوة |
| KPI targets | مستهدفات مؤشرات الأداء | owner decision (1.42.0) |
| Locked / Unlock | مقفل / فتح القفل | |
| Main company (project) | الشركة الرئيسية | |
| Marked fixed / Mark as fixed | تم الإصلاح / وضع علامة «تم الإصلاح» | Error log |
| Match columns | مطابقة الأعمدة | Excel/CSV import step |
| Message template (WhatsApp) | قالب رسالة | |
| Meta UI labels (API Setup, Generate new token, Configuration, Verify and save…) | kept in English, `translate="no"` | they must match Meta's own screens |
| Model (AI) | نموذج | |
| Notices on this device | الإشعارات على هذا الجهاز | web push |
| Notification & Scheduling | الإشعارات والجدولة | |
| On / Off (status chip) | مفعّل / متوقف | |
| On-time rate | نسبة الالتزام بالموعد | |
| Organisation (client's) | الجهة | |
| Overloaded | مثقل بالعمل | |
| Pass rate | نسبة النجاح | |
| Password reset (link) | (رابط) إعادة تعيين كلمة المرور | |
| Pause (notifications) / Paused | إيقاف مؤقت / متوقفة مؤقتًا | |
| Phone push | إشعار الهاتف | |
| Preset (notifications) / Your own mix | إعداد جاهز / اختياراتك الخاصة | |
| Preview as client | معاينة كعميل | |
| Primary company | الشركة الأساسية | a person's company whose logo/name their emails carry |
| Project health | صحة المشاريع | |
| Provider (AI) | المزوّد | |
| Quiet hours | ساعات الهدوء | notification quiet hours |
| Ready-made rule / Blank rule | قاعدة جاهزة / قاعدة فارغة | |
| Reminder schedule | جدول التذكير | |
| Reports to | يتبع إلى | |
| Rows: Compact / Comfortable / Detailed | الصفوف: مضغوط / مريح / مفصّل | density |
| Run history | سجل التشغيل | a rule's runs |
| Short code (company) | الرمز المختصر | |
| Sign in as (impersonation) | تسجيل الدخول باسم | |
| Sign off (client permission) | الاعتماد النهائي | |
| Site alerts / Site check | تنبيهات الموقع / فحص الموقع | |
| SMS (text message) | الرسائل النصية | |
| SMS / text message | رسالة نصية / الرسائل النصية | |
| SMS gateway (phone) | بوابة الرسائل النصية | Default gateway = البوابة الافتراضية |
| Tag | وسم | |
| Target (KPI) | المستهدف | |
| Temporary password | كلمة مرور مؤقتة | |
| Training manager / Appreciation manager | مدير التدريب / مدير التقديرات | |
| Trends | الاتجاهات | |
| Trusted browser | متصفح موثوق | two-step sign-in |
| Username | اسم المستخدم | |
| Velocity | معدل الإنجاز | |
| Viewer / Contributor / Approver / Custom (client roles) | مُطّلع / مساهم / معتمِد / مخصص | |
| Weekly management summary | ملخص الإدارة الأسبوعي | |
| Welcome email | رسالة ترحيب | |
| When / Only if / Do | عندما / فقط إذا / نفِّذ | rule form blocks |
| Working time / Working days | وقت العمل / أيام العمل | |
| Your devices | أجهزتك | |
| Close (KPI light) | قريب | context 'kpi light' |
| On target / Off target | ضمن المستهدف / خارج المستهدف | |
| Approval turnaround | سرعة الموافقة | |
| Update responsiveness | سرعة الرد على التحديثات | |
| Start to done | من البدء حتى الإنجاز | |

### E: Arabic glossary — lane E additions (server texts: errors, notices, emails, SMS)

| English | Arabic | Notes |
|---|---|---|
| Notice / notification (bell) | إشعار / إشعارات | notices, emails |
| Notification preferences | تفضيلات الإشعارات | email footer |
| Daily email / Daily email settings | البريد اليومي / إعدادات البريد اليومي | daily email |
| Your day at a glance | يومك في لمحة | daily email |
| Help Center | مركز المساعدة | email footer |
| Contact support | تواصل مع الدعم | email footer |
| Visit website | زيارة الموقع | email footer |
| Backlog (column) | قائمة الانتظار | value words |
| Completed (column) | مكتملة | value words |
| Not started | لم تبدأ | daily email tiles |
| Low / Normal / High / Urgent / Super Urgent (priority) | منخفضة / عادية / عالية / عاجلة / عاجلة جدًا | value words, daily email |
| Online (meeting) | عبر الإنترنت | daily email, meeting emails |
| Room booking | حجز قاعة | room notices |
| Login code / Sign-in code | رمز تسجيل الدخول | emails, SMS |
| Calendar invitation (ICS) | دعوة تقويم | meeting emails |
| Someone (unknown actor) | أحد الأشخاص | value words |

### F: Glossary additions — lane f (PDF and Excel exports)

| English | Arabic | Notes |
|---|---|---|
| Final Minutes of Meeting | محضر الاجتماع النهائي | |
| Meeting record | سجل الاجتماع | |
| Action Items | بنود الإجراءات | |
| Printed {when} by {name} | طُبع في {when} بواسطة {name} | every footer |
| Page {page} of {pages} | صفحة {page} من {pages} | |
| (continued) | (تابع) | table on the next page |
| Blocked by / Blocks | معطَّلة بسبب / تعطِّل | task dependencies |
| Watchers | المتابعون | |
| Merged from | مدموجة من | |
| Kanban Board | لوحة المهام (كانبان) | as glossary "Board (Kanban)" |
| Month / Week / Day / Agenda view | عرض الشهر / الأسبوع / اليوم / جدول الأعمال | |
| Off (not a working day) | عطلة | Workload |
| On track / At risk / Late | على المسار / معرّض للخطر / متأخر | |
| Green / Amber / Red | أخضر / كهرماني / أحمر | health colours |
| Needs attention | يحتاج إلى متابعة | sort order |
| On target / Close / Off target | ضمن المستهدف / قريب / خارج المستهدف | |
| On plan | وفق الخطة | |
| Management overview | نظرة عامة للإدارة | |
| Missing check | فحص فائت | inspections |
| Inspector / Supervisor | المفتش / المشرف | |
| SMS log / Gateway | سجل الرسائل النصية / البوابة | |
| No-shows | عدم الحضور | rooms |
| Released (no check-in) | أُلغيت تلقائيًا (لم يُسجَّل الحضور) | rooms |
| Occupancy | نسبة الإشغال | |
| Door screen health | حالة شاشات الأبواب | |
| Waiting to be paired | بانتظار الربط | |
| Appreciations | التقديرات | |
| Status breakdown | توزيع الحالات | |
| How to fill it in | طريقة التعبئة | import templates |
| AM / PM | ص / م | |

### G: lane g (door screen, client portal, Learning Hub, built-in course, certificate)

| English | Arabic | Notes |
|---|---|---|
| Screen language | لغة الشاشة | per-room setting; the room decides (no signed-in person) |
| Available / Free | متاحة | room state (feminine, القاعة) |
| In use / Occupied | مشغولة | room state |
| Starting soon | يبدأ قريبًا | |
| Book now | احجز الآن | walk-in booking |
| Book {length} / Book until {time} | احجز {length} / احجز حتى {time} | |
| Extend +{m} | تمديد +{m} | |
| End now / End early | إنهاء الآن / إنهاء مبكر | |
| Next 7 days | الأيام السبعة القادمة | |
| Room PIN | رمز PIN الخاص بالقاعات | PIN stays Latin |
| Pairing code / Pair this screen | رمز الربط / ربط هذه الشاشة | |
| {time} AM / {time} PM | {time} ص / {time} م | door clock |
| {m} min / {h} h {m} min | {m} د / {h} س {m} د | short units on the door |
| Template names: Classic, Split, Clock, Cards, Photo, Ribbon, Executive, Info board, Full colour | كلاسيكي، مقسّم، ساعة، بطاقات، صورة، شريط، تنفيذي، لوحة معلومات، لون كامل | |
| Seating: Boardroom, Classroom, Theatre, U-shape, Hollow square, Open space, Table and sofa | قاعة مجلس، فصل دراسي، مسرح، شكل U، مربع مفتوح الوسط، مساحة مفتوحة، طاولة وأريكة | |
| Lesson / Lessons | درس / دروس | |
| Course / Courses | دورة / دورات | |
| My learning | تعلّمي | Learning Hub tab |
| All courses | كل الدورات | Learning Hub tab |
| Manage (Learning Hub tab) | الإدارة | |
| Step-by-step guide | دليل خطوة بخطوة | lesson kind |
| Pass mark | درجة النجاح | quizzes |
| Attempt(s) | محاولة / محاولات | quizzes |
| Hand in (a quiz) | تسليم | |
| Question bank | بنك الأسئلة | |
| Publish / Unpublish / Publish changes | نشر / إلغاء النشر / نشر التغييرات | course editor |
| Draft / Published / Archived (course) | مسودة / منشورة / مؤرشفة | |
| Revoke / Revoked (certificate) | إلغاء / ملغاة | same word as the PDF stamp |
| Valid / Expired (certificate) | صالحة / منتهية | |
| New staff only | الموظفون الجدد فقط | assignment rule |
| Mandatory / Optional | إلزامية / اختيارية | |
| Training manager(s) | مدير التدريب / مديرو التدريب | |
| Tour of the site | جولة في الموقع | first-time tour |
| Beginner / Intermediate / Advanced | مبتدئ / متوسط / متقدم | difficulty |
| Feedback (learner) | الملاحظات | Manage tab |
| Scan to verify | امسح للتحقق | certificate |
| Certificate ID | رقم الشهادة | certificate |
| Issued through {product} · Learning Hub | صادرة عبر {product} · مركز التعلّم | certificate footer |
| Sign off / Sign-off (client accepts finished work) | الاعتماد / اعتماد | "Waiting for your sign-off" = بانتظار اعتمادك |
| Accept (a finished task) | قبول | |
| Shared project / shared with you | مشروع مُشارك / مُشارك معك | |
| Project team (as clients see the staff) | فريق المشروع | |
| Milestones | المراحل الرئيسية | |
| Progress & tasks | التقدم والمهام | portal tab |
| Meetings & minutes | الاجتماعات والمحاضر | portal tab |
| Going / Maybe / Not going / Invited | سأحضر / ربما / لن أحضر / مدعو | invitation answers |
| Held (meeting status) | عُقد | |
| Passed / Fail / N/A (inspection) | مطابق / غير مطابق / غير منطبق | |
| Privacy notice | إشعار الخصوصية | |
| Open (status) | مفتوح | context `status` (the button "Open" stays فتح) |
| KB / MB / B | كيلوبايت / ميغابايت / بايت | file sizes |
| Module (of a course) | وحدة | |
| Quiz | اختبار | lesson titles "Quiz: …" → «اختبار: …» |
| Video: … (lesson) | فيديو: … | |
| Continue (learning) | متابعة | |
| True / False | صح / خطأ | quiz options |
| Make it a task | تحويلها إلى مهمة | Action Item note |
| Pending approval | بانتظار الموافقة | |
| Private (booking) | خاص | |
| Book now / End early / Extend | احجز الآن / إنهاء مبكر / تمديد | door screen buttons |
| Pairing code | رمز الإقران | |
| Health (project) Green / Amber / Red | الصحة: أخضر / أصفر / أحمر | |
| Appreciation manager | مدير التقديرات | |
| Trends & burndown | الاتجاهات ومخطط الإنجاز | |
| Employee workload | عبء عمل الموظفين | |
| On-time delivery | التسليم في الموعد | |
| Calendar link (feed) | رابط التقويم | |

## Terms where the lanes differed (decided at integration, 1.42.0)

| English | Arabic | Notes |
|---|---|---|
| Amber band (KPI targets) | هامش التحذير | b2 vs d (النطاق الأصفر): b2 kept, d's screens changed |
| KPI / KPIs | مؤشر الأداء / مؤشرات الأداء | b2 vs f (المؤشر / المؤشرات): owner — KPI targets = مستهدفات مؤشرات الأداء |
| KPI target / targets | مستهدف / مستهدفات مؤشرات الأداء | owner decision; d's هدف changed to مستهدف |
| Category / Categories | الفئة / الفئات | owner decision (b1 and b2 agreed in substance) |
| Owner (of an action item) | المسؤول | b2 said المالك, c said المسؤول: an action item's owner is the person responsible; a project's owner stays المالك |
| Agenda | جدول الأعمال | a meeting's agenda; the calendar's "Agenda" view is قائمة (context `calendar`) — two senses, both kept |
| Key point | نقطة رئيسية | c and g vs f (نقطة مهمة): the PDF/export catalog changed to match the website |
| Pass / Fail / N/A | ناجح / فاشل / لا ينطبق | c vs f (نجاح / فشل / غير منطبق): the export catalog changed to match the website |
| Column (board) | العمود / الأعمدة | b1 and b2 agree (singular / plural) |
| Planned time / a work block | الوقت المخطط / فترة مخططة | b1 and b2 agree |
| Performance / My performance | الأداء / أدائي | b2 and d agree |
| Retire / Retired (guest) | إيقاف / موقوف | b2 had موقوفة; agrees with الضيف |
| Follow-up | متابعة / مهمة متابعة | d and f agree (article only) |
| Reading | القراءة | c and f agree (article only) |
| Door screen(s) | شاشة الباب / شاشات الأبواب | A and g agree |
| Inspector / Supervisor | المفتّش / المشرف | f and g agree (shadda only) |
| Release (a room) | تحرير القاعة | c and g agree |
| Sign off (client) | الاعتماد | d had الاعتماد النهائي; the website uses الاعتماد (final sign-off: الاعتماد النهائي) |
| Training manager(s) | مدير التدريب / مديرو التدريب | g, twice |
| Side menu: Full / Icons only | القائمة الجانبية: كاملة / الأيقونات فقط | b2 and d agree |
