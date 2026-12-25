/**
 * Whether something small may come up in the corner of the page now (the install prompt): the page is on screen and
 * online, nobody is filling in a field, and no window, menu, notice or bar that belongs at the foot of the page is open.
 */

const OPEN = '[role="dialog"], [role="alertdialog"], [aria-haspopup][aria-expanded="true"]';
/** Always there: the phone's tab bar — the prompt sits above it — and the prompt itself. */
const NOT_A_NOTICE = '[data-bottom-tabs], [data-install-prompt]';

function shown(el: Element): boolean {
  const style = getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/** Any notice (toasts, reminders, the update notice: fixed to the window) or bar held at the foot of the page. */
function noticeShowing(doc: Document): boolean {
  for (const el of doc.querySelectorAll('.fixed, .sticky[class*="bottom-"]')) {
    // A notice's place is often always there, empty (screen readers hear what is put in it).
    if (el.childNodes.length > 0 && !el.closest(NOT_A_NOTICE) && shown(el)) return true;
  }
  return false;
}

/** Is a field, a list or an editor in use (outside the prompt, which has none)? */
function fieldInUse(doc: Document): boolean {
  const el = doc.activeElement;
  return el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(el.tagName));
}

export function pageIsFree(doc: Document = document): boolean {
  return doc.visibilityState !== 'hidden' && navigator.onLine !== false && !fieldInUse(doc) && ![...doc.querySelectorAll(OPEN)].some(shown) && !noticeShowing(doc);
}
