import type { ApiClient } from '../lib/api-client';

/**
 * Birthdays (20 Dec 2026). Types follow the server (Web Portal/backend/src/modules/birthdays). Day and month; the year
 * is optional and only ever comes back to the person themselves and to administrators. Clients never see any of it.
 */

export interface OwnBirthday {
  month: number | null;
  day: number | null;
  year: number | null;
  /** "Let colleagues know about my birthday" (on by default). */
  shared: boolean;
  /** Today is it (company time). */
  today: boolean;
  /** Administrators reading someone's: they chose "I'd rather not say" (so there is none). */
  declined?: boolean;
}

export interface BirthdayInput {
  /** Only when there is none yet and the person hasn't said they'd rather not (a date kept on this device). */
  onlyIfEmpty?: boolean;
  month?: number | null;
  day?: number | null;
  year?: number | null;
  shared?: boolean;
}

export type BirthdayMark = 'reportsToYou' | 'team' | 'department';

export interface TodayBirthday {
  id: string;
  name: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  mark: BirthdayMark | null;
  birthday: { month: number; day: number };
}

/** What the page's filters need on every row. */
export interface BirthdayPlace {
  companyIds: string[];
  departmentId: string | null;
  department: string | null;
}

export interface UpcomingBirthday extends BirthdayPlace {
  id: string;
  name: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  month: number;
  day: number;
  /** The day it falls on ('YYYY-MM-DD'). */
  on: string;
  today: boolean;
  /** The age they turn: administrators only, and only when the year is known. */
  turns?: number;
}

export type PrivateBirthday = Omit<UpcomingBirthday, 'today' | 'turns'>;
export interface DeclinedBirthday extends BirthdayPlace {
  id: string;
  name: string;
  jobTitle: string | null;
  avatarUrl: string | null;
}

export interface SentGreeting {
  id: string;
  name: string;
  day: string;
  sentAt: string;
  /** How many colleagues were told. */
  toldCount: number;
}

export interface MissingBirthday extends BirthdayPlace {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  /** When they were last asked for it (administrators only). */
  askedAt?: string | null;
}

export interface BirthdaysPage {
  today: string;
  year: number;
  /** The company time zone: every time on the page is in it. */
  zone: string;
  /** Administrators change things here; a company Manager reads their own companies. */
  admin: boolean;
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string | null }[];
  upcoming: UpcomingBirthday[];
  sent: SentGreeting[];
  missing: MissingBirthday[];
  /** Administrators only: birthdays kept private, and people who prefer not to say. */
  private?: PrivateBirthday[];
  declined?: DeclinedBirthday[];
  counts: { people: number; withBirthday: number; missing: number; private: number; declined: number };
}

// ── The administrators' settings, the history and "Ask for it" (21 Dec 2026) ──

/** What became of one channel. SENT: handed to the service, not that it was read. */
export type ChannelOutcome = 'SENT' | 'FAILED' | 'OFF' | 'HELD' | 'LATE' | 'NONE' | 'RETRY' | 'UNKNOWN';
export interface Channels {
  bell: ChannelOutcome | null;
  push: ChannelOutcome | null;
  email: ChannelOutcome | null;
}

export interface Wording {
  titleEn: string;
  bodyEn: string;
  titleAr: string;
  bodyAr: string;
}
export type SavedWording = Wording & { id: string };

export interface CompanyBirthdaySettings {
  id: string;
  name: string;
  /** Close circle only (on), or the whole company (off). */
  circlePush: boolean;
  phone: boolean;
  email: boolean;
  card: boolean;
  people: number;
  wordings: SavedWording[];
  example: { firstName: string; told: number; phone: number; circle: boolean } | null;
}
export type CompanyBirthdayPatch = Partial<Pick<CompanyBirthdaySettings, 'circlePush' | 'phone' | 'email' | 'card'>>;

export interface BirthdaySettings {
  limits: { title: number; body: number; perCompany: number };
  companies: CompanyBirthdaySettings[];
  departments: { id: string; name: string; companyId: string | null; circle: boolean | null; people: number }[];
  builtIn: Wording[];
}

export interface GreetingPreview {
  title: string;
  body: string;
  /** Not written in this language: the built-in greeting is used. */
  builtIn: boolean;
  /** The email's HTML. */
  email: string;
}
export interface BirthdayPreview {
  phone: boolean;
  emailOn: boolean;
  card: boolean;
  en: GreetingPreview;
  ar: GreetingPreview;
}

export type SkipReason = 'has' | 'declined' | 'recent' | 'off' | 'unknown' | 'failed';
export interface AskResult {
  asked: number;
  skipped: { id: string; reason: SkipReason }[];
}

