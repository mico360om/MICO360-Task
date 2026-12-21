import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { UserService } from './user-service';
import type { UserSummary } from './user-repository';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import type { DataExporter } from './data-export';
import { zonedDayKey } from '../../lib/due-date';
import type { AttachmentStorage } from '../tasks/attachment-repository';
import { storeImageUpload } from '../../lib/image-upload';
import { removeStoredFile, storedKeyOf } from '../../lib/stored-files';
import { HttpError, ValidationError } from '../../lib/http-errors';
import { CLIENT_ROLE, isClientRoles } from '../clients/client-kind';
import { idString } from '../tasks/validation';
import type { CompanyMembership } from '../companies/company-membership';
import type { PickOf } from '../companies/company-pick';
import { WELCOME_REFUSAL_WHY, WelcomeEmailUnavailableError, type WelcomeOutcome, type WelcomeRefusal, type WelcomeService } from './welcome-service';
import { cleanDesignation, designationProblem } from '../../lib/designation';
import type { ProfileState } from '../profile-setup/profile-setup-service';
import { accountProblems, EMAIL_MAX, NAME_MAX, nameProblem, ORGANISATION_MAX } from '../../lib/account-rules';
import { fieldProblem } from './user-service';
import { checkIdentity, type IdentityLookup } from './identity-check';
import type { AdminResetOutcome, AdminResetRefusal } from '../auth/password-reset-service';
import type { EmailVerification } from '../auth/email-verification';
import { IGNORED_PASSWORD_AUDIT, ignoredPasswordMessage, resolveWayIn, temporaryPasswordFor, wayInFields } from './way-in';
import { TEMPORARY_PASSWORD_STYLES } from '../../lib/temporary-password';
import { invitationDaysSchema } from '../settings/settings-service';
import { cleanDepartmentName, DEPARTMENT_NAME_MAX, type Departments } from './prisma-departments';
import { viewerOfRequest, type FileLinks } from '../files/file-links';
import type { PersonalDataRemover } from '../data-policy/personal-data-removal';

/** Excel/CSV import (3 Dec 2026): the longest job title. */
export const JOB_TITLE_MAX = 120;

// Password strength (8+ chars, a letter and a digit) is enforced by the service for every endpoint.
const password = z.string().min(1).max(200);
const name = z.string().trim().min(1).max(191);
// 1.23.6: one way in — an invitation link (sendWelcome) or a temporary password (generated here, or
// typed by the Android app / the API: always temporary), never both; with neither, a password is required.
const createSchema = z
  .object({
    email: z.string().trim().email().max(191),
    username: name,
    ...wayInFields,
    firstName: name,
    lastName: name,
    departmentId: z.string().optional(),
    // Designation (owner, 21 Dec 2026): checked in the route, in plain words; absent only from the Android app.
    jobTitle: z.string().max(2000).nullable().optional(),
    roleNames: z.array(z.string()).min(1).optional(),
    // companies: their companies ([0] is the primary company unless one is named).
    companyIds: z.array(idString).max(50).optional(),
    primaryCompanyId: idString.nullable().optional(),
  })
  .superRefine((b, ctx) => {
    if (!b.sendWelcome && !b.password && !b.generatePassword) ctx.addIssue({ code: 'custom', path: ['password'], message: 'Required' });
  });
/** Welcome emails to several people: at most this many a send. */
const MAX_WELCOME_BATCH = 100;
// 1.23.6: `days` — this invitation's link lifetime (1, 3, 7 or 14; absent: System Settings').
const welcomeBatchSchema = z.object({ userIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_WELCOME_BATCH), days: invitationDaysSchema.optional() });
const welcomeOneSchema = z.object({ days: invitationDaysSchema.optional() });
/** One bulk send per administrator this often. */
const WELCOME_BATCH_GAP_MS = 60_000;

