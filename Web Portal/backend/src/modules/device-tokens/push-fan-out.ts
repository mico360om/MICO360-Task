import type { PushNotificationInput } from './push-sender';

/** Anything that can push a notice to a person's devices (the FCM sender, the website's Web Push sender). */
export interface PushChannel {
  sendToUser(userId: string, notification: PushNotificationInput): Promise<number>;
}

/**
 * 1.28: one push sender for the notification pipeline that reaches the phone (FCM, when configured) and the
 * installed website (Web Push) alike, so both follow the Phone column, quiet hours and Pause. Each is best
 * effort: one failing never stops the other.
 */
export function createPushFanOut(channels: readonly (PushChannel | undefined)[]): PushChannel {
  const live = channels.filter((c): c is PushChannel => !!c);
  return {
    async sendToUser(userId, notification) {
      const results = await Promise.allSettled(live.map((c) => c.sendToUser(userId, notification)));
      return results.reduce((sum, r) => sum + (r.status === 'fulfilled' ? r.value : 0), 0);
    },
  };
}
