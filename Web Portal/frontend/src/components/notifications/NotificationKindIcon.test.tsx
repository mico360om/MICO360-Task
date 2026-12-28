import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { NotificationKindIcon, notificationKindLook } from './NotificationKindIcon';

// 1.22 (§10): the notices of AI work finished in the background have their own icon and name.
describe('the AI notices’ icons', () => {
  it('ready and failed, for the minutes’ AI draft and for MICO AI', () => {
    expect(notificationKindLook('AI_DRAFT_READY')).toEqual({ id: 'ai', name: 'AI draft ready' });
    expect(notificationKindLook('AI_DRAFT_FAILED')).toEqual({ id: 'ai-failed', name: 'AI draft failed' });
    expect(notificationKindLook('MICO_AI_ANSWER')).toEqual({ id: 'ai', name: 'MICO AI answer' });
    expect(notificationKindLook('MICO_AI_FAILED')).toEqual({ id: 'ai-failed', name: 'MICO AI couldn’t answer' });
    const { container } = render(<NotificationKindIcon type="MICO_AI_ANSWER" />);
    expect(container.querySelector('[data-kind-icon="ai"] svg path')).not.toBeNull();
  });
});

// 1.23: a client accepted a task or sent it back (shown with the approvals).
describe('the client sign-off notice’s icon', () => {
  it('has its own name, in the approvals’ colours', () => {
    expect(notificationKindLook('TASK_CLIENT_SIGN_OFF')).toEqual({ id: 'client-sign-off', name: 'Client sign-off' });
    const { container } = render(<NotificationKindIcon type="TASK_CLIENT_SIGN_OFF" />);
    const icon = container.querySelector('[data-kind-icon="client-sign-off"]');
    expect(icon?.className).toContain('text-success');
    expect(icon?.querySelector('svg path')).not.toBeNull();
  });
});

// Notification & Scheduling centre: the new reminders have their own names.
describe('the Notification & Scheduling notices’ icons', () => {
  it('escalation to admins, approval waiting, no activity', () => {
    expect(notificationKindLook('TASK_ESCALATION_ADMIN')).toEqual({ id: 'overdue', name: 'Escalation to admins' });
    expect(notificationKindLook('TASK_APPROVAL_WAITING')).toEqual({ id: 'approval', name: 'Approval waiting' });
    expect(notificationKindLook('TASK_INACTIVE')).toEqual({ id: 'inactive', name: 'No activity' });
    const { container } = render(<NotificationKindIcon type="TASK_INACTIVE" />);
    expect(container.querySelector('[data-kind-icon="inactive"] svg path')).not.toBeNull();
  });
});

// Training Center: each training notice has its own icon and name.
describe('the Training notices’ icons', () => {
  const TYPES = ['TRAINING_ASSIGNED', 'TRAINING_DUE_SOON', 'TRAINING_OVERDUE', 'TRAINING_REMINDER', 'TRAINING_EXPIRING', 'TRAINING_QUESTION'];
  it('assigned, due soon, overdue, certificate expiring and a question, a reminder by hand — six different icons', () => {
    expect(TYPES.map((t) => notificationKindLook(t))).toEqual([
      { id: 'training-assigned', name: 'Training assigned' },
      { id: 'training-due', name: 'Training due soon' },
      { id: 'training-overdue', name: 'Training overdue' },
      { id: 'training-reminder', name: 'Course reminder' },
      { id: 'training-expiring', name: 'Certificate expiring' },
      { id: 'training-question', name: 'Training question' },
    ]);
    const drawn = TYPES.map((t) => render(<NotificationKindIcon type={t} />).container.querySelector('svg')!.innerHTML);
    expect(new Set(drawn).size).toBe(TYPES.length);
    // Overdue in the one overdue colour.
    expect(render(<NotificationKindIcon type="TRAINING_OVERDUE" />).container.querySelector('[data-kind-icon="training-overdue"]')!.className).toContain('text-overdue');
  });
});

describe('the SMS notices’ icon (12 Dec 2026)', () => {
  it('the SMS phone going offline or coming back has its own phone icon', () => {
    expect(notificationKindLook('SMS_PHONE')).toEqual({ id: 'sms-phone', name: 'SMS phone' });
    expect(notificationKindLook('SMS_NOT_DELIVERED')).toEqual({ id: 'sms-not-delivered', name: 'SMS not delivered' });
  });
});

describe('the monthly report notices’ icons (20 Dec 2026)', () => {
  it('every report notice has a name; returned and overdue in their colours; the management report its own icon', () => {
    const TYPES = ['MONTHLY_REPORT_OPEN', 'MONTHLY_REPORT_DUE', 'MONTHLY_REPORT_OVERDUE', 'MONTHLY_REPORT_SUBMITTED', 'MONTHLY_REPORT_REVIEW_WAITING', 'MONTHLY_REPORT_RETURNED', 'MONTHLY_REPORT_APPROVED', 'MONTHLY_REPORT_REOPENED', 'MANAGEMENT_REPORT_READY', 'MANAGEMENT_REPORT_APPROVAL', 'MANAGEMENT_REPORT_APPROVED'];
    for (const type of TYPES) expect(notificationKindLook(type).id, type).not.toBe('other');
    expect(notificationKindLook('MONTHLY_REPORT_RETURNED')).toEqual({ id: 'monthly-report-returned', name: 'Monthly report returned' });
    expect(notificationKindLook('MANAGEMENT_REPORT_READY')).toEqual({ id: 'management-report', name: 'Management report ready' });
    expect(render(<NotificationKindIcon type="MONTHLY_REPORT_OVERDUE" />).container.querySelector('[data-kind-icon]')!.className).toContain('text-overdue');
  });
});
