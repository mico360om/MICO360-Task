import { Navigate, Outlet, useLocation, type Location } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth-store';
import { useOfflineLockStore } from '../../lib/offline/lock';
import { OfflineLocked } from '../../components/offline/OfflineLocked';

/** Router state carried to /login so sign-in can return to the page that was asked for. */
export interface LoginRedirectState {
  from?: Pick<Location, 'pathname' | 'search' | 'hash'>;
  /** 1.34.1 (review 7 Dec 2026, row 30): the person whose session ended on that page (none for a plain deep link). */
  forUserId?: string;
}

/**
 * Where to go after signing in: the originally requested in-app page (a deep link from an email, or
 * the page a session expired on), else the dashboard. Only same-app paths are honoured, and a page a
 * session ended on only for the same person (`userId` = who just signed in).
 */
export function returnPathFrom(state: unknown, userId?: string | null): string {
  const asked = state as LoginRedirectState | null;
  const from = asked?.from;
  if (!from || typeof from.pathname !== 'string') return '/dashboard';
  // 1.34.1 (review 7 Dec 2026, row 30): on a shared PC the next person must not open the last one's page.
  if (asked?.forUserId && userId && asked.forUserId !== userId) return '/dashboard';
  const path = `${from.pathname}${from.search ?? ''}${from.hash ?? ''}`;
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/login')) return '/dashboard';
  return path;
}

/** The inspection pages (their own offline copy since v1.17). */
const isInspectionsPath = (path: string) => path === '/inspections' || path.startsWith('/inspections/');

/** Gates a route subtree behind authentication; redirects to /login (remembering the page) otherwise. */
export function ProtectedRoute() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  // After an explicit "Log out" the next person starts fresh on the dashboard.
  const endedBy = useAuthStore((s) => s.endedBy);
  const endedUserId = useAuthStore((s) => s.endedUserId);
  const location = useLocation();
  // Offline app (Task 14): a copy past the administrator's time limit, with no server in reach, shows nothing.
  const offlineLocked = useOfflineLockStore((s) => s.locked);
  // Final review I5 (owner: "Keep inspections open"): inspections keep their own copy and open offline as in 1.35.
  if (isAuthenticated) return offlineLocked && !isInspectionsPath(location.pathname) ? <OfflineLocked /> : <Outlet />;
  const from = { pathname: location.pathname, search: location.search, hash: location.hash };
  const state: LoginRedirectState | undefined =
    endedBy === 'user' ? undefined : endedUserId ? { from, forUserId: endedUserId } : { from };
  return <Navigate to="/login" replace state={state} />;
}
