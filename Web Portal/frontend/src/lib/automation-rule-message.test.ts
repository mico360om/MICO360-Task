import { describe, it, expect } from 'vitest';
import { insertField, previewDays, previewMessage, reachSentence, SAMPLE, smsAsSent, slimDraft } from './automation-rule-message';

// Automatic rules (17 Dec 2026): the message editor's insert-at-the-cursor, its live preview and the SMS count, and the
// reach sentence ("Applies to 18 projects and may notify 42 people").

describe('inserting a field at the cursor', () => {
  it('replaces the selection, or goes where the cursor is; the cursor lands after it', () => {
    expect(insertField('Late: ', 'task', 6, 6, 200)).toEqual({ value: 'Late: {task}', caret: 12 });
    expect(insertField('A B', 'days', 1, 2, 200)).toEqual({ value: 'A{days}B', caret: 7 });
    expect(insertField('', 'project', 0, 0, 200)).toEqual({ value: '{project}', caret: 9 });
  });
  it('no room within the limit: nothing is inserted', () => {
    expect(insertField('x'.repeat(196), 'task', 196, 196, 200)).toBeNull();
    expect(insertField('x'.repeat(194), 'task', 194, 194, 200)).toEqual({ value: `${'x'.repeat(194)}{task}`, caret: 200 });
  });
});

describe('the preview', () => {
  it('a time rule’s own count is always there (overdue by, due in, no update, waiting)', () => {
    expect(previewDays({ type: 'OVERDUE', days: 2, workingDays: false }, null, true)).toEqual({ days: 2, always: true });
    expect(previewDays({ type: 'DUE_SOON', days: 0 }, null, false)).toEqual({ days: 0, always: true });
  });
  it('otherwise the sample task’s days to its due date, or 3; “without a due date” takes it away', () => {
    expect(previewDays({ type: 'TASK_DONE' }, null, false)).toEqual({ days: SAMPLE.days, always: false });
    expect(previewDays({ type: 'TASK_DONE' }, { key: 'ACME-7', title: 'Pour slab', project: 'Contoso Tower', days: 5, hasDue: true }, false)).toEqual({ days: 5, always: false });
    expect(previewDays({ type: 'TASK_DONE' }, { key: 'ACME-7', title: 'Pour slab', project: 'Contoso Tower', days: null, hasDue: false }, false)).toEqual({ days: SAMPLE.days, always: false });
    expect(previewDays({ type: 'TASK_DONE' }, null, true)).toEqual({ days: null, always: false });
  });
  it('fills as the rule will: a text message writes the task as “#KEY title”', () => {
    const v = { key: 'TSK-128', title: 'Pour slab level 3', project: 'Contoso Tower', days: 3 as number | null, rule: 'Late work' };
    expect(previewMessage('{task} in {project} is {days} days late', v, 'notice')).toBe('TSK-128 · Pour slab level 3 in Contoso Tower is 3 days late');
    expect(previewMessage('{task} needs you', v, 'text')).toBe('#TSK-128 Pour slab level 3 needs you');
    expect(previewMessage('Due in {days} days', { ...v, days: null }, 'notice')).toBe('Due in no due date');
  });
});

describe('a text message as sent', () => {
  it('“MICO360: ” + the message (spaces closed up) + the link; two SMS at most', () => {
    const s = smsAsSent('Hello   there', 'https://task.example.com/tasks/abc');
    expect(s).toEqual({ length: 'MICO360: Hello there https://task.example.com/tasks/abc'.length, limit: 306, unicode: false, cut: false });
    expect(smsAsSent('مرحبا', 'https://x.example/tasks/a')).toMatchObject({ unicode: true, limit: 134 });
    expect(smsAsSent('word '.repeat(70), 'https://x.example/tasks/a').cut).toBe(true);
    // A GSM extension character ([ ] € …) counts two.
    expect(smsAsSent('[]', 'L').length).toBe('MICO360: '.length + 4 + 2);
  });
});

describe('the reach sentence', () => {
  const r = { projects: 18, companyWide: true, people: 42, contacts: 0, tells: true, emails: false };
  it('projects and people', () => {
    expect(reachSentence(r)).toBe('Applies to 18 projects and may notify 42 people.');
    expect(reachSentence({ ...r, projects: 1, people: 1 })).toBe('Applies to 1 project and may notify 1 person.');
  });
  it('outside contacts counted apart', () => {
    expect(reachSentence({ ...r, emails: true, contacts: 5 })).toBe('Applies to 18 projects and may notify 42 people and email 5 outside contacts.');
    expect(reachSentence({ ...r, tells: false, people: 0, emails: true, contacts: 1 })).toBe('Applies to 18 projects and may email 1 outside contact.');
  });
  it('a rule that tells no one says so; no project yet', () => {
    expect(reachSentence({ ...r, tells: false, people: 0 })).toBe('Applies to 18 projects. It doesn’t notify anyone.');
    expect(reachSentence({ ...r, companyWide: false, projects: 0, people: 0 })).toBe('Pick at least one project to see who it reaches.');
  });
});

describe('the draft the reach is asked for', () => {
  it('only what the reach reads (typing a message doesn’t ask again)', () => {
    const d = slimDraft({ companyId: 'c1', projectIds: null, actions: [{ type: 'NOTIFY', groups: ['ADMINS'], userIds: [], message: 'Hi' }, { type: 'SEND_TEXT', assignees: true, userIds: ['u1'], message: 'x' }, { type: 'SET_PRIORITY', priority: 'HIGH' }] });
    expect(d).toEqual({ companyId: 'c1', projectIds: null, actions: [{ type: 'NOTIFY', groups: ['ADMINS'], userIds: [] }, { type: 'SEND_TEXT', userIds: ['u1'], assignees: true }, { type: 'SET_PRIORITY' }] });
  });
});
