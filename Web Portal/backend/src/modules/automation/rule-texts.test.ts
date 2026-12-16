import { describe, expect, it } from 'vitest';
import { extrasWorld } from '../sms/sms-extras-harness';
import { EXTRA_STOP_WORDS, type PlannedExtra } from '../sms/sms-kinds';
import { QUEUE_WORDS, RULE_PER_DAY, type QueueResult } from '../sms/sms-service';
import { smsFits } from '../sms/sms-text';
import { waKindOf } from '../whatsapp/whatsapp-text';
import { actionSchema, peopleOf, ruleInputSchema, ruleSummary, TEXT_MESSAGE_MAX, NO_CONDITIONS, type Rule, type RuleAction } from './rule-definition';
import type { ActionContext } from './rule-engine';
import type { TaskFacts } from './rule-match';
import { planRuleTexts, RULE_TEXT_WORDS, ruleTextKey, runSendText, type RuleTextsPort } from './rule-texts';

// Automatic rules → "Send SMS / WhatsApp" (16 Dec 2026): a short text to the task's assignees and/or chosen people,
// through the SMS outbox (kind RULE) — so the person's own choices, the site's switches and the limits all apply.

const at = new Date('2026-12-13T06:00:00Z');
const task: TaskFacts = {
  id: 't1', key: 'ACME-12', title: 'Pump check', projectId: 'p1', projectName: 'Contoso tower', projectClosed: false, companyIds: ['c1'],
  priority: 'HIGH', category: 'TODO', done: false, dueDate: null, tags: [], categories: [], assigneeIds: ['u1', 'u2'], watcherIds: [], createdById: 'boss',
} as TaskFacts;
const rule: Rule = {
  id: 'r1', companyId: 'c1', name: 'Tell the crew', enabled: true, projectIds: null, trigger: { type: 'TASK_CREATED' }, conditions: NO_CONDITIONS, actions: [], delayMinutes: null,
  position: 0, createdById: 'boss', updatedById: null, lastRunAt: null, runCount: 0, createdAt: at, updatedAt: at,
};
const ctx = (o: Partial<ActionContext> = {}): ActionContext => ({ rule, task, eventActorId: null, days: null, dry: false, today: '2026-12-13', timeZone: 'Asia/Muscat', calendar: async () => null, runId: 'run-1', ...o });
const text = (o: Partial<Extract<RuleAction, { type: 'SEND_TEXT' }>> = {}) => actionSchema.parse({ type: 'SEND_TEXT', message: '{task} in {project} needs you', ...o }) as Extract<RuleAction, { type: 'SEND_TEXT' }>;
const NAMES: Record<string, string> = { u1: 'Omar', u2: 'Sara', u3: 'Layla', boss: 'Nadia' };
const names = async (ids: string[]) => ids.map((i) => NAMES[i] ?? i);

