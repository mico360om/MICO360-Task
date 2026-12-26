import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { RULE_GUIDE, ruleById } from './rule-guide';
import { LEVELS } from './rule-access';
import { DELETE_NOT_ALLOWED, DELETE_SERIES_NOT_ALLOWED, mayDeleteTask } from '../../tasks/task-delete-rule';
import { SUPER_URGENT_WORDS } from '../../tasks/task-service';
import { MAX_MERGE_TASKS, MIN_MERGE_TASKS } from '../../task-merge/merge-rules';
import { DEFAULT_CARRY_STATUSES } from '../../tasks/board-date';
import { DEFAULT_POLICY, POLICY_KINDS } from '../../notify-policy/policy';
import { MAX_PAUSE_MS } from '../../notify-policy/person-prefs';
import { REASON_GROUP } from '../../dashboard/priorities';
import { BEHIND_POINTS, FAR_BEHIND_POINTS, NO_ACTIVITY_DAYS, RED_LATE_MIN, RED_LATE_SHARE, RED_MISSING_CHECKS } from '../../management/management-rules';
import { BLOCKED_OVER_DAYS, BLOCKED_RED, WORKLOAD_MIN, WORKLOAD_SHARE } from '../../project-health/health-facts';
import { MAX_ACTIONS, MAX_RULES_PER_COMPANY } from '../../automation/rule-definition';
import { WAIT_CATEGORIES } from '../../tasks/task-approval';
import { TASK_SMS_KINDS, EXTRA_SMS_KINDS } from '../../sms/sms-text';
import { PROJECT_ARCHIVED_MESSAGE, TASK_ARCHIVED_MESSAGE } from '../../companies/archive-guard';
import { managesProject } from '../../projects/project-managers';
import { isStart, START_EARLY_MESSAGE } from '../../tasks/start-early';
import { READY_TITLE } from '../../tasks/ready-to-start';

const SRC = path.resolve(__dirname, '../../..');
const source = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const en = (id: string) => ruleById(id)!.text.en;
const ar = (id: string) => ruleById(id)!.text.ar;
const ARABIC = /[؀-ۿ]/;

describe('the rule guide: every entry is whole', () => {
  it('unique ids, a valid audience and owner, keywords, English and Arabic, and real code paths', () => {
    expect(new Set(RULE_GUIDE.map((r) => r.id)).size).toBe(RULE_GUIDE.length);
    for (const r of RULE_GUIDE) {
      expect(LEVELS).toContain(r.audience);
      expect(['project', 'company']).toContain(r.owner);
      expect(r.keywords.length).toBeGreaterThan(2);
      expect(r.title.en.length).toBeGreaterThan(3);
      expect(r.title.ar).toMatch(ARABIC);
      expect(r.text.en.length).toBeGreaterThan(60);
      expect(r.text.ar).toMatch(ARABIC);
      // Short enough to read in one answer (and to keep a lookup's result small).
      expect(r.text.en.length).toBeLessThan(900);
      expect(r.code.length).toBeGreaterThan(0);
      for (const file of r.code) expect(fs.existsSync(path.join(SRC, file)), `${r.id}: ${file}`).toBe(true);
      if (r.where) expect(LEVELS).toContain(r.where.level);
    }
  });

  it('covers the topics the owner named', () => {
    const ids = RULE_GUIDE.map((r) => r.id);
    for (const id of ['task-delete', 'task-edit', 'task-move', 'task-merge', 'approvals', 'recurring', 'automatic-rules', 'notifications', 'quiet-hours', 'project-health', 'my-priorities', 'board', 'meetings', 'rooms', 'client-view', 'multi-company', 'manager-role']) {
      expect(ids).toContain(id);
    }
  });

  it('covers the features of 1.47 to 1.51', () => {
    for (const id of ['monthly-reports', 'departments', 'birthdays', 'profile-setup', 'stars-bookmarks', 'send-reminder', 'activity-page']) expect(ruleById(id)?.audience).toBe('everyone');
    expect(ruleById('monthly-reports-setup')!.audience).toBe('admin');
  });

  it('monthly reports: the rules as the code has them', async () => {
    const { allowed, REVIEW_WAIT_WORKING_DAYS } = await import('../../monthly-reports/status-rules');
    const { approvalOpensOn } = await import('../../monthly-reports/cycle-rules');
    expect(approvalOpensOn('2026-12')).toBe('2027-01-02');
    expect(en('monthly-reports')).toContain('day 2 of the next month');
    expect(allowed('approve', { admin: true, submitter: false, reviewer: true, isOwnSubmission: true })).toBe(false);
    expect(allowed('reopen', { admin: false, submitter: true, reviewer: true, isOwnSubmission: false })).toBe(false);
    expect(en('monthly-reports')).toContain(`${REVIEW_WAIT_WORKING_DAYS} working days`);
  });

  it('management reports: a company Manager builds and sends, an administrator approves (as the code has it)', async () => {
    const { COMPANY_MANAGER_OPEN } = await import('../../auth/company-manager');
    for (const key of ['POST /management-reports/build', 'PUT /management-reports/:id/summary', 'PUT /management-reports/:id/notes', 'POST /management-reports/:id/ask-approval', 'POST /management-reports/:id/send']) expect(COMPANY_MANAGER_OPEN[key], key).toBeDefined();
    expect(Object.keys(COMPANY_MANAGER_OPEN).filter((k) => /\/management-reports\/.*(approve|settings)/.test(k))).toEqual([]);
    expect(ruleById('management-reports')!.audience).toBe('manager');
    expect(en('management-reports')).toMatch(/Only an administrator approves/);
    expect(en('management-reports')).toMatch(/"All companies" report.*stay with administrators/);
    expect(ar('management-reports')).toContain('ولا يعتمده إلا مسؤول');
    expect(en('manager-role')).toContain('management reports and sends them once an administrator has approved them');
    expect(en('monthly-reports-setup')).toContain('An administrator approves it before it is sent');
  });

  it('administrator-only setup stays administrator-only (SMS gateway, AI, company notification rules)', () => {
    expect(ruleById('sms-gateway')!.audience).toBe('admin');
    expect(ruleById('ai-settings')!.audience).toBe('admin');
    expect(ruleById('notification-company-rules')!.audience).toBe('admin');
    expect(ruleById('automatic-rules-setup')!.audience).toBe('manager');
    expect(ruleById('manager-role')!.audience).toBe('manager');
  });
});

