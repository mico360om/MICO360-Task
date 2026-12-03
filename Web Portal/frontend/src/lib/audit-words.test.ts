import { describe, it, expect } from 'vitest';
import { auditActionWords } from './audit-words';

describe('auditActionWords (go-live: the Audit log in plain words)', () => {
  it('known codes read as a short sentence, whatever their case', () => {
    expect(auditActionWords('USER.PASSWORD.FIRST_CHANGE')).toBe('Changed first password');
    expect(auditActionWords('user.password.first_change')).toBe('Changed first password');
    expect(auditActionWords('member.add')).toBe('Added project member');
    expect(auditActionWords('user.status')).toBe('Changed account status');
    expect(auditActionWords('auth.two_step.code_sent')).toBe('Sent two-step sign-in code');
    expect(auditActionWords('portal.task.sent_back')).toBe('Client sent a task back');
    expect(auditActionWords('template.project.create')).toBe('Created project template');
  });

  it('anything else: the verb first, then what it was done to', () => {
    expect(auditActionWords('ai.model.create')).toBe('Created AI model');
    expect(auditActionWords('training.course.publish')).toBe('Published training course');
    expect(auditActionWords('task.archived')).toBe('Archived task');
    expect(auditActionWords('USER_CREATED')).toBe('Created user');
    expect(auditActionWords('INSPECTION-FORM.CREATED')).toBe('Created inspection form');
    expect(auditActionWords('notify.holiday.add')).toBe('Added notification holiday');
  });

  it('a code with no verb it knows: its words, in sentence case — never empty', () => {
    expect(auditActionWords('widget.gizmo')).toBe('Widget gizmo');
    expect(auditActionWords('SYSTEM')).toBe('System');
    expect(auditActionWords('')).toBe('Unknown action');
  });
});
