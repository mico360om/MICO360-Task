/**
 * Speed and ease of use (Dec 2026, Dashboard layout jumps): the "Your day" card loads after the widgets below it, and
 * grew from a heading to its full list, pushing them down (CLS 0.46 on a phone). Its list area is now folded at
 * YOUR_DAY_FOLD_PX ("Show all" opens the rest), and while it loads it keeps the height it had last time on this
 * device — or the folded height plus its button row the first time — so nothing below it moves.
 * A layout hint only (a number of pixels), kept device-wide.
 */
export const YOUR_DAY_FOLD_PX = 352;
/** The "Show all" row under a folded list. */
export const YOUR_DAY_BUTTON_PX = 44;
const KEY = 'mico360.yourDay.bodyHeight';

/** The list area's height to keep while the card loads. */
export function yourDayReservedHeight(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    if (Number.isFinite(v) && v >= 40 && v <= 4000) return Math.round(v);
  } catch {
    /* storage unavailable: the default */
  }
  return YOUR_DAY_FOLD_PX + YOUR_DAY_BUTTON_PX;
}

/** Remember the list area's height (as drawn, folded or not) for the next load. */
export function rememberYourDayHeight(px: number): void {
  if (!Number.isFinite(px) || px < 40) return;
  try {
    localStorage.setItem(KEY, String(Math.round(px)));
  } catch {
    /* storage unavailable */
  }
}
