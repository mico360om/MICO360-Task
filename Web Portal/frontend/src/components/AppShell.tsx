import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Outlet, useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { Sidebar, SidebarBody } from './Sidebar';
import { useManagementLink } from '../lib/useManagementLink';
import { ChatSoundNotifier } from './ChatSoundNotifier';
import { MeetingReminderPopup } from './MeetingReminderPopup';
import { useMyAppreciations } from './appreciation/useMyAppreciations';
import { APPRECIATIONS_ME_KEY } from '../api/appreciations';
import { UpdateToast } from './UpdateToast';
import { InstallPromptHost } from './install/InstallPromptHost';
import { GlobalSearch } from './GlobalSearch';
import { loadWithRecovery } from '../lib/update-recovery';

// 1.25.2: the task panel (and everything in it) loads the first time a task is opened, not with every page.
const TaskDrawerContainer = lazy(loadWithRecovery(() => import('./TaskDrawerContainer').then((m) => ({ default: m.TaskDrawerContainer }))));
import { useTaskStepper } from '../lib/useTaskStepper';
import { useTaskSteps } from '../lib/task-steps';
import { SystemClock } from './SystemClock';
import { NotificationsBell } from './NotificationsBell';
import { NewTaskButton } from './NewTaskButton';
import { StarsProvider } from './stars/StarsProvider';
import { CurrentProjectProvider } from './CurrentProject';
import { SyncIndicator, SyncPanelSlot } from './offline/LazyOffline';
import { OnlineOnlyGate } from './offline/NeedsInternet';
import { ProfileMenu } from './ProfileMenu';
import { flushOfflineQueue } from '../lib/offline-replay';
import { onCreatedId } from '../lib/offline/created-ids';
import { LazyInspectionSync } from './inspections/LazyInspectionSync';
import { invalidateTaskQueries } from '../lib/task-cache';
import { useAuthStore } from '../stores/auth-store';
import { MenuDrawer } from './MenuDrawer';
import { ShortcutProvider } from './shortcuts/ShortcutProvider';
import { LanguageShortcut } from './i18n/LanguageSwitch';
import { SheetSwitches, TopBarSwitches } from './topbar/TopBarSwitches';
import { LazyTopBarWeather } from './weather/LazyTopBarWeather';
import { useLanguageSwitchShown } from '../lib/i18n/preview';
import { AppFooter } from './AppFooter';
import { useChatBadge } from '../lib/useChatBadge';
import { useQuery } from '@tanstack/react-query';
import { BottomTabs } from './phone/BottomTabs';
import { SheetHandle } from './phone/SheetHandle';
import { myTasksDue, useIsPhone } from '../lib/phone';
import { dashboardApi, PRIORITIES_KEY } from '../api/dashboard';
import { apiClient } from '../api/client';
import { pageFrameClass, pageLayout } from '../lib/page-layout';
import { useMyCompanies } from '../hooks/useMyCompanies';
import { CompanyPicker } from './company/CompanyPicker';
import { CompanyNotice } from './company/CompanyNotice';
import { ArchivedProjectNotice } from './projects/ArchivedProjectNotice';
import { DatabaseBusyNotice } from './DatabaseBusyNotice';
import { TwoStepOffBanner } from './settings/TwoStepOffBanner';
import { WebPushBanner } from './settings/WebPushBanner';
import { isImpersonating } from '../lib/impersonation';
import { ArchivedCompanyState } from './company/ArchivedCompanyState';
import { TaskNoticeToast } from './TaskNoticeToast';
import { BinUndoToast } from './recycle-bin/BinUndoToast';
import { ArchiveUndoToast } from './task-archive/ArchiveUndoToast';
import { useDensitySync } from '../lib/density';
import { useAppearanceSync } from '../lib/appearance';
import { useThemeSync } from '../lib/theme';
import { useTrainingAccess } from './training/training-queries';
import { useMonthlyMenu, type MonthlyMenu } from '../lib/monthly-reports-access';
import { ProfileGuideHost } from './profile-setup/ProfileGuideHost';
import { StaffTour } from './training/Tour';
import { ManagerViewBadge } from './ManagerViewBadge';
import { LazyAppreciationLayer, LazyBirthdayLayer, LazySpecialDayChip, LazySpecialDayRibbon } from './appreciation/LazyAppreciation';
import { useEffectiveAdmin, useManagerViewSync } from '../lib/manager-view';
import { useLiveConfig, useRoomsEnabled } from '../lib/rooms-enabled';
import { NeedsInternetNotice } from './offline/NeedsInternetNotice';
import { t } from '../lib/i18n';
import { AiFilesProvider } from './ai-files/ai-files';

