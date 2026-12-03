import type { ApiClient } from '../lib/api-client';

export const CALENDAR_FEED_KEY = ['calendar-feed'] as const;

/** 1.28 Calendar feed: the person's private iCal link (null until they make one). */
export function calendarFeedApi(client: ApiClient) {
  return {
    get: () => client.get<{ data: { url: string | null } }>('/users/me/calendar-feed').then((r) => r.data),
    /** Make the link, or replace it (Reset link: the old one stops working). */
    make: () => client.post<{ data: { url: string } }>('/users/me/calendar-feed').then((r) => r.data),
    turnOff: () => client.del<void>('/users/me/calendar-feed'),
  };
}
