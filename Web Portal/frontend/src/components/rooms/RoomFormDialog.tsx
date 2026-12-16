import { useId, type FormEvent, type ReactNode } from 'react';
import { useDialog } from '../../hooks/useDialog';
import { Button } from '../ui/Button';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { t } from '../../lib/i18n';

/**
 * 1.28 Meeting rooms: the frame shared by the rooms dialogs (Add/Edit room, Add/Edit building, Book a room) —
 * a title bar with Close, a scrolling body, and Cancel / Save at the bottom.
 */
export function RoomFormDialog({
  title,
  saving,
  error,
  saveLabel,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  saving: boolean;
  error: string | null;
  saveLabel?: string;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const close = saving ? () => {} : onClose;
  const dialogRef = useDialog(close);
  const errorId = useId();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={close} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className={`keyboard-flow-cramped card relative flex flex-col overflow-hidden shadow-lift animate-scale-in ${dialogPanel('form')}`}
        >
          <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-3.5 sm:px-6">
            <h2 className="flex-1 font-display text-xl font-bold text-ink">{title}</h2>
            <button type="button" onClick={close} aria-label={t('Close')} title={t('Close (Esc)')} className="grid h-10 w-10 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
          <form onSubmit={submit} noValidate className="keyboard-flow-body flex min-h-0 flex-1 flex-col" aria-describedby={error ? errorId : undefined}>
            <div className="keyboard-flow-body min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
              {error ? (
                <p id={errorId} role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                  {error}
                </p>
              ) : null}
              {children}
            </div>
            <div className="flex flex-none gap-2 border-t border-line bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:justify-end sm:px-6">
              <button type="button" title={t('Cancel (Esc)')} aria-keyshortcuts="Escape" onClick={close} disabled={saving} className="!min-h-[44px] flex-1 rounded-xl border border-line px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-ground disabled:opacity-50 sm:flex-none">
                {t('Cancel')}</button>
              <Button type="submit" loading={saving} className="!min-h-[44px] flex-[2] sm:min-w-[8rem] sm:flex-none">
                {saving ? t('Saving…') : (saveLabel ?? t('Save'))}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}
