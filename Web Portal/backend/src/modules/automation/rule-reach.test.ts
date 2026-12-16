import { describe, it, expect } from 'vitest';
import { cachedReachFacts, reachDraftSchema, ruleReach, type ReachFacts } from './rule-reach';

// Automatic rules (17 Dec 2026): "Applies to 18 projects and may notify 42 people" — a rule's reach before it is saved.
// Projects: the chosen ones, or every live project of the company. People: the distinct active staff the rule's actions
// could tell (notices, texts, comment notices) across those projects; outside contacts emailed are counted apart.

const PROJECTS: Record<string, string[]> = { c1: ['p1', 'p2', 'p3'] };
/** Open tasks: p1 (Omar assigned, made by Nadia, Sara watching, one contact), p2 (Layla assigned, made by Nadia), p3 none. */
const TASKS = [
  { projectId: 'p1', assignees: ['omar'], creator: 'nadia', watchers: ['sara'], contacts: ['site@fabrikam.example', 'SITE@fabrikam.example'] },
  { projectId: 'p2', assignees: ['layla', 'gone'], creator: 'nadia', watchers: [], contacts: ['pm@northwind.example'] },
];

function fakeFacts(calls: string[] = []): ReachFacts {
  const inScope = (ps: string[]) => TASKS.filter((x) => ps.includes(x.projectId));
  return {
    today: () => '2026-12-16',
    projects: async (companyId, projectIds) => (calls.push('projects'), (PROJECTS[companyId] ?? []).filter((p) => !projectIds || projectIds.includes(p))),
    runners: async (ps) => (calls.push('runners'), ps.flatMap((p) => (p === 'p1' ? ['hana'] : p === 'p2' ? ['hana', 'yusuf'] : ['admin1']))),
    admins: async () => (calls.push('admins'), ['admin1', 'admin2']),
    openTaskPeople: async (ps, want) => {
      calls.push('people');
      const ts = inScope(ps);
      return {
        assignees: want.assignees ? ts.flatMap((x) => x.assignees) : [],
        creators: want.creators ? ts.map((x) => x.creator) : [],
        watchers: want.watchers ? ts.flatMap((x) => x.watchers) : [],
      };
    },
    activeStaff: async (ids) => ids.filter((i) => i !== 'gone'),
    contactEmails: async (ps) => (calls.push('contacts'), new Set(inScope(ps).flatMap((x) => x.contacts.map((c) => c.toLowerCase()))).size),
    sample: async (ps) => (ps.includes('p1') ? { key: 'ACME-7', title: 'Pour slab level 3', project: 'Contoso Tower', dueDay: '2026-12-19' } : null),
  };
}
const draft = (o: Record<string, unknown>) => reachDraftSchema.parse({ companyId: 'c1', projectIds: null, actions: [], ...o });

describe('a rule’s reach', () => {
  it('company-wide: every live project of the company, marked as such', async () => {
    const r = await ruleReach(draft({ actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'] }] }), fakeFacts());
    expect(r).toMatchObject({ projects: 3, companyWide: true, people: 3, contacts: 0, tells: true, emails: false });
  });

  it('chosen projects only; people from the groups, the named people and the texts, each counted once', async () => {
    const r = await ruleReach(
      draft({
        projectIds: ['p1', 'p2'],
        actions: [
          { type: 'NOTIFY', groups: ['ASSIGNEES', 'CREATOR'], userIds: ['sara'] },
          { type: 'SEND_TEXT', assignees: true, userIds: ['yusuf'], message: 'Hi' },
        ],
      }),
      fakeFacts(),
    );
    // omar, layla (assignees; "gone" isn't active), nadia (creator), sara, yusuf.
    expect(r).toMatchObject({ projects: 2, companyWide: false, people: 5 });
  });

  it('watchers and admins; a comment tells the assignees and watchers', async () => {
    expect((await ruleReach(draft({ actions: [{ type: 'NOTIFY', groups: ['WATCHERS', 'ADMINS'] }] }), fakeFacts())).people).toBe(3);
    expect((await ruleReach(draft({ actions: [{ type: 'ADD_COMMENT', text: 'Late' }] }), fakeFacts())).people).toBe(3);
  });

  it('outside contacts are counted apart (each address once)', async () => {
    const r = await ruleReach(draft({ actions: [{ type: 'EMAIL_CONTACTS', message: 'Hello' }] }), fakeFacts());
    expect(r).toMatchObject({ people: 0, contacts: 2, tells: false, emails: true });
  });

  it('a rule that tells no one: nobody, and the people aren’t looked up', async () => {
    const calls: string[] = [];
    const r = await ruleReach(draft({ actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] }), fakeFacts(calls));
    expect(r).toMatchObject({ projects: 3, people: 0, contacts: 0, tells: false, emails: false });
    expect(calls).toEqual(['projects']);
  });

  it('no project chosen yet: nothing, and no one', async () => {
    const r = await ruleReach(draft({ projectIds: [], actions: [{ type: 'NOTIFY', userIds: ['sara'] }] }), fakeFacts());
    expect(r).toMatchObject({ projects: 0, companyWide: false, people: 0, sample: null });
  });

  it('a task to preview the message with: a real open task in scope, its days to the due date', async () => {
    expect((await ruleReach(draft({ actions: [] }), fakeFacts())).sample).toEqual({ key: 'ACME-7', title: 'Pour slab level 3', project: 'Contoso Tower', days: 3, hasDue: true });
    expect((await ruleReach(draft({ projectIds: ['p3'] }), fakeFacts())).sample).toBeNull();
  });

  it('takes a half-made rule as the form has it (an action still being filled in)', () => {
    const d = reachDraftSchema.parse({ companyId: 'c1', name: '', projectIds: null, trigger: { type: 'TASK_DONE' }, actions: [{ type: 'NOTIFY', groups: [], userIds: [], message: null }, { type: 'SEND_TEXT', message: '' }] });
    expect(d.actions).toHaveLength(2);
    expect(reachDraftSchema.safeParse({ companyId: 'c1', actions: Array.from({ length: 9 }, () => ({ type: 'ARCHIVE' })) }).success).toBe(false);
  });

  it('the list’s reach asks each thing once for rules that share it', async () => {
    const calls: string[] = [];
    const facts = cachedReachFacts(fakeFacts(calls));
    const a = draft({ actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS', 'ADMINS'] }] });
    await ruleReach(a, facts);
    await ruleReach(a, facts);
    expect(calls.filter((c) => c === 'runners')).toHaveLength(1);
    expect(calls.filter((c) => c === 'admins')).toHaveLength(1);
    expect(calls.filter((c) => c === 'projects')).toHaveLength(1);
  });
});
