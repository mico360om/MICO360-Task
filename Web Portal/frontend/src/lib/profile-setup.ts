import { create } from 'zustand';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { usersApi } from '../api/users';
import { PROFILE_DETAILS, type ProfileDetail, type ProfileState } from '../api/profile-setup';
import { useAuthStore } from '../stores/auth-store';
import { isImpersonating } from './impersonation';
import { isClientRoles } from '../api/clients';
import { ME_KEY } from './own-user';
import { readUserValue, writeUserValue } from './user-storage';
import { msg, t } from './i18n';

/**
 * Complete your profile (owner, 21 Dec 2026): what is missing (the server decides, with GET /users/me), and the one
 * window that fills it in. Nothing in the site waits for any of this: without an answer, nothing is shown.
 */

/** Each detail by name ("Missing: Mobile number"), and as the button that adds it. */
export const DETAIL_WORDS: Record<ProfileDetail, { name: string; add: string }> = {
  name: { name: msg('Name'), add: msg('Add your name') },
  designation: { name: msg('Designation'), add: msg('Add your designation') },
  phone: { name: msg('Mobile number'), add: msg('Add your mobile number') },
  photo: { name: msg('Photo'), add: msg('Add your photo') },
  birthday: { name: msg('Birthday'), add: msg('Add your birthday') },
};

/** lib/designation's fixed reasons (that file is the server's own copy), for the extract script; shown with t(). */
export const DESIGNATION_REASONS = [
  msg('Enter a designation, such as Site Engineer.'),
  msg('A designation has at least 2 characters.'),
  msg('A designation has at most 120 characters.'),
] as const;
export const designationText = (problem: string | null): string | null => (problem ? t(problem) : null);

/** Only what this version knows, in the window's order (a newer server may name more). */
export const knownDetails = (missing: readonly string[] | null | undefined): ProfileDetail[] => PROFILE_DETAILS.filter((d) => missing?.includes(d));

const usable = (p: ProfileState | undefined): p is ProfileState => !!p && Array.isArray(p.missing);

/** The signed-in person's own profile state; null: nothing to show (a client, signed in as someone, or no answer). */
export function useProfileState(): ProfileState | null {
  const user = useAuthStore((s) => s.user);
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const q = useQuery({ queryKey: ME_KEY, queryFn: () => usersApi(apiClient).me(), enabled: signedIn, staleTime: 60_000 });
  const p = q.data?.profile;
  if (!user || q.data?.id !== user.id || isImpersonating() || isClientRoles(user.roles) || !usable(p)) return null;
  return { ...p, missing: knownDetails(p.missing), total: PROFILE_DETAILS.length };
}

interface GuideStore {
  open: boolean;
  step: ProfileDetail | null;
  /** Open the window (at this detail; none: the first missing one). */
  start: (step?: ProfileDetail) => void;
  close: () => void;
}
export const useProfileGuide = create<GuideStore>((set) => ({
  open: false,
  step: null,
  start: (step) => set({ open: true, step: step ?? null }),
  close: () => set({ open: false, step: null }),
}));
export const openProfileGuide = (step?: ProfileDetail): void => useProfileGuide.getState().start(step);

/** "Hide for today" on the Dashboard: this person, this device, the company's current day. */
const HIDDEN = 'profile-notice.hidden';
export const noticeHiddenOn = (userId: string | null | undefined): string | null => readUserValue(userId, HIDDEN);
export const hideNoticeOn = (userId: string | null | undefined, day: string): void => writeUserValue(userId, HIDDEN, day);

/** A birthday typed and not saved yet, with when: one kept longer than this is not saved by itself any more. */
const BIRTHDAY_DRAFT_DAYS = 30;
export interface BirthdayDraft {
  month: number | null;
  day: number | null;
  year: string;
  /** When it was typed (absent: before 24 Dec 2026). */
  at?: number;
}
export const writeBirthdayDraft = (userId: string | null | undefined, d: { month: number | null; day: number | null; year: string } | null): void =>
  writeDraft(userId, 'birthday', d && { month: d.month, day: d.day, year: d.year, at: Date.now() });
export function readBirthdayDraft(userId: string | null | undefined): BirthdayDraft | null {
  const d = readDraft<BirthdayDraft>(userId, 'birthday');
  if (!d || typeof d.year !== 'string') return null;
  if (d.at === undefined || Date.now() - d.at < BIRTHDAY_DRAFT_DAYS * 86_400_000) return d;
  writeDraft(userId, 'birthday', null);
  return null;
}
/** After a save: the draft it was made from is done with; one typed meanwhile stays. */
export function forgetBirthdayDraft(userId: string | null | undefined, saved: BirthdayDraft | null): void {
  if (JSON.stringify(readBirthdayDraft(userId)) === JSON.stringify(saved)) writeDraft(userId, 'birthday', null);
}

/** What is typed and not saved yet (kept on this device until it is valid or emptied; signing out clears it). */
export function readDraft<T>(userId: string | null | undefined, detail: ProfileDetail): T | null {
  try {
    const raw = readUserValue(userId, `profile-draft.${detail}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
export const writeDraft = (userId: string | null | undefined, detail: ProfileDetail, value: unknown): void =>
  writeUserValue(userId, `profile-draft.${detail}`, value === null ? null : JSON.stringify(value));
