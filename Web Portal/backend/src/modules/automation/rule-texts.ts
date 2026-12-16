import { randomUUID } from 'node:crypto';
import type { PlannedExtra } from '../sms/sms-kinds';
import type { QueueResult } from '../sms/sms-service';
import { ruleSmsText } from '../sms/sms-text';
import { fillPlaceholders, type RuleAction } from './rule-definition';
import { placeholderDays, type ActionContext, type Step } from './rule-engine';

/**
 * Automatic rules → "Send SMS / WhatsApp" (16 Dec 2026). The action makes one waiting message per person in the SMS
 * outbox (kind RULE), so everything the outbox does applies: the person's own number, SMS switch, "Texts from automatic
 * rules" switch and channel (SMS, WhatsApp or both, with the fallback), quiet hours and Pause, the allowed countries,
 * the per-person limits, retries, the SMS log, usage and export — and the site's switches (SMS on or WhatsApp on, and
 * "Automatic rules" under What sends an SMS). The sweep sends it; this only queues it.
 */

/** The SMS outbox as the action sees it (server.ts binds it to the SMS service). */
export interface RuleTextsPort {
  /** Texts from rules can go now (SMS takes them, or WhatsApp does). */
  on(): Promise<boolean>;
  /** Make the waiting messages now (each person checked); the sweep sends them. */
  queue(planned: PlannedExtra[]): Promise<QueueResult>;
  /** The website's address (the link to the task). */
  appUrl: string;
}

export const RULE_TEXT_WORDS = {
  textsOff: 'Skipped: texts are off (SMS and WhatsApp, or texts from automatic rules, are switched off).',
  nobody: 'No one to text.',
} as const;

const andList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const people = (names: string[]) => (names.length <= 3 ? andList(names) : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One run's dedupe key per person: a rule run never texts a person twice. */
export const ruleTextKey = (ruleId: string, runId: string, userId: string) => `rt:${ruleId}:${runId}:${userId}`.slice(0, 191);

/** The task's link, as the other SMS texts have it. */
export const ruleTextLink = (appUrl: string, taskId: string) => `${appUrl.replace(/\/+$/, '')}/tasks/${encodeURIComponent(taskId)}`;

/** The waiting messages for these people: the message with its placeholders filled and the task's link. */
export function planRuleTexts(input: {
  ruleId: string;
  ruleName: string;
  runId: string;
  task: { id: string; key: string; title: string; projectName: string };
  days: number | null;
  message: string;
  userIds: string[];
  appUrl: string;
}): PlannedExtra[] {
  const t = input.task;
  // "#ACME-12 Pump check" (plain characters, so an English text stays one GSM alphabet message).
  const filled = fillPlaceholders(input.message, { task: `#${t.key} ${t.title}`, project: t.projectName, days: input.days, rule: input.ruleName });
  // The rule's message is its author's own words, sent as written (never translated) — the same for every reader.
  const text = ruleSmsText(filled, ruleTextLink(input.appUrl, t.id));
  return [...new Set(input.userIds)].map((userId) => ({ dedupeKey: ruleTextKey(input.ruleId, input.runId, userId), kind: 'RULE' as const, userId, taskId: t.id, refId: `rule:${input.ruleId}`, refAt: null, dueDay: null, text }));
}

/**
 * Run the action: who (the assignees and/or the chosen people — never the person who just did it, only people who can
 * open the task), then queue the texts. Texts off: skipped (said in the run history, not a failure).
 */
export async function runSendText(
  a: Extract<RuleAction, { type: 'SEND_TEXT' }>,
  ctx: ActionContext,
  deps: { texts: RuleTextsPort; canOpen(taskId: string, userIds: string[]): Promise<string[]>; names(ids: string[]): Promise<string[]> },
): Promise<Step> {
  const t = ctx.task;
  if (!(await deps.texts.on())) return { status: 'nothing', words: RULE_TEXT_WORDS.textsOff };
  const wanted = new Set<string>(a.userIds);
  if (a.assignees) t.assigneeIds.forEach((u) => wanted.add(u));
  if (ctx.eventActorId) wanted.delete(ctx.eventActorId);
  const to = wanted.size ? await deps.canOpen(t.id, [...wanted]) : [];
  if (to.length === 0) return { status: 'nothing', words: RULE_TEXT_WORDS.nobody };
  if (ctx.dry) return { status: 'done', words: `Would send a text to ${people(await deps.names(to))} (each by their own choice of SMS or WhatsApp, if their texts are on).` };
  const planned = planRuleTexts({ ruleId: ctx.rule.id, ruleName: ctx.rule.name, runId: ctx.runId ?? randomUUID(), task: t, days: placeholderDays(ctx), message: a.message, userIds: to, appUrl: deps.texts.appUrl });
  const r = await deps.texts.queue(planned);
  const skipped = r.notQueued.length ? await deps.names(r.notQueued.map((n) => n.userId)) : [];
  const why = r.notQueued.length ? `Not queued for ${r.notQueued.map((n, i) => `${skipped[i]} (${n.reason.replace(/\.$/, '')})`).join(', ')}.` : '';
  if (r.queued.length === 0) return { status: 'nothing', words: `No text queued. ${why}`.trim() };
  return { status: 'done', words: `Text queued for ${plural(r.queued.length, 'person', 'people')}.${why ? ` ${why}` : ''}` };
}
