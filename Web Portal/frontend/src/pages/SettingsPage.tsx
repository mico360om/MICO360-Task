import type { ReactNode } from 'react';
import { ADMIN_ROLE, isCompanyManager, mayShowOwnProjectsOnly } from '../lib/roles';
import { useAuthStore } from '../stores/auth-store';
import { DatePreferences } from '../components/DatePreferences';
import { NotificationSettings } from '../components/settings/NotificationSettings';
import { DailyEmailSettings } from '../components/settings/DailyEmailSettings';
import { LearningReminderSettings } from '../components/settings/LearningReminderSettings';
import { WeeklySummarySettings } from '../components/settings/WeeklySummarySettings';
import { MyProjectsSettings } from '../components/settings/MyProjectsSettings';
import { MicrosoftTeamsSettings } from '../components/settings/MicrosoftTeamsSettings';
import { TwoStepSettings } from '../components/settings/TwoStepSettings';
import { YourDevices } from '../components/settings/YourDevices';
import { CalendarFeedSettings } from '../components/settings/CalendarFeedSettings';
import { CalendarLinksSettings } from '../components/settings/CalendarLinksSettings';
import { WebPushSetting } from '../components/settings/WebPushSetting';
import { WeatherSettings } from '../components/settings/WeatherSettings';
import { MyBirthdaySettings } from '../components/birthdays/BirthdayFields';
import { SettingCardTitle } from '../components/settings-hub/SettingCardTitle';
import { mySettingsEntries, type MySettingId } from '../components/settings/my-settings-catalog';
import { MySettingsShell } from '../components/my-settings/MySettingsShell';
import { ProfileHeader } from '../components/my-settings/ProfileHeader';
import { ProfileDetails } from '../components/my-settings/ProfileDetails';
import { SessionSettings } from '../components/my-settings/SessionSettings';
import { AppearanceSettings, LayoutSettings, ShortcutSettings } from '../components/my-settings/DisplaySettings';
import { useImpersonation } from '../lib/impersonation';
import { useManagementAccess } from '../lib/useManagementAccess';
import { useMicrosoftTeams } from '../lib/useMicrosoftTeams';
import { t } from '../lib/i18n';

/**
 * Settings (/settings): the person's own profile and preferences. My settings v2 (owner, 16 Dec 2026: "improve the
 * complete employees setting page"): a profile header, then one category at a time (a menu on a computer, a list on a
 * phone); only what applies to the person is shown; every control saves at once (see MySettingsShell).
 */
export function SettingsPage() {
  const { user } = useAuthStore();
  // Sign in as (12 Dec 2026): the person's own password, two-step, devices and calendar link are theirs alone.
  const impersonating = useImpersonation() !== null;
  const roles = user?.roles ?? [];
  const admin = roles.includes(ADMIN_ROLE);
  const management = useManagementAccess().allowed;
  const teams = useMicrosoftTeams().available;
  const entries = mySettingsEntries({ twoStep: admin || isCompanyManager(roles), management, ownProjects: mayShowOwnProjectsOnly(roles), teams, impersonating });

  const cards: Record<MySettingId, ReactNode> = {
    profile: <ProfileDetails readOnly={impersonating} />,
    session: <SessionSettings impersonating={impersonating} />,
    // 1.24: two-step sign-in and trusted browsers (administrators and company Managers).
    'two-step': <TwoStepSettings />,
    // 1.28: where I'm signed in, and signing other devices out.
    devices: <YourDevices />,
    // Each kind × channel (texts too), presets, quiet hours, Pause, a test. Escalation rows only for those they reach.
    notifications: <NotificationSettings admin={admin} runsProjects={management || isCompanyManager(roles)} />,
    // 1.28: this browser's own notices (the installed website).
    push: <WebPushSetting />,
    // Learning goals and reminders (26 Dec 2026): the person's own.
    'learning-reminders': <LearningReminderSettings />,
    'daily-email': <DailyEmailSettings />,
    'weekly-summary': <WeeklySummarySettings />,
    // The time zone (the daily email links here: #time-zone).
    dates: (
      <section id="time-zone" className="card card-pad scroll-mt-36 lg:scroll-mt-20" aria-labelledby="dates-heading">
        <SettingCardTitle id="dates-heading" icon="week">
          {t('Week & time zone')}</SettingCardTitle>
        <div className="border-t border-line pt-3">
          <DatePreferences />
        </div>
      </section>
    ),
    // 1.28: a private calendar link for Outlook, Google Calendar or a phone.
    'calendar-feed': <CalendarFeedSettings />,
    // Calendar integration (18 Dec 2026): my Google / Outlook calendars on my Calendar (only me).
    'calendar-links': <CalendarLinksSettings />,
    appearance: <AppearanceSettings />,
    layout: <LayoutSettings />,
    shortcuts: <ShortcutSettings />,
    // Weather (16 Dec 2026): the top bar's weather shown or hidden, °C or °F.
    weather: <WeatherSettings />,
    // Birthdays (20 Dec 2026): my birthday and whether colleagues are told.
    birthday: (
      <section id="birthday" className="card card-pad scroll-mt-36 lg:scroll-mt-20" aria-labelledby="birthday-heading">
        <SettingCardTitle id="birthday-heading" icon="cake">
          {t('Birthday')}
        </SettingCardTitle>
        <div className="border-t border-line pt-4">
          <MyBirthdaySettings />
        </div>
      </section>
    ),
    // Projects: "Show my projects only" (administrators and company Managers).
    'my-projects': <MyProjectsSettings />,
    // 1.23: Microsoft Teams — my own Microsoft account makes my meetings' Teams links (when the site has them).
    'microsoft-teams': <MicrosoftTeamsSettings />,
  };

  return <MySettingsShell entries={entries} render={(e) => cards[e.id]} profile={<ProfileHeader readOnly={impersonating} />} subtitle={t('Your profile and how the app works for you.')} />;
}
