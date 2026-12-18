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

/** Calendar integration (18 Dec 2026): an important event of a project or a company the person belongs to. */
export interface FeedImportantEvent {
  id: string;
  title: string;
  allDay: boolean;
  /** All day: the first and last days' UTC midnights; otherwise instants. */
  startAt: Date;
  endAt: Date;
  location: string | null;
  /** The project's name, or the company's for a company-wide event. */
  scopeName: string | null;
}

export interface CalendarFeedStore {
  get(userId: string): Promise<{ tokenHash: string; tokenEnc: string } | null>;
  /** Make or replace the person's link (Reset link replaces it: the old one stops at once). */
  put(userId: string, tokenHash: string, tokenEnc: string): Promise<void>;
  remove(userId: string): Promise<void>;
  findByHash(tokenHash: string): Promise<{ userId: string; tokenHash: string } | null>;
  touch(userId: string, at: Date): Promise<void>;
  owner(userId: string): Promise<FeedOwner | null>;
  /**
   * Assigned to the person, due in [from, to), not finished, not deleted or archived, in a project they can
   * still open (My Tasks' scope: an administrator's any; anyone else's on its team, in an active company of theirs).
   */
  tasks(userId: string, from: Date, to: Date): Promise<FeedTask[]>;
  /**
   * Starting in [from, to): meetings the person is invited to and hasn't declined, or organises; not deleted,
   * not a draft, not cancelled. None for someone with no active company (an administrator aside).
   */
  meetings(userId: string, from: Date, to: Date): Promise<FeedMeeting[]>;
  /**
   * Calendar integration: important events overlapping [from, to) of the projects the person can open and the active
   * companies they belong to (an administrator: every one). Never anyone's pasted Google / Outlook events.
   */
  importantEvents?(userId: string, from: Date, to: Date): Promise<FeedImportantEvent[]>;
}