/** A refused single send: its HTTP status (the words come from the outcome). */
const REFUSAL_STATUS: Record<WelcomeRefusal, number> = {
  NOT_FOUND: 404,
  ACCOUNT_INACTIVE: 409,
  ACCOUNT_SUSPENDED: 409,
  ACCOUNT_LOCKED: 409,
  NO_EMAIL: 409,
  EMAIL_BLOCKED: 409,
  TOO_SOON: 429,
  DAILY_LIMIT: 429,
  DELIVERY_FAILED: 502,
  SERVER_ERROR: 500,
};
const updateSchema = z.object({
  firstName: name.optional(),
  lastName: name.optional(),
  email: z.string().trim().email().max(191).optional(),
  username: name.optional(),
  departmentId: z.string().nullable().optional(),
  roleNames: z.array(z.string()).min(1).optional(),
  // companies: exactly these companies (absent: unchanged) and the primary company.
  companyIds: z.array(idString).max(50).optional(),
  primaryCompanyId: idString.nullable().optional(),
  // 1.22.3: an administrator's "Show my projects only" (absent: unchanged; on: administrators only).
  myProjectsOnly: z.boolean().optional(),
  // Training Center (R16): who they report to (an active staff account; null clears), the Training manager
  // permission (never for a client), and their department by name ('' or null clears; found or made).
  reportsToId: idString.nullable().optional(),
  trainingManager: z.boolean().optional(),
  // Employee Appreciation (1.24.0): the Appreciation manager permission (never for a client).
  appreciationManager: z.boolean().optional(),
  departmentName: z.string().trim().max(DEPARTMENT_NAME_MAX).nullable().optional(),
  // Excel/CSV import (3 Dec 2026): their job title ('' or null clears it).
  jobTitle: z
    .string()
    .trim()
    .max(JOB_TITLE_MAX)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
});
/** companies: several people's companies at once (User Management's bulk assign). */
const MAX_BULK_PEOPLE = 200;
const bulkCompaniesSchema = z
  .object({
    userIds: z.array(idString).min(1).max(MAX_BULK_PEOPLE),
    addCompanyIds: z.array(idString).max(50).optional(),
    removeCompanyIds: z.array(idString).max(50).optional(),
  })
  .refine((b) => (b.addCompanyIds?.length ?? 0) + (b.removeCompanyIds?.length ?? 0) > 0, { message: 'Choose a company to add or remove.', path: ['addCompanyIds'] });
const listQuery = z.object({ companyId: idString.optional() });
// Onboarding: a deactivation (or reactivation) may say why — audited with it.
const statusSchema = z.object({ status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']), reason: z.string().trim().max(300).optional() });
/** Onboarding: "Mark email as verified" says why (audited). */
const markVerifiedSchema = z.object({ reason: z.string().trim().min(1).max(300) });
/** Onboarding: the forms' duplicate check while typing. */
const identitySchema = z.object({
  email: z.string().trim().max(EMAIL_MAX).optional(),
  username: z.string().trim().max(NAME_MAX).optional(),
  firstName: z.string().trim().max(NAME_MAX).optional(),
  lastName: z.string().trim().max(NAME_MAX).optional(),
  organisation: z.string().trim().max(ORGANISATION_MAX).nullable().optional(),
  client: z.boolean().optional(),
  excludeId: z.string().max(64).optional(),
});
/** An administrator's refused "Send password reset": its HTTP status (the words come from the outcome). */
const RESET_REFUSAL_STATUS: Record<AdminResetRefusal, number> = {
  NOT_FOUND: 404,
  ACCOUNT_INACTIVE: 409,
  ACCOUNT_SUSPENDED: 409,
  NO_EMAIL: 409,
  INVITATION_CANCELLED: 409,
  TEMPORARY_PASSWORD: 409,
  TOO_SOON: 429,
  DELIVERY_FAILED: 502,
};
// 1.23.6: a typed temporary password (the Android app, the API) or one made here (`generate`, the
// website), never both; `days`: how long it works unused (absent: System Settings').
const adminPasswordSchema = z
  .object({ password: password.optional(), generate: z.enum(TEMPORARY_PASSWORD_STYLES).optional(), days: invitationDaysSchema.optional() })
  .refine((b) => !!b.password !== !!b.generate, { message: 'Give a password or ask for one to be made (not both).', path: ['password'] });
const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: password });

export interface UserRouteDeps {
  userService: UserService;
  guard: AuthGuard;
  /** Records important account changes to the audit log. */
  audit?: AuditService;
  /** File storage for profile images; when absent, the avatar upload endpoint is disabled. */
  storage?: AttachmentStorage;
  avatarMaxBytes?: number;
  /**
   * Avatar thumbnails: an uploaded photo's face copy is written beside it (never fails the upload); `discard`
   * (review fix #24) deletes the face copy of a photo that was replaced or removed.
   */
  avatarFaces?: { prepare(url: string, content: Buffer): Promise<void>; discard?(url: string): Promise<void> };
  /** "Download my data"; when absent, GET /users/me/export isn't offered. */
  exportData?: DataExporter;
  /** 1.23.29 private file links: the export's task files are signed for the person (working about a day). */
  fileLinks?: FileLinks;
  /** Company time zone — dates the export file name. */
  timeZone?: string;
  /** Welcome emails ("Set your password" links); when absent, they aren't offered. */
  welcome?: WelcomeService;
  /** companies: people's companies and primary company; when absent, accounts are made without them. */
  membership?: CompanyMembership;
  /** companies: the administrator's picked company (a new person's default company). */
  pickOf?: PickOf;
  /**
   * companies: the people a person knows (colleagues sharing a company, teammates, chat partners);
   * 'everyone' for admins. When absent (one company, no companies module) everyone is a colleague.
   */
  knownPeople?: (viewer: { id: string; roles: string[] }) => Promise<Map<string, { colleague: boolean }> | 'everyone'>;
  /** Onboarding: the forms' duplicate check while typing; when absent, it isn't offered. */
  identityLookup?: IdentityLookup;
  /** Onboarding: an administrator's "Send password reset" (a link valid 1 hour). */
  adminPasswordReset?: { isConfigured(): boolean; sendForAdministrator(userId: string): Promise<AdminResetOutcome> };
  /** Onboarding: "Mark email as verified" by hand. */
  verification?: EmailVerification;
  /** 1.23.6: System Settings → Accounts, "Invitation links last" (days; unused temporary passwords too). */
  invitationDays?: () => Promise<number>;
  /** Training Center (R16): the Department field (pick or type a new name); absent: names aren't taken. */
  departments?: Departments;
  /**
   * Department Management (design §8): a person's department, checked only when it actually changes — it must exist, be
   * active and be shared or one of their companies' (null clears). Absent: not checked (as before).
   */
  checkDepartment?: (departmentId: string | null, companyIds: string[]) => Promise<void>;
  /** Data policy (12 Dec 2026): "Remove personal data…" for a deactivated account; absent: not offered. */
  personalDataRemover?: Pick<PersonalDataRemover, 'remove'>;
  /** Birthdays (20 Dec 2026): is today the person's birthday (GET /users/me: the Dashboard's cake). */
  birthdayToday?: (userId: string) => Promise<boolean>;
  /** Complete your profile (21 Dec 2026): what is missing from the signed-in person's own profile (null: not asked). */
  profileState?: (userId: string) => Promise<ProfileState | null>;
}

