import { lazy, Suspense, useEffect, useRef, type ComponentType } from 'react';
import { Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { TaskLinkRedirect } from './components/TaskLinkRedirect';
import { ProtectedRoute, returnPathFrom } from './features/auth/ProtectedRoute';
import { AdminRoute, AdminSettingsRoute, AutomaticRulesRoute, RoomApprovalsRoute } from './features/auth/AdminRoute';
import { ClientRoute, HomeRedirect, StaffRoute } from './features/auth/RoleRoutes';
import { landingPathFor } from './features/auth/client-routes';
import { AppShell } from './components/AppShell';
import { useAuthStore } from './stores/auth-store';
import { usePageMeta } from './lib/page-meta';
import { useManifestLink } from './lib/manifest-link';
import { useNoticeOpen } from './lib/notice-open';
import { loadWithRecovery, pageUpdateWatcher } from './lib/update-recovery';
// Dec 2026: Meeting rooms on/off (System Settings) — the rooms pages say "Meeting rooms are turned off" while off.
import { RoomsGate } from './components/rooms-switch/RoomsGate';
import { TabOfflineGate } from './components/offline/NeedsInternet';
import { ImpersonationBar, ImpersonationNotice } from './components/impersonation/ImpersonationBar';
import { SiteRestoringScreen } from './components/SiteRestoringScreen';
import { useLanguageGate } from './lib/i18n/preview';
import { t } from './lib/i18n';

// Eager: the auth flow + the landing dashboard (first paint on a slow device should not wait
// on a second chunk). Everything else is code-split so a low-resource client only downloads
// and parses the JavaScript for the screen it actually opens.
// 1.23.2: a page's code from an older build (gone after an update) loads the new build instead of failing.
const lazyPage = <T extends string>(load: () => Promise<Record<T, ComponentType>>, name: T) =>
  lazy(loadWithRecovery(() => load().then((m) => ({ default: m[name] }))));

// 1.25.2: the Dashboard loads with its own code too (it was in the script every page loads first).
// Arabic version (Dec 2026): following the account's language (the staff site; 1.41: anyone may choose Arabic).
// Speed pass (Dec 2026): the sign-in page loads on its own (signed-in people never download it); main.tsx starts
// fetching it at once when nobody is signed in on this device.
const LoginPage = lazyPage(() => import('./pages/LoginPage'), 'LoginPage');
const LanguageSync = lazyPage(() => import('./lib/i18n/language-sync'), 'LanguageSync');
const DashboardPage = lazyPage(() => import('./pages/DashboardPage'), 'DashboardPage');
const ForgotPasswordPage = lazyPage(() => import('./pages/ForgotPasswordPage'), 'ForgotPasswordPage');
const ResetPasswordPage = lazyPage(() => import('./pages/ResetPasswordPage'), 'ResetPasswordPage');
const PrivacyPage = lazyPage(() => import('./pages/LegalPages'), 'PrivacyPage');
const TermsPage = lazyPage(() => import('./pages/LegalPages'), 'TermsPage');
const ClientPrivacyPage = lazyPage(() => import('./pages/LegalPages'), 'ClientPrivacyPage');
const BoardPage = lazyPage(() => import('./pages/BoardPage'), 'BoardPage');
const ProjectsPage = lazyPage(() => import('./pages/ProjectsPage'), 'ProjectsPage');
const ProjectDetailPage = lazyPage(() => import('./pages/ProjectDetailPage'), 'ProjectDetailPage');
const NotificationsPage = lazyPage(() => import('./pages/NotificationsPage'), 'NotificationsPage');
const ReportsPage = lazyPage(() => import('./pages/ReportsPage'), 'ReportsPage');
const UsersPage = lazyPage(() => import('./pages/UsersPage'), 'UsersPage');
const CompaniesPage = lazyPage(() => import('./pages/CompaniesPage'), 'CompaniesPage');
// Department Management (20 Dec 2026): every staff member sees departments (the server decides which).
const DepartmentsPage = lazyPage(() => import('./pages/DepartmentsPage'), 'DepartmentsPage');
const DepartmentPage = lazyPage(() => import('./pages/DepartmentPage'), 'DepartmentPage');
// Birthdays (20 Dec 2026): today's birthdays (every staff member) and the Birthdays page (administrators, company Managers).
const BirthdaysTodayPage = lazyPage(() => import('./pages/BirthdaysTodayPage'), 'BirthdaysTodayPage');
const BirthdaysAdminPage = lazyPage(() => import('./pages/BirthdaysAdminPage'), 'BirthdaysAdminPage');
// Monthly reports (20 Dec 2026): the administrators' setup (templates, assignments, settings and distribution).
const MonthlyReportsSetupPage = lazyPage(() => import('./pages/MonthlyReportsSetupPage'), 'MonthlyReportsSetupPage');
// …and the reports themselves: the ones this person writes or reviews, and one report (the server decides who).
const MonthlyReportsPage = lazyPage(() => import('./pages/MonthlyReportsPage'), 'MonthlyReportsPage');
const MonthlyReportPage = lazyPage(() => import('./pages/MonthlyReportPage'), 'MonthlyReportPage');
// Management reports (20 Dec 2026): the consolidated monthly reports (administrators and the distribution lists).
const ManagementReportsPage = lazyPage(() => import('./pages/ManagementReportsPage'), 'ManagementReportsPage');
const ManagementReportPage = lazyPage(() => import('./pages/ManagementReportPage'), 'ManagementReportPage');
const ReportTemplateBuilderPage = lazyPage(() => import('./pages/ReportTemplateBuilderPage'), 'ReportTemplateBuilderPage');
// 1.24 Guest contacts: each company's list of guests (administrators).
const GuestContactsPage = lazyPage(() => import('./pages/GuestContactsPage'), 'GuestContactsPage');
const AdminRoomsPage = lazyPage(() => import('./pages/AdminRoomsPage'), 'AdminRoomsPage');
const RoomsPage = lazyPage(() => import('./pages/RoomsPage'), 'RoomsPage');
const RoomApprovalsPage = lazyPage(() => import('./pages/RoomApprovalsPage'), 'RoomApprovalsPage');
const DoorPage = lazyPage(() => import('./pages/DoorPage'), 'DoorPage');
const DoorConfirmPage = lazyPage(() => import('./pages/DoorConfirmPage'), 'DoorConfirmPage');
const ClientsPage = lazyPage(() => import('./pages/ClientsPage'), 'ClientsPage');
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'), 'SettingsPage');
const MyTasksPage = lazyPage(() => import('./pages/MyTasksPage'), 'MyTasksPage');
const AuditPage = lazyPage(() => import('./pages/AuditPage'), 'AuditPage');
// 1.22.4: System Settings → Error log (administrators).
const ErrorLogPage = lazyPage(() => import('./pages/ErrorLogPage'), 'ErrorLogPage');
const SystemUsagePage = lazyPage(() => import('./pages/SystemUsagePage'), 'SystemUsagePage');
const BackupsPage = lazyPage(() => import('./pages/BackupsPage'), 'BackupsPage');
const SystemSettingsPage = lazyPage(() => import('./pages/SystemSettingsPage'), 'SystemSettingsPage');
const NotificationSchedulingPage = lazyPage(() => import('./pages/NotificationSchedulingPage'), 'NotificationSchedulingPage');
const AiSettingsPage = lazyPage(() => import('./pages/AiSettingsPage'), 'AiSettingsPage');
const ActivityPage = lazyPage(() => import('./pages/ActivityPage'), 'ActivityPage');
const DecisionsPage = lazyPage(() => import('./pages/DecisionsPage'), 'DecisionsPage');
const BookmarksPage = lazyPage(() => import('./pages/BookmarksPage'), 'BookmarksPage');
const StarredPage = lazyPage(() => import('./pages/StarredPage'), 'StarredPage');
// Excel/CSV import (3 Dec 2026): tasks (whoever runs the project), users / guests / projects (administrators).
const ImportPage = lazyPage(() => import('./pages/ImportPage'), 'ImportPage');
const SearchPage = lazyPage(() => import('./pages/SearchPage'), 'SearchPage');
const CalendarPage = lazyPage(() => import('./pages/CalendarPage'), 'CalendarPage');
const TimelinePage = lazyPage(() => import('./pages/TimelinePage'), 'TimelinePage');
const WorkloadPage = lazyPage(() => import('./pages/WorkloadPage'), 'WorkloadPage');
// Administrators and the people who run a project (it sends anyone else to the dashboard).
const ManagementRoute = lazyPage(() => import('./pages/ManagementPage'), 'ManagementRoute');
const PerformancePage = lazyPage(() => import('./pages/PerformancePage'), 'PerformancePage');
// Door screen templates (Dec 2026): System Settings → Door screens (administrators).
const DoorScreensSettingsPage = lazyPage(() => import('./pages/DoorScreensSettingsPage'), 'DoorScreensSettingsPage');
const WeatherSettingsPage = lazyPage(() => import('./pages/WeatherSettingsPage'), 'WeatherSettingsPage');
const SmsSettingsPage = lazyPage(() => import('./pages/SmsSettingsPage'), 'SmsSettingsPage');
// Automatic rules (15 Dec 2026): System Settings → Automatic rules (administrators).
const AutomaticRulesPage = lazyPage(() => import('./pages/AutomaticRulesPage'), 'AutomaticRulesPage');
const SmsLogPage = lazyPage(() => import('./pages/SmsLogPage'), 'SmsLogPage');
const WhatsAppSettingsPage = lazyPage(() => import('./pages/WhatsAppSettingsPage'), 'WhatsAppSettingsPage');
const EmailLogPage = lazyPage(() => import('./pages/EmailLogPage'), 'EmailLogPage');
const RoomScreenPage = lazyPage(() => import('./pages/RoomScreenPage'), 'RoomScreenPage');
const KpiTargetsPage = lazyPage(() => import('./pages/KpiTargetsPage'), 'KpiTargetsPage');
const MeetingsPage = lazyPage(() => import('./pages/MeetingsPage'), 'MeetingsPage');
const MeetingDetailPage = lazyPage(() => import('./pages/MeetingDetailPage'), 'MeetingDetailPage');
const MeetingSeriesPage = lazyPage(() => import('./pages/MeetingSeriesPage'), 'MeetingSeriesPage');
const MyActionItemsPage = lazyPage(() => import('./pages/MyActionItemsPage'), 'MyActionItemsPage');
// Takes props (see ChatRoute), so it is loaded with its own type rather than through lazyPage.
const ChatPage = lazy(loadWithRecovery(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage }))));
const ProfilePage = lazyPage(() => import('./pages/ProfilePage'), 'ProfilePage');
const MicoAiPage = lazyPage(() => import('./pages/MicoAiPage'), 'MicoAiPage');
const TemplatesPage = lazyPage(() => import('./pages/TemplatesPage'), 'TemplatesPage');
const RecycleBinPage = lazyPage(() => import('./pages/RecycleBinPage'), 'RecycleBinPage');
const ArchivedTasksPage = lazyPage(() => import('./pages/ArchivedTasksPage'), 'ArchivedTasksPage');
// A client's read-only page for one shared project (no staff sign-in, no app shell).
const ClientViewPage = lazyPage(() => import('./pages/ClientViewPage'), 'ClientViewPage');
const AboutPage = lazyPage(() => import('./pages/AboutPage'), 'AboutPage');
// Temporary: the forms manager moves to the Templates page's "Inspection forms" tab (not in the menu).
// One inspection: carried out on a phone (it keeps working without signal) or at a desk.
const InspectionPage = lazyPage(() => import('./pages/InspectionPage'), 'InspectionPage');
// 1.23 The Client portal: client accounts only, in its own small shell (none of the staff app mounts).
// One file for all its pages (pages/portal/index.ts), fetched once.
const loadPortal = () => import('./pages/portal');
const PortalShell = lazyPage(loadPortal, 'PortalShell');
const PortalHomePage = lazyPage(loadPortal, 'PortalHomePage');
const PortalProjectLayout = lazyPage(loadPortal, 'PortalProjectLayout');
const PortalProjectIndex = lazyPage(loadPortal, 'PortalProjectIndex');
const PortalProgressTab = lazyPage(loadPortal, 'PortalProgressTab');
const PortalTaskPage = lazyPage(loadPortal, 'PortalTaskPage');
const PortalMeetingsTab = lazyPage(loadPortal, 'PortalMeetingsTab');
const PortalMeetingPage = lazyPage(loadPortal, 'PortalMeetingPage');
const PortalMeetingLink = lazyPage(loadPortal, 'PortalMeetingLink');
const PortalNotificationsPage = lazyPage(loadPortal, 'PortalNotificationsPage');
const PortalSettingsPage = lazyPage(loadPortal, 'PortalSettingsPage');
// Training Center: the portal's Help & training (courses for clients).
const PortalTrainingPage = lazyPage(loadPortal, 'PortalTrainingPage');
const PortalTrainingCoursePage = lazyPage(loadPortal, 'PortalTrainingCoursePage');
const PortalTrainingLessonPage = lazyPage(loadPortal, 'PortalTrainingLessonPage');
// Training Center: My training, a course and a lesson (staff); the Training Center itself (Training managers and
// administrators; people who run a project: their team's reports); the public certificate check.
const MyTrainingPage = lazyPage(() => import('./pages/training/MyTrainingPage'), 'MyTrainingPage');
const CoursePage = lazyPage(() => import('./pages/training/CoursePage'), 'CoursePage');
const LessonPage = lazyPage(() => import('./pages/training/LessonPage'), 'LessonPage');
const AppreciationsPage = lazy(loadWithRecovery(() => import('./pages/AppreciationsPage').then((m) => ({ default: m.AppreciationsPage }))));
const MyAppreciationsPage = lazy(loadWithRecovery(() => import('./pages/MyAppreciationsPage').then((m) => ({ default: m.MyAppreciationsPage }))));
const TrainingCenterPage = lazy(loadWithRecovery(() => import('./pages/training/TrainingCenterPage')));
const CourseEditorPage = lazy(loadWithRecovery(() => import('./pages/training/CourseEditorPage')));
const VerifyPage = lazyPage(() => import('./pages/training/VerifyPage'), 'VerifyPage');

