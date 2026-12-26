import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { InstallAppMenuItem } from './install/InstallAppMenuItem';
import { personInitials } from '../lib/initials';
import { ownName, useOwnUserRefresh } from '../lib/own-user';
import { usePersonPhoto } from './ui/Avatar';
import { useAuthStore } from '../stores/auth-store';
import { useSignOut } from '../lib/useSignOut';
import { SignOutWarning } from './SignOutWarning';
import { ShortcutHint, useShortcutSettings } from './shortcuts/ShortcutProvider';
import { MANAGER_VIEW_WORDS, useEffectiveAdmin, useManagerView, useSetManagerView } from '../lib/manager-view';
import { ACCOUNT_MENU_PAGES } from './Sidebar';
import { FaceStar, useSpecialDayStore } from './appreciation/special-day-store';
import { useTourStore } from './training/tour-store';
import { openProfileGuide, useProfileState } from '../lib/profile-setup';
import { offlineMode } from '../lib/offline/mode';
import { openSyncPanel } from './offline/sync-panel-store';
import { roleLabel } from '../lib/roles';
import { t } from '../lib/i18n';

/** The account menu's small icons (16 px, the menu's own stroke). */
function MenuIcon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export interface ProfileMenuProps {
  /**
   * Runs a project (or is an administrator): the Recycle Bin is theirs (the app shell's useManagementLink, the
   * Management page's people). Default: an administrator.
   */
  canLead?: boolean;
}

/**
 * Header account button + dropdown menu: identity, profile, settings, the tour of the site and log out. Owner, 13 Nov: also the
 * Recycle Bin (administrators and the people who run a project, as its menu link was) and the Error Log and
 * Audit Logs (the Admin group's people: administrators, while Manager View is off) — moved from the left menu.
 * Owner, Dec 2026: Look and Language moved out to the top bar (components/topbar), so they are not in three places.
 */
