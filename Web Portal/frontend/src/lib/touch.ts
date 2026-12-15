/**
 * Touch screens (a coarse pointer): a control is at least 44px to hit, as Apple and WCAG 2.5.5 ask, so it can
 * be hit with a gloved finger. With a mouse the dense layout stays. On a tablet (from 48em) the control is
 * DRAWN 44px tall (`touch-wide:`); on a phone (owner 15 Dec 2026: a real app's look) it keeps its drawn size
 * and index.css centres an invisible 44 × 44px target on it.
 *
 * `!` because index.css gives every button `min-height: 2.75rem` on a tablet with the selector
 * `button:not([role='switch'])` (specificity 0,1,1), which outranks a plain utility class (0,1,0).
 */
export const TOUCH_TALL = 'touch-wide:!min-h-11';

/** The same for a small square icon button: 44 × 44 on a touch screen. */
export const TOUCH_SQUARE = 'touch-wide:!min-h-11 touch-wide:!min-w-11';
