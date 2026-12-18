import { describe, it, expect } from 'vitest';
import { createMicoAiTools, TOOL_NAMES } from '../mico-ai-tools';
import { runTurn, systemPrompt } from '../mico-ai-loop';
import { RULE_TOOL_NAMES, SMS_WORDS, SETTINGS, KIND_WORDS, SENTENCE_MAX, sentences } from './rule-tools';
import { RULE_GUIDE } from './rule-guide';
import { ruleById } from './rule-guide';
import { ADMIN, EMPLOYEE, MANAGER, NOW, OTHER_CO, PM, rulesData, rulesDataPort, rulesPort } from './rules.fixture';
import { DELETE_NOT_ALLOWED, DELETE_SERIES_NOT_ALLOWED } from '../../tasks/task-delete-rule';
import { APPROVAL_WORDS } from '../../tasks/task-service';
import { POLICY_KINDS } from '../../notify-policy/policy';
import { TASK_SMS_KINDS, EXTRA_SMS_KINDS } from '../../sms/sms-text';
import type { Viewer } from '../mico-ai-data';
import type { StoredResult } from '../mico-ai-types';

function setup() {
  const rules = rulesPort();
  const t = createMicoAiTools({ data: rulesDataPort(rulesData()), rules, timeZone: 'Asia/Muscat', now: () => NOW });
  return { rules, t };
}
const ask = async (viewer: Viewer, name: string, args: Record<string, unknown> = {}) => {
  const s = setup();
  const r = await s.t.run(viewer, name, args);
  return { r, json: JSON.stringify(r), rules: s.rules };
};
const row = (r: { rows: Array<{ values: Record<string, unknown> }> }, action: string) => r.rows.find((x) => x.values.action === action)?.values;
const ar: Viewer = { ...EMPLOYEE, lang: 'ar' };

describe('MICO AI rule lookups: the catalogue', () => {
  it('the seven lookups join the catalogue only when the rules port is wired', () => {
    expect(RULE_TOOL_NAMES).toEqual(['explain_rule', 'my_access', 'why_task', 'why_notified', 'why_project_health', 'setting_explained', 'who_to_ask']);
    const without = createMicoAiTools({ data: rulesDataPort(), timeZone: 'Asia/Muscat' });
    expect(without.catalogue.map((c) => c.name)).toEqual([...TOOL_NAMES]);
    expect(setup().t.catalogue.map((c) => c.name)).toEqual([...TOOL_NAMES, ...RULE_TOOL_NAMES]);
    for (const c of setup().t.catalogue.filter((x) => (RULE_TOOL_NAMES as readonly string[]).includes(x.name))) {
      // Short: the fixed rules must stay within MICO360 AI's 32,000 characters (ai-prompt-size.test.ts).
      expect(`${c.purpose} ${c.args}`.length).toBeLessThan(200);
    }
  });

  it('without the port a rule lookup is no tool at all', async () => {
    const without = createMicoAiTools({ data: rulesDataPort(), timeZone: 'Asia/Muscat' });
    expect((await without.run(EMPLOYEE, 'explain_rule', { topic: 'delete' })).error).toMatch(/There is no tool called/);
  });

  it('bad arguments are said, not guessed', async () => {
    const { r } = await ask(EMPLOYEE, 'why_task', {});
    expect(r.error).toMatch(/Check the arguments/);
  });

  it('rule answers are never reused from an earlier question (access may have changed)', async () => {
    const { t } = setup();
    const r = await t.run(EMPLOYEE, 'why_task', { task: 'RIG-1' });
    const kept: StoredResult[] = [{ ...r, id: 'r1', details: undefined } as StoredResult];
    expect(await t.recheck(EMPLOYEE, kept)).toEqual([]);
  });

  it('every rule reaches the model whole: each sentence is short (the loop cuts long strings, not lists)', () => {
    for (const e of RULE_GUIDE) {
      for (const lang of ['en', 'ar'] as const) {
        const parts = sentences(e.text[lang]);
        expect(parts.join(' '), `${e.id} ${lang}`).toBe(e.text[lang].replace(/\s+/g, ' ').trim());
        for (const x of parts) expect(x.length, `${e.id} ${lang}: ${x.slice(0, 60)}`).toBeLessThanOrEqual(SENTENCE_MAX);
        expect(parts.length).toBeLessThanOrEqual(30);
      }
    }
  });

  it('explain_rule gives the full words as sentences, and the model sees them whole', async () => {
    const { r } = await ask(EMPLOYEE, 'explain_rule', { topic: 'quiet hours' });
    const explained = (r.details as { explained: Array<{ rule: string; sentences: string[] }> }).explained;
    expect(explained[0]!.sentences.join(' ')).toBe(ruleById('quiet-hours')!.text.en);
  });

  it('every kind of notice and every text message kind has words (drift)', () => {
    expect(Object.keys(KIND_WORDS).sort()).toEqual([...POLICY_KINDS].sort());
    for (const k of [...TASK_SMS_KINDS, ...EXTRA_SMS_KINDS, 'TEST']) expect(SMS_WORDS[k]).toBeTruthy();
    for (const s of SETTINGS) expect(ruleById(s.rule), s.id).toBeTruthy();
  });
});

