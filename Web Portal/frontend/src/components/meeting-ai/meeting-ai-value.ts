import { msg } from '../../lib/i18n';

/** The setting that holds the three meeting switches (one object, with the companies the prep brief is off for). */
export const MEETING_AI_KEY = 'meetings.ai';

export interface MeetingAiValue {
  actionItems: boolean;
  prepBrief: boolean;
  smartScheduling: boolean;
  prepBriefOffCompanies: string[];
}

/** As saved; whatever is missing is on (nobody has changed it). */
export function readMeetingAi(v: unknown): MeetingAiValue {
  const o = v && typeof v === 'object' ? (v as Partial<MeetingAiValue>) : {};
  return {
    actionItems: o.actionItems !== false,
    prepBrief: o.prepBrief !== false,
    smartScheduling: o.smartScheduling !== false,
    prepBriefOffCompanies: Array.isArray(o.prepBriefOffCompanies) ? o.prepBriefOffCompanies.filter((x): x is string => typeof x === 'string') : [],
  };
}

export const MEETING_AI_ROWS: Array<{ key: 'actionItems' | 'prepBrief' | 'smartScheduling'; label: string; hint: string }> = [
  { key: 'actionItems', label: msg('Action items from notes'), hint: msg('Suggests action items (who and when) from meeting notes. Nothing is made until someone clicks Create.') },
  { key: 'prepBrief', label: msg('Meeting prep brief'), hint: msg('Open items from the last meeting, overdue tasks and past decisions — on the meeting page and in the morning email.') },
  { key: 'smartScheduling', label: msg('Smart scheduling'), hint: msg('“Find a time” in the meeting form: the best 3 times with a free room that fits.') },
];
