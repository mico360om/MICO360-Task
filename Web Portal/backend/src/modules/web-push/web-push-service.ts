import { ConflictError, ValidationError } from '../../lib/http-errors';
import type { VapidKeys, WebPushOutcome, WebPushSendOptions, WebPushTarget } from '../../lib/web-push';
import type { PushNotificationInput } from '../device-tokens/push-sender';
import type { WebPushRepository } from './web-push-repository';

/**
 * The push services browsers use (Chrome, Edge, Firefox, Safari, Samsung Internet, Opera). A subscription's
 * endpoint must be one of them over https, so the server never posts anywhere else (design R16: no
 * requests to internal addresses through a made-up subscription).
 */
const PUSH_SERVICE_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'];

/** Is this endpoint a browser push service's (or, in tests, an extra host the server was told about)? */
export function isAllowedPushEndpoint(endpoint: string, extraHosts: readonly string[] = []): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (extraHosts.includes(url.host)) return url.protocol === 'https:' || url.protocol === 'http:';
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Where tapping a notice goes (design R5): a task in its drawer, a meeting's page, else the Notifications page. */
export function pushPathFor(entityType: string | null | undefined, entityId: string | null | undefined): string {
  const type = (entityType ?? '').toLowerCase();
  const id = entityId ? encodeURIComponent(entityId) : null;
  if (!id) return '/notifications';
  if (type === 'task') return `/my-tasks?task=${id}`;
  if (type === 'meeting') return `/meetings/${id}`;
  if (type === 'conversation') return `/chat?conversation=${id}`;
  if (type === 'project') return `/projects/${id}`;
  return '/notifications';
}

export interface BrowserSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface WebPushServiceDeps {
  repository: WebPushRepository;
  /** The server's VAPID key pair (made once, kept in system settings). */
  keys: () => Promise<VapidKeys>;
  /** The transport for those keys (lib/web-push). */
  transport: (keys: VapidKeys) => Promise<{ send(target: WebPushTarget, payload: unknown, opts?: WebPushSendOptions): Promise<WebPushOutcome> }>;
  /** Tests only (never in production): an extra host a stand-in push service listens on. */
  extraHosts?: readonly string[];
  logger?: { warn(msg: string, ctx?: Record<string, unknown>): void };
}

/**
 * 1.28 Notices on the installed website (Web Push). Each browser that turns "Phone notices on this device" on
 * is a subscription; the notification pipeline sends through `sender` beside the phone's FCM push, so the
 * Phone column, quiet hours and Pause apply to both. Best effort: nothing here ever fails a notice.
 */
export function createWebPushService({ repository, keys, transport, extraHosts = [], logger }: WebPushServiceDeps) {
  async function publicKey(): Promise<string> {
    return (await keys()).publicKey;
  }

  async function subscribe(input: { userId: string; familyId: string | null; userAgent: string | null; subscription: BrowserSubscription }): Promise<void> {
    const { endpoint, keys: k } = input.subscription;
    if (!isAllowedPushEndpoint(endpoint, extraHosts)) throw new ValidationError('This browser’s notice service isn’t supported.');
    // Security review (Dec 2026): a browser that gets someone else's notices moves to this person only once
    // that person's sign-in on it has ended (signing out removes it anyway; this covers a sign-in that ran
    // out). Knowing another person's browser address is never enough to take their notices away.
    const owner = await repository.ownerOf(endpoint);
    if (owner && owner.userId !== input.userId && (await repository.signInLive(owner.userId, owner.familyId))) {
      throw new ConflictError('This browser already gets notices for someone who is still signed in here. They need to sign out first.');
    }
    await repository.save({
      userId: input.userId,
      endpoint,
      p256dh: k.p256dh,
      auth: k.auth,
      familyId: input.familyId,
      userAgent: input.userAgent ? input.userAgent.slice(0, 255) : null,
    });
  }

  async function unsubscribe(userId: string, endpoint: string): Promise<void> {
    await repository.remove(userId, endpoint);
  }

  /** The PushSender shape the notification service and the held-notice release already use. */
  const sender = {
    async sendToUser(userId: string, n: PushNotificationInput): Promise<number> {
      try {
        const subs = await repository.listForUser(userId);
        if (subs.length === 0) return 0;
        const t = await transport(await keys());
        const payload = {
          title: n.title,
          body: n.body ?? '',
          url: pushPathFor(n.entityType, n.entityId),
          ...(n.tag ? { tag: n.tag } : {}),
          ...(n.notificationId ? { notificationId: n.notificationId } : {}),
        };
        const opts: WebPushSendOptions = {
          ttlSeconds: n.ttlSeconds ?? 24 * 3600,
          urgency: n.channelId === 'meetings' ? 'high' : 'normal',
          ...(n.tag ? { topic: n.tag } : {}),
        };
        const outcomes = await Promise.all(subs.map((s) => t.send({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload, opts)));
        let sent = 0;
        for (let i = 0; i < subs.length; i++) {
          if (outcomes[i] === 'sent') sent++;
          else if (outcomes[i] === 'gone') await repository.removeEndpoint(subs[i]!.endpoint).catch(() => undefined);
        }
        return sent;
      } catch (err) {
        logger?.warn('web push: a notice could not be sent', { userId, error: err instanceof Error ? err.message : String(err) });
        return 0;
      }
    },
  };

  return { publicKey, subscribe, unsubscribe, sender, forgetUser: (userId: string) => repository.removeForUser(userId) };
}

export type WebPushService = ReturnType<typeof createWebPushService>;
