import { useMediaQuery } from '../../lib/useMediaQuery';

/**
 * The one size scale for windows (1.22, the owner's: "small windows stay narrow; normal forms ~720px;
 * big forms ~960px with two columns; one column on tablets; full screen on phones"). Pick by what the
 * window holds:
 *  - 'confirm': a question and its buttons ("Delete this task?") — 384px.
 *  - 'small':   a short prompt with one or two fields (rename, send back, add people to a company) — 448px.
 *  - 'form':    a normal form or list to work through — 720px.
 *  - 'wide':    a big form — 720px on a tablet (one column), 960px from 1024px with two columns
 *               (`useTwoColumns`): New/Edit task, project, meeting, user, company.
 *  - 'xwide':   a very big form (owner, 12 Dec 2026: Manage account) — 720px from 640px, then from 768px up to
 *               min(1280px, 94vw) wide and nearly the screen's height (two columns, three from 1280px).
 * Under 640px (phone app, 15 Dec 2026) every window is a bottom sheet: full width, rounded at the top, rising from
 * the foot of the screen, as tall as it needs up to just under the top of the window.
 * A window puts `dialogLayer(size)` on its full-window layer and `dialogPanel(size)` on itself, and
 * adds only its own inner layout (flex column, padding) — never a width.
 */
export type DialogSize = 'confirm' | 'small' | 'form' | 'wide' | 'xwide';

/** Where a 'wide' window turns into two columns (Tailwind's `lg`, in em like every breakpoint here). */
export const TWO_COLUMNS_QUERY = '(min-width: 64em)';

/** Is the window wide enough for a big form's two columns? */
export function useTwoColumns(): boolean {
  return useMediaQuery(TWO_COLUMNS_QUERY);
}

const SHEETS: ReadonlySet<DialogSize> = new Set(['form', 'wide', 'xwide']);

/** A window on a phone: a bottom sheet. */
const PHONE_SHEET = 'max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:border-x-0 max-sm:border-b-0 max-sm:animate-sheet-in';

const WIDTH: Record<DialogSize, string> = {
  confirm: 'max-w-sm',
  small: 'max-w-md',
  form: 'sm:max-w-[45rem]',
  wide: 'sm:max-w-[45rem] lg:max-w-[60rem]',
  xwide: 'sm:max-w-[45rem] md:max-w-[min(80rem,94vw)] md:h-[min(92vh,calc(var(--visible-height)-2rem))]',
};

/**
 * The full-window layer the window sits in (it ends above a phone's on-screen keyboard). `onTop`: a
 * window opened over another window or the task panel (z-60).
 */
export function dialogLayer(size: DialogSize, { onTop = false }: { onTop?: boolean } = {}): string {
  const z = onTop ? 'z-[60]' : 'z-50';
  return SHEETS.has(size)
    ? `above-keyboard fixed inset-0 ${z} flex items-end justify-center max-sm:pb-[env(safe-area-inset-bottom)] sm:items-center sm:p-4`
    : `above-keyboard fixed inset-0 ${z} grid place-items-center p-4 max-sm:items-end max-sm:justify-items-stretch max-sm:p-0 max-sm:pb-[env(safe-area-inset-bottom)]`;
}

/**
 * The window's own size: its width on the scale and never taller than the visible window. On a phone, a bottom
 * sheet (see above): no side margin or border, square bottom corners, the sheet's rise.
 */
export function dialogPanel(size: DialogSize): string {
  return SHEETS.has(size)
    ? `w-full ${PHONE_SHEET} max-sm:max-h-[calc(var(--visible-height)-0.75rem)] sm:max-h-[calc(var(--visible-height)-2rem)] ${WIDTH[size]}`
    : `w-full max-h-[calc(var(--visible-height)-2rem)] ${PHONE_SHEET} max-sm:max-w-none max-sm:max-h-[calc(var(--visible-height)-0.75rem)] ${WIDTH[size]}`;
}
