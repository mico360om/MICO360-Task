import { randomUUID } from 'node:crypto';
import type { Lang } from '../../lib/i18n-core';
import type { DeliveryContext, PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { GatewayClient, GatewayConfig, SendResult } from './gateway-client';
import { isValidE164, maskPhone, phoneAllowed, phoneCountry } from './phone';
import type { SmsConfig } from './sms-config';
import { afterFailure, capWait, holdUntil, ONE_PER_MS, planSms, stopReason, STOP_WORDS, type PlanTask, type RowFacts } from './sms-plan';
import { OPEN_STATUSES, type SmsRow, type SmsStatus, type SmsStore } from './sms-store';
import type { RouteGateway } from './sms-gateways';
import { buildSmsText, isExtraKind, isTaskKind, SIGNIN_HIDDEN_TEXT, testSmsText, type ExtraSmsKind, type SmsKind, type TaskSmsKind } from './sms-text';
import { DEFAULT_SMS_KIND_SETTINGS, EXTRA_STOP_WORDS, kindOn, personKindOn, type PersonKindSwitches, type PlannedExtra, type SmsExtraSource, type SmsKindSettings } from './sms-kinds';
import { zonedDay, zonedInstant } from '../../lib/working-days';
import type { WaAttempt, WhatsAppSender } from '../whatsapp/whatsapp-sender';
import { explainMetaError } from '../whatsapp/whatsapp-client';

/**
 * SMS alerts: the outbox sweep. Each run (every minute, one server at a time, and at once after a task changes):
 *   1. stamps when tasks became Super Urgent (any made so another way than the task service);
 *   2. plans what is due (sms-plan) and makes the missing rows — the unique dedupe key makes a duplicate impossible;
 *   3. cancels waiting and held rows that no longer apply (with the reason);
 *   4. sends the rows whose time came: held in quiet hours / Pause, one per task per person per hour, retried after
 *      1, 5 and 30 minutes, then Failed with the reason; the gateway's message id is the row's id;
 *   5. asks the gateway about sent rows without news for 10 minutes, until Delivered / Failed or 24 hours;
 * Every row is kept forever (owner, 12 Dec 2026: "make a record of all the sent SMS"): nothing deletes SMS records;
 * System Settings → SMS → SMS log lists them all, with the text sent, and exports them to Excel.
 * Owner (11 Dec 2026): SMS go only to numbers of the countries in System Settings → SMS → Allowed countries (Oman at
 * first). A message to any other number is never given to the gateway: it is logged Blocked ("Not sent: country not
 * allowed (+971)") and never retried; blocked messages count toward neither the hourly nor the overdue limit.
 * Webhooks (applyWebhook) set Sent / Delivered / Failed as they come.
 *
 * Two sweeps may overlap (a kick and the minute's run, or two servers): each row is claimed (status SENDING, one
 * conditional UPDATE) before it is sent, so only one of them sends it. A run stops sending and checking after
 * RUN_BUDGET_MS (the rest waits for the next run); a claim older than CLAIM_STALE_MS is taken again.
 */

export const SEND_BATCH = 50;
export const CHECK_AFTER_MS = 10 * 60 * 1000;
export const CHECK_FOR_MS = 24 * 60 * 60 * 1000;
/** How long one run keeps sending and checking (each gateway call can take up to 15 s); the rest waits for the next run. */
export const RUN_BUDGET_MS = 40 * 1000;
/** A claim left by a run that never finished (the server stopped) is taken again after this. */
export const CLAIM_STALE_MS = 10 * 60 * 1000;
/** No delivery report this long after the gateway took a message: "not delivered" (12 Dec 2026). */
export const NOT_DELIVERED_AFTER_MS = 10 * 60 * 1000;
/** Older records are never alerted about (the first run after the upgrade, a long stop). */
export const NOT_DELIVERED_LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** The gateway's states as stored (gatewayState is VARCHAR(16)); anything else is kept as "Unknown". */
export const GATEWAY_STATES = ['Pending', 'Processed', 'Sent', 'Delivered', 'Failed', 'Cancelled'] as const;
export const knownGatewayState = (s: unknown): string => (GATEWAY_STATES as readonly string[]).includes(String(s)) ? String(s) : 'Unknown';

/** A message the phone has not sent within 12 hours is pointless: the gateway drops it. */
export const SMS_TTL_SECONDS = 12 * 60 * 60;

export const SMS_WORDS = {
  heldQuiet: 'Held until the person’s quiet hours end.',
  heldPaused: 'Held while the person’s notifications are paused.',
  hourly: 'Waiting: one SMS per task per person per hour.',
  retrying: (reason: string) => `Will try again: ${reason}`,
  phoneFailed: (reason: string | null) => `The phone couldn’t send it${reason ? `: ${reason}` : ''}.`,
  phoneCancelled: 'Cancelled on the phone.',
  noReport: 'No delivery report came within 24 hours.',
  noReport10: 'No delivery report within 10 minutes.',
  notConfigured: 'The gateway details aren’t saved.',
  unfinished: 'The last try didn’t finish (the server stopped); trying again.',
  testExpired: 'The test didn’t finish.',
  countryBlocked: (dial: string) => `Not sent: country not allowed (+${dial})`,
  notAdmin: 'The person is no longer an administrator.',
  waSmsOff: 'The person gets these by SMS, but SMS alerts are off.',
  waKindOff: 'The person gets these by SMS, but this kind of SMS is switched off.',
  waFallback: (reason: string) => `WhatsApp failed (${reason}) — sent by SMS instead.`,
  waFailed: (reason: string) => `WhatsApp: ${reason}`,
} as const;

/** A failed WhatsApp message that went by SMS instead (its reason says so): the WhatsApp page counts them. */
export const isWaFallbackReason = (reason: string | null): boolean => !!reason && reason.startsWith('WhatsApp failed (') && reason.endsWith('sent by SMS instead.');

/** WhatsApp (15 Dec 2026): a person's channel for urgent alerts while WhatsApp is on. */
export type UrgentChannel = 'SMS' | 'WHATSAPP' | 'BOTH';
/** A follow-up SMS made after (or beside) a WhatsApp message: its dedupe key starts with this; it skips the hourly limit. */
export const FOLLOW_UP_PREFIX = 'wf:';
export const followUpKey = (rowId: string) => `${FOLLOW_UP_PREFIX}${rowId}`;

/** More SMS (owner): at most 5 system alerts per administrator per day. */
export const SYSTEM_PER_DAY = 5;
/** Automatic rules (16 Dec 2026, my call): at most 10 texts from automatic rules per person per (company) day. */
export const RULE_PER_DAY = 10;

/** Why a text made now (an automatic rule's) wasn't queued for a person. */
export const QUEUE_WORDS = {
  textsOff: 'Texts are off (SMS and WhatsApp are switched off, or this kind is).',
  duplicate: 'Already queued for this run.',
  overLimit: (n: number) => `${n} texts from automatic rules today already.`,
} as const;

/** Send reminder (owner, 20 Dec 2026): why a reminder sent by hand didn't go by SMS. */
export const REMIND_SMS_WORDS = {
  off: 'SMS isn’t switched on for this site.',
  limit: 'Not sent: one SMS per task per person per hour.',
} as const;

/** What sending a reminder by SMS did: sent, will be retried (the sweep), or why not. */
export interface RemindSmsResult {
  status: 'sent' | 'retrying' | 'failed' | 'blocked' | 'limit' | 'off';
  reason: string | null;
}

/** What queueing texts now did: who got a waiting message, and why the others didn't. */
export interface QueueResult {
  queued: string[];
  notQueued: { userId: string; reason: string }[];
}

export interface SmsTaskFacts {
  key: string;
  title: string;
  deleted: boolean;
  merged: boolean;
  archived: boolean;
  projectArchived: boolean;
  done: boolean;
  superUrgent: boolean;
  /** More SMS: priority Urgent (overdue Urgent tasks). */
  urgent?: boolean;
  dueDay: string | null;
  deadline: Date | null;
  assigneeIds: string[];
}

export interface SmsPersonFacts {
  /** Not deleted, active, a staff account. */
  active: boolean;
  smsUrgent: boolean;
  phone: string | null;
  /** More SMS: the person's own switch per kind (left out: all on). */
  kinds?: Partial<PersonKindSwitches>;
  /** An active administrator (system alerts go to them only). */
  admin?: boolean;
  /** WhatsApp (15 Dec 2026): SMS (left out), WHATSAPP or BOTH; with WHATSAPP, whether a failure falls back to SMS. */
  channel?: UrgentChannel;
  waFallback?: boolean;
}

/** What the sweep reads from the database (prisma-sms-facts.ts). */
export interface SmsFacts {
  /** Stamp superUrgentAt on Super Urgent tasks without it; clear it on the others. */
  stampSuperUrgent(now: Date): Promise<void>;
  /** Open Super Urgent tasks with their assignees (who assigned them, when). */
  superUrgentTasks(now: Date): Promise<PlanTask[]>;
  tasks(ids: string[]): Promise<Map<string, SmsTaskFacts>>;
  people(ids: string[]): Promise<Map<string, SmsPersonFacts>>;
}

export interface SmsServiceDeps {
  store: SmsStore;
  facts: SmsFacts;
  config: Pick<SmsConfig, 'isOn' | 'gatewayConfig' | 'reminders' | 'allowedCountries'> & { kinds?(): Promise<SmsKindSettings> };
  /** More SMS (12 Dec 2026): the sources of the new kinds (meetings, approvals, overdue Urgent tasks, system alerts). */
  extras?: SmsExtraSource[];
  gateway: Pick<GatewayClient, 'send' | 'status'>;
  /** The person's notification preferences (quiet hours, Pause) and their delivery context at `at`. */
  person(userId: string, at: Date): Promise<{ prefs: PersonDeliveryPrefs; ctx: DeliveryContext }>;
  timeZone: string;
  /** The website's address (APP_URL). */
  appUrl: string;
  now?: () => Date;
  /** Real time for the run budget (milliseconds; tests move it). */
  clock?: () => number;
  /** How long one run keeps sending and checking (default RUN_BUDGET_MS). */
  budgetMs?: number;
  logger?: { info?(msg: string, meta?: Record<string, unknown>): void; warn?(msg: string, meta?: Record<string, unknown>): void };
  /**
   * 12 Dec 2026: the optional backup phone. Used (once it passed a test with its current details) when the health check
   * says the main phone is offline, or the main gateway can't be reached (no answer, 5xx, queue full).
   */
  backup?: { gatewayConfig(): Promise<GatewayConfig | null>; usable(): Promise<boolean>; mainOffline(): Promise<boolean> };
  /**
   * Several gateways (owner, 12 Dec 2026; replaces `backup`): the ones the sender may use in order (the Default, then
   * switched-on, tested ones), every saved one by id (status checks, tests), and the last health check per gateway.
   */
  gateways?: { routing(): Promise<RouteGateway[]>; all(): Promise<Map<string, { name: string; cfg: GatewayConfig }>>; offline(id: string): Promise<boolean> };
  /** 12 Dec 2026: a task alert that wasn't delivered — tell the task's managers and email the person (sms-not-delivered). */
  alerts?: { notDelivered(input: { row: SmsRow; reason: string }): Promise<{ told: number; emailed: boolean }> };
  /**
   * WhatsApp (owner, 15 Dec 2026): people who chose WhatsApp (or both) get their alerts by WhatsApp; a failure falls
   * back to SMS when they allow it. Left out: SMS only, as before.
   */
  whatsapp?: WhatsAppSender;
  /**
   * Arabic version (Dec 2026): a person's language (User.locale). A text is made in its RECIPIENT's language when the
   * row is made (the row keeps the text sent). Left out: English, as before.
   */
  langOf?: (userId: string) => Promise<Lang>;
}

const FINAL: readonly SmsStatus[] = ['DELIVERED', 'FAILED', 'CANCELLED', 'BLOCKED'];
const CLAIMED: readonly SmsStatus[] = ['SENDING'];

/** Why a message to this number may not go (null: its country is allowed). */
export function countryBlock(phone: string, allowed: readonly string[]): string | null {
  return phoneAllowed(phone, allowed) ? null : SMS_WORDS.countryBlocked(phoneCountry(phone)?.dial ?? '?');
}

export function taskLinkOf(appUrl: string, taskId: string): string {
  return `${appUrl.replace(/\/+$/, '')}/tasks/${encodeURIComponent(taskId)}`;
}

export function createSmsService(deps: SmsServiceDeps) {
  const now = deps.now ?? (() => new Date());
  const clock = deps.clock ?? (() => Date.now());
  const budgetMs = deps.budgetMs ?? RUN_BUDGET_MS;
  const { store, facts } = deps;
  // A source that checks tasks (overdue Urgent) uses the sweep's own task facts.
  for (const src of deps.extras ?? []) src.useFacts?.((ids) => facts.tasks(ids));

  const textFor = (kind: TaskSmsKind, taskId: string, t: { key: string; title: string; dueDay: string | null }, at: Date, lang: Lang = 'en') =>
    buildSmsText({ kind, key: t.key, title: t.title, dueDay: t.dueDay, now: at, timeZone: deps.timeZone, link: taskLinkOf(deps.appUrl, taskId), lang });
  /** The person's language (English without a lookup, or when it can't be read). */
  const langFor = async (userId: string): Promise<Lang> => (deps.langOf ? deps.langOf(userId).catch((): Lang => 'en') : 'en');
  /** A planned message's text in its recipient's language. */
  const extraText = async (p: PlannedExtra): Promise<string> => {
    if (!p.textIn) return p.text;
    const lang = await langFor(p.userId);
    return lang === 'en' ? p.text : p.textIn(lang);
  };

  function factsOf(row: Pick<SmsRow, 'taskId' | 'userId'>, on: boolean, tasks: Map<string, SmsTaskFacts>, people: Map<string, SmsPersonFacts>): RowFacts {
    const u = row.userId ? people.get(row.userId) : undefined;
    const t = row.taskId ? tasks.get(row.taskId) : undefined;
    return {
      smsOn: on,
      user: u ? { active: u.active, smsUrgent: u.smsUrgent, phoneValid: isValidE164(u.phone) } : null,
      task: t ?? null,
    };
  }

  /**
   * Why a waiting reminder sent by hand must not go any more (null: it may): SMS switched off, the person's account or
   * number gone, the task deleted, merged or archived. The person's own SMS switch and Super Urgent don't apply.
   */
  function remindStop(row: SmsRow, on: boolean, tasks: Map<string, SmsTaskFacts>, people: Map<string, SmsPersonFacts>): string | null {
    if (!on) return STOP_WORDS.smsOff;
    const u = row.userId ? people.get(row.userId) : undefined;
    if (!u || !u.active) return STOP_WORDS.account;
    if (!isValidE164(u.phone)) return STOP_WORDS.number;
    const t = row.taskId ? tasks.get(row.taskId) : undefined;
    if (!t || (t.deleted && !t.merged)) return STOP_WORDS.deleted;
    if (t.merged) return STOP_WORDS.merged;
    if (t.archived) return STOP_WORDS.archived;
    if (t.projectArchived) return STOP_WORDS.projectArchived;
    if (t.done) return STOP_WORDS.done;
    if (!row.userId || !t.assigneeIds.includes(row.userId)) return STOP_WORDS.unassigned;
    return null;
  }

  const cancel = (row: SmsRow, reason: string, at: Date) => store.update(row.id, { status: 'CANCELLED', reason, cancelledAt: at, heldUntil: null }, OPEN_STATUSES);

  /** Plan and make the missing rows; a new reminder replaces the person's older waiting ones. */
  async function plan(at: Date): Promise<number> {
    const tasks = await facts.superUrgentTasks(at);
    if (tasks.length === 0) return 0;
    const people = await facts.people([...new Set(tasks.flatMap((t) => t.assignees.map((a) => a.userId)))]);
    const counts = await store.overdueCounts(tasks.map((t) => t.id));
    const settings = await deps.config.reminders();
    const planned = planSms({
      now: at,
      timeZone: deps.timeZone,
      settings,
      tasks,
      eligible: (u) => {
        const p = people.get(u);
        return !!p && p.active && p.smsUrgent && isValidE164(p.phone);
      },
      overdueCount: (t, u, d) => counts.get(`${t}|${u}|${d}`) ?? 0,
    });
    if (planned.length === 0) return 0;
    const have = await store.existingKeys(planned.map((p) => p.dedupeKey));
    const fresh = planned.filter((p) => !have.has(p.dedupeKey));
    if (fresh.length === 0) return 0;
    const taskFacts = await facts.tasks([...new Set(fresh.map((p) => p.taskId))]);
    const allowed = await deps.config.allowedCountries();
    // 12 Dec 2026: a number whose country isn't allowed is logged once per person per task per (company) day, however
    // many messages were due — its row's dedupe key is the day's, not the message's.
    const today = zonedDay(at, deps.timeZone);
    const blockedKey = (p: { taskId: string; userId: string }) => `b:${p.taskId}:${p.userId}:${today}`;
    const blockedToday = await store.existingKeys([...new Set(fresh.map(blockedKey))]);
    let made = 0;
    for (const p of fresh) {
      const t = taskFacts.get(p.taskId);
      const phone = people.get(p.userId)?.phone;
      if (!t || !phone) continue;
      // A number of a country that isn't allowed: logged as not sent, never given to the gateway (nor retried).
      const blocked = countryBlock(phone, allowed);
      if (blocked && blockedToday.has(blockedKey(p))) continue;
      const row = await store.insert({
        dedupeKey: blocked ? blockedKey(p) : p.dedupeKey,
        taskId: p.taskId,
        userId: p.userId,
        kind: p.kind,
        beforeMinutes: p.beforeMinutes,
        dueDay: p.dueDay,
        phone,
        text: textFor(p.kind, p.taskId, t, at, await langFor(p.userId)),
        status: blocked ? 'BLOCKED' : 'WAITING',
        nextAttemptAt: at,
      });
      if (!row) continue;
      if (blocked) {
        blockedToday.add(blockedKey(p));
        await store.update(row.id, { reason: blocked });
        continue;
      }
      made++;
      if (p.kind === 'BEFORE' || p.kind === 'OVERDUE') await store.cancelOtherReminders(p.taskId, p.userId, row.id, STOP_WORDS.replaced, at);
    }
    return made;
  }

  const kindSettings = async (): Promise<SmsKindSettings> => (deps.config.kinds ? deps.config.kinds() : DEFAULT_SMS_KIND_SETTINGS);
  /** WhatsApp would take this kind now (on, the kind switched on, its template named). */
  const waKindOn = async (kind: SmsKind): Promise<boolean> => (deps.whatsapp ? deps.whatsapp.kindOn(kind) : false);
  /** SMS would take this kind now: SMS on and (a new kind) its switch on. */
  const smsTakes = async (kind: SmsKind): Promise<boolean> => (await deps.config.isOn()) && (!isExtraKind(kind) || kindOn(kind, await kindSettings()));

  /** Why this person can't get a message of this kind now (null: they can). */
  function personStop(kind: SmsKind, p: SmsPersonFacts | undefined): string | null {
    if (!p || !p.active) return STOP_WORDS.account;
    if (!p.smsUrgent) return STOP_WORDS.personOff;
    if (!isValidE164(p.phone)) return STOP_WORDS.number;
    if (isExtraKind(kind) && !personKindOn(kind, p.kinds)) return EXTRA_STOP_WORDS.personKindOff;
    if (kind === 'SYSTEM' && !p.admin) return SMS_WORDS.notAdmin;
    return null;
  }

  /** More SMS: system alerts an administrator got today (company day), at most SYSTEM_PER_DAY; rule texts RULE_PER_DAY. */
  async function overDayLimit(kind: 'SYSTEM' | 'RULE', userId: string, at: Date): Promise<boolean> {
    const since = zonedInstant(zonedDay(at, deps.timeZone), '00:00', deps.timeZone);
    return (await store.kindCountSince(kind, userId, since)) >= (kind === 'SYSTEM' ? SYSTEM_PER_DAY : RULE_PER_DAY);
  }

  /**
   * More SMS: make the rows for these planned messages, like the task alerts — the unique dedupe key makes a duplicate
   * impossible; a number whose country isn't allowed is logged Not sent once per person per subject per day.
   */
  async function makeExtras(planned: PlannedExtra[], at: Date, report?: (p: PlannedExtra, why: string | null) => void): Promise<number> {
    if (planned.length === 0) return 0;
    const have = await store.existingKeys(planned.map((p) => p.dedupeKey));
    for (const p of planned) if (have.has(p.dedupeKey)) report?.(p, QUEUE_WORDS.duplicate);
    const fresh = planned.filter((p) => !have.has(p.dedupeKey));
    if (fresh.length === 0) return 0;
    const people = await facts.people([...new Set(fresh.map((p) => p.userId))]);
    const allowed = await deps.config.allowedCountries();
    const today = zonedDay(at, deps.timeZone);
    const blockedKey = (p: PlannedExtra) => `b:${p.kind}:${p.taskId ?? p.refId ?? ''}:${p.userId}:${today}`;
    const blockedToday = await store.existingKeys([...new Set(fresh.map(blockedKey))]);
    let made = 0;
    for (const p of fresh) {
      const person = people.get(p.userId);
      const stop = personStop(p.kind, person);
      if (stop || !person?.phone) {
        report?.(p, stop ?? STOP_WORDS.number);
        continue;
      }
      if ((p.kind === 'SYSTEM' || p.kind === 'RULE') && (await overDayLimit(p.kind, p.userId, at))) {
        deps.logger?.info?.(`sms: ${p.kind === 'SYSTEM' ? 'system alert' : 'rule text'} not sent, daily limit reached`, { userId: p.userId, key: p.dedupeKey });
        report?.(p, p.kind === 'SYSTEM' ? QUEUE_WORDS.overLimit(SYSTEM_PER_DAY) : QUEUE_WORDS.overLimit(RULE_PER_DAY));
        continue;
      }
      const blocked = countryBlock(person.phone, allowed);
      if (blocked && blockedToday.has(blockedKey(p))) {
        report?.(p, blocked);
        continue;
      }
      const row = await store.insert({
        dedupeKey: blocked ? blockedKey(p) : p.dedupeKey,
        taskId: p.taskId,
        userId: p.userId,
        kind: p.kind,
        beforeMinutes: null,
        dueDay: p.dueDay,
        refId: p.refId,
        refAt: p.refAt,
        phone: person.phone,
        text: await extraText(p),
        status: blocked ? 'BLOCKED' : 'WAITING',
        nextAttemptAt: at,
      });
      if (!row) {
        report?.(p, QUEUE_WORDS.duplicate);
        continue;
      }
      if (blocked) {
        blockedToday.add(blockedKey(p));
        await store.update(row.id, { reason: blocked });
        report?.(p, blocked);
        continue;
      }
      report?.(p, null);
      made++;
    }
    return made;
  }

  /** A kind of text can go now: SMS takes it (SMS on, its switch on) or WhatsApp does (on, its kind on). */
  async function textsOn(kind: ExtraSmsKind): Promise<boolean> {
    return (await smsTakes(kind)) || (await waKindOn(kind));
  }

  /**
   * Automatic rules (16 Dec 2026): texts made now by the code that decides them (not by a sweep source) — the same
   * rows, person checks, daily limit and dedupe keys as the sweep's own; the sweep then sends them (quiet hours, Pause,
   * the person's channel, retries). Nothing is queued while texts of this kind are off.
   */
  async function queueExtras(planned: PlannedExtra[]): Promise<QueueResult> {
    const out: QueueResult = { queued: [], notQueued: [] };
    if (planned.length === 0) return out;
    const kinds = [...new Set(planned.map((p) => p.kind))];
    const off = new Set<ExtraSmsKind>();
    for (const k of kinds) if (!(await textsOn(k))) off.add(k);
    for (const p of planned) if (off.has(p.kind)) out.notQueued.push({ userId: p.userId, reason: QUEUE_WORDS.textsOff });
    await makeExtras(
      planned.filter((p) => !off.has(p.kind)),
      now(),
      (p, why) => (why === null ? out.queued.push(p.userId) : out.notQueued.push({ userId: p.userId, reason: why })),
    );
    return out;
  }

  /** More SMS: what the new kinds' sources say is due now (each kind only while its switch is on). */
  async function planExtras(at: Date): Promise<number> {
    if (!deps.extras?.length) return 0;
    const settings = await kindSettings();
    const planned: PlannedExtra[] = [];
    for (const src of deps.extras) {
      if (!kindOn(src.kind, settings) && !(await waKindOn(src.kind))) continue;
      try {
        planned.push(...(await src.plan(at, settings)));
      } catch (err) {
        deps.logger?.warn?.('sms: planning failed', { kind: src.kind, err: String(err) });
      }
    }
    return makeExtras(planned, at);
  }

  /** More SMS: why waiting rows of the new kinds must not go any more (row id → reason). */
  async function extraStops(rows: SmsRow[], on: boolean, people: Map<string, SmsPersonFacts>, at: Date): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (rows.length === 0) return out;
    const settings = await kindSettings();
    const waOn = new Map<SmsKind, boolean>();
    for (const k of new Set(rows.map((r) => r.kind))) waOn.set(k, await waKindOn(k));
    const left: SmsRow[] = [];
    for (const row of rows) {
      const kind = row.kind;
      const why = !on ? STOP_WORDS.smsOff : isExtraKind(kind) && !kindOn(kind, settings) && !waOn.get(kind) ? EXTRA_STOP_WORDS.kindOff : personStop(kind, row.userId ? people.get(row.userId) : undefined);
      if (why) out.set(row.id, why);
      else left.push(row);
    }
    for (const src of deps.extras ?? []) {
      const mine = left.filter((r) => r.kind === src.kind);
      if (mine.length === 0) continue;
      try {
        for (const [id, why] of await src.stop(mine, at)) out.set(id, why);
      } catch (err) {
        deps.logger?.warn?.('sms: checking waiting messages failed', { kind: src.kind, err: String(err) });
      }
    }
    return out;
  }

  /**
   * The gateways: the list (sms-gateways), or — set up with one gateway and the optional backup phone (as before 12 Dec
   * 2026, and in tests) — "Main phone" (id main) and "Backup phone" (id backup, once it passed its test).
   */
  const gateways = deps.gateways ?? {
    async routing(): Promise<RouteGateway[]> {
      const out: RouteGateway[] = [];
      const main = await deps.config.gatewayConfig();
      if (main) out.push({ id: 'main', name: 'Main phone', cfg: main, isDefault: true });
      const backup = deps.backup && (await deps.backup.usable()) ? await deps.backup.gatewayConfig() : null;
      if (backup) out.push({ id: 'backup', name: 'Backup phone', cfg: backup, isDefault: !main });
      return out;
    },
    async all() {
      const out = new Map<string, { name: string; cfg: GatewayConfig }>();
      const main = await deps.config.gatewayConfig();
      if (main) out.set('main', { name: 'Main phone', cfg: main });
      const backup = deps.backup ? await deps.backup.gatewayConfig() : null;
      if (backup) out.set('backup', { name: 'Backup phone', cfg: backup });
      return out;
    },
    async offline(id: string) {
      return id === 'main' && !!deps.backup && (await deps.backup.mainOffline());
    },
  };
  /** Rows sent before the list: MAIN/BACKUP (or nothing) are the gateways made from them. */
  const idOf = (g: string | null) => (!g || g === 'MAIN' ? 'main' : g === 'BACKUP' ? 'backup' : g);

  /**
   * Which gateways to try, in order: `only` forces one (a test); otherwise the Default, then the next switched-on, tested
   * gateway by order — skipping those the last health check found offline (unless all are).
   */
  async function routeFor(only?: string): Promise<{ id: string; name: string; cfg: GatewayConfig }[]> {
    if (only) {
      const g = (await gateways.all()).get(only);
      return g ? [{ id: only, name: g.name, cfg: g.cfg }] : [];
    }
    const list = await gateways.routing();
    const online: RouteGateway[] = [];
    for (const g of list) if (!(await gateways.offline(g.id))) online.push(g);
    return online.length ? online : list;
  }
  /** A failure the next gateway should take: no answer, 5xx, queue full — not a refused sign-in (401/403). */
  const handOver = (r: SendResult) => !r.ok && r.retry && r.status !== 401 && r.status !== 403;

  async function send(row: SmsRow, at: Date, task: SmsTaskFacts | undefined, person: SmsPersonFacts | undefined, only?: string, secretText?: string): Promise<'sent' | 'held' | 'waiting' | 'failed' | 'retry' | 'taken' | 'blocked'> {
    const kind = row.kind;
    // A row the sweep picked up (waiting, held): not the first try of a row made already claimed.
    const retry = row.status !== 'SENDING';
    // Claimed first: another sweep that has it (or changed it) sends it, not this one.
    if (retry && !(await store.claim(row.id, at))) return 'taken';
    // The number as it is now (a corrected number), checked against the allowed countries as they are now.
    const phone = kind !== 'TEST' && person?.phone ? person.phone : row.phone;
    const blocked = countryBlock(phone, await deps.config.allowedCountries());
    if (blocked) {
      await store.update(row.id, { status: 'BLOCKED', phone, claimedAt: null, heldUntil: null, reason: blocked }, CLAIMED);
      deps.logger?.info?.('sms not sent: country not allowed', { id: row.id, kind, to: maskPhone(phone) });
      return 'blocked';
    }
    // Sign-in codes go at once: never held (quiet hours, Pause) nor limited per hour (owner, 12 Dec 2026).
    // A reminder sent by hand (20 Dec 2026): never held either, and its hourly limit was looked at when it was made.
    // Its retry: one SMS per task per person per hour still — another one reached them since: not sent.
    if (kind === 'REMIND' && retry && row.taskId && row.userId) {
      if (await store.otherSending(row.taskId, row.userId, row.id, new Date(at.getTime() - CLAIM_STALE_MS))) {
        await store.update(row.id, { status: 'WAITING', claimedAt: null, heldUntil: null, nextAttemptAt: new Date(at.getTime() + 60_000), reason: SMS_WORDS.hourly }, CLAIMED);
        return 'waiting';
      }
      if (capWait(await store.lastAccepted(row.taskId, row.userId), at)) {
        await store.update(row.id, { status: 'CANCELLED', claimedAt: null, heldUntil: null, cancelledAt: at, reason: REMIND_SMS_WORDS.limit }, CLAIMED);
        return 'failed';
      }
    }
    if (kind !== 'TEST' && kind !== 'SIGNIN' && kind !== 'REMIND' && row.userId) {
      const { prefs, ctx } = await deps.person(row.userId, at);
      const hold = holdUntil(kind, prefs, ctx);
      if (hold) {
        await store.update(row.id, { status: 'HELD', claimedAt: null, heldUntil: hold.until, nextAttemptAt: hold.until, reason: hold.why === 'quiet' ? SMS_WORDS.heldQuiet : SMS_WORDS.heldPaused }, CLAIMED);
        return 'held';
      }
      // One SMS per subject (the task, or what a new kind is about) per person per hour.
      const subject = row.dedupeKey.startsWith(FOLLOW_UP_PREFIX) ? null : (row.taskId ?? row.refId);
      if (subject) {
        // Another sweep sending to this person for this task right now: wait a minute, then the hourly rule decides.
        // (Both claim before they look, so of two at the same time at least one sees the other.)
        // A reminder sent by hand that waits for its retry counts as this hour's SMS too.
        const remindPending = !!row.taskId && (await store.remindPending(row.taskId, row.userId, row.id, new Date(at.getTime() - ONE_PER_MS)));
        if (remindPending || (await store.otherSending(subject, row.userId, row.id, new Date(at.getTime() - CLAIM_STALE_MS)))) {
          await store.update(row.id, { status: 'WAITING', claimedAt: null, heldUntil: null, nextAttemptAt: new Date(at.getTime() + 60_000), reason: SMS_WORDS.hourly }, CLAIMED);
          return 'waiting';
        }
        const wait = capWait(await store.lastAccepted(subject, row.userId), at);
        if (wait) {
          await store.update(row.id, { status: 'WAITING', claimedAt: null, heldUntil: null, nextAttemptAt: wait, reason: SMS_WORDS.hourly }, CLAIMED);
          return 'waiting';
        }
      }
    }
    // WhatsApp (15 Dec 2026): the person's choice decides how a message that hasn't gone yet goes.
    if (kind !== 'TEST' && kind !== 'SIGNIN' && row.channel !== 'SMS' && deps.whatsapp && person) {
      const choice = person.channel ?? 'SMS';
      if (choice === 'WHATSAPP' || choice === 'BOTH') {
        const wa = await whatsAppFirst(row, at, phone, isTaskKind(kind) && task && row.taskId ? textFor(kind, row.taskId, task, at, row.userId ? await langFor(row.userId) : 'en') : row.text, choice, person, task);
        if (wa) return wa;
      }
    }
    // By SMS: only while SMS can take this kind (WhatsApp may be on while SMS is off).
    if (kind !== 'TEST' && kind !== 'SIGNIN' && !(await smsTakes(kind))) {
      const why = (await deps.config.isOn()) ? SMS_WORDS.waKindOff : SMS_WORDS.waSmsOff;
      await store.update(row.id, { status: 'CANCELLED', claimedAt: null, heldUntil: null, cancelledAt: at, reason: why }, CLAIMED);
      return 'failed';
    }
    const route = await routeFor(only ?? (kind === 'TEST' ? (await gateways.routing()).find((g) => g.isDefault)?.id ?? 'main' : undefined));
    // The text as it is now (a renamed task, a moved date).
    const text = isTaskKind(kind) && task && row.taskId ? textFor(kind, row.taskId, task, at, row.userId ? await langFor(row.userId) : 'en') : row.text;
    const attempts = row.attempts + 1;
    // A sign-in code's text goes to the gateway only: the row keeps "Sign-in code (hidden)" (owner, 12 Dec 2026).
    const message = { id: row.id, phone, text: secretText ?? text, ttlSeconds: SMS_TTL_SECONDS };
    let via: string | null = null;
    let viaName: string | null = null;
    let result: SendResult = { ok: false, retry: false, reason: SMS_WORDS.notConfigured };
    for (const g of route) {
      if (via) deps.logger?.info?.('sms: gateway unreachable, trying the next one', { id: row.id, from: viaName, to: g.name, reason: result.ok ? null : result.reason });
      via = g.id;
      viaName = g.name;
      result = await deps.gateway.send(g.cfg, message);
      if (!handOver(result)) break;
    }
    const gw = { gateway: via, gatewayName: viaName };
    if (result.ok) {
      const patch = { ...gw, channel: 'SMS' as const, attempts, text, phone, acceptedAt: at, gatewayState: knownGatewayState(result.state), checkAfter: new Date(at.getTime() + CHECK_AFTER_MS), heldUntil: null, reason: null, claimedAt: null };
      // A webhook may have come already (it can be quicker than the answer): then only the facts are kept.
      if (!(await store.update(row.id, { ...patch, status: 'SENT' }, CLAIMED))) {
        await store.update(row.id, { ...gw, attempts, text, phone, acceptedAt: at, heldUntil: null, claimedAt: null });
      }
      deps.logger?.info?.('sms sent', { id: row.id, kind, to: maskPhone(phone) });
      return 'sent';
    }
    const next = result.retry && kind !== 'TEST' && kind !== 'SIGNIN' ? afterFailure(attempts, at) : null;
    if (next) {
      await store.update(row.id, { ...gw, channel: 'SMS', attempts, status: 'WAITING', claimedAt: null, heldUntil: null, nextAttemptAt: next, reason: SMS_WORDS.retrying(result.reason) }, CLAIMED);
      return 'retry';
    }
    await store.update(row.id, { ...gw, channel: 'SMS', attempts, status: 'FAILED', claimedAt: null, failedAt: at, heldUntil: null, reason: result.reason }, CLAIMED);
    deps.logger?.warn?.('sms failed', { id: row.id, kind, to: maskPhone(phone), reason: result.reason });
    return 'failed';
  }

  /** A follow-up SMS for a WhatsApp row (the same alert), sent now; at most one per row (its dedupe key). */
  async function followUp(row: SmsRow, phone: string, text: string, at: Date, task: SmsTaskFacts | undefined, person: SmsPersonFacts | undefined): Promise<void> {
    const made = await store.insert({ dedupeKey: followUpKey(row.id), taskId: row.taskId, userId: row.userId, kind: row.kind, beforeMinutes: row.beforeMinutes, dueDay: row.dueDay, refId: row.refId, refAt: row.refAt, phone, text, status: 'WAITING', nextAttemptAt: at, channel: 'SMS' });
    if (made) await send(made, at, task, person);
  }

  /**
   * WhatsApp first (the person chose WhatsApp or both). Null: WhatsApp can't take this kind now and the person allows
   * SMS — the row goes on by SMS. Otherwise what happened (a failure falls back to a follow-up SMS when allowed).
   */
  async function whatsAppFirst(row: SmsRow, at: Date, phone: string, text: string, choice: 'WHATSAPP' | 'BOTH', person: SmsPersonFacts, task: SmsTaskFacts | undefined): Promise<'sent' | 'failed' | null> {
    const kind = row.kind;
    const smsAllowed = choice === 'BOTH' || person.waFallback !== false;
    const r: WaAttempt = await deps.whatsapp!.sendAlert(kind, phone, text);
    const attempts = row.attempts + 1;
    const wa = { channel: 'WHATSAPP' as const, gateway: 'whatsapp', gatewayName: 'WhatsApp', attempts, text, phone, claimedAt: null, heldUntil: null };
    if (r.ok) {
      await store.update(row.id, { ...wa, status: 'SENT', providerMessageId: r.id, acceptedAt: at, gatewayState: 'Sent', checkAfter: null, reason: null }, CLAIMED);
      deps.logger?.info?.('whatsapp sent', { id: row.id, kind, to: maskPhone(phone) });
      if (choice === 'BOTH' && (await smsTakes(kind))) await followUp(row, phone, text, at, task, person);
      return 'sent';
    }
    const smsCan = smsAllowed && (await smsTakes(kind));
    if ('unavailable' in r) {
      if (smsCan) return null;
      await store.update(row.id, { ...wa, status: 'FAILED', failedAt: at, checkAfter: null, reason: SMS_WORDS.waFailed(r.reason) }, CLAIMED);
      return 'failed';
    }
    deps.logger?.warn?.('whatsapp failed', { id: row.id, kind, to: maskPhone(phone), reason: r.reason });
    await store.update(row.id, { ...wa, status: 'FAILED', failedAt: at, checkAfter: null, reason: smsCan ? SMS_WORDS.waFallback(r.reason) : SMS_WORDS.waFailed(r.reason), ...(smsCan ? { notDeliveredAt: at } : {}) }, CLAIMED);
    if (smsCan) await followUp(row, phone, text, at, task, person);
    return 'failed';
  }

  /**
   * WhatsApp delivery reports (Meta's webhook, its signature checked): sent, delivered / read, failed. A failure falls
   * back to a follow-up SMS when the person allows it (once: the follow-up's dedupe key).
   */
  async function applyWhatsAppStatus(events: { id: string; status: 'sent' | 'delivered' | 'read' | 'failed'; errorCode: number | null; error: string | null }[]): Promise<number> {
    const at = now();
    let n = 0;
    for (const e of events) {
      const row = await store.byProviderId(e.id);
      if (!row || row.channel !== 'WHATSAPP') continue;
      n++;
      if (e.status === 'sent') {
        if (row.status === 'SENT' && !row.sentAt) await store.update(row.id, { sentAt: at }, ['SENT']);
        continue;
      }
      if (e.status === 'delivered' || e.status === 'read') {
        await store.update(row.id, { status: 'DELIVERED', deliveredAt: row.deliveredAt ?? at, sentAt: row.sentAt ?? at, gatewayState: 'Delivered', reason: null }, ['SENT']);
        continue;
      }
      if (row.status !== 'SENT') continue;
      const why = explainMetaError({ code: e.errorCode ?? undefined, message: e.error ?? undefined }, { name: '', language: '' }).reason;
      const person = row.userId ? (await facts.people([row.userId])).get(row.userId) : undefined;
      const smsCan = !!person && row.kind !== 'TEST' && row.kind !== 'SIGNIN' && (person.channel === 'BOTH' ? false : person.waFallback !== false) && person.smsUrgent && (await smsTakes(row.kind));
      await store.update(row.id, { status: 'FAILED', failedAt: at, gatewayState: 'Failed', reason: smsCan ? SMS_WORDS.waFallback(why) : SMS_WORDS.waFailed(why), ...(smsCan || person?.channel === 'BOTH' ? { notDeliveredAt: at } : {}) }, ['SENT']);
      if (smsCan && (await deps.config.isOn())) {
        const task = row.taskId ? (await facts.tasks([row.taskId])).get(row.taskId) : undefined;
        await followUp(row, person!.phone ?? row.phone, row.text, at, task, person);
      }
    }
    return n;
  }

  /** WhatsApp one-shots (a test, a sign-in code): logged like the SMS ones (channel WhatsApp), never swept. */
  async function whatsAppNow(input: { kind: 'TEST' | 'SIGNIN'; userId: string | null; phone: string; text: string; send: () => Promise<WaAttempt> }): Promise<{ ok: boolean; blocked: boolean; id: string; reason: string | null }> {
    const at = now();
    const row = await store.insert({ dedupeKey: `${input.kind === 'TEST' ? 'wt' : 'ws'}:${randomUUID()}`, taskId: null, userId: input.userId, kind: input.kind, beforeMinutes: null, dueDay: null, phone: input.phone, text: input.text, status: 'SENDING', claimedAt: at, nextAttemptAt: at, channel: 'WHATSAPP' });
    if (!row) throw new Error('could not record the WhatsApp message');
    const blocked = countryBlock(input.phone, await deps.config.allowedCountries());
    if (blocked) {
      await store.update(row.id, { status: 'BLOCKED', claimedAt: null, reason: blocked }, CLAIMED);
      return { ok: false, blocked: true, id: row.id, reason: blocked };
    }
    const r = await input.send();
    const wa = { gateway: 'whatsapp', gatewayName: 'WhatsApp', attempts: 1, claimedAt: null };
    if (r.ok) {
      await store.update(row.id, { ...wa, status: 'SENT', providerMessageId: r.id, acceptedAt: at, gatewayState: 'Sent', checkAfter: null }, CLAIMED);
      return { ok: true, blocked: false, id: row.id, reason: null };
    }
    await store.update(row.id, { ...wa, status: 'FAILED', failedAt: at, reason: SMS_WORDS.waFailed(r.reason) }, CLAIMED);
    return { ok: false, blocked: false, id: row.id, reason: r.reason };
  }

  /** System Settings → WhatsApp → "Send test message" (works before WhatsApp is switched on). */
  async function sendWhatsAppTest(phone: string) {
    if (!deps.whatsapp) throw new Error('WhatsApp is not set up on this server');
    const wa = deps.whatsapp;
    return whatsAppNow({ kind: 'TEST', userId: null, phone, text: 'WhatsApp test message', send: () => wa.sendTest(phone) });
  }

  /** A two-step sign-in code by WhatsApp, now; the row keeps "Sign-in code (hidden)" — the code is never stored. */
  async function sendSignInCodeWhatsApp(userId: string, phone: string, code: string) {
    if (!deps.whatsapp) return { ok: false, blocked: false, id: '', reason: 'WhatsApp is not set up' };
    const wa = deps.whatsapp;
    return whatsAppNow({ kind: 'SIGNIN', userId, phone, text: SIGNIN_HIDDEN_TEXT, send: () => wa.sendCode(phone, code) });
  }

  /** A gateway state for a row (webhook or status check). */
  async function applyState(row: SmsRow, state: string, error: string | null, at: Date): Promise<void> {
    if (FINAL.includes(row.status)) return;
    const accepted = row.acceptedAt ?? at;
    if (state === 'Delivered') {
      await store.update(row.id, { status: 'DELIVERED', deliveredAt: at, sentAt: row.sentAt ?? at, acceptedAt: accepted, gatewayState: state, checkAfter: null, heldUntil: null, reason: null });
    } else if (state === 'Failed') {
      await store.update(row.id, { status: 'FAILED', failedAt: at, acceptedAt: accepted, gatewayState: state, checkAfter: null, heldUntil: null, reason: SMS_WORDS.phoneFailed(error) });
    } else if (state === 'Cancelled') {
      await store.update(row.id, { status: 'CANCELLED', cancelledAt: at, gatewayState: state, checkAfter: null, heldUntil: null, reason: SMS_WORDS.phoneCancelled });
    } else if (state === 'Sent') {
      await store.update(row.id, { sentAt: row.sentAt ?? at, gatewayState: state, ...(row.status === 'SENT' ? {} : { status: 'SENT', acceptedAt: accepted, checkAfter: new Date(at.getTime() + CHECK_AFTER_MS) }) });
    } else {
      await store.update(row.id, { gatewayState: knownGatewayState(state) });
    }
  }

  async function check(at: Date, outOfTime: () => boolean): Promise<number> {
    const rows = await store.toCheck(at, SEND_BATCH);
    if (rows.length === 0) return 0;
    const all = await gateways.all();
    let n = 0;
    for (const row of rows) {
      if (outOfTime()) break;
      // Asked of the gateway that sent it.
      const cfg = all.get(idOf(row.gateway))?.cfg;
      if (!cfg) continue;
      n++;
      const giveUp = !row.acceptedAt || at.getTime() - row.acceptedAt.getTime() >= CHECK_FOR_MS;
      const r = await deps.gateway.status(cfg, row.id);
      if (r.ok) {
        await applyState(row, r.state, r.error, at);
        if (r.state === 'Delivered' || r.state === 'Failed' || r.state === 'Cancelled') continue;
      }
      await store.update(row.id, giveUp ? { checkAfter: null, reason: SMS_WORDS.noReport } : { checkAfter: new Date(at.getTime() + CHECK_AFTER_MS) }, ['SENT']);
    }
    return n;
  }

  /**
   * Claims a run never finished. The gateway is asked first: if it has the message, the earlier try got through and its
   * state is recorded (never sent twice); only a message it doesn't know (404) is sent again. No answer: asked next run.
   */
  async function settleStale(before: Date, at: Date, outOfTime: () => boolean): Promise<void> {
    const rows = await store.staleClaims(before, SEND_BATCH);
    if (rows.length === 0) return;
    const all = [...(await gateways.all())];
    for (const row of rows) {
      if (outOfTime()) break;
      const claimedAt = row.claimedAt!;
      // Asked of each saved gateway in turn (the one it was tried on first): one that has it sent it.
      const order = [...all.filter(([id]) => row.gateway && id === idOf(row.gateway)), ...all.filter(([id]) => !row.gateway || id !== idOf(row.gateway))];
      let r: Awaited<ReturnType<typeof deps.gateway.status>> | null = null;
      let found: [string, { name: string }] | null = null;
      for (const [id, g] of order) {
        const s = await deps.gateway.status(g.cfg, row.id);
        if (!r || s.ok || !s.notFound) r = s;
        if (s.ok) {
          found = [id, g];
          break;
        }
        if (!s.ok && !s.notFound) break; // no answer: asked again next run
      }
      if (r?.ok && found) {
        await store.update(row.id, { gateway: found[0], gatewayName: found[1].name });
        const accepted = row.acceptedAt ?? claimedAt;
        const done = await store.settleClaim(row.id, claimedAt, { status: 'SENT', claimedAt: null, attempts: row.attempts + 1, acceptedAt: accepted, gatewayState: knownGatewayState(r.state), checkAfter: new Date(at.getTime() + CHECK_AFTER_MS), heldUntil: null, reason: null });
        const fresh = done ? await store.get(row.id) : null;
        if (fresh) await applyState(fresh, r.state, r.error, at);
      } else if (!r || (!r.ok && r.notFound)) {
        await store.settleClaim(row.id, claimedAt, { status: 'WAITING', claimedAt: null, nextAttemptAt: at, reason: SMS_WORDS.unfinished });
      }
    }
  }

  async function run(): Promise<{ planned: number; cancelled: number; sent: number; held: number; failed: number; checked: number }> {
    const at = now();
    const started = clock();
    const outOfTime = () => clock() - started > budgetMs;
    const out = { planned: 0, cancelled: 0, sent: 0, held: 0, failed: 0, checked: 0 };
    // Claims a run that never finished left behind, and test messages that never finished.
    const stale = new Date(at.getTime() - CLAIM_STALE_MS);
    await settleStale(stale, at, outOfTime);
    await store.expireTests(stale, at, SMS_WORDS.testExpired);
    // WhatsApp (15 Dec 2026): the sweep works while SMS or WhatsApp is on (each message then goes the person's way).
    const on = (await deps.config.isOn()) || (deps.whatsapp ? await deps.whatsapp.isOn() : false);
    if (on) {
      await facts.stampSuperUrgent(at);
      out.planned = await plan(at);
      out.planned += await planExtras(at);
    }
    // Waiting and held rows that no longer apply.
    const open = await store.open();
    const tasks = await facts.tasks([...new Set(open.map((r) => r.taskId).filter((x): x is string => !!x))]);
    const people = await facts.people([...new Set(open.map((r) => r.userId).filter((x): x is string => !!x))]);
    const extraWhy = await extraStops(open.filter((r) => isExtraKind(r.kind)), on, people, at);
    const whyNot = (row: SmsRow) => (isExtraKind(row.kind) ? (extraWhy.get(row.id) ?? null) : row.kind === 'REMIND' ? remindStop(row, on, tasks, people) : stopReason(row, factsOf(row, on, tasks, people), at));
    for (const row of open) {
      const why = whyNot(row);
      if (why && (await cancel(row, why, at))) out.cancelled++;
    }
    // Send what is due (test messages are sent straight away by sendTest, never here).
    if (on) {
      for (const row of await store.due(at, SEND_BATCH)) {
        if (outOfTime()) break;
        if (row.kind === 'TEST' || row.kind === 'SIGNIN') continue;
        const why = whyNot(row);
        if (why) {
          if (await cancel(row, why, at)) out.cancelled++;
          continue;
        }
        const r = await send(row, at, row.taskId ? tasks.get(row.taskId) : undefined, row.userId ? people.get(row.userId) : undefined);
        if (r === 'sent') out.sent++;
        else if (r === 'held') out.held++;
        else if (r === 'failed') out.failed++;
      }
    }
    out.checked = await check(at, outOfTime);
    await notDelivered(at, outOfTime);
    return out;
  }

  /**
   * 12 Dec 2026: a task alert that failed, or has no delivery report 10 minutes after the gateway took it — its managers
   * are told and the person emailed, once per row (marked before telling, so two sweeps never tell twice). Tests and
   * blocked messages never; records older than a day neither.
   */
  async function notDelivered(at: Date, outOfTime: () => boolean): Promise<void> {
    if (!deps.alerts) return;
    const since = new Date(at.getTime() - NOT_DELIVERED_LOOKBACK_MS);
    const rows = await store.notDeliveredDue({ failedSince: since, acceptedSince: since, acceptedBefore: new Date(at.getTime() - NOT_DELIVERED_AFTER_MS) }, SEND_BATCH);
    for (const row of rows) {
      if (outOfTime()) break;
      if (!row.taskId || !row.userId || !(await store.markNotDelivered(row.id, at))) continue;
      const reason = row.status === 'FAILED' ? (row.reason ?? SMS_WORDS.phoneFailed(null)) : SMS_WORDS.noReport10;
      try {
        const r = await deps.alerts.notDelivered({ row, reason });
        await store.update(row.id, { managersTold: r.told, emailSentAt: r.emailed ? at : null });
      } catch (err) {
        deps.logger?.warn?.('sms not-delivered alert failed', { id: row.id, err: String(err) });
      }
    }
  }

  /**
   * Send reminder (owner, 20 Dec 2026): a reminder someone on the task sent its assignee by hand, by SMS now — one try
   * now (the next gateway when one can't be reached), then the sweep's retries. Never held for quiet hours or Pause and
   * whatever the person's own SMS switches say (owner, decision 3), but only while SMS is on, only to an allowed
   * country (else logged Not sent), and one SMS per task per person per hour like every task SMS (else logged
   * Cancelled — not counted, never given to the gateway). Always by SMS, never WhatsApp (out of scope).
   */
  async function sendReminderNow(input: { taskId: string; userId: string; phone: string; text: string }): Promise<RemindSmsResult> {
    if (!(await deps.config.isOn())) return { status: 'off', reason: REMIND_SMS_WORDS.off };
    const at = now();
    const base = { dedupeKey: `r:${randomUUID()}`, taskId: input.taskId, userId: input.userId, kind: 'REMIND' as const, beforeMinutes: null, dueDay: null, phone: input.phone, text: input.text, nextAttemptAt: at, channel: 'SMS' as const };
    const blocked = countryBlock(input.phone, await deps.config.allowedCountries());
    if (blocked) {
      const row = await store.insert({ ...base, status: 'BLOCKED' });
      if (row) await store.update(row.id, { reason: blocked });
      return { status: 'blocked', reason: blocked };
    }
    // The hourly rule looked at and the row made in one step, one at a time per task: of two at the same moment (two
    // senders, or SMS and email-and-SMS within milliseconds) the second sees the first. A reminder waiting for its
    // retry counts as the hour's SMS. Made already claimed: no sweep sends it while this try runs.
    const { row, busy } = await store.insertRemind({ ...base, taskId: input.taskId, userId: input.userId }, at, {
      hourAgo: new Date(at.getTime() - ONE_PER_MS),
      sendingSince: new Date(at.getTime() - CLAIM_STALE_MS),
      busyPatch: { reason: REMIND_SMS_WORDS.limit, cancelledAt: at },
    });
    if (busy) return { status: 'limit', reason: REMIND_SMS_WORDS.limit };
    const r = await send(row, at, undefined, undefined);
    const saved = await store.get(row.id);
    if (r === 'sent') return { status: 'sent', reason: null };
    if (r === 'retry') return { status: 'retrying', reason: saved?.reason ?? null };
    if (r === 'blocked') return { status: 'blocked', reason: saved?.reason ?? null };
    return { status: 'failed', reason: saved?.reason ?? null };
  }

  /** System Settings → "Send test SMS": one try, now (works before SMS is switched on). */
  async function sendTest(phone: string, which?: string, text?: string): Promise<{ ok: boolean; blocked: boolean; id: string; reason: string | null }> {
    const at = now();
    // Made already claimed: no sweep ever sends a test message. `text`: another test's words (Site alerts' test alert).
    const row = await store.insert({ dedupeKey: `t:${randomUUID()}`, taskId: null, userId: null, kind: 'TEST', beforeMinutes: null, dueDay: null, phone, text: text ?? testSmsText(), status: 'SENDING', claimedAt: at, nextAttemptAt: at });
    if (!row) throw new Error('could not record the test SMS');
    const r = await send(row, at, undefined, undefined, which);
    const saved = await store.get(row.id);
    return { ok: r === 'sent', blocked: r === 'blocked', id: row.id, reason: r === 'sent' ? null : (saved?.reason ?? null) };
  }

  /**
   * More SMS (owner, 12 Dec 2026): a two-step sign-in code, now — one try (the main phone, or the next one when it can't
   * be reached), never held for quiet hours or Pause, never limited per hour, but only to an allowed country. The row
   * keeps "Sign-in code (hidden)": the code goes to the gateway only and is never stored, logged or exported.
   */
  async function sendSignInCode(userId: string, phone: string, text: string): Promise<{ ok: boolean; blocked: boolean; id: string }> {
    const at = now();
    // Made already claimed: no sweep ever sends it (or sends it again).
    const row = await store.insert({ dedupeKey: `s:${randomUUID()}`, taskId: null, userId, kind: 'SIGNIN', beforeMinutes: null, dueDay: null, phone, text: SIGNIN_HIDDEN_TEXT, status: 'SENDING', claimedAt: at, nextAttemptAt: at });
    if (!row) throw new Error('could not record the sign-in code SMS');
    const r = await send(row, at, undefined, undefined, undefined, text);
    return { ok: r === 'sent', blocked: r === 'blocked', id: row.id };
  }

  /**
   * A delivery report. `verified`: its signature was checked — its news is taken as it is. Otherwise it is only a hint:
   * the row (if it is ours) is checked with the gateway on the next run.
   */
  async function applyWebhook(event: { event?: unknown; payload?: { messageId?: unknown; reason?: unknown } }, verified: boolean): Promise<'applied' | 'scheduled' | 'ignored'> {
    const id = typeof event.payload?.messageId === 'string' ? event.payload.messageId : null;
    if (!id || id.length > 191) return 'ignored';
    const row = await store.get(id);
    if (!row || FINAL.includes(row.status)) return 'ignored';
    const at = now();
    if (!verified) {
      if (row.status !== 'SENT') return 'ignored';
      await store.update(row.id, { checkAfter: at }, ['SENT']);
      return 'scheduled';
    }
    const state = { 'sms:sent': 'Sent', 'sms:delivered': 'Delivered', 'sms:failed': 'Failed', 'sms:cancelled': 'Cancelled' }[String(event.event)];
    if (!state) return 'ignored';
    const reason = typeof event.payload?.reason === 'string' ? event.payload.reason.replace(/\+?\d[\d\s-]{5,}\d/g, '••••').slice(0, 120) : null;
    await applyState(row, state, reason, at);
    return 'applied';
  }

  return { run, sendTest, sendSignInCode, sendReminderNow, applyWebhook, sendWhatsAppTest, sendSignInCodeWhatsApp, applyWhatsAppStatus, textsOn, queueExtras };
}

export type SmsService = ReturnType<typeof createSmsService>;
