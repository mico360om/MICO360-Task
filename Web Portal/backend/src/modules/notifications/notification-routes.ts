import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { MAX_BULK_NOTIFICATIONS, type NotificationService } from './notification-service';
import { KIND_KEYS } from './notification-kinds';
import type { ListScope } from './notification-repository';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import type { AuthGuard } from '../auth/auth-guard';
import { dailyEmailOn, dailyEmailPrefs, normalizePreferences, weeklySummaryOn, DAILY_EMAIL_TIME, MAX_REMINDER_LEAD_MINUTES, NEW_DAILY_EMAIL_PARTS, NEW_PART_MATCH, OLD_DAILY_EMAIL_PARTS, type DailyEmailPrefs, type NotificationPreferences } from './notification-preferences';
import { KIND_TYPES, legacyMutedView, mergeLegacyMuted, POLICY_KINDS, type NotificationPolicy } from '../notify-policy/policy';
import { cleanBreakThrough, cleanChannels, cleanPauseUntil, cleanQuietHours, syncMutedWithChannels } from '../notify-policy/person-prefs';
import { HttpError, ValidationError } from '../../lib/http-errors';
import { saidLang } from '../../lib/request-lang';

const prefsSchema = z.object({
  muted: z.array(z.string()).optional(),
  // null: no extra reminder (the website clears it alone; older apps send their pair).
  reminderLeadMinutes: z.number().int().min(0).max(MAX_REMINDER_LEAD_MINUTES).nullable().optional(),
  dailyEmails: z
    .object({
      pending: z.boolean().optional(),
      completed: z.boolean().optional(),
      time: z.string().regex(DAILY_EMAIL_TIME, 'Choose a time as HH:MM.').optional(),
      // 1.22: the one daily email's other parts.
      schedule: z.boolean().optional(),
      urgent: z.boolean().optional(),
      managed: z.boolean().optional(),
      // The redesign (Nov 2026): its five new parts.
      glance: z.boolean().optional(),
      week: z.boolean().optional(),
      priority: z.boolean().optional(),
      comingUp: z.boolean().optional(),
      projects: z.boolean().optional(),
      // The website since the redesign says it knows every part: its saves are taken as they are. Saves
      // without it (the phone app, the extension, a 1.22 website tab still open — which sends back every
      // part it read) have their new parts follow their old ones. Never stored.
      knowsAllParts: z.literal(true).optional(),
    })
    .optional(),
  weeklySummary: z.boolean().optional(),
  // Notification & Scheduling centre (the website; older apps never send these and keep them as they are).
  channels: z.unknown().optional(),
  // My settings v2: Undo after a preset — the person's own choices exactly as they were (kinds left out go back to
  // the company default) and the muted list older apps read. Replaces `channels`/`muted` when sent.
  restoreChannels: z.object({ channels: z.unknown(), muted: z.array(z.string().max(60)).max(200) }).optional(),
  // Notification clarity (Dec 2026): "Use company default" — these kinds drop the person's own choices (and the
  // older apps' mutes of their types), so they follow the company's defaults again, also when those change.
  resetChannels: z.array(z.enum(POLICY_KINDS)).max(POLICY_KINDS.length).optional(),
  quietHours: z
    .object({ mode: z.enum(['company', 'custom', 'off']), start: z.string().max(5).optional(), end: z.string().max(5).optional(), daysOff: z.boolean().optional() })
    .nullable()
    .optional(),
  breakThrough: z.object({ meetings: z.boolean().optional(), mentions: z.boolean().optional() }).nullable().optional(),
  pauseUntil: z.string().max(40).nullable().optional(),
  // Learning Hub tracking (28 Dec 2026): emails about my mandatory courses.
  trainingDueEmails: z.boolean().optional(),
});

const kindsSchema = z.array(z.enum(KIND_KEYS)).max(KIND_KEYS.length * 2);
const readAllSchema = z.object({ upTo: z.iso.datetime({ offset: true }).optional(), kinds: kindsSchema.optional() });

/** 1.22: a page of the list — `kinds=mentions,due` (the chips), `unread=1` (the Unread tab), `limit` (≤100, default 100), `cursor`. */
const pageSchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  unread: z.enum(['1', '0', 'true', 'false']).transform((v) => v === '1' || v === 'true').optional(),
  kinds: z
    .string()
    .max(200)
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .pipe(kindsSchema)
    .optional(),
});
const bulkSchema = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(MAX_BULK_NOTIFICATIONS), action: z.enum(['read', 'unread', 'remove']) });

