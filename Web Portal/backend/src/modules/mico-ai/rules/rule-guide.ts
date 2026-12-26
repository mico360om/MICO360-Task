/**
 * MICO AI's rule guide (owner, 17 Dec 2026: "explain the system's rules, workflows, settings, permissions and
 * business logic — from the actual rules, never guessed"). One short entry per rule, in English and Modern
 * Standard Arabic, each marked with who may read it (rule-access.ts) and the code it describes.
 *
 * The figures and refusal words in the texts are the code's own constants, read here — so a change to a rule's
 * number shows in its explanation at once — and rule-guide.test.ts ties each entry to the code it describes
 * (same constants, same role lists): a rule change that forgets its entry fails the tests.
 *
 * Read only through the `explain_rule` lookup (filtered to the asker's level), never pasted into the prompt.
 */
import { DELETE_NOT_ALLOWED, DELETE_SERIES_NOT_ALLOWED } from '../../tasks/task-delete-rule';
import { SUPER_URGENT_WORDS } from '../../tasks/task-service';
import { MAX_MERGE_TASKS, MIN_MERGE_TASKS } from '../../task-merge/merge-rules';
import { DEFAULT_CARRY_STATUSES } from '../../tasks/board-date';
import { DEFAULT_POLICY, POLICY_KINDS } from '../../notify-policy/policy';
import { MAX_PAUSE_MS } from '../../notify-policy/person-prefs';
import { REASON_GROUP } from '../../dashboard/priorities';
import { BEHIND_POINTS, FAR_BEHIND_POINTS, NO_ACTIVITY_DAYS, RED_LATE_MIN, RED_LATE_SHARE, RED_MISSING_CHECKS } from '../../management/management-rules';
import { BLOCKED_OVER_DAYS, BLOCKED_RED, WORKLOAD_MIN, WORKLOAD_SHARE } from '../../project-health/health-facts';
import { MAX_ACTIONS, MAX_RULES_PER_COMPANY } from '../../automation/rule-definition';
import { PROJECT_ARCHIVED_MESSAGE, TASK_ARCHIVED_MESSAGE } from '../../companies/archive-guard';
import { COMPANY_MANAGER_WORDS } from '../../auth/company-manager';
import { TASK_SMS_KINDS, EXTRA_SMS_KINDS } from '../../sms/sms-text';
import { MAX_LINKS_PER_PERSON } from '../../calendar-links/calendar-link-service';
import type { RuleLevel } from './rule-access';
import { START_EARLY_MESSAGE } from '../../tasks/start-early';
import { READY_TITLE } from '../../tasks/ready-to-start';
import { REVIEW_WAIT_WORKING_DAYS } from '../../monthly-reports/status-rules';
import { DEFAULT_SCOPE_SETTINGS } from '../../monthly-reports/management-service';
import { BIRTHDAY_HOUR } from '../../birthdays/birthday-sweep';
import { EVERY_DAYS, FIRST_AFTER_DAYS } from '../../profile-setup/reminder-rules';
import { REMIND_NOTE_MAX } from '../../tasks/task-remind';
import { defaultBackupSettings } from '../../backups/backup-settings';
import { STAR_LIMIT } from '../../stars/stars';

export interface Words {
  en: string;
  ar: string;
}

export interface RuleEntry {
  id: string;
  title: Words;
  /** Words people may use for it (English and Arabic), matched after normalising. */
  keywords: string[];
  /** The lowest level that may read it. */
  audience: RuleLevel;
  /** Who runs it, for "who to ask": that project's managers, or the company's administrators/Managers. */
  owner: 'project' | 'company';
  text: Words;
  /** The code it describes (paths under backend/src). */
  code: string[];
  /** Where to act on it (a page), and the level that may open that page. */
  where?: { label: Words; url: string; level: RuleLevel };
}

const pct = (share: number) => Math.round(share * 100);
const PAUSE_DAYS = Math.round(MAX_PAUSE_MS / 86_400_000);
const P = DEFAULT_POLICY;
const B = defaultBackupSettings(true);
const BACKUP_FREQUENCY_WORDS = { en: 'every hour, every 6 or 12 hours, every day, every week or every month', ar: 'كل ساعة أو كل 6 أو 12 ساعة أو يوميًا أو أسبوعيًا أو شهريًا' };
/** My Priorities' groups in order: the reason codes of each group number. */
const GROUP_ORDER = [...new Set(Object.values(REASON_GROUP))].sort((a, b) => a - b);

const MY_NOTIFICATIONS = { label: { en: 'My settings → Notifications', ar: 'إعداداتي ← الإشعارات' }, url: '/settings#notifications', level: 'everyone' as const };
const COMPANY_NOTIFICATIONS = { label: { en: 'System Settings → Notifications', ar: 'إعدادات النظام ← الإشعارات' }, url: '/admin/settings/notifications', level: 'admin' as const };

