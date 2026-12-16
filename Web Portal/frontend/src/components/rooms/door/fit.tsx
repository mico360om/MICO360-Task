import { createElement, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { t } from '../../../lib/i18n';

/**
 * Owner rule (4 Dec 2026): a door screen never scrolls. A list (today's bookings, later today, the people at the
 * door) shows only as many rows as fit its box and ends with a "+N more" line — never a scrollbar.
 *
 * How: draw every row (and the "+N more" line, unseen) once, see which rows end inside the box, then draw just
 * those. Again when the box changes size (another screen, portrait, the font scale) or the rows change. The box
 * must get its height from its parent (`min-h-0 flex-1`, a grid cell…), not from its rows.
 */
export function useFitCount(total: number, signature: string, inline = false, extra = 0) {
  const ref = useRef<HTMLElement | null>(null);
  const [fit, setFit] = useState<number | null>(null);
  // Not even the "+N more" line fits (a very small screen): the list shows nothing.
  const [roomForMore, setRoomForMore] = useState(true);
  const size = useRef('');

  // New rows: measure again.
  useLayoutEffect(() => {
    setFit(null);
  }, [signature, total, extra]);

  // After every draw while measuring: how many rows end inside the box (leaving room for "+N more" when some don't).
  useLayoutEffect(() => {
    if (fit !== null) return;
    const el = ref.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    size.current = `${Math.round(box.width)}x${Math.round(box.height)}`;
    const limit = box.top + (parseFloat(cs.borderTopWidth) || 0) + el.clientHeight - (parseFloat(cs.paddingBottom) || 0) + 0.5;
    const rows = [...el.children].filter((c) => c instanceof HTMLElement && c.hasAttribute('data-fit-item')) as HTMLElement[];
    const ends = rows.map((r) => r.getBoundingClientRect().bottom);
    let n = ends.filter((b) => b <= limit).length;
    // Some rows left out (here, or by a cap before the list): keep room for "+N more".
    if (n < rows.length || extra > 0) {
      const probe = el.querySelector<HTMLElement>(':scope > [data-fit-probe]');
      const pr = probe?.getBoundingClientRect();
      if (inline) {
        // A wrapping row (chips): "+N more" goes after the last chip that fits, on its line.
        const gap = parseFloat(cs.columnGap) || 0;
        if (cs.direction === 'rtl') {
          // Arabic: the line runs right to left, so the room for it is on the left of the last chip.
          const left = box.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0) - 0.5;
          while (n > 0 && rows[n - 1]!.getBoundingClientRect().left - gap - (pr?.width ?? 0) < left) n--;
        } else {
          const right = box.left + (parseFloat(cs.borderLeftWidth) || 0) + el.clientWidth - (parseFloat(cs.paddingRight) || 0) + 0.5;
          while (n > 0 && rows[n - 1]!.getBoundingClientRect().right + gap + (pr?.width ?? 0) > right) n--;
        }
      } else {
        const gap = parseFloat(cs.rowGap) || 0;
        const room = limit - (pr?.height ?? 0) - gap;
        n = ends.filter((b) => b <= room).length;
      }
    }
    const top = box.top + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0);
    setRoomForMore(n > 0 || inline || top + (el.querySelector<HTMLElement>(':scope > [data-fit-probe]')?.getBoundingClientRect().height ?? 0) <= limit);
    setFit(n);
  });

  // The screen's fonts arrive after the first draw (wider or narrower words, same box): measure again (1.34.0).
  useLayoutEffect(() => {
    const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined;
    if (!fonts) return;
    let live = true;
    const again = () => {
      if (live) setFit(null);
    };
    void fonts.ready?.then(again);
    fonts.addEventListener?.('loadingdone', again);
    return () => {
      live = false;
      fonts.removeEventListener?.('loadingdone', again);
    };
  }, []);
  // Another size: measure again.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const now = `${Math.round(r.width)}x${Math.round(r.height)}`;
      if (now !== size.current) setFit(null);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return { ref, fit, measuring: fit === null, shown: fit ?? total, roomForMore };
}