export interface HistoryRow extends BirthdayPlace {
  id: string;
  name: string;
  avatarUrl: string | null;
  day: string;
  sentAt: string;
  toldCount: number;
  /** How many of them are still listed by name. */
  recipients: number;
  greeting: Channels | null;
}
export interface BirthdayHistory {
  year: number;
  years: number[];
  zone: string;
  rows: HistoryRow[];
}
export interface HistoryRecipients {
  id: string;
  name: string;
  year: number;
  zone: string;
  others: number;
  recipients: ({ id: string; name: string; mark: BirthdayMark | null; sentAt: string } & Channels)[];
}
export interface BirthdayActivity {
  page: number;
  pageSize: number;
  total: number;
  zone: string;
  rows: { id: string; at: string; who: string | null; action: string; about: string | null; oldValue: Record<string, unknown> | null; newValue: Record<string, unknown> | null }[];
}

/** The birthday card on the person's own Dashboard. */
export interface MyBirthdayCard {
  title: string;
  body: string;
  company: string;
  logoUrl: string | null;
}

export const BIRTHDAY_KEYS = {
  mine: ['birthday', 'mine'] as const,
  user: (id: string) => ['birthday', 'user', id] as const,
  today: ['birthday', 'today'] as const,
  manage: ['birthday', 'manage'] as const,
  settings: ['birthday', 'settings'] as const,
  history: ['birthday', 'history'] as const,
  activity: ['birthday', 'activity'] as const,
  myCard: ['birthday', 'my-card'] as const,
};

export function birthdaysApi(client: ApiClient) {
  return {
    mine: () => client.get<{ data: OwnBirthday }>('/users/me/birthday').then((r) => r.data),
    /** keepalive: it is sent even as the tab closes. */
    setMine: (b: BirthdayInput) => client.put<{ data: OwnBirthday }>('/users/me/birthday', b, { keepalive: true }).then((r) => r.data),
    ofUser: (id: string) => client.get<{ data: OwnBirthday }>(`/users/${encodeURIComponent(id)}/birthday`).then((r) => r.data),
    setForUser: (id: string, b: BirthdayInput) => client.put<{ data: OwnBirthday }>(`/users/${encodeURIComponent(id)}/birthday`, b).then((r) => r.data),
    today: () => client.get<{ data: { day: string; people: TodayBirthday[] } }>('/birthdays/today').then((r) => r.data),
    manage: (days = 30) => client.get<{ data: BirthdaysPage }>(`/birthdays/manage?days=${days}`).then((r) => r.data),
    missingFile: () => client.getBlob('/birthdays/manage/missing.xlsx'),
    myCard: () => client.get<{ data: { card: MyBirthdayCard | null } }>('/birthdays/my-card').then((r) => r.data),
    settings: () => client.get<{ data: BirthdaySettings }>('/birthdays/settings').then((r) => r.data),
    setCompany: (id: string, patch: CompanyBirthdayPatch) => client.put<{ data: unknown }>(`/birthdays/companies/${encodeURIComponent(id)}`, patch).then((r) => r.data),
    setDepartment: (id: string, circle: boolean | null) => client.put<{ data: unknown }>(`/birthdays/departments/${encodeURIComponent(id)}`, { circle }).then((r) => r.data),
    addWording: (companyId: string, w: Wording) => client.post<{ data: SavedWording }>(`/birthdays/companies/${encodeURIComponent(companyId)}/wordings`, w).then((r) => r.data),
    editWording: (id: string, w: Wording) => client.put<{ data: SavedWording }>(`/birthdays/wordings/${encodeURIComponent(id)}`, w).then((r) => r.data),
    removeWording: (id: string) => client.del<{ data: unknown }>(`/birthdays/wordings/${encodeURIComponent(id)}`).then((r) => r.data),
    preview: (companyId: string, body: { wording?: Wording; builtIn?: number }) =>
      client.post<{ data: BirthdayPreview }>(`/birthdays/companies/${encodeURIComponent(companyId)}/preview`, body).then((r) => r.data),
    ask: (userIds: string[]) => client.post<{ data: AskResult }>('/birthdays/ask', { userIds }).then((r) => r.data),
    setDeclined: (id: string, declined: boolean) => client.put<{ data: unknown }>(`/birthdays/people/${encodeURIComponent(id)}/declined`, { declined }).then((r) => r.data),
    history: (year?: number) => client.get<{ data: BirthdayHistory }>(`/birthdays/history${year ? `?year=${year}` : ''}`).then((r) => r.data),
    recipients: (id: string, year: number) => client.get<{ data: HistoryRecipients }>(`/birthdays/history/${encodeURIComponent(id)}/${year}`).then((r) => r.data),
    activity: (page: number) => client.get<{ data: BirthdayActivity }>(`/birthdays/activity?page=${page}`).then((r) => r.data),
  };
}
