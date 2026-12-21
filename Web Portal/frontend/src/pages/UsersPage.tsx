import { useEffect, useRef, useState } from 'react';
import { DepartmentFilter, useDepartmentFilter } from '../components/departments/DepartmentFilter';
import { departmentMisfit, personMatches } from '../lib/department-filter';

/** Design "keep it, and flag it": their department belongs to a company they are no longer in. */
const misfitNote = (u: { departmentCompanyId?: string | null; companies?: Array<{ id: string }> }) =>
  departmentMisfit(u.departmentCompanyId, u.companies?.map((c) => c.id)) ? (
    <span data-department-misfit className="ms-1.5 font-medium text-warning"><span aria-hidden="true">· </span><span>{t('Doesn’t fit this company')}</span></span>
  ) : null;
import { ROLE_LABELS } from '../lib/roles';
import { kpiLinkState } from '../lib/kpi-from';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { CreateUserModal } from '../components/CreateUserModal';
import { EditUserModal } from '../components/EditUserModal';
import { SignInAsButton } from '../components/impersonation/SignInAsButton';
import { apiClient } from '../api/client';
import { configApi } from '../api/config';
import { usersApi, type ApiUser, type CreatedUser, type UserStatus } from '../api/users';
import { CLIENTS_KEY, clientAsUser, clientsApi, isClientRoles } from '../api/clients';
import { Badge } from '../components/ui/Badge';
import { ApiError } from '../lib/api-client';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import {
  MAX_WELCOME_BATCH,
  SIGN_OUT_NOTE,
  leftOutText,
  namesText,
  signInText,
  sortBySignIn,
  welcomeBatchSummary,
  welcomeBlockedReason,
  welcomeCandidates,
  welcomeConfirmTitle,
  type SignInSort,
} from '../lib/user-sign-in';
import { inviteConfirmTitle, invitationLabel, invitationSentText, RESET_LINK_NOTE } from '../lib/user-sign-in';
import { useAuthStore } from '../stores/auth-store';
import { useShortcut } from '../components/shortcuts/ShortcutProvider';
import { useNewFromAddress } from '../lib/useNewFromAddress';
import { useMediaQuery } from '../lib/useMediaQuery';
import { BulkCompanyDialog } from '../components/company/BulkCompanyDialog';
import { peopleChangeText, useCompanyChoices } from '../components/company/company-admin';
import { useMyCompanies } from '../hooks/useMyCompanies';
import { DENSE_TEXT } from '../lib/density-tokens';
import { OnboardingStatusCell } from '../components/onboarding/OnboardingCells';
import { AccountStatusDialog } from '../components/onboarding/AccountStatusDialog';
import { EMAIL_OFF_BANNER, invitedText, matchesStatusFilter, NO_ONE_WITH_STATUS, ONBOARDING_FILTERS, type StatusFilter } from '../lib/onboarding';
import { t, plural, msg, currentLang } from '../lib/i18n';
import { DETAIL_WORDS, knownDetails } from '../lib/profile-setup';
import { PROFILE_DETAILS, type ProfileDetail } from '../api/profile-setup';

/** The server's reason for a rejected change (e.g. "the last administrator can't be removed"), else our fallback. */
function reason(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message && !/^Request failed/.test(err.message)) return err.message;
  return fallback;
}

/** The server's words for a welcome email (invitation) or reset link it didn't send (refused, too soon, email not set up, not delivered). */
const WELCOME_CODES = new Set(['NOT_FOUND', 'ACCOUNT_INACTIVE', 'ACCOUNT_SUSPENDED', 'ACCOUNT_LOCKED', 'NO_EMAIL', 'EMAIL_BLOCKED', 'TOO_SOON', 'DELIVERY_FAILED', 'SERVER_ERROR', 'EMAIL_NOT_CONFIGURED']);
function welcomeFailure(err: unknown): string {
  if (err instanceof ApiError && WELCOME_CODES.has(err.code ?? '') && err.message) return err.message;
  return reason(err, t('Couldn’t send the welcome email. Try again.'));
}

/** What the page says once a new account is made: whether its welcome email went, and why not. */
function createdNotice({ user, welcome }: CreatedUser): Notice {
  const name = user.username;
  // 1.23.6: a temporary password (shown once in the form): they choose their own at the first sign-in.
  if (user.mustChangePassword) return { text: name ? t('{name}’s account is ready. They choose their own password at their first sign-in.', { name }) : t('The account is ready. They choose their own password at their first sign-in.') };
  if (!welcome) return { text: name ? t('{name}’s account is ready.', { name }) : t('The account is ready.') };
  if (welcome.sent) {
    const email = welcome.email ?? user.email;
    return { text: name ? t('{name}’s account is ready. Welcome email sent to {email}.', { name, email }) : t('The account is ready. Welcome email sent to {email}.', { email }) };
  }
  const why = welcome.why ?? t('it couldn’t be sent');
  return { text: name ? t('{name}’s account is ready, but the welcome email wasn’t sent: {why}.', { name, why }) : t('The account is ready, but the welcome email wasn’t sent: {why}.', { why }), error: true };
}

interface Notice {
  text: string;
  /** The people a bulk send didn't reach, each with why (keyed by person and place: two may read alike). */
  items?: { key: string; text: string }[];
  /** More of the same, folded under "Show all" (a bulk company change's other refusals). */
  more?: { key: string; text: string }[];
  error?: boolean;
}

