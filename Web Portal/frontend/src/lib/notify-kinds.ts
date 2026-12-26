import type { PolicyKind } from '../api/notification-settings';
import { msg, t } from './i18n';
import { shiftDay, weekdayOf, zonedClock, zonedInstant } from './working-days';

/** How each kind of notice is named in Settings and in System Settings → Notification & Scheduling. */
export const KIND_WORDS: Record<PolicyKind, { label: string; desc: string }> = {
  assigned: { label: msg('Assigned to me'), desc: msg('A task or checklist item is given to you') },
  dueSoon: { label: msg('Approaching deadlines'), desc: msg('Before a task is due, by its reminder schedule') },
  reminders: { label: msg('My reminders'), desc: msg('Reminders you set on tasks, or that whoever runs the project set for you') },
  overdue: { label: msg('Overdue tasks'), desc: msg('A task of yours is late, every few working days') },
  escalation: { label: msg('Escalations (projects I run)'), desc: msg('A task in a project you run is overdue or Blocked') },
  escalationAdmin: { label: msg('Escalations to admins'), desc: msg('A task still overdue (or an approval still waiting) after the second step') },
  approvals: { label: msg('Approvals and client sign-off'), desc: msg('A task waits for your approval, yours is approved or sent back, a client signs off') },
  approvalWaiting: { label: msg('Approvals waiting too long'), desc: msg('A task has waited several working days for your approval') },
  inactivity: { label: msg('Tasks with no activity'), desc: msg('A started task has had no comment, change or tick for several working days') },
  mentions: { label: msg('@mentions'), desc: msg('Someone mentions you in a comment or a chat') },
  comments: { label: msg('Comments'), desc: msg('New comments and replies on tasks you’re on') },
  status: { label: msg('Task moved'), desc: msg('One of your tasks moves column or project') },
  projectAdded: { label: msg('Added to a project'), desc: msg('Someone puts you on a project’s team or makes you its owner') },
  meetings: { label: msg('Meeting reminders'), desc: msg('Before each meeting you organize or are invited to') },
  training: { label: msg('Training'), desc: msg('Courses assigned to you, due dates, certificates expiring and answers to your questions') },
  appreciation: { label: msg('Appreciations'), desc: msg('You’re appreciated by your company on the day it was scheduled for') },
  readyToStart: { label: msg('Ready to start'), desc: msg('The earlier tasks a task of yours waits on are all finished') },
  birthdayGreeting: { label: msg('My birthday greeting'), desc: msg('Your company’s wishes on your birthday') },
  birthdays: { label: msg('Colleagues’ birthdays'), desc: msg('One notice a day naming today’s birthdays, people close to you first') },
  monthlyReports: { label: msg('Monthly reports'), desc: msg('A report to write opens, is due or overdue, is submitted for your review, is returned, approved or reopened, and the management report is ready or waits for approval') },
  profileReminders: { label: msg('Profile reminders'), desc: msg('Something is still missing from your own profile: after 3 days, then once a week') },
  learning: { label: msg('Learning goals and reminders'), desc: msg('Reminders to go on with a course and well-done messages: at most one a day, never on a day off') },
};

const WEEKDAYS = [msg('Sunday'), msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday')];
const SHORT_DAYS = [msg('Sun'), msg('Mon'), msg('Tue'), msg('Wed'), msg('Thu'), msg('Fri'), msg('Sat')];
export const shortDayName = (i: number) => t(SHORT_DAYS[i]!);
const MONTHS = [msg('Jan'), msg('Feb'), msg('Mar'), msg('Apr'), msg('May'), msg('Jun'), msg('Jul'), msg('Aug'), msg('Sep'), msg('Oct'), msg('Nov'), msg('Dec')];

/** "Sun–Thu" (or "Sun, Tue, Thu") for working days. */
export function workingDaysText(days: readonly number[]): string {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 0) return t('no working days');
  const run = sorted.length > 1 && sorted.every((d, i) => i === 0 || d === sorted[i - 1]! + 1);
  return run
    ? t('{from}–{to}', { from: shortDayName(sorted[0]!), to: shortDayName(sorted.at(-1)!) }, 'day range')
    : sorted.map((d) => shortDayName(d)).join(t(', ', undefined, 'list separator'));
}

/** The Pause choices, each until an instant in the person's own time zone: an hour, the rest of today, until the week starts again. */
export function pauseChoices(now: Date, zone: string, weekStart: 0 | 1 | 6): { key: string; label: string; until: string }[] {
  const { day } = zonedClock(now, zone);
  const tomorrow = zonedInstant(shiftDay(day, 1), '00:00', zone);
  let next = shiftDay(day, 1);
  while (weekdayOf(next) !== weekStart) next = shiftDay(next, 1);
  return [
    { key: 'hour', label: t('1 hour'), until: new Date(now.getTime() + 60 * 60_000).toISOString() },
    { key: 'today', label: t('Rest of today'), until: tomorrow.toISOString() },
    { key: 'week', label: t('Until {day}', { day: t(WEEKDAYS[weekStart]!) }), until: zonedInstant(next, '00:00', zone).toISOString() },
  ];
}

/** "Sun 15 Nov, 08:00" — an instant in a time zone, the site's way. */
export function momentText(iso: string, zone: string): string {
  const { day, minutes } = zonedClock(new Date(iso), zone);
  const d = new Date(`${day}T12:00:00Z`);
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return t('{weekday} {day} {month}, {time}', { weekday: shortDayName(d.getUTCDay()), day: d.getUTCDate(), month: t(MONTHS[d.getUTCMonth()]!), time }, 'moment');
}
