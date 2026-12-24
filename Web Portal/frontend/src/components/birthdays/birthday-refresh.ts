import type { QueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { BIRTHDAY_KEYS, birthdaysApi } from '../../api/birthdays';
import { savableBirthday } from '../../lib/birthday';
import { ME_KEY } from '../../lib/own-user';
import { readDraft, writeDraft } from '../../lib/profile-setup';

/**
 * A birthday was saved: every other place that shows it reads it again (Settings, Edit user, the person card, the
 * Birthdays page, the profile reminder). `from`: the copy the form just set from the server's answer, left alone.
 */
export function refreshBirthdays(qc: QueryClient, userId: string | undefined, from: readonly string[]): void {
  const keys: (readonly string[])[] = [BIRTHDAY_KEYS.mine, BIRTHDAY_KEYS.manage, ME_KEY as readonly string[]];
  if (userId) keys.push(BIRTHDAY_KEYS.user(userId), ['people', userId, 'card']);
  for (const queryKey of keys) if (queryKey.join('/') !== from.join('/')) void qc.invalidateQueries({ queryKey });
}

/**
 * A day and month typed on this device but never saved (the window closed on a half-typed year before 24 Dec 2026, the
 * tab closed, no internet): saved now. Only for someone with no birthday; the caller knows it is missing.
 */
export async function recoverTypedBirthday(qc: QueryClient, userId: string): Promise<boolean> {
  const draft = readDraft<{ month: number | null; day: number | null; year: string }>(userId, 'birthday');
  const typed = draft && typeof draft.year === 'string' ? savableBirthday(draft, { year: null }, new Date().getFullYear()) : null;
  if (!typed) return false;
  try {
    qc.setQueryData(BIRTHDAY_KEYS.mine, await birthdaysApi(apiClient).setMine(typed));
  } catch {
    return false; // still kept on this device: tried again next time
  }
  writeDraft(userId, 'birthday', null);
  refreshBirthdays(qc, userId, BIRTHDAY_KEYS.mine);
  return true;
}
