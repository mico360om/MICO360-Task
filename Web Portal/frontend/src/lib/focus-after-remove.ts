import { useEffect, useRef } from 'react';

/** The row to move to once `id` is removed from the list: the next one, else the one before (null: none left). */
export function neighbourId(list: Array<{ id: string }>, id: string): string | null {
  const at = list.findIndex((x) => x.id === id);
  if (at < 0) return null;
  return (list[at + 1] ?? list[at - 1])?.id ?? null;
}

/**
 * QA 1.28: after a confirm dialog removes a row, focus must not fall to the page body. Call `focusLater(fn)`
 * when the row is gone (or going); once the dialog has closed (`dialogOpen` false — its own clean-up puts focus
 * back on the removed row's button first), `fn` picks where focus goes.
 */
export function useFocusAfterRemove(dialogOpen: boolean) {
  const pick = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useEffect(() => {
    if (dialogOpen || !pick.current) return;
    const el = pick.current();
    pick.current = null;
    el?.focus();
  });
  return (fn: () => HTMLElement | null | undefined) => {
    pick.current = fn;
  };
}
