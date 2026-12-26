import { msg, t } from '../../lib/i18n';
import { fmtNumber } from '../../lib/i18n/format';
import type { AiConfig } from '../../api/ai';

/** What each AI feature's calls are called on the server, in the site's own words. */
const FEATURE_NAMES: Record<string, string> = {
  'MICO AI': msg('MICO AI'),
  'suggest priority': msg('Suggest a priority'),
  'task checklist': msg('Suggest a checklist'),
  'describe a task': msg('Describe the task'),
  'describe a meeting': msg('Describe the meeting'),
  'smart reply': msg('Smart reply'),
  'catch me up': msg('Catch me up'),
  'inbox to tasks': msg('Inbox to tasks'),
  'find a room': msg('Find a room'),
  'AI search': msg('Search answers'),
  'course helper': msg('Ask about this course'),
  'search by meaning': msg('Search by meaning'),
  'schedule a meeting': msg('Find a time'),
  Translate: msg('Translate'),
  'warm-up': msg('Keeping the model ready'),
  'Final MOM': msg('Final minutes'),
  'Monthly reports': msg('Monthly reports'),
  'Team update': msg('Team update'),
  'plan from a sentence': msg('Plan with AI'),
  'draft agenda': msg('Draft agenda'),
  'meeting description': msg('Meeting description'),
  'meeting action items': msg('Meeting action items'),
  'prep brief': msg('Meeting brief'),
  'project summary': msg('Project summary'),
  'room insights': msg('Room insights'),
  'morning brief': msg('Morning brief'),
  'Read files': msg('Read files'),
  'reading pictures': msg('Reading pictures and scans'),
  'quality check': msg('Quality check'),
};
export const featureName = (f: string) => (FEATURE_NAMES[f] ? t(FEATURE_NAMES[f]) : f);
/** A model by its name on the Models part (else its key as the provider writes it). */
export const modelName = (config: AiConfig, key: string | null) => (key ? (config.models.find((m) => m.modelKey === key)?.displayName ?? key) : t('Not known'));

export const seconds = (ms: number) => t('{seconds} s', { seconds: fmtNumber(ms / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
export const percent = (part: number, whole: number) => (whole ? fmtNumber(part / whole, { style: 'percent', maximumFractionDigits: 0 }) : '–');

/** A figure with its words, for the row of totals. */
export function Figure({ label, value, note, tone = 'text-ink' }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div className="card card-pad">
      <dt className="text-xs font-medium text-ink-2">{label}</dt>
      <dd className={`mt-0.5 text-2xl font-semibold leading-8 tabular-nums ${tone}`}>{value}</dd>
      {note ? <dd className="text-xs text-ink-2">{note}</dd> : null}
    </div>
  );
}