describe('explain_rule: own level only', () => {
  it('an employee hears the delete rule in the server’s own words', async () => {
    const { r } = await ask(EMPLOYEE, 'explain_rule', { topic: 'Why can’t I delete a task?' });
    expect(r.rows[0]!.values.explanation).toContain(DELETE_NOT_ALLOWED);
  });

  it('in Arabic for someone who chose Arabic', async () => {
    const { r } = await ask(ar, 'explain_rule', { topic: 'delete task' });
    expect(String(r.rows[0]!.values.explanation)).toMatch(/[؀-ۿ]/);
    expect(r.rows[0]!.values.rule).toBe(ruleById('task-delete')!.title.ar);
  });

  it('Arabic words find the rule too', async () => {
    const { r } = await ask(ar, 'explain_rule', { topic: 'ساعات الهدوء' });
    expect(r.rows[0]!.values.rule).toBe(ruleById('quiet-hours')!.title.ar);
  });

  it('MUST NOT: an employee asking how the SMS gateway is set up hears only who manages it', async () => {
    const { r, json } = await ask(EMPLOYEE, 'explain_rule', { topic: 'SMS gateway setup' });
    expect(r.rows.map((x) => x.values.rule)).not.toContain(ruleById('sms-gateway')!.title.en);
    expect(json).not.toContain('allowed countries');
    expect(json).not.toContain('backup');
    const d = r.details as { notForYou: Array<{ topic: string; managedBy: string[] }> };
    expect(d.notForYou[0]).toMatchObject({ topic: 'SMS gateway setup', managedBy: ['Nadia Karim'] });
  });

  it('MUST NOT: an employee asking about AI settings', async () => {
    const { r, json } = await ask(EMPLOYEE, 'explain_rule', { topic: 'AI settings' });
    expect(r.rows).toHaveLength(0);
    expect(json).not.toContain('request limits');
    expect((r.details as { notForYou: unknown[] }).notForYou).toHaveLength(1);
  });

  it('MUST NOT: admin/Manager-only automatic rule details stay with them; the employee hears that rules exist', async () => {
    const e = await ask(EMPLOYEE, 'explain_rule', { topic: 'automatic rule trigger conditions actions setup' });
    expect(e.json).not.toContain('run in their list order');
    expect((e.r.details as { notForYou: Array<{ managedBy: string[] }> }).notForYou[0]!.managedBy).toEqual(['Nadia Karim', 'Hana Yusuf']);
    const m = await ask(MANAGER, 'explain_rule', { topic: 'automatic rule trigger conditions actions setup' });
    expect(m.r.rows[0]!.values.explanation).toContain('run in their list order');
    const general = await ask(EMPLOYEE, 'explain_rule', { topic: 'automatic rules' });
    expect(general.r.rows[0]!.values.rule).toBe('Automatic rules');
  });

  it('escalations: for people who run projects, not for every employee', async () => {
    expect((await ask(EMPLOYEE, 'explain_rule', { topic: 'escalation' })).r.rows).toHaveLength(0);
    expect((await ask(PM, 'explain_rule', { topic: 'escalation' })).r.rows[0]!.values.rule).toBe('Escalations and reminders to managers');
  });

  it('an administrator reads the administrators’ rules', async () => {
    const { r } = await ask(ADMIN, 'explain_rule', { topic: 'SMS gateway' });
    expect(r.rows[0]!.values.rule).toBe('SMS gateway setup');
    expect(r.detailRefs?.[0]).toMatchObject({ type: 'page', url: '/admin/settings/sms' });
  });

  it('a page link only for someone who may open it', async () => {
    const { r } = await ask(EMPLOYEE, 'explain_rule', { topic: 'quiet hours' });
    expect(r.detailRefs).toEqual([{ type: 'page', id: 'quiet-hours', label: 'My settings → Notifications', url: '/settings#notifications' }]);
  });

  it('never guesses: nothing covers it', async () => {
    const { r } = await ask(EMPLOYEE, 'explain_rule', { topic: 'payroll tax brackets' });
    expect(r.rows).toHaveLength(0);
    expect((r.details as { nothingCovers: string }).nothingCovers).toMatch(/do not guess/);
    expect((r.details as { topicsYouCanAsk: string[] }).topicsYouCanAsk).not.toContain('SMS gateway setup');
  });
});

