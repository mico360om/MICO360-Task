import { Outlet } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth-store';
import { useManagerView } from '../../lib/manager-view';
import { ManagerViewBlocked } from '../../components/ManagerViewBlocked';
import { AdminOnlyPage } from '../../components/AdminOnlyPage';

/**
 * Gates a route subtree behind the ADMIN role, and — Manager role (10 Dec 2026) — a company Manager (Reports: their
 * companies' only; the server decides). Anyone else gets "This page is for administrators" (go-live).
 */
export function AdminRoute() {
  const allowed = useAuthStore((s) => s.isAdmin() || s.isCompanyManager());
  return allowed ? <Outlet /> : <AdminOnlyPage />;
}

/**
 * Manager role (10 Dec 2026): Room approvals — administrators (closed while Manager View is on, like the Admin menu)
 * and company Managers (their companies' rooms only; the server decides).
 */
export function RoomApprovalsRoute() {
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const manager = useAuthStore((s) => s.isCompanyManager());
  const { on } = useManagerView();
  if (isAdmin) return on ? <ManagerViewBlocked /> : <Outlet />;
  return manager ? <Outlet /> : <AdminOnlyPage />;
}

/**
 * Automatic rules (owner, 15 Dec 2026): administrators (closed while Manager View is on, like System Settings) and
 * company Managers (their own companies' rules only; the server decides) — the same people as Room approvals.
 */
export function AutomaticRulesRoute() {
  return <RoomApprovalsRoute />;
}

/**
 * The Admin menu's pages (User Management, Clients, Companies, AI Management, System Settings, Error Log,
 * Audit Logs): administrators only (anyone else: "This page is for administrators"), and — while Manager View is on — "Manager View is on — turn it off to
 * open this page" with Turn off instead (the server refuses their requests then too).
 */
export function AdminSettingsRoute() {
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const { on } = useManagerView();
  if (!isAdmin) return <AdminOnlyPage />;
  return on ? <ManagerViewBlocked /> : <Outlet />;
}
