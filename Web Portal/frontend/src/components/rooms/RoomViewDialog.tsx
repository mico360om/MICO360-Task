import type { ReactNode } from 'react';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel, type DialogSize } from '../ui/dialog-size';
import { t } from '../../lib/i18n';

/** 1.28 stage 1b: a rooms window with no form — a title bar with Close and a scrolling body (door screens, the door preview). */
export function RoomViewDialog({ title, size = 'form', onClose, children }: { title: string; size?: DialogSize; onClose: () => void; children: ReactNode }) {
  const dialogRef = useDialog(onClose);
  return (
    <ModalPortal>
      <div className={dialogLayer(size)}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} className={`card relative flex flex-col overflow-hidden shadow-lift animate-scale-in ${dialogPanel(size)}`}>
          <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-3.5 sm:px-6">
            <h2 className="flex-1 font-display text-xl font-bold text-ink">{title}</h2>
            <button type="button" onClick={onClose} aria-label={t('Close')} title={t('Close (Esc)')} className="grid h-10 w-10 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">{children}</div>
        </div>
      </div>
    </ModalPortal>
  );
}