describe('my_access', () => {
  it('an employee: their role and only their projects', async () => {
    const { r, json } = await ask(EMPLOYEE, 'my_access');
    expect(r.rows.map((x) => x.values.project)).toEqual(['Rig Inspection']);
    expect(r.rows[0]!.values).toMatchObject({ yourRole: 'Member', runsIt: 'No' });
    expect((r.details as { role: string }).role).toBe('Employee');
    expect(json).not.toContain('Fabrikam');
  });

  it('a project owner runs it', async () => {
    const { r } = await ask(PM, 'my_access');
    expect(r.rows[0]!.values).toMatchObject({ project: 'Rig Inspection', yourRole: 'Owner', runsIt: 'Yes' });
    expect((r.details as { role: string }).role).toBe('Employee who runs projects');
  });

  it('a company Manager: every project of their own company, none of another', async () => {
    const { r, json } = await ask(MANAGER, 'my_access');
    expect(r.rows.map((x) => x.values.project)).toEqual(['Contoso Operations', 'Rig Inspection']);
    expect(r.rows.every((x) => x.values.runsIt === 'Yes')).toBe(true);
    expect(json).not.toContain('Fabrikam Rollout');
  });

  it('an administrator: every project', async () => {
    const { r } = await ask(ADMIN, 'my_access');
    expect(r.total).toBe(3);
    expect((r.details as { role: string }).role).toBe('Administrator');
  });
});