/**
 * 1.22: a daily email save from an app that knows only the two old switches (pending tasks, completed
 * yesterday) keeps their meaning: "Overdue & urgent" follows "Pending tasks", and both off is no email.
 * 1.22 review: turned back on from no email at all, "Today's schedule" and "In your projects" come
 * back too (as an old app's settings read: on whenever either old email is) — not just the task list.
 */
function oldAppSaved(current: DailyEmailPrefs, sent: DailySave): DailyEmailPrefs {
  const next = { ...current, ...sent };
  const older = sent.schedule === undefined && sent.urgent === undefined && sent.managed === undefined;
  // Only a switch the save changes means something (older apps send both, as they are, with the time).
  const pendingChanged = sent.pending !== undefined && sent.pending !== current.pending;
  const completedChanged = sent.completed !== undefined && sent.completed !== current.completed;
  if (!older || (!pendingChanged && !completedChanged)) return next;
  const off = !next.pending && !next.completed;
  const backOn = !off && !dailyEmailOn(current);
  return {
    ...next,
    ...(pendingChanged ? { urgent: next.pending } : {}),
    ...(backOn ? { schedule: true, managed: true } : {}),
    ...(off ? { schedule: false, urgent: false, managed: false } : {}),
  };
}

type DailySave = z.infer<typeof prefsSchema>['dailyEmails'] & object;

/**
 * The redesign: a save from an app or page that doesn't know the five new parts (the phone app, the
 * extension, a 1.22 website still open — anything without `knowsAllParts`) moves each new part with its
 * matching old part
 * (NEW_PART_MATCH) — so turning every part it knows off still means no email, and turning "Pending
 * tasks" off takes At a glance, By priority and Coming up with it. A save that changes no old part
 * leaves the new parts as they are (a time change never turns them on or off).
 */
function dailyEmailsSaved(current: DailyEmailPrefs, saved: DailySave): DailyEmailPrefs {
  const { knowsAllParts, ...sent } = saved;
  if (knowsAllParts) return { ...current, ...sent };
  // Review: a save that doesn't say it knows the new parts may still carry them (a 1.22 tab sends back
  // what it read): they are left out, so they follow their old parts below.
  for (const k of NEW_DAILY_EMAIL_PARTS) delete sent[k];
  const next = oldAppSaved(current, sent);
  const moved = (k: (typeof OLD_DAILY_EMAIL_PARTS)[number]) => next[k] !== current[k];
  if (!OLD_DAILY_EMAIL_PARTS.some(moved)) return next;
  const wasOff = !dailyEmailOn(current);
  const follow = Object.fromEntries(
    NEW_DAILY_EMAIL_PARTS.map((k) => {
      const match = NEW_PART_MATCH[k];
      return [k, wasOff || moved(match) ? next[match] : current[k]];
    }),
  );
  const result = { ...next, ...follow };
  // Every part it knows off: no email at all.
  return OLD_DAILY_EMAIL_PARTS.some((k) => result[k]) ? result : { ...result, ...Object.fromEntries(NEW_DAILY_EMAIL_PARTS.map((k) => [k, false])) };
}

/** Preferences as the apps read them: the daily email settings and the weekly summary switch always filled in. */
const withDailyEmails = (p: NotificationPreferences): NotificationPreferences => ({ ...p, dailyEmails: dailyEmailPrefs(p), weeklySummary: weeklySummaryOn(p) });

export interface NotificationRouteDeps {
  notificationService: NotificationService;
  guard: AuthGuard;
  /** companies: the person's project ids, in a picked company (null = every project: an administrator without a pick). */
  accessibleProjectIds?: (userId: string, roles: string[], pick?: string | null) => Promise<string[] | null>;
  /** companies: the request's picked company (X-Company-Id). Absent: no pick. */
  pickOf?: PickOf;
  /**
   * 1.22.3 review: the projects whose tasks the person may open (null = every project: an
   * administrator) — the normal project visibility, "Show my projects only" not applied. A task
   * notice names the task's number now only when the task is in one of them. Absent: the list's scope decides.
   */
  visibleProjectIds?: (userId: string, roles: string[]) => Promise<string[] | null>;
  /**
   * Notification & Scheduling centre: the person's company rules. With them, `muted` reads as every
   * type whose bell is off (older apps show the truth) and an older app's save sets the bells it changed.
   */
  policyOf?: (userId: string) => Promise<NotificationPolicy>;
}

