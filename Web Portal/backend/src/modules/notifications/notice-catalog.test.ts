import { describe, it, expect } from 'vitest';
import { describeText, translateText } from '../../lib/server-i18n';
import { noticeIn, noticeKeys } from './notice-text';
import { combineNotices } from './notice-batch';
import { taskNoticeBody } from './task-notice';
import { directMessageTitle } from '../chat/chat-notices';
import { mergedNoticeTitle } from '../task-merge/merge-rules';
import { assignedNoticeTitle } from '../tasks/start-day-reminders';
import { moveNotice } from '../tasks/task-move-notices';
import { bundledPush } from '../notify-policy/holds';
import { reminderNotice } from '../calendar/task-reminders';
import { reminderWording } from '../meetings/meeting-reminder-text';
import { noteNoticeTitle } from '../appreciations/appreciation-rules';
import { SMS_HEALTH_WORDS } from '../sms/sms-health';
import { NOT_DELIVERED_WORDS } from '../sms/sms-not-delivered';
import { nudgeNotice, weeklyNotice } from '../ai-projects/lang';
import { READY_TITLE } from '../tasks/ready-to-start';
import { courseStepWords, reminderWords, streakWords } from '../learning/learning-rules';
import NOTICES from '../../locales/ar/e-notices.json';

/**
 * Arabic version, stage E: every notice title and body the server sends is a key (or `{hole}` pattern) in
 * locales/ar/e-notices.json — so a stored notice (noticeKeys) is drawn in its reader's language (noticeIn).
 */

const arabic = /[؀-ۿ]/;

/** The sentence is known as one of the notice keys, is Arabic, and keeps each value as written. */
function expectArabic(english: string, values: string[] = [], key?: string) {
  const d = describeText(english);
  expect(d, english).not.toBeNull();
  expect(Object.prototype.hasOwnProperty.call(NOTICES, d!.k), `${english} → ${d!.k} (not a notice key)`).toBe(true);
  if (key) expect(d!.k).toBe(key);
  const ar = translateText(english, 'ar');
  expect(ar, english).not.toBe(english);
  expect(ar, english).toMatch(arabic);
  for (const v of values) expect(ar, `${english}: ${v}`).toContain(v);
  return ar;
}

const ZONE = 'Asia/Muscat';
const NOW = new Date('2026-11-16T06:00:00Z'); // Mon 16 Nov 2026, 10:00 in Muscat