/** A person's companies (A–Z, as the server lists them), their primary and archived ones marked; "No company" when none. */
function CompanyNames({ user, archived }: { user: ApiUser; archived: ReadonlySet<string> }) {
  const companies = user.companies ?? [];
  // 1.23: a client account never belongs to a company.
  if (companies.length === 0 && isClientRoles(user.roles)) return <span className="text-ink-3">{t('None (client)')}</span>;
  if (companies.length === 0) return <span className="text-ink-3">{t('No company')}</span>;
  return (
    <ul aria-label={t('Companies')} className="flex flex-wrap gap-1">
      {companies.map((c) => {
        const primary = c.id === user.primaryCompanyId;
        const marks = primary && archived.has(c.id) ? t('primary, archived') : primary ? t('primary') : archived.has(c.id) ? t('archived') : '';
        return (
          <li key={c.id} title={primary ? t('Primary company: their emails use its logo and name') : undefined} className={`rounded-md px-1.5 py-0.5 text-xs ${primary ? 'bg-brand/10 font-semibold text-brand' : 'bg-ground text-ink-2'}`}>
            <bdi>{c.name}</bdi>
            {marks ? <span className="font-normal"> {t('({marks})', { marks })}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

const NOT_SET_UP_ID = 'users-email-not-set-up';

/** "No one is in Contoso." — one sentence, the company's name in its place (Arabic word order differs). */
function NoOneIn({ name }: { name: string }) {
  const [before = '', after = ''] = t('No one is in {company}.').split('{company}');
  return (
    <>
      {before}
      <bdi>{name}</bdi>
      {after}
    </>
  );
}

/** The Role filter (1.23): everyone, or the people with one role. */
type RoleFilter = '' | 'ADMIN' | 'MANAGER' | 'EMPLOYEE' | 'CLIENT';
const ROLE_FILTERS: { value: RoleFilter; label: string }[] = [
  { value: '', label: msg('All roles') },
  { value: 'ADMIN', label: msg('Administrator') },
  // Manager role (10 Dec 2026).
  { value: 'MANAGER', label: msg('Manager') },
  { value: 'EMPLOYEE', label: msg('Employee') },
  { value: 'CLIENT', label: msg('Client') },
];
const NO_ONE_WITH_ROLE: Record<Exclude<RoleFilter, ''>, string> = {
  ADMIN: msg('No one is an administrator.'),
  MANAGER: msg('No one is a manager. Give someone the Manager role in Edit user.'),
  EMPLOYEE: msg('No one is an employee.'),
  CLIENT: msg('No client accounts yet. Make one with New user and Role “Client”.'),
};
/** The Profile filter (owner, 21 Dec 2026): complete, something missing, or one missing detail. */
type ProfileFilter = '' | 'complete' | 'missing' | ProfileDetail;
const matchesProfile = (u: ApiUser, f: ProfileFilter): boolean => {
  if (!f) return true;
  // Never asked (clients, inactive people) or an older server: in neither list.
  if (!u.profileMissing) return false;
  if (f === 'complete') return u.profileMissing.length === 0;
  return f === 'missing' ? u.profileMissing.length > 0 : u.profileMissing.includes(f);
};
/** Said by the company bulk buttons (1.23): clients never belong to a company. */
const CLIENTS_NO_COMPANY = msg('Clients don’t belong to companies');
const clientsLeftOut = (n: number) => plural(n, { one: '{count} client left out: clients don’t belong to companies.', other: '{count} clients left out: clients don’t belong to companies.' });
const fullName = (u: ApiUser) => `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.username;

/** A key: the row's "Send password reset" below sm, where the words would widen the row. */
const KeyIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="sm:hidden">
    <circle cx="8" cy="15" r="4" />
    <path d="m10.8 12.2 9.2-9.2M17 6l3 3M14.5 8.5l2 2" />
  </svg>
);

/** An envelope: the row's "Resend invitation" on a phone, where the words would widen the row. */
const EnvelopeIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="sm:hidden">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
  </svg>
);

/** A tick box's finger-sized target on a touch screen: its label, 44px, in the cell's padding (the box stays 16px). */
const TICK_TARGET = 'grid cursor-pointer place-items-center touch-wide:-m-2.5 touch-wide:h-11 touch-wide:w-11';
/** Below 768px (the md width, in em as the layout's widths are): one card per person instead of the table. */
const PHONE_QUERY = '(max-width: 47.9375em)';
/** On a card, each control is finger-sized on a touch screen (in the table they sit in a tight row). */
const CARD_TOUCH = 'touch-wide:!min-h-11';
/**
 * Below xl (1280px) the table is wider than the page: the tick box and the name stay put while the
 * rest scrolls. With the Companies column (two or more companies) it is wider still, so up to 2xl (1536px).
 */
const STICKY = {
  xl: { tick: 'max-xl:sticky max-xl:z-[1] max-xl:bg-surface max-xl:start-0', name: 'max-xl:sticky max-xl:z-[1] max-xl:bg-surface max-xl:border-e max-xl:border-line', afterTick: 'max-xl:start-10', first: 'max-xl:start-0', hint: 'xl:hidden' },
  '2xl': { tick: 'max-2xl:sticky max-2xl:z-[1] max-2xl:bg-surface max-2xl:start-0', name: 'max-2xl:sticky max-2xl:z-[1] max-2xl:bg-surface max-2xl:border-e max-2xl:border-line', afterTick: 'max-2xl:start-10', first: 'max-2xl:start-0', hint: '2xl:hidden' },
} as const;

export function UsersPage() {
  const qc = useQueryClient();
  const meId = useAuthStore((s) => s.user?.id);
  const [creating, setCreating] = useState(false);
  useShortcut('new', () => setCreating(true));
  // /admin/users?new=1 (the first steps' "Add your team") opens the New user form on arrival.
  useNewFromAddress(() => setCreating(true));
  const [editing, setEditing] = useState<ApiUser | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Companies (two or more on the site): a Companies column, a filter that starts at the picked company
  // (the choice isn't remembered; a new pick starts it again), and bulk add / remove.
  const { pick } = useMyCompanies();
  const companyChoices = useCompanyChoices();
  const multi = companyChoices.show;
  const archivedIds = new Set(companyChoices.companies.filter((c) => c.status === 'ARCHIVED').map((c) => c.id));
  const [companyChoice, setCompanyChoice] = useState<{ pick: string | null; value: string }>({ pick, value: pick ?? '' });
  // Only with the filter on screen (two or more companies): a pick from before can't narrow the list unseen.
  // Department Management: the Department filter (remembered on this device).
  const dept = useDepartmentFilter('users');
  const companyFilter = !multi ? '' : companyChoice.pick === pick ? companyChoice.value : (pick ?? '');
  const [bulk, setBulk] = useState<'add' | 'remove' | null>(null);
  const q = useQuery({
    queryKey: ['users', companyFilter || 'all'],
    queryFn: () => usersApi(apiClient).list(companyFilter ? { companyId: companyFilter } : undefined),
  });
  const phone = useMediaQuery(PHONE_QUERY);
  const users = Array.isArray(q.data) ? q.data : [];
  // 1.23.6: /admin/users?open=<id> (a client account found by search) opens that person's Manage account
  // — a client account from the clients list when a company filter leaves it out — then leaves the address.
  const [params, setParams] = useSearchParams();
  const openId = params.get('open');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!openId || !q.isSuccess) return;
    const shown = users.find((u) => u.id === openId);
    if (shown) setEditing(shown);
    else
      void clientsApi(apiClient)
        .list()
        .then((list) => (Array.isArray(list) ? list.find((c) => c.id === openId) : undefined))
        .then((c) => {
          if (c && mounted.current) setEditing(clientAsUser(c));
        })
        .catch(() => undefined);
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('open');
        return next;
      },
      { replace: true },
    );
  }, [openId, q.isSuccess]);
  // 1.23: client accounts' organisations (the people list doesn't carry them), once any client is listed.
  const anyClient = users.some((u) => isClientRoles(u.roles));
  const clientsQ = useQuery({ queryKey: CLIENTS_KEY, queryFn: () => clientsApi(apiClient).list(), enabled: anyClient });
  const organisationOf = new Map((Array.isArray(clientsQ.data) ? clientsQ.data : []).map((c) => [c.id, c.organisation]));
  const lockedCount = users.filter((u) => u.locked).length;
  const timeZone = useCompanyTimeZone();
  // Welcome emails need email set up on the server (until /config answers, they're offered).
  const configQ = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false });
  const emailEnabled = (configQ.data as { emailEnabled?: unknown } | undefined)?.emailEnabled !== false;
  // Tick boxes: for welcome emails (email set up) and, with two or more companies, for bulk assign.
  const selectable = emailEnabled || multi;
  const sticky = STICKY[multi ? '2xl' : 'xl'];
  const nameCell = `${sticky.name} ${selectable ? sticky.afterTick : sticky.first}`;

  // Show / Sort: everyone or only the people who have never signed in; the list's order or by last sign-in.
  const [show, setShow] = useState<'all' | 'never'>('all');
  const [sort, setSort] = useState<SignInSort>('newest');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('');
  // Onboarding: the status filter (Invited / Invite expired / Active / Locked / Deactivated).
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [profileFilter, setProfileFilter] = useState<ProfileFilter>('');
  const withRole = (roleFilter ? users.filter((u) => u.roles.includes(roleFilter)) : users).filter((u) => matchesStatusFilter(u, statusFilter) && matchesProfile(u, profileFilter) && personMatches(dept.value, u.departmentId));
  const shown = sortBySignIn(show === 'never' ? withRole.filter((u) => !u.lastLoginAt) : withRole, sort);

  // People picked for "Send welcome emails" (kept in the list's own order when sent).
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirmingBatch, setConfirmingBatch] = useState(false);
  // How many "Everyone who has never signed in" left out (sent one in the last 7 days); null once the
  // selection is changed by hand.
  const [leftOut, setLeftOut] = useState<number | null>(null);
  const [confirmingOne, setConfirmingOne] = useState<ApiUser | null>(null);
  // Onboarding: "Send password reset" and a status change, each asked first.
  const [resetting, setResetting] = useState<ApiUser | null>(null);
  const [statusChange, setStatusChange] = useState<{ user: ApiUser; to: UserStatus } | null>(null);
  const chosen = users.filter((u) => selected.has(u.id));
  // Company changes are for staff: the clients ticked are left out (and said so).
  const chosenStaff = chosen.filter((u) => !isClientRoles(u.roles));
  const chosenClients = chosen.length - chosenStaff.length;
  const candidates = welcomeCandidates(users, new Date());
  const allShownSelected = shown.length > 0 && shown.every((u) => selected.has(u.id));
  const pickNeverSignedIn = () => {
    setSelected(new Set(candidates.pick.map((u) => u.id)));
    setLeftOut(candidates.leftOut);
  };
  const clearSelection = () => {
    setSelected(new Set());
    setLeftOut(null);
  };
  const toggle = (id: string) => {
    setLeftOut(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleShown = () => {
    setLeftOut(null);
    setSelected((prev) => {
      const next = new Set(prev);
      for (const u of shown) {
        if (allShownSelected) next.delete(u.id);
        else next.add(u.id);
      }
      return next;
    });
  };

  const welcomeOneMut = useMutation({
    mutationFn: (u: ApiUser) => usersApi(apiClient).sendWelcome(u.id),
    onSuccess: (out, u) => {
      setConfirmingOne(null);
      setNotice({ text: invitationSentText(u, out.email ?? u.email) });
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
  });
  const resetMut = useMutation({
    mutationFn: (u: ApiUser) => usersApi(apiClient).sendPasswordReset(u.id),
    onSuccess: (out, u) => {
      setResetting(null);
      setNotice({ text: t('Password reset link sent to {name} ({email}).', { name: u.username, email: out.email ?? u.email }) });
    },
  });
  const welcomeBatchMut = useMutation({
    mutationFn: (ids: string[]) => usersApi(apiClient).sendWelcomes(ids),
    onSuccess: (r) => {
      setConfirmingBatch(false);
      clearSelection();
      const missed = r.results
        .map((x, i) => ({ x, i }))
        .filter(({ x }) => !x.sent)
        .map(({ x, i }) => ({ key: `${x.userId}-${i}`, text: t('{name}: {why}', { name: x.username ?? x.name ?? t('Someone'), why: x.why ?? t('not sent') }) }));
      setNotice({ text: welcomeBatchSummary(r), ...(missed.length ? { items: missed } : {}), error: r.sent === 0 && r.notSent > 0 });
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
  });

  const statusMut = useMutation({
    mutationFn: ({ id, status, why }: { id: string; status: UserStatus; why?: string }) => usersApi(apiClient).setStatus(id, status, why),
    onSuccess: (_r, { status }) => {
      const u = statusChange?.user;
      setStatusChange(null);
      setNotice(u ? { text: status === 'ACTIVE' ? t('{name} can sign in again.', { name: u.username }) : t('{name} can’t sign in now.', { name: u.username }) } : null);
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => usersApi(apiClient).remove(id),
    onSuccess: () => {
      setConfirmId(null);
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
  });
  const unlockMut = useMutation({
    mutationFn: (u: ApiUser) => usersApi(apiClient).unlock(u.id),
    onSuccess: (_r, u) => {
      setNotice({ text: t('{name} can sign in again.', { name: u.username }) });
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err, u) => setNotice({ text: reason(err, t('Couldn’t unlock {name}.', { name: u.username })), error: true }),
  });

  // Onboarding: "Open account" from a duplicate warning — that person's Manage account.
  const openAccount = (id: string) => {
    setCreating(false);
    const listed = users.find((u) => u.id === id);
    if (listed) {
      setEditing(listed);
      return;
    }
    void usersApi(apiClient).get(id).then(setEditing, () => setNotice({ text: t('Couldn’t open that account. Try again.'), error: true }));
  };

  // One person's parts, shared by the table's row and (below 768px) their card.
  const tickBox = (u: ApiUser) => (
    <label className={TICK_TARGET}>
      <input type="checkbox" checked={selected.has(u.id)} onChange={() => toggle(u.id)} aria-label={t('Select {name}', { name: u.username })} className="h-4 w-4 accent-brand" />
    </label>
  );
  /** The person's name, and under it the username they sign in with. */
  const who = (u: ApiUser) =>
    fullName(u) !== u.username ? (
      <>
        <bdi className="block whitespace-nowrap">{fullName(u)}</bdi>
        <span className="block text-xs font-normal text-ink-3"><span>@</span><span data-username>{u.username}</span></span>
      </>
    ) : (
      <span data-username>{u.username}</span>
    );
  /** Their roles: a client's "Client" badge (and organisation), staff as before (and Training manager, the permission). */
  const roleWords = (u: ApiUser) => {
    if (!isClientRoles(u.roles)) {
      // Manager role (10 Dec 2026): the roles in words (Administrator, Manager, Employee), not their codes.
      const roles = u.roles.map((r) => (ROLE_LABELS[r] ? t(ROLE_LABELS[r]) : r)).join(currentLang() === 'en' ? ', ' : '، ') || '—';
      return u.trainingManager ? (
        <span className="flex flex-col items-start gap-0.5">
          <span>{roles}</span>
          <Badge tone="brand">{t('Training manager')}</Badge>
        </span>
      ) : (
        <>{roles}</>
      );
    }
    const organisation = organisationOf.get(u.id);
    return (
      <span className="flex flex-col items-start gap-0.5">
        <Badge tone="info">{t('Client')}</Badge>
        {organisation ? <bdi className="text-xs text-ink-2 [overflow-wrap:anywhere]">{organisation}</bdi> : null}
      </span>
    );
  };
  // Onboarding: Invited · 3 days ago / Invite expired / Active / Locked / Deactivated, and email verified or not.
  // Complete your profile (21 Dec 2026): "Profile complete", or the names of what is missing (never the values).
  const profileLine = (u: ApiUser) => {
    if (!u.profileMissing) return null;
    const missing = knownDetails(u.profileMissing);
    return missing.length === 0 ? (
      <span data-profile-line="complete" className="block text-xs text-success">{t('Profile complete')}</span>
    ) : (
      <span data-profile-line="missing" className="block text-xs md:min-w-[12rem] text-warning">{t('Missing: {details}', { details: missing.map((d) => t(DETAIL_WORDS[d].name)).join(t(', ', undefined, 'list separator')) })}</span>
    );
  };
  const statusBadges = (u: ApiUser) => <OnboardingStatusCell person={u} />;
  const lastSignIn = (u: ApiUser) => {
    const invited = invitedText(u, timeZone);
    return (
      <>
        <span className={u.lastLoginAt ? 'text-ink' : 'italic'}>{signInText(u.lastLoginAt, timeZone)}</span>
        {invited ? <span className="block text-xs text-ink-2">{invited}</span> : null}
      </>
    );
  };
  /** Welcome email, Unlock, Edit, Status and Delete. `card`: on a phone's card (words, finger-sized). */
  const actionsFor = (u: ApiUser, card = false) => {
    const isSelf = u.id === meId;
    const welcomeBlocked = welcomeBlockedReason(u, meId);
    const touch = card ? ` ${CARD_TOUCH}` : '';
    return (
      <>
        <button
          onClick={() => { welcomeOneMut.reset(); setConfirmingOne(u); }}
          disabled={!emailEnabled || !!welcomeBlocked}
          aria-label={t('{action} to {name}', { action: invitationLabel(u), name: u.username })}
          aria-describedby={!emailEnabled ? NOT_SET_UP_ID : undefined}
          title={welcomeBlocked ?? undefined}
          className={`inline-flex items-center whitespace-nowrap rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink disabled:opacity-50${touch}`}
        >
          {card ? <span>{invitationLabel(u)}</span> : (
            <>
              <EnvelopeIcon />
              <span className="hidden sm:inline">{invitationLabel(u)}</span>
            </>
          )}
        </button>
        <button
          onClick={() => { resetMut.reset(); setResetting(u); }}
          disabled={!emailEnabled || u.status !== 'ACTIVE'}
          aria-label={t('Send password reset to {name}', { name: u.username })}
          aria-describedby={!emailEnabled ? NOT_SET_UP_ID : undefined}
          title={u.status !== 'ACTIVE' ? t('Reactivate the account first') : t('Email them a link to choose a new password (works for an hour)')}
          className={`inline-flex items-center whitespace-nowrap rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink disabled:opacity-50${touch}`}
        >
          {card ? <span>{t('Send password reset')}</span> : (
            <>
              <KeyIcon />
              <span className="hidden sm:inline">{t('Password reset')}</span>
            </>
          )}
        </button>
        {u.locked ? (
          <button
            onClick={() => unlockMut.mutate(u)}
            disabled={unlockMut.isPending}
            aria-label={t('Unlock {name}', { name: u.username })}
            className={`rounded-lg border border-warning/40 px-2 py-1 text-xs font-semibold text-warning transition-colors hover:bg-warning-soft disabled:opacity-50${touch}`}
          >
            {t('Unlock')}</button>
        ) : null}
        <button
          onClick={() => setEditing(u)}
          aria-label={t('Edit {name}', { name: u.username })}
          className={`rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink${touch}`}
        >
          {t('Edit')}</button>
        {/* 12 Dec 2026 (owner): an administrator opens anyone's performance from here (staff only: clients have none). */}
        {isClientRoles(u.roles) ? null : (
          <Link
            to={isSelf ? '/performance' : `/performance/${encodeURIComponent(u.id)}`}
            state={isSelf ? undefined : kpiLinkState('/admin/users')}
            aria-label={t('Performance of {name}', { name: u.username })}
            className="inline-flex items-center whitespace-nowrap rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink touch-wide:!min-h-11"
          >
            {t('Performance')}</Link>
        )}
        {/* Sign in as (12 Dec 2026): see and do everything as them for up to an hour (asks first). */}
        <SignInAsButton user={u} compact={!card} className={touch.trim()} />
        <select
          aria-label={t('Status for {name}', { name: u.username })}
          value={u.status}
          disabled={isSelf || statusMut.isPending}
          title={isSelf ? t('You can’t change your own status') : undefined}
          onChange={(e) => { statusMut.reset(); setStatusChange({ user: u, to: e.target.value as UserStatus }); }}
          className={`rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:opacity-50${touch}`}
        >
          <option value="ACTIVE">{t('Active')}</option>
          <option value="INACTIVE">{t('Inactive')}</option>
          <option value="SUSPENDED">{t('Suspended')}</option>
        </select>
        {confirmId === u.id ? (
          <span className="flex flex-wrap items-center gap-1">
            <button
              onClick={() => deleteMut.mutate(u.id)}
              disabled={deleteMut.isPending}
              aria-label={t('Confirm deleting {name}', { name: u.username })}
              className={`rounded-lg bg-danger px-2 py-1 text-xs font-semibold text-white hover:brightness-95 disabled:opacity-50${touch}`}
            >
              {deleteMut.isPending ? t('Deleting…') : t('Confirm')}
            </button>
            <button onClick={() => { setConfirmId(null); deleteMut.reset(); }} aria-label={t('No, keep {name}', { name: u.username })} className={`rounded-lg px-2 py-1 text-xs text-ink-2 hover:bg-ground${touch}`}>
              {t('No')}</button>
            {deleteMut.isError ? (
              <span role="alert" className="text-xs font-medium text-danger">{reason(deleteMut.error, t('Couldn’t delete. Try again.'))}</span>
            ) : null}
          </span>
        ) : (
          <button
            onClick={() => { deleteMut.reset(); setConfirmId(u.id); }}
            disabled={isSelf}
            aria-label={t('Delete {name}', { name: u.username })}
            title={isSelf ? t('You can’t delete your own account') : t('Delete user')}
            className={`rounded-lg border border-line px-2 py-1 text-xs text-danger transition-colors hover:bg-danger-soft disabled:opacity-40${touch}`}
          >
            {t('Delete')}</button>
        )}
      </>
    );
  };

  return (
    <div>
      <PageHeader
        eyebrow={t('Admin')}
        title={t('User & Profile Management')}
        learn="admin"
        subtitle={t('Create and edit accounts, assign roles, control access, reset passwords and send welcome emails.')}
        actions={
          <>
            {/* Excel/CSV import (3 Dec 2026): people from a spreadsheet, with or without welcome emails. */}
            <Link to="/import?kind=users" className="inline-flex min-h-9 items-center justify-center rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand touch-wide:min-h-11">
              {t('Import users')}</Link>
            <Button onClick={() => setCreating(true)} title={t('New user')} shortcut="new">{t('+ New user')}</Button>
          </>
        }
      />

      {notice ? (
        <div
          role={notice.error ? 'alert' : 'status'}
          aria-labelledby="users-notice-text"
          className={`mb-4 flex items-start justify-between gap-3 rounded-lg px-3 py-2 text-sm ${notice.error ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'}`}
        >
          <div className="min-w-0">
            <p id="users-notice-text">{notice.text}</p>
            {notice.items ? (
              <ul className="mt-1 list-disc ps-5">
                {notice.items.map((item) => <li key={item.key}>{item.text}</li>)}
              </ul>
            ) : null}
            {notice.more?.length ? (
              <details className="mt-1">
                <summary className="cursor-pointer font-medium">{t('Show all')}</summary>
                <ul className="mt-1 list-disc ps-5">
                  {notice.more.map((item) => <li key={item.key}>{item.text}</li>)}
                </ul>
              </details>
            ) : null}
          </div>
          <button onClick={() => setNotice(null)} aria-label={t('Dismiss')} className="shrink-0 opacity-80 hover:opacity-100">✕</button>
        </div>
      ) : null}

      {!emailEnabled ? (
        <p id={NOT_SET_UP_ID} className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          {t(EMAIL_OFF_BANNER)}
        </p>
      ) : null}

      {lockedCount > 0 ? (
        <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          {plural(lockedCount, { one: '{count} account is locked after too many failed sign-in attempts. Unlock it below once you’ve checked it was the account owner.', other: '{count} accounts are locked after too many failed sign-in attempts. Unlock them below once you’ve checked it was the account owner.' })}
        </p>
      ) : null}

      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="users-show" className="text-xs font-medium text-ink-2">{t('Show')}</label>
          <select id="users-show" value={show} onChange={(e) => setShow(e.target.value as 'all' | 'never')} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20">
            <option value="all">{t('Everyone')}</option>
            <option value="never">{t('Never signed in')}</option>
          </select>
        </div>
        {multi ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="users-company" className="text-xs font-medium text-ink-2">{t('Company')}</label>
            <select
              id="users-company"
              value={companyFilter}
              onChange={(e) => {
                clearSelection();
                setCompanyChoice({ pick, value: e.target.value });
              }}
              className="max-w-[16rem] rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
            >
              <option value="">{t('All companies')}</option>
              {companyChoices.companies.map((c) => (
                <option key={c.id} value={c.id}>{c.status === 'ARCHIVED' ? t('{name} (archived)', { name: c.name }) : c.name}</option>
              ))}
              <option value="none">{t('No company')}</option>
            </select>
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          <label htmlFor="users-status" className="text-xs font-medium text-ink-2">{t('Status')}</label>
          <select id="users-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20">
            {ONBOARDING_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>{t(f.label)}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="users-role" className="text-xs font-medium text-ink-2">{t('Role')}</label>
          <select id="users-role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as RoleFilter)} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20">
            {ROLE_FILTERS.map((r) => (
              <option key={r.value} value={r.value}>{t(r.label)}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="users-profile" className="text-xs font-medium text-ink-2">{t('Profile')}</label>
          <select id="users-profile" value={profileFilter} onChange={(e) => setProfileFilter(e.target.value as ProfileFilter)} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20">
            <option value="">{t('All profiles')}</option>
            <option value="complete">{t('Profile complete')}</option>
            <option value="missing">{t('Something missing')}</option>
            {PROFILE_DETAILS.map((d) => (
              <option key={d} value={d}>{t('Missing: {details}', { details: t(DETAIL_WORDS[d].name) })}</option>
            ))}
          </select>
        </div>
        {dept.departments.length ? (
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-ink-2" aria-hidden="true">{t('Department')}</span>
            <DepartmentFilter value={dept.value} onChange={dept.change} departments={dept.departments} />
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          <label htmlFor="users-sort" className="text-xs font-medium text-ink-2">{t('Sort')}</label>
          <select id="users-sort" value={sort} onChange={(e) => setSort(e.target.value as SignInSort)} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20">
            <option value="newest">{t('Newest accounts first')}</option>
            <option value="signin-latest">{t('Last sign-in, latest first')}</option>
            <option value="signin-earliest">{t('Last sign-in, earliest first')}</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:ms-auto">
          {chosen.length > 0 ? <span className="text-sm font-medium text-ink">{plural(chosen.length, { other: '{count} selected' })}</span> : null}
          <Button
            variant="secondary"
            onClick={pickNeverSignedIn}
            disabled={!emailEnabled || candidates.pick.length === 0}
            aria-describedby={!emailEnabled ? NOT_SET_UP_ID : undefined}
            title={emailEnabled && candidates.pick.length === 0 ? t('No one to pick: everyone active has signed in, or was sent a welcome email in the last 7 days') : undefined}
          >
            {t('Select everyone who has never signed in')}</Button>
          {chosen.length > 0 ? (
            <>
              {multi ? (
                <>
                  <Button variant="secondary" onClick={() => setBulk('add')} disabled={chosenStaff.length === 0} title={chosenStaff.length === 0 ? t(CLIENTS_NO_COMPANY) : undefined}>{t('Add to a company…')}</Button>
                  <Button variant="secondary" onClick={() => setBulk('remove')} disabled={chosenStaff.length === 0} title={chosenStaff.length === 0 ? t(CLIENTS_NO_COMPANY) : undefined}>{t('Remove from a company…')}</Button>
                </>
              ) : null}
              {emailEnabled ? (
                <Button onClick={() => { welcomeBatchMut.reset(); setConfirmingBatch(true); }} disabled={chosen.length > MAX_WELCOME_BATCH} aria-describedby={chosen.length > MAX_WELCOME_BATCH ? 'users-too-many' : undefined}>
                  {t('Send welcome emails')}</Button>
              ) : null}
              <button type="button" onClick={clearSelection} className="rounded-lg px-2 py-1.5 text-sm font-medium text-ink-2 hover:bg-ground hover:text-ink">
                {t('Clear selection')}</button>
            </>
          ) : null}
        </div>
        {multi && chosenClients > 0 ? <p className="w-full text-sm text-ink-2">{t('Clients are left out of company changes: they don’t belong to companies.')}</p> : null}
        {emailEnabled && chosen.length > MAX_WELCOME_BATCH ? (
          <p id="users-too-many" className="w-full text-sm text-warning">{t('You can send up to {max} welcome emails at a time. Choose fewer people.', { max: MAX_WELCOME_BATCH })}</p>
        ) : null}
      </div>

      {/* From 768px to xl (a tablet, a small laptop) the table is wider than the page: the names stay put
          while the rest scrolls. Below 768px (a phone) each person is a card instead. */}
      {phone ? null : <p className={`mb-2 text-xs text-ink-2 ${sticky.hint}`}>{t('Swipe the table sideways to see status, last sign-in and actions.')}</p>}
      <div className={phone ? '' : 'card table-scroll overflow-x-auto'} tabIndex={phone ? undefined : 0} role={phone ? undefined : 'region'} aria-label={phone ? undefined : t('Users')}>
        {q.isLoading ? (
          <p className="p-4 text-ink-2">{t('Loading…')}</p>
        ) : q.isError ? (
          <p role="alert" className="p-4 text-danger">
            {t('Couldn’t load users (admin only).')}{' '}
            <button type="button" onClick={() => void q.refetch()} className="font-semibold underline">{t('Retry')}</button>
          </p>
        ) : roleFilter && withRole.length === 0 ? (
          <p className="p-4 text-ink-2">{t(NO_ONE_WITH_ROLE[roleFilter])}</p>
        ) : profileFilter && withRole.length === 0 ? (
          <p className="p-4 text-ink-2">{profileFilter === 'complete' ? t('No one here has a complete profile yet.') : t('No one here is missing this.')}</p>
        ) : statusFilter && withRole.length === 0 ? (
          <p className="p-4 text-ink-2">{t(NO_ONE_WITH_STATUS[statusFilter])}</p>
        ) : show === 'never' && shown.length === 0 ? (
          <p className="p-4 text-ink-2">{t('Everyone has signed in at least once.')}</p>
        ) : companyFilter && shown.length === 0 ? (
          <p className="p-4 text-ink-2">
            {companyFilter === 'none' ? t('Everyone has a company.') : <NoOneIn name={companyChoices.companies.find((c) => c.id === companyFilter)?.name ?? t('this company')} />}
          </p>
        ) : phone ? (
          <>
            {selectable ? (
              <label className={`mb-2 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-2 ${CARD_TOUCH}`}>
                <input type="checkbox" checked={allShownSelected} onChange={toggleShown} aria-label={t('Select everyone shown')} className="h-4 w-4 accent-brand" />
                {t('Select everyone shown')}</label>
            ) : null}
            <ul aria-label={t('Users')} className="flex flex-col gap-2">
              {shown.map((u) => (
                <li key={u.id} className="min-w-0 rounded-xl border border-line bg-surface p-3 shadow-soft">
                  <div className="flex items-start gap-3">
                    {selectable ? <div className="pt-0.5 touch-wide:pt-2.5">{tickBox(u)}</div> : null}
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-ink [overflow-wrap:anywhere] [&_bdi]:whitespace-normal">{who(u)}</div>
                      <p className="mt-0.5 truncate text-sm text-ink-2" title={u.email} dir="auto">{u.email}</p>
                      {profileLine(u)}
                      {u.departmentName ? <p data-user-department className="truncate text-xs text-ink-2"><bdi>{u.departmentName}</bdi>{misfitNote(u)}</p> : null}
                    </div>
                    <div className="flex-none">{statusBadges(u)}</div>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    <div className="min-w-0">
                      <dt className="text-xs text-ink-3">{t('Roles')}</dt>
                      <dd className="text-ink-2 [overflow-wrap:anywhere]">{roleWords(u)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-ink-3">{t('Last sign-in')}</dt>
                      <dd className="text-ink-2">{lastSignIn(u)}</dd>
                    </div>
                    {multi ? (
                      <div className="col-span-2 min-w-0">
                        <dt className="text-xs text-ink-3">{t('Companies')}</dt>
                        <dd className="mt-0.5"><CompanyNames user={u} archived={archivedIds} /></dd>
                      </div>
                    ) : null}
                  </dl>
                  <div className="mt-3 flex flex-wrap items-center gap-2">{actionsFor(u, true)}</div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          // Compact rows (1.23.0, lib/density): a third less padding in each row, the words a step smaller.
          <table className={`w-full text-sm ${DENSE_TEXT}`}>
            <thead>
              <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                {selectable ? (
                  <th className={`w-10 p-3 ${sticky.tick}`}>
                    <label className={TICK_TARGET}>
                      <input type="checkbox" checked={allShownSelected} onChange={toggleShown} aria-label={t('Select everyone shown')} className="h-4 w-4 accent-brand" />
                    </label>
                  </th>
                ) : null}
                <th className={`p-3 ${nameCell}`}>{t('User')}</th>
                <th className="p-3">{t('Email')}</th>
                <th className="p-3">{t('Roles')}</th>
                {multi ? <th className="p-3">{t('Companies')}</th> : null}
                <th className="p-3">{t('Status')}</th>
                <th className="p-3">{t('Last sign-in')}</th>
                <th className="p-3 text-end">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.id} className="border-b border-line last:border-0 compact:[&>td]:py-2">
                  {selectable ? (
                    <td className={`p-3 ${sticky.tick}`}>{tickBox(u)}</td>
                  ) : null}
                  <td className={`p-3 font-medium text-ink ${nameCell}`}>
                    {who(u)}
                  </td>
                  <td className="p-3 text-ink-2">
                    <span dir="auto">{u.email}</span>
                    {u.departmentName ? <span data-user-department className="block truncate text-xs"><bdi>{u.departmentName}</bdi>{misfitNote(u)}</span> : null}
                  </td>
                  <td className="p-3 text-ink-2">{roleWords(u)}</td>
                  {multi ? <td className="min-w-[10rem] p-3"><CompanyNames user={u} archived={archivedIds} /></td> : null}
                  <td className="p-3">{statusBadges(u)}{profileLine(u)}</td>
                  <td className="whitespace-nowrap p-3 text-ink-2">{lastSignIn(u)}</td>
                  <td className="p-3">
                    <div className="flex items-center justify-end gap-2">{actionsFor(u)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmingBatch ? (
        <ConfirmDialog
          title={welcomeConfirmTitle(chosen.length)}
          confirmLabel={t('Send')}
          keepLabel={t('Cancel')}
          tone="primary"
          busy={welcomeBatchMut.isPending}
          error={welcomeBatchMut.isError ? welcomeFailure(welcomeBatchMut.error) : null}
          onConfirm={() => welcomeBatchMut.mutate(chosen.map((u) => u.id))}
          onClose={() => setConfirmingBatch(false)}
        >
          {/* Everyone it goes to, people filtered off the page included. */}
          <p>{t('To: {names}.', { names: namesText(chosen.map(fullName)) })}</p>
          <p className="mt-2">
            {t('Each gets their username and a link to set their password, valid for 7 days. Any password they already have keeps working until they use the link, and an earlier welcome link stops working.')}</p>
          <p className="mt-2">{t(SIGN_OUT_NOTE)}</p>
          {leftOut ? <p className="mt-2">{leftOutText(leftOut)}</p> : null}
        </ConfirmDialog>
      ) : null}
      {confirmingOne ? (
        <ConfirmDialog
          title={inviteConfirmTitle(confirmingOne, fullName(confirmingOne))}
          confirmLabel={t('Send')}
          keepLabel={t('Cancel')}
          tone="primary"
          busy={welcomeOneMut.isPending}
          error={welcomeOneMut.isError ? welcomeFailure(welcomeOneMut.error) : null}
          onConfirm={() => welcomeOneMut.mutate(confirmingOne)}
          onClose={() => setConfirmingOne(null)}
        >
          <p>{t('A welcome email with their username and a link to set their password, valid for 7 days. An earlier invitation stops working.')}</p>
          <p className="mt-2">{t(SIGN_OUT_NOTE)}</p>
        </ConfirmDialog>
      ) : null}
      {resetting ? (
        <ConfirmDialog
          title={t('Send a password reset link to {name} ({email})?', { name: fullName(resetting), email: resetting.email })}
          confirmLabel={t('Send')}
          keepLabel={t('Cancel')}
          tone="primary"
          busy={resetMut.isPending}
          error={resetMut.isError ? welcomeFailure(resetMut.error) : null}
          onConfirm={() => resetMut.mutate(resetting)}
          onClose={() => setResetting(null)}
        >
          {t(RESET_LINK_NOTE)}
        </ConfirmDialog>
      ) : null}
      {statusChange ? (
        <AccountStatusDialog
          name={fullName(statusChange.user)}
          to={statusChange.to}
          neverSignedIn={!statusChange.user.lastLoginAt && !statusChange.user.activatedAt}
          busy={statusMut.isPending}
          error={statusMut.isError ? reason(statusMut.error, t('Couldn’t change the account status.')) : null}
          onConfirm={(why) => statusMut.mutate({ id: statusChange.user.id, status: statusChange.to, why })}
          onClose={() => setStatusChange(null)}
        />
      ) : null}
      {creating ? <CreateUserModal onClose={() => setCreating(false)} onCreated={(result) => setNotice(createdNotice(result))} onOpenAccount={openAccount} /> : null}
      {editing ? <EditUserModal user={users.find((u) => u.id === editing.id) ?? editing} onClose={() => setEditing(null)} /> : null}
      {bulk ? (
        <BulkCompanyDialog
          mode={bulk}
          userIds={chosenStaff.map((u) => u.id)}
          onClose={() => setBulk(null)}
          onDone={(result) => {
            setBulk(null);
            const leftOut = chosenClients;
            clearSelection();
            const { text, more } = peopleChangeText(result);
            setNotice({ text: leftOut > 0 ? `${text} ${clientsLeftOut(leftOut)}` : text, ...(more.length ? { more } : {}), error: result.changed === 0 && result.refused.length > 0 });
          }}
        />
      ) : null}
    </div>
  );
}
