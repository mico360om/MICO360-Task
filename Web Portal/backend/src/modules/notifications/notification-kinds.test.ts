import { describe, it, expect } from 'vitest';
import { NOTIFICATION_KINDS, KIND_KEYS, typesOfKinds, kindOfType, unreadByKind, encodeNotificationCursor, decodeNotificationCursor } from './notification-kinds';
import { ValidationError } from '../../lib/http-errors';

describe('the Notifications page’s type chips (1.22)', () => {
  it('nine chips, in the page’s order, each made of the notification types the server sends', () => {
    expect(KIND_KEYS).toEqual(['mentions', 'assigned', 'due', 'comments', 'approvals', 'meetings', 'training', 'birthdays', 'monthlyReports']);
    expect(NOTIFICATION_KINDS).toEqual({
      mentions: ['MENTION', 'CHAT_MENTION'],
      assigned: ['TASK_ASSIGNED'],
      // Notification & Scheduling: escalation step 2 and inactivity join "due", approvals waiting "approvals".
      due: ['TASK_DUE_SOON', 'TASK_OVERDUE', 'TASK_ESCALATION', 'TASK_ESCALATION_ADMIN', 'TASK_INACTIVE', 'TASK_REMINDER', 'TASK_REMINDER_MANUAL'],
      comments: ['TASK_COMMENT'],
      approvals: ['TASK_APPROVAL', 'TASK_CLIENT_SIGN_OFF', 'TASK_APPROVAL_WAITING'],
      meetings: ['MEETING_REMINDER', 'MEETING_ROOM'], // 1.28: a meeting's room was taken
      // Training Center (R13): assignments, due and overdue training (and escalations), certificates expiring, questions.
      training: ['TRAINING_ASSIGNED', 'TRAINING_DUE_SOON', 'TRAINING_OVERDUE', 'TRAINING_EXPIRING', 'TRAINING_QUESTION', 'TRAINING_REMINDER'],
      // Birthdays (20 Dec 2026): the greeting and the daily list.
      birthdays: ['BIRTHDAY_GREETING', 'BIRTHDAYS', 'BIRTHDAYS_TEAM', 'BIRTHDAY_ASK'],
      monthlyReports: ['MONTHLY_REPORT_OPEN', 'MONTHLY_REPORT_DUE', 'MONTHLY_REPORT_OVERDUE', 'MONTHLY_REPORT_SUBMITTED', 'MONTHLY_REPORT_REVIEW_WAITING', 'MONTHLY_REPORT_RETURNED', 'MONTHLY_REPORT_APPROVED', 'MONTHLY_REPORT_REOPENED', 'MANAGEMENT_REPORT_READY', 'MANAGEMENT_REPORT_APPROVAL', 'MANAGEMENT_REPORT_APPROVED'],
    });
  });

  it('no type is in two chips (the chips’ counts add up)', () => {
    const all = Object.values(NOTIFICATION_KINDS).flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it('chips → their types, in order, once each; none = every type', () => {
    expect(typesOfKinds(['due', 'mentions'])).toEqual(['MENTION', 'CHAT_MENTION', 'TASK_DUE_SOON', 'TASK_OVERDUE', 'TASK_ESCALATION', 'TASK_ESCALATION_ADMIN', 'TASK_INACTIVE', 'TASK_REMINDER', 'TASK_REMINDER_MANUAL']);
    expect(typesOfKinds(['comments', 'comments'])).toEqual(['TASK_COMMENT']);
    expect(typesOfKinds([])).toBeUndefined();
    expect(typesOfKinds(undefined)).toBeUndefined();
  });

  it('a type → its chip; the types in no chip (status changes, direct messages, “added to a project”, the digest) → none', () => {
    expect(kindOfType('CHAT_MENTION')).toBe('mentions');
    expect(kindOfType('TASK_ESCALATION')).toBe('due');
    for (const t of ['TASK_STATUS', 'CHAT_MESSAGE', 'PROJECT_ADDED', 'TASK_DIGEST', 'SOMETHING_NEW']) expect(kindOfType(t)).toBeNull();
  });

  it('unread counts per type → per chip, and the total over every type', () => {
    expect(unreadByKind({ MENTION: 2, CHAT_MENTION: 1, TASK_OVERDUE: 4, TASK_STATUS: 5, MEETING_REMINDER: 1 })).toEqual({
      unread: 13,
      kinds: { mentions: 3, assigned: 0, due: 4, comments: 0, approvals: 0, meetings: 1, training: 0, birthdays: 0, monthlyReports: 0 },
    });
    expect(unreadByKind({})).toEqual({ unread: 0, kinds: { mentions: 0, assigned: 0, due: 0, comments: 0, approvals: 0, meetings: 0, training: 0, birthdays: 0, monthlyReports: 0 } });
    expect(unreadByKind({ TRAINING_OVERDUE: 2 }).kinds.training).toBe(2);
  });
});

describe('the list’s cursor: the last row shown (its time and id), opaque to the apps', () => {
  it('round-trips, and differs for two rows of the same moment', () => {
    const at = new Date('2026-11-03T09:05:00.123Z');
    const a = encodeNotificationCursor({ createdAt: at, id: 'ckaaa' });
    const b = encodeNotificationCursor({ createdAt: at, id: 'ckbbb' });
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeNotificationCursor(a)).toEqual({ createdAt: at, id: 'ckaaa' });
  });

  it('none → from the newest; anything else that isn’t one → 400', () => {
    expect(decodeNotificationCursor(undefined)).toBeUndefined();
    expect(decodeNotificationCursor('')).toBeUndefined();
    for (const bad of ['nonsense', Buffer.from('n:not-a-date|x').toString('base64url'), Buffer.from('n:2026-11-03T09:05:00.000Z|').toString('base64url'), Buffer.from('o:20').toString('base64url')]) {
      expect(() => decodeNotificationCursor(bad), bad).toThrow(ValidationError);
    }
  });
});
