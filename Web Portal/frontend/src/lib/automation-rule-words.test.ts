import { describe, it, expect } from 'vitest';
import { blankRule, newAction, newTrigger, ruleProblem, splitNames } from './automation-rule-words';
import { buildTimeline, ruleRanText } from './activity-feed';
import { detailOf } from './activity-lines';

describe('rule form words', () => {
  it('a blank rule needs only a name to be ready', () => {
    const r = blankRule('c1');
    expect(ruleProblem(r)).toBe('Give the rule a name.');
    expect(ruleProblem({ ...r, name: 'Tell the manager' })).toBeNull();
  });

  it('names the first thing to fix, by action', () => {
    const r = { ...blankRule('c1'), name: 'x' };
    expect(ruleProblem({ ...r, projectIds: [] })).toBe('Pick at least one project, or choose all projects.');
    expect(ruleProblem({ ...r, trigger: { type: 'OVERDUE', days: 0, workingDays: false } })).toBe('Overdue by: 1 to 365 days.');
    expect(ruleProblem({ ...r, actions: [] })).toBe('Add at least one action.');
    expect(ruleProblem({ ...r, actions: [newAction('NOTIFY'), newAction('ADD_WATCHER')] })).toBe('Pick a person (action 2).');
    expect(ruleProblem({ ...r, actions: [{ type: 'NOTIFY', groups: [], userIds: [], message: null }] })).toBe('Choose who to notify.');
  });

  it('new triggers and actions come with their usual settings', () => {
    expect(newTrigger('OVERDUE')).toEqual({ type: 'OVERDUE', days: 3, workingDays: false });
    expect(newTrigger('COMMENT_ADDED')).toEqual({ type: 'COMMENT_ADDED' });
    expect(newAction('SET_PRIORITY')).toEqual({ type: 'SET_PRIORITY', priority: 'HIGH' });
  });

  it('splits comma lists, each name once', () => {
    expect(splitNames(' Site, office ,, site,Office ')).toEqual(['Site', 'office']);
  });
});

describe('a rule’s history line', () => {
  const entry = { id: 'a1', action: 'RULE_RAN', actorName: 'Automatic rule: Late work', meta: { did: ['Notified Sara Ali and Omar Said.', 'Added the tag “Site”.'] } };
  it('reads as what the rule did, after its name', () => {
    expect(ruleRanText(entry)).toBe('notified Sara Ali and Omar Said; added the tag “Site”');
    expect(buildTimeline([entry])[0]).toMatchObject({ actorName: 'Automatic rule: Late work', text: 'notified Sara Ali and Omar Said; added the tag “Site”' });
  });
  it('on the Activity page too', () => {
    expect(detailOf({ id: 'a1', taskId: 't1', projectId: 'p1', userId: 'u', action: 'RULE_RAN', createdAt: '', meta: entry.meta })).toBe('Notified Sara Ali and Omar Said. Added the tag “Site”.');
  });
});

