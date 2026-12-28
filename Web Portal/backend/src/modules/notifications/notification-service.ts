import { NotFoundError, ValidationError } from '../../lib/http-errors';
import type { Logger } from '../../lib/logger';
import type { CreateNotificationData, ListScope, NotificationBulkAction, NotificationProject, NotificationRecord, NotificationRepository } from './notification-repository';
import { decodeNotificationCursor, encodeNotificationCursor, typesOfKinds, unreadByKind, type NotificationCounts, type NotificationKind } from './notification-kinds';
import type { DeliveryDecision } from '../notify-policy/delivery';
import {
  emptyPreferences,
  isMuted,
  normalizePreferences,
  type NotificationPreferences,
  type PreferenceStore,
} from './notification-preferences';
import { activeNoticeBatch } from './notice-batch';
import { noticeIn } from './notice-text';
import type { Lang } from '../../lib/i18n-core';

/** How the phone push of one notification is shown (see PushDeliveryOptions): its channel, how long it lasts, its tag. */
export interface NotificationPushOptions {
  channelId?: string;
  ttlSeconds?: number;
  tag?: string;
}

/** The slice of the push sender notify() needs (a phone push per delivered notification). */
export interface NotificationPush {
  sendToUser(
    userId: string,
    notification: { title: string; body?: string | null; entityType?: string | null; entityId?: string | null; notificationId?: string | null } & NotificationPushOptions,
  ): Promise<number>;
}

/** A row of the list as the apps get it (1.22): with the project it is about, when it has one. */
/** 1.22.3: `taskKey` — the current number of the task a notice is about (null for any other notice). */
export type NotificationView = NotificationRecord & { projectId: string | null; project: NotificationProject | null; taskKey: string | null };

/** What a page of the list asks for (1.22). */
export interface NotificationPageQuery {
  /** The previous page's `nextCursor`; none = from the newest. */
  cursor?: string;
  /** How many (default 100: the bell, the phone app and the extension ask for no limit). */
  limit?: number;
  /** The Unread tab. */
  unread?: boolean;
  /** The type chips; none = every type. */
  kinds?: NotificationKind[];
}

/** A "Send me a test notice" notice's type. */
export const TEST_NOTICE_TYPE = 'TEST_NOTICE';

/** At most this many in one "several at once" request. */
export const MAX_BULK_NOTIFICATIONS = 200;

/**
 * Birthdays (21 Dec 2026): what became of one channel of a notice, for a history. SENT: handed to the bell, phone or
 * email service (not that it was read); FAILED; OFF: turned off in the person's notification settings; HELD: waiting
 * for their quiet hours or pause to end; LATE: it would only have gone after it was out of date; NONE: no phone or
 * browser signed up; RETRY: the mail service asked to try again later. null: not a channel of this notice.
 */
export type ChannelOutcome = 'SENT' | 'FAILED' | 'OFF' | 'HELD' | 'LATE' | 'NONE' | 'RETRY';
export interface NoticeOutcome {
  notificationId: string | null;
  bell: ChannelOutcome | null;
  push: ChannelOutcome | null;
  email: ChannelOutcome | null;
}

export interface NotifyOptions {
  /** How the phone push is shown (meeting reminders: their own channel, out of date at the start). */
  push?: NotificationPushOptions;
  /** A held push or email is pointless after this (a meeting's start): it is dropped instead. */
  expiresAt?: Date | null;
  /** This notice's own email (an @mention quotes the comment); sent when the person's email channel says so. It may
   *  say what became of it (for `track`); nothing means it was handed over. */
  email?: () => Promise<void | ChannelOutcome>;
  /**
   * Monthly reports (21 Dec 2026): the notice's email was already sent elsewhere (a management report's distribution
   * email), so no email goes from here — neither now nor held for after quiet hours. The bell and push are unchanged.
   * Omitted: as before.
   */
  noEmail?: boolean;
  /** Birthdays (21 Dec 2026): this notice never goes to a phone (now or held), whatever the settings. Omitted: as before. */
  noPush?: boolean;
  /** Birthdays (21 Dec 2026): told what becomes of each channel, once known (the phone push goes on after notify returns). */
  track?: (outcome: Promise<NoticeOutcome>) => void;
  /** Learning Hub tracking (28 Dec 2026): the site's reminder of a mandatory course — by email too, unless the person turned that off. */
  mandatoryCourse?: boolean;
}

