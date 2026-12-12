import { useRef, useState } from 'react';
import { roleLabel } from '../lib/roles';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../stores/auth-store';
import { ME_KEY, updateOwnUser } from '../lib/own-user';
import { useSignOut } from '../lib/useSignOut';
import { SignOutWarning } from '../components/SignOutWarning';
import { PageHeader } from '../components/ui/PageHeader';
import { apiClient, assetUrl } from '../api/client';
import { notificationsApi } from '../api/notifications';
import { NotificationSettings, PREFS_KEY } from '../components/settings/NotificationSettings';
import { usersApi } from '../api/users';
import { useThemeChoice, type ThemeChoice } from '../lib/theme';
import { DatePreferences } from '../components/DatePreferences';
import { photoUploadProblem } from '../lib/photo-upload';
import { DAILY_EMAIL_ANCHOR, DailyEmailSettings } from '../components/settings/DailyEmailSettings';
import { useScrollToHash } from '../lib/useScrollToHash';
import { WeeklySummarySettings } from '../components/settings/WeeklySummarySettings';
import { MyProjectsSettings } from '../components/settings/MyProjectsSettings';
import { MicrosoftTeamsSettings } from '../components/settings/MicrosoftTeamsSettings';
import { DensitySetting } from '../components/settings/DensitySetting';
import { TwoStepSettings } from '../components/settings/TwoStepSettings';
import { YourDevices } from '../components/settings/YourDevices';
import { CalendarFeedSettings } from '../components/settings/CalendarFeedSettings';
import { useImpersonation } from '../lib/impersonation';
import { ColumnWidthSetting, SidebarSetting } from '../components/board/ColumnWidthButton';

const THEME_OPTIONS: ThemeChoice[] = ['light', 'dark', 'system'];