/** Lightweight fallback while a route chunk loads — no layout shift, respects reduced motion. */
function RouteFallback() {
  return (
    <div className="grid min-h-[40vh] place-items-center text-sm text-ink-3" role="status" aria-live="polite">
      <span className="animate-pulse motion-reduce:animate-none">{t('Loading…')}</span>
    </div>
  );
}

/**
 * /login: once signed in, continue to the page that was originally asked for (deep links survive
 * sign-in) — on the right side for the account: a client lands on the portal (or the portal page
 * asked for; an invitation's /meetings/<id> link opens that meeting there), staff never on it.
 */
function LoginRoute() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const location = useLocation();
  return isAuthenticated ? <Navigate to={landingPathFor(user, returnPathFrom(location.state, user?.id))} replace /> : <LoginPage />;
}

/**
 * /chat, optionally asked to open something: ?dm=<user id> (a person picked in the search) or
 * ?conversation=<id> (a notification). Once it is open the address is tidied back to /chat.
 */
function ChatRoute() {
  const [params, setParams] = useSearchParams();
  // Another person's session taken over from another tab starts a fresh chat page: nothing waiting to be
  // sent by the last person carries over.
  const userId = useAuthStore((s) => s.user?.id);
  return (
    <ChatPage
      key={userId}
      startDirectWith={params.get('dm')}
      openConversationId={params.get('conversation')}
      onOpened={() => setParams({}, { replace: true })}
    />
  );
}

