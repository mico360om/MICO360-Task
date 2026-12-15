import { SETTING_SCHEMAS } from '../settings/settings-service';

/** System Settings → AI → "AI for meetings" (`meetings.ai`): each feature's switch; the prep brief's companies it is off for. */
export interface MeetingAiSettings {
  actionItems: boolean;
  prepBrief: boolean;
  smartScheduling: boolean;
  prepBriefOffCompanies: string[];
}

export const MEETING_AI_KEY = 'meetings.ai';
export const DEFAULT_MEETING_AI: MeetingAiSettings = { actionItems: true, prepBrief: true, smartScheduling: true, prepBriefOffCompanies: [] };

/** The stored switches, else the defaults (all on) — also when the stored value is broken. */
export function readMeetingAiSettings(stored: unknown): MeetingAiSettings {
  const parsed = SETTING_SCHEMAS[MEETING_AI_KEY].safeParse(stored);
  return parsed.success ? parsed.data : { ...DEFAULT_MEETING_AI, prepBriefOffCompanies: [] };
}
