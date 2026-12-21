import type { ApiClient } from '../lib/api-client';

/** Complete your profile (21 Dec 2026). Types follow the server (modules/profile-setup). */
export const PROFILE_DETAILS = ['name', 'designation', 'phone', 'photo', 'birthday'] as const;
export type ProfileDetail = (typeof PROFILE_DETAILS)[number];

/** GET /users/me `profile` (absent: a client, an administrator signed in as them, or the check failed). */
export interface ProfileState {
  missing: ProfileDetail[];
  total: number;
  /** The window is still to open by itself (once, for a first sign-in after the update). */
  guideDue: boolean;
  birthdayDeclined: boolean;
}

export function profileSetupApi(client: ApiClient) {
  return {
    /** The window is about to open by itself: yes for one tab, once. */
    shown: () => client.post<{ data: { open: boolean } }>('/users/me/profile-setup/shown', {}).then((r) => r.data),
    setBirthdayDeclined: (declined: boolean) => client.put<{ data: ProfileState }>('/users/me/profile-setup/birthday-declined', { declined }).then((r) => r.data),
    /** Their own designation, only while it is empty. */
    setDesignation: (designation: string) => client.put<{ data: ProfileState & { designation: string } }>('/users/me/profile-setup/designation', { designation }).then((r) => r.data),
    /** Designations already used in their companies (administrators: in these companies, or all). */
    designations: (companyIds: readonly string[] = []) =>
      client.get<{ data: string[] }>(`/users/designations${companyIds.length ? `?companies=${companyIds.map(encodeURIComponent).join(',')}` : ''}`).then((r) => r.data),
  };
}
