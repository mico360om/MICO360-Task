import { useLayoutEffect, useMemo, useRef, type CSSProperties, type RefObject } from 'react';

/** Heights outside this range are never kept (nothing laid out, or something gone wrong). */
const MIN_PX = 40;
const MAX_PX = 3000;

function read(key: string | null): number | undefined {
  if (!key) return undefined;
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n >= MIN_PX && n <= MAX_PX ? Math.round(n) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 1.25.3 (the Error log's "page jumped around" on the Dashboard): a box whose height is only known once its data
 * has come (a list of different length for everyone) keeps, while it loads, the height it had last time on this
 * device — so what is below it doesn't jump when the data arrives. Once ready it takes its real height and
 * remembers it for next time. A convenience only: any storage failure means nothing is reserved.
 */
export function useRememberedHeight<T extends HTMLElement = HTMLDivElement>(
  key: string | null,
  ready: boolean,
): { ref: RefObject<T>; style: CSSProperties | undefined } {
  const ref = useRef<T>(null);
  const remembered = useMemo(() => read(key), [key]);
  useLayoutEffect(() => {
    if (!ready || !key || !ref.current) return;
    const h = ref.current.offsetHeight;
    if (h < MIN_PX || h > MAX_PX) return;
    try {
      localStorage.setItem(key, String(Math.round(h)));
    } catch {
      /* private window or storage full */
    }
  });
  return { ref, style: !ready && remembered ? { minHeight: `${remembered}px` } : undefined };
}
