/**
 * How the app shell lays out a page. Every page's content (and the top bar and footer with it) is
 * 95% of the space beside the menu, centred, with no upper limit: on a wide monitor every page uses
 * the whole screen (owner, 10 Dec 2026 — before, pages other than boards and grids stopped at
 * 1680px and left empty space at the sides). A page that reads better narrower (a form, a profile
 * card) keeps its own max-width inside the page.
 */
/**
 * Pages sized to the window: their own height already leaves room for the footer under them
 * (`.chat-frame`, `.page-fill` in index.css). Every other page is at least a window tall, so the
 * footer waits below the fold instead of being shoved down as the page's content arrives.
 */
export const WINDOW_FIT_PAGES = ['/chat', '/mico-ai', '/calendar', '/board', '/timeline'] as const;

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

export function pageLayout(pathname: string): { wide: boolean; fitsWindow: boolean } {
  return {
    wide: true,
    fitsWindow: WINDOW_FIT_PAGES.some((base) => under(pathname, base)),
  };
}

/** The content frame: the shell's top bar, page and footer all use it, so their edges line up. */
export function pageFrameClass(_wide = true): string {
  return 'mx-auto w-[95%]';
}