export function SettingsPage() {
  const qc = useQueryClient();
  const { user } = useAuthStore();
  // Every sign-out asks first when changes are still on this device (see useSignOut).
  const { signOut, unsent, cancel } = useSignOut();
  const [theme, setTheme] = useThemeChoice();

  const avatarRef = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  // "Keep me signed in": the session survives a browser restart; otherwise it ends with this window.
  const remembered = useAuthStore((st) => st.remember);
  const [photoProblem, setPhotoProblem] = useState<string | null>(null);
  async function onAvatarPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAvatarBusy(true);
    setPhotoProblem(null);
    try {
      const updated = await usersApi(apiClient).uploadAvatar(file);
      // Only what changed: their name stays (the header's initials are the name's), and it shows at once.
      updateOwnUser({ id: updated.id, email: updated.email, username: updated.username, roles: updated.roles, avatarUrl: updated.avatarUrl, ...(updated.firstName !== undefined ? { firstName: updated.firstName, lastName: updated.lastName } : {}) });
      void qc.invalidateQueries({ queryKey: ['users'] });
      void qc.invalidateQueries({ queryKey: ME_KEY });
    } catch (err) {
      // A refused file (not a picture, too large) must say so — it used to change nothing, silently.
      setPhotoProblem(photoUploadProblem(err));
    } finally {
      setAvatarBusy(false);
    }
  }
  async function onAvatarRemove() {
    setAvatarBusy(true);
    setPhotoProblem(null);
    try {
      const updated = await usersApi(apiClient).removeAvatar();
      // Only what changed: their name stays (the header's initials are the name's), and it shows at once.
      updateOwnUser({ id: updated.id, email: updated.email, username: updated.username, roles: updated.roles, avatarUrl: updated.avatarUrl, ...(updated.firstName !== undefined ? { firstName: updated.firstName, lastName: updated.lastName } : {}) });
      void qc.invalidateQueries({ queryKey: ['users'] });
      void qc.invalidateQueries({ queryKey: ME_KEY });
    } catch {
      setPhotoProblem('Couldn’t remove the photo. Please try again.');
    } finally {
      setAvatarBusy(false);
    }
  }

  // Notifications are their own card (Notification & Scheduling centre); it loads its own settings.
  const prefsQ = useQuery({ queryKey: PREFS_KEY, queryFn: () => notificationsApi(apiClient).getPreferences() });
  // 1.22: the Notifications page's "Notification settings" link (/settings#notifications), and the
  // daily email's links to its settings and to the time zone (/settings#daily-email, #time-zone).
  useScrollToHash('notifications', !prefsQ.isLoading);
  useScrollToHash(DAILY_EMAIL_ANCHOR, !prefsQ.isLoading);
  useScrollToHash('time-zone', !prefsQ.isLoading);

  const initials = (user?.username ?? '?').slice(0, 2).toUpperCase();
  // Sign in as (12 Dec 2026): the person's own password, two-step, devices and calendar link are theirs alone.
  const impersonating = useImpersonation() !== null;

  return (
    <div>
      <PageHeader eyebrow="Workspace" title="Settings" subtitle="Your profile and personal preferences." />

      {/* items-start: each card is as tall as what it holds — the short Profile card no longer
          stretches to the Notifications card's height with an empty half under its details. */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {/* Profile */}
        <section className="card card-pad">
          <h2 className="eyebrow mb-4">Profile</h2>
          <div className="mb-4 flex items-center gap-4">
            {user?.avatarUrl ? (
              <img src={assetUrl(user.avatarUrl)} alt={user.username} className="h-14 w-14 rounded-2xl border border-line object-cover" />
            ) : (
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-gradient text-lg font-bold text-white shadow-brand">
                {initials}
              </span>
            )}
            <div className="min-w-0">
              <div className="text-lg font-semibold text-ink">{user?.username ?? '—'}</div>
              <div className="text-sm text-ink-2">{roleLabel(user?.roles)}</div>
              <div className="mt-1 flex items-center gap-3">
                <input ref={avatarRef} type="file" accept="image/*" hidden onChange={onAvatarPick} />
                <button
                  type="button"
                  onClick={() => avatarRef.current?.click()}
                  disabled={avatarBusy}
                  className="text-xs font-semibold text-brand hover:underline disabled:opacity-50"
                >
                  {avatarBusy ? 'Uploading…' : user?.avatarUrl ? 'Change photo' : 'Upload photo'}
                </button>
                {user?.avatarUrl ? (
                  <button type="button" onClick={onAvatarRemove} disabled={avatarBusy} className="text-xs text-ink-2 hover:text-danger hover:underline disabled:opacity-50">
                    Remove
                  </button>
                ) : null}
              </div>
              {photoProblem ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{photoProblem}</p> : null}
            </div>
          </div>
          <dl className="flex flex-col gap-3 text-sm">
            <div className="flex items-center justify-between border-t border-line pt-3">
              <dt className="text-ink-2">Username</dt>
              <dd className="font-medium text-ink">{user?.username ?? '—'}</dd>
            </div>
            <div className="flex items-center justify-between border-t border-line pt-3">
              <dt className="text-ink-2">Email</dt>
              <dd className="font-medium text-ink">{user?.email ?? '—'}</dd>
            </div>
            <div className="flex items-center justify-between border-t border-line pt-3">
              <dt className="text-ink-2">Role</dt>
              <dd className="font-medium text-ink">{roleLabel(user?.roles)}</dd>
            </div>
          </dl>
        </section>

        {/* Notifications: each kind × channel, quiet hours, Pause (Notification & Scheduling centre) */}
        <NotificationSettings />

        {/* The daily email */}
        <DailyEmailSettings />

        <WeeklySummarySettings />

        {/* Projects: "Show my projects only" (administrators) */}
        <MyProjectsSettings />

        {/* 1.23: Microsoft Teams — my own Microsoft account makes my meetings' Teams links (when the site has them) */}
        <MicrosoftTeamsSettings />

        {/* Appearance */}
        <section className="card card-pad lg:col-span-2">
          <h2 className="eyebrow mb-4">Appearance</h2>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-ink">Theme</div>
              <div className="text-xs text-ink-2">Choose light, dark, or match your system.</div>
            </div>
            <div role="group" aria-label="Theme" className="inline-flex rounded-lg border border-line p-0.5">
              {THEME_OPTIONS.map((t) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  aria-pressed={theme === t}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize transition-colors [@media(pointer:coarse)]:!min-h-11 ${
                    theme === t ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:text-ink'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          {/* Rows: Compact | Comfortable | Detailed (1.23.0; Detailed 1.23.8), under Theme. */}
          <div className="mt-4">
            <DensitySetting />
          </div>
          {/* 1.23.8: the side menu (Full | Icons only) and the board's column width (Narrow | Normal | Wide). */}
          <div className="mt-4">
            <SidebarSetting />
          </div>
          <div className="mt-4">
            <ColumnWidthSetting />
          </div>
        </section>

        {/* Calendar & dates (the time zone: the daily email links here) */}
        <section id="time-zone" className="card scroll-mt-20 p-5 lg:col-span-2">
          <h2 className="eyebrow mb-4">Calendar &amp; dates</h2>
          <DatePreferences />
          {/* 1.28: a private calendar link for Outlook, Google Calendar or a phone. */}
          {impersonating ? null : <CalendarFeedSettings />}
        </section>

        {/* Security & session */}
        <section className="card card-pad lg:col-span-2">
          <h2 className="eyebrow mb-4">Security &amp; session</h2>
          {impersonating ? (
            <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              You’re signed in as someone else: their password, two-step sign-in, devices, notices and calendar link can’t be changed.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              {remembered ? (
                <>
                  <div className="text-sm font-medium text-ink">You’re signed in for 30 days</div>
                  <div className="text-xs text-ink-2">Your session refreshes silently, so you won’t be asked to sign in again for a month.</div>
                </>
              ) : (
                <>
                  <div className="text-sm font-medium text-ink">You’re signed in until you close this browser</div>
                  <div className="text-xs text-ink-2">“Keep me signed in” was not ticked, so you’ll sign in again next time.</div>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              {impersonating ? null : <Link
                to="/profile"
                className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink transition-all hover:-translate-y-0.5 hover:border-brand/30 hover:bg-ground"
              >
                Change password
              </Link>}
              <button
                onClick={() => signOut()}
                className="rounded-lg border border-line px-3 py-1.5 text-sm text-danger transition-colors hover:bg-danger-soft"
              >
                Sign out
              </button>
            </div>
            {unsent !== null ? <SignOutWarning unsent={unsent} onConfirm={() => signOut({ force: true })} onCancel={cancel} className="mt-3" /> : null}
          </div>
          {/* 1.24: two-step sign-in and trusted browsers (administrators and company Managers). */}
          {impersonating ? null : <TwoStepSettings />}
          {/* 1.28: where I'm signed in, and signing other devices out. */}
          {impersonating ? null : <YourDevices />}
        </section>
      </div>
    </div>
  );
}
