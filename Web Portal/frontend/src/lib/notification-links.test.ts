import { describe, it, expect } from 'vitest';
import { notificationTarget } from './notification-links';

describe('notificationTarget — projects', () => {
  it('opens the project someone was added to', () => {
    expect(notificationTarget({ entityType: 'project', entityId: 'p1' })).toEqual({ kind: 'path', to: '/projects/p1' });
  });
});

describe('notificationTarget', () => {
  it('opens the related task (entity type in any case)', () => {
    expect(notificationTarget({ entityType: 'task', entityId: 't1' })).toEqual({ kind: 'task', taskId: 't1' });
    expect(notificationTarget({ entityType: 'TASK', entityId: 't2' })).toEqual({ kind: 'task', taskId: 't2' });
  });

  it('opens the conversation a chat notification is about (not just the Chat page)', () => {
    expect(notificationTarget({ entityType: 'conversation', entityId: 'c1' })).toEqual({ kind: 'path', to: '/chat?conversation=c1' });
    expect(notificationTarget({ entityType: 'conversation', entityId: null })).toEqual({ kind: 'path', to: '/chat' });
  });

  // 1.22 (§10): MICO AI's answer (or its failure) opens the chat; the AI's minutes draft opens the meeting.
  it('opens the MICO AI chat an answer was written in, and the meeting whose minutes the AI drafted', () => {
    expect(notificationTarget({ entityType: 'mico-ai-chat', entityId: 'c 1' })).toEqual({ kind: 'path', to: '/mico-ai?chat=c%201' });
    expect(notificationTarget({ entityType: 'mico-ai-chat', entityId: null })).toEqual({ kind: 'path', to: '/mico-ai' });
    expect(notificationTarget({ entityType: 'meeting', entityId: 'm1' })).toEqual({ kind: 'path', to: '/meetings/m1' });
    expect(notificationTarget({ entityType: 'room-approvals', entityId: null })).toEqual({ kind: 'path', to: '/admin/room-approvals' });
    expect(notificationTarget({ entityType: 'rooms', entityId: null })).toEqual({ kind: 'path', to: '/rooms' });
    expect(notificationTarget({ entityType: 'room-tablets', entityId: null })).toEqual({ kind: 'path', to: '/admin/rooms' });
  });

  it('ignores notifications with nothing to open', () => {
    expect(notificationTarget({ entityType: 'digest', entityId: null })).toBeNull();
    expect(notificationTarget({ entityType: null, entityId: null })).toBeNull();
  });
});

describe('notificationTarget — several reminders in one notice (Notification & Scheduling)', () => {
  it('opens My Tasks, its To approve list, or Management', () => {
    expect(notificationTarget({ entityType: 'my-tasks', entityId: null })).toEqual({ kind: 'path', to: '/my-tasks' });
    expect(notificationTarget({ entityType: 'approvals', entityId: null })).toEqual({ kind: 'path', to: '/my-tasks#to-approve' });
    expect(notificationTarget({ entityType: 'management', entityId: null })).toEqual({ kind: 'path', to: '/management' });
  });
});

describe('notificationTarget — Training Center', () => {
  it('a course opens its page; several courses My training; escalations the reports; questions the feedback list', () => {
    expect(notificationTarget({ entityType: 'training-course', entityId: 'c 1' })).toEqual({ kind: 'path', to: '/training/courses/c%201' });
    expect(notificationTarget({ entityType: 'training-course', entityId: null })).toEqual({ kind: 'path', to: '/training' });
    expect(notificationTarget({ entityType: 'training-my', entityId: null })).toEqual({ kind: 'path', to: '/training' });
    expect(notificationTarget({ entityType: 'training-overdue', entityId: 'c1' })).toEqual({ kind: 'path', to: '/training/manage?tab=reports' });
    expect(notificationTarget({ entityType: 'training-feedback', entityId: 'f1' })).toEqual({ kind: 'path', to: '/training/manage?tab=feedback' });
  });
});

describe('Mark all read: only what the reader was shown (5c review)', () => {
  it('sends the newest notification’s time as upTo; nothing shown, no time', async () => {
    const { newestShown } = await import('./notification-links');
    expect(newestShown([
      { createdAt: '2026-10-21T09:00:00.000Z' },
      { createdAt: '2026-10-21T10:30:00.000Z' },
      { createdAt: '2026-10-20T08:00:00.000Z' },
    ])).toBe('2026-10-21T10:30:00.000Z');
    expect(newestShown([])).toBeUndefined();
    expect(newestShown(undefined)).toBeUndefined();
    expect(newestShown([{ createdAt: 'not a date' }])).toBeUndefined();
  });

  it('the request carries it (and stays bodyless without one, as before)', async () => {
    const { notificationsApi } = await import('../api/notifications');
    const calls: [string, unknown][] = [];
    const client = { post: async (path: string, body?: unknown) => { calls.push([path, body]); return { data: { ok: true } }; } };
    await notificationsApi(client as never).markAllRead('2026-10-21T10:30:00.000Z');
    await notificationsApi(client as never).markAllRead();
    expect(calls).toEqual([
      ['/notifications/read-all', { upTo: '2026-10-21T10:30:00.000Z' }],
      ['/notifications/read-all', undefined],
    ]);
  });
});

describe('notificationTarget — SMS (12 Dec 2026)', () => {
  it('a bell about the SMS phone opens System Settings → SMS', () => {
    expect(notificationTarget({ entityType: 'sms-settings', entityId: null })).toEqual({ kind: 'path', to: '/admin/settings/sms' });
  });
});

describe('Room AI notices (16 Dec 2026)', () => {
  it('"Still need the room?" opens My bookings at the booking; the weekly no-show list opens Rooms › Insights', () => {
    expect(notificationTarget({ entityType: 'room-check', entityId: 'b1' })).toEqual({ kind: 'path', to: '/rooms?tab=mine&check=b1' });
    expect(notificationTarget({ entityType: 'room-insights', entityId: null })).toEqual({ kind: 'path', to: '/rooms?tab=insights' });
  });
});

describe('Monthly reports (20 Dec 2026)', () => {
  it('a report notice opens the report; the management report notice, the management report', () => {
    expect(notificationTarget({ entityType: 'monthly-report', entityId: 'r 1' })).toEqual({ kind: 'path', to: '/monthly-reports/r%201' });
    expect(notificationTarget({ entityType: 'management-report', entityId: 'm1' })).toEqual({ kind: 'path', to: '/management-reports/m1' });
    expect(notificationTarget({ entityType: 'monthly-report', entityId: null })).toEqual({ kind: 'path', to: '/monthly-reports' });
    expect(notificationTarget({ entityType: 'management-report', entityId: null })).toEqual({ kind: 'path', to: '/management-reports' });
  });
});
