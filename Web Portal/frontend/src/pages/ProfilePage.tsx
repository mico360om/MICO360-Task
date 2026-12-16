import { useRef, useState, type FormEvent } from 'react';
import { roleLabel } from '../lib/roles';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, assetUrl } from '../api/client';
import { usersApi } from '../api/users';
import { useAuthStore } from '../stores/auth-store';
import { ME_KEY, updateOwnUser } from '../lib/own-user';
import { useSignOut } from '../lib/useSignOut';
import { SignOutWarning } from '../components/SignOutWarning';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { FieldLabel, fieldClass } from '../components/ui/Field';
import { ApiError } from '../lib/api-client';
import { isStrongPassword, PASSWORD_RULE_ERROR, PASSWORD_RULE_HINT } from '../lib/passwordPolicy';
import { downloadBlob } from '../lib/download';
import { todayKey } from '../lib/due-date';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { photoUploadProblem } from '../lib/photo-upload';
import { t } from '../lib/i18n';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-line py-3 last:border-0">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd dir="auto" className="truncate text-sm font-medium text-ink">{value}</dd>
    </div>
  );
}

/** Self-service password change — verifies the current password server-side. */
function ChangePasswordCard() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: () => usersApi(apiClient).changePassword(current, next),
    onSuccess: (fresh) => {
      setCurrent(''); setNext(''); setConfirm('');
      setError(null);
      // The change signs out every session, including this one's refresh token. Keep this device
      // signed in by storing the fresh token pair the server returns with the change.
      const { user } = useAuthStore.getState();
      if (fresh?.accessToken && fresh.refreshToken && user) {
        useAuthStore.getState().setSession({ user, accessToken: fresh.accessToken, refreshToken: fresh.refreshToken });
        setDone(t('Password changed. Other devices have been signed out; you’re still signed in here.'));
      } else {
        setDone(t('Password changed. You’ll be asked to sign in again with your new password shortly.'));
      }
    },
    onError: (err) => {
      setDone(null);
      setError(
        err instanceof ApiError && err.status === 400 && err.message && !/^Request failed/.test(err.message)
          ? err.message
          : t('Couldn’t change your password. Check that your current password is correct.'),
      );
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setDone(null);
    if (!current) { setError(t('Enter your current password.')); return; }
    if (!isStrongPassword(next)) { setError(t(PASSWORD_RULE_ERROR)); return; }
    if (next !== confirm) { setError(t('The new passwords don’t match.')); return; }
    setError(null);
    mut.mutate();
  }

  return (
    <section className="card p-6">
      <h3 className="eyebrow mb-1">{t('Change password')}</h3>
      <p className="mb-3 text-sm text-ink-2">{t('Update the password you use to sign in.')}</p>
      {error ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      {done ? <p role="status" className="mb-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{done}</p> : null}
      <form onSubmit={submit} className="flex flex-col gap-3 sm:max-w-sm" noValidate>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="cp-current" required>{t('Current password')}</FieldLabel>
          <input id="cp-current" type="password" value={current} onChange={(e) => { setCurrent(e.target.value); setDone(null); }} autoComplete="current-password" className={fieldClass(false)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="cp-new" required>{t('New password')}</FieldLabel>
          <input id="cp-new" type="password" value={next} aria-describedby="cp-new-hint" onChange={(e) => { setNext(e.target.value); setDone(null); }} autoComplete="new-password" className={fieldClass(false)} />
          <p id="cp-new-hint" className="text-xs text-ink-2">{t(PASSWORD_RULE_HINT)}</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="cp-confirm" required>{t('Confirm new password')}</FieldLabel>
          <input id="cp-confirm" type="password" value={confirm} onChange={(e) => { setConfirm(e.target.value); setDone(null); }} autoComplete="new-password" className={fieldClass(false)} />
        </div>
        <Button type="submit" shortcut="save" loading={mut.isPending} className="self-start">
          {mut.isPending ? t('Updating…') : t('Update password')}
        </Button>
      </form>
    </section>
  );
}

export function ProfilePage() {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  // Every sign-out asks first when changes are still on this device (see useSignOut).
  const { signOut, unsent, cancel } = useSignOut();

  const dirQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });
  const me = Array.isArray(dirQ.data) ? dirQ.data.find((d) => d.id === user?.id) : undefined;
  const fullName = me ? `${me.firstName} ${me.lastName}`.trim() || me.username : (user?.username ?? '—');
  const isAdmin = (user?.roles ?? []).includes('ADMIN');
  // The first letters of the first two words ("Aisha Khan" → "AK"), like every other avatar.
  const initials =
    (fullName || user?.username || '?')
      .trim()
      .split(/\s+/)
      .map((w) => [...w][0] ?? '')
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?';

  const avatarRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [photoProblem, setPhotoProblem] = useState<string | null>(null);

  function applyUpdatedUser(updated: { id: string; email: string; username: string; roles: string[]; avatarUrl: string | null; firstName?: string; lastName?: string }) {
    // Only what changed: their name stays (the header's initials are the name's), and it shows at once.
    updateOwnUser({ id: updated.id, email: updated.email, username: updated.username, roles: updated.roles, avatarUrl: updated.avatarUrl, ...(updated.firstName !== undefined ? { firstName: updated.firstName, lastName: updated.lastName } : {}) });
    void qc.invalidateQueries({ queryKey: ['users'] });
    void qc.invalidateQueries({ queryKey: ME_KEY });
  }
  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setPhotoProblem(null);
    try {
      applyUpdatedUser(await usersApi(apiClient).uploadAvatar(file));
    } catch (err) {
      // A refused file (not a picture, too large) must say so — it used to change nothing, silently.
      setPhotoProblem(photoUploadProblem(err));
    } finally {
      setBusy(false);
    }
  }
  async function onRemove() {
    setBusy(true);
    setPhotoProblem(null);
    try {
      applyUpdatedUser(await usersApi(apiClient).removeAvatar());
    } catch {
      setPhotoProblem(t('Couldn’t remove the photo. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader eyebrow={t('Account')} title={t('Your profile')} subtitle={t('Your photo, identity and account details.')} />

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Identity card */}
        {/* As tall as what it holds (it stretched to the right column's height: a tall empty card). */}
        <section className="card flex flex-col items-center gap-3 p-6 text-center lg:self-start">
          <div className="relative">
            {user?.avatarUrl ? (
              <img src={assetUrl(user.avatarUrl)} alt={fullName} className="h-28 w-28 rounded-full border border-line object-cover shadow-soft" />
            ) : (
              <span className="grid h-28 w-28 place-items-center rounded-full bg-brand-gradient text-3xl font-bold text-white shadow-brand">{initials}</span>
            )}
            <button
              type="button"
              onClick={() => avatarRef.current?.click()}
              disabled={busy}
              aria-label={t('Change photo')}
              title={t('Change photo')}
              className="absolute bottom-0 end-0 grid h-9 w-9 place-items-center rounded-full border border-line bg-surface text-ink shadow-soft transition-colors hover:border-brand hover:text-brand disabled:opacity-50 touch-wide:h-11 touch-wide:w-11"
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </button>
            <input ref={avatarRef} type="file" accept="image/*" hidden onChange={onPick} />
          </div>
          <div>
            <h2 dir="auto" className="font-display text-xl font-bold text-ink">{fullName}</h2>
            <p dir="ltr" className="text-sm text-ink-2">@{user?.username}</p>
          </div>
          <Badge tone={isAdmin ? 'brand' : 'neutral'}>{t(roleLabel(user?.roles))}</Badge>
          <div className="flex items-center gap-3 text-xs">
            <button type="button" onClick={() => avatarRef.current?.click()} disabled={busy} className="font-semibold text-brand hover:underline disabled:opacity-50">
              {busy ? t('Uploading…') : user?.avatarUrl ? t('Change photo') : t('Upload photo')}
            </button>
            {user?.avatarUrl ? (
              <button type="button" onClick={onRemove} disabled={busy} className="text-ink-2 hover:text-danger hover:underline disabled:opacity-50">
                {t('Remove')}</button>
            ) : null}
          </div>
          {photoProblem ? <p role="alert" className="text-xs font-medium text-danger">{photoProblem}</p> : null}
        </section>

        {/* Details + actions */}
        <div className="flex flex-col gap-4 lg:col-span-2">
          <section className="card p-6">
            <h3 className="eyebrow mb-2">{t('Account details')}</h3>
            <dl>
              <Row label={t('Full name')} value={fullName} />
              <Row label={t('Username')} value={user?.username ?? '—'} />
              <Row label={t('Email')} value={user?.email ?? '—'} />
              <Row label={t('Role')} value={t(roleLabel(user?.roles))} />
            </dl>
          </section>

          <ChangePasswordCard />

          <MyDataCard />

          <section className="card p-6">
            <h3 className="eyebrow mb-3">{t('Account')}</h3>
            <div className="flex flex-wrap gap-2">
              <Link to="/settings" className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:border-brand hover:text-brand">
                {t('Preferences & notifications')}</Link>
              <Link to="/settings" className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:border-brand hover:text-brand">
                {t('Appearance')}</Link>
              <button
                onClick={() => signOut()}
                className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-danger transition-colors hover:border-danger/40 hover:bg-danger-soft"
              >
                {t('Sign out')}</button>
            </div>
            {unsent !== null ? <SignOutWarning unsent={unsent} onConfirm={() => signOut({ force: true })} onCancel={cancel} className="mt-3" /> : null}
          </section>
        </div>
      </div>
    </div>
  );
}

/** "Download my data" — a copy of everything the system holds about you (see the privacy policy). */
function MyDataCard() {
  const timeZone = useCompanyTimeZone();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function download() {
    setBusy(true);
    setError(null);
    try {
      const blob = await usersApi(apiClient).exportMine();
      downloadBlob(`mico360-my-data-${todayKey(timeZone)}.json`, blob);
    } catch {
      setError(t('Couldn’t prepare your data. Please try again.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card p-6">
      <h3 className="eyebrow mb-2">{t('Your data')}</h3>
      <p className="mb-3 text-sm text-ink-2">
        {t('Download a copy of your profile, tasks, comments, files, messages, meeting notes and activity as a JSON file.')}{' '}
        <Link to="/privacy" className="font-medium text-brand hover:underline">{t('Privacy policy')}</Link>
      </p>
      {error ? <p role="alert" className="mb-2 text-sm text-danger">{error}</p> : null}
      <Button size="sm" variant="secondary" loading={busy} onClick={() => void download()}>
        {t('Download my data')}</Button>
    </section>
  );
}
