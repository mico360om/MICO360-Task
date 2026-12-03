/** 1.28 Calendar feed: what the feed reads and keeps (Prisma in production, in memory in tests). */
export interface FeedOwner {
  firstName: string;
  lastName: string;
  username: string;
  /** ACTIVE and not deleted. */
  active: boolean;
  /** A client account (they get no feed). */
  client: boolean;
}

export interface FeedTask {
  id: string;
  key: string;
  title: string;
  /** Stored as the due day's UTC midnight (lib/due-date): its calendar day is its UTC date. */
  dueDate: Date;
  projectName: string;
}

export interface FeedMeeting {
  id: string;
  title: string;
  startAt: Date;
  endAt: Date | null;
  location: string | null;
  onlineLink: string | null;
  onlineMeetingProvider: string | null;
  projectName: string | null;
}

export interface CalendarFeedStore {
  get(userId: string): Promise<{ tokenHash: string; tokenEnc: string } | null>;
  /** Make or replace the person's link (Reset link replaces it: the old one stops at once). */
  put(userId: string, tokenHash: string, tokenEnc: string): Promise<void>;
  remove(userId: string): Promise<void>;
  findByHash(tokenHash: string): Promise<{ userId: string; tokenHash: string } | null>;
  touch(userId: string, at: Date): Promise<void>;
  owner(userId: string): Promise<FeedOwner | null>;
  /** Assigned to the person, due in [from, to), not finished, not deleted or archived, in a live project. */
  tasks(userId: string, from: Date, to: Date): Promise<FeedTask[]>;
  /**
   * Starting in [from, to): meetings the person is invited to and hasn't declined, or organises; not deleted,
   * not a draft, not cancelled.
   */
  meetings(userId: string, from: Date, to: Date): Promise<FeedMeeting[]>;
}