export async function registerNotificationRoutes(app: FastifyInstance, deps: NotificationRouteDeps): Promise<void> {
  const { notificationService, guard } = deps;
  /**
   * companies: the bell shows notices about no project, and about the projects the person sees now
   * (in the picked company) — never one about a project they can no longer see. Unscoped without the module.
   */
  async function scopeOf(req: FastifyRequest): Promise<ListScope | undefined> {
    if (!deps.accessibleProjectIds) return undefined;
    const pick = await (deps.pickOf ?? NO_PICK)(req);
    return { projectIds: await deps.accessibleProjectIds(req.user!.id, req.user!.roles ?? [], pick), pick };
  }

  // 1.22: pages of the list. Without a query (the bell, the phone app, the extension): the newest 100,
  // as before; `nextCursor` (null at the end) and each row's `project` are new fields beside them.
  app.get('/notifications', { preHandler: guard.authenticate }, async (req) => {
    const q = pageSchema.parse(req.query ?? {});
    const scope = await scopeOf(req);
    // 1.22.3 review: a task notice's number only for a task the reader may open.
    // Arabic version: in the page's language (X-Lang), else the reader's own.
    const lang = saidLang(req);
    if (!deps.visibleProjectIds) return notificationService.listPage(req.user!.id, scope, q, lang);
    const taskProjectIds = await deps.visibleProjectIds(req.user!.id, req.user!.roles ?? []);
    return notificationService.listPage(req.user!.id, { ...(scope ?? { projectIds: null, pick: null }), taskProjectIds }, q, lang);
  });

  // 1.22: unread ones per type chip, and in all, for the Notifications page.
  app.get('/notifications/counts', { preHandler: guard.authenticate }, async (req) => {
    return { data: await notificationService.counts(req.user!.id, await scopeOf(req)) };
  });

  /** As the apps read them: older apps' `muted` = every type whose bell is off (the company's defaults included). */
  async function readable(userId: string, prefs: NotificationPreferences): Promise<NotificationPreferences> {
    const view = deps.policyOf ? { ...prefs, muted: legacyMutedView(prefs, await deps.policyOf(userId)) } : prefs;
    return withDailyEmails(view);
  }

  // Per-user notification preferences (muted types, reminder lead time, daily task emails).
  app.get('/notifications/preferences', { preHandler: guard.authenticate }, async (req) => {
    return { data: await readable(req.user!.id, await notificationService.getPreferences(req.user!.id)) };
  });

  // The muted types and the reminder time are saved together, as the apps always have (the time left
  // out means the default). The daily email settings and the weekly summary switch are kept unless
  // they are sent, so an app that doesn't know them (an older phone app) never wipes them.
  app.put('/notifications/preferences', { preHandler: guard.authenticate }, async (req) => {
    const body = prefsSchema.parse(req.body);
    const userId = req.user!.id;
    const current = await notificationService.getPreferences(userId);
    const policy = deps.policyOf ? await deps.policyOf(userId) : null;
    const lead = body.reminderLeadMinutes === null ? undefined : body.reminderLeadMinutes;
    const pair = body.muted !== undefined ? { muted: body.muted, reminderLeadMinutes: lead } : { muted: current.muted, reminderLeadMinutes: body.reminderLeadMinutes === null ? undefined : (lead ?? current.reminderLeadMinutes) };
    // Notification & Scheduling centre: an older app's muted list sets the bells it changed; the
    // website's channel choices keep the muted list (what older apps read) in step.
    let muted = pair.muted;
    let channels = current.channels;
    if (body.muted !== undefined && body.channels === undefined && policy) ({ muted, channels } = mergeLegacyMuted({ muted: current.muted, channels: current.channels }, body.muted, policy));
    if (body.channels !== undefined) {
      const sent = cleanChannels(body.channels) ?? {};
      channels = { ...(current.channels ?? {}) };
      for (const [k, v] of Object.entries(sent)) channels[k as keyof typeof channels] = { ...(channels[k as keyof typeof channels] ?? {}), ...v };
      muted = syncMutedWithChannels(muted, sent);
    }
    if (body.restoreChannels !== undefined) {
      channels = cleanChannels(body.restoreChannels.channels) ?? {};
      muted = body.restoreChannels.muted;
    }
    if (body.resetChannels?.length) {
      channels = { ...(channels ?? {}) };
      const types = new Set<string>();
      for (const k of body.resetChannels) {
        delete channels[k];
        for (const t of KIND_TYPES[k]) types.add(t);
      }
      muted = muted.filter((t) => !types.has(t));
    }
    let pauseUntil = current.pauseUntil;
    if (body.pauseUntil === null) pauseUntil = undefined;
    else if (body.pauseUntil !== undefined) {
      pauseUntil = cleanPauseUntil(body.pauseUntil);
      if (!pauseUntil) throw new ValidationError('Pause for up to 14 days.');
    }
    const keep = <T>(sent: T | null | undefined, now: T | undefined, clean: (v: unknown) => T | undefined) => (sent === null ? undefined : sent !== undefined ? clean(sent) : now);
    const merged = {
      ...pair,
      muted,
      ...(body.dailyEmails !== undefined ? { dailyEmails: dailyEmailsSaved(dailyEmailPrefs(current), body.dailyEmails) } : current.dailyEmails ? { dailyEmails: current.dailyEmails } : {}),
      ...(body.weeklySummary !== undefined ? { weeklySummary: body.weeklySummary } : current.weeklySummary !== undefined ? { weeklySummary: current.weeklySummary } : {}),
      channels,
      quietHours: keep(body.quietHours, current.quietHours, cleanQuietHours),
      breakThrough: keep(body.breakThrough, current.breakThrough, cleanBreakThrough),
      pauseUntil,
      trainingDueEmails: body.trainingDueEmails ?? current.trainingDueEmails,
    };
    return { data: await readable(userId, await notificationService.setPreferences(userId, normalizePreferences(merged))) };
  });

  // "Send me a test notice" (Settings → Notifications, Dec 2026): to the signed-in person only, a few a minute.
  const testTimes = new Map<string, number[]>();
  app.post('/notifications/test', { preHandler: guard.authenticate }, async (req) => {
    const userId = req.user!.id;
    const now = Date.now();
    const recent = (testTimes.get(userId) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= 5) throw new HttpError('Too many test notices. Please wait a minute and try again.', 'RATE_LIMITED', 429);
    testTimes.set(userId, [...recent, now]);
    return { data: await notificationService.sendTest(userId) };
  });

  app.get('/notifications/unread-count', { preHandler: guard.authenticate }, async (req) => {
    return { data: { count: await notificationService.unreadCount(req.user!.id, await scopeOf(req)) } };
  });

  app.put('/notifications/:id/read', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    return { data: await notificationService.markRead(id, req.user!.id) };
  });

  // `upTo` (optional, the newest notification the reader was shown): only what came in by then is
  // read, so one that arrives while the list is open stays unread. Without it, everything (as before).
  app.post('/notifications/read-all', { preHandler: guard.authenticate }, async (req) => {
    const { upTo, kinds } = readAllSchema.parse(req.body ?? {});
    // companies: only what the list (in this scope) shows is read; 1.22: of the page's chips, when sent.
    const args = [req.user!.id, upTo ? new Date(upTo) : undefined, await scopeOf(req)] as const;
    await (kinds?.length ? notificationService.markAllRead(...args, kinds) : notificationService.markAllRead(...args));
    return { data: { ok: true } };
  });

  // 1.22: one of the caller's own, back to unread.
  app.post('/notifications/:id/unread', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    return { data: await notificationService.markUnread(id, req.user!.id) };
  });

  // 1.22: one of the caller's own, removed (gone for them).
  app.delete('/notifications/:id', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    await notificationService.remove(id, req.user!.id);
    return { data: { ok: true } };
  });

  // 1.22: several of the caller's own at once (at most 200): read, unread or remove. Others' ids are skipped.
  app.post('/notifications/bulk', { preHandler: guard.authenticate }, async (req) => {
    const { ids, action } = bulkSchema.parse(req.body ?? {});
    return { data: await notificationService.bulk(req.user!.id, ids, action) };
  });
}