/** The pages that still open when all of someone's companies are archived. */
const OPEN_WHEN_ARCHIVED = ['/settings', '/profile', '/about'];
const opensWhenArchived = (path: string) => OPEN_WHEN_ARCHIVED.some((p) => path === p || path.startsWith(`${p}/`));

/**
 * The phone's full menu (owner 15 Dec 2026: a real app on a phone): More on the tab bar opens it as a sheet rising
 * from the bottom — everything the side menu has (the tab bar holds Home, My Tasks, Meetings and Chat). A dialog:
 * focus moves into it and stays there, Escape, the Close button, a tap outside, dragging it down or choosing a page
 * dismiss it, and focus then returns to More.
 */
function MoreSheet({ isAdmin, adminMenu, canLead, companyManager, chatUnread, trainingOverdue, appreciations, roomsEnabled, monthlyMenu, onClose }: { isAdmin: boolean; adminMenu: boolean; canLead: boolean; companyManager: boolean; chatUnread: number; trainingOverdue: number; appreciations: boolean; roomsEnabled: boolean; monthlyMenu: MonthlyMenu; onClose: () => void }) {
  return (
    <MenuDrawer className="md:hidden" placement="sheet" label={t('Menu')} onClose={onClose}>
      {(close) => (
        <>
          <SheetHandle onClose={close} />
          <div className="flex flex-none items-center justify-between px-4 pb-1">
            <h2 className="font-display text-lg font-bold text-ink">{t('More')}</h2>
            <button
              type="button"
              onClick={close}
              aria-label={t('Close menu')}
              className="-me-2 grid h-10 w-10 place-items-center rounded-full text-ink-2 transition-colors hover:bg-ground hover:text-ink"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          {/* Owner, Dec 2026: Language and Look — on a phone the top bar has room for three icons, so they are here. */}
          <SheetSwitches />
          <nav aria-label={t('Main')} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
            <SidebarBody isAdmin={isAdmin} adminMenu={adminMenu} canLead={canLead} companyManager={companyManager} chatUnread={chatUnread} trainingOverdue={trainingOverdue} appreciations={appreciations} roomsEnabled={roomsEnabled} monthlyMenu={monthlyMenu} onNavigate={close} sheet />
          </nav>
          {/* Companies: on the smallest phones the top bar has no room for the picker — it is here. */}
          <CompanyPicker place="menu" />
        </>
      )}
    </MenuDrawer>
  );
}

