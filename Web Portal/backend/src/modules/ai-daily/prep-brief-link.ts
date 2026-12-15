import type { PrepBrief as MeetingPrepBrief } from '../meetings/prep-brief';
import type { PrepBrief } from './ai-daily-service';

/**
 * 1.41.0: the meetings lane's prep briefs (modules/meetings/prep-brief.ts) as the Morning brief and the daily email
 * read them — one line per meeting: the AI summary when one was written for these facts, else the rule-written text;
 * the time as HH:MM in the company's time zone.
 */
export function prepBriefsForDaily(list: readonly MeetingPrepBrief[], timeZone: string): PrepBrief[] {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return list.map((b) => {
    const line = (b.summary?.trim() || b.text?.trim() || '').trim();
    return { meetingId: b.meetingId, title: b.title, time: clock.format(new Date(b.startAt)), brief: line || null };
  });
}