export const RULE_GUIDE: readonly RuleEntry[] = [
  {
    id: 'roles',
    title: { en: 'Roles and what each can see', ar: 'الأدوار وما يراه كل دور' },
    keywords: ['role', 'roles', 'access', 'permission', 'permissions', 'employee', 'see', 'what can i do', 'دور', 'أدوار', 'صلاحية', 'صلاحيات', 'موظف', 'وصول'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: 'Everyone has a role on their account: Employee, Manager or Administrator. An employee sees the projects of their own companies that they are on the team of, and the tasks, meetings and chat of those projects. On each project a person is an Owner, a Manager or a Member of its team; the owner, the named manager and the Manager members "run" the project. Your own role and projects: ask "what is my access".',
      ar: 'لكل حساب دور: موظف أو مدير أو مسؤول. يرى الموظف مشاريع شركاته التي هو عضو في فريقها، ومهام تلك المشاريع واجتماعاتها ومحادثاتها. وفي كل مشروع يكون الشخص مالكًا أو مديرًا أو عضوًا في فريقه؛ والمالك والمدير المسمّى والأعضاء بصفة مدير هم من «يديرون» المشروع. لمعرفة دورك ومشاريعك اسأل: «ما صلاحياتي؟».',
    },
    code: ['modules/projects/project-managers.ts', 'modules/projects/project-authz.ts', 'modules/auth/company-manager.ts'],
  },
  {
    id: 'manager-role',
    title: { en: 'The company Manager role', ar: 'دور المدير على مستوى الشركة' },
    keywords: ['manager role', 'company manager', 'manager', 'managers', 'مدير الشركة', 'دور المدير', 'المدير'],
    audience: 'manager',
    owner: 'company',
    text: {
      en: `A Manager (role on the account, not a project's Manager member) runs every project of their own companies: sees all of them, creates and runs projects, assigns anyone, and sees Management, Reports, Workload and KPIs for those companies, and approves room bookings in their companies' buildings. A Manager also builds their companies' management reports and sends them once an administrator has approved them. Users, companies, System Settings, AI, backups, logs, clients and rooms administration stay with administrators ("${COMPANY_MANAGER_WORDS.refused}").`,
      ar: `المدير (دور على الحساب، وليس عضوًا بصفة مدير في مشروع) يدير كل مشاريع شركاته: يراها كلها، وينشئ المشاريع ويديرها، ويُسند المهام لأي شخص، ويرى صفحات الإدارة والتقارير وأعباء العمل ومؤشرات الأداء لتلك الشركات، ويعتمد حجوزات القاعات في مباني شركاته. ويُعدّ أيضًا تقارير الإدارة لشركاته ويرسلها بعد أن يعتمدها مسؤول. أما المستخدمون والشركات وإعدادات النظام والذكاء الاصطناعي والنسخ الاحتياطية والسجلات والعملاء وإدارة القاعات فتبقى للمسؤولين.`,
    },
    code: ['modules/auth/company-manager.ts', 'modules/monthly-reports/management-service.ts'],
  },
  {
    id: 'multi-company',
    title: { en: 'Companies: whose projects you see', ar: 'الشركات: مشاريع من تراها' },
    keywords: ['company', 'companies', 'other company', 'company picker', 'شركة', 'الشركات', 'شركة أخرى'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: 'Several companies share the site. You see only the projects of your own active companies (and people who share one of them); the company picker in the top bar narrows lists to one company. A project whose companies are all archived is shown as archived.',
      ar: 'تتشارك عدة شركات الموقع نفسه. لا ترى إلا مشاريع شركاتك النشطة (والأشخاص الذين يشاركونك إحداها)؛ ويقصر منتقي الشركة في الشريط العلوي القوائم على شركة واحدة. والمشروع الذي أُرشفت كل شركاته يظهر مؤرشفًا.',
    },
    code: ['modules/companies/company-access.ts', 'modules/companies/project-archive.ts'],
  },
  {
    id: 'task-delete',
    title: { en: 'Who can delete a task', ar: 'من يمكنه حذف مهمة' },
    keywords: ['delete', 'deleting', 'remove task', 'delete task', 'series', 'حذف', 'حذف مهمة', 'السلسلة'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `Two things must both be true. First, the person is an administrator or runs the task's project. Second, they created the task, or it is assigned to them alone: "${DELETE_NOT_ALLOWED}" So an administrator can't delete a task someone else created unless it is assigned to that administrator alone. Always give both conditions. For a repeating task: "${DELETE_SERIES_NOT_ALLOWED}" A deleted task goes to the Recycle Bin.`,
      ar: 'يجب أن يتحقق شرطان معًا: الأول أن يكون الشخص مسؤولًا أو ممن يديرون مشروع المهمة، والثاني أن يكون هو من أنشأ المهمة أو الشخص الوحيد المُسندة إليه. فلا يستطيع المسؤول حذف مهمة أنشأها غيره إلا إذا كانت مُسندة إليه وحده. اذكر الشرطين دائمًا. وفي المهمة المتكررة: لا يحذف السلسلة كاملة إلا من أنشأ المهمة المتكررة. وتنتقل المهمة المحذوفة إلى سلة المحذوفات.',
    },
    code: ['modules/tasks/task-delete-rule.ts', 'modules/projects/project-authz.ts'],
  },
  {
    id: 'task-edit',
    title: { en: 'Who can edit a task', ar: 'من يمكنه تعديل مهمة' },
    keywords: ['edit', 'change task', 'update task', 'edit task', 'archived', 'تعديل', 'تعديل مهمة', 'تغيير'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `Anyone who can open a task can edit it (title, dates, status, people, checklist, comments), except: Super Urgent ("${SUPER_URGENT_WORDS.set}"), approval (see approvals), and archived work — "${PROJECT_ARCHIVED_MESSAGE}" / "${TASK_ARCHIVED_MESSAGE}".`,
      ar: 'كل من يستطيع فتح مهمة يستطيع تعديلها (العنوان والتواريخ والحالة والأشخاص وقائمة التحقق والتعليقات)، باستثناء: الأولوية «عاجل جدًا» (لا يضبطها إلا المديرون)، والاعتماد (انظر الاعتمادات)، والعمل المؤرشف — يجب إعادة فتح المشروع المؤرشف أو إلغاء أرشفة المهمة أولًا.',
    },
    code: ['app.ts', 'modules/tasks/task-service.ts', 'modules/companies/archive-guard.ts'],
  },
  {
    id: 'super-urgent',
    title: { en: 'Super Urgent priority', ar: 'أولوية «عاجل جدًا»' },
    keywords: ['super urgent', 'urgent', 'priority', 'sms', 'عاجل جدا', 'عاجل', 'أولوية'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `Super Urgent is the highest priority. Only administrators, company Managers (their companies) and the people who run the task's project can set or remove it ("${SUPER_URGENT_WORDS.set}" / "${SUPER_URGENT_WORDS.remove}"). When the company has SMS alerts on, a Super Urgent task can send a text to the people assigned to it.`,
      ar: '«عاجل جدًا» أعلى أولوية. لا يضبطها أو يزيلها إلا المسؤولون ومديرو الشركة (لشركاتهم) ومن يديرون مشروع المهمة. وإذا كانت تنبيهات الرسائل النصية مفعّلة في الشركة، فقد تُرسل المهمة «عاجل جدًا» رسالة نصية إلى المُسندة إليهم.',
    },
    code: ['modules/tasks/task-service.ts', 'server.ts'],
  },
  {
    id: 'task-move',
    title: { en: 'Moving a task to another project', ar: 'نقل مهمة إلى مشروع آخر' },
    keywords: ['move', 'move task', 'another project', 'transfer', 'نقل', 'نقل مهمة', 'مشروع آخر'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: 'Administrators may move any task. Anyone else must run both the task\'s project and the new one. Tasks move only into open projects (not completed or archived). The task gets the new project\'s next number (its old key still finds it); people not on the new team are added to it or unassigned — the mover chooses.',
      ar: 'يستطيع المسؤولون نقل أي مهمة. أما غيرهم فيجب أن يدير مشروع المهمة والمشروع الجديد كليهما. ولا تُنقل المهام إلا إلى مشاريع مفتوحة (غير مكتملة ولا مؤرشفة). وتأخذ المهمة الرقم التالي في المشروع الجديد (ويظل رقمها القديم يدل عليها)، ومن ليس في الفريق الجديد يُضاف إليه أو يُلغى إسناده — بحسب اختيار من ينقلها.',
    },
    code: ['modules/tasks/task-move-service.ts'],
  },
  {
    id: 'task-dependencies',
    title: { en: 'Earlier tasks (Blocked by): starting a task too early', ar: 'المهام السابقة (معلّقة على): بدء مهمة مبكرًا' },
    keywords: ['blocked by', 'blocks', 'dependency', 'dependencies', 'earlier task', 'waiting on', 'start early', 'start anyway', 'ready to start', 'معلقة على', 'تعتمد على', 'مهمة سابقة', 'بانتظار', 'البدء مبكرا', 'جاهزة للبدء'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `A task can list earlier tasks it is "Blocked by". Starting it means moving it from Backlog, To Do or Blocked into In Progress, Review or Done (on the board, by an edit or by a move to another project). If an earlier task isn't finished, a warning shows ("${START_EARLY_MESSAGE}") with Start anyway or Cancel. A start is never refused; starting anyway is recorded in the task's activity. Moving it into Blocked is not a start. An earlier task is finished when it is Done or archived; one in the Recycle Bin holds nothing back. Cards show "Waiting on" with how many are unfinished. The people assigned get "${READY_TITLE}" each time it becomes ready, when the last one is finished. Earlier tasks you can't open are counted, never named.`,
      ar: 'يمكن أن تذكر المهمة مهامًا سابقة «معلّقة عليها». وبدء المهمة يعني نقلها من «قائمة الانتظار» أو «للتنفيذ» أو «معطّلة» إلى «قيد التنفيذ» أو «المراجعة» أو «منجزة» (على اللوحة أو بالتعديل أو بنقلها إلى مشروع آخر). وإذا لم تنتهِ إحدى المهام السابقة يظهر تحذير مع خياري «ابدأ على أي حال» و«إلغاء». ولا يُرفض البدء أبدًا، ويُسجَّل البدء المبكر في سجل نشاط المهمة. ونقلها إلى «معطّلة» لا يُعد بدءًا. وتُعد المهمة السابقة منتهية إذا كانت منجزة أو مؤرشفة، ولا تعيق المهمةُ الموجودة في سلة المحذوفات شيئًا. وتُظهر البطاقات «بانتظار» مع عدد المهام غير المنتهية. ويتلقى المُسندة إليهم إشعار «جاهزة للبدء» في كل مرة تصبح فيها جاهزة، عند انتهاء آخرها. أما المهام السابقة التي لا يمكنك فتحها فتُعد ولا تُسمّى.',
    },
    code: ['modules/tasks/start-early.ts', 'modules/tasks/ready-to-start.ts', 'modules/tasks/prisma-earlier-tasks.ts'],
  },
  {
    id: 'task-merge',
    title: { en: 'Merging tasks', ar: 'دمج المهام' },
    keywords: ['merge', 'merging', 'duplicate tasks', 'combine', 'دمج', 'دمج المهام'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `Administrators and the people who run every project involved can merge ${MIN_MERGE_TASKS} to ${MAX_MERGE_TASKS} tasks into one main task; it can be undone later.`,
      ar: `يستطيع المسؤولون ومن يديرون كل المشاريع المعنية دمج ما بين ${MIN_MERGE_TASKS} و${MAX_MERGE_TASKS} مهام في مهمة رئيسية واحدة، ويمكن التراجع عن الدمج لاحقًا.`,
    },
    code: ['modules/task-merge/merge-service.ts', 'modules/task-merge/merge-rules.ts'],
  },
  {
    id: 'approvals',
    title: { en: 'Task approvals', ar: 'اعتماد المهام' },
    keywords: ['approve', 'approval', 'approvals', 'waiting for approval', 'review', 'send back', 'needs approval', 'اعتماد', 'موافقة', 'بانتظار الاعتماد', 'مراجعة'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `Some tasks need approval. The approvers are administrators and the people who run the task's project. When anyone else finishes such a task it does not become Done: it waits in the project's first Review column, is never counted as overdue while it waits, and an approver approves it or sends it back with a reason. Only an approver can switch approval off.`,
      ar: 'بعض المهام تحتاج إلى اعتماد. والمعتمدون هم المسؤولون ومن يديرون مشروع المهمة. وإذا أنهى غيرهم مهمة كهذه فلا تصبح منجزة، بل تنتظر في أول عمود مراجعة في المشروع، ولا تُحسب متأخرة ما دامت تنتظر، ثم يعتمدها أحد المعتمدين أو يعيدها مع ذكر السبب. ولا يُلغي شرط الاعتماد إلا معتمِد.',
    },
    code: ['modules/tasks/task-approval.ts', 'modules/tasks/task-service.ts'],
  },
  {
    id: 'overdue',
    title: { en: 'When a task is overdue', ar: 'متى تكون المهمة متأخرة' },
    keywords: ['overdue', 'late', 'due date', 'why overdue', 'متأخرة', 'تأخير', 'تاريخ الاستحقاق'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: 'A task is overdue when it is not done, its due day (in the company time zone) is before today, and it is not waiting for approval. An archived task is never overdue.',
      ar: 'تكون المهمة متأخرة إذا لم تُنجز، وكان يوم استحقاقها (بتوقيت الشركة) قبل اليوم، ولم تكن بانتظار الاعتماد. والمهمة المؤرشفة لا تكون متأخرة أبدًا.',
    },
    code: ['modules/tasks/task-status.ts'],
  },
  {
    id: 'recurring',
    title: { en: 'Repeating tasks', ar: 'المهام المتكررة' },
    keywords: ['repeat', 'repeating', 'recurring', 'recurrence', 'next copy', 'why was this task created', 'تكرار', 'متكررة', 'النسخة التالية'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: 'A repeating task makes its next copy from the newest copy: when that copy is moved to Done (or on its schedule), the next one is created with the same people and settings, and you are told. Each copy is a task of its own; only the series\' creator can delete the whole series.',
      ar: 'تصنع المهمة المتكررة نسختها التالية من أحدث نسخة: فعند نقل تلك النسخة إلى «منجزة» (أو بحسب جدولها) تُنشأ النسخة التالية بالأشخاص والإعدادات نفسها، ويصلك إشعار بذلك. كل نسخة مهمة مستقلة، ولا يحذف السلسلة كاملة إلا من أنشأها.',
    },
    code: ['modules/tasks/recurrence-service.ts', 'modules/tasks/task-delete-rule.ts'],
  },
  {
    id: 'board',
    title: { en: 'What is on the Board', ar: 'ما يظهر على اللوحة' },
    keywords: ['board', 'kanban', 'not on the board', 'column', 'carry forward', 'missing', 'hidden', 'لوحة', 'كانبان', 'عمود', 'لا تظهر', 'ترحيل'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `The Board shows each task on its board day, in its column. Open tasks (${DEFAULT_CARRY_STATUSES.join(', ')}) are carried forward to today's board every night while carry-forward is on (for the company and the project); a Done task stays on the day it was finished. Columns switched off in Manage columns are not shown, and archived tasks are not on the Board.`,
      ar: 'تعرض اللوحة كل مهمة في يومها على اللوحة وفي عمودها. وتُرحَّل المهام المفتوحة إلى لوحة اليوم كل ليلة ما دام الترحيل مفعّلًا (للشركة وللمشروع)، وتبقى المهمة المنجزة في يوم إنجازها. ولا تظهر الأعمدة المعطّلة في «إدارة الأعمدة»، ولا تظهر المهام المؤرشفة على اللوحة.',
    },
    code: ['modules/tasks/board-date.ts', 'modules/tasks/carry-forward-service.ts'],
  },
  {
    id: 'my-priorities',
    title: { en: 'My Priorities Today: the order', ar: 'أولوياتي اليوم: الترتيب' },
    keywords: ['priorities', 'my priorities', 'first', 'order', 'dashboard', 'why first', 'أولوياتي', 'الأولويات', 'الترتيب', 'لوحة المعلومات'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: `My Priorities Today lists your own open work and orders it in ${GROUP_ORDER.length} groups, most urgent first. The groups: 1 overdue · 2 waiting for your approval · 3 blocks other tasks · 4 due today · 5 urgent · 6 (people who run projects) overdue 3+ days or blocked in your projects · 7 (people who run projects) no one assigned · 8 blocked · 9 due in the next 3 days. A row shows its strongest reason.`,
      ar: `تعرض «أولوياتي اليوم» عملك المفتوح مرتّبًا في ${GROUP_ORDER.length} مجموعات، الأكثر إلحاحًا أولًا: 1 متأخرة · 2 بانتظار اعتمادك · 3 تعطّل مهامّ أخرى · 4 مستحقة اليوم · 5 عاجلة · 6 (لمن يدير مشاريع) متأخرة 3 أيام فأكثر أو معطّلة في مشاريعك · 7 (لمن يدير مشاريع) بلا مُسند إليه · 8 معطّلة · 9 مستحقة خلال 3 أيام. ويظهر بجانب كل سطر أقوى أسبابه.`,
    },
    code: ['modules/dashboard/priorities.ts'],
  },
  {
    id: 'project-health',
    title: { en: 'Project health (red, amber, green)', ar: 'صحة المشروع (أحمر، كهرماني، أخضر)' },
    keywords: ['health', 'red', 'amber', 'green', 'rag', 'project red', 'at risk', 'صحة المشروع', 'أحمر', 'كهرماني', 'أخضر', 'مخاطر'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `One fixed rule. Red: a milestone overdue; done ${FAR_BEHIND_POINTS}+ points behind the share of time used; late tasks at least ${pct(RED_LATE_SHARE)}% of the open ones with ${RED_LATE_MIN}+ late; ${BLOCKED_RED}+ tasks blocked over ${BLOCKED_OVER_DAYS} days; or ${RED_MISSING_CHECKS}+ missing checks. Amber: ${BEHIND_POINTS}+ points behind; any late task; any task blocked over ${BLOCKED_OVER_DAYS} days; a milestone at risk; one person holding ${WORKLOAD_MIN}+ open tasks and ${pct(WORKLOAD_SHARE)}%+ of the open work; any missing check; or no activity for ${NO_ACTIVITY_DAYS} days. Green: none of these.`,
      ar: `قاعدة واحدة ثابتة. أحمر: معلم متأخر؛ أو نسبة الإنجاز متأخرة ${FAR_BEHIND_POINTS} نقطة فأكثر عن نسبة الوقت المنقضي؛ أو المهام المتأخرة ${pct(RED_LATE_SHARE)}% فأكثر من المفتوحة مع ${RED_LATE_MIN} متأخرة فأكثر؛ أو ${BLOCKED_RED} مهام فأكثر معطّلة لأكثر من ${BLOCKED_OVER_DAYS} أيام؛ أو ${RED_MISSING_CHECKS} فحوصات فائتة فأكثر. كهرماني: تأخر ${BEHIND_POINTS} نقطة فأكثر؛ أو أي مهمة متأخرة؛ أو أي مهمة معطّلة لأكثر من ${BLOCKED_OVER_DAYS} أيام؛ أو معلم معرّض للخطر؛ أو شخص واحد يحمل ${WORKLOAD_MIN} مهام مفتوحة فأكثر و${pct(WORKLOAD_SHARE)}% فأكثر من العمل المفتوح؛ أو فحص فائت؛ أو لا نشاط منذ ${NO_ACTIVITY_DAYS} يومًا. أخضر: لا شيء مما سبق.`,
    },
    code: ['modules/management/management-rules.ts', 'modules/project-health/health-facts.ts'],
  },
  {
    id: 'notifications',
    title: { en: 'Notifications: bell, push and email', ar: 'الإشعارات: الجرس والتنبيه والبريد' },
    keywords: ['notification', 'notifications', 'notice', 'bell', 'push', 'email', 'why did i get', 'reminder', 'إشعار', 'إشعارات', 'الجرس', 'تنبيه', 'بريد', 'لماذا وصلني', 'تذكير'],
    audience: 'everyone',
    owner: 'company',
    where: MY_NOTIFICATIONS,
    text: {
      en: `Each kind of notice (${POLICY_KINDS.length} kinds: assigned, due soon, overdue, mentions, comments, meetings and more) has three channels: the bell, the phone push (a copy of the bell) and email. Your company sets the defaults; you change your own in My settings → Notifications. A kind your company marks required keeps its bell and push on for everyone. Reminders before and after the due day follow the task's reminder schedule.`,
      ar: `لكل نوع من الإشعارات (${POLICY_KINDS.length} نوعًا: الإسناد، وقرب الاستحقاق، والتأخر، والإشارات، والتعليقات، والاجتماعات وغيرها) ثلاث قنوات: الجرس، والتنبيه على الهاتف (نسخة من الجرس)، والبريد الإلكتروني. تضبط شركتك الإعدادات الافتراضية، وتغيّر أنت إعداداتك من «إعداداتي ← الإشعارات». والنوع الذي تجعله شركتك إلزاميًا يبقى جرسه وتنبيهه مفعّلين للجميع. وتتبع التذكيرات قبل يوم الاستحقاق وبعده جدول تذكير المهمة.`,
    },
    code: ['modules/notify-policy/policy.ts'],
  },
  {
    id: 'quiet-hours',
    title: { en: 'Quiet hours and Pause', ar: 'ساعات الهدوء والإيقاف المؤقت' },
    keywords: ['quiet hours', 'quiet', 'pause', 'do not disturb', 'night', 'held', 'ساعات الهدوء', 'هدوء', 'إيقاف مؤقت', 'لا تزعج'],
    audience: 'everyone',
    owner: 'company',
    where: MY_NOTIFICATIONS,
    text: {
      en: `During quiet hours (by default outside your company's working hours and on days off; or your own hours) the bell still fills, but pushes and emails wait until the quiet hours end and then come as one bundle. Meeting reminders and @mentions come through quiet hours unless you turn that off. Pause (up to ${PAUSE_DAYS} days) stops the push and email of everything that is not required; a required notice waits until the pause ends. Answers from MICO AI are never held.`,
      ar: `في ساعات الهدوء (افتراضيًا خارج ساعات عمل شركتك وفي أيام العطلة، أو ساعاتك الخاصة) يستمر وصول الإشعارات إلى الجرس، أما التنبيهات والرسائل البريدية فتنتظر حتى تنتهي ساعات الهدوء ثم تصل مجمّعة. وتصل تذكيرات الاجتماعات والإشارات (@) خلال ساعات الهدوء ما لم توقف ذلك. ويوقف «الإيقاف المؤقت» (حتى ${PAUSE_DAYS} يومًا) تنبيهات ورسائل كل ما ليس إلزاميًا، وينتظر الإشعار الإلزامي حتى ينتهي الإيقاف. ولا تُؤجَّل إجابات MICO AI أبدًا.`,
    },
    code: ['modules/notify-policy/delivery.ts', 'modules/notify-policy/person-prefs.ts'],
  },
  {
    id: 'escalation',
    title: { en: 'Escalations and reminders to managers', ar: 'التصعيد والتذكيرات للمديرين' },
    keywords: ['escalation', 'escalate', 'inactivity', 'approval waiting', 'reminders to managers', 'تصعيد', 'خمول', 'اعتماد متأخر'],
    audience: 'project_manager',
    owner: 'company',
    text: {
      en: `Overdue tasks escalate: step 1 to whoever runs the project after a number of working days (default ${P.escalation.step1Days}), step 2 to administrators or chosen people after more days (default ${P.escalation.step2Days}). Approvals waiting: the approver after ${P.approvals.step1Days} working days, then step 2 after ${P.approvals.step2Days}. Started tasks with no activity: the assignees after ${P.inactivity.assigneeDays} working days, the project's managers after ${P.inactivity.managerDays}. Your company may have changed these numbers.`,
      ar: `تُصعَّد المهام المتأخرة: الخطوة 1 إلى من يدير المشروع بعد عدد من أيام العمل (افتراضيًا ${P.escalation.step1Days})، والخطوة 2 إلى المسؤولين أو أشخاص محددين بعد أيام أخرى (افتراضيًا ${P.escalation.step2Days}). والاعتمادات المنتظرة: إلى المعتمِد بعد ${P.approvals.step1Days} أيام عمل، ثم الخطوة 2 بعد ${P.approvals.step2Days}. والمهام التي بدأت بلا نشاط: إلى المُسندة إليهم بعد ${P.inactivity.assigneeDays} أيام عمل، وإلى مديري المشروع بعد ${P.inactivity.managerDays}. وقد تكون شركتك غيّرت هذه الأرقام.`,
    },
    code: ['modules/notify-policy/policy.ts', 'modules/notify-policy/planner.ts'],
  },
  {
    id: 'notification-company-rules',
    title: { en: 'Company notification rules (setup)', ar: 'قواعد إشعارات الشركة (الإعداد)' },
    keywords: ['company notification settings', 'notification rules', 'required notices', 'reminder schedule', 'holidays', 'قواعد الإشعارات', 'إعدادات الإشعارات للشركة', 'الإجازات'],
    audience: 'admin',
    owner: 'company',
    where: COMPANY_NOTIFICATIONS,
    text: {
      en: `Administrators set each company's notification rules in System Settings → Notifications. They choose which reminders are sent and which kinds are required (default: ${P.required.join(', ')}). They also set the escalation and inactivity days, the company quiet hours, each kind's channel defaults, reminder schedules, working days and holidays. "Preview for a person" shows what someone would get in the coming week.`,
      ar: 'يضبط المسؤولون قواعد إشعارات كل شركة من «إعدادات النظام ← الإشعارات»: أي التذكيرات تُرسل، وأي الأنواع إلزامية، وأيام التصعيد والخمول، وساعات الهدوء للشركة، والقنوات الافتراضية لكل نوع، وجداول التذكير، وأيام العمل والعطلات. وتعرض «معاينة لشخص» ما سيصله خلال الأسبوع القادم.',
    },
    code: ['modules/notify-policy/policy-routes.ts', 'modules/notify-policy/policy.ts'],
  },
  {
    id: 'automatic-rules',
    title: { en: 'Automatic rules', ar: 'القواعد التلقائية' },
    keywords: ['automatic rule', 'automatic rules', 'automation', 'rule', 'why was this changed', 'changed by itself', 'القواعد التلقائية', 'قاعدة تلقائية', 'أتمتة', 'تغيرت وحدها'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: 'Your company can have automatic rules: when something happens to a task (or on a schedule), a rule may change it (priority, status, dates, people, tags), add a comment or checklist, create a follow-up task, or notify people. A change or notice made by a rule says "Automatic rule" in the task\'s history. Rules are set by administrators and company Managers.',
      ar: 'قد تكون لدى شركتك قواعد تلقائية: عند حدوث أمر ما لمهمة (أو وفق جدول) قد تغيّرها القاعدة (الأولوية أو الحالة أو التواريخ أو الأشخاص أو الوسوم)، أو تضيف تعليقًا أو قائمة تحقق، أو تنشئ مهمة متابعة، أو ترسل إشعارًا. ويظهر في سجل المهمة أن التغيير أو الإشعار جاء من «قاعدة تلقائية». ويضع القواعدَ المسؤولون ومديرو الشركة.',
    },
    code: ['modules/automation/rule-engine.ts', 'modules/automation/rule-routes.ts'],
  },
  {
    id: 'automatic-rules-setup',
    title: { en: 'Automatic rules: how they are set up', ar: 'القواعد التلقائية: طريقة إعدادها' },
    keywords: ['rule setup', 'create rule', 'rule details', 'trigger', 'conditions', 'actions', 'reach', 'إعداد القاعدة', 'المحفز', 'الشروط', 'الإجراءات'],
    audience: 'manager',
    owner: 'company',
    where: { label: { en: 'System Settings → Automatic rules', ar: 'إعدادات النظام ← القواعد التلقائية' }, url: '/admin/settings/rules', level: 'manager' },
    text: {
      en: `A rule has a trigger (an event on a task, or a time trigger such as overdue or a schedule), conditions (projects, priority, status, tags, fields…) and up to ${MAX_ACTIONS} actions, run in order; a company has at most ${MAX_RULES_PER_COMPANY} rules, run in their list order. It applies to the whole company or chosen projects; its reach ("applies to N projects, may notify N people") is shown before it is switched on. Administrators manage every company's rules, Managers their own companies'. Each run is kept in the rule's history.`,
      ar: `للقاعدة محفّز (حدث على مهمة، أو محفّز زمني مثل التأخر أو جدول)، وشروط (المشاريع والأولوية والحالة والوسوم والحقول…)، وما يصل إلى ${MAX_ACTIONS} إجراءات تُنفَّذ بالترتيب؛ وللشركة ${MAX_RULES_PER_COMPANY} قاعدة على الأكثر تعمل بترتيب قائمتها. وتنطبق على الشركة كلها أو على مشاريع مختارة، ويُعرض نطاقها («تنطبق على N مشروعًا، وقد تُشعر N شخصًا») قبل تفعيلها. ويدير المسؤولون قواعد كل الشركات، والمديرون قواعد شركاتهم. وتُحفظ كل مرة تعمل فيها القاعدة في سجلها.`,
    },
    code: ['modules/automation/rule-definition.ts', 'modules/automation/rule-service.ts', 'modules/automation/rule-reach.ts'],
  },
  {
    id: 'sms-alerts',
    title: { en: 'Text messages (SMS)', ar: 'الرسائل النصية (SMS)' },
    keywords: ['sms', 'text message', 'text', 'why did i get a text', 'phone', 'whatsapp', 'رسالة نصية', 'رسائل نصية', 'واتساب', 'هاتف'],
    audience: 'everyone',
    owner: 'company',
    where: MY_NOTIFICATIONS,
    text: {
      en: `When your company has SMS on and you have a phone number and your own SMS switch on, MICO360 Tasks may text you about Super Urgent tasks assigned to you (${TASK_SMS_KINDS.length} moments: assigned, became Super Urgent, before the due time, overdue). Each of these only if the company switched it on: meetings starting soon, sign-in codes, approvals waiting, overdue Urgent tasks, system alerts (administrators) and automatic rules. Texts wait during your quiet hours and Pause. You can switch each kind off in My settings.`,
      ar: `إذا كانت الرسائل النصية مفعّلة في شركتك ولديك رقم هاتف ومفتاح الرسائل النصية لديك مفعّل، فقد يراسلك MICO360 Tasks بشأن المهام «عاجل جدًا» المُسندة إليك (${TASK_SMS_KINDS.length} مناسبات: الإسناد، والتحول إلى «عاجل جدًا»، وقبل موعد الاستحقاق، والتأخر). وكلٌّ مما يلي فقط إذا فعّلته الشركة: اجتماعات توشك أن تبدأ، ورموز تسجيل الدخول، واعتمادات منتظرة، ومهام عاجلة متأخرة، وتنبيهات النظام (للمسؤولين)، والقواعد التلقائية. وتنتظر الرسائل خلال ساعات الهدوء والإيقاف المؤقت، ويمكنك إيقاف كل نوع من «إعداداتي».`,
    },
    code: ['modules/sms/sms-text.ts', 'modules/sms/sms-kinds.ts', 'modules/sms/sms-plan.ts'],
  },
  {
    id: 'sms-gateway',
    title: { en: 'SMS gateway setup', ar: 'إعداد بوابة الرسائل النصية' },
    keywords: ['sms gateway', 'gateway', 'sms setup', 'sms settings', 'allowed countries', 'sms log', 'بوابة الرسائل', 'إعداد الرسائل النصية', 'سجل الرسائل'],
    audience: 'admin',
    owner: 'company',
    where: { label: { en: 'System Settings → SMS', ar: 'إعدادات النظام ← الرسائل النصية' }, url: '/admin/settings/sms', level: 'admin' },
    text: {
      en: `Administrators connect the SMS gateways (an Android SMS gateway, with a backup), choose the allowed countries, switch each kind of text on or off ("What sends an SMS": ${EXTRA_SMS_KINDS.length} kinds beside the Super Urgent alerts), and read the SMS log and usage in System Settings → SMS.`,
      ar: 'يربط المسؤولون بوابات الرسائل النصية (بوابة رسائل على أندرويد مع بوابة احتياطية)، ويختارون الدول المسموح بها، ويفعّلون كل نوع من الرسائل أو يوقفونه («ما الذي يرسل رسالة نصية»)، ويطّلعون على سجل الرسائل واستهلاكها من «إعدادات النظام ← الرسائل النصية».',
    },
    code: ['modules/sms/sms-routes.ts', 'modules/sms/sms-gateways.ts', 'modules/sms/sms-kinds.ts'],
  },
  {
    id: 'ai-settings',
    title: { en: 'AI settings', ar: 'إعدادات الذكاء الاصطناعي' },
    keywords: ['ai settings', 'ai management', 'ai provider', 'model', 'ai features', 'ai limit', 'إعدادات الذكاء الاصطناعي', 'مزود الذكاء الاصطناعي', 'النموذج', 'ميزات الذكاء الاصطناعي'],
    audience: 'admin',
    owner: 'company',
    where: { label: { en: 'AI Management', ar: 'إدارة الذكاء الاصطناعي' }, url: '/admin/ai', level: 'admin' },
    text: {
      en: 'Administrators choose the AI provider and models, switch each AI feature on or off, and set each person\'s request limits in AI Management. They can also choose a different model for short answers, for minutes and reports and for MICO AI, see how much each feature is used, read the ratings people gave (without names) and run the quality check. MICO AI answers with the same access as the person asking.',
      ar: 'يختار المسؤولون مزوّد الذكاء الاصطناعي ونماذجه، ويفعّلون كل ميزة أو يوقفونها، ويحددون حدود الطلبات لكل شخص من «إدارة الذكاء الاصطناعي». ويجيب MICO AI بصلاحيات الشخص الذي يسأل نفسها.',
    },
    code: ['modules/ai/ai-config-routes.ts'],
  },
  {
    id: 'meetings',
    title: { en: 'Who can see and change a meeting', ar: 'من يرى الاجتماع ومن يعدّله' },
    keywords: ['meeting', 'meetings', 'co-organizer', 'edit meeting', 'minutes', 'mom', 'اجتماع', 'الاجتماعات', 'منظم مشارك', 'المحضر'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: 'A meeting is seen by its organizer, its creator, the people invited, and (a project meeting) that project\'s team. The organizer, co-organizers, the creator, the project\'s managers and administrators run it: delete or cancel, invitations, people, send minutes, approve the final minutes. Invited employees who have not declined can also edit its details, agenda, action items, notes and the minutes draft.',
      ar: 'يرى الاجتماعَ منظّمُه ومنشئه والمدعوون إليه، وفريق المشروع إن كان اجتماع مشروع. ويديره المنظّم والمنظّمون المشاركون والمنشئ ومديرو المشروع والمسؤولون: الحذف أو الإلغاء، والدعوات، والأشخاص، وإرسال المحضر، واعتماد المحضر النهائي. ويستطيع الموظفون المدعوون الذين لم يعتذروا تعديل تفاصيله وجدول أعماله وبنود العمل والملاحظات ومسودة المحضر.',
    },
    code: ['modules/meetings/meeting-access.ts'],
  },
  {
    id: 'rooms',
    title: { en: 'Meeting rooms and bookings', ar: 'قاعات الاجتماعات والحجوزات' },
    keywords: ['room', 'rooms', 'booking', 'book a room', 'room approval', 'door screen', 'قاعة', 'القاعات', 'حجز', 'حجز قاعة', 'اعتماد الحجز'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: 'Rooms are booked from a meeting or the Rooms page. A room may allow only some roles to book it, and may need approval: administrators and the company Managers of the room\'s building approve bookings. Rooms and door screens are set up by administrators.',
      ar: 'تُحجز القاعات من الاجتماع أو من صفحة القاعات. وقد تسمح القاعة لأدوار معينة فقط بحجزها، وقد يحتاج الحجز إلى اعتماد: يعتمد الحجوزاتِ المسؤولون ومديرو الشركة لمبنى القاعة. ويُعدّ المسؤولون القاعات وشاشات الأبواب.',
    },
    code: ['modules/rooms/room-routes.ts'],
  },
  {
    // Calendar integration (18 Dec 2026).
    id: 'calendar-events',
    title: { en: 'Important events and other calendars on the Calendar', ar: 'الأحداث المهمة والتقويمات الأخرى في التقويم' },
    keywords: ['calendar', 'event', 'important event', 'site visit', 'audit', 'deadline', 'google calendar', 'outlook', 'ical', 'تقويم', 'حدث', 'الأحداث المهمة', 'زيارة موقع', 'تدقيق'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `A project's important events are added, changed and deleted by whoever runs that project, the company's Managers and administrators; a company-wide event by that company's administrators and Managers. Everyone in the project or company sees them. Each person may add up to ${MAX_LINKS_PER_PERSON} of their own Google or Outlook calendars in My settings; those events are seen only by that person.`,
      ar: `يضيف أحداث المشروع المهمة ويعدّلها ويحذفها من يدير المشروع ومديرو الشركة والمسؤولون، ويضيف أحداث الشركة كلها مسؤولو تلك الشركة ومديروها. ويراها كل من في المشروع أو الشركة. ويمكن لكل شخص إضافة ${MAX_LINKS_PER_PERSON} من تقويمات Google أو Outlook الخاصة به في إعداداتي، ولا يرى أحداثها إلا هو.`,
    },
    code: ['modules/calendar/calendar-events.ts', 'modules/calendar-links/calendar-link-service.ts'],
    where: { label: { en: 'My settings → Calendar & time', ar: 'إعداداتي ← التقويم والوقت' }, url: '/settings#calendar-links', level: 'everyone' },
  },
  {
    id: 'client-view',
    title: { en: 'What clients see', ar: 'ما يراه العملاء' },
    keywords: ['client', 'clients', 'client view', 'client portal', 'client visible', 'عميل', 'العملاء', 'بوابة العملاء'],
    audience: 'project_manager',
    owner: 'project',
    text: {
      en: 'Client accounts use a separate Client portal and see only the projects, modules and actions they were given. A task is shown to a project\'s clients only when it is marked client-visible (and its description only when that is ticked too). Client accounts are created by administrators.',
      ar: 'تستخدم حسابات العملاء بوابة عملاء منفصلة، ولا ترى إلا المشاريع والأقسام والإجراءات الممنوحة لها. ولا تظهر المهمة لعملاء المشروع إلا إذا وُسمت بأنها مرئية للعميل (ولا يظهر وصفها إلا إذا حُدد ذلك أيضًا). ويُنشئ المسؤولون حسابات العملاء.',
    },
    code: ['modules/client-view/client-view-routes.ts', 'modules/clients/client-kind.ts'],
  },
  {
    // 21 Dec 2026 (owner: "update the MICO AI also with the latest modification"): the features of 1.47–1.51.
    id: 'monthly-reports',
    title: { en: 'Monthly reports: writing and reviewing one', ar: 'التقارير الشهرية: الكتابة والمراجعة' },
    keywords: ['monthly report', 'monthly reports', 'fill report', 'fill in report', 'submit report', 'review report', 'project report', 'department report', 'التقرير الشهري', 'التقارير الشهرية', 'تعبئة التقرير', 'تقديم التقرير', 'مراجعة التقرير'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: `Find yours under Monthly reports → To fill in, or on the project's Reports tab. A report is seen only by its writers, its reviewers and administrators. It opens on its opening day each month. Its writers fill it in, save as they go and submit it; until a review starts they can recall it. A reviewer comments on it, returns it with a reason, or approves it. It can be approved only from day 2 of the next month, and nobody approves a report they submitted themselves. Only an administrator reopens an approved report. Reminders go to the writers before the due day and when it is late, and to reviewers after ${REVIEW_WAIT_WORKING_DAYS} working days of waiting.`,
      ar: `تجد تقاريرك في «التقارير الشهرية» ← «للتعبئة»، أو في تبويب «التقارير» داخل المشروع. لا يرى التقرير إلا كُتّابه ومراجعوه والمسؤولون. ويُفتح في يوم فتحه من كل شهر. يعبئه كُتّابه ويحفظونه أثناء العمل ثم يقدّمونه، ويمكنهم سحبه ما لم تبدأ المراجعة. ويعلّق المراجع عليه أو يعيده مع ذكر السبب أو يعتمده. ولا يُعتمد إلا ابتداءً من اليوم الثاني من الشهر التالي، ولا يعتمد أحد تقريرًا قدّمه بنفسه. ولا يعيد فتح التقرير المعتمد إلا مسؤول. وتصل التذكيرات إلى الكُتّاب قبل موعد التسليم وعند التأخر، وإلى المراجعين بعد ${REVIEW_WAIT_WORKING_DAYS} أيام عمل من الانتظار.`,
    },
    code: ['modules/monthly-reports/status-rules.ts', 'modules/monthly-reports/cycle-rules.ts', 'modules/monthly-reports/report-service.ts'],
    where: { label: { en: 'Monthly reports', ar: 'التقارير الشهرية' }, url: '/monthly-reports', level: 'everyone' },
  },
  {
    id: 'monthly-reports-setup',
    title: { en: 'Setting up monthly reports and the management report', ar: 'إعداد التقارير الشهرية وتقرير الإدارة' },
    keywords: ['monthly reports setup', 'report template', 'templates', 'matrix', 'assignment', 'assign report', 'management report', 'consolidated report', 'distribution', 'إعداد التقارير', 'قالب التقرير', 'مصفوفة', 'تعيين التقرير', 'تقرير الإدارة', 'التوزيع'],
    audience: 'admin',
    owner: 'company',
    text: {
      en: `First a template (import a ready-made one, or make your own; fields can be a table or a matrix), then an assignment: which projects or departments, who writes, who reviews, the first month, the opening and due days. If the opening day has already come, the report opens as soon as the assignment is saved, with a Fill in button on it. Changing a template makes a new version; reports already written keep theirs. Each company's consolidated management report is built from the approved reports, by default on day ${DEFAULT_SCOPE_SETTINGS.consolidationDay} of the next month. An administrator approves it before it is sent, and automatic sending is off until someone turns it on.`,
      ar: `أولًا القالب (استورد قالبًا جاهزًا أو أنشئ قالبك؛ ويمكن أن يكون الحقل جدولًا أو مصفوفة)، ثم التعيين: أي مشاريع أو أقسام، ومن يكتب، ومن يراجع، والشهر الأول، ويوما الفتح والتسليم. وإذا كان يوم الفتح قد حلّ، يُفتح التقرير فور حفظ التعيين ويظهر عليه زر «تعبئة». ويُنشئ تعديل القالب إصدارًا جديدًا، وتحتفظ التقارير المكتوبة بإصدارها. ويُبنى تقرير الإدارة الموحد لكل شركة من التقارير المعتمدة، افتراضيًا في اليوم ${DEFAULT_SCOPE_SETTINGS.consolidationDay} من الشهر التالي. ويعتمده مسؤول قبل إرساله، والإرسال التلقائي متوقف حتى يشغّله أحد.`,
    },
    code: ['modules/monthly-reports/setup-service.ts', 'modules/monthly-reports/management-service.ts', 'modules/monthly-reports/ready-templates.ts'],
    where: { label: { en: 'Admin → Monthly reports setup', ar: 'الإدارة ← إعداد التقارير الشهرية' }, url: '/admin/monthly-reports', level: 'admin' },
  },
  {
    id: 'management-reports',
    title: { en: 'Management reports: who builds, approves and sends them', ar: 'تقارير الإدارة: من يُعدّها ويعتمدها ويرسلها' },
    keywords: ['management report', 'management reports', 'build management report', 'send management report', 'approve management report', 'ask for approval', 'consolidated report', 'تقرير الإدارة', 'تقارير الإدارة', 'إعداد تقرير الإدارة', 'إرسال تقرير الإدارة', 'طلب الاعتماد'],
    audience: 'manager',
    owner: 'company',
    text: {
      en: 'A company Manager can build the management report of each of their own active companies, read its draft, edit the summary and notes, and send it once it is approved. Only an administrator approves: the Manager presses Ask for approval (once for each version), the administrators are told, and the Manager is told when it is approved. Building it again makes a new version, which needs its own approval. The "All companies" report, the templates, and the settings (who receives it, automatic sending) stay with administrators. Once approved, it can be read by the people on its distribution list.',
      ar: 'يستطيع مدير الشركة إعداد تقرير الإدارة لكل شركة نشطة من شركاته، وقراءة مسودته، وتعديل الملخص والملاحظات، وإرساله بعد اعتماده. ولا يعتمده إلا مسؤول: يضغط المدير «طلب الاعتماد» (مرة واحدة لكل إصدار)، فيصل إشعار إلى المسؤولين، ثم يصل إشعار إلى المدير عند الاعتماد. وإعداد التقرير من جديد يُنشئ إصدارًا جديدًا يحتاج إلى اعتماده. أما تقرير «كل الشركات» والقوالب والإعدادات (من يستلمه والإرسال التلقائي) فتبقى للمسؤولين. وبعد الاعتماد يستطيع قراءته من هم في قائمة توزيعه.',
    },
    code: ['modules/monthly-reports/management-service.ts', 'modules/auth/company-manager.ts'],
    where: { label: { en: 'Management reports', ar: 'تقارير الإدارة' }, url: '/management-reports', level: 'manager' },
  },
  {
    id: 'departments',
    title: { en: 'Departments', ar: 'الأقسام' },
    keywords: ['department', 'departments', 'head', 'heads', 'department head', 'قسم', 'الأقسام', 'رئيس القسم'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: 'A department is either shared by all companies or belongs to one company. Administrators manage every department; a company Manager manages the departments of their own companies. All staff can see departments, but a department never opens anything new: its page shows only the people and projects you can already see. Heads are shown for information and get no extra rights. A person has one department; a project can have several.',
      ar: 'القسم إما مشترك بين كل الشركات أو خاص بشركة واحدة. يدير المسؤولون كل الأقسام، ويدير مدير الشركة أقسام شركاته. ويرى جميع الموظفين الأقسام، لكن القسم لا يمنح أي وصول جديد: لا تعرض صفحته إلا الأشخاص والمشاريع التي يمكنك رؤيتها أصلًا. ويظهر رؤساء الأقسام للعلم فقط، ولا يحصلون على صلاحيات إضافية. ولكل شخص قسم واحد، وقد يكون للمشروع عدة أقسام.',
    },
    code: ['modules/departments/department-service.ts', 'modules/departments/department-rules.ts'],
    where: { label: { en: 'Departments', ar: 'الأقسام' }, url: '/departments', level: 'everyone' },
  },
  {
    id: 'birthdays',
    title: { en: 'Birthdays: who is told', ar: 'أعياد الميلاد: من يُبلَّغ' },
    keywords: ['birthday', 'birthdays', 'greeting', 'let colleagues know', 'عيد ميلاد', 'أعياد الميلاد', 'تهنئة'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: `From ${BIRTHDAY_HOUR}:00 company time on the day, the person gets a greeting, and others get one notice listing that day's birthdays. Told are the person's close circle (who they report to, their department, their project teammates) and, unless the company chose "Close circle only", the whole company. Your birthday is shared only while "Let colleagues know" is on in your profile, and the year is never shown to colleagues.`,
      ar: `ابتداءً من الساعة ${BIRTHDAY_HOUR}:00 بتوقيت الشركة في يوم الميلاد، تصل التهنئة إلى صاحبه، ويصل إلى الآخرين إشعار واحد بأسماء أصحاب أعياد الميلاد في ذلك اليوم. ويُبلَّغ المقربون منه في العمل (من يتبعه إداريًا وقسمه وزملاؤه في المشاريع)، والشركة كلها ما لم تختر «المقرّبون فقط». ولا يُشارَك عيد ميلادك إلا إذا كان خيار «إعلام الزملاء» مفعّلًا في ملفك، ولا تظهر سنة الميلاد للزملاء أبدًا.`,
    },
    code: ['modules/birthdays/birthday-sweep.ts', 'modules/birthdays/birthday-rules.ts'],
    where: { label: { en: 'Today’s birthdays', ar: 'أعياد ميلاد اليوم' }, url: '/birthdays', level: 'everyone' },
  },
  {
    id: 'profile-setup',
    title: { en: 'Completing your profile', ar: 'استكمال ملفك الشخصي' },
    keywords: ['complete profile', 'complete your profile', 'profile reminder', 'mobile number', 'profile photo', 'designation', 'job title', 'استكمال الملف', 'الملف الشخصي', 'رقم الجوال', 'المسمى الوظيفي'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: `You are asked for your mobile number, photo and birthday, and your designation if it is empty. It never blocks anything: you can close the window and carry on. While something is missing you get a reminder in the bell ${FIRST_AFTER_DAYS} days after you start and then every ${EVERY_DAYS} days, in working hours only. For the birthday you can choose "I'd rather not say". Once a designation is set, an administrator changes it.`,
      ar: `يُطلب منك رقم جوالك وصورتك وعيد ميلادك، ومسماك الوظيفي إن كان فارغًا. ولا يمنعك ذلك من أي شيء: يمكنك إغلاق النافذة ومتابعة عملك. وما دام هناك نقص يصلك تذكير في الجرس بعد ${FIRST_AFTER_DAYS} أيام من بدايتك ثم كل ${EVERY_DAYS} أيام، في ساعات العمل فقط. ويمكنك في عيد الميلاد اختيار عدم الإفصاح. وبعد تحديد المسمى الوظيفي لا يغيّره إلا مسؤول.`,
    },
    code: ['modules/profile-setup/profile-setup-service.ts', 'modules/profile-setup/reminder-rules.ts'],
    where: { label: { en: 'My profile', ar: 'ملفي الشخصي' }, url: '/profile', level: 'everyone' },
  },
  {
    id: 'stars-bookmarks',
    title: { en: 'Stars and bookmarks', ar: 'النجوم والإشارات المرجعية' },
    keywords: ['star', 'stars', 'starred', 'favourite', 'favorite', 'bookmark', 'bookmarks', 'نجمة', 'المميزة', 'المفضلة', 'إشارة مرجعية'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: `Both are private: nobody else sees them. A star marks a project or a task you use often; lists can be filtered to your starred ones, and the Starred page shows them all (up to ${STAR_LIMIT} of each). A bookmark saves a task or a comment to come back to, with your own note, on the Bookmarks page. They are separate: starring something does not bookmark it.`,
      ar: `كلاهما خاص بك ولا يراه غيرك. تميّز النجمة مشروعًا أو مهمة تستخدمها كثيرًا، ويمكن تصفية القوائم لعرض المميز بنجمة فقط، وتعرضها كلها صفحة «المميّزة بنجمة» (حتى ${STAR_LIMIT} من كل نوع). وتحفظ الإشارة المرجعية مهمة أو تعليقًا للعودة إليه مع ملاحظتك في صفحة الإشارات المرجعية. وهما منفصلان: وضع نجمة لا يضيف إشارة مرجعية.`,
    },
    code: ['modules/stars/stars.ts', 'modules/bookmarks/bookmarks.ts'],
    where: { label: { en: 'Starred', ar: 'المميّزة بنجمة' }, url: '/starred', level: 'everyone' },
  },
  {
    id: 'send-reminder',
    title: { en: 'Send reminder on a task', ar: 'إرسال تذكير بشأن مهمة' },
    keywords: ['send reminder', 'remind', 'remind assignee', 'chase', 'إرسال تذكير', 'تذكير', 'ذكّر'],
    audience: 'everyone',
    owner: 'project',
    text: {
      en: `Anyone on a task (its creator, assignees, watchers, whoever runs its project) and administrators can send its assignees a reminder by email, SMS or both, with a note of up to ${REMIND_NOTE_MAX} characters. It goes at once, even in quiet hours or when the person turned that channel off. The usual SMS limits still apply. It can't be sent on an archived task or project.`,
      ar: `يستطيع كل من له صلة بالمهمة (منشئها والمُسندة إليهم ومتابعوها ومن يدير مشروعها) والمسؤولون إرسال تذكير إلى المُسندة إليهم بالبريد الإلكتروني أو الرسائل النصية أو كليهما، مع ملاحظة حتى ${REMIND_NOTE_MAX} حرف. ويُرسل فورًا، حتى في ساعات الهدوء أو إذا أوقف الشخص تلك القناة. وتبقى حدود الرسائل النصية المعتادة سارية. ولا يُرسل لمهمة أو مشروع مؤرشف.`,
    },
    code: ['modules/tasks/task-remind.ts', 'modules/tasks/task-remind-service.ts'],
  },
  {
    id: 'activity-page',
    title: { en: 'The Activity page', ar: 'صفحة النشاط' },
    keywords: ['activity', 'activity page', 'history', 'changes', 'activity count', 'النشاط', 'صفحة النشاط', 'السجل', 'التغييرات'],
    audience: 'everyone',
    owner: 'company',
    text: {
      en: 'It shows what changed in the tasks of the projects you can see: how many changes, tasks worked on, finished and created in the period, the busiest day, and each change with who made it. Click a figure to see its tasks. The activity counts in Reports are the same changes, for the period and filters chosen there. It never ranks people against each other.',
      ar: 'تعرض ما تغيّر في مهام المشاريع التي تراها: عدد التغييرات والمهام التي جرى العمل عليها والمنجزة والمنشأة في الفترة، وأكثر الأيام نشاطًا، وكل تغيير مع من أجراه. انقر على رقم لترى مهامه. وأعداد النشاط في «التقارير» هي التغييرات نفسها، للفترة وعوامل التصفية المختارة هناك. ولا تقارن الصفحة الأشخاص بعضهم ببعض أبدًا.',
    },
    code: ['modules/activity/activity-service.ts', 'modules/activity/activity-insights.ts'],
    where: { label: { en: 'Activity', ar: 'النشاط' }, url: '/activity', level: 'everyone' },
  },
  {
    id: 'backups',
    title: { en: 'Backups and Restore', ar: 'النسخ الاحتياطية والاستعادة' },
    keywords: ['backup', 'backups', 'restore', 'copy', 'copies', 'google drive', 'نسخة احتياطية', 'النسخ الاحتياطية', 'نسخ احتياطي', 'استعادة'],
    audience: 'admin',
    owner: 'company',
    text: {
      en: `Only administrators see Backups. A copy holds the database and the uploaded files. Automatic copies can be made ${BACKUP_FREQUENCY_WORDS.en}; if nothing was changed it is every day, keeping ${B.keepDaily} daily, ${B.keepWeekly} weekly and ${B.keepManual} manual copies, and older ones are removed by themselves. Copies stay on the server, and go to Google Drive too once it is connected. Restore can put back everything, only the database, or only chosen files; a full restore first makes a safety copy of today's data. An administrator can also delete a copy by hand.`,
      ar: `لا يرى صفحة النسخ الاحتياطية إلا المسؤولون. تضم النسخة قاعدة البيانات والملفات المرفوعة. ويمكن إنشاء النسخ التلقائية ${BACKUP_FREQUENCY_WORDS.ar}؛ وإن لم يُغيَّر شيء فهي يومية، مع الاحتفاظ بـ ${B.keepDaily} نسخ يومية و${B.keepWeekly} أسبوعية و${B.keepManual} يدوية، وتُزال الأقدم تلقائيًا. تبقى النسخ على الخادم، وتُنقل أيضًا إلى Google Drive بعد ربطه. ويمكن استعادة كل شيء، أو قاعدة البيانات فقط، أو ملفات مختارة فقط؛ وتبدأ الاستعادة الكاملة بحفظ نسخة أمان من بيانات اليوم. ويستطيع المسؤول أيضًا حذف نسخة يدويًا.`,
    },
    code: ['modules/backups/backup-settings.ts', 'modules/backups/restore-job.ts'],
    where: { label: { en: 'Backups', ar: 'النسخ الاحتياطية' }, url: '/admin/backups', level: 'admin' },
  },
];

export const RULE_IDS = RULE_GUIDE.map((r) => r.id);
export const ruleById = (id: string): RuleEntry | undefined => RULE_GUIDE.find((r) => r.id === id);
