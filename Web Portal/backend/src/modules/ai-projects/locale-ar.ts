/**
 * AI for projects · the Arabic (Modern Standard Arabic) words of the server-written text — the plain Team update, the
 * early warnings, the workload reasons (owner, 16 Dec 2026: every person's AI text in their own language, the no-AI
 * versions too). Keyed by the English text as written in the code (lib/i18n-core's catalogs); a count's forms sit
 * under its English `other` form. Western digits (ARABIC_DIGITS 'latn'). Anything missing shows in English.
 */
import type { Catalog } from '../../lib/i18n-core';

/** Arabic count forms: one / two / 3–10 (few) / 11+ (many, other); zero reads as other. */
const forms = (one: string, two: string, few: string, other: string) => ({ zero: other, one, two, few, many: other, other });

/** One wording for every count (a plural call's entry must hold forms). */
const same = (text: string) => ({ other: text });

export const AI_PROJECTS_AR: Catalog = {
  // ── Team update (plain version)
  'on track': 'في المسار الصحيح',
  'at risk': 'معرّض للخطر',
  'in trouble': 'متعثر',
  '{name} is {rag}: {pct}% done': 'مشروع {name} {rag}: نسبة الإنجاز {pct}%',
  ', {count} tasks late': forms('، ومهمة واحدة متأخرة', '، ومهمتان متأخرتان', '، و{count} مهام متأخرة', '، و{count} مهمة متأخرة'),
  ', target {date}.': '، والموعد المستهدف {date}.',
  '{pct}% of the work is done by weight ({done} of {count} tasks finished).': same('أُنجز {pct}% من العمل حسب الوزن (اكتملت {done} من أصل {count} مهمة).'),
  '{done} of {count} tasks finished ({pct}%).': same('اكتملت {done} من أصل {count} مهمة ({pct}%).'),
  '{count} tasks still open.': forms('ما زالت مهمة واحدة مفتوحة.', 'ما زالت مهمتان مفتوحتين.', 'ما زالت {count} مهام مفتوحة.', 'ما زالت {count} مهمة مفتوحة.'),
  '{pct}% of the planned time is used.': 'استُخدم {pct}% من الوقت المخطط.',
  'Finished in the last {days} days: {keys}.': 'ما اكتمل خلال آخر {days} أيام: {keys}.',
  ' and {count} more': ' و{count} أخرى',
  'Nothing was finished in the last {days} days.': 'لم يكتمل شيء خلال آخر {days} أيام.',
  'No risks spotted right now.': 'لا توجد مخاطر ظاهرة حاليًا.',
  '{key} {title} — {count} days late ({people})': forms(
    '{key} {title} — متأخرة يومًا واحدًا ({people})',
    '{key} {title} — متأخرة يومين ({people})',
    '{key} {title} — متأخرة {count} أيام ({people})',
    '{key} {title} — متأخرة {count} يومًا ({people})',
  ),
  'no one': 'لا أحد',
  '{key} {title} — due {date} ({why})': '{key} {title} — تستحق في {date} ({why})',
  'No open work is waiting right now.': 'لا يوجد عمل مفتوح بانتظار التنفيذ حاليًا.',
  // Why a task is next (the project's Next actions).
  late: 'متأخرة',
  'waiting for approval': 'بانتظار الموافقة',
  'others wait on it': 'آخرون ينتظرونها',
  'due today': 'تستحق اليوم',
  urgent: 'عاجلة',
  blocked: 'متوقفة',
  'no one assigned': 'غير مسندة لأحد',
  'waiting on another task': 'بانتظار مهمة أخرى',
  'due soon': 'تستحق قريبًا',
  next: 'التالية',

  // ── Early warnings
  '{count} tasks keep slipping, all assigned to {name}': forms('تتكرر إزاحة موعد مهمة واحدة مسندة إلى {name}', 'تتكرر إزاحة مواعيد مهمتين، كلتاهما مسندة إلى {name}', 'تتكرر إزاحة مواعيد {count} مهام، جميعها مسندة إلى {name}', 'تتكرر إزاحة مواعيد {count} مهمة، جميعها مسندة إلى {name}'),
  '{count} tasks keep slipping, each assigned to {name}': forms('تتكرر إزاحة موعد مهمة واحدة مسندة إلى {name}', 'تتكرر إزاحة مواعيد مهمتين، كل منهما مسندة إلى {name}', 'تتكرر إزاحة مواعيد {count} مهام، كل منها مسندة إلى {name}', 'تتكرر إزاحة مواعيد {count} مهمة، كل منها مسندة إلى {name}'),
  '{count} tasks keep slipping': forms('تتكرر إزاحة موعد مهمة واحدة', 'تتكرر إزاحة مواعيد مهمتين', 'تتكرر إزاحة مواعيد {count} مهام', 'تتكرر إزاحة مواعيد {count} مهمة'),
  'Their due dates were moved later {count} times in the last {days} days ({keys}).': forms(
    'أُجّلت مواعيد استحقاقها مرة واحدة خلال آخر {days} يومًا ({keys}).',
    'أُجّلت مواعيد استحقاقها مرتين خلال آخر {days} يومًا ({keys}).',
    'أُجّلت مواعيد استحقاقها {count} مرات خلال آخر {days} يومًا ({keys}).',
    'أُجّلت مواعيد استحقاقها {count} مرة خلال آخر {days} يومًا ({keys}).',
  ),
  'Review: slipping tasks with {name}': 'مراجعة: المهام المؤجلة مع {name}',
  'Review: slipping tasks': 'مراجعة: المهام المؤجلة',
  '{count} tasks in progress with no update for {days}+ days': forms(
    'مهمة واحدة قيد التنفيذ دون تحديث منذ {days} أيام أو أكثر',
    'مهمتان قيد التنفيذ دون تحديث منذ {days} أيام أو أكثر',
    '{count} مهام قيد التنفيذ دون تحديث منذ {days} أيام أو أكثر',
    '{count} مهمة قيد التنفيذ دون تحديث منذ {days} أيام أو أكثر',
  ),
  '{key} hasn’t changed for {count} days.': forms('لم تتغير {key} منذ يوم واحد.', 'لم تتغير {key} منذ يومين.', 'لم تتغير {key} منذ {count} أيام.', 'لم تتغير {key} منذ {count} يومًا.'),
  'The quietest, {key}, hasn’t changed for {count} days ({keys}).': forms(
    'أقدمها دون تحديث {key}، لم تتغير منذ يوم واحد ({keys}).',
    'أقدمها دون تحديث {key}، لم تتغير منذ يومين ({keys}).',
    'أقدمها دون تحديث {key}، لم تتغير منذ {count} أيام ({keys}).',
    'أقدمها دون تحديث {key}، لم تتغير منذ {count} يومًا ({keys}).',
  ),
  'No updates in {count} days': forms('لا تحديثات منذ يوم واحد', 'لا تحديثات منذ يومين', 'لا تحديثات منذ {count} أيام', 'لا تحديثات منذ {count} يومًا'),
  'Nothing in the project has changed. A short review keeps it moving.': 'لم يتغير شيء في المشروع. مراجعة قصيرة تحافظ على سير العمل.',
  'Project review': 'مراجعة المشروع',
  '{name} has more work than fits': 'لدى {name} عمل يفوق طاقته',
  '{count} of them are in this project': forms('منها مهمة واحدة في هذا المشروع', 'منها مهمتان في هذا المشروع', 'منها {count} مهام في هذا المشروع', 'منها {count} مهمة في هذا المشروع'),
  '{count} open tasks due in the next {days} working days, against a limit of {limit}; {inHere}.': forms(
    'مهمة واحدة مفتوحة تستحق خلال أيام العمل الـ{days} القادمة، والحد {limit}؛ {inHere}.',
    'مهمتان مفتوحتان تستحقان خلال أيام العمل الـ{days} القادمة، والحد {limit}؛ {inHere}.',
    '{count} مهام مفتوحة تستحق خلال أيام العمل الـ{days} القادمة، والحد {limit}؛ {inHere}.',
    '{count} مهمة مفتوحة تستحق خلال أيام العمل الـ{days} القادمة، والحد {limit}؛ {inHere}.',
  ),

  // ── Workload suggestions
  '{count} tasks picked for a handover': forms('مهمة واحدة اختيرت للتسليم', 'مهمتان اختيرتا للتسليم', '{count} مهام اختيرت للتسليم', '{count} مهمة اختيرت للتسليم'),
  'Away until {date}': 'غائب حتى {date}',
  '{count} open tasks due in the next {days} working days (limit {limit})': forms(
    'مهمة واحدة مفتوحة تستحق خلال أيام العمل الـ{days} القادمة (الحد {limit})',
    'مهمتان مفتوحتان تستحقان خلال أيام العمل الـ{days} القادمة (الحد {limit})',
    '{count} مهام مفتوحة تستحق خلال أيام العمل الـ{days} القادمة (الحد {limit})',
    '{count} مهمة مفتوحة تستحق خلال أيام العمل الـ{days} القادمة (الحد {limit})',
  ),
  '{count} late tasks in this project': forms('مهمة واحدة متأخرة في هذا المشروع', 'مهمتان متأخرتان في هذا المشروع', '{count} مهام متأخرة في هذا المشروع', '{count} مهمة متأخرة في هذا المشروع'),
  '{from}: {why}. {to} has {count} open tasks due in the next {days} working days (limit {limit}).': forms(
    '{from}: {why}. لدى {to} مهمة واحدة مفتوحة تستحق خلال أيام العمل الـ{days} القادمة (الحد {limit}).',
    '{from}: {why}. لدى {to} مهمتان مفتوحتان تستحقان خلال أيام العمل الـ{days} القادمة (الحد {limit}).',
    '{from}: {why}. لدى {to} {count} مهام مفتوحة تستحق خلال أيام العمل الـ{days} القادمة (الحد {limit}).',
    '{from}: {why}. لدى {to} {count} مهمة مفتوحة تستحق خلال أيام العمل الـ{days} القادمة (الحد {limit}).',
  ),
};