/** A push or email held by quiet hours or Pause (Notification & Scheduling centre). */
export interface HeldNotice {
  userId: string;
  notificationId: string | null;
  channel: 'PUSH' | 'EMAIL';
  type: string;
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  releaseAt: Date;
  expiresAt: Date | null;
}

/**
 * Notification & Scheduling centre: what happens to each notice for its person (bell, push, email —
 * now, held for quiet hours, or off), where held ones wait, and the plain notice email.
 */
export interface NotificationDelivery {
  decide(userId: string, type: string, opts?: { expiresAt?: Date | null; mandatoryCourse?: boolean }): Promise<DeliveryDecision>;
  hold(entry: HeldNotice): Promise<void>;
  email(userId: string, input: CreateNotificationData): Promise<void>;
}

export interface NotificationServiceDeps {
  notifications: NotificationRepository;
  /** Optional per-user preference store; when present, muted types are not delivered. */
  preferences?: PreferenceStore;
  /** Optional phone push (FCM). Best-effort: it never delays or fails the in-app notification. */
  push?: NotificationPush;
  /** Where failed pushes are reported. */
  logger?: Pick<Logger, 'error'>;
  /** Each stored notification, for the person's open pages (the website's live pop-up). Best-effort. */
  onDelivered?: (record: NotificationRecord) => void;
  /** 1.23: is this person a client account? Client accounts never get a notification (no bell, no push). */
  isClient?: (userId: string) => Promise<boolean>;
  /** Notification & Scheduling centre: channels, required kinds, quiet hours, Pause. Absent: muted types only (as before). */
  delivery?: NotificationDelivery;
  /** Arabic version: a person's language — their push and live pop-up are in it (English when absent). */
  langOf?: (userId: string) => Promise<Lang>;
}

