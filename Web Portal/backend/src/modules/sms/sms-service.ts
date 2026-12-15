import { randomUUID } from 'node:crypto';
import type { DeliveryContext, PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { GatewayClient, GatewayConfig, SendResult } from './gateway-client';
import { isValidE164, maskPhone, phoneAllowed, phoneCountry } from './phone';
import type { SmsConfig } from './sms-config';
import { afterFailure, capWait, holdUntil, planSms, stopReason, STOP_WORDS, type PlanTask, type RowFacts } from './sms-plan';
import { OPEN_STATUSES, type SmsRow, type SmsStatus, type SmsStore } from './sms-store';
import type { RouteGateway } from './sms-gateways';
import { buildSmsText, isExtraKind, isTaskKind, SIGNIN_HIDDEN_TEXT, testSmsText, type SmsKind, type TaskSmsKind } from './sms-text';
import { DEFAULT_SMS_KIND_SETTINGS, EXTRA_STOP_WORDS, kindOn, personKindOn, type PersonKindSwitches, type PlannedExtra, type SmsExtraSource, type SmsKindSettings } from './sms-kinds';
import { zonedDay, zonedInstant } from '../../lib/working-days';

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
} as const;

/** More SMS (owner): at most 5 system alerts per administrator per day. */
export const SYSTEM_PER_DAY = 5;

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

  const textFor = (kind: TaskSmsKind, taskId: string, t: { key: string; title: string; dueDay: string | null }, at: Date) =>
    buildSmsText({ kind, key: t.key, title: t.title, dueDay: t.dueDay, now: at, timeZone: deps.timeZone, link: taskLinkOf(deps.appUrl, taskId) });

  function factsOf(row: Pick<SmsRow, 'taskId' | 'userId'>, on: boolean, tasks: Map<string, SmsTaskFacts>, people: Map<string, SmsPersonFacts>): RowFacts {
    const u = row.userId ? people.get(row.userId) : undefined;
    const t = row.taskId ? tasks.get(row.taskId) : undefined;
    return {
      smsOn: on,
      user: u ? { active: u.active, smsUrgent: u.smsUrgent, phoneValid: isValidE164(u.phone) } : null,
      task: t ?? null,
    };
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
        text: textFor(p.kind, p.taskId, t, at),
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

  /** Why this person can't get a message of this kind now (null: they can). */
  function personStop(kind: SmsKind, p: SmsPersonFacts | undefined): string | null {
    if (!p || !p.active) return STOP_WORDS.account;
    if (!p.smsUrgent) return STOP_WORDS.personOff;
    if (!isValidE164(p.phone)) return STOP_WORDS.number;
    if (isExtraKind(kind) && !personKindOn(kind, p.kinds)) return EXTRA_STOP_WORDS.personKindOff;
    if (kind === 'SYSTEM' && !p.admin) return SMS_WORDS.notAdmin;
    return null;
  }

  /** More SMS: system alerts an administrator got today (company day), at most SYSTEM_PER_DAY. */
  async function overSystemLimit(userId: string, at: Date): Promise<boolean> {
    const since = zonedInstant(zonedDay(at, deps.timeZone), '00:00', deps.timeZone);
    return (await store.kindCountSince('SYSTEM', userId, since)) >= SYSTEM_PER_DAY;
  }

  /**
   * More SMS: make the rows for these planned messages, like the task alerts — the unique dedupe key makes a duplicate
   * impossible; a number whose country isn't allowed is logged Not sent once per person per subject per day.
   */
  async function makeExtras(planned: PlannedExtra[], at: Date): Promise<number> {
    if (planned.length === 0) return 0;
    const have = await store.existingKeys(planned.map((p) => p.dedupeKey));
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
      if (personStop(p.kind, person) || !person?.phone) continue;
      if (p.kind === 'SYSTEM' && (await overSystemLimit(p.userId, at))) {
        deps.logger?.info?.('sms: system alert not sent, 5 today already', { userId: p.userId, key: p.dedupeKey });
        continue;
      }
      const blocked = countryBlock(person.phone, allowed);
      if (blocked && blockedToday.has(blockedKey(p))) continue;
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
        text: p.text,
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
    }
    return made;
  }

  /** More SMS: what the new kinds' sources say is due now (each kind only while its switch is on). */
  async function planExtras(at: Date): Promise<number> {
    if (!deps.extras?.length) return 0;
    const settings = await kindSettings();
    const planned: PlannedExtra[] = [];
    for (const src of deps.extras) {
      if (!kindOn(src.kind, settings)) continue;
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
    const left: SmsRow[] = [];
    for (const row of rows) {
      const kind = row.kind;
      const why = !on ? STOP_WORDS.smsOff : isExtraKind(kind) && !kindOn(kind, settings) ? EXTRA_STOP_WORDS.kindOff : personStop(kind, row.userId ? people.get(row.userId) : undefined);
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
    // Claimed first: another sweep that has it (or changed it) sends it, not this one.
    if (row.status !== 'SENDING' && !(await store.claim(row.id, at))) return 'taken';
    // The number as it is now (a corrected number), checked against the allowed countries as they are now.
    const phone = kind !== 'TEST' && person?.phone ? person.phone : row.phone;
    const blocked = countryBlock(phone, await deps.config.allowedCountries());
    if (blocked) {
      await store.update(row.id, { status: 'BLOCKED', phone, claimedAt: null, heldUntil: null, reason: blocked }, CLAIMED);
      deps.logger?.info?.('sms not sent: country not allowed', { id: row.id, kind, to: maskPhone(phone) });
      return 'blocked';
    }
    // Sign-in codes go at once: never held (quiet hours, Pause) nor limited per hour (owner, 12 Dec 2026).
    if (kind !== 'TEST' && kind !== 'SIGNIN' && row.userId) {
      const { prefs, ctx } = await deps.person(row.userId, at);
      const hold = holdUntil(kind, prefs, ctx);
      if (hold) {
        await store.update(row.id, { status: 'HELD', claimedAt: null, heldUntil: hold.until, nextAttemptAt: hold.until, reason: hold.why === 'quiet' ? SMS_WORDS.heldQuiet : SMS_WORDS.heldPaused }, CLAIMED);
        return 'held';
      }
      // One SMS per subject (the task, or what a new kind is about) per person per hour.
      const subject = row.taskId ?? row.refId;
      if (subject) {
        // Another sweep sending to this person for this task right now: wait a minute, then the hourly rule decides.
        // (Both claim before they look, so of two at the same time at least one sees the other.)
        if (await store.otherSending(subject, row.userId, row.id, new Date(at.getTime() - CLAIM_STALE_MS))) {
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
    const route = await routeFor(only ?? (kind === 'TEST' ? (await gateways.routing()).find((g) => g.isDefault)?.id ?? 'main' : undefined));
    // The text as it is now (a renamed task, a moved date).
    const text = isTaskKind(kind) && task && row.taskId ? textFor(kind, row.taskId, task, at) : row.text;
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
      const patch = { ...gw, attempts, text, phone, acceptedAt: at, gatewayState: knownGatewayState(result.state), checkAfter: new Date(at.getTime() + CHECK_AFTER_MS), heldUntil: null, reason: null, claimedAt: null };
      // A webhook may have come already (it can be quicker than the answer): then only the facts are kept.
      if (!(await store.update(row.id, { ...patch, status: 'SENT' }, CLAIMED))) {
        await store.update(row.id, { ...gw, attempts, text, phone, acceptedAt: at, heldUntil: null, claimedAt: null });
      }
      deps.logger?.info?.('sms sent', { id: row.id, kind, to: maskPhone(phone) });
      return 'sent';
    }
    const next = result.retry && kind !== 'TEST' && kind !== 'SIGNIN' ? afterFailure(attempts, at) : null;
    if (next) {
      await store.update(row.id, { ...gw, attempts, status: 'WAITING', claimedAt: null, heldUntil: null, nextAttemptAt: next, reason: SMS_WORDS.retrying(result.reason) }, CLAIMED);
      return 'retry';
    }
    await store.update(row.id, { ...gw, attempts, status: 'FAILED', claimedAt: null, failedAt: at, heldUntil: null, reason: result.reason }, CLAIMED);
    deps.logger?.warn?.('sms failed', { id: row.id, kind, to: maskPhone(phone), reason: result.reason });
    return 'failed';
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
    const on = await deps.config.isOn();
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
    const whyNot = (row: SmsRow) => (isExtraKind(row.kind) ? (extraWhy.get(row.id) ?? null) : stopReason(row, factsOf(row, on, tasks, people), at));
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

  return { run, sendTest, sendSignInCode, applyWebhook };
}

export type SmsService = ReturnType<typeof createSmsService>;