/** A list that shows the rows that fit and "+N more" for the rest (see useFitCount). */
export function FitList<T>({
  items,
  keyOf,
  render,
  more,
  itemProps,
  extra = 0,
  inline = false,
  as = 'ul',
  label,
  className = '',
  style,
}: {
  items: readonly T[];
  keyOf: (item: T) => string;
  render: (item: T) => ReactNode;
  /** Attributes for a row's own list item (data-agenda-row, aria-current…). */
  itemProps?: (item: T) => Record<string, string | undefined>;
  /** Rows left out before the list (a cap): counted in "+N more". */
  extra?: number;
  /** A wrapping row of chips: "+N more" on the same line as the last chip. */
  inline?: boolean;
  /** The last line when rows are left out: "+3 more later today". */
  more: (hidden: number) => ReactNode;
  as?: 'ul' | 'ol' | 'div';
  label?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const signature = items.map(keyOf).join('|');
  const { ref, measuring, shown, roomForMore } = useFitCount(items.length, signature, inline, extra);
  const visible = items.slice(0, shown);
  const hidden = items.length - visible.length + extra;
  const row = as === 'div' ? 'div' : 'li';
  return createElement(
    as,
    { ref, 'aria-label': label, className: `relative overflow-hidden ${className}`, style, 'data-fit-list': '' },
    ...visible.map((item) => createElement(row, { ...itemProps?.(item), key: keyOf(item), 'data-fit-item': '', className: 'flex-none min-w-0' }, render(item))),
    measuring
      ? createElement(row, { key: '__probe', 'data-fit-probe': '', 'aria-hidden': true, className: `pointer-events-none invisible absolute left-0 top-0 ${inline ? 'w-max' : 'right-0'}` }, more(1))
      : hidden > 0 && roomForMore
        ? createElement(row, { key: '__more', 'data-fit-more': '', className: 'flex-none min-w-0' }, more(hidden))
        : null,
  );
}

/**
 * A list that pages instead of scrolling (the door's "Who are you?" names): as many rows as fit its box, with
 * Previous / Next under it when there are more. The Previous / Next row keeps its place (unseen) on one page, so
 * the box doesn't change size between pages.
 */
export function FitPager<T>({ items, keyOf, render, label, className = '', buttonClassName = '', buttonStyle }: {
  items: readonly T[];
  keyOf: (item: T) => string;
  render: (item: T) => ReactNode;
  label: string;
  className?: string;
  buttonClassName?: string;
  buttonStyle?: CSSProperties;
}) {
  const signature = items.map(keyOf).join('|');
  const { ref, fit, measuring } = useFitCount(items.length, signature);
  const size = Math.max(1, fit ?? items.length);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const [page, setPage] = useState(0);
  useLayoutEffect(() => setPage(0), [signature]);
  const at = Math.min(page, pages - 1);
  const shown = measuring ? items : items.slice(at * size, at * size + size);
  const many = !measuring && pages > 1;
  const nav = `min-h-12 rounded-xl border px-4 font-semibold disabled:opacity-40 ${buttonClassName}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div ref={ref as RefObject<HTMLDivElement>} role="group" aria-label={label} className={`grid min-h-0 flex-1 content-start gap-2 overflow-hidden ${className}`} data-fit-list>
        {shown.map((item) => (
          <div key={keyOf(item)} data-fit-item className="min-w-0">
            {render(item)}
          </div>
        ))}
      </div>
      <div className={`flex flex-none items-center justify-between gap-2 ${many ? '' : 'invisible'}`} aria-hidden={many ? undefined : true} data-fit-pages>
        <button type="button" className={nav} style={buttonStyle} disabled={!many || at === 0} onClick={() => setPage(at - 1)}>
          {t('Previous')}</button>
        <span className="text-sm tabular-nums">
          {t('Page {page} of {pages}', { page: at + 1, pages })}
        </span>
        <button type="button" className={nav} style={buttonStyle} disabled={!many || at >= pages - 1} onClick={() => setPage(at + 1)}>
          {t('Next')}</button>
      </div>
    </div>
  );
}