describe('why_task: the real checks, per role', () => {
  it('employee: can edit, can’t delete or approve — with the server’s reasons; overdue and first in My Priorities', async () => {
    const { r } = await ask(EMPLOYEE, 'why_task', { task: 'RIG-1' });
    expect(row(r, 'Edit')).toMatchObject({ allowed: 'Yes' });
    expect(row(r, 'Delete')).toMatchObject({ allowed: 'No', why: 'Only administrators and the people who run this project can delete its tasks.' });
    expect(row(r, 'Approve or send back')).toMatchObject({ allowed: 'No', why: 'This task doesn’t need approval.' });
    expect(row(r, 'Move to another project')!.allowed).toBe('No');
    expect(row(r, 'Set or remove Super Urgent')!.allowed).toBe('No');
    const d = r.details as Record<string, unknown>;
    expect(d.overdue).toMatch(/^Overdue: .*2026-12-10.*2026-12-17/);
    expect(d.myPriorities).toMatchObject({ onTheList: true, position: 1 });
    expect(d.askAbout).toBe('Its project is run by Omar Haddad.');
    expect(r.detailRefs).toEqual([{ type: 'task', id: 't1', label: 'RIG-1', url: '?task=t1' }]);
  });

  it('task dependencies: a task not started whose earlier tasks aren’t finished — start with a warning, hidden ones counted', async () => {
    const { r } = await ask(EMPLOYEE, 'why_task', { task: 'RIG-1' });
    expect(row(r, 'Start (move to In Progress)')).toMatchObject({ allowed: 'Yes, with a warning', why: 'Earlier tasks aren’t finished yet: RIG-0 and 1 earlier task you can’t see. You may start anyway; it is recorded in the task’s activity.' });
    const other = await ask(PM, 'why_task', { task: 'RIG-2' });
    expect(row(other.r, 'Start (move to In Progress)')).toBeUndefined();
    // Owner (18 Dec 2026): a task parked in Blocked hasn't started — the same warning.
    const parked = await ask(PM, 'why_task', { task: 'RIG-3' });
    expect(row(parked.r, 'Start (move to In Progress)')).toMatchObject({ allowed: 'Yes, with a warning', why: 'Earlier tasks aren’t finished yet: RIG-1. You may start anyway; it is recorded in the task’s activity.' });
  });

  it('project manager: deletes what they created; not a task someone else made for another person', async () => {
    const own = await ask(PM, 'why_task', { task: 'RIG-1' });
    expect(row(own.r, 'Delete')!.allowed).toBe('Yes');
    const other = await ask(PM, 'why_task', { task: 'RIG-2' });
    expect(row(other.r, 'Delete')).toMatchObject({ allowed: 'No', why: DELETE_NOT_ALLOWED });
    expect(row(other.r, 'Delete the entire series')).toMatchObject({ allowed: 'No', why: DELETE_SERIES_NOT_ALLOWED });
    expect(row(other.r, 'Approve or send back')!.allowed).toBe('Yes');
    expect((other.r.details as { overdue: string }).overdue).toBe('Not overdue: it is waiting for approval.');
    expect((other.r.details as { cameFrom: string }).cameFrom).toMatch(/repeating task \(made from RIG-0\)/);
  });

  it('employee on a task that needs approval: finishing it waits for an approver', async () => {
    const { r } = await ask(EMPLOYEE, 'why_task', { task: 'RIG-2' });
    expect(row(r, 'Approve or send back')).toMatchObject({ allowed: 'No', why: APPROVAL_WORDS.notApprover });
    expect(row(r, 'Delete the entire series')!.allowed).toBe('No');
  });

  it('MUST NOT: an employee hears that an automatic rule made a task, but not which rule', async () => {
    const { r, json } = await ask(EMPLOYEE, 'why_task', { task: 'RIG-3' });
    expect(json).not.toContain('Escalate late pressure tests');
    expect((r.details as { cameFrom: string }).cameFrom).toMatch(/automatic rule of your company .*Nadia Karim, Hana Yusuf/);
    expect((r.details as { board: { why: string } }).board.why).toMatch(/switched off in Manage columns/);
  });

  it('a Manager of that company hears the rule’s name', async () => {
    const { r } = await ask(MANAGER, 'why_task', { task: 'RIG-3' });
    expect((r.details as { cameFrom: string }).cameFrom).toBe('Created by the automatic rule “Escalate late pressure tests”.');
    expect(row(r, 'Delete')!.allowed).toBe('Yes'); // runs it, and created it
  });

  it('MUST NOT: a task the person can’t see — never named, never described', async () => {
    for (const v of [EMPLOYEE, PM, MANAGER]) {
      const { r, json } = await ask(v, 'why_task', { task: 'FAB-1' });
      expect(r.error).toBe('No task you can see matches “FAB-1”.');
      expect(json).not.toContain('secret');
    }
    const { r } = await ask(ADMIN, 'why_task', { task: 'FAB-1' });
    expect(row(r, 'Delete')).toMatchObject({ allowed: 'No', why: DELETE_NOT_ALLOWED });
    expect(row(r, 'Move to another project')!.allowed).toBe('Yes');
  });
});

describe('why_notified: only the person’s own', () => {
  it('their latest notice: what sent it, their channels now, where to change it', async () => {
    const { r } = await ask(EMPLOYEE, 'why_notified', { text: 'overdue' });
    const d = r.details as Record<string, unknown>;
    expect(d.event).toBe(KIND_WORDS.overdue);
    expect(d.yourChannelsNow).toEqual({ bell: true, push: true, email: false });
    expect(r.detailRefs?.map((x) => x.type)).toEqual(['task', 'page']);
  });

  it('a required kind: who to ask to change it', async () => {
    const { r } = await ask(PM, 'why_notified', {});
    expect((r.details as { toChangeRequired: { managedBy: string[] } }).toChangeRequired.managedBy).toEqual(['Nadia Karim']);
  });

  it('a text message', async () => {
    const { r } = await ask(EMPLOYEE, 'why_notified', { channel: 'sms' });
    expect((r.details as { event: string }).event).toBe(SMS_WORDS.BECAME);
    expect((r.details as { yourSmsSwitches: unknown }).yourSmsSwitches).toBeTruthy();
  });

  it('MUST NOT: another person’s notification is never found, even by its id', async () => {
    const { r, json } = await ask(EMPLOYEE, 'why_notified', { notice: 'n-layla-secret' });
    expect(r.error).toMatch(/Only your own/);
    expect(json).not.toContain('FAB-1');
  });

  it('a rule’s notice: the rule’s name only for someone who manages that company’s rules', async () => {
    const e = await ask(EMPLOYEE, 'why_notified', { notice: 'n-sara-rule' });
    expect((e.r.details as { sentBy: { automaticRule: string; managedBy: string[] } }).sentBy).toMatchObject({ automaticRule: 'an automatic rule of your company', managedBy: ['Nadia Karim', 'Hana Yusuf'] });
    const m = await ask(MANAGER, 'why_notified', { notice: 'n-hana-rule' });
    expect((m.r.details as { sentBy: { automaticRule: string } }).sentBy.automaticRule).toBe('Escalate late pressure tests');
  });
});

