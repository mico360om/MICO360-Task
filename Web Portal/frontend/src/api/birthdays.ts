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
}

export interface BirthdayInput {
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

export interface UpcomingBirthday {
  id: string;
  name: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  month: number;
  day: number;
  /** The day it falls on ('YYYY-MM-DD'). */
  on: string;
  today: boolean;
}

export interface SentGreeting {
  id: string;
  name: string;
  day: string;
  sentAt: string;
  /** How many colleagues were told. */
  toldCount: number;
}

export interface MissingBirthday {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  jobTitle: string | null;
}

export interface BirthdaysPage {
  today: string;
  year: number;
  /** Each company in scope: "Phone alert to the close circle" (owner, 20 Dec 2026). */
  companies: { id: string; name: string; circlePush: boolean }[];
  upcoming: UpcomingBirthday[];
  sent: SentGreeting[];
  missing: MissingBirthday[];
  counts: { people: number; withBirthday: number; missing: number; private: number };
}

export const BIRTHDAY_KEYS = {
  mine: ['birthday', 'mine'] as const,
  user: (id: string) => ['birthday', 'user', id] as const,
  today: ['birthday', 'today'] as const,
  manage: (pick: string | null) => ['birthday', 'manage', pick ?? ''] as const,
};

export function birthdaysApi(client: ApiClient) {
  return {
    mine: () => client.get<{ data: OwnBirthday }>('/users/me/birthday').then((r) => r.data),
    setMine: (b: BirthdayInput) => client.put<{ data: OwnBirthday }>('/users/me/birthday', b).then((r) => r.data),
    ofUser: (id: string) => client.get<{ data: OwnBirthday }>(`/users/${encodeURIComponent(id)}/birthday`).then((r) => r.data),
    setForUser: (id: string, b: BirthdayInput) => client.put<{ data: OwnBirthday }>(`/users/${encodeURIComponent(id)}/birthday`, b).then((r) => r.data),
    today: () => client.get<{ data: { day: string; people: TodayBirthday[] } }>('/birthdays/today').then((r) => r.data),
    manage: (days = 30) => client.get<{ data: BirthdaysPage }>(`/birthdays/manage?days=${days}`).then((r) => r.data),
    missingFile: () => client.getBlob('/birthdays/manage/missing.xlsx'),
    setCirclePush: (companyId: string, circlePush: boolean) =>
      client.put<{ data: { id: string; circlePush: boolean } }>(`/birthdays/companies/${encodeURIComponent(companyId)}`, { circlePush }).then((r) => r.data),
  };
}
