/**
 * Complete your profile (owner, 21 Dec 2026; Plans/profile-setup/design.md): the ONE place that decides what is
 * missing from a person's profile. GET /users/me (the guide, the Dashboard notice, Settings, the account menu), the
 * reminder check and User Management all use it, so they can never disagree.
 *
 * It only ever informs: nothing in the system may be refused or hidden because of it.
 */
export const DETAILS = ['name', 'designation', 'phone', 'photo', 'birthday'] as const;
export type Detail = (typeof DETAILS)[number];

/** What the check reads. The mobile number and the birthday themselves never leave the server through it. */
export interface DetailFacts {
  firstName: string | null;
  lastName: string | null;
  /** Their designation (`users.jobTitle`). */
  jobTitle: string | null;
  smsPhone: string | null;
  avatarUrl: string | null;
  birthMonth: number | null;
  birthDay: number | null;
  /** “Prefers not to say” (the person's own choice, or noted by an administrator): counts as done. */
  birthdayDeclined: boolean;
}

/** The columns of `users` it needs. */
export const DETAIL_SELECT = { firstName: true, lastName: true, jobTitle: true, smsPhone: true, avatarUrl: true, birthMonth: true, birthDay: true, birthdayDeclined: true } as const;

const has = (v: string | null | undefined) => !!v && v.trim() !== '';

export function missingDetails(p: DetailFacts): Detail[] {
  const done: Record<Detail, boolean> = {
    name: has(p.firstName) && has(p.lastName),
    designation: has(p.jobTitle),
    phone: has(p.smsPhone),
    photo: has(p.avatarUrl),
    birthday: (!!p.birthMonth && !!p.birthDay) || p.birthdayDeclined === true,
  };
  return DETAILS.filter((d) => !done[d]);
}

export const REMINDER_TITLE = 'Complete your profile';
const WORDS: Record<Detail, string> = { name: 'name', designation: 'designation', phone: 'mobile number', photo: 'profile photo', birthday: 'birthday' };

/** The bell notice's text (each of the 31 combinations is a sentence of locales/ar/g-profile.json). */
export function reminderText(missing: readonly Detail[]): string {
  const words = DETAILS.filter((d) => missing.includes(d)).map((d) => WORDS[d]);
  const list = words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
  return `Still missing: your ${list}. It takes about a minute.`;
}