describe('more options (16 Dec 2026)', () => {
  it('checks the new parts before saving', async () => {
    const { blankRule: blank, ruleProblem: problem, newAction: act } = await import('./automation-rule-words');
    const r = { ...blank('c1'), name: 'x' };
    expect(problem({ ...r, trigger: { type: 'STALE', days: 0 } })).toBe('No update for: 1 to 365 days.');
    expect(problem({ ...r, trigger: { type: 'SCHEDULE', every: 'DAY', weekday: 0, monthDay: 1, time: '25:00' } })).toBe('Type the time, such as 08:00.');
    expect(problem({ ...r, trigger: { type: 'OVERDUE', days: 3, workingDays: false }, delayMinutes: 60 })).toMatch(/A delay can be used only/);
    expect(problem({ ...r, delayMinutes: 8 * 1440 })).toBe('Wait: 1 minute to 7 days.');
    expect(problem({ ...r, actions: [{ type: 'ROUND_ROBIN', userIds: ['u1'] }] })).toBe('Pick at least two people to take turns.');
    expect(problem({ ...r, actions: [act('CREATE_TASK'), { type: 'CREATE_TASK', title: 'x', projectId: null, assign: 'PERSON', userId: null, dueDays: null }] })).toBe('Pick who the follow-up task is for (action 2).');
    expect(problem({ ...r, conditions: { ...r.conditions, fields: [{ field: 'Site', op: 'EQUALS', value: '' }] } })).toBe('Type the value the custom field is compared with.');
    expect(problem({ ...r, conditions: { ...r.conditions, fields: [{ field: 'Site', op: 'EMPTY', value: '' }] } })).toBeNull();
  });

  it('a delay as an amount and a unit', async () => {
    const { delayParts, delayMinutesOf } = await import('./automation-rule-words');
    expect(delayParts(120)).toEqual({ amount: 2, unit: 'HOURS' });
    expect(delayParts(2880)).toEqual({ amount: 2, unit: 'DAYS' });
    expect(delayParts(45)).toEqual({ amount: 45, unit: 'MINUTES' });
    expect(delayMinutesOf(3, 'DAYS')).toBe(4320);
  });

  it('every ready-made rule is ready to save once a company is picked, and reads as a sentence', async () => {
    const { RULE_TEMPLATES, fromTemplate, ruleProblem: problem } = await import('./automation-rule-words');
    const { ruleSummary } = await import('./automation-rule-sentence');
    for (const tpl of RULE_TEMPLATES) {
      const r = fromTemplate(tpl, 'c1');
      expect(problem(r), tpl.id).toBeNull();
      expect(ruleSummary(r)).toMatch(/\.$/);
    }
    expect(ruleSummary(fromTemplate(RULE_TEMPLATES.find((x) => x.id === 'done-archive')!, 'c1'), undefined, { company: 'Contoso' })).toBe(
      'When a task is marked Done in any Contoso project, wait 7 days, then archive it.',
    );
  });

  it('a duplicate is a copy, switched off; blank rows are dropped before saving', async () => {
    const { copyOf, cleanRule, blankRule: blank, NO_CONDITIONS } = await import('./automation-rule-words');
    const saved = { ...blank('c1'), name: 'Late work', id: 'r1', summary: '', position: 0, counts: { week: 0, month: 0 }, createdById: 'me', updatedById: null, lastRunAt: null, runCount: 0, createdAt: '', updatedAt: '' };
    expect(copyOf(saved)).toMatchObject({ name: 'Late work (copy)', enabled: false, companyId: 'c1' });
    const clean = cleanRule({ ...blank('c1'), name: ' x ', conditions: { ...NO_CONDITIONS, tags: [' Site ', 'site', ''] }, actions: [{ type: 'ADD_CHECKLIST', list: ' ', items: [' Check gate ', ''] }] });
    expect(clean).toMatchObject({ name: 'x', conditions: { tags: ['Site'] }, actions: [{ type: 'ADD_CHECKLIST', list: null, items: ['Check gate'] }] });
  });
});

describe('Send SMS / WhatsApp in the rule form (16 Dec 2026)', () => {
  it('starts with the assignees and a short message; needs someone and a message of up to 300 characters', () => {
    const r = { ...blankRule('c1'), name: 'Text the crew' };
    expect(newAction('SEND_TEXT')).toEqual({ type: 'SEND_TEXT', assignees: true, userIds: [], message: '{task} needs your attention.' });
    expect(ruleProblem({ ...r, actions: [newAction('SEND_TEXT')] })).toBeNull();
    expect(ruleProblem({ ...r, actions: [{ type: 'SEND_TEXT', assignees: false, userIds: [], message: 'Hi' }] })).toBe('Choose who gets the text.');
    expect(ruleProblem({ ...r, actions: [{ type: 'SEND_TEXT', assignees: false, userIds: ['u1'], message: '  ' }] })).toBe('Type the text message.');
    expect(ruleProblem({ ...r, actions: [{ type: 'SEND_TEXT', assignees: true, userIds: [], message: 'x'.repeat(301) }] })).toBe('A text message is at most 300 characters.');
  });
});