/**
 * 1.23.2: once a newer build is deployed (lib/update-recovery checks on focus and every 10 minutes), the
 * next move to another page is a full page load there — the new build, never an old page's missing code.
 */
function useFullLoadAfterUpdate() {
  const location = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    pageUpdateWatcher()?.navigate(`${location.pathname}${location.search}${location.hash}`);
    // Another page only (a filter typed into the address's query is not a move).
  }, [location.pathname]);
}

export function App() {
  // Tab title per page, and noindex on everything that isn't a public page.
  usePageMeta();
  // Installable website (13 Nov): the manifest on staff pages only (never a client's).
  useManifestLink();
  useFullLoadAfterUpdate();
  // 1.28: a tapped notice moves this page inside the app (public/sw.js asks), so unsaved work stays.
  useNoticeOpen();
  // Arabic version (Dec 2026): the page's language follows the account (anyone may choose Arabic, 1.41); a
  // change draws the whole page again in the new language (no reload).
  const followAccountLanguage = useLanguageGate();
  const { pathname } = useLocation();
  const routes = (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route path="/forgot" element={<ForgotPasswordPage />} />
        <Route path="/reset" element={<ResetPasswordPage />} />
        {/* Public: linked from sign-in and the phone app (store listing needs a privacy policy address). */}
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        {/* Public too: the clients' privacy notice, linked from the client page (no sign-in of any kind). */}
        <Route path="/privacy/client" element={<ClientPrivacyPage />} />
        {/* A shared client follows one project: outside the staff sign-in and the app shell. */}
        <Route path="/client/:token" element={<ClientViewPage />} />
        {/* Training Center: anyone with a certificate's code checks it here (no sign-in, no shell). */}
        <Route path="/verify" element={<VerifyPage />} />
        <Route path="/verify/:code" element={<VerifyPage />} />
        {/* 1.28 Meeting rooms: a door screen on a tablet's browser — paired with a code, its own token (no sign-in, no shell). */}
        <Route path="/door" element={<DoorPage />} />
        <Route element={<ProtectedRoute />}>
          {/* 1.23 The Client portal: a client account sees only these pages, in their own shell. */}
          <Route element={<ClientRoute />}>
            <Route element={<PortalShell />}>
              <Route path="/portal" element={<PortalHomePage />} />
              {/* 1.23.7 The bell's Notifications and the client's notification switches. */}
              <Route path="/portal/notifications" element={<PortalNotificationsPage />} />
              <Route path="/portal/settings" element={<PortalSettingsPage />} />
              {/* Training Center: Help & training. */}
              <Route path="/portal/training" element={<PortalTrainingPage />} />
              <Route path="/portal/training/courses/:id" element={<PortalTrainingCoursePage />} />
              <Route path="/portal/training/courses/:courseId/lessons/:lessonId" element={<PortalTrainingLessonPage />} />
              {/* An invitation email's meeting (/meetings/<id>, sent here by StaffRoute). */}
              <Route path="/portal/meetings/:meetingId" element={<PortalMeetingLink />} />
              <Route path="/portal/projects/:projectId" element={<PortalProjectLayout />}>
                <Route index element={<PortalProjectIndex />} />
                <Route path="progress" element={<PortalProgressTab />} />
                <Route path="tasks/:taskId" element={<PortalTaskPage />} />
                <Route path="meetings" element={<PortalMeetingsTab />} />
                <Route path="meetings/:meetingId" element={<PortalMeetingPage />} />
                <Route path="*" element={<PortalProjectIndex />} />
              </Route>
              <Route path="/portal/*" element={<Navigate to="/portal" replace />} />
            </Route>
          </Route>
          {/* The staff app: a client account is sent to the portal before any of it mounts. */}
          <Route element={<StaffRoute />}>
          {/* Owner request (4 Dec 2026): a room's tablet screen, live and view only, on a page of its own (administrators). */}
          <Route element={<AdminSettingsRoute />}>
            <Route path="/admin/rooms/:id/screen" element={<RoomScreenPage />} />
          </Route>
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/board" element={<BoardPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            {/* Task archive: a project's archived tasks (read-only; Unarchive for whoever runs it). */}
            <Route path="/projects/:id/archived" element={<ArchivedTasksPage />} />
            <Route path="/my-tasks" element={<MyTasksPage />} />
            {/* SMS alerts (11 Dec 2026): the link in a Super Urgent SMS opens the task in My Tasks. */}
            <Route path="/tasks/:taskId" element={<TaskLinkRedirect />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/timeline" element={<TimelinePage />} />
            <Route path="/workload" element={<WorkloadPage />} />
            <Route path="/management" element={<ManagementRoute />} />
            {/* Project KPIs and User KPIs: my own, or a person's (their projects' managers and administrators; the server decides). */}
            <Route path="/performance" element={<PerformancePage />} />
            <Route path="/performance/:userId" element={<PerformancePage />} />
            <Route path="/meetings" element={<MeetingsPage />} />
            <Route path="/decisions" element={<DecisionsPage />} />
            <Route path="/meetings/series/:id" element={<MeetingSeriesPage />} />
            <Route path="/meetings/:id" element={<MeetingDetailPage />} />
            <Route path="/my-action-items" element={<MyActionItemsPage />} />
            <Route path="/templates" element={<TemplatesPage />} />
            {/* Recycle Bin: admins and the people who run a project (the server decides what each one sees). */}
            <Route path="/recycle-bin" element={<RecycleBinPage />} />
            <Route path="/chat" element={<ChatRoute />} />
            <Route path="/mico-ai" element={<MicoAiPage />} />
            <Route path="/activity" element={<ActivityPage />} />
            <Route path="/bookmarks" element={<BookmarksPage />} />
            <Route path="/starred" element={<StarredPage />} />
            <Route path="/import" element={<ImportPage />} />
            {/* 1.28 Meeting rooms: find and book a room (staff). */}
            <Route path="/rooms" element={<RoomsGate><RoomsPage /></RoomsGate>} />
            {/* 1.28: a door screen's QR code, confirmed on the signed-in phone. */}
            <Route path="/door/confirm/:token" element={<RoomsGate><DoorConfirmPage /></RoomsGate>} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/departments" element={<DepartmentsPage />} />
            <Route path="/departments/:id" element={<DepartmentPage />} />
            <Route path="/birthdays" element={<BirthdaysTodayPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/about" element={<AboutPage />} />
            {/* Inspection forms live on the Templates page; the early address still opens them. */}
            <Route path="/inspection-forms" element={<Navigate to="/templates?tab=inspections" replace />} />
            <Route path="/inspections/:id" element={<InspectionPage />} />
            {/* Training Center: My training, courses and lessons; the Training Center (the server decides who). */}
            <Route path="/training" element={<MyTrainingPage />} />
            <Route path="/training/courses/:id" element={<CoursePage />} />
            <Route path="/training/courses/:courseId/lessons/:lessonId" element={<LessonPage />} />
            <Route path="/training/manage" element={<TrainingCenterPage />} />
            <Route path="/training/manage/courses/:id" element={<CourseEditorPage />} />
            {/* 1.24.0 Employee Appreciation: My appreciations (anyone on staff); the Appreciations page (administrators
                and Appreciation managers — the server decides, the page says so to anyone else). */}
            <Route path="/appreciations/mine" element={<MyAppreciationsPage />} />
            <Route path="/admin/appreciations" element={<AppreciationsPage />} />
            {/* Monthly reports (20 Dec 2026): the reports this person writes or reviews, and one report (404 for anyone else). */}
            <Route path="/monthly-reports" element={<MonthlyReportsPage />} />
            <Route path="/monthly-reports/:id" element={<MonthlyReportPage />} />
            {/* Management reports (20 Dec 2026): the consolidated reports this person may see (404 for anyone else). */}
            <Route path="/management-reports" element={<ManagementReportsPage />} />
            <Route path="/management-reports/:id" element={<ManagementReportPage />} />
            <Route element={<AdminRoute />}>
              <Route path="/reports" element={<ReportsPage />} />
            </Route>
            {/* Manager role (10 Dec 2026): administrators and company Managers (their companies' rooms). */}
            {/* Birthdays: administrators (closed in Manager View) and company Managers (their own companies). */}
            <Route element={<RoomApprovalsRoute />}>
              <Route path="/admin/birthdays" element={<BirthdaysAdminPage />} />
            </Route>
            <Route element={<RoomApprovalsRoute />}>
              <Route path="/admin/room-approvals" element={<RoomsGate><RoomApprovalsPage /></RoomsGate>} />
            </Route>
            {/* Automatic rules (owner, 15 Dec 2026): administrators and company Managers (their companies' rules). */}
            <Route element={<AutomaticRulesRoute />}>
              <Route path="/admin/settings/rules" element={<AutomaticRulesPage />} />
            </Route>
            {/* The Admin menu's pages — closed while Manager View is on (it says so, with Turn off). */}
            <Route element={<AdminSettingsRoute />}>
              <Route path="/admin/settings" element={<SystemSettingsPage />} />
              <Route path="/admin/settings/notifications" element={<NotificationSchedulingPage />} />
              <Route path="/admin/settings/kpis" element={<KpiTargetsPage />} />
              <Route path="/admin/settings/door-screens" element={<DoorScreensSettingsPage />} />
              {/* Weather (16 Dec 2026): on or off, and the companies' and buildings' cities. */}
              <Route path="/admin/settings/weather" element={<WeatherSettingsPage />} />
              {/* SMS alerts for Super Urgent tasks (11 Dec 2026). */}
              <Route path="/admin/settings/sms" element={<SmsSettingsPage />} />
              <Route path="/admin/settings/sms/log" element={<SmsLogPage />} />
              {/* WhatsApp notifications (15 Dec 2026): urgent alerts by WhatsApp as well as SMS. */}
              <Route path="/admin/settings/whatsapp" element={<WhatsAppSettingsPage />} />
              {/* Failed emails tried again (12 Dec 2026): the Email log, with Send again. */}
              <Route path="/admin/settings/email-log" element={<EmailLogPage />} />
              <Route path="/admin/ai" element={<AiSettingsPage />} />
              <Route path="/admin/audit" element={<AuditPage />} />
              <Route path="/admin/error-log" element={<ErrorLogPage />} />
              {/* System Usage & Storage (23 Dec 2026): the hosting space and what uses it. */}
              <Route path="/admin/system-usage" element={<SystemUsagePage />} />
              {/* Backup and recovery (23 Dec 2026): copies, settings, Check this copy and one-click Restore. */}
              <Route path="/admin/backups" element={<BackupsPage />} />
              <Route path="/admin/users" element={<UsersPage />} />
              <Route path="/admin/companies" element={<CompaniesPage />} />
              <Route path="/admin/guests" element={<GuestContactsPage />} />
              <Route path="/admin/rooms" element={<RoomsGate><AdminRoomsPage /></RoomsGate>} />
              <Route path="/admin/clients" element={<ClientsPage />} />
              {/* Monthly reports (20 Dec 2026): templates, assignments, settings and distribution. */}
              <Route path="/admin/monthly-reports" element={<MonthlyReportsSetupPage />} />
              <Route path="/admin/monthly-reports/templates/:id" element={<ReportTemplateBuilderPage />} />
            </Route>
          </Route>
          </Route>
        </Route>
        {/* An unknown address: the dashboard (staff, or sign-in first) — a client's portal home. */}
        <Route path="*" element={<HomeRedirect />} />
      </Routes>
    </Suspense>
  );
  // Offline app (Task 16): a normal tab opened with no internet shows "This page needs internet…" (never the installed app).
  return (
    <>
      {/* Sign in as (12 Dec 2026): the red bar on every page while an administrator is signed in as someone. */}
      <ImpersonationBar />
      <ImpersonationNotice />
      {/* Backup and recovery (23 Dec 2026): "The site is being restored" over every page while a restore runs. */}
      <SiteRestoringScreen />
      <TabOfflineGate path={pathname}>{routes}</TabOfflineGate>
      {/* Arabic version: the account’s language, followed on the staff site (its code loads then). */}
      {followAccountLanguage ? (
        <Suspense fallback={null}>
          <LanguageSync />
        </Suspense>
      ) : null}
    </>
  );
}
