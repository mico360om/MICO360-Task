import { departmentMisfit } from '../lib/department-filter';
import { PersonSmsSettings } from './settings/SmsSettings';
import { DesignationInput } from './profile-setup/DesignationInput';
import { PersonBirthday, usePersonBirthday } from './birthdays/BirthdayFields';
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { MANAGER_HINT, mayShowOwnProjectsOnly, ROLE_LABELS } from '../lib/roles';
import { ME_KEY } from '../lib/own-user';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { CLIENTS_KEY, clientAsUser, clientKey, clientsApi, isClientRoles, type ClientAccount } from '../api/clients';
import { departmentsApi, DEPARTMENTS_KEY } from '../api/departments';
import { usersApi, type ApiUser, type TemporaryPasswordStyle, type UserStatus } from '../api/users';
import { ApiError } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';
import { Button } from './ui/Button';
import { FieldLabel, fieldClass } from './ui/Field';
import { LoadError } from './ui/LoadError';
import { useDialog } from '../hooks/useDialog';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { ModalPortal } from './ui/ModalPortal';
import { dialogLayer, dialogPanel, useTwoColumns, type DialogSize } from './ui/dialog-size';
import { Avatar } from './ui/Avatar';
import { Badge } from './ui/Badge';
import { useMediaQuery } from '../lib/useMediaQuery';
import { CompanyChecklist } from './company/CompanyChecklist';
import { useCompanyChoices } from './company/company-admin';
import { Toggle } from './ui/Toggle';
import { SearchableSelect } from './ui/SearchableSelect';
import { MY_PROJECTS_WORDS } from './settings/MyProjectsSettings';
import { DATE_PREFS_KEY } from '../lib/useDatePrefs';
import { resetCompanyScopedQueries } from '../lib/company-scope';
import type { DatePreferences } from '../api/preferences';
import { ClientAccessEditor } from './clients/ClientAccessEditor';
import { grantsChanged, grantsOf, noModuleText, rowsFromAccount, rowsWithoutModule, type AccessRow } from './clients/client-access';
import { SignInSection } from './onboarding/SignInSection';
import { LifetimeSelect, StyleChoice, TemporaryPasswordReveal, useInvitationDays } from './onboarding/way-in';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { EmailTaken, UsernameTaken, useIdentityCheck } from './onboarding/identity';
import { statusChangeWords } from './onboarding/AccountStatusDialog';
import { RemovePersonalData } from './admin/RemovePersonalData';
import { EMAIL_CHANGE_NOTE, onboardingBadge } from '../lib/onboarding';
import { emailProblem, organisationProblem, phoneProblem, RULE_WORDS, sameEmail, usernameProblem } from '../lib/account-rules';
import { YourDevices } from './settings/YourDevices';
import { Link } from 'react-router-dom';
import { kpiLinkState } from '../lib/kpi-from';
import { SignInAsButton } from './impersonation/SignInAsButton';
import { isImpersonating } from '../lib/impersonation';
import { t, msg } from '../lib/i18n';
import { ruleText } from '../lib/account-rule-words';

export interface EditUserModalProps {
  user: ApiUser;
  onClose: () => void;
}

/** Said on the New password box when Save changes is pressed with a password typed but not reset. */

const ROLE_OPTIONS: { value: string; label: string; hint: string }[] = [
  { value: 'ADMIN', label: msg('Administrator'), hint: msg('Full access — manage users, settings and every project.') },
  // Manager role (10 Dec 2026): between Employee and Administrator, for their companies only.
  { value: 'MANAGER', label: msg('Manager'), hint: MANAGER_HINT },
  { value: 'EMPLOYEE', label: msg('Employee'), hint: msg('Works on assigned tasks and projects.') },
];

const SECTION = 'mb-1 text-[11px] font-bold uppercase tracking-wider text-ink-2';

/** The server's reason for a rejected change (e.g. "the last administrator can't be removed"), else our fallback. */
function reason(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message && !/^Request failed/.test(err.message)) return err.message;
  return fallback;
}

/** The profile was saved, the birthday wasn't (24 Dec 2026). */
class BirthdaySaveError extends Error {
  readonly inner: unknown;
  constructor(inner: unknown) {
    super('birthday save failed');
    this.inner = inner;
  }
}

/** Marks a failure of the second step (status change) after the profile update succeeded. */
class StatusChangeError extends Error {
  readonly inner: unknown;
  constructor(inner: unknown) {
    super('status change failed');
    this.inner = inner;
  }
}

/**
 * Admin dialog ("Manage account") to edit a user's profile, roles and status, and to reset their
 * password. On your own account the roles and status are read-only, so an admin can't demote or
 * deactivate themselves by mistake (the server also refuses to remove the last admin).
 * 1.23: a client account edits their details and project access instead (no companies, no staff
 * roles — staff stay staff and clients stay clients; a new account is made for the other kind).
 */
export function EditUserModal({ user, onClose }: EditUserModalProps) {
  return isClientRoles(user.roles) ? <ClientAccountDialog user={user} onClose={onClose} /> : <StaffAccountDialog user={user} onClose={onClose} />;
}

/**
 * The window every account shares: their picture, name, @username, role and status, Performance (staff), ✕ — and
 * the form its kind brings. 12 Dec 2026 (owner): a staff account's window is 'xwide'.
 */
