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
