import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { cleanDesignation, DESIGNATION_WORDS, designationProblem } from '../../lib/designation';
import { DETAILS, missingDetails, type Detail, type DetailFacts } from './missing-details';

/** What GET /users/me says about the person's own profile. Null: not asked (clients), or the check failed. */
export interface ProfileState {
  missing: Detail[];
  /** How many details there are in all (the progress bar). */
  total: number;
  /** The “Complete your profile” window is still to open by itself (once, for a first sign-in after the update). */
  guideDue: boolean;
  birthdayDeclined: boolean;
}

export interface ProfileFacts extends DetailFacts {
  /** An active staff account (never a client). */
  staff: boolean;
  mustChangePassword: boolean;
  guideShown: boolean;
}

/** Whose designations to suggest: a person's own companies', the companies chosen, or (an administrator) everyone's. */
export interface DesignationScope {
  memberId?: string;
  companyIds?: string[];
}

export interface ProfileSetupStore {
  facts(userId: string): Promise<ProfileFacts | null>;
  /** Mark the window as shown; true for the one caller that did it. */
  claimGuide(userId: string, at: Date): Promise<boolean>;
  /** “Prefers not to say” (false: a birthday is saved). */
  setDeclined(userId: string, declined: boolean): Promise<boolean>;
  /** Set it only where it is still empty (false: it already has one). */
  setDesignation(userId: string, designation: string): Promise<boolean>;
  /** The designations staff there already have: the words alone, A–Z. */
  designations(scope: DesignationScope): Promise<string[]>;
}

export const PROFILE_WORDS = {
  hasBirthday: 'Your birthday is saved. Remove it first if you’d rather not say.',
} as const;

export function createProfileSetupService(d: {
  store: ProfileSetupStore;
  now?: () => Date;
  /** TRAINING_TOUR_AUTO=off (test servers): like the first-time tour, the window never opens by itself. Default true. */
  auto?: boolean;
  audit?: (e: { userId: string; ip: string | null; module: string; action: string; entityId: string | null; oldValue?: unknown; newValue?: unknown }) => Promise<unknown>;
}) {
  const now = d.now ?? (() => new Date());

  function state(f: ProfileFacts): ProfileState {
    const missing = missingDetails(f);
    return { missing, total: DETAILS.length, guideDue: d.auto !== false && !f.guideShown && !f.mustChangePassword && missing.length > 0, birthdayDeclined: f.birthdayDeclined };
  }

  async function mine(userId: string): Promise<ProfileState | null> {
    const f = await d.store.facts(userId);
    return f?.staff ? state(f) : null;
  }
  async function need(userId: string): Promise<ProfileState> {
    const s = await mine(userId);
    if (!s) throw new NotFoundError('Not found.');
    return s;
  }
  const record = (userId: string, ip: string | null, action: string, oldValue: unknown, newValue: unknown) =>
    d.audit?.({ userId, ip, module: 'users', action, entityId: userId, oldValue, newValue }).catch(() => undefined);

  return {
    mine,
    /** The window is about to open by itself: yes for one tab, once. */
    async shown(userId: string): Promise<{ open: boolean }> {
      const { guideDue } = await need(userId);
      return { open: guideDue && (await d.store.claimGuide(userId, now())) };
    },
    async setBirthdayDeclined(userId: string, declined: boolean, ip: string | null): Promise<ProfileState> {
      const before = await need(userId);
      if (!(await d.store.setDeclined(userId, declined))) throw new ValidationError(PROFILE_WORDS.hasBirthday);
      if (before.birthdayDeclined !== declined) await record(userId, ip, 'user.birthday.declined.own', { declined: before.birthdayDeclined }, { declined });
      return need(userId);
    },
    /** The person's own designation, while it is empty; after that it is the administrators'. */
    async setDesignation(userId: string, typed: string, ip: string | null): Promise<ProfileState & { designation: string }> {
      await need(userId);
      const designation = cleanDesignation(typed);
      const problem = designationProblem(designation);
      if (problem) throw new ValidationError(problem);
      if (!(await d.store.setDesignation(userId, designation))) throw new ConflictError(DESIGNATION_WORDS.already, 'DESIGNATION_SET');
      await record(userId, ip, 'user.designation.own', { jobTitle: null }, { jobTitle: designation });
      return { ...(await need(userId)), designation };
    },
    designations: (scope: DesignationScope) => d.store.designations(scope),
  };
}
export type ProfileSetupService = ReturnType<typeof createProfileSetupService>;
