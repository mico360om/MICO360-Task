import { useRef } from 'react';

/** How far down (px) a sheet is dragged before letting go closes it. */
export const SHEET_DRAG_CLOSE = 80;

/**
 * The grip at the top of a bottom sheet (phone app, 15 Dec 2026): drag it down to close the sheet, as in any
 * phone app. Only a finger or pen drag: a mouse and the keyboard use the sheet's Close button (the grip is not a
 * control a screen reader hears). The sheet follows the finger; let go past 80px and it closes, otherwise it
 * springs back. The sheet is the nearest [data-sheet] (a panel that holds the dialog, like the task panel) or dialog. The grip's strip is 24px tall over the whole width — an easy target.
 */
export function SheetHandle({ onClose }: { onClose: () => void }) {
  const start = useRef<{ y: number; id: number } | null>(null);
  const sheet = (el: HTMLElement) => el.closest<HTMLElement>('[data-sheet], [role="dialog"]');
  return (
    <div
      aria-hidden="true"
      data-sheet-handle
      className="flex h-6 flex-none cursor-grab touch-none items-center justify-center"
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse') return;
        start.current = { y: e.clientY, id: e.pointerId };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!start.current || start.current.id !== e.pointerId) return;
        const dy = Math.max(0, e.clientY - start.current.y);
        const el = sheet(e.currentTarget);
        if (el) {
          el.style.transition = 'none';
          el.style.transform = dy ? `translateY(${dy}px)` : '';
        }
      }}
      onPointerUp={(e) => {
        if (!start.current || start.current.id !== e.pointerId) return;
        const dy = e.clientY - start.current.y;
        start.current = null;
        const el = sheet(e.currentTarget);
        if (el) {
          el.style.transition = '';
          el.style.transform = '';
        }
        if (dy > SHEET_DRAG_CLOSE) onClose();
      }}
      onPointerCancel={(e) => {
        start.current = null;
        const el = sheet(e.currentTarget);
        if (el) {
          el.style.transition = '';
          el.style.transform = '';
        }
      }}
    >
      <span className="h-1.5 w-10 rounded-full bg-line" />
    </div>
  );
}
