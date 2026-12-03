import type { ApiClient } from '../lib/api-client';

/** 1.28 Your devices: one place the person is signed in. */
export interface DeviceRow {
  id: string;
  label: string;
  kind: 'computer' | 'phone' | 'tablet' | 'unknown';
  /** A phone's fingerprint sign-in key rather than a session. */
  fingerprint: boolean;
  ip: string | null;
  firstSignedInAt: string;
  lastUsedAt: string;
  /** The device this page is on. */
  current: boolean;
}

export const MY_DEVICES_KEY = ['devices', 'me'] as const;
export const personDevicesKey = (userId: string) => ['devices', 'user', userId] as const;

export function devicesApi(client: ApiClient) {
  return {
    mine: () => client.get<{ data: DeviceRow[] }>('/users/me/devices').then((r) => r.data),
    signOutMine: (id: string) => client.post<{ data: { ok: true } }>(`/users/me/devices/${encodeURIComponent(id)}/sign-out`).then((r) => r.data),
    signOutOthers: () => client.post<{ data: { signedOut: number } }>('/users/me/devices/sign-out-others').then((r) => r.data),
    ofPerson: (userId: string) => client.get<{ data: DeviceRow[] }>(`/users/${encodeURIComponent(userId)}/devices`).then((r) => r.data),
    signOutPerson: (userId: string, id: string) =>
      client.post<{ data: { ok: true } }>(`/users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(id)}/sign-out`).then((r) => r.data),
    signOutAllOfPerson: (userId: string) => client.post<{ data: { signedOut: number } }>(`/users/${encodeURIComponent(userId)}/devices/sign-out-all`).then((r) => r.data),
  };
}
