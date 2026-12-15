import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDialog } from '../hooks/useDialog';
import { t as tx } from '../lib/i18n';

/**
 * 1.23.8 The menu sliding in over the page from the start side (the left; the right in Arabic): the phone's ☰ menu, and a tablet's unfolded menu (owner,
 * 10 Nov: unfolding on a tablet covers the page instead of squeezing it). A dialog: focus moves in and stays, Escape,
 * a tap outside or choosing a page closes it, and focus goes back to the button that opened it. It slides in and
 * out in 200 ms (transform only); with reduced motion that is instant (index.css). `onClose` runs once it has gone.
 */
/** Where it comes from: the side (the ☰ menu, a tablet's menu) or, on a phone, a sheet rising from the bottom (More). */
export type DrawerPlacement = 'side' | 'sheet';

export function MenuDrawer({ onClose, className = '', placement = 'side', label, children }: { onClose: () => void; className?: string; placement?: DrawerPlacement; label?: string; children: (close: () => void) => ReactNode }) {
  const [closing, setClosing] = useState(false);
  const done = useRef(false);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onClose();
  };
  const close = () => setClosing(true);
  // The slide out ends in `animationend`; where there is no animation (tests, very old browsers) a timer does.
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(() => finishRef.current(), 260);
    return () => clearTimeout(t);
  }, [closing]);
  const dialogRef = useDialog<HTMLDivElement>(close, { initialFocus: 'container' });
  return (
    <div className={`fixed inset-0 z-50 ${className}`}>
      <div data-menu-scrim className={`absolute inset-0 bg-scrim ${closing ? 'animate-scrim-out' : 'animate-fade-in'}`} onClick={close} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={label ?? tx('Menu')}
        data-placement={placement}
        tabIndex={-1}
        data-state={closing ? 'closing' : 'open'}
        onAnimationEnd={(e) => {
          if (closing && e.target === e.currentTarget) finish();
        }}
        className={
          placement === 'sheet'
            ? `absolute inset-x-0 bottom-0 flex max-h-[min(85dvh,var(--visible-height))] flex-col rounded-t-2xl border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-lift outline-none ${closing ? 'animate-sheet-out' : 'animate-sheet-in'}`
            : `absolute start-0 top-0 flex h-full w-64 max-w-[85vw] flex-col border-e border-line bg-surface shadow-lift outline-none ${closing ? 'animate-menu-out' : 'animate-menu-in'}`
        }
      >
        {children(close)}
      </div>
    </div>
  );
}
