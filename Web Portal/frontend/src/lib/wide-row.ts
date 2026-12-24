/**
 * Redesign (24 Dec 2026): the one row layout of the staff site's lists on a wide screen — Your day, My Priorities
 * Today, My Action Items, Bookmarks, Starred, Notifications. A list box measures itself (WIDE_LIST, a container
 * query, so a small dashboard card keeps the narrow form on any screen); inside it every row is a grid whose
 * columns share the width in proportion. So the columns line up from row to row, a fact sits near the title it
 * belongs to, and the controls sit right after the content instead of at the far edge.
 *
 * Whole class strings only: Tailwind reads them from here.
 */

/** The list's own box: its rows answer to its width, not the window's. */
export const WIDE_LIST = '[container-type:inline-size]';

/** The task number's column: one width for "FIN-1" and "MICO360-10", so the titles after it line up. */
export const KEY_COLUMN = 'flex w-20 min-w-fit flex-none';

/** The same column only in a wide list (narrow: the number takes the room it needs). */
export const KEY_COLUMN_WIDE = 'flex min-w-fit flex-none [@container(min-width:44rem)]:w-20';

/**
 * Cards that fill a wide page: as many columns as fit, and the few there are share the whole width (two cards take half
 * each) rather than sitting thin in a corner.
 */
export const CARD_GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-3';
/** The same for cards with a sentence or two in them. */
export const WIDE_CARD_GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,30rem),1fr))] gap-3';

/** A page's search box beside its filters: the whole row on a phone, a reading width from 40em. */
export const SEARCH_WIDTH = 'w-full sm:w-80 xl:w-96';
