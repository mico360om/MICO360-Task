/** 1.28 Notices on the installed website: one browser's Web Push subscription. */
export interface WebPushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  familyId: string | null;
}

export interface SaveWebPushSubscription {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  /** The sign-in it was turned on in (Your devices → Sign out removes it). */
  familyId: string | null;
  userAgent: string | null;
}

export interface WebPushRepository {
  /** One row per browser (its endpoint): saving again moves it to this person and sign-in, with fresh keys. */
  save(data: SaveWebPushSubscription): Promise<void>;
  /** Remove this person's subscription for the endpoint (someone else's is left alone). */
  remove(userId: string, endpoint: string): Promise<void>;
  /** A push service said this endpoint is gone (404/410). */
  removeEndpoint(endpoint: string): Promise<void>;
  listForUser(userId: string): Promise<WebPushSubscriptionRecord[]>;
  /** Forget every browser of a person (their access was revoked). */
  removeForUser(userId: string): Promise<number>;
}
