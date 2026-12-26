import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

export const PRODUCT_NAME = 'MICO360 Tasks';

export interface PageMeta {
  /** The page's own name ('' for an unknown address: the tab then shows the product name). */
  title: string;
  /** Whether a search engine may list this page. Only the public pages; everything else is private. */
  indexable: boolean;
}

// One entry per route in App.tsx. The server sends the same noindex rule as an X-Robots-Tag
// header (backend web-app.ts `robotsTagFor`, deploy/nginx); keep the public list in step.
const PAGES: [pattern: RegExp, title: string, indexable?: boolean][] = [
  [/^\/login$/, 'Sign in', true],
  [/^\/privacy$/, 'Privacy policy', true],
  [/^\/terms$/, 'Terms of use', true],
  [/^\/forgot$/, 'Forgot password'],
  [/^\/reset$/, 'Reset password'],
  [/^\/dashboard$/, 'Dashboard'],
  [/^\/board$/, 'Kanban Board'],
  [/^\/projects$/, 'Projects'],
  [/^\/projects\/[^/]+$/, 'Project'],
  [/^\/my-tasks$/, 'My Tasks'],
  [/^\/calendar$/, 'Calendar'],
  [/^\/timeline$/, 'Timeline'],
  [/^\/workload$/, 'Workload'],
  [/^\/management$/, 'Management'],
  [/^\/meetings$/, 'Meetings'],
  [/^\/decisions$/, 'Decisions'],
  [/^\/meetings\/series\/[^/]+$/, 'Meeting series'],
  [/^\/meetings\/[^/]+$/, 'Meeting'],
  [/^\/my-action-items$/, 'My Action Items'],
  [/^\/templates$/, 'Templates'],
  [/^\/chat$/, 'Chat'],
  [/^\/mico-ai$/, 'MICO AI'],
  [/^\/activity$/, 'Activity'],
  [/^\/search$/, 'Search results'],
  // Department Management (20 Dec 2026).
  [/^\/departments$/, 'Departments'],
  [/^\/departments\/[^/]+$/, 'Department'],
  // Birthdays (20 Dec 2026).
  [/^\/birthdays$/, 'Today’s birthdays'],
  [/^\/admin\/birthdays$/, 'Birthdays'],
  // Monthly reports (20 Dec 2026): the administrators' setup and a template.
  [/^\/admin\/monthly-reports$/, 'Monthly reports setup'],
  [/^\/admin\/monthly-reports\/templates\/[^/]+$/, 'Report template'],
  // …the reports this person writes or reviews, and one report.
  [/^\/monthly-reports$/, 'Monthly reports'],
  [/^\/monthly-reports\/[^/]+$/, 'Monthly report'],
  [/^\/management-reports$/, 'Management reports'],
  [/^\/management-reports\/[^/]+$/, 'Management report'],
  // Excel/CSV import (3 Dec 2026).
  [/^\/import$/, 'Import'],
  [/^\/notifications$/, 'Notifications'],
  [/^\/settings$/, 'Settings'],
  [/^\/profile$/, 'Your profile'],
  [/^\/about$/, 'About'],
  [/^\/reports$/, 'Reports'],
  [/^\/admin\/settings$/, 'System Settings'],
  [/^\/admin\/settings\/notifications$/, 'Notification & Scheduling'],
  [/^\/admin\/ai$/, 'AI Management'],
  [/^\/admin\/audit$/, 'Audit Logs'],
  [/^\/admin\/error-log$/, 'Error Log'],
  [/^\/admin\/system-usage$/, 'System Usage'],
  [/^\/admin\/backups$/, 'Backups'],
  [/^\/admin\/users$/, 'User Management'],
  [/^\/admin\/companies$/, 'Companies'],
  [/^\/admin\/guests$/, 'Guest contacts'],
  [/^\/admin\/rooms$/, 'Manage rooms'],
  [/^\/rooms$/, 'Rooms'],
  [/^\/admin\/room-approvals$/, 'Room approvals'],
  [/^\/door$/, 'Door screen'],
  [/^\/door\/confirm\/[^/]+$/, 'Confirm at the door'],
  [/^\/admin\/clients$/, 'Clients'],
  // 1.24.0 Employee Appreciation: the managers' page and the person's own list.
  [/^\/admin\/appreciations$/, 'Appreciations'],
  [/^\/appreciations\/mine$/, 'My appreciations'],
  // The Learning Hub (staff; the Training Center): My learning / Catalogue, a course, a lesson, Manage / Reports and a
  // course's editor — each page names itself first ("My learning · Learning Hub · MICO360 Tasks").
  [/^\/training(\/.*)?$/, 'Learning Hub'],
  // The public certificate check (anyone with a code; not listed).
  [/^\/verify(\/[^/]+)?$/, 'Check a certificate'],
  // 1.23 The Client portal (client accounts; private, never listed).
  [/^\/portal$/, 'Your projects'],
  [/^\/portal\/projects\/[^/]+\/tasks\/[^/]+$/, 'Shared task'],
  [/^\/portal\/projects\/[^/]+\/meetings\/[^/]+$/, 'Shared meeting'],
  [/^\/portal\/projects\/[^/]+\/meetings$/, 'Meetings & minutes'],
  [/^\/portal\/projects\/[^/]+(\/progress)?$/, 'Progress & tasks'],
  [/^\/portal\/meetings\/[^/]+$/, 'Shared meeting'],
  // The Client portal's Learning Hub, its courses and lessons.
  [/^\/portal\/training(\/.*)?$/, 'Learning Hub'],
  // A client's page: its address is a private link, so it is never listed.
  [/^\/client\/[^/]+$/, 'Shared project'],
  // The clients' privacy notice: open to anyone, but only clients need it (not listed).
  [/^\/privacy\/client$/, 'Privacy notice for clients'],
  // 1.34.1 (10 Dec 2026): pages that had no title of their own (the tab showed only the product name).
  // page-meta.test.ts checks every route in App.tsx has one.
  [/^\/bookmarks$/, 'Bookmarks'],
  [/^\/starred$/, 'Starred'],
  [/^\/recycle-bin$/, 'Recycle Bin'],
  [/^\/performance$/, 'My performance'],
  [/^\/performance\/[^/]+$/, 'Performance'],
  [/^\/projects\/[^/]+\/archived$/, 'Archived tasks'],
  [/^\/inspection-forms$/, 'Inspection forms'],
  [/^\/inspections\/[^/]+$/, 'Inspection'],
  [/^\/admin\/settings\/kpis$/, 'KPI targets'],
  [/^\/admin\/settings\/door-screens$/, 'Door screens'],
  [/^\/admin\/settings\/weather$/, 'Weather'],
  [/^\/admin\/settings\/rules$/, 'Automatic rules'],
  // SMS alerts (11 Dec 2026), and the task link an SMS carries.
  [/^\/admin\/settings\/sms$/, 'SMS'],
  [/^\/admin\/settings\/sms\/log$/, 'SMS log'],
  // WhatsApp notifications (15 Dec 2026).
  [/^\/admin\/settings\/whatsapp$/, 'WhatsApp'],
  [/^\/admin\/settings\/email-log$/, 'Email log'],
  [/^\/tasks\/[^/]+$/, 'Task'],
  [/^\/admin\/rooms\/[^/]+\/screen$/, 'Tablet screen'],
  [/^\/portal\/notifications$/, 'Notifications'],
  [/^\/portal\/settings$/, 'Notification settings'],
];