function AccountDialog({ user, onClose, children, size = 'wide' }: { user: ApiUser; onClose: () => void; children: ReactNode; size?: DialogSize }) {
  const dialogRef = useDialog(onClose);
  const myId = useAuthStore((s) => s.user?.id);
  const name = `${user.firstName} ${user.lastName}`.trim() || user.username;
  const status = onboardingBadge(user);
  return (
    <ModalPortal>
      <div className={dialogLayer(size)}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={t('Edit {name}', { name: user.username })}
          className={`keyboard-flow-cramped card relative flex ${dialogPanel(size)} animate-scale-in flex-col overflow-hidden`}
        >
          <header className="flex flex-none items-start gap-3 border-b border-line px-4 py-3.5 sm:gap-4 sm:px-6">
            <span className="hidden flex-none sm:block">
              <Avatar name={name} src={user.avatarUrl ?? null} size="lg" decorative />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-2">{t('Manage account')}</p>
              <h2 dir="auto" className="font-display text-xl font-bold text-ink [overflow-wrap:anywhere]">{user.firstName} {user.lastName}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <span className="text-sm text-ink-2" dir="ltr">@{user.username}</span>
                {user.roles.map((r) => (
                  <Badge key={r} tone="brand">{ROLE_LABELS[r] ? t(ROLE_LABELS[r]) : r}</Badge>
                ))}
                <Badge tone={status.tone} dot>{status.label}</Badge>
                {/* 12 Dec 2026 (owner): their performance (staff only: a client account has none). */}
                {isClientRoles(user.roles) ? null : (
                  <Link
                    to={user.id === myId ? '/performance' : `/performance/${encodeURIComponent(user.id)}`}
                    state={user.id === myId ? undefined : kpiLinkState('/admin/users')}
                    aria-label={t('Performance of {name}', { name: user.username })}
                    className="inline-flex items-center gap-1 rounded-lg px-1 text-sm font-semibold text-brand hover:underline touch-wide:!min-h-11"
                  >
                    {t('Performance')}
                    <span aria-hidden="true" className="inline-block rtl:-scale-x-100">→</span>
                  </Link>
                )}
                {/* Sign in as (12 Dec 2026): see and do everything as this person for up to an hour; beside Performance. */}
                <SignInAsButton user={user} className="touch-wide:!min-h-11" />
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label={t('Close')} title={t('Close (Esc)')} className="grid h-10 w-10 flex-none place-items-center rounded-lg text-ink-2 transition-colors hover:bg-ground hover:text-ink touch-wide:!h-11 touch-wide:!w-11">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </header>
          {children}
        </div>
      </div>
    </ModalPortal>
  );
}

/**
 * Close and Save changes, in a footer that stays in view (above a phone's keyboard too). 12 Dec 2026: `dirty` says
 * there are unsaved changes; `saves` says what Save changes saves (a section with its own Save is left out).
 */
function DialogFooter({ onClose, saving = false, disabled = false, dirty, saves }: { onClose: () => void; saving?: boolean; disabled?: boolean; dirty?: boolean; saves?: string }) {
  return (
    <div className="flex flex-none flex-wrap items-center gap-2 border-t border-line px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:justify-end sm:px-6">
      {dirty !== undefined || saves ? (
        <div className="flex min-w-0 basis-full items-center gap-3 text-xs text-ink-2 sm:me-auto sm:basis-auto">
          <p role="status" className="flex items-center gap-1.5 font-semibold text-ink">
            {dirty ? (
              <>
                <span className="h-2 w-2 flex-none rounded-full bg-warning" aria-hidden="true" />
                {t('Unsaved changes')}</>
            ) : null}
          </p>
          {saves ? <p id="eu-saves" className="max-md:sr-only">{saves}</p> : null}
        </div>
      ) : null}
      <button type="button" onClick={onClose} className="!min-h-[44px] flex-1 rounded-xl border border-line px-4 text-sm font-semibold text-ink transition-colors hover:bg-ground sm:flex-none">
        {t('Close')}</button>
      <Button type="submit" shortcut="save" showShortcut disabled={disabled} loading={saving} aria-describedby={saves ? 'eu-saves' : undefined} className="!min-h-[44px] flex-[2] sm:min-w-[9.5rem] sm:flex-none">
        {saving ? t('Saving…') : t('Save changes')}
      </Button>
    </div>
  );
}

/**
 * The fields and form body: two columns from 1024px (`left` and `right`, then `below` across both), else
 * one, in `single` order.
 */
function AccountColumns({ left, right, below, single }: { left: ReactNode; right: ReactNode; below?: ReactNode; single: ReactNode }) {
  const twoColumns = useTwoColumns();
  return twoColumns ? (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-6">
        <div data-form-column="profile" className="flex min-w-0 flex-col gap-4">{left}</div>
        <div data-form-column="access" className="flex min-w-0 flex-col gap-4">{right}</div>
      </div>
      {below ? (
        <div data-form-row="access" className="min-w-0 border-t border-line pt-4">
          {below}
        </div>
      ) : null}
    </>
  ) : (
    <>{single}</>
  );
}

/** 12 Dec 2026 (owner, Manage account): three columns from 1280px, two from 768px (a tablet), else one. */
const THREE_COLUMNS_QUERY = '(min-width: 80em)';
const STAFF_TWO_COLUMNS_QUERY = '(min-width: 48em)';

/** A section of the staff form as a card (existing tokens); a section's own top rule is dropped inside it. */
function SectionCard({ children }: { children: ReactNode }) {
  return <div data-section-card className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-surface p-4 [&>section]:border-t-0 [&>section]:pt-0">{children}</div>;
}

/**
 * The staff form's sections in columns: `three` (wide screens), `two` (tablets) or `single` (phones), each in reading
 * order; `below` across the whole form, set apart (the danger zone).
 */