describe('the rule guide follows the code (drift)', () => {
  it('backups: for administrators, every frequency the page offers and the default number of copies', async () => {
    const { BACKUP_FREQUENCIES, defaultBackupSettings } = await import('../../backups/backup-settings');
    expect(ruleById('backups')!.audience).toBe('admin');
    expect([...BACKUP_FREQUENCIES].sort()).toEqual(['12h', '6h', 'daily', 'hourly', 'monthly', 'weekly']);
    const d = defaultBackupSettings(true);
    expect(en('backups')).toContain(`${d.keepDaily} daily, ${d.keepWeekly} weekly and ${d.keepManual} manual copies`);
  });

  it('task delete: the refusal words and the rule itself', () => {
    expect(en('task-delete')).toContain(DELETE_NOT_ALLOWED);
    expect(en('task-delete')).toContain(DELETE_SERIES_NOT_ALLOWED);
    // "its creator, or the one person it's assigned to" — still the rule.
    expect(mayDeleteTask({ viewerId: 'a', mayManage: true, createdById: 'b', assigneeIds: ['a'] })).toBe(true);
    expect(mayDeleteTask({ viewerId: 'a', mayManage: true, createdById: 'b', assigneeIds: ['a', 'c'] })).toBe(false);
    expect(mayDeleteTask({ viewerId: 'a', mayManage: false, createdById: 'a', assigneeIds: [] })).toBe(false);
  });

  it('who runs a project: owner, named manager, MANAGER member (as the entries say)', () => {
    const p = { ownerId: 'o', managerId: 'm', members: [{ userId: 'x', role: 'MANAGER' }, { userId: 'y', role: 'MEMBER' }] };
    expect(['o', 'm', 'x'].every((u) => managesProject(p, u))).toBe(true);
    expect(managesProject(p, 'y')).toBe(false);
    expect(en('roles')).toMatch(/owner, the named manager and the Manager members/);
  });

  it('edit and Super Urgent: the server’s own words', () => {
    expect(en('task-edit')).toContain(SUPER_URGENT_WORDS.set);
    expect(en('task-edit')).toContain(PROJECT_ARCHIVED_MESSAGE);
    expect(en('task-edit')).toContain(TASK_ARCHIVED_MESSAGE);
    expect(en('super-urgent')).toContain(SUPER_URGENT_WORDS.remove);
    // Editing a task = seeing it (app.ts wires canEditTask to canViewTask).
    expect(source('app.ts')).toMatch(/canEditTask: canViewTask/);
  });

  it('merge: the limits', () => {
    expect(en('task-merge')).toContain(`${MIN_MERGE_TASKS} to ${MAX_MERGE_TASKS}`);
    expect(ar('task-merge')).toContain(String(MAX_MERGE_TASKS));
  });

  it('approvals: a waiting task goes to a Review column', () => {
    expect(WAIT_CATEGORIES).toEqual(['REVIEW']);
    expect(en('approvals')).toMatch(/first Review column/);
  });

  it('board: the statuses carried forward', () => {
    expect(en('board')).toContain(DEFAULT_CARRY_STATUSES.join(', '));
  });

  it('My Priorities: the groups and their order', () => {
    expect(REASON_GROUP).toEqual({ overdue: 1, approval: 2, blocking: 3, 'due-today': 4, urgent: 5, 'team-overdue': 6, 'team-blocked': 6, unassigned: 7, 'blocked-status': 8, 'blocked-by': 8, 'due-soon': 9 });
    expect(en('my-priorities')).toContain(`in ${Math.max(...Object.values(REASON_GROUP))} groups`);
  });

  it('project health: every threshold', () => {
    const h = en('project-health');
    for (const n of [FAR_BEHIND_POINTS, BEHIND_POINTS, RED_LATE_MIN, RED_MISSING_CHECKS, BLOCKED_RED, BLOCKED_OVER_DAYS, WORKLOAD_MIN, NO_ACTIVITY_DAYS]) expect(h).toContain(String(n));
    expect(h).toContain(`${Math.round(RED_LATE_SHARE * 100)}%`);
    expect(h).toContain(`${Math.round(WORKLOAD_SHARE * 100)}%`);
    for (const n of [FAR_BEHIND_POINTS, RED_LATE_MIN, NO_ACTIVITY_DAYS]) expect(ar('project-health')).toContain(String(n));
  });

  it('task dependencies: warn only, the stages that start a task, the warning and the notice', () => {
    const e = en('task-dependencies');
    expect(e).toContain(START_EARLY_MESSAGE);
    expect(e).toContain(READY_TITLE);
    expect(e).toMatch(/never refused/);
    // Owner (18 Dec 2026): "from Backlog, To Do or Blocked into In Progress, Review or Done"; moving into Blocked is not a start.
    for (const from of ['BACKLOG', 'TODO', 'BLOCKED']) for (const to of ['IN_PROGRESS', 'REVIEW', 'DONE']) expect(isStart(from, to)).toBe(true);
    expect(isStart('TODO', 'BLOCKED')).toBe(false);
    expect(e).toMatch(/from Backlog, To Do or Blocked into In Progress, Review or Done/);
    expect(e).toMatch(/Moving it into Blocked is not a start/);
    // Review: by a move to another project too; and told each time it becomes ready.
    expect(e).toMatch(/to another project/);
    expect(e).toMatch(/each time it becomes ready/);
    expect(ruleById('task-dependencies')!.audience).toBe('everyone');
    expect(ar('task-dependencies')).toMatch(ARABIC);
  });

  it('notifications: the kinds, the required defaults, the escalation days and Pause', () => {
    expect(POLICY_KINDS).toEqual(['assigned', 'dueSoon', 'reminders', 'overdue', 'escalation', 'escalationAdmin', 'approvals', 'approvalWaiting', 'inactivity', 'mentions', 'comments', 'status', 'projectAdded', 'meetings', 'training', 'appreciation', 'readyToStart', 'birthdayGreeting', 'birthdays', 'monthlyReports', 'profileReminders', 'learning']);
    expect(en('notifications')).toContain(`${POLICY_KINDS.length} kinds`);
    expect(en('notification-company-rules')).toContain(DEFAULT_POLICY.required.join(', '));
    const e = en('escalation');
    for (const n of [DEFAULT_POLICY.escalation.step1Days, DEFAULT_POLICY.escalation.step2Days, DEFAULT_POLICY.approvals.step1Days, DEFAULT_POLICY.inactivity.assigneeDays, DEFAULT_POLICY.inactivity.managerDays]) expect(e).toContain(String(n));
    expect(en('quiet-hours')).toContain(`up to ${MAX_PAUSE_MS / 86_400_000} days`);
  });

  it('automatic rules: the limits, and who manages them (administrators and Managers)', () => {
    expect(en('automatic-rules-setup')).toContain(`up to ${MAX_ACTIONS} actions`);
    expect(en('automatic-rules-setup')).toContain(`at most ${MAX_RULES_PER_COMPANY} rules`);
    expect(source('modules/automation/rule-routes.ts')).toMatch(/requireRoles\('ADMIN', 'MANAGER'\)/);
    expect(en('automatic-rules')).toMatch(/administrators and company Managers/);
  });

  it('SMS: the kinds of text, and the gateway is administrators’ only', () => {
    expect(TASK_SMS_KINDS).toEqual(['ASSIGNED', 'BECAME', 'BEFORE', 'OVERDUE']);
    expect(EXTRA_SMS_KINDS).toEqual(['MEETING', 'SIGNIN', 'APPROVAL', 'URGENT_OVERDUE', 'SYSTEM', 'RULE']);
    expect(en('sms-alerts')).toContain(`${TASK_SMS_KINDS.length} moments`);
    expect(source('modules/sms/sms-routes.ts')).toMatch(/requireRoles\('ADMIN'\)/);
    expect(source('modules/ai/ai-config-routes.ts')).toMatch(/requireRoles\('ADMIN'\)/);
    expect(source('modules/notify-policy/policy-routes.ts')).toMatch(/requireRoles\('ADMIN'\)/);
  });
  it('calendar events: who adds them (as calendar-events says) and the number of own calendars', async () => {
    const { MAX_LINKS_PER_PERSON } = await import('../../calendar-links/calendar-link-service');
    const entry = ruleById('calendar-events')!;
    expect(entry.text.en).toContain(`up to ${MAX_LINKS_PER_PERSON}`);
    expect(entry.text.en).toContain('seen only by that person');
    expect(source('modules/calendar/calendar-events.ts')).toContain('Only whoever runs this project adds its events.');
    expect(source('modules/calendar/calendar-events.ts')).toContain('Only the company’s administrators and Managers add company-wide events.');
  });
});