/** Authenticated app layout: role-aware sidebar + glass top header + routed content (T6.1). */
export function AppShell() {
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const location = useLocation();
  // A link to another page opens it at its top (sb3 4b): the window kept the last page's scroll, so a
  // short page (My Action Items) opened with its title under the sticky top bar. Not for a place on a
  // page (#…: the page scrolls there itself), a change within the page (filters), or Back and Forward.
  // At once (the site scrolls smoothly otherwise), before the page's own effects — but after its layout
  // effects: a page that scrolls the window when it opens must do so in an effect, not a layout effect.
  const navigationType = useNavigationType();
  useLayoutEffect(() => {
    if (navigationType === 'POP' || location.hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    // Only a new page: its path, never its query or hash alone.
  }, [location.pathname]);
  const qc = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Phone app (15 Dec 2026): the tab bar, its More sheet, and the My Tasks badge (what is due now — the Dashboard's
  // priority counts, asked for on a phone only).
  const isPhone = useIsPhone();
  const dueCounts = useQuery({ queryKey: PRIORITIES_KEY, queryFn: () => dashboardApi(apiClient).priorities(), enabled: isPhone, staleTime: 60_000 }).data?.counts;
  const tasksDue = myTasksDue(dueCounts);
  // No floating New task over a conversation (its box is at the bottom), nor on the Meetings list, whose own
  // + New meeting is the page's + button (two + buttons on a phone confused).
  const fabHidden = /^\/(chat|mico-ai)(\/|$)/.test(location.pathname) || /^\/meetings\/?$/.test(location.pathname);
  // Unread chat messages, live: on the sidebar's Chat icon and, on a phone, the menu button.
  const chatUnread = useChatBadge();
  // Rows (compact / comfortable / detailed) and, 1.23.8, the folded menu and board column width: the
  // account's choices, put on <html> once they arrive.
  useDensitySync();
  useAppearanceSync();
  // 1.40: light, dark or Auto — the account's choice, so it follows the person to every browser.
  useThemeSync();
  // Manager View (owner, 10 Nov): an administrator's switch, read once per sign-in; while on, no Admin menu.
  useManagerViewSync();
  const adminMenu = useEffectiveAdmin();
  // 1.24.0 Employee Appreciation: today's appreciations (the popup) and whether the Appreciations page is theirs.
  const appreciations = useMyAppreciations().data?.canManage === true;
  // How wide this page is (capped at 1680px unless it is built around a wide grid — the list is in
  // lib/page-layout.ts) and whether it sizes itself to the window. The top bar, the page and the
  // footer share one frame, so their edges line up on any screen.
  const { wide, fitsWindow } = pageLayout(location.pathname);
  const frame = pageFrameClass(wide);
  // The Management page's link: administrators and the people who run a project (until the server
  // answers, what it said last time — the link no longer pops in and shifts the menu).
  const canLead = useManagementLink();
  // Manager role (10 Dec 2026): a company Manager has Reports and Room approvals in the menu (their companies').
  const companyManager = useAuthStore((s) => s.isCompanyManager());
  // Training Center: overdue courses, a red count on the menu's Training (the server's number; none until it answers).
  const overdue = useTrainingAccess().data?.overdue;
  const trainingOverdue = typeof overdue === 'number' ? overdue : 0;
  // Monthly reports (20 Dec 2026): Monthly reports and Management reports in the menu, as the server answers.
  const monthlyMenu = useMonthlyMenu();
  // Companies: someone whose companies are all archived sees one card instead of the page ("archived
  // means no access"); Settings, Profile and About still open. Administrators never.
  const allArchived = useMyCompanies().data?.allArchived === true;
  const showArchived = allArchived && !opensWhenArchived(location.pathname);
  // Global task drawer: any page/command can open a task by putting ?task=<id> in the URL.
  const [searchParams, setSearchParams] = useSearchParams();
  const openTaskId = searchParams.get('task');
  // Offline app: a task made offline opened under its client id — once sent, the address names its real id.
  useEffect(
    () =>
      onCreatedId((clientId, realId) =>
        setSearchParams(
          (prev) => {
            if (prev.get('task') !== clientId) return prev;
            const next = new URLSearchParams(prev);
            next.set('task', realId);
            return next;
          },
          { replace: true },
        ),
      ),
    [setSearchParams],
  );
  // 1.25.0 (review I2): a bookmark opens a task at a comment (…&task=<id>&comment=<id>). The comment belongs to the
  // task it came with: when another task opens (Next, a notification, search — they change only task=), it is
  // left behind instead of following the person to tasks that don't have it.
  const commentParam = searchParams.get('comment');
  const commentPair = useRef<{ comment: string | null; task: string | null }>({ comment: commentParam, task: openTaskId });
  if (commentPair.current.comment !== commentParam) commentPair.current = { comment: commentParam, task: openTaskId };
  const focusCommentId = commentParam && commentPair.current.task === openTaskId ? commentParam : null;
  useEffect(() => {
    if (!commentParam || commentPair.current.task === openTaskId) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('comment');
        return next;
      },
      { replace: true },
    );
  }, [commentParam, openTaskId, setSearchParams]);
  // Previous / Next through the list the task was opened from (a board, My Tasks, Search, a calendar day).
  const stepper = useTaskStepper(openTaskId);
  const closeTask = () => {
    useTaskSteps.getState().settle();
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('task');
        // 1.23: the file a search result marked goes with the task (review M8); 1.23.3: the checklist item too.
        next.delete('file');
        next.delete('item');
        // 1.25.0: and the comment a bookmark opened it at.
        next.delete('comment');
        // 1.23.6: and the external contact.
        next.delete('contact');
        return next;
      },
      { replace: true },
    );
  };

  // Dec 2026: Meeting rooms on/off (System Settings) — the menu follows /config, read again when an administrator changes it.
  useLiveConfig();
  const roomsEnabled = useRoomsEnabled();
  // Keyboard shortcuts (Dec 2026 update): G then a letter opens a page; Alt+Shift+L (the language) is listed only for
  // the people the Arabic preview allows.
  const navigate = useNavigate();
  const languageShown = useLanguageSwitchShown();
  const hiddenShortcuts = useMemo(() => (languageShown ? [] : (['language'] as const)), [languageShown]);

  // Offline sync (Epic C): replay the signed-in user's queued changes — on load, when the browser
  // comes back online and when the tab is shown again — then refresh the task views they changed.
  // (Only one tab flushes at a time; see flushOfflineQueue.)
  useEffect(() => {
    async function flush() {
      if (!navigator.onLine) return;
      const res = await flushOfflineQueue();
      if (res.synced > 0) {
        void invalidateTaskQueries(qc);
        void qc.invalidateQueries({ queryKey: APPRECIATIONS_ME_KEY }); // 1.24.0: an offline Accept was sent
      }
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void flush();
    };
    void flush();
    window.addEventListener('online', flush);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', flush);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [qc]);

  return (
    <ShortcutProvider navigate={navigate} hidden={hiddenShortcuts}>
    <LanguageShortcut />
    {/* The project the open page shows: "New task" starts in it. */}
    <CurrentProjectProvider>
    {/* AI lane D: which AI buttons (Translate, Read this file) this person has. */}
    <AiFilesProvider>
    {/* Starred items: this person's own stars, read once for every card and row. */}
    <StarsProvider>
    <div className="flex min-h-screen">
      <ChatSoundNotifier />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-brand focus:px-3 focus:py-2 focus:text-sm focus:text-white"
      >
        {t('Skip to content')}
      </a>

      <Sidebar isAdmin={isAdmin()} adminMenu={adminMenu} canLead={canLead} companyManager={companyManager} chatUnread={chatUnread} trainingOverdue={trainingOverdue} appreciations={appreciations} roomsEnabled={roomsEnabled} monthlyMenu={monthlyMenu} />

      {/* Mobile drawer */}
      {drawerOpen ? <MoreSheet isAdmin={isAdmin()} adminMenu={adminMenu} canLead={canLead} companyManager={companyManager} chatUnread={chatUnread} trainingOverdue={trainingOverdue} appreciations={appreciations} roomsEnabled={roomsEnabled} monthlyMenu={monthlyMenu} onClose={() => setDrawerOpen(false)} /> : null}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* 56px tall, like the sidebar's logo row beside it: their bottom lines meet as one. Its
            contents sit in the page's frame (same edges as the page and the footer). On a touch
            screen its buttons are 44px (a finger's size); on a phone the gaps are a little tighter
            so the search box keeps room for a word at 320px. */}
        <header data-app-header className="keyboard-unstick glass sticky top-0 z-30 h-14 flex-none border-b border-line phone:h-[3.25rem]">
          <div className={`${frame} flex h-full items-center justify-between gap-2 sm:gap-3`}>
            <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
              {/* Beside the slim tablet menu there is room for the clock again (it was hidden at 768–1023). */}
              <span className="hidden sm:block">
                <SystemClock />
              </span>
              <GlobalSearch />
              {/* Companies: only for people with two or more (else nothing at all). */}
              <CompanyPicker />
            </div>
            <div className="flex flex-none items-center gap-1.5 sm:gap-2">
              {/* 1.27.0: "Appreciated today" on the person's special day (only they see it). */}
              <LazySpecialDayChip />
              <ManagerViewBadge />
              {/* Offline app (Task 15): the installed app's offline chip (opens the Sync panel); a tab keeps SyncStatus. */}
              <SyncIndicator />
              {/* The header's N is the fallback: a page with its own "New …" takes the key. */}
              {/* On a phone it floats above the tab bar (a real app's "+"), bottom right — one button, so N and ?new=task
                  still have one home. The top bar there has no blur: a blurred bar would hold it inside itself. */}
              <span data-tour="new-task" data-phone-fab className={`inline-flex phone:fixed phone:bottom-[calc(4.5rem+env(safe-area-inset-bottom)+var(--install-prompt-room,0px))] phone:end-4 phone:z-30 ${fabHidden ? 'phone:hidden' : ''}`}>
                <NewTaskButton size="sm" compact fab={isPhone} shortcutPriority={0} openFromAddress className="touch-wide:!min-h-11 touch-wide:!min-w-11" />
              </span>
              <span className="hidden h-6 w-px bg-line sm:block" aria-hidden="true" />
              {/* Weather (owner, 16 Dec 2026): the company's city, beside Language and Look (hidden on the narrowest phones). */}
              <span data-topbar-weather-slot className="inline-flex empty:hidden max-[22.49em]:hidden">
                <LazyTopBarWeather />
              </span>
              {/* Owner, Dec 2026: Language and Look, each person's own (a phone has them at the top of More). */}
              {isPhone ? null : <TopBarSwitches />}
              <span data-tour="notifications" className="inline-flex">
                <NotificationsBell />
              </span>
              <ProfileMenu canLead={canLead} />
            </div>
          </div>
          <LazySpecialDayRibbon />
        </header>

        {/* Companies: "You no longer have access to Beta Co…" when the picked company was taken away. */}
        <CompanyNotice frameClass={frame} />
        {/* 1.22: "This project is archived — reopen it first." when the server refused a change. */}
        <ArchivedProjectNotice frameClass={frame} />
        {/* 1.23.1: "The database is busy — please try again in a moment." when the server's database was away. */}
        <DatabaseBusyNotice frameClass={frame} />
        {/* 1.24: "Two-step sign-in is switched off on the server." (administrators, while it is off). */}
        <TwoStepOffBanner frameClass={frame} />
        {/* 1.28: the installed app offers notices on this device once. */}
        {/* (Never while an administrator is signed in as someone: notices stay the person's own choice.) */}
        {isImpersonating() ? null : <WebPushBanner frameClass={frame} />}

        {/* At least a window tall (less the top bar), so the footer starts below the fold and
            isn't shoved down as the page's content arrives (a layout shift on every page that
            loads). Pages sized to the window themselves leave room for the footer instead. */}
        <main
          id="main-content"
          data-page-width={wide ? 'full' : 'capped'}
          className={`flex-1 overflow-x-hidden bg-transparent py-4 phone:py-3 lg:py-5 ${fitsWindow ? '' : 'min-h-[calc(100vh-3.5rem)] supports-[height:100dvh]:min-h-[calc(100dvh-3.5rem)]'}`}
        >
          {/* Content spans 95% of the main area (2.5% gutters each side), at most 1680px wide
              unless the page is built around a wide grid (lib/page-layout.ts).
              Opacity-only page transition — must NOT retain a transform, or it becomes a containing
              block that offsets every position:fixed overlay (task drawer, modals) on the page. */}
          <div key={location.pathname} className={`${frame} animate-fade-in`}>
            {showArchived ? (
              <ArchivedCompanyState />
            ) : (
              // Offline app (Task 15): an online-only page shows "This page needs internet…" in the installed app offline.
              <OnlineOnlyGate path={location.pathname}>
                <Outlet />
              </OnlineOnlyGate>
            )}
          </div>
        </main>
        {/* The version and when it was last updated, on every page (below the page, never over it). */}
        <AppFooter frameClass={frame} />
        {/* Room under the page for the tab bar and the floating New task (phone); a page sized to the window ends above the bar. */}
        <div aria-hidden="true" data-tab-space className={`${fitsWindow ? 'h-[calc(3.5rem+env(safe-area-inset-bottom))]' : 'h-[calc(7.5rem+env(safe-area-inset-bottom))]'} flex-none md:hidden`} />
      </div>

      <BottomTabs chatUnread={chatUnread} tasksDue={tasksDue} moreOpen={drawerOpen} onMore={() => setDrawerOpen(true)} />

      {/* Global task drawer — opened from search/command palette or any ?task= link */}
      {openTaskId ? (
        <Suspense fallback={<div role="status" aria-label={t('Opening the task')} className="fixed inset-0 z-40 bg-scrim animate-fade-in" />}>
          <TaskDrawerContainer taskId={openTaskId} onClose={closeTask} stepper={stepper} focusItemId={searchParams.get('item')} focusCommentId={focusCommentId} />
        </Suspense>
      ) : null}

      {/* A meeting reminder pops up in the corner of every page (after the page in reading order, so
          "Skip to content" stays first); every new notification refreshes the bell. */}
      <MeetingReminderPopup />
      {/* 1.24.0 / 1.27.0: today's appreciation pop-up and the special day (loaded only on such a day). */}
      <LazyAppreciationLayer />
      {/* Birthdays (20 Dec 2026): the person's own birthday — the cake chip's store and the day's confetti. */}
      <LazyBirthdayLayer />
      {/* Inspections carried out without signal: their answers, signatures and follow-ups go once back online. */}
      <LazyInspectionSync />
      {/* 1.22.3: "Task MICO-143 created · Open" after the task form (or an offline task's sync). */}
      <TaskNoticeToast />
      {/* Training Center: the first-time tour (by itself once for a new account; again from My training). */}
      <StaffTour />
      {/* Complete your profile (21 Dec 2026): by itself once after a first sign-in (and its tour); otherwise when asked for. */}
      <ProfileGuideHost />
      {/* Recycle Bin: "RIG-12 moved to the Recycle Bin · Undo" for a few seconds after a delete. */}
      <BinUndoToast />
      {/* Task archive: "RIG-12 archived · Undo" after an archive (the panel has closed). */}
      <ArchiveUndoToast />
      {/* Installable website (13 Nov): "A new version of MICO360 Tasks is ready" (Refresh / Later). */}
      {/* Offline app (Task 15): the Sync panel, from the chip or the account menu. */}
      <SyncPanelSlot />
      {/* Fix round 1: "Needs internet — this works when you’re back online." for a change refused offline. */}
      <NeedsInternetNotice />
      <UpdateToast />
      {/* 25 Dec 2026: "Install MICO360 Tasks" in the corner, at a quiet moment, and the steps for browsers without an
          install window. Last on the page, so Tab reaches everything else first. */}
      <InstallPromptHost />
    </div>
    </StarsProvider>
    </AiFilesProvider>
    </CurrentProjectProvider>
    </ShortcutProvider>
  );
}