/** The sign-in page is the one a search engine shows people: its title says what the website is. */
export const SIGN_IN_TITLE = 'Sign in · MICO360 Tasks – project & task management';

/** The title and search-engine rule for an address (a trailing slash is ignored). */
export function pageMetaFor(pathname: string): PageMeta {
  const path = pathname.replace(/\/+$/, '') || '/';
  const hit = PAGES.find(([pattern]) => pattern.test(path));
  return hit ? { title: hit[1], indexable: hit[2] === true } : { title: '', indexable: false };
}

/** The canonical link the server wrote into a public page (backend lib/public-pages.ts), kept while a private page shows. */
let canonicalLink: HTMLLinkElement | null = null;

/**
 * The page's one address for search engines. The site root passes a private page on its way to the sign-in page, so
 * the link is taken off there and put back, not lost.
 */
function setCanonical(path: string | null): void {
  canonicalLink = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]') ?? canonicalLink;
  if (!canonicalLink) return;
  if (!path) return canonicalLink.remove();
  canonicalLink.href = new URL(path, canonicalLink.href).href;
  if (!canonicalLink.isConnected) document.head.appendChild(canonicalLink);
}

/**
 * Set the browser tab title ("Page · MICO360 Tasks", with a specific name first when the page has
 * one) and the robots meta tag: private pages are marked `noindex, nofollow`, public ones are not.
 */
export function applyPageMeta(pathname: string, name?: string | null): void {
  const meta = pageMetaFor(pathname);
  document.title = pathname.replace(/\/+$/, '') === '/login' ? SIGN_IN_TITLE : [name?.trim(), meta.title, PRODUCT_NAME].filter(Boolean).join(' · ');
  setCanonical(meta.indexable ? pathname.replace(/\/+$/, '') : null);
  let tag = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (meta.indexable) {
    tag?.remove();
    return;
  }
  if (!tag) {
    tag = document.createElement('meta');
    tag.name = 'robots';
    document.head.appendChild(tag);
  }
  tag.content = 'noindex, nofollow';
}

/** Keeps the tab title and robots tag in step with the current page. Call once, inside the router. */
export function usePageMeta(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    applyPageMeta(pathname);
  }, [pathname]);
}

/** For pages that know a more specific name (a project, a meeting): shows it first in the tab title. */
export function usePageName(name: string | null | undefined): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (name) applyPageMeta(pathname, name);
  }, [pathname, name]);
}
