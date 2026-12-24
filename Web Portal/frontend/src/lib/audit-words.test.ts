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

  it('24 Dec 2026: a backup copy deleted, the error log exported', () => {
    expect(auditActionWords('backup.delete')).toBe('Deleted a backup copy');
    expect(auditActionWords('error-log.exported')).toBe('Exported the error log');
  });

  it('1.29: a building’s companies', () => {
    expect(auditActionWords('building.companies')).toBe('Changed building’s companies');
    expect(auditActionWords('building.create')).toBe('Created building');
  });

  it('QA 1.28: every new 1.28 code reads in plain words', () => {
    expect(auditActionWords('import.undo')).toBe('Undid an import');
    expect(auditActionWords('import.tasks')).toBe('Imported tasks');
    expect(auditActionWords('import.users')).toBe('Imported people');
    expect(auditActionWords('import.guests')).toBe('Imported guest contacts');
    expect(auditActionWords('import.projects')).toBe('Imported projects');
    expect(auditActionWords('auth.device.signed_out')).toBe('Signed out a device');
    expect(auditActionWords('auth.device.signed_out_others')).toBe('Signed out other devices');
    expect(auditActionWords('auth.device.signed_out_all')).toBe('Signed out every device');
    expect(auditActionWords('calendar_feed.made')).toBe('Made a calendar link');
    expect(auditActionWords('calendar_feed.reset')).toBe('Made a new calendar link');
    expect(auditActionWords('calendar_feed.turned_off')).toBe('Turned the calendar link off');
  });
});