export function createNotificationService({ notifications, preferences, push, logger, onDelivered, isClient, delivery, langOf }: NotificationServiceDeps) {
  const readerLang = async (userId: string): Promise<Lang> => (langOf ? langOf(userId).catch(() => 'en' as const) : 'en');

  /** Create a notification unless the recipient has muted this type. Returns null when suppressed. */
  async function notify(input: CreateNotificationData, opts?: NotifyOptions): Promise<NotificationRecord | null> {
    // Bulk lane: while a bulk task change runs, its notices are gathered (one combined per person, after).
    const batch = activeNoticeBatch();
    if (batch) {
      batch.push(input);
      return null;
    }
    return deliver(input, false, opts);
  }

  /**
   * Like `notify`, but keeps ONE waiting notification per thing: while an unread notification of this
   * type about the same entity exists, it is reworded and moved to the top instead of adding another.
   * Used for direct messages — ten messages in a conversation are one thing to look at, not ten.
   */
  async function notifyOnce(input: CreateNotificationData): Promise<NotificationRecord | null> {
    return deliver(input, true);
  }

  /** Mark everything about one thing as read (e.g. the user opened that conversation). */
  async function markEntityRead(userId: string, entityType: string, entityId: string): Promise<number> {
    return notifications.markEntityRead(userId, entityType, entityId);
  }

  /**
   * notifyOnce calls in flight, per (user, type, thing). Two messages from one sender arrive within a
   * few milliseconds (a double Enter, a message with its file): the second must see the first one's
   * row, or both find "nothing waiting" and the reader gets two notifications for one conversation.
   */
  const inFlight = new Map<string, Promise<NotificationRecord | null>>();

  async function deliver(input: CreateNotificationData, once: boolean, opts?: NotifyOptions): Promise<NotificationRecord | null> {
    if (!once || !input.entityType || !input.entityId) return deliverNow(input, once, opts);
    const key = `${input.userId}|${input.type}|${input.entityType}|${input.entityId}`;
    const previous = inFlight.get(key) ?? Promise.resolve(null);
    const run = previous.then(
      () => deliverNow(input, true),
      () => deliverNow(input, true),
    );
    inFlight.set(key, run);
    try {
      return await run;
    } finally {
      if (inFlight.get(key) === run) inFlight.delete(key);
    }
  }

  async function deliverNow(input: CreateNotificationData, once: boolean, opts?: NotifyOptions): Promise<NotificationRecord | null> {
    // 1.23: a client account hears through the essentials' emails only, never the bell.
    if (isClient && (await isClient(input.userId))) return null;
    if (delivery) return deliverByPolicy(input, once, opts);
    if (preferences) {
      const prefs = await preferences.get(input.userId);
      if (isMuted(prefs, input.type)) return null;
    }
    const record = await store(input, once);
    const pushed = opts?.noPush ? Promise.resolve(null) : sendPush(input, record, opts);
    const email = opts?.email && !opts.noEmail ? await emailed(opts.email(), input) : null;
    opts?.track?.(pushed.then((p) => ({ notificationId: record.id, bell: 'SENT', push: p, email })));
    live(input, record);
    return record;
  }

  /** Notification & Scheduling centre: the bell, push and email each as the person's rules say. */
  async function deliverByPolicy(input: CreateNotificationData, once: boolean, opts?: NotifyOptions): Promise<NotificationRecord | null> {
    let d: DeliveryDecision;
    try {
      d = await delivery!.decide(input.userId, input.type, { expiresAt: opts?.expiresAt ?? null, ...(opts?.mandatoryCourse ? { mandatoryCourse: true } : {}) });
    } catch (err) {
      // The person's rules couldn't be read: their muted types still apply, the rest goes now (never lost).
      logger?.error('notification rules could not be read', { err, userId: input.userId, type: input.type });
      const muted = preferences ? isMuted(await preferences.get(input.userId).catch(() => null), input.type) : false;
      d = { kind: null, bell: !muted, push: muted ? 'off' : 'now', email: 'off', releaseAt: null };
    }
    const record = d.bell ? await store(input, once) : null;
    const held = (channel: 'PUSH' | 'EMAIL') =>
      delivery!
        .hold({
          userId: input.userId,
          notificationId: record?.id ?? null,
          channel,
          type: input.type,
          title: input.title,
          body: input.body ?? null,
          entityType: input.entityType ?? null,
          entityId: input.entityId ?? null,
          releaseAt: d.releaseAt!,
          expiresAt: opts?.expiresAt ?? null,
        })
        .catch((err) => logger?.error('holding a notice failed', { err, userId: input.userId, type: input.type }));
    // The push is the bell's copy on the phone: only for a stored notice.
    let push: Promise<ChannelOutcome | null> = Promise.resolve(opts?.noPush ? null : d.late?.includes('push') ? 'LATE' : 'OFF');
    if (opts?.noPush) {
      // Never to a phone: nothing now, nothing held.
    } else if (record && d.push === 'now') push = sendPush(input, record, opts);
    else if (record && d.push === 'hold') {
      await held('PUSH');
      push = Promise.resolve('HELD');
    }
    let email: ChannelOutcome | null = opts?.noEmail ? null : d.late?.includes('email') ? 'LATE' : 'OFF';
    if (opts?.noEmail) {
      // Already emailed elsewhere: nothing now, nothing held.
    } else if (d.email === 'now') {
      email = await emailed(opts?.email ? opts.email() : delivery!.email(input.userId, input), input);
    } else if (d.email === 'hold') {
      await held('EMAIL');
      email = 'HELD';
    }
    opts?.track?.(push.then((p) => ({ notificationId: record?.id ?? null, bell: record ? 'SENT' : 'OFF', push: p, email })));
    if (record) live(input, record);
    return record;
  }

  async function store(input: CreateNotificationData, once: boolean): Promise<NotificationRecord> {
    const waiting = once && input.entityType && input.entityId ? await notifications.findUnread(input.userId, input.type, input.entityType, input.entityId) : null;
    return waiting ? notifications.refresh(waiting.id, { title: input.title, body: input.body ?? null }) : notifications.create(input);
  }

  /** An email's outcome (a failure is logged, never thrown). */
  async function emailed(sending: Promise<void | ChannelOutcome>, input: CreateNotificationData): Promise<ChannelOutcome> {
    try {
      return (await sending) ?? 'SENT';
    } catch (err) {
      logger?.error('notice email failed', { err, userId: input.userId, type: input.type });
      return 'FAILED';
    }
  }

  /** The phone push, on its own (never awaited by the notice): what became of it. NONE: no phone or browser took it. */
  function sendPush(input: CreateNotificationData, record: NotificationRecord, opts?: NotifyOptions): Promise<ChannelOutcome> {
    // Muted types never reach the phone either — the push goes out only for a stored notification.
    if (!push) return Promise.resolve('NONE');
    return readerLang(input.userId)
        .then((lang) => {
          const said = noticeIn({ title: input.title, body: input.body ?? null, textKeys: record.textKeys ?? null }, lang);
          return push.sendToUser(input.userId, {
          title: said.title,
          body: said.body ?? null,
          entityType: input.entityType ?? null,
          entityId: input.entityId ?? null,
          notificationId: record.id,
          ...opts?.push,
          });
        })
        .then((devices): ChannelOutcome => (devices > 0 ? 'SENT' : 'NONE'))
        .catch((err): ChannelOutcome => {
          logger?.error('push notification failed', { err, userId: input.userId, type: input.type });
          return 'FAILED';
        });
  }

  function live(input: CreateNotificationData, record: NotificationRecord): void {
    if (!onDelivered) return;
    const send = (r: NotificationRecord) => {
      try {
        onDelivered(r);
      } catch (err) {
        logger?.error('live notification failed', { err, userId: input.userId, type: input.type });
      }
    };
    // In the reader's language (Arabic version); without a language rule, at once as before.
    if (!langOf || !record.textKeys) return send(record);
    void readerLang(record.userId).then((lang) => send(noticeIn(record, lang)));
  }

  /** companies: `scope` limits the list to rows about no project or about its projects (the bell's company filter). */
  async function listForUser(userId: string, scope?: ListScope, lang?: Lang): Promise<NotificationRecord[]> {
    const rows = await notifications.list(userId, scope?.projectIds ?? null);
    const l = lang ?? (await readerLang(userId));
    return rows.map((n) => noticeIn(n, l));
  }

  async function unreadCount(userId: string, scope?: ListScope): Promise<number> {
    return notifications.unreadCount(userId, scope?.projectIds ?? null);
  }

  async function markRead(id: string, userId: string): Promise<NotificationRecord> {
    const n = await notifications.findById(id);
    if (!n || n.userId !== userId) throw new NotFoundError('Notification not found.');
    return notifications.markRead(id);
  }

  /**
   * Read everything — with `upTo`, only what came in by then (newer ones were never seen); with
   * `scope`, only what the list showed; with `kinds` (the page's chips), only those types.
   */
  async function markAllRead(userId: string, upTo?: Date, scope?: ListScope, kinds?: NotificationKind[]): Promise<void> {
    const types = typesOfKinds(kinds);
    if (types) await notifications.markAllRead(userId, upTo, scope?.projectIds ?? null, types);
    else await notifications.markAllRead(userId, upTo, scope?.projectIds ?? null);
  }

  /**
   * One page of the list (1.22): newest first, after the cursor's row, of the Unread tab and the
   * chips, in `scope` (the companies rule, unchanged). `nextCursor` is null when nothing is older.
   */
  async function listPage(userId: string, scope?: ListScope, query: NotificationPageQuery = {}, lang?: Lang): Promise<{ data: NotificationView[]; nextCursor: string | null }> {
    const l = lang ?? (await readerLang(userId));
    const before = decodeNotificationCursor(query.cursor);
    const limit = query.limit ?? 100;
    const types = typesOfKinds(query.kinds);
    const rows = await notifications.list(userId, scope?.projectIds ?? null, {
      ...(before ? { before } : {}),
      limit: limit + 1,
      ...(query.unread ? { unreadOnly: true } : {}),
      ...(types ? { types } : {}),
    });
    const page = rows.slice(0, limit);
    const projectIds = [...new Set(page.map((n) => n.projectId).filter((id): id is string => !!id))];
    const looks = new Map((projectIds.length ? await notifications.projectLooks(projectIds) : []).map((p) => [p.id, p]));
    // 1.22.3: each task notice names the task's number now — the website shows it as the chip, so a
    // notice made before 1.22.3, or before the task moved, shows the right one. Never the number of a
    // task now in a project outside the reader's scope — nor (1.22.3 review) of one the reader may not
    // open: the scope is their whole company, a task moved to a project of it they aren't on isn't theirs.
    const taskIds = [...new Set(page.filter((n) => n.entityType === 'task' && n.entityId).map((n) => n.entityId!))];
    const inScope = scope?.projectIds ? new Set(scope.projectIds) : null;
    const openable = scope?.taskProjectIds ? new Set(scope.taskProjectIds) : null;
    const keys = new Map(
      (taskIds.length ? await notifications.taskKeys(taskIds) : [])
        .filter((t) => (!inScope || inScope.has(t.projectId)) && (!openable || openable.has(t.projectId)))
        .map((t) => [t.id, t.key]),
    );
    const last = page[page.length - 1];
    return {
      data: page.map(({ textKeys: _keys, ...n }) => ({
        ...noticeIn({ ...n, textKeys: _keys }, l),
        textKeys: undefined,
        projectId: n.projectId ?? null,
        project: (n.projectId && looks.get(n.projectId)) || null,
        taskKey: (n.entityType === 'task' && n.entityId && keys.get(n.entityId)) || null,
      })),
      nextCursor: rows.length > limit && last ? encodeNotificationCursor(last) : null,
    };
  }

  /** Unread ones per chip and in all (the bell's badge number), in `scope`. */
  async function counts(userId: string, scope?: ListScope): Promise<NotificationCounts> {
    return unreadByKind(await notifications.unreadByType(userId, scope?.projectIds ?? null));
  }

  async function ownOne(id: string, userId: string): Promise<NotificationRecord> {
    const n = await notifications.findById(id);
    if (!n || n.userId !== userId) throw new NotFoundError('Notification not found.');
    return n;
  }

  async function markUnread(id: string, userId: string): Promise<NotificationRecord> {
    await ownOne(id, userId);
    return notifications.markUnread(id);
  }

  /** Gone for that person (the row is deleted). */
  async function remove(id: string, userId: string): Promise<void> {
    await ownOne(id, userId);
    await notifications.remove(id);
  }

  /** Read, unread or remove several at once: the caller's own ones among `ids` (others are skipped), at most 200. */
  async function bulk(userId: string, ids: readonly string[], action: NotificationBulkAction): Promise<{ count: number }> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) throw new ValidationError('Choose at least one notification.');
    if (unique.length > MAX_BULK_NOTIFICATIONS) throw new ValidationError(`Choose at most ${MAX_BULK_NOTIFICATIONS} notifications at a time.`);
    return { count: await notifications.bulk(userId, unique, action) };
  }

  async function getPreferences(userId: string): Promise<NotificationPreferences> {
    return preferences ? preferences.get(userId) : emptyPreferences();
  }

  async function setPreferences(userId: string, input: unknown): Promise<NotificationPreferences> {
    const prefs = normalizePreferences(input);
    return preferences ? preferences.set(userId, prefs) : prefs;
  }

  /**
   * "Send me a test notice" (Settings → Notifications, Dec 2026): one notice in the person's own bell and on each of
   * their phones and browsers with notices on, now — their channels, quiet hours and Pause are not asked (a test that
   * waits until morning tests nothing). `devices`: how many phones/browsers it went to (0: none, or the push failed).
   */
  async function sendTest(userId: string): Promise<{ bell: boolean; devices: number }> {
    if (isClient && (await isClient(userId))) return { bell: false, devices: 0 };
    const input: CreateNotificationData = { userId, type: TEST_NOTICE_TYPE, title: 'Test notice', body: 'This is how your notices look. There is nothing to do.' };
    const record = await notifications.create(input);
    let devices = 0;
    if (push) {
      devices = await push.sendToUser(userId, { title: input.title, body: input.body ?? null, notificationId: record.id }).catch((err: unknown) => {
        logger?.error('test push failed', { err, userId });
        return 0;
      });
    }
    live(input, record);
    return { bell: true, devices };
  }

  return { notify, notifyOnce, markEntityRead, listForUser, listPage, counts, unreadCount, markRead, markUnread, remove, bulk, markAllRead, getPreferences, setPreferences, sendTest };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