describe('why_project_health', () => {
  it('the health reasons of a project they see', async () => {
    const { r } = await ask(EMPLOYEE, 'why_project_health', { project: 'RIG' });
    expect(r.title).toBe('Rig Inspection: health AMBER');
    expect(r.rows[0]!.values).toEqual({ level: 'AMBER', reason: '1 late task' });
  });

  it('MUST NOT: another company’s project, even for a Manager', async () => {
    for (const v of [EMPLOYEE, MANAGER]) {
      const { r, json } = await ask(v, 'why_project_health', { project: 'FAB' });
      expect(r.error).toBe('No project you can see matches “FAB”.');
      expect(json).not.toContain('Secret launch');
    }
    expect((await ask(ADMIN, 'why_project_health', { project: 'FAB' })).r.title).toBe('Fabrikam Rollout: health RED');
  });
});

describe('setting_explained: what it does; the value only for who can change it', () => {
  it('MUST NOT: an employee asking about AI settings or the SMS gateway gets no text and no value', async () => {
    for (const setting of ['AI settings', 'SMS gateway']) {
      const { r, rules, json } = await ask(EMPLOYEE, 'setting_explained', { setting });
      expect(rules.settingCalls).toEqual([]);
      expect((r.details as { notForYou: { managedBy: string[] } }).notForYou.managedBy).toEqual(['Nadia Karim']);
      expect(json).not.toContain('signIn');
    }
  });

  it('a company setting an employee may understand: what it does, but not its value', async () => {
    const { r, rules } = await ask(EMPLOYEE, 'setting_explained', { setting: 'carry forward' });
    expect((r.details as { whatItDoes: string[] }).whatItDoes.join(' ')).toBe(ruleById('board')!.text.en);
    expect((r.details as { value: { notShown: string } }).value.notShown).toMatch(/only to the people who can change it/);
    expect(rules.settingCalls).toEqual([]);
  });

  it('their own setting: their own value', async () => {
    const { r } = await ask(EMPLOYEE, 'setting_explained', { setting: 'quiet hours' });
    expect((r.details as { yourValue: { quiet: { now: boolean } } }).yourValue.quiet.now).toBe(false);
  });

  it('an administrator gets the value of what they can change', async () => {
    const { r, rules } = await ask(ADMIN, 'setting_explained', { setting: 'SMS gateway' });
    expect(rules.settingCalls).toEqual(['sms-setup']);
    expect((r.details as { value: unknown }).value).toEqual({ on: true, kinds: { meeting: false, signIn: true } });
  });

  it('automatic rules: a Manager sees their list; an employee hears only who manages them', async () => {
    const m = await ask(MANAGER, 'setting_explained', { setting: 'automatic rules' });
    expect(m.rules.settingCalls).toEqual(['automatic-rules']);
    const e = await ask(EMPLOYEE, 'setting_explained', { setting: 'automatic rules' });
    expect(e.rules.settingCalls).toEqual([]);
    expect(e.json).not.toContain('Escalate late pressure tests');
  });

  it('a project’s setting: its value only for those who run the project', async () => {
    const pm = await ask(PM, 'setting_explained', { setting: 'project carry forward', project: 'RIG' });
    expect(pm.rules.settingCalls).toEqual(['project-carry-forward:p-rig']);
    const e = await ask(EMPLOYEE, 'setting_explained', { setting: 'project carry forward', project: 'RIG' });
    expect(e.rules.settingCalls).toEqual([]);
    expect((e.r.details as { value: { askThem: string[] } }).value.askThem).toEqual(['Omar Haddad']);
  });

  it('never guesses a setting', async () => {
    const { r } = await ask(EMPLOYEE, 'setting_explained', { setting: 'coffee machine timer' });
    expect((r.details as { nothingCovers: string }).nothingCovers).toMatch(/do not guess/);
  });
});

