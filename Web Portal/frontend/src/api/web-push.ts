import type { ApiClient } from '../lib/api-client';

/** 1.28 Notices on the installed website: the server's public key and this browser's subscription. */
export interface WebPushApi {
  key(): Promise<string>;
  save(subscription: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<void>;
  remove(endpoint: string): Promise<void>;
}

export function webPushApi(client: ApiClient): WebPushApi {
  return {
    key: () => client.get<{ data: { publicKey: string } }>('/web-push/key').then((r) => r.data.publicKey),
    save: (subscription) => client.post('/web-push/subscriptions', subscription).then(() => undefined),
    remove: (endpoint) => client.post('/web-push/subscriptions/remove', { endpoint }).then(() => undefined),
  };
}