export async function registerUserRoutes(app: FastifyInstance, deps: UserRouteDeps): Promise<void> {
  const { userService, guard } = deps;
  const adminOnly = { preHandler: guard.requireRoles('ADMIN') };
  const logAudit = (req: FastifyRequest, action: string, entityId: string | null, newValue?: unknown, oldValue?: unknown) =>
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'users', action, entityId, newValue, ...(oldValue !== undefined ? { oldValue } : {}) });
  /** A person's name for the audit log (Reports to); null: none; their id when they are no longer there. */
  const personName = async (userId: string | null | undefined, withUsername = false): Promise<string | null> => {
    if (!userId) return null;
    const u = await userService.getUser(userId).catch(() => null);
    if (!u) return userId;
    const name = `${u.firstName} ${u.lastName}`.trim() || u.username;
    return withUsername ? `${name} (@${u.username})` : name;
  };
  /** 1.24.5: a saved account's real changes, as { oldValue, newValue } of the changed fields only; null: none. */
  const profileChanges = async (before: UserSummary, after: UserSummary) => {
    const oldValue: Record<string, unknown> = {};
    const newValue: Record<string, unknown> = {};
    const note = (key: string, was: unknown, now: unknown) => {
      if (JSON.stringify(was ?? null) === JSON.stringify(now ?? null)) return;
      oldValue[key] = was ?? null;
      newValue[key] = now ?? null;
    };
    for (const k of ['firstName', 'lastName', 'username', 'email', 'myProjectsOnly', 'trainingManager', 'appreciationManager', 'jobTitle'] as const) note(k, before[k], after[k]);
    if ((before.departmentId ?? null) !== (after.departmentId ?? null)) note('department', before.departmentName ?? before.departmentId, after.departmentName ?? after.departmentId);
    if ((before.reportsToId ?? null) !== (after.reportsToId ?? null)) {
      // Two people with the same name are told apart by their usernames (a real change is never dropped — review).
      let was = await personName(before.reportsToId);
      let now = await personName(after.reportsToId);
      if (was !== null && was === now) [was, now] = [await personName(before.reportsToId, true), await personName(after.reportsToId, true)];
      note('reportsTo', was, now);
    }
    note('roles', before.roles.slice().sort(), after.roles.slice().sort());
    const names = (u: UserSummary) => (u.companies ?? []).map((c) => c.name).sort((a, b) => a.localeCompare(b));
    if (JSON.stringify((before.companies ?? []).map((c) => c.id).sort()) !== JSON.stringify((after.companies ?? []).map((c) => c.id).sort())) note('companies', names(before), names(after));
    const primary = (u: UserSummary) => (u.primaryCompanyId ? (u.companies ?? []).find((c) => c.id === u.primaryCompanyId)?.name ?? u.primaryCompanyId : null);
    if ((before.primaryCompanyId ?? null) !== (after.primaryCompanyId ?? null)) note('primaryCompany', primary(before), primary(after));
    return Object.keys(newValue).length ? { oldValue, newValue } : null;
  };

  // companies: `?companyId=<id>` the people in a company, `?companyId=none` those in none.
  app.get('/users', adminOnly, async (req) => {
    const { companyId } = listQuery.parse(req.query ?? {});
    return { data: await userService.listUsers(companyId ? { companyId } : undefined) };
  });

  // "Download my data" — everything held about the signed-in person, as a JSON file.
  if (deps.exportData) {
    const exportData = deps.exportData;
    app.get('/users/me/export', { preHandler: guard.authenticate }, async (req, reply) => {
      const found = await exportData(req.user!.id);
      if (!found) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Account not found.' } });
      // 1.23.29: each task file's address is a link signed for this person (an unsigned one no longer opens).
      const links = deps.fileLinks;
      const viewer = viewerOfRequest(req);
      const data = links
        ? { ...found, attachments: found.attachments.map((a) => (a && typeof a === 'object' && typeof (a as { url?: unknown }).url === 'string' ? { ...a, url: links.signUrl((a as { url: string }).url, viewer) } : a)) }
        : found;
      logAudit(req, 'user.data_exported', req.user!.id);
      return reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="mico360-my-data-${zonedDayKey(new Date(data.exportedAt), deps.timeZone ?? 'Asia/Muscat')}.json"`)
        .header('Cache-Control', 'no-store')
        .send(JSON.stringify(data, null, 2));
    });
  }

  // A minimal, non-sensitive people directory (id + display name) for any signed-in user —
  // powers chat author names, @mention autocomplete and the DM people picker.
  // companies: only the people the caller knows — colleagues (`colleague: true`, who share a company
  // with them), teammates on projects they see and chat partners (`colleague: false`), administrators
  // (everyone's colleagues) and themselves. Pickers outside projects offer the colleagues only.
  app.get('/users/directory', { preHandler: guard.authenticate }, async (req) => {
    const me = req.user!.id;
    const [users, known] = await Promise.all([userService.listUsers(), deps.knownPeople ? deps.knownPeople({ id: me, roles: req.user!.roles ?? [] }) : Promise.resolve('everyone' as const)]);
    const colleagueOf = (u: (typeof users)[number]): boolean | null => {
      if (known === 'everyone' || u.id === me || u.roles.includes('ADMIN')) return true;
      return known.get(u.id)?.colleague ?? null; // null: a stranger, left out
    };
    return {
      // `active`: inactive and suspended people keep their names in history, but pickers leave them out.
      data: users.flatMap((u) => {
        // 1.23: client accounts are never in a staff picker, @mention or chat.
        if (isClientRoles(u.roles)) return [];
        const colleague = colleagueOf(u);
        if (colleague === null) return [];
        return [{ id: u.id, username: u.username, firstName: u.firstName, lastName: u.lastName, avatarUrl: u.avatarUrl, lastActiveAt: u.lastActiveAt ?? null, active: u.status === 'ACTIVE', colleague }];
      }),
    };
  });

  const profileOf = async (req: FastifyRequest): Promise<{ profile?: ProfileState }> => {
    if (!deps.profileState || req.user!.actedBy || isClientRoles(req.user!.roles)) return {};
    const profile = await deps.profileState(req.user!.id).catch((err: unknown) => {
      req.log.warn({ err }, 'the profile check failed');
      return null;
    });
    return profile ? { profile } : {};
  };

  // The signed-in person's own name and current photo: the header's face reads it on every load, so a
  // photo or name changed elsewhere (another device, User Management) shows without signing in again.
  app.get('/users/me', { preHandler: guard.authenticate }, async (req) => {
    const u = await userService.getUser(req.user!.id);
    // My settings v2 (Dec 2026): the profile header's job title, company (their primary one) and department.
    const company = u.companies?.find((c) => c.id === u.primaryCompanyId) ?? u.companies?.[0] ?? null;
    return {
      data: {
        id: u.id,
        email: u.email,
        username: u.username,
        firstName: u.firstName,
        lastName: u.lastName,
        roles: u.roles,
        avatarUrl: u.avatarUrl,
        jobTitle: u.jobTitle ?? null,
        companyName: company?.name ?? null,
        departmentName: u.departmentName ?? null,
        // Birthdays: the person's own celebration (never anyone else's date).
        // Complete your profile (21 Dec 2026): what is missing from their own profile. Left out for clients, while an
        // administrator is signed in as them, and when it can't be read (the pages then show nothing).
        ...(await profileOf(req)),
        ...(deps.birthdayToday ? { birthdayToday: await deps.birthdayToday(u.id).catch(() => false) } : {}),
      },
    };
  });

  // My settings v2 (Dec 2026): a person corrects their own first and last name — nothing else of their account
  // (email, username, roles and the rest stay User Management's). Checked as User Management checks a name; audited.
  const ownNameSchema = z
    .object({ firstName: z.string().max(200).optional(), lastName: z.string().max(200).optional() })
    .strict();
  app.patch('/users/me', { preHandler: guard.authenticate }, async (req) => {
    const parsed = ownNameSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ValidationError('Only your first and last name can be changed here.');
    const before = await userService.getUser(req.user!.id);
    const patch: { firstName?: string; lastName?: string } = {};
    for (const k of ['firstName', 'lastName'] as const) {
      const v = parsed.data[k];
      if (v === undefined) continue;
      const problem = nameProblem(v, k);
      if (problem) throw new ValidationError(problem);
      patch[k] = v.trim();
    }
    if (Object.keys(patch).length === 0) return { data: before };
    const user = await userService.updateUser(req.user!.id, patch, { id: req.user!.id, ip: req.ip ?? null });
    await logAudit(req, 'user.name.change', user.id, { firstName: user.firstName, lastName: user.lastName }, { firstName: before.firstName, lastName: before.lastName });
    return { data: user };
  });

  /**
   * Review fixes #23/#24: a photo nobody uses any more — replaced, removed, or never saved to the account — and
   * its face copy are deleted from storage. Best effort: tried again, then logged; never fails the request.
   */
  async function dropPhoto(req: FastifyRequest, url: string | null | undefined, what: string): Promise<void> {
    const key = storedKeyOf(url);
    if (!key || !url) return;
    const logger = { warn: (message: string, context?: Record<string, unknown>) => req.log.warn(context ?? {}, message) };
    try {
      if (deps.storage) await removeStoredFile(deps.storage, key, { logger, what });
      await deps.avatarFaces?.discard?.(url);
    } catch (err) {
      logger.warn('A profile photo’s face copy could not be deleted; it is still on disk', { url, err });
    }
  }

  // Upload / remove the signed-in user's profile image (any authenticated user, self only).
  app.post('/users/me/avatar', { preHandler: guard.authenticate }, async (req) => {
    if (!deps.storage) throw new ValidationError('Uploads are not enabled.');
    const file = await req.file();
    if (!file) throw new ValidationError('No file uploaded.');
    const content = await file.toBuffer();
    const before = (await userService.getUser(req.user!.id)).avatarUrl;
    const { url } = await storeImageUpload(
      deps.storage,
      { filename: file.filename, mimeType: file.mimetype, content },
      { maxBytes: deps.avatarMaxBytes ?? 5 * 1024 * 1024 },
      { companyId: null, userId: req.user!.id, type: 'profile-photos' },
    );
    // The faces' small copy, from the same bytes (an older photo gets one when first asked for).
    await deps.avatarFaces?.prepare(url, content);
    let user;
    try {
      user = await userService.setAvatar(req.user!.id, url);
    } catch (err) {
      await dropPhoto(req, url, 'a profile photo that could not be saved to the account');
      throw err;
    }
    // #24: the photo it replaces is no longer used anywhere (avatar addresses are never copied elsewhere).
    if (before && before !== user.avatarUrl) await dropPhoto(req, before, 'a replaced profile photo');
    await logAudit(req, 'user.avatar.set', user.id);
    return { data: user };
  });

  app.delete('/users/me/avatar', { preHandler: guard.authenticate }, async (req) => {
    const before = (await userService.getUser(req.user!.id)).avatarUrl;
    const user = await userService.setAvatar(req.user!.id, null);
    if (before && before !== user.avatarUrl) await dropPhoto(req, before, 'a removed profile photo');
    await logAudit(req, 'user.avatar.clear', user.id);
    return { data: user };
  });

  // Change your own password (verifies the current password first). Every existing session is
  // ended, and the caller gets a fresh one in the response so they stay signed in here.
  app.post('/users/me/password', { preHandler: guard.authenticate }, async (req) => {
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    const session = await userService.changeOwnPassword(req.user!.id, currentPassword, newPassword);
    await logAudit(req, 'user.password.change', req.user!.id);
    return { data: session ?? {} };
  });

  // Training Center (R16): the Department picker in User Management.
  const departments = deps.departments;
  if (departments) {
    app.get('/users/departments', adminOnly, async () => ({ data: await departments.list() }));
  }

  app.get('/users/:id', adminOnly, async (req) => {
    const { id } = req.params as { id: string };
    return { data: await userService.getUser(id) };
  });

  /**
   * A welcome email went: who sent it (the entry's user), to whom (the entry and address), when. Never
   * the link. Written by the welcome service as soon as each email has gone (so a batch cut short still
   * leaves every entry); a problem writing it is logged there and doesn't turn the send into an error.
   */
  const auditWelcome = (req: FastifyRequest, bulk: boolean) => async (out: WelcomeOutcome) => {
    await logAudit(req, 'user.welcome_email', out.userId, { to: out.email, username: out.username, bulk, resent: out.resent === true });
  };

  app.post('/users', adminOnly, async (req, reply) => {
    const parsed = createSchema.parse(req.body);
    // 1.23.6: one way in, from every caller — an invitation with a typed password (the Android app's
    // default) is exactly an invitation; the typed password is ignored.
    const { sendWelcome, password, generatePassword, inviteDays, ignoredPassword, companyIds, primaryCompanyId, ...body } = resolveWayIn(parsed);
    // 1.23: a client account is made with the client form (POST /clients: its projects and their access).
    if ((body.roleNames ?? []).includes(CLIENT_ROLE)) throw new HttpError('Create client accounts with the client form (Role: Client).', 'USE_CLIENT_FORM', 400);
    // Onboarding: the detail rules the form shows (the server never trusts the form).
    const [badField, problem] = Object.entries(accountProblems({ firstName: body.firstName, lastName: body.lastName, email: body.email, username: body.username }))[0] ?? [];
    if (badField && problem) throw fieldProblem(badField, problem);
    // Designation (owner, 21 Dec 2026): the website's form always sends one, and an empty one is refused. The
    // Android app in use doesn't know the field: its new users are made as before, and the person is asked for it.
    if (body.jobTitle !== undefined) {
      body.jobTitle = cleanDesignation(body.jobTitle);
      const badDesignation = designationProblem(body.jobTitle);
      if (badDesignation) throw fieldProblem('jobTitle', badDesignation);
    }
    // Asked for a welcome email that can't be sent: say so before making an account no one can use.
    if (sendWelcome && !deps.welcome?.isConfigured()) throw new WelcomeEmailUnavailableError();
    // companies: the ones named, else the picked company, else the site's only one; an employee
    // needs one (administrators may have none). Checked before the account is made.
    let companies: { companyIds: string[]; primaryCompanyId: string | null } | undefined;
    if (deps.membership) {
      const isAdmin = (body.roleNames ?? []).includes('ADMIN');
      const ids = await deps.membership.defaultsFor({ companyIds, isAdmin }, deps.pickOf ? await deps.pickOf(req) : null);
      companies = { companyIds: ids, primaryCompanyId: deps.membership.primaryFor(ids, primaryCompanyId) };
    }
    // 1.23.6: a temporary password (made here, or typed) is changed at the first sign-in and ends unused.
    const temporary = await temporaryPasswordFor({ password, generatePassword, inviteDays }, { setById: req.user!.id, setting: deps.invitationDays });
    // Department Management: a department given on New user must belong to one of their companies (or be shared).
    if (deps.checkDepartment && body.departmentId) await deps.checkDepartment(body.departmentId, companies?.companyIds ?? []);
    let created = await userService.createUser({ ...body, ...(temporary ? { password: temporary.password, temporary: temporary.mark } : {}), ...(companies ?? {}) });
    // Never log the password — only non-secret identifying fields.
    await logAudit(req, 'user.create', created.id, { email: body.email, username: body.username, jobTitle: created.jobTitle ?? null, roleNames: created.roles, ...(companies ?? {}), ...(sendWelcome !== undefined ? { welcomeEmail: sendWelcome } : {}) });
    if (temporary) {
      await logAudit(req, 'user.password.temporary', created.id, { generated: temporary.generated, expiresAt: temporary.mark.expiresAt.toISOString() });
      // A password made here goes back once, in this answer only (never stored, logged or emailed).
      return reply.status(201).send({ data: created, ...(temporary.generated ? { meta: { temporaryPassword: temporary.password } } : {}) });
    }
    if (ignoredPassword) await logAudit(req, IGNORED_PASSWORD_AUDIT.action, created.id, IGNORED_PASSWORD_AUDIT.newValue);
    if (!sendWelcome || !deps.welcome) return reply.status(201).send({ data: created });
    // The account stands whatever happens to the email: the answer is always 201 and says whether it went.
    let welcome: WelcomeOutcome;
    try {
      welcome = await deps.welcome.send(created.id, { onSent: auditWelcome(req, false), ...(inviteDays ? { days: inviteDays } : {}) });
    } catch {
      welcome = {
        userId: created.id,
        username: created.username,
        name: `${created.firstName} ${created.lastName}`.trim() || created.username,
        email: created.email,
        sent: false,
        reason: 'SERVER_ERROR',
        why: WELCOME_REFUSAL_WHY.SERVER_ERROR,
      };
    }
    if (welcome.sent && welcome.sentAt) created = { ...created, welcomeSentAt: new Date(welcome.sentAt) };
    return reply.status(201).send({ data: created, meta: { welcome, ...(ignoredPassword ? { ignoredPassword: true, message: ignoredPasswordMessage(welcome) } : {}) } });
  });

  const welcome = deps.welcome;
  if (welcome) {
    const lastBatch = new Map<string, number>();

    // "Send welcome emails": the chosen people (or everyone who has never signed in, chosen on the
    // page), each told apart in the answer. One send a minute per administrator, 100 people at most (it runs inside one request).
    app.post('/users/welcome-emails', adminOnly, async (req, reply) => {
      const { userIds, days } = welcomeBatchSchema.parse(req.body);
      if (!welcome.isConfigured()) throw new WelcomeEmailUnavailableError();
      const adminId = req.user!.id;
      const at = Date.now();
      if (at - (lastBatch.get(adminId) ?? -Infinity) < WELCOME_BATCH_GAP_MS) {
        return reply.status(429).send({ error: { code: 'TOO_SOON', message: 'Welcome emails were just sent. Wait a minute before sending more.' } });
      }
      lastBatch.set(adminId, at);
      const results = await welcome.sendMany(userIds, { onSent: auditWelcome(req, true), ...(days ? { days } : {}) });
      const sent = results.filter((r) => r.sent).length;
      return { data: { sent, notSent: results.length - sent, results } };
    });

    // "Send welcome email" for one person.
    app.post('/users/:id/welcome-email', adminOnly, async (req, reply) => {
      const { id } = req.params as { id: string };
      const { days } = welcomeOneSchema.parse(req.body ?? {});
      const out = await welcome.send(id, { onSent: auditWelcome(req, false), ...(days ? { days } : {}) });
      if (!out.sent) {
        const reason = out.reason ?? 'SERVER_ERROR';
        return reply.status(REFUSAL_STATUS[reason]).send({ error: { code: reason, message: `No welcome email was sent: ${out.why ?? WELCOME_REFUSAL_WHY[reason]}.` } });
      }
      return { data: out };
    });
  }

  app.put('/users/:id', adminOnly, async (req) => {
    const { id } = req.params as { id: string };
    const { companyIds, primaryCompanyId, departmentName, ...body } = updateSchema.parse(req.body);
    // Training Center: a department by name ('' or null: none) — it wins over a departmentId sent with it.
    // M19: a new name is made only after every other check passed (a refused save makes no department).
    let newDepartment: string | null = null;
    if (departmentName !== undefined) {
      const name = cleanDepartmentName(departmentName);
      if (name && !deps.departments) throw new ValidationError('Departments can’t be named here.', { field: 'departmentName' });
      const existing = name ? (await deps.departments!.list()).find((d) => d.name.toLowerCase() === name.toLowerCase()) : undefined;
      if (!name) body.departmentId = null;
      else if (existing) body.departmentId = existing.id;
      else {
        newDepartment = name;
        delete body.departmentId;
      }
    }
    // companies: a change to their companies (or roles) is checked first, so a refused one saves nothing.
    const membership = deps.membership;
    const companiesChange = companyIds !== undefined || primaryCompanyId !== undefined;
    if (membership && (companiesChange || body.roleNames !== undefined)) await membership.check(id, companyIds, primaryCompanyId, { roles: body.roleNames });
    const before = await userService.getUser(id);
    // Final review (20 Dec 2026): a typed name the server would refuse (a company's department, an inactive one) is
    // refused here, before anything is saved; the department itself is still made only after the save (M19).
    if (newDepartment) await deps.departments!.check?.(newDepartment);
    // Department Management: checked only when the department actually changes, so a department that no longer fits
    // (they left its company) never blocks their other edits.
    if (deps.checkDepartment && body.departmentId !== undefined && (body.departmentId ?? null) !== (before.departmentId ?? null)) {
      await deps.checkDepartment(body.departmentId ?? null, companyIds ?? (before.companies ?? []).map((c) => c.id));
    }
    let updated = await userService.updateUser(id, body, { id: req.user!.id, ip: req.ip ?? null });
    if (newDepartment) updated = await userService.updateUser(id, { departmentId: (await deps.departments!.findOrCreate(newDepartment)).id }, { id: req.user!.id, ip: req.ip ?? null });
    if (membership && companiesChange) {
      await membership.set(id, companyIds, primaryCompanyId, { id: req.user!.id, roles: req.user!.roles ?? [] }, req.ip ?? null);
      updated = await userService.getUser(id);
    }
    // 1.24.5: only what really changed, before → after (Manage account sends the whole form on every Save);
    // nothing changed (a Save that only changed the status, which has its own entry): no entry.
    const diff = await profileChanges(before, updated);
    if (diff) await logAudit(req, 'user.update', id, diff.newValue, diff.oldValue);
    return { data: updated };
  });

  // companies: User Management's bulk assign. Add companies to and take them from up to 200 people;
  // says who couldn't be changed and why (an employee keeps at least one company).
  const membership = deps.membership;
  if (membership) {
    app.post('/users/companies', adminOnly, async (req) => {
      const { userIds, addCompanyIds = [], removeCompanyIds = [] } = bulkCompaniesSchema.parse(req.body);
      const result = await membership.change(userIds, { add: addCompanyIds, remove: removeCompanyIds }, { id: req.user!.id, roles: req.user!.roles ?? [] });
      await logAudit(req, 'user.companies.bulk', null, { userIds: [...new Set(userIds)], addCompanyIds, removeCompanyIds, changed: result.changed, refused: result.refused.map((r) => r.userId) });
      return { data: result };
    });
  }

  // Admin-only: reset a user's password to a new value (never logs the password itself).
  // Also lifts any lockout and ends the user's sessions.
  // 1.23.6: always a temporary password — changed at the first sign-in, ends unused after the lifetime;
  // the invitation link stops (one way in). One made here (`generate`) goes back once, in this answer.
  app.post('/users/:id/password', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { password: typed, generate, days } = adminPasswordSchema.parse(req.body ?? {});
    if (id === req.user!.id) throw new HttpError('Change your own password in Settings → Security.', 'NOT_YOUR_OWN', 403);
    const temporary = (await temporaryPasswordFor({ password: typed, generatePassword: generate, inviteDays: days }, { setById: req.user!.id, setting: deps.invitationDays }))!;
    await userService.adminResetPassword(id, temporary.password, temporary.mark);
    await logAudit(req, 'user.password.reset', id, { temporary: true, generated: temporary.generated, expiresAt: temporary.mark.expiresAt.toISOString() });
    if (!temporary.generated) return reply.status(204).send();
    return { data: { temporaryPassword: temporary.password, expiresAt: temporary.mark.expiresAt.toISOString() } };
  });

  // 1.23.6 "Cancel invitation": for someone who has never signed in. Their link (and any unused temporary
  // password) stops; no way in works (link, Forgot password, emailed code) until a new invitation or a
  // temporary password.
  app.post('/users/:id/invitation/cancel', adminOnly, async (req) => {
    const { id } = req.params as { id: string };
    if (id === req.user!.id) throw new HttpError('You can’t cancel your own invitation.', 'NOT_YOUR_OWN', 403);
    const before = await userService.getUser(id);
    const updated = await userService.cancelInvitation(id);
    if (!before.invitationCancelledAt) await logAudit(req, 'user.invitation.cancelled', id, { email: before.email, username: before.username });
    return { data: updated };
  });

  // Admin-only: lift a lockout from too many failed sign-in attempts.
  app.post('/users/:id/unlock', adminOnly, async (req) => {
    const { id } = req.params as { id: string };
    const updated = await userService.unlockUser(id);
    await logAudit(req, 'user.unlock', id);
    return { data: updated };
  });

  app.patch('/users/:id/status', adminOnly, async (req) => {
    const { id } = req.params as { id: string };
    const { status, reason } = statusSchema.parse(req.body);
    const previous = (await userService.getUser(id)).status;
    const updated = await userService.setUserStatus(id, status);
    // 1.24.5: before → after.
    await logAudit(req, 'user.status', id, { status, ...(reason ? { reason } : {}) }, { status: previous });
    return { data: updated };
  });

  // Onboarding: "Send password reset" — a link valid 1 hour to the person's address. Their sessions stay
  // until they set the new password (then every sign-in ends). The link is never in the answer or a log.
  const adminReset = deps.adminPasswordReset;
  if (adminReset) {
    app.post('/users/:id/password-reset-email', adminOnly, async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!adminReset.isConfigured()) {
        throw new HttpError('Email isn’t set up on this server, so no reset link can be sent. Set a temporary password instead.', 'EMAIL_NOT_CONFIGURED', 503);
      }
      const out = await adminReset.sendForAdministrator(id);
      if (!out.sent) {
        const why = out.reason ?? 'DELIVERY_FAILED';
        return reply.status(RESET_REFUSAL_STATUS[why]).send({ error: { code: why, message: `No reset link was sent: ${out.why}.` } });
      }
      await logAudit(req, 'user.password.reset_sent', id, { to: out.email });
      return { data: out };
    });
  }

  // Onboarding: "Mark email as verified" — for when a code can't arrive (a wrong address, a mail outage).
  // Audited with who and why; never your own (another administrator vouches for you).
  const verification = deps.verification;
  if (verification) {
    app.post('/users/:id/email-verified', adminOnly, async (req) => {
      const { id } = req.params as { id: string };
      const { reason } = markVerifiedSchema.parse(req.body ?? {});
      if (id === req.user!.id) throw new HttpError('You can’t confirm your own email address. Ask another administrator.', 'NOT_YOUR_OWN', 403);
      await userService.getUser(id);
      await verification.confirm(id, 'administrator', { actorId: req.user!.id, ip: req.ip ?? null, reason });
      return { data: await userService.getUser(id) };
    });
  }

  // Onboarding: the forms' duplicate check while typing (the save still refuses a real duplicate).
  const identityLookup = deps.identityLookup;
  if (identityLookup) {
    app.post('/users/identity-check', adminOnly, async (req) => {
      const q = identitySchema.parse(req.body ?? {});
      return { data: await checkIdentity(identityLookup, q) };
    });
  }

  // Data policy (owner, 12 Dec 2026): "Remove personal data…" on Edit user — a deactivated account only, the person's
  // current email typed to confirm. Irreversible; the audit log keeps the new name only, never the old details.
  const remover = deps.personalDataRemover;
  if (remover) {
    app.post('/users/:id/personal-data/remove', adminOnly, async (req) => {
      const { id } = req.params as { id: string };
      const { confirmEmail } = z.object({ confirmEmail: z.string().trim().min(1).max(191) }).parse(req.body ?? {});
      const done = await remover.remove(id, confirmEmail);
      if (done.oldAvatarUrl) await dropPhoto(req, done.oldAvatarUrl, 'a removed person’s profile photo');
      await logAudit(req, 'user.personal-data.remove', id, { formerName: done.formerName });
      return { data: { formerName: done.formerName } };
    });
  }

  app.delete('/users/:id', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    await userService.deleteUser(id);
    await logAudit(req, 'user.delete', id);
    return reply.status(204).send();
  });
}