describe('who_to_ask: named, by topic', () => {
  it('a project question: that project’s manager(s)', async () => {
    const { r } = await ask(EMPLOYEE, 'who_to_ask', { project: 'Rig Inspection', topic: 'delete a task' });
    expect(r.rows.map((x) => x.values)).toEqual([{ person: 'Omar Haddad', role: 'Runs the project', about: 'Rig Inspection' }]);
  });

  it('a company question: the company’s administrators and Managers', async () => {
    const { r } = await ask(EMPLOYEE, 'who_to_ask', { topic: 'notifications' });
    expect(r.rows.map((x) => [x.values.person, x.values.role])).toEqual([
      ['Nadia Karim', 'Administrator'],
      ['Hana Yusuf', 'Manager'],
    ]);
  });

  it('an administrators’ topic names only administrators', async () => {
    const { r } = await ask(EMPLOYEE, 'who_to_ask', { topic: 'sms gateway' });
    expect(r.rows.map((x) => x.values.person)).toEqual(['Nadia Karim']);
  });

  it('MUST NOT: another company’s Manager is never named; another company’s project is never found', async () => {
    const { r, rules } = await ask(OTHER_CO, 'who_to_ask', { topic: 'notifications' });
    expect(rules.leadCalls).toEqual([['c-fabrikam']]);
    expect(r.rows.map((x) => x.values.person)).toEqual(['Nadia Karim']);
    expect((await ask(MANAGER, 'who_to_ask', { project: 'FAB' })).r.error).toBe('No project you can see matches “FAB”.');
  });
});

describe('the loop: a stand-in model replays rule lookups (never a real AI)', () => {
  async function turn(viewer: Viewer, replies: unknown[]) {
    const { t } = setup();
    const prompts: string[] = [];
    let i = 0;
    const out = await runTurn(
      {
        complete: async (req) => {
          prompts.push(`${req.system}\n${req.prompt}`);
          return JSON.stringify(replies[Math.min(i++, replies.length - 1)]);
        },
        tools: t.catalogue,
        runTool: (name, args) => t.run(viewer, name, args),
        onStep: () => {},
        context: { today: '2026-12-17', todayLabel: 'Thu 17 Dec 2026', timeZone: 'Asia/Muscat', userName: 'Acme User' },
      },
      { question: 'Why can’t I delete RIG-2?', history: [], summary: null, earlier: [], signal: new AbortController().signal },
    );
    return { out, prompts };
  }

  it('the rule line is in the prompt only with the rule lookups', () => {
    const ctx = { today: '2026-12-17', todayLabel: 'Thu', timeZone: 'Asia/Muscat', userName: 'Acme User' };
    expect(systemPrompt(setup().t.catalogue, ctx)).toContain('Never guess a rule.');
    expect(systemPrompt(createMicoAiTools({ data: rulesDataPort(), timeZone: 'Asia/Muscat' }).catalogue, ctx)).not.toContain('Never guess a rule.');
  });

  it('why_task’s result reaches the model, and the answer links the task', async () => {
    const { out, prompts } = await turn(EMPLOYEE, [
      { action: 'tool', name: 'why_task', args: { task: 'RIG-2' } },
      { action: 'answer', text: 'Only Omar Haddad can delete it.', sources: ['task:t2'] },
    ]);
    expect(prompts[1]).toContain('Only administrators and the people who run this project can delete its tasks.');
    expect(out.kind).toBe('answer');
    expect(out.sources).toEqual([{ type: 'task', id: 't2', label: 'RIG-2', url: '?task=t2' }]);
  });

  it('MUST NOT: a hidden rule’s words never reach the model for an employee', async () => {
    const { prompts } = await turn(EMPLOYEE, [
      { action: 'tool', name: 'explain_rule', args: { topic: 'SMS gateway setup' } },
      { action: 'answer', text: 'Managed by Nadia Karim.', sources: [] },
    ]);
    expect(prompts[1]).toContain('Nadia Karim');
    expect(prompts[1]).not.toContain(ruleById('sms-gateway')!.text.en.slice(0, 60));
  });
});
