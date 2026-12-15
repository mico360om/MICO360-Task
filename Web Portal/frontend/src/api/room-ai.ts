import type { ApiClient } from '../lib/api-client';
import type { RoomOption } from './rooms';

/**
 * Room AI (owner, 16 Dec 2026): find a room by typing, the right-size hint, "Still need the room?" and Rooms › Insights.
 * Kept out of api/rooms.ts so the main bundle stays small (only the lazy Rooms page loads it).
 */
export const ROOM_EQUIPMENT = ['screen', 'projector', 'video', 'phone', 'mic', 'whiteboard', 'flipchart', 'access'] as const;
export type RoomEquipmentKey = (typeof ROOM_EQUIPMENT)[number];

export interface RoomCriteria {
  date: string;
  start: string;
  latestEnd: string | null;
  minutes: number;
  people: number | null;
  equipment: RoomEquipmentKey[];
  building: string | null;
  seatingStyle: string | null;
}

export interface FoundRoom {
  roomId: string;
  startAt: string;
  endAt: string;
  score: number;
  /** What fits, in words ("10 seats for 8", "Screen", "Your usual building"). */
  fits: string[];
  /** Asked for but not there, in words ("Screen"). */
  missing: string[];
  room: RoomOption;
}

export interface FindResult {
  criteria: RoomCriteria;
  matches: FoundRoom[];
  source: 'simple' | 'ai' | 'edited';
  note: string | null;
  aiAvailable: boolean;
}

export interface RoomCheck {
  bookingId: string;
  title: string;
  roomLabel: string;
  startAt: string;
  endAt: string;
  timeZone: string;
  meetingId: string | null;
}

export interface InsightNumbers {
  month: string;
  monthLabel: string;
  roomCount: number;
  bookings: number;
  bookedPercent: number;
  rooms: Array<{ name: string; capacity: number | null; bookings: number; bookedPercent: number; noShows: number }>;
  busy: Array<{ room: string; percent: number; from: number; to: number; band: string }>;
  underUsed: Array<{ room: string; percent: number }>;
  peakHour: number | null;
  busiestDay: number | null;
  noShows: { count: number; of: number; percent: number } | null;
  groups: { people: number; seats: number } | null;
}

export interface RoomInsights {
  month: string;
  numbers: InsightNumbers;
  sentences: string[];
  source: 'ai' | 'template';
  writing: boolean;
  note: string | null;
  aiAvailable: boolean;
  /** Administrators: the monthly email switch (null for Managers). */
  emailOn: boolean | null;
  lang: 'en' | 'ar';
}

export interface NoShowSeries {
  seriesKey: string;
  title: string;
  organizerName: string;
  roomName: string | null;
  samples: number;
  noShows: number;
  percent: number;
  upcoming: number;
}

export function roomAiApi(client: ApiClient) {
  return {
    find: (input: { text?: string; criteria?: RoomCriteria; ai?: boolean }) => client.post<{ data: FindResult }>('/rooms/find', input).then((r) => r.data),
    rightSize: (q: { roomId: string; startAt: string; endAt: string; people: number; bookingId?: string; meetingId?: string }) => {
      const p = new URLSearchParams({
        roomId: q.roomId,
        startAt: q.startAt,
        endAt: q.endAt,
        people: String(q.people),
      });
      if (q.bookingId) p.set('bookingId', q.bookingId);
      if (q.meetingId) p.set('meetingId', q.meetingId);
      return client.get<{ data: { suggestion: RoomOption | null } }>(`/rooms/right-size?${p}`).then((r) => r.data.suggestion);
    },
    checks: () => client.get<{ data: RoomCheck[] }>('/room-bookings/checks').then((r) => r.data),
    stillNeeded: (id: string, answer: 'keep' | 'release') =>
      client.post<{ data: { status: string } }>(`/room-bookings/${encodeURIComponent(id)}/still-needed`, { answer }).then((r) => r.data),
    insights: (month?: string) => client.get<{ data: RoomInsights }>(`/admin/room-insights${month ? `?month=${month}` : ''}`).then((r) => r.data),
    writeInsights: (month?: string) => client.post<{ data: RoomInsights }>('/admin/room-insights/write', month ? { month } : {}).then((r) => r.data),
    setInsightsEmail: (on: boolean) =>
      client
        .put<{ data: { emailOn: boolean } }>('/admin/room-insights/email', {
          on,
        })
        .then((r) => r.data),
    noShows: () => client.get<{ data: NoShowSeries[] }>('/admin/room-no-shows').then((r) => r.data),
    releaseSeries: (seriesKey: string) =>
      client
        .post<{ data: { released: number } }>('/admin/room-no-shows/release', {
          seriesKey,
        })
        .then((r) => r.data),
  };
}