function StaffColumns({ three, two, single, below }: { three: [ReactNode, ReactNode, ReactNode]; two: [ReactNode, ReactNode]; single: ReactNode; below?: ReactNode }) {
  const wide = useMediaQuery(THREE_COLUMNS_QUERY);
  const tablet = useMediaQuery(STAFF_TWO_COLUMNS_QUERY);
  const names = ['profile', 'access', 'more'];
  const columns: ReactNode[] | null = wide ? three : tablet ? two : null;
  return (
    <>
      {columns ? (
        <div className={`grid items-start gap-4 ${wide ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)]' : 'grid-cols-[repeat(2,minmax(0,1fr))]'}`}>
          {columns.map((c, i) => (
            <div key={names[i]} data-form-column={names[i]} className="flex min-w-0 flex-col gap-4">
              {c}
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-4">{single}</div>
      )}
      {below ? (
        <div data-form-row="danger" className="mt-2 min-w-0 border-t-2 border-dashed border-danger/30 pt-4 [&>section]:border-t-0 [&>section]:pt-0">
          {below}
        </div>
      ) : null}
    </>
  );
}

interface NameValues {
  firstName: string;
  lastName: string;
  username: string;
  email: string;
}

/**
 * Profile: first and last name, username, email (and, for a client, `more`: organisation and phone).
 * Onboarding: the username rule under its box, a duplicate warning while typing (someone else's email or
 * username), and what an email change means for signing in.
 */
function ProfileFields({ values, onChange, firstRef, more, saved, userId, client = false }: { values: NameValues; onChange: (patch: Partial<NameValues>) => void; firstRef?: Ref<HTMLInputElement>; more?: ReactNode; saved: NameValues; userId: string; client?: boolean }) {
  const emailChanged = !!values.email.trim() && !sameEmail(values.email, saved.email);
  const usernameChanged = values.username.trim() !== saved.username;
  const found = useIdentityCheck({ ...(emailChanged ? { email: values.email } : {}), ...(usernameChanged ? { username: values.username } : {}), excludeId: userId, client });
  const usernameRule = usernameChanged && values.username.trim() ? usernameProblem(values.username) : null;
  const emailRule = emailChanged ? emailProblem(values.email) : null;
  const describe = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(' ') || undefined;
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className={SECTION}><h3>{t('Profile')}</h3></legend>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="eu-first" required>{t('First name')}</FieldLabel>
          <input id="eu-first" ref={firstRef} dir="auto" value={values.firstName} onChange={(e) => onChange({ firstName: e.target.value })} className={fieldClass(false)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="eu-last" required>{t('Last name')}</FieldLabel>
          <input id="eu-last" dir="auto" value={values.lastName} onChange={(e) => onChange({ lastName: e.target.value })} className={fieldClass(false)} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="eu-username" required>{t('Username')}</FieldLabel>
        <input id="eu-username" value={values.username} onChange={(e) => onChange({ username: e.target.value })} autoComplete="off" spellCheck={false} maxLength={191} aria-invalid={usernameRule || found?.username ? true : undefined} aria-describedby={describe('eu-username-hint', usernameRule && 'eu-username-error', found?.username && 'eu-username-taken')} className={fieldClass(!!usernameRule || !!found?.username)} />
        <p id="eu-username-hint" className="text-xs text-ink-2">{ruleText(RULE_WORDS.username)}</p>
        {usernameRule ? <p id="eu-username-error" className="text-xs text-danger">{ruleText(usernameRule)}</p> : null}
        <UsernameTaken id="eu-username-taken" match={found?.username ?? null} />
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="eu-email" required>{t('Email')}</FieldLabel>
        <input id="eu-email" type="email" value={values.email} onChange={(e) => onChange({ email: e.target.value })} autoComplete="off" spellCheck={false} maxLength={191} aria-invalid={emailRule || found?.email ? true : undefined} aria-describedby={describe(emailRule && 'eu-email-error', found?.email && 'eu-email-taken', emailChanged && 'eu-email-note')} className={fieldClass(!!emailRule || !!found?.email)} />
        {emailRule ? <p id="eu-email-error" className="text-xs text-danger">{ruleText(emailRule)}</p> : null}
        <EmailTaken id="eu-email-taken" match={found?.email ?? null} />
        {emailChanged && !emailRule && !found?.email ? <p id="eu-email-note" className="rounded-lg bg-info-soft px-3 py-2 text-xs text-info">{t(EMAIL_CHANGE_NOTE)}</p> : null}
      </div>
      {more}
    </fieldset>
  );
}

const missingName = (v: NameValues) => !v.firstName.trim() || !v.lastName.trim() || !v.username.trim() || !v.email.trim();

/**
 * 1.23.6 "Set a temporary password": made on the server (never typed here), shown once with Copy and
 * "New one", given to the person by the administrator themselves (never by email). It ends any invitation
 * link (one way in), unlocks a locked account, and must be changed at the person's first sign-in; unused,
 * it stops working after the lifetime. Your own account: change it in Settings instead.
 */
function usePasswordReset(person: { id: string; firstName: string; lastName: string; username: string }, invalidate: () => void, isSelf = false) {
  const [style, setStyle] = useState<TemporaryPasswordStyle>('words');
  const settingDays = useInvitationDays();
  const [chosenDays, setChosenDays] = useState<number | null>(null);
  const days = chosenDays ?? settingDays;
  const [made, setMade] = useState<{ password: string; expiresAt: string } | null>(null);
  const [pwNotice, setPwNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const timeZone = useCompanyTimeZone();

  const makeMut = useMutation({
    mutationFn: () => usersApi(apiClient).makeTemporaryPassword(person.id, style, days),
    onMutate: () => setPwNotice(null),
    onSuccess: (m) => {
      setMade({ password: m.temporaryPassword, expiresAt: m.expiresAt });
      invalidate(); // a temporary password also clears a sign-in lock and ends the invitation link
    },
    onError: (err) => setPwNotice({ text: reason(err, t('Couldn’t make a temporary password. Try again.')), error: true }),
  });

  const section = (
    <section aria-labelledby="eu-reset-title" className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 id="eu-reset-title" className={SECTION}>{t('Set a temporary password')}</h3>
      {isSelf ? (
        <p className="text-xs text-ink-2">{t('Change your own password in Settings → Security.')}</p>
      ) : (
        <>
          <p className="text-xs text-ink-2">
            {t('We make a strong password for you to give them yourself — never by email. It ends any invitation link, unlocks a locked account, and they choose their own at their first sign-in. (Send password reset above emails them a link instead.)')}</p>
          {pwNotice ? (
            <p role={pwNotice.error ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ${pwNotice.error ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'}`}>
              {pwNotice.text}
            </p>
          ) : null}
          {made ? (
            <TemporaryPasswordReveal
              idPrefix="eu-temp"
              password={made.password}
              personName={`${person.firstName} ${person.lastName}`.trim() || person.username}
              expiresAt={made.expiresAt}
              timeZone={timeZone}
              onNewOne={() => makeMut.mutate()}
              renewing={makeMut.isPending}
            />
          ) : (
            <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
              <StyleChoice name="eu-style" value={style} onChange={setStyle} disabled={makeMut.isPending} />
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-[10rem] flex-1 flex-col gap-1.5">
                  <FieldLabel htmlFor="eu-days">{t('Unused, it stops working after')}</FieldLabel>
                  <LifetimeSelect id="eu-days" value={days} onChange={setChosenDays} disabled={makeMut.isPending} />
                </div>
                <Button type="button" variant="secondary" onClick={() => makeMut.mutate()} loading={makeMut.isPending} className="touch-wide:!min-h-11">
                  {t('Make a temporary password')}</Button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
  // Nothing typed here any more: Save never has a password to hold back.
  const holdsSave = (): boolean => false;
  const form = null;
  return { section, form, holdsSave };
}

/**
 * Account status: Active, Inactive or Suspended. Onboarding: a change says what Save will do, and takes an
 * optional reason (kept in the audit log with it).
 */
function StatusField({ value, onChange, saved, reason, onReason, name, neverSignedIn }: { value: UserStatus; onChange: (s: UserStatus) => void; saved: UserStatus; reason: string; onReason: (r: string) => void; name: string; neverSignedIn: boolean }) {
  const changed = value !== saved;
  const words = changed ? statusChangeWords(name, value, { neverSignedIn }) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor="eu-status">{t('Account status')}</FieldLabel>
      <select id="eu-status" value={value} onChange={(e) => onChange(e.target.value as UserStatus)} aria-describedby={words ? 'eu-status-note' : undefined} className={fieldClass(false, 'disabled:opacity-60')}>
        <option value="ACTIVE">{t('Active')}</option>
        <option value="INACTIVE">{t('Inactive')}</option>
        <option value="SUSPENDED">{t('Suspended')}</option>
      </select>
      {words ? (
        <>
          <p id="eu-status-note" className={`rounded-lg px-3 py-2 text-xs ${value === 'ACTIVE' ? 'bg-info-soft text-info' : 'bg-warning-soft text-warning'}`}>
            {t('On save: {changes}', { changes: words.body.join(' ') })}
          </p>
          <label htmlFor="eu-status-reason" className="text-sm font-medium text-ink">
            {t('Reason')}<span className="font-normal text-ink-2"> {' '}{t('(optional, kept in the audit log)')}</span>
          </label>
          <textarea id="eu-status-reason" rows={2} maxLength={300} value={reason} onChange={(e) => onReason(e.target.value.slice(0, 300))} className={fieldClass(false)} />
        </>
      ) : null}
    </div>
  );
}

/** A staff account: profile, companies, roles and status, and the password. */
function StaffAccountDialog({ user, onClose }: EditUserModalProps) {
  const qc = useQueryClient();
  const meId = useAuthStore((s) => s.user?.id);
  const isSelf = user.id === meId;
  const [names, setNames] = useState<NameValues>({ firstName: user.firstName, lastName: user.lastName, username: user.username, email: user.email });
  const [status, setStatus] = useState<UserStatus>(user.status);
  const [statusReason, setStatusReason] = useState('');
  const [roles, setRoles] = useState<Set<string>>(new Set(user.roles));
  const [error, setError] = useState<string | null>(null);
  const savedNames: NameValues = { firstName: user.firstName, lastName: user.lastName, username: user.username, email: user.email };

  // Their companies and primary company (with two or more companies on the site, or on their record).
  // Sent only when changed: a name change never touches them.
  const savedCompanyIds = (user.companies ?? []).map((c) => c.id);
  const savedPrimary = user.primaryCompanyId && savedCompanyIds.includes(user.primaryCompanyId) ? user.primaryCompanyId : (savedCompanyIds[0] ?? null);
  const companyChoices = useCompanyChoices(savedCompanyIds.length);
  const [companyIds, setCompanyIds] = useState<string[]>(savedCompanyIds);
  const [primaryCompanyId, setPrimaryCompanyId] = useState<string | null>(savedPrimary);
  const companiesChanged =
    companyChoices.show &&
    (companyIds.length !== savedCompanyIds.length || companyIds.some((id) => !savedCompanyIds.includes(id)) || primaryCompanyId !== savedPrimary);

  // 1.22.3 "Show my projects only": an administrator's or a Manager's setting (Settings has the same switch for
  // your own). Shown while Administrator or Manager is ticked; sent only when changed, and only then.
  const savedMine = user.myProjectsOnly === true;
  const [mine, setMine] = useState(savedMine);
  const mineInForm = mayShowOwnProjectsOnly([...roles]);
  const mineChanged = mineInForm && mine !== savedMine;

  // Training Center: Reports to, Department and the Training manager permission — each sent only when changed.
  const training = useTrainingFields(user);
  // Their birthday: Save changes saves it with the rest (its own button still saves it alone).
  const birthday = usePersonBirthday(user.id);
  // … and closing the window with one typed asks first: it was lost without a word.
  const [askDiscard, setAskDiscard] = useState(false);
  const close = () => (birthday.dirty ? setAskDiscard(true) : onClose());

  // The header reads your own name and photo again too (you may have just edited yourself).
  // (Departments too: a department typed by name may have just been made.)
  const invalidate = () => Promise.all([qc.invalidateQueries({ queryKey: ['users'] }), qc.invalidateQueries({ queryKey: ME_KEY }), qc.invalidateQueries({ queryKey: DEPARTMENTS_KEY })]);
  const password = usePasswordReset(user, invalidate, isSelf);

  const saveMut = useMutation({
    mutationFn: async () => {
      await usersApi(apiClient).update(user.id, {
        firstName: names.firstName.trim(),
        lastName: names.lastName.trim(),
        username: names.username.trim(),
        email: names.email.trim(),
        // Your own roles are never sent, so they can't change from this dialog.
        ...(isSelf ? {} : { roleNames: [...roles] }),
        ...(companiesChanged ? { companyIds, primaryCompanyId } : {}),
        ...(mineChanged ? { myProjectsOnly: mine } : {}),
        ...training.patch,
      });
      if (birthday.dirty) {
        try {
          await birthday.form.saveNow();
        } catch (err) {
          throw new BirthdaySaveError(err);
        }
      }
      if (!isSelf && status !== user.status) {
        try {
          await usersApi(apiClient).setStatus(user.id, status, statusReason);
        } catch (err) {
          throw new StatusChangeError(err);
        }
      }
    },
    onSuccess: () => {
      invalidate();
      // Your own: Settings and the Projects page's tick read it again, and every list too (it changes
      // what they hold) — as turning it on or off in Settings does.
      if (isSelf && mineChanged) {
        qc.setQueryData<DatePreferences>(DATE_PREFS_KEY, (prev) => (prev ? { ...prev, myProjectsOnly: mine } : prev));
        void qc.invalidateQueries({ queryKey: DATE_PREFS_KEY });
        resetCompanyScopedQueries(qc);
      }
      onClose();
    },
    onError: (err) => {
      if (err instanceof BirthdaySaveError) {
        invalidate(); // the profile part was saved
        setError(`${t('Profile saved, but the birthday couldn’t be saved.')} ${reason(err.inner, '')}`.trim());
        return;
      }
      if (err instanceof StatusChangeError) {
        invalidate(); // the profile part was saved
        setError(`${t('Profile saved, but the status couldn’t be changed.')} ${reason(err.inner, '')}`.trim());
        return;
      }
      setError(reason(err, t('Couldn’t save. Check the details (email/username may already be in use).')));
    },
  });

  function toggleRole(value: string) {
    if (isSelf) return;
    setRoles((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.holdsSave()) return;
    if (missingName(names)) {
      setError(t('First name, last name, username and email are all required.'));
      return;
    }
    // Onboarding: the rules bite on what changes (an older username still saves).
    const nameProblem = (names.username.trim() !== user.username && usernameProblem(names.username)) || (!sameEmail(names.email, user.email) && emailProblem(names.email));
    if (nameProblem) {
      setError(ruleText(nameProblem));
      return;
    }
    if (!isSelf && roles.size === 0) {
      setError(t('Give the account at least one role.'));
      return;
    }
    const birthdayWrong = birthday.dirty ? birthday.form.check() : null;
    if (birthdayWrong) {
      setError(`${t('Birthday')}: ${birthdayWrong}`);
      return;
    }
    saveMut.mutate();
  }

  const profileFields = <ProfileFields values={names} onChange={(p) => setNames((v) => ({ ...v, ...p }))} saved={savedNames} userId={user.id} more={training.designation} />;
  const signIn = <SignInSection user={user} />;
  const companiesField = companyChoices.show ? (
    <CompanyChecklist
      companies={companyChoices.companies}
      value={companyIds}
      onChange={setCompanyIds}
      primaryId={primaryCompanyId}
      onPrimaryChange={setPrimaryCompanyId}
      idPrefix="eu-companies"
      variant="section"
      compact
    />
  ) : null;
  const accessFields = (
    <fieldset className="flex flex-col gap-3" disabled={isSelf} aria-describedby={isSelf ? 'eu-self-note' : undefined}>
      <legend className={SECTION}><h3>{t('Access')}</h3></legend>
      {isSelf ? (
        <p id="eu-self-note" className="rounded-lg bg-ground px-3 py-2 text-xs text-ink-2">
          {t('You can’t change your own roles or account status. Ask another administrator if they need to change.')}</p>
      ) : null}
      <StatusField value={status} onChange={setStatus} saved={user.status} reason={statusReason} onReason={setStatusReason} name={`${user.firstName} ${user.lastName}`.trim() || user.username} neverSignedIn={!user.lastLoginAt && !user.activatedAt} />
      <div role="group" aria-labelledby="eu-roles-label" className="flex flex-col gap-2">
        <span id="eu-roles-label" className="text-sm font-medium text-ink">{t('Roles & permissions')}</span>
        {/* 12 Dec 2026: compact cards, all three side by side when there is room (31rem), else one per row (never 2 + 1). */}
        <div data-role-cards className="grid grid-cols-[repeat(auto-fit,minmax(clamp(calc(33.333%_-_0.5rem),calc((31rem_-_100%)_*_999),100%),1fr))] gap-2">
        {ROLE_OPTIONS.map((r) => (
          <label key={r.value} className={`flex items-start gap-2.5 rounded-lg border p-2.5 transition-colors touch-wide:!min-h-11 ${roles.has(r.value) ? 'border-brand/40 bg-brand/[0.04]' : 'border-line'} ${isSelf ? 'opacity-60' : 'cursor-pointer hover:bg-ground'}`}>
            <input type="checkbox" aria-label={t(r.label)} checked={roles.has(r.value)} onChange={() => toggleRole(r.value)} className="mt-0.5 h-4 w-4 flex-none accent-brand" />
            <span>
              <span className="block text-sm font-medium text-ink">{t(r.label)}</span>
              <span className="block text-xs text-ink-2">{t(r.hint)}</span>
            </span>
          </label>
        ))}
        </div>
      </div>
    </fieldset>
  );

  // Outside Access: on your own account the roles are locked, this isn't (Settings has it too).
  const projectsField = mineInForm ? (
    <section aria-labelledby="eu-projects-title" className="flex flex-col gap-2">
      <h3 id="eu-projects-title" className={SECTION}>{t(MY_PROJECTS_WORDS.heading)}</h3>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-line p-2.5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t(MY_PROJECTS_WORDS.label)}</div>
          <div id="eu-my-projects-hint" className="text-xs text-ink-2">{isSelf ? t(MY_PROJECTS_WORDS.hint) : t(MY_PROJECTS_WORDS.hintTheirs)}</div>
        </div>
        <Toggle on={mine} onChange={() => setMine((v) => !v)} label={t(MY_PROJECTS_WORDS.label)} describedBy="eu-my-projects-hint" />
      </div>
    </section>
  ) : null;

  // 1.28: where the person is signed in, with Sign out (immediate, audit-logged).
  const devicesSection = (
    <section aria-labelledby="eu-devices-title" className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 id="eu-devices-title" className={SECTION}>{t('Devices')}</h3>
      <YourDevices person={{ id: user.id, name: `${user.firstName} ${user.lastName}`.trim() || user.username }} />
    </section>
  );

  // SMS alerts (11 Dec 2026): their mobile number and SMS for Super Urgent tasks (its own Save).
  const smsSection = (
    <section aria-labelledby="eu-sms-title" className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 id="eu-sms-title" className={SECTION}>{t('SMS')}</h3>
      <p className="text-xs text-ink-2">{t('Saved by its own Save button, not by Save changes.')}</p>
      <PersonSmsSettings userId={user.id} name={`${user.firstName} ${user.lastName}`.trim() || user.username} />
    </section>
  );

  // Birthdays (20 Dec 2026): day and month, the year optional (Save changes saves it too; telling colleagues is the person's choice).
  const birthdaySection = (
    <section aria-labelledby="eu-birthday-title" className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 id="eu-birthday-title" className={SECTION}>{t('Birthday')}</h3>
      <p className="text-xs text-ink-2">{t('Saved with Save changes, or on its own with Save birthday.')}</p>
      <PersonBirthday of={birthday} />
    </section>
  );

  // Data policy (12 Dec 2026): "Remove personal data…" for a deactivated former member of staff (never your own).
  // Sign in as: never while signed in as someone (the server refuses it too).
  const dangerSection = isSelf || isImpersonating() ? null : (
    <RemovePersonalData
      person={user}
      onDone={() => {
        void invalidate();
        onClose();
      }}
    />
  );

  // 12 Dec 2026 (owner: "improve the design and increase the width"): up to min(1280px, 94vw) and nearly the
  // screen's height; each section a card — three columns from 1280px (profile and sign-in; access, companies and
  // projects; password, SMS and training), two on a tablet, one on a phone; the danger zone last, set apart; Close
  // and Save in a footer that stays in view, saying when something is unsaved.
  const card = (node: ReactNode) => (node ? <SectionCard>{node}</SectionCard> : null);
  const [cProfile, cSignIn, cDevices, cAccess, cCompanies, cProjects, cPassword, cSms, cTraining, cBirthday] = [profileFields, signIn, devicesSection, accessFields, companiesField, projectsField, password.section, smsSection, training.section, birthdaySection].map(card);
  const savedRoles = new Set(user.roles);
  const dirty =
    (Object.keys(savedNames) as (keyof NameValues)[]).some((k) => names[k] !== savedNames[k]) ||
    (!isSelf && (status !== user.status || roles.size !== savedRoles.size || [...roles].some((r) => !savedRoles.has(r)))) ||
    !!companiesChanged ||
    mineChanged ||
    birthday.dirty ||
    Object.keys(training.patch).length > 0;
  return (
    <AccountDialog user={user} onClose={close} size="xwide">
      <form onSubmit={submit} className="keyboard-flow-body flex min-h-0 flex-1 flex-col">
        <div className="keyboard-flow-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          <StaffColumns
            three={[<>{cProfile}{cSignIn}{cDevices}</>, <>{cAccess}{cCompanies}{cProjects}{cBirthday}</>, <>{cPassword}{cSms}{cTraining}</>]}
            two={[<>{cProfile}{cSignIn}{cPassword}{cSms}{cDevices}</>, <>{cAccess}{cCompanies}{cProjects}{cTraining}{cBirthday}</>]}
            single={<>{cProfile}{cAccess}{cCompanies}{cProjects}{cSignIn}{cPassword}{cSms}{cTraining}{cBirthday}{cDevices}</>}
            below={dangerSection}
          />
        </div>
        <DialogFooter onClose={close} saving={saveMut.isPending} dirty={dirty} saves={t('Save changes saves everything except SMS (it has its own Save).')} />
      </form>
      {password.form}
      {askDiscard ? (
        <ConfirmDialog title={t('Discard your changes?')} confirmLabel={t('Discard')} keepLabel={t('Keep editing')} onConfirm={onClose} onClose={() => setAskDiscard(false)}>
          {t('The birthday you entered hasn’t been saved.')}
        </ConfirmDialog>
      ) : null}
    </AccountDialog>
  );
}

/** What the Training fields say (and the tests read). */
export const TRAINING_FIELD_WORDS = {
  reportsToHint: msg('Overdue mandatory training is escalated to this person; empty: the Training managers.'),
  departmentHint: msg('Shared departments and their companies’ own. “New shared department…” makes one by name.'),
  managerHint: msg('Can create, publish and assign training and see training reports — no other administrator powers.'),
  /** 1.24.0 Employee Appreciation. */
  appreciationHint: msg('Can send and schedule appreciations to people in their own companies, edit the templates and see the history — no other administrator powers.'),
} as const;

/**
 * Training Center on a staff account (R16; owner 4 and 15): "Reports to" (active staff, never themselves; overdue
 * mandatory training is escalated to them), "Department" (an existing one or a new name) and the Training manager
 * permission. `patch` holds only what changed.
 */
/** The Department picker's "New shared department…" choice (not a department id). */
const NEW_DEPARTMENT = '__new__';

function useTrainingFields(user: ApiUser) {
  const savedReportsTo = user.reportsToId ?? '';
  // Department Management (20 Dec 2026): picked by id among shared and their companies' departments.
  const savedDepartment = user.departmentId ?? '';
  const savedJobTitle = user.jobTitle ?? '';
  const [jobTitle, setJobTitle] = useState(savedJobTitle);
  const savedManager = user.trainingManager === true;
  const [reportsTo, setReportsTo] = useState(savedReportsTo);
  const [department, setDepartment] = useState(savedDepartment);
  // Final review (design §4): an administrator can still type a new name — sent by name, made shared on the server
  // (a name a company's department has, or an inactive one, is refused there in plain words).
  const [newDepartment, setNewDepartment] = useState('');
  const typedDepartment = department === NEW_DEPARTMENT ? newDepartment.replace(/\s+/g, ' ').trim() : '';
  const [manager, setManager] = useState(savedManager);
  // 1.24.0 Employee Appreciation: the Appreciation manager permission.
  const savedAppreciation = user.appreciationManager === true;
  const [appreciation, setAppreciation] = useState(savedAppreciation);
  const dirQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });
  const companyIds = (user.companies ?? []).map((c) => c.id).sort();
  const deptQ = useQuery({ queryKey: [...DEPARTMENTS_KEY, 'options', companyIds.join(',')], queryFn: () => departmentsApi(apiClient).options(companyIds) });
  const people = (Array.isArray(dirQ.data) ? dirQ.data : []).filter((p) => p.active !== false && p.id !== user.id);
  const options = [
    { value: '', label: t('No one') },
    ...people.map((p) => ({ value: p.id, label: `${p.firstName} ${p.lastName}`.trim() || p.username, hint: `@${p.username}` })),
    // Someone saved before who is no longer offered (made inactive): still named, so the box doesn't look empty.
    ...(savedReportsTo && dirQ.data && !people.some((p) => p.id === savedReportsTo) ? [{ value: savedReportsTo, label: t('Someone no longer active') }] : []),
  ];
  const departments = Array.isArray(deptQ.data) ? deptQ.data : [];
  const departmentOptions = [
    { value: '', label: t('No department') },
    ...departments.map((d) => ({ value: d.id, label: d.name, hint: d.companyName ?? t('Shared') })),
    // Their department when it is no longer offered (inactive, or not one of their companies'): still named.
    ...(savedDepartment && deptQ.data && !departments.some((d) => d.id === savedDepartment) ? [{ value: savedDepartment, label: user.departmentName ?? t('A department no longer offered'), hint: departmentMisfit(user.departmentCompanyId, user.companies?.map((c) => c.id)) ? t('Doesn’t fit this company') : t('No longer offered') }] : []),
    { value: NEW_DEPARTMENT, label: t('New shared department…') },
  ];
  const patch = {
    ...(reportsTo !== savedReportsTo ? { reportsToId: reportsTo || null } : {}),
    ...(department === NEW_DEPARTMENT ? (typedDepartment ? { departmentName: typedDepartment } : {}) : department !== savedDepartment ? { departmentId: department || null } : {}),
    ...(jobTitle.trim() !== savedJobTitle ? { jobTitle: jobTitle.trim() || null } : {}),
    ...(manager !== savedManager ? { trainingManager: manager } : {}),
    ...(appreciation !== savedAppreciation ? { appreciationManager: appreciation } : {}),
  };
  // Designation (owner, 21 Dec 2026): everyone should have one, so it is with their name. An empty one is said, and
  // never stops the save.
  const designation = (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor="eu-job-title" required>{t('Designation')}</FieldLabel>
      <DesignationInput id="eu-job-title" value={jobTitle} onChange={setJobTitle} companyIds={companyIds} describedBy={jobTitle.trim() ? undefined : 'eu-job-title-missing'} />
      {jobTitle.trim() ? null : (
        <p id="eu-job-title-missing" data-designation-missing className="text-xs font-medium text-warning">{t('Everyone needs a designation. Add one, or save without it for now.')}</p>
      )}
    </div>
  );
  const section = (
    <section aria-labelledby="eu-training-title" className="flex flex-col gap-3">
      <h3 id="eu-training-title" className={SECTION}>{t('Training')}</h3>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink" aria-hidden="true">{t('Reports to')}</span>
        <SearchableSelect size="lg" ariaLabel={t('Reports to')} describedBy="eu-reports-to-hint" options={options} value={reportsTo} onChange={setReportsTo} placeholder={t('No one')} />
        <p id="eu-reports-to-hint" className="text-xs text-ink-2">{t(TRAINING_FIELD_WORDS.reportsToHint)}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink" aria-hidden="true">{t('Department')}</span>
        <SearchableSelect size="lg" ariaLabel={t('Department')} describedBy="eu-department-hint" options={departmentOptions} value={department} onChange={setDepartment} placeholder={t('No department')} />
        {department === NEW_DEPARTMENT ? (
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="eu-new-department">{t('New department’s name')}</FieldLabel>
            <input id="eu-new-department" value={newDepartment} onChange={(e) => setNewDepartment(e.target.value)} maxLength={80} autoComplete="off" dir="auto" className={fieldClass(false)} />
          </div>
        ) : null}
        {department === savedDepartment && departmentMisfit(user.departmentCompanyId, user.companies?.map((c) => c.id)) ? (
          <p data-department-misfit className="text-xs font-medium text-warning">{t('Doesn’t fit this person’s companies. Choose another department, or keep it.')}</p>
        ) : null}
        <p id="eu-department-hint" className="text-xs text-ink-2">{t(TRAINING_FIELD_WORDS.departmentHint)}</p>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-line p-2.5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t('Training manager')}</div>
          <div id="eu-training-manager-hint" className="text-xs text-ink-2">{t(TRAINING_FIELD_WORDS.managerHint)}</div>
        </div>
        <Toggle on={manager} onChange={() => setManager((v) => !v)} label={t('Training manager')} describedBy="eu-training-manager-hint" />
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-line p-2.5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t('Appreciation manager')}</div>
          <div id="eu-appreciation-manager-hint" className="text-xs text-ink-2">{t(TRAINING_FIELD_WORDS.appreciationHint)}</div>
        </div>
        <Toggle on={appreciation} onChange={() => setAppreciation((v) => !v)} label={t('Appreciation manager')} describedBy="eu-appreciation-manager-hint" />
      </div>
    </section>
  );
  return { section, designation, patch };
}

/** A client account: loads their details and project access (GET /clients/:id), then the form. */
function ClientAccountDialog({ user, onClose }: EditUserModalProps) {
  // 1.34.1 (review 7 Dec 2026, row 8): always load afresh, and fill the form only from this opening's answer. A copy
  // kept from an earlier opening could hold an old status or project access, and Save would put it back.
  const q = useQuery({ queryKey: clientKey(user.id), queryFn: () => clientsApi(apiClient).get(user.id), refetchOnMount: 'always' });
  const fresh = q.isFetchedAfterMount && !q.isError ? q.data : undefined;
  return (
    <AccountDialog user={user} onClose={onClose}>
      {fresh ? (
        <ClientAccountForm key={fresh.id} client={fresh} onClose={onClose} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 px-4 py-4 sm:px-6 sm:py-5">
            {q.isError ? <LoadError what={t('this client')} onRetry={() => void q.refetch()} /> : <p className="text-sm text-ink-2" role="status">{t('Loading…')}</p>}
          </div>
          {/* The footer as it will be; Save waits for the client. */}
          <form onSubmit={(e) => e.preventDefault()}>
            <DialogFooter onClose={onClose} disabled />
          </form>
        </div>
      )}
    </AccountDialog>
  );
}

function ClientAccountForm({ client, onClose }: { client: ClientAccount; onClose: () => void }) {
  const qc = useQueryClient();
  const [names, setNames] = useState<NameValues>({ firstName: client.firstName, lastName: client.lastName, username: client.username, email: client.email });
  const [organisation, setOrganisation] = useState(client.organisation ?? '');
  const [phone, setPhone] = useState(client.phone ?? '');
  const [status, setStatus] = useState<UserStatus>(client.status);
  const [statusReason, setStatusReason] = useState('');
  const savedNames: NameValues = { firstName: client.firstName, lastName: client.lastName, username: client.username, email: client.email };
  const saved = rowsFromAccount(client.projects);
  const [access, setAccess] = useState<AccessRow[]>(saved);
  // After a save attempt: a project with no module is marked in the editor.
  const [accessChecked, setAccessChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstRef = useRef<HTMLInputElement>(null);
  // The fields have just arrived: start on the first one, as a dialog does.
  useEffect(() => firstRef.current?.focus(), []);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['users'] });
    void qc.invalidateQueries({ queryKey: CLIENTS_KEY });
  };
  const password = usePasswordReset(client, invalidate);

  const saveMut = useMutation({
    mutationFn: async () => {
      await clientsApi(apiClient).update(client.id, {
        firstName: names.firstName.trim(),
        lastName: names.lastName.trim(),
        username: names.username.trim(),
        email: names.email.trim(),
        organisation: organisation.trim() || null,
        phone: phone.trim() || null,
        // Sent only when changed (exactly these projects): a name change never touches them.
        ...(grantsChanged(saved, access) ? { projects: grantsOf(access) } : {}),
      });
      if (status !== client.status) {
        try {
          await usersApi(apiClient).setStatus(client.id, status, statusReason);
        } catch (err) {
          throw new StatusChangeError(err);
        }
      }
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (err) => {
      if (err instanceof StatusChangeError) {
        invalidate(); // the details were saved
        setError(`${t('Details saved, but the status couldn’t be changed.')} ${reason(err.inner, '')}`.trim());
        return;
      }
      setError(reason(err, t('Couldn’t save. Check the details (email/username may already be in use).')));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.holdsSave()) return;
    if (missingName(names)) {
      setError(t('First name, last name, username and email are all required.'));
      return;
    }
    // Onboarding: the rules bite on what changes (an older phone still saves; a set organisation stays set).
    const detailProblem =
      (names.username.trim() !== client.username && usernameProblem(names.username)) ||
      (!sameEmail(names.email, client.email) && emailProblem(names.email)) ||
      ((phone.trim() || null) !== client.phone && phoneProblem(phone)) ||
      ((organisation.trim() || null) !== client.organisation && organisationProblem(organisation, client.organisation !== null));
    if (detailProblem) {
      setError(ruleText(detailProblem));
      return;
    }
    setAccessChecked(true);
    const missing = rowsWithoutModule(access);
    if (missing.length > 0) {
      setError(noModuleText(missing));
      return;
    }
    saveMut.mutate();
  }

  const profileFields = (
    <ProfileFields
      values={names}
      onChange={(p) => setNames((v) => ({ ...v, ...p }))}
      saved={savedNames}
      userId={client.id}
      client
      firstRef={firstRef}
      more={
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="eu-organisation" required={client.organisation !== null}>
              {t('Organisation')}{client.organisation === null ? <span className="font-normal text-ink-2"> {' '}{t('(optional)')}</span> : null}
            </FieldLabel>
            <input id="eu-organisation" dir="auto" value={organisation} onChange={(e) => setOrganisation(e.target.value)} maxLength={160} autoComplete="organization" aria-describedby="eu-organisation-hint" className={fieldClass(false)} />
            <p id="eu-organisation-hint" className="text-xs text-ink-2">{ruleText(RULE_WORDS.organisation)}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="eu-phone">
              {t('Phone')}<span className="font-normal text-ink-2"> {' '}{t('(optional)')}</span>
            </FieldLabel>
            <input id="eu-phone" type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} autoComplete="tel" aria-describedby="eu-phone-hint" className={fieldClass(false)} />
            <p id="eu-phone-hint" className="text-xs text-ink-2">{ruleText(RULE_WORDS.phone)}</p>
          </div>
        </div>
      }
    />
  );
  // 1.23.7 The permission matrix, with "Preview as client": their saved account, the details as typed and the
  // matrix on screen (nothing is saved first).
  const accessField = (
    <ClientAccessEditor
      value={access}
      onChange={setAccess}
      idPrefix="eu-access"
      showErrors={accessChecked}
      variant="section"
      preview={{ clientId: client.id, firstName: names.firstName.trim(), lastName: names.lastName.trim(), organisation: organisation.trim() || null, email: names.email.trim() }}
    />
  );
  const accountFields = (
    <fieldset className="flex flex-col gap-3">
      <legend className={SECTION}>{t('Account')}</legend>
      <p className="rounded-lg bg-ground px-3 py-2 text-xs text-ink-2">
        {t('Client account: they sign in to the Client portal only. To make them staff, make a new account.')}</p>
      <StatusField value={status} onChange={setStatus} saved={client.status} reason={statusReason} onReason={setStatusReason} name={`${client.firstName} ${client.lastName}`.trim() || client.username} neverSignedIn={!client.lastLoginAt && !client.activatedAt} />
    </fieldset>
  );
  const signIn = <SignInSection user={clientAsUser(client)} />;

  return (
    <>
      <form onSubmit={submit} className="keyboard-flow-body flex min-h-0 flex-1 flex-col">
        <div className="keyboard-flow-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          {/* 1.23.7: from 1024px the permission matrix takes the whole width, below the two columns. */}
          <AccountColumns
            left={<>{profileFields}{password.section}</>}
            right={<>{accountFields}{signIn}</>}
            below={accessField}
            single={<>{profileFields}{accessField}{accountFields}{signIn}{password.section}</>}
          />
        </div>
        <DialogFooter onClose={onClose} saving={saveMut.isPending} />
      </form>
      {password.form}
    </>
  );
}
