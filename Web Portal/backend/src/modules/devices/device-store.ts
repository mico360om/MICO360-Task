/**
 * 1.28 Your devices. A "device" is one sign-in: a refresh-token family (the first token of a sign-in and every
 * token rotated from it), or a phone's fingerprint key (a family of its own, purpose 'biometric').
 */
export interface SignInRow {
  familyId: string;
  /** 'biometric': a phone's fingerprint sign-in key. */
  purpose: 'biometric' | null;
  /** The family's first token: when this device signed in. */
  firstAt: Date;
  /** The family's newest live token: its last renewal (a page renews at most every 15 minutes). */
  lastAt: Date;
  userAgent: string | null;
  ip: string | null;
}

export interface DeviceStore {
  /** Every sign-in of the person that still has a live token (unrevoked, unexpired). */
  liveSignIns(userId: string, now: Date): Promise<SignInRow[]>;
  /**
   * End these sign-ins of the person in one go: every token revoked, an ended_sessions row each (so their
   * access tokens stop at once), and the phone push tokens and web-push subscriptions made in them removed.
   */
  endSignIns(userId: string, familyIds: string[], at: Date): Promise<void>;
  /** Has this sign-in been ended (ended_sessions)? */
  isEnded(familyId: string): Promise<boolean>;
  /** Forget ended sign-ins older than `before` (their access tokens expired long ago). */
  pruneEnded(before: Date): Promise<number>;
}