export function ProfileMenu({ canLead }: ProfileMenuProps = {}) {
  const { user, isAdmin } = useAuthStore();
  const [open, setOpen] = useState(false);
  const { openHelp } = useShortcutSettings();
  // Changes still on this device are discarded on sign-out, so ask first when there are any.
  const { signOut: signOutNow, unsent, cancel } = useSignOut();
  const ref = useRef<HTMLDivElement>(null);
  // Their own name's initials ("Aisha Khan" → AK, never the username's), and their current photo: the
  // copy saved at sign-in is refreshed on every load and when the photo changes (lib/own-user).
  useOwnUserRefresh();
  const initials = personInitials(ownName(user) || '?');
  const photo = usePersonPhoto(user?.avatarUrl);
  const admin = isAdmin();
  // Manager View (owner, 10 Nov): an administrator's own switch, saved on their account.
  const managerView = useManagerView();
  const setManagerView = useSetManagerView();
  const [switchFailed, setSwitchFailed] = useState(false);
  // The pages that left the left menu (owner, 13 Nov), for the same people as before.
  const adminPages = useEffectiveAdmin();
  const bin = admin || canLead === true;
  const installed = offlineMode() === 'installed';

  useEffect(() => {
    if (!open) cancel();
  }, [open]);

  const signOut = (force = false) => signOutNow({ force, before: () => setOpen(false) });

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // 1.27.0: on the day they were appreciated, the gold star on their own face here too.
  // Complete your profile (21 Dec 2026): a small dot while something is missing (nothing when it isn't known).
  const profile = useProfileState();
  const incomplete = !!profile && profile.missing.length > 0;
  const starred = useSpecialDayStore((s) => s.day !== null);
  const avatar = (size: string) => (
    <span className="relative inline-flex flex-none">
      {face(size)}
      {starred ? <FaceStar /> : null}
    </span>
  );
  const face = (size: string) =>
    photo.url ? (
      <img src={photo.url} alt="" onError={photo.onError} className={`${size} rounded-full border border-line object-cover`} />
    ) : (
      <span className={`${size} grid place-items-center rounded-full bg-brand-gradient text-xs font-bold text-white`}>{initials}</span>
    );

  const itemClass = 'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-ink transition-colors hover:bg-ground touch-wide:!min-h-11';

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('Account menu')}
        aria-describedby={incomplete ? 'account-profile-incomplete' : undefined}
        className="flex items-center justify-center gap-2 rounded-full py-0.5 pe-1 ps-0.5 transition-colors hover:bg-ground sm:pe-2 touch-wide:!min-h-11 touch-wide:!min-w-11"
      >
        <span className="relative inline-flex flex-none">
          {avatar('h-8 w-8')}
          {incomplete ? <span aria-hidden="true" data-profile-dot className="absolute -end-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-surface bg-warning" /> : null}
        </span>
        <span dir="auto" title={ownName(user)} className="hidden max-w-[9rem] truncate text-sm font-medium text-ink xl:block">{ownName(user)}</span>
        <svg className="hidden text-ink-2 xl:block" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {incomplete ? <span id="account-profile-incomplete" className="sr-only">{t('Your profile isn’t complete')}</span> : null}

      {open ? (
        <div role="menu" className="absolute end-0 z-40 mt-2 w-60 overflow-hidden rounded-xl border border-line bg-surface shadow-lift animate-scale-in">
          <div className="flex items-center gap-2.5 border-b border-line px-3 py-3">
            {avatar('h-10 w-10')}
            <div className="min-w-0">
              <p dir="auto" className="truncate text-sm font-semibold text-ink">{ownName(user)}</p>
              <p className="truncate text-xs text-ink-2">{user?.email}</p>
              <span className="mt-0.5 inline-block rounded bg-ground px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">
                {t(roleLabel(user?.roles))}
              </span>
            </div>
          </div>
          <div className="p-1.5">
            {incomplete ? (
              <button
                type="button"
                role="menuitem"
                data-menu-complete-profile
                onClick={() => {
                  setOpen(false);
                  openProfileGuide();
                }}
                className={`${itemClass} w-full text-start`}
              >
                <span aria-hidden="true" className="grid h-4 w-4 flex-none place-items-center"><span className="h-2.5 w-2.5 rounded-full bg-warning" /></span>
                <span className="min-w-0 flex-1 font-semibold">{t('Complete your profile')}</span>
                <span className="flex-none text-xs tabular-nums text-ink-2">{t('{done} of {total}', { done: profile.total - profile.missing.length, total: profile.total })}</span>
              </button>
            ) : null}
            <Link to="/profile" role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="8" r="3.2" /><path d="M5 20a7 7 0 0 1 14 0" />
              </svg>
              {t('Your profile')}
            </Link>
            <Link to="/settings" role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 6.8 19.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 4.6 15H4.5a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 11 4.6V4.5a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-1.1 2.7v.1a1.6 1.6 0 0 0 1.1 1.5z" />
              </svg>
              {t('Settings')}
            </Link>
            {/* 1.24.0 Employee Appreciation: the person's own appreciations. */}
            <Link to="/appreciations/mine" role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 3l2.5 6M16 3l-2.5 6" /><circle cx="12" cy="14.5" r="5.5" />
              </svg>
              {t('My appreciations')}
            </Link>
            {/* 15 Dec 2026: thank a colleague (My appreciations opens the Give window). */}
            <Link to="/appreciations/mine?give=1" role="menuitem" onClick={() => setOpen(false)} className={itemClass} data-give-menu>
              <MenuIcon>
                <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
              </MenuIcon>
              {t('Give appreciation')}
            </Link>
            {/* Offline app (Task 15): the installed app's Sync panel (also from the top bar's chip). */}
            {installed ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  openSyncPanel();
                }}
                className={`${itemClass} w-full`}
              >
                <MenuIcon>
                  <path d="M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9M18 3v4h-4M6 21v-4h4" />
                </MenuIcon>
                {t('Sync')}
              </button>
            ) : null}
            {bin || adminPages ? (
              <>
                <div role="separator" className="my-1 border-t border-line" />
                {[...(bin ? [ACCOUNT_MENU_PAGES.recycleBin] : []), ...(adminPages ? [ACCOUNT_MENU_PAGES.errorLog, ACCOUNT_MENU_PAGES.auditLogs] : [])].map((page) => (
                  <Link key={page.to} to={page.to} role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
                    <MenuIcon>{page.icon}</MenuIcon>
                    {t(page.label)}
                  </Link>
                ))}
                <div role="separator" className="my-1 border-t border-line" />
              </>
            ) : null}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                openHelp();
              }}
              className={`${itemClass} w-full`}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6.5 10h1M10.5 10h1M14.5 10h1M8 14h8" />
              </svg>
              {t('Keyboard shortcuts')}
              <ShortcutHint action="help" className="ms-auto" />
            </button>
            {/* 12 Nov (Learning Hub): the first-time tour again, from any page (was "Take the tour" on My learning). */}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                useTourStore.getState().start();
              }}
              className={`${itemClass} w-full`}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" />
              </svg>
              {t('Tour of the site')}
            </button>
            {managerView.available ? (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={managerView.on}
                disabled={setManagerView.isPending || !managerView.known}
                onClick={() => {
                  setSwitchFailed(false);
                  setManagerView.mutate(!managerView.on, { onError: () => setSwitchFailed(true) });
                }}
                className={`${itemClass} w-full text-start disabled:opacity-60`}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
                </svg>
                <span className="min-w-0 flex-1">
                  <span className="block">{t(MANAGER_VIEW_WORDS.label)}</span>
                  <span className="block text-xs text-ink-2">{t(MANAGER_VIEW_WORDS.hint)}</span>
                </span>
                {/* A small switch, its state read out by aria-checked on the item itself. */}
                <span aria-hidden="true" className={`relative inline-flex h-5 w-9 flex-none items-center rounded-full transition-colors ${managerView.on ? 'bg-brand' : 'bg-line'}`}>
                  <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${managerView.on ? 'translate-x-4 rtl:-translate-x-4' : 'translate-x-0.5 rtl:-translate-x-0.5'}`} />
                </span>
              </button>
            ) : null}
            {switchFailed ? (
              <p role="alert" className="px-2.5 py-1 text-xs text-danger">
                {t(MANAGER_VIEW_WORDS.failed)}
              </p>
            ) : null}
            {/* Installable website (13 Nov): while the site can be installed here. */}
            <InstallAppMenuItem className={itemClass} onDone={() => setOpen(false)} />
            <Link to="/about" role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.01" />
              </svg>
              {t('About and version history')}
            </Link>
          </div>
          <div className="border-t border-line p-1.5">
            {unsent !== null ? <SignOutWarning unsent={unsent} onConfirm={() => signOut(true)} onCancel={cancel} className="mb-1.5" /> : null}
            <button
              type="button"
              role="menuitem"
              onClick={() => signOut()}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-danger transition-colors hover:bg-danger-soft touch-wide:!min-h-11"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:-scale-x-100">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
              </svg>
              {t('Log out')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