describe('Send SMS / WhatsApp: the action’s shape and words', () => {
  it('assignees by default; at least one person; a message of up to 300 characters', () => {
    expect(text()).toEqual({ type: 'SEND_TEXT', assignees: true, userIds: [], message: '{task} in {project} needs you' });
    expect(actionSchema.safeParse({ type: 'SEND_TEXT', assignees: false, userIds: [], message: 'Hi' }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'SEND_TEXT', assignees: false, userIds: ['u3'], message: 'Hi' }).success).toBe(true);
    expect(actionSchema.safeParse({ type: 'SEND_TEXT', message: '   ' }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'SEND_TEXT', message: 'x'.repeat(TEXT_MESSAGE_MAX) }).success).toBe(true);
    expect(actionSchema.safeParse({ type: 'SEND_TEXT', message: 'x'.repeat(TEXT_MESSAGE_MAX + 1) }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'SEND_TEXT', message: 'Hi', phone: '+968' }).success).toBe(false);
  });

  it('names the people it texts (they must be active, and in the company for a Manager)', () => {
    const r = ruleInputSchema.parse({ companyId: 'c1', name: 'x', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SEND_TEXT', userIds: ['u3'], message: 'Hi' }] });
    expect(peopleOf(r)).toEqual(['u3']);
  });

  it('reads plainly in the rule’s sentence', () => {
    const r = ruleInputSchema.parse({ companyId: 'c1', name: 'x', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SEND_TEXT', userIds: ['u3'], message: 'Hi' }] });
    expect(ruleSummary(r, (id) => NAMES[id] ?? id)).toBe('When a task is marked Done, send a text (SMS or WhatsApp) to the assignees and Layla.');
    const only = ruleInputSchema.parse({ companyId: 'c1', name: 'x', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SEND_TEXT', assignees: false, userIds: ['u3'], message: 'Hi' }] });
    expect(ruleSummary(only, (id) => NAMES[id] ?? id)).toBe('When a task is marked Done, send a text (SMS or WhatsApp) to Layla.');
  });

  it('goes by WhatsApp under its own template kind', () => {
    expect(waKindOf('RULE')).toBe('rule');
  });
});

describe('Send SMS / WhatsApp: what is queued', () => {
  it('one waiting message per person: kind RULE, keyed by the rule, the run and the person; placeholders filled; the task’s link', () => {
    const p = planRuleTexts({ ruleId: 'r1', ruleName: 'Tell the crew', runId: 'run-1', task, days: 3, message: '{task} in {project}: {days} days late ({rule})', userIds: ['u1', 'u2', 'u1'], appUrl: 'https://task.example.com/' });
    expect(p).toHaveLength(2);
    expect(p[0]).toEqual({
      dedupeKey: ruleTextKey('r1', 'run-1', 'u1'),
      kind: 'RULE',
      userId: 'u1',
      taskId: 't1',
      refId: 'rule:r1',
      refAt: null,
      dueDay: null,
      text: 'MICO360: #ACME-12 Pump check in Contoso tower: 3 days late (Tell the crew) https://task.example.com/tasks/t1',
    });
    expect(p[1]!.dedupeKey).toBe('rt:r1:run-1:u2');
  });

  it('a long message is cut to fit (two SMS at most), the link kept', () => {
    const [p] = planRuleTexts({ ruleId: 'r1', ruleName: 'x', runId: 'run-1', task, days: null, message: 'word '.repeat(60), userIds: ['u1'], appUrl: 'https://task.example.com' });
    expect(smsFits(p!.text)).toBe(true);
    expect(p!.text).toContain('...');
    expect(p!.text.endsWith('https://task.example.com/tasks/t1')).toBe(true);
  });
});

/** The outbox as a fake: records what is queued; people in `off` turned rule texts off. */
function fakeTexts(o: { on?: boolean; off?: string[] } = {}) {
  const queued: PlannedExtra[] = [];
  const port: RuleTextsPort = {
    appUrl: 'https://task.example.com',
    on: async () => o.on ?? true,
    queue: async (planned): Promise<QueueResult> => {
      queued.push(...planned);
      return { queued: planned.filter((p) => !(o.off ?? []).includes(p.userId)).map((p) => p.userId), notQueued: planned.filter((p) => (o.off ?? []).includes(p.userId)).map((p) => ({ userId: p.userId, reason: EXTRA_STOP_WORDS.personKindOff })) };
    },
  };
  return { port, queued };
}
const canOpen = async (_t: string, ids: string[]) => ids.filter((i) => i !== 'outsider');

describe('Send SMS / WhatsApp: the action', () => {
  it('queues for the assignees and the chosen people (not the person who did it, not someone who can’t open the task)', async () => {
    const f = fakeTexts();
    const step = await runSendText(text({ userIds: ['u3', 'outsider'] }), ctx({ eventActorId: 'u2' }), { texts: f.port, canOpen, names });
    expect(f.queued.map((p) => p.userId)).toEqual(['u3', 'u1']);
    expect(f.queued.every((p) => p.kind === 'RULE' && p.dedupeKey.startsWith('rt:r1:run-1:'))).toBe(true);
    expect(step).toEqual({ status: 'done', words: 'Text queued for 2 people.' });
  });

  it('a person who turned texts from rules off: not queued, with the reason in the run history', async () => {
    const f = fakeTexts({ off: ['u2'] });
    const step = await runSendText(text(), ctx(), { texts: f.port, canOpen, names });
    expect(step).toEqual({ status: 'done', words: `Text queued for 1 person. Not queued for Sara (${EXTRA_STOP_WORDS.personKindOff.replace(/\.$/, '')}).` });
    const none = await runSendText(text({ assignees: false, userIds: ['u2'] }), ctx(), { texts: fakeTexts({ off: ['u2'] }).port, canOpen, names });
    expect(none.status).toBe('nothing');
    expect(none.words).toMatch(/^No text queued\. Not queued for Sara/);
  });

  it('{days} on a rule that follows a change: the days to the due date; no due date says so', async () => {
    const f = fakeTexts();
    await runSendText(text({ message: 'Due in {days} days' }), ctx({ task: { ...task, dueDate: new Date('2026-12-14T08:00:00Z') } }), { texts: f.port, canOpen, names });
    expect(f.queued[0]!.text).toMatch(/^MICO360: Due in 1 day https:/);
    const g = fakeTexts();
    await runSendText(text({ message: 'Due in {days} days' }), ctx(), { texts: g.port, canOpen, names });
    expect(g.queued[0]!.text).toMatch(/^MICO360: Due in no due date https:/);
  });

  it('texts off on the site: skipped (said so), nothing queued, not a failure', async () => {
    const f = fakeTexts({ on: false });
    expect(await runSendText(text(), ctx(), { texts: f.port, canOpen, names })).toEqual({ status: 'nothing', words: RULE_TEXT_WORDS.textsOff });
    expect(f.queued).toHaveLength(0);
  });

  it('nobody to text: nothing to do', async () => {
    const f = fakeTexts();
    expect(await runSendText(text(), ctx({ task: { ...task, assigneeIds: [] } }), { texts: f.port, canOpen, names })).toEqual({ status: 'nothing', words: RULE_TEXT_WORDS.nobody });
  });

  it('“Test on a task” says who would get it and queues nothing', async () => {
    const f = fakeTexts();
    const step = await runSendText(text(), ctx({ dry: true }), { texts: f.port, canOpen, names });
    expect(step.words).toMatch(/^Would send a text to Omar and Sara/);
    expect(f.queued).toHaveLength(0);
  });
});

describe('Send SMS / WhatsApp: through the real outbox', () => {
  const planned = (userIds: string[], runId = 'run-1') => planRuleTexts({ ruleId: 'r1', ruleName: 'x', runId, task, days: null, message: '{task} needs you', userIds, appUrl: 'https://task.example.com' });

  it('the admin switch is off by default: nothing queued (texts off)', async () => {
    const w = extrasWorld();
    expect(await w.service.textsOn('RULE')).toBe(false);
    expect(await w.service.queueExtras(planned(['u1']))).toEqual({ queued: [], notQueued: [{ userId: 'u1', reason: QUEUE_WORDS.textsOff }] });
    expect(w.store.rows).toHaveLength(0);
  });

  it('SMS off for the site: texts off', async () => {
    const w = extrasWorld({ kinds: { rule: true }, on: false });
    expect(await w.service.textsOn('RULE')).toBe(false);
  });

  it('switched on: one waiting row per person (kind RULE), sent by the sweep; the same run never twice', async () => {
    const w = extrasWorld({ kinds: { rule: true } });
    expect(await w.service.textsOn('RULE')).toBe(true);
    const r = await w.service.queueExtras(planned(['u1', 'u2']));
    expect(r).toEqual({ queued: ['u1', 'u2'], notQueued: [] });
    expect(w.store.rows.map((x) => [x.kind, x.userId, x.status, x.dedupeKey])).toEqual([
      ['RULE', 'u1', 'WAITING', 'rt:r1:run-1:u1'],
      ['RULE', 'u2', 'WAITING', 'rt:r1:run-1:u2'],
    ]);
    const again = await w.service.queueExtras(planned(['u1']));
    expect(again).toEqual({ queued: [], notQueued: [{ userId: 'u1', reason: QUEUE_WORDS.duplicate }] });
    await w.service.run();
    expect(w.sent.map((s) => s.phone)).toEqual(['+96891234567', '+96871234567']);
    expect(w.sent[0]!.text).toBe('MICO360: #ACME-12 Pump check needs you https://task.example.com/tasks/t1');
  });

  it('the person’s own switch, SMS switch and number apply', async () => {
    const w = extrasWorld({ kinds: { rule: true } });
    w.state.people.set('u1', { ...w.state.people.get('u1')!, kinds: { smsRule: false } });
    w.state.people.set('u2', { ...w.state.people.get('u2')!, smsUrgent: false });
    const r = await w.service.queueExtras(planned(['u1', 'u2', 'nobody']));
    expect(r.queued).toEqual([]);
    expect(r.notQueued).toEqual([
      { userId: 'u1', reason: EXTRA_STOP_WORDS.personKindOff },
      { userId: 'u2', reason: expect.any(String) },
      { userId: 'nobody', reason: expect.any(String) },
    ]);
    expect(w.store.rows).toHaveLength(0);
  });

  it('a person who turns it off after it was queued: the waiting text is cancelled with the reason', async () => {
    const w = extrasWorld({ kinds: { rule: true }, start: '2026-12-13T16:00:00Z' }); // 20:00 Muscat: held for quiet hours
    await w.service.queueExtras(planned(['u1']));
    w.state.people.set('u1', { ...w.state.people.get('u1')!, kinds: { smsRule: false } });
    await w.service.run();
    expect(w.sent).toHaveLength(0);
    expect(w.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason: EXTRA_STOP_WORDS.personKindOff });
  });

  it('the admin switches the kind off after it was queued: cancelled', async () => {
    const w = extrasWorld({ kinds: { rule: true }, start: '2026-12-13T16:00:00Z' });
    await w.service.queueExtras(planned(['u1']));
    w.state.kinds = { ...w.state.kinds, rule: false };
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason: EXTRA_STOP_WORDS.kindOff });
  });

  it(`at most ${RULE_PER_DAY} a day per person`, async () => {
    const w = extrasWorld({ kinds: { rule: true } });
    for (let i = 0; i < RULE_PER_DAY + 2; i++) await w.service.queueExtras(planned(['u1'], `run-${i}`));
    expect(w.store.rows.filter((x) => x.kind === 'RULE')).toHaveLength(RULE_PER_DAY);
    expect((await w.service.queueExtras(planned(['u1'], 'run-x'))).notQueued[0]!.reason).toBe(QUEUE_WORDS.overLimit(RULE_PER_DAY));
  });

  it('a number in a country that isn’t allowed: logged Not sent, never given to the gateway', async () => {
    const w = extrasWorld({ kinds: { rule: true } });
    const r = await w.service.queueExtras(planned(['uae']));
    expect(r.queued).toEqual([]);
    expect(w.store.rows[0]).toMatchObject({ kind: 'RULE', status: 'BLOCKED' });
  });
});