describe('notice titles and bodies in Arabic (e-notices.json)', () => {
  it('task assignment, status, approval, comment and mention notices', () => {
    expectArabic(assignedNoticeTitle(null, ZONE, NOW));
    const later = assignedNoticeTitle({ boardDate: new Date('2026-11-20T00:00:00Z'), completedAt: null }, ZONE, NOW);
    expect(later).toMatch(/^You were assigned a task — starts /);
    expectArabic(later, ['20 Nov'], 'You were assigned a task — starts {date}');
    for (const s of [
      'A task starts today',
      'A recurring task is ready',
      'A task was restored from the Recycle Bin',
      'You were assigned a checklist item',
      'Waiting for your approval',
      'Your task was approved',
      'Task moved to a new stage',
      'New comment on your task',
      'You were mentioned in a comment',
      'You were mentioned in chat',
      'Test notice',
      'This is how your notices look. There is nothing to do.',
    ])
      expectArabic(s);
    expectArabic('Sent back: Photos are missing', ['Photos are missing']);
    expectArabic('Task moved to Done', [], 'Task moved to {column}');
    expectArabic('Sara Ali replied to your comment', ['Sara Ali']);
    expectArabic('Sara Ali assigned you ‘Label circuits’ on MICO-142', ['Sara Ali', 'Label circuits', 'MICO-142']);
    expectArabic('Sara Ali assigned you ‘Label circuits’', ['Sara Ali', 'Label circuits']);
  });

  it('a task notice body is data (key · title) and stays as written', () => {
    const body = taskNoticeBody({ key: 'MICO-12', title: 'Fix the door' })!;
    expect(translateText(body, 'ar')).toBe(body);
    expect(noticeKeys('A task is overdue', body)).toEqual({ t: { k: 'A task is overdue' } });
  });

  it('moves between projects and merges', () => {
    const base = { task: { key: 'OPS-17', title: 'Pour the slab' }, from: { projectId: 'p1', name: 'Rig', key: 'RIG-4' }, to: { projectId: 'p2', name: 'Operations', key: 'OPS' } };
    expectArabic(moveNotice({ ...base, statusChange: null } as never).title, ['RIG-4', 'Operations'], '{key} moved to {project}');
    expectArabic(moveNotice({ ...base, statusChange: 'COMPLETED' } as never).title, ['RIG-4', 'Operations'], '{key} moved to {project} and marked complete');
    expectArabic(moveNotice({ ...base, statusChange: 'REOPENED' } as never).title, ['RIG-4', 'Operations'], '{key} moved to {project} and reopened');
    expectArabic(mergedNoticeTitle(['MICO-14'], 'MICO-12'), ['MICO-14', 'MICO-12']);
    expectArabic(mergedNoticeTitle(['MICO-14', 'MICO-15'], 'MICO-12'), ['MICO-14', 'MICO-15', 'MICO-12']);
    expectArabic(mergedNoticeTitle(['MICO-14', 'MICO-15', 'MICO-16'], 'MICO-12'), ['MICO-14, MICO-15', 'MICO-16', 'MICO-12']);
  });

  it('direct messages: every form of directMessageTitle', () => {
    expectArabic(directMessageTitle(null, 1));
    expectArabic(directMessageTitle(null, 3), ['3']);
    expectArabic(directMessageTitle('Sara Ali', 1), ['Sara Ali']);
    const many = expectArabic(directMessageTitle('Sara Ali', 4), ['Sara Ali', '4']);
    expect(many).toContain('رسائل');
    expect(expectArabic(directMessageTitle('Sara Ali', 2), ['Sara Ali'])).toContain('رسالتان');
  });

  it('bulk changes: every combined notice (verb × count × where)', () => {
    const n = (type: string, entityId: string) => ({ userId: 'u1', type, title: 'x', body: `${entityId} · Task`, entityType: 'task', entityId });
    const names: Record<string, string> = { p1: 'Rig 3', p2: 'Rig 4' };
    for (const type of ['TASK_ASSIGNED', 'TASK_STATUS', 'TASK_APPROVAL', 'OTHER']) {
      for (const [where, projectOf] of [
        ['one', () => 'p1'],
        ['many', (id: string) => (id.endsWith('1') ? 'p1' : 'p2')],
        ['none', () => undefined],
      ] as const) {
        const input = { actorName: 'Sara Ali', projectName: (id: string) => names[id], projectOf: projectOf as (id: string) => string | undefined };
        const three = combineNotices([n(type, 'T-1'), n(type, 'T-2'), n(type, 'T-3')], input)[0]!;
        const ar = expectArabic(three.title, ['Sara Ali', '3', ...(where === 'one' ? ['Rig 3'] : [])]);
        if (where === 'many') expect(ar).toContain('2');
        // The same task told twice: "1 task".
        const once = combineNotices([n(type, 'T-1'), { ...n(type, 'T-1'), body: 'T-1 · Task again' }], input)[0]!;
        expect(once.title).toContain(' 1 task');
        expectArabic(once.title, ['Sara Ali']);
      }
    }
    // Mixed kinds: "changed".
    const mixed = combineNotices([n('TASK_ASSIGNED', 'T-1'), n('TASK_STATUS', 'T-2')], { actorName: 'Sara', projectName: () => undefined, projectOf: () => undefined })[0]!;
    expect(mixed.title).toBe('Sara changed 2 tasks');
    expectArabic(mixed.title, ['Sara']);
    // The body: the first two, then "and N more".
    const four = combineNotices([n('TASK_ASSIGNED', 'A-1'), n('TASK_ASSIGNED', 'A-2'), n('TASK_ASSIGNED', 'A-3'), n('TASK_ASSIGNED', 'A-4')], { actorName: 'Sara', projectName: () => undefined, projectOf: () => undefined })[0]!;
    expectArabic(four.body!, ['A-1 · Task', 'A-2 · Task', '2']);
  });

  it('reminders, escalations, bundles and the digest', () => {
    for (const s of ['A task is overdue', 'A task is due soon', 'A task is due today', 'A checklist item is overdue', 'A checklist item is due soon', 'A checklist item is due today'])
      expectArabic(s);
    expectArabic('A task is 1 working day overdue');
    expectArabic('A task is 4 working days overdue', ['4']);
    expectArabic('A checklist item is 2 working days overdue');
    expectArabic('MICO-12 has waited 1 working day for your approval', ['MICO-12']);
    expectArabic('MICO-12 has waited 3 working days for your approval', ['MICO-12', '3']);
    expectArabic('Escalation: MICO-12 has waited 5 working days for approval', ['MICO-12', '5']);
    expectArabic('Escalation: MICO-12 is 3 working days overdue', ['MICO-12', '3'], 'Escalation: {key} is {count} working days overdue');
    expectArabic('Escalation: MICO-12 is still overdue after 6 working days', ['MICO-12', '6']);
    expectArabic('Escalation: MICO-12 is Blocked', ['MICO-12']);
    expectArabic('No activity on MICO-12 for 1 working day', ['MICO-12']);
    expectArabic('No activity on MICO-12 for 7 working days', ['MICO-12', '7']);
    for (const s of ['tasks are due soon', 'tasks are overdue', 'tasks in your projects need attention', 'tasks were escalated to you', 'tasks are waiting for your approval', 'tasks have had no activity'])
      expectArabic(`5 ${s}`, ['5']);
    expectArabic('Your daily digest — 2 overdue · 3 due today', ['2', '3']);
    const row = (title: string) => ({ id: title, createdAt: NOW, userId: 'u1', notificationId: null, channel: 'PUSH', type: 'X', title, body: null, entityType: null, entityId: null, releaseAt: NOW, expiresAt: null });
    const push = bundledPush([row('A task is overdue'), row('Test notice'), row('Your task was approved')] as never);
    expect(push.title).toBe('3 notices while you were away');
    expect(expectArabic(push.title, ['3'])).toContain('إشعارات');
  });

  it('personal reminders on tasks: title and every body form', () => {
    const task = { key: 'RIG-12', title: 'Pour the slab', startDate: null, dueDate: new Date('2026-11-20T00:00:00Z') };
    const due = reminderNotice({ task, anchor: null, setByName: 'Sara Ali', timeZone: ZONE, now: NOW });
    expect(due).toEqual({ title: 'Reminder: RIG-12 Pour the slab', body: 'Due Fri 20 Nov. Set by Sara Ali.' });
    expectArabic(due.title, ['RIG-12 Pour the slab']);
    expect(expectArabic(due.body!, ['20 Nov', 'Sara Ali'])).toContain('الجمعة');
    const timed = reminderNotice({ task: { ...task, dueDate: new Date('2026-11-20T10:30:00Z') }, anchor: null, setByName: null, timeZone: ZONE, now: NOW });
    expectArabic(timed.body!, ['20 Nov', '14:30']);
    for (let d = 15; d <= 21; d++) {
      const start = reminderNotice({ task: { ...task, startDate: new Date(`2026-11-${d}T00:00:00Z`) }, anchor: 'start', setByName: null, timeZone: ZONE, now: NOW });
      expectArabic(start.body!, [`${d} Nov`]);
    }
    expectArabic('Set by Sara Ali.', ['Sara Ali']);
  });

  it('meeting reminders: every headline and body form', () => {
    const meeting = { title: 'Site review', startAt: new Date('2026-11-16T09:00:00Z'), endAt: new Date('2026-11-16T10:00:00Z'), location: null, onlineLink: 'https://teams' };
    const at = (minutesBefore: number, m = meeting) => reminderWording({ meeting: m, meetingZone: ZONE, personZone: ZONE, offsetMinutes: minutesBefore, now: new Date(m.startAt.getTime() - minutesBefore * 60_000) });
    for (const [min, values] of [
      [1, []],
      [15, ['15']],
      [60, []],
      [90, ['30']],
      [150, ['30']],
      [720, ['12']],
    ] as const) {
      const w = at(min);
      expectArabic(w.title, ['Site review', ...values]);
    }
    expectArabic(at(15).body, ['13:00–14:00']);
    expectArabic(at(24 * 60).title, ['13:00', 'Site review'], 'Meeting tomorrow at {time}: {title}');
    expectArabic(at(3 * 24 * 60).title, ['13:00', 'Site review'], 'Meeting on {date} at {time}: {title}');
    const today = reminderWording({ meeting, meetingZone: ZONE, personZone: ZONE, offsetMinutes: 24 * 60, now: new Date('2026-11-16T03:00:00Z') });
    expectArabic(today.title, ['13:00'], 'Meeting today at {time}: {title}');
    // Late in the evening: "Tomorrow, 13:00–14:00 · Join online".
    const tomorrow = reminderWording({ meeting, meetingZone: ZONE, personZone: ZONE, offsetMinutes: 720, now: new Date('2026-11-15T19:00:00Z') });
    expect(tomorrow.body).toBe('Tomorrow, 13:00–14:00 · Join online');
    expectArabic(tomorrow.body, ['13:00–14:00']);
    const away = reminderWording({ meeting: { ...meeting, onlineLink: null }, meetingZone: ZONE, personZone: 'Europe/London', offsetMinutes: 15, now: new Date('2026-11-16T08:45:00Z') });
    expectArabic(away.body, ['09:00–10:00']);
  });

  it('AI, projects, appreciations, rules, KPIs, the client portal and the Learning Hub', () => {
    expectArabic('Couldn’t draft the minutes for “Weekly review” with AI — try again', ['Weekly review']);
    expectArabic('The AI draft of the minutes for “Weekly review” is ready', ['Weekly review']);
    expectArabic('It was saved as the draft. Check it, then mark it final.');
    expectArabic('MICO AI answered “Which tasks are late?”', ['Which tasks are late?', 'MICO AI']);
    expectArabic('MICO AI couldn’t answer “Which tasks are late?”', ['Which tasks are late?']);
    expectArabic('Open MICO AI to read the answer.');
    expectArabic('Sara Ali made you the owner of Rig 3', ['Sara Ali', 'Rig 3']);
    expectArabic('Sara Ali added you to the project Rig 3', ['Sara Ali', 'Rig 3']);
    const nudge = nudgeNotice('en', { by: 'Sara Ali', project: 'Rig 3', keys: ['RIG-1', 'RIG-2'] });
    expectArabic(nudge.title, ['Sara Ali', 'Rig 3']);
    expectArabic(nudge.body, ['RIG-1, RIG-2']);
    expectArabic(weeklyNotice('en', { project: 'Rig 3', count: 4, top: 'x' }).title, ['Rig 3', '4']);
    expectArabic('You\'ve been appreciated: Safety star', ['Safety star']);
    expectArabic(noteNoticeTitle('Sara Ali', 'Thank you!'), ['Sara Ali', 'Thank you!']);
    expectArabic('Automatic rule: Late tasks', ['Late tasks']);
    expect(expectArabic('Time to enter November’s KPI values')).toContain('نوفمبر');
    for (const s of ['A client uploaded a document', 'A client replied on a task', 'A client commented on a task', 'A client accepted a task', 'A client sent a task back']) expectArabic(s);
    expectArabic('Training due today: Fire safety', ['Fire safety']);
    expectArabic('Finish it today (20 Nov 2026).', ['20 Nov 2026']);
    expectArabic('Training due soon: Fire safety', ['Fire safety']);
    expectArabic('It is due 20 Nov 2026.', ['20 Nov 2026']);
    expectArabic('Training overdue: Fire safety', ['Fire safety']);
    expectArabic('It was due 20 Nov 2026 (3 working days ago).', ['20 Nov 2026', '3']);
    expectArabic('Overdue training: Sara Ali — Fire safety', ['Sara Ali', 'Fire safety']);
    expectArabic('Sara Ali’s mandatory training was due 20 Nov 2026: 3 working days late.', ['Sara Ali', '3']);
    expectArabic('Certificate expired: Fire safety', ['Fire safety']);
    expectArabic('Take the course again to renew your certificate.');
    expectArabic('It expires 20 Nov 2026. Take the course again to renew it.', ['20 Nov 2026']);
    expectArabic('Your question was answered: Fire safety', ['Fire safety']);
    expectArabic('New training: Fire safety', ['Fire safety'], 'New training: {course}');
    expectArabic('New training: 3 courses', ['3'], 'New training: {count} courses');
    expectArabic('Open it from My learning in the Learning Hub.');
    expectArabic('Question about Fire safety', ['Fire safety']);
    expectArabic('Problem reported: Fire safety', ['Fire safety']);
    // Learning reminders and well-done messages (26 Dec 2026): every sentence they are made of.
    for (const next of [null, { lessonId: 'l', title: 'Kanban board', minutes: 3 }]) {
      for (const o of [{ frequency: 'SMART' as const, daysAway: null }, { frequency: 'SMART' as const, daysAway: 5 }, { frequency: 'WEEKLY' as const, daysAway: null }]) {
        for (const c of [{ progressPct: 60 }, { progressPct: 0 }, { status: 'REVIEW' as const, reviewLeft: 1 }, { status: 'REVIEW' as const, reviewLeft: 4 }]) {
          const w = reminderWords({ courseId: 'c', title: 'Fire safety', status: 'IN_PROGRESS', progressPct: 100, dueDay: null, overdue: false, lastActivityAt: null, reviewLeft: 0, next, ...c }, { ...o, weekMinutes: 12 });
          expectArabic(w.title, ['Fire safety'], 'Continue learning: {course}');
          expectArabic(w.body, next ? ['Kanban board', '3'] : []);
        }
      }
    }
    for (const step of [25, 50, 75]) for (const s of Object.values(courseStepWords('Fire safety', step))) expectArabic(s);
    for (const n of [5, 10, 20]) for (const s of Object.values(streakWords(n))) expectArabic(s, [String(n)]);
  });

  it('SMS phone and meeting room notices', () => {
    expectArabic(SMS_HEALTH_WORDS.offlineTitle('Office phone'), ['Office phone']);
    expectArabic(SMS_HEALTH_WORDS.allOfflineTitle);
    expectArabic(SMS_HEALTH_WORDS.backTitle('Office phone'), ['Office phone']);
    expectArabic(SMS_HEALTH_WORDS.backBody);
    expectArabic(SMS_HEALTH_WORDS.offlineBody('', 'Spare phone'), ['Spare phone']);
    expectArabic(SMS_HEALTH_WORDS.offlineBody('', null));
    expectArabic(SMS_HEALTH_WORDS.allOfflineBody(''));
    expectArabic(SMS_HEALTH_WORDS.allOfflineBody('Not seen for 40 minutes.'), ['Not seen for 40 minutes.']);
    // The SMS lane's catalog (e-sms.json) has this one.
    const bell = NOT_DELIVERED_WORDS.bell('Sara Ali', 'MICO-12', 'The gateway didn’t answer in time.');
    expect(describeText(bell)?.k).toBe('SMS to {name} about {key} wasn’t delivered ({reason}).');
    expect(translateText(bell, 'ar')).toMatch(arabic);
    for (const s of ['Room bookings waiting for approval', 'Some meetings have no room', 'Room booking approved', 'Room bookings approved', 'Room booking declined', 'Room bookings declined', 'Room released for future dates', 'Repeating meetings that leave rooms empty', 'Room released', 'Send the meeting or free the room', 'Door screen offline'])
      expectArabic(s);
    const dates = 'Board room, Mon 16 Nov, 9:00 am';
    expectArabic(`A room booking is waiting for your approval: ${dates}.`, [dates]);
    expectArabic(`3 room bookings are waiting for your approval: ${dates}.`, [dates, '3']);
    expectArabic(`The room is taken: ${dates}. Open each meeting to pick another room.`, [dates]);
    expectArabic(`Approved: ${dates}.`, [dates]);
    expectArabic(`Declined: ${dates}. Reason: Cleaning`, [dates, 'Cleaning']);
    expectArabic('Still need Board room at 9:00 AM?', ['Board room', '9:00 AM']);
    expectArabic('This meeting’s room often stays empty (3 of the last 4 times nobody checked in). Keep it if you still need Board room (HQ) for “Weekly review”, or release it so others can book it.', ['Board room (HQ)', 'Weekly review']);
    expectArabic('Nobody checked in to 3 of your last 4 room bookings. Keep it if you still need Board room (HQ), or release it so others can book it.', ['Board room (HQ)']);
    expectArabic('Because the room was often left empty, the room for the next 5 dates of “Weekly review” was released. The meetings themselves are not cancelled — pick a room again if you need one.', ['Weekly review', '5']);
    expectArabic('Because the room was often left empty, the room for the next 1 date of “Weekly review” was released. The meetings themselves are not cancelled — pick a room again if you need one.', ['Weekly review']);
    expectArabic('“Weekly review” (Board room): 3 of 4 times nobody checked in. Open Rooms › Insights to release their future dates.', ['Weekly review']);
    expectArabic('Nobody checked in to Board room (HQ) for your booking by 9:15 AM, so the room was freed for others.', ['Board room (HQ)', '9:15 AM']);
    expectArabic('Nobody checked in to Board room (HQ) for “Weekly review” by 9:15 AM, so the room was freed for others. The meeting itself is not cancelled.', ['Weekly review']);
    expectArabic('“Weekly review” is still a draft and holds Board room (HQ) on Mon 16 Nov, 9:00 am. Send it, or remove the room so others can book it.', ['Weekly review', 'Board room (HQ)']);
    expectArabic('Door tablet 1 (Board room (HQ)) hasn’t been in touch since 9:00 AM. Check its power and Wi-Fi.', ['Door tablet 1']);
  });

  it('a stored notice is drawn in Arabic from its keys, and stays English for an English reader', () => {
    const title = directMessageTitle('Sara Ali', 3);
    const body = 'Due Fri 20 Nov. Set by Sara Ali.';
    const textKeys = noticeKeys(title, body);
    expect(textKeys?.t?.k).toBe('{count} new messages from {name}');
    expect(textKeys?.b?.k).toBe('Due Fri {date}. Set by {name}.');
    const stored = { id: 'n1', title, body, textKeys };
    const ar = noticeIn(stored, 'ar');
    expect(ar.title).toMatch(arabic);
    expect(ar.title).toContain('Sara Ali');
    expect(ar.body).toContain('الجمعة');
    expect(noticeIn(stored, 'en')).toEqual(stored);
  });

  it('notice patterns don’t take over sentences other catalogs already know', async () => {
    const { AR_FILES } = await import('../../locales/ar');
    for (const [file, cat] of Object.entries(AR_FILES)) {
      if (file === 'e-notices.json') continue;
      for (const key of Object.keys(cat)) {
        if (/^\w+\|/.test(key)) continue;
        const sample = key.replace(/\{(\w+)\}/g, (_, n: string) => `«${n}»`);
        const d = describeText(sample);
        if (d && Object.prototype.hasOwnProperty.call(NOTICES, d.k)) expect.fail(`${file}: "${key}" is matched by the notice key "${d.k}"`);
      }
    }
  });
});

describe('task dependencies (18 Dec 2026): the "Ready to start" notice in Arabic', () => {
  it('its title is a notice key with Arabic', () => {
    expectArabic(READY_TITLE);
  });
});
