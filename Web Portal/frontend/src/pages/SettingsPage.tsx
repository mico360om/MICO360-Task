import { useRef, useState, type ReactNode } from 'react';
import { ADMIN_ROLE, isCompanyManager, roleLabel } from '../lib/roles';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../stores/auth-store';
import { ME_KEY, updateOwnUser } from '../lib/own-user';
import { useSignOut } from '../lib/useSignOut';
import { SignOutWarning } from '../components/SignOutWarning';
import { apiClient, assetUrl } from '../api/client';
import { notificationsApi } from '../api/notifications';
import { NotificationSettings, PREFS_KEY } from '../components/settings/NotificationSettings';
import { usersApi } from '../api/users';
import { THEME_LABELS, THEME_OPTIONS, useThemeChoice } from '../lib/theme';
import { t as tx } from '../lib/i18n';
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
import { WebPushSetting } from '../components/settings/WebPushSetting';
import { SmsSettings } from '../components/settings/SmsSettings';
import { SettingsHub } from '../components/settings-hub/SettingsHub';
import { SettingCardTitle } from '../components/settings-hub/SettingCardTitle';
import { MY_SETTINGS_CATEGORIES, matchesMySetting, mySettingsEntries, type MySettingId } from '../components/settings/my-settings-catalog';
import { LanguageSetting } from '../components/i18n/LanguageSwitch';
import { useManagementAccess } from '../lib/useManagementAccess';
import { useMicrosoftTeams } from '../lib/useMicrosoftTeams';
import { TOUCH_TALL } from '../lib/touch';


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

  // Who sees which card: the same rules the cards used before the hub (each card still checks its own).
  const roles = user?.roles ?? [];
  const management = useManagementAccess().allowed;
  const teams = useMicrosoftTeams().available;
  const entries = mySettingsEntries({ twoStep: roles.includes(ADMIN_ROLE) || isCompanyManager(roles), management, admin: roles.includes(ADMIN_ROLE), teams, impersonating });

  const cards: Record<MySettingId, ReactNode> = {
    profile: (
      <section className="card card-pad h-full" aria-labelledby="profile-heading">
        <SettingCardTitle id="profile-heading" icon="user">
          Profile
        </SettingCardTitle>
        <div className="grid gap-4 border-t border-line pt-4 md:grid-cols-2 md:gap-8">
          <div className="flex min-w-0 items-center gap-4">
            {user?.avatarUrl ? (
              <img src={assetUrl(user.avatarUrl)} alt={user.username} className="h-16 w-16 flex-none rounded-2xl border border-line object-cover" />
            ) : (
              <span aria-hidden="true" className="grid h-16 w-16 flex-none place-items-center rounded-2xl bg-brand-gradient text-xl font-bold text-white shadow-brand">
                {initials}
              </span>
            )}
            <div className="min-w-0">
              <div className="truncate text-lg font-semibold text-ink">{user?.username ?? '—'}</div>
              <div className="text-sm text-ink-2">{roleLabel(user?.roles)}</div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4">
                <input ref={avatarRef} type="file" accept="image/*" hidden onChange={onAvatarPick} />
                <button
                  type="button"
                  onClick={() => avatarRef.current?.click()}
                  disabled={avatarBusy}
                  className={`inline-flex min-h-8 items-center text-sm font-semibold text-brand hover:underline disabled:opacity-50 ${TOUCH_TALL}`}
                >
                  {avatarBusy ? 'Uploading…' : user?.avatarUrl ? 'Change photo' : 'Upload photo'}
                </button>
                {user?.avatarUrl ? (
                  <button type="button" onClick={onAvatarRemove} disabled={avatarBusy} className={`inline-flex min-h-8 items-center text-sm text-ink-2 hover:text-danger hover:underline disabled:opacity-50 ${TOUCH_TALL}`}>
                    Remove
                  </button>
                ) : null}
              </div>
              {photoProblem ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{photoProblem}</p> : null}
            </div>
          </div>
          <dl className="flex min-w-0 flex-col text-sm">
            {[
              ['Username', user?.username],
              ['Email', user?.email],
              ['Role', roleLabel(user?.roles)],
            ].map(([term, value], i) => (
              <div key={term} className={`flex items-center justify-between gap-4 py-2 ${i ? 'border-t border-line' : ''}`}>
                <dt className="flex-none text-ink-2">{term}</dt>
                <dd dir="auto" className="min-w-0 text-end font-medium text-ink [overflow-wrap:anywhere]">{value ?? '—'}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    ),
    session: (
      <section className="card card-pad h-full" aria-labelledby="session-heading">
        <SettingCardTitle id="session-heading" icon="key">
          Security &amp; session
        </SettingCardTitle>
        {impersonating ? (
          <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            You’re signed in as someone else: their password, two-step sign-in, devices, notices and calendar link can’t be changed.
          </p>
        ) : null}
        <div className="border-t border-line pt-3">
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
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {impersonating ? null : (
              <Link
                to="/profile"
                className={`inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}
              >
                Change password
              </Link>
            )}
            <button
              type="button"
              onClick={() => signOut()}
              className={`inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm text-danger transition-colors hover:bg-danger-soft ${TOUCH_TALL}`}
            >
              Sign out
            </button>
          </div>
          {unsent !== null ? <SignOutWarning unsent={unsent} onConfirm={() => signOut({ force: true })} onCancel={cancel} className="mt-3" /> : null}
        </div>
      </section>
    ),
    // 1.24: two-step sign-in and trusted browsers (administrators and company Managers).
    'two-step': <TwoStepSettings />,
    // 1.28: where I'm signed in, and signing other devices out.
    devices: <YourDevices />,
    // Notification & Scheduling centre: each kind × channel, quiet hours, Pause.
    notifications: <NotificationSettings />,
    // 1.28: this browser's own notices (the installed website).
    push: <WebPushSetting />,
    // SMS alerts (11 Dec 2026): a mobile number, SMS for Super Urgent tasks and the other kinds.
    sms: <SmsSettings />,
    'daily-email': <DailyEmailSettings />,
    'weekly-summary': <WeeklySummarySettings />,
    // Calendar & dates (the time zone: the daily email links here).
    dates: (
      <section id="time-zone" className="card card-pad h-full scroll-mt-32 xl:scroll-mt-20" aria-labelledby="dates-heading">
        <SettingCardTitle id="dates-heading" icon="week">
          Calendar &amp; dates
        </SettingCardTitle>
        <div className="border-t border-line pt-3">
          <DatePreferences />
        </div>
      </section>
    ),
    // 1.28: a private calendar link for Outlook, Google Calendar or a phone.
    'calendar-feed': <CalendarFeedSettings />,
    appearance: (
      <section className="card card-pad h-full" aria-labelledby="appearance-heading">
        <SettingCardTitle id="appearance-heading" icon="palette">
          Appearance
        </SettingCardTitle>
        {/* Arabic version (Dec 2026): Language — English | العربية, while System Settings → Arabic (preview) allows it. */}
        <LanguageSetting />
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
          <div>
            <div className="text-sm font-medium text-ink">Theme</div>
            <div className="text-xs text-ink-2">Light, Dark, or Auto to follow your device. Saved on your account, so it goes with you.</div>
          </div>
          <div role="group" aria-label="Theme" className="inline-flex rounded-lg border border-line p-0.5">
            {THEME_OPTIONS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTheme(t)}
                aria-pressed={theme === t}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors touch-wide:!min-h-11 ${
                  theme === t ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:text-ink'
                }`}
              >
                {tx(THEME_LABELS[t])}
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
    ),
    // Projects: "Show my projects only" (administrators).
    'my-projects': <MyProjectsSettings />,
    // 1.23: Microsoft Teams — my own Microsoft account makes my meetings' Teams links (when the site has them).
    'microsoft-teams': <MicrosoftTeamsSettings />,
  };

  return (
    <SettingsHub
      header={{ eyebrow: 'Workspace', title: 'Settings', subtitle: 'Your profile and personal preferences, grouped by area.' }}
      categories={MY_SETTINGS_CATEGORIES}
      entries={entries}
      matches={matchesMySetting}
      render={(e) => cards[e.id]}
      // items-start: a short card (this device's notices) keeps its own height beside a long one (SMS).
      grid="items-start md:grid-cols-2"
      wide="md:col-span-2"
    />
  );
}
