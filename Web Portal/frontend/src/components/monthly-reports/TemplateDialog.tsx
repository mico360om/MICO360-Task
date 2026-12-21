import { useId, type ReactNode } from 'react';
import type { TemplateLang, TemplateSection } from '../../api/monthly-reports';
import { useDialog } from '../../hooks/useDialog';
import { t } from '../../lib/i18n';
import { goesToLabel, goesToOf } from '../../lib/report-sections';
import { Button } from '../ui/Button';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { TemplatePreview } from './FieldPreview';

/**
 * A template opened read only: a ready-made one before it is imported, or an old version. The form as its writers see
 * it, where each section goes in the management report, and one action at the foot.
 */
export function TemplateDialog({ title, note, sections, lang, warning, error, action, busy = false, onClose }: { title: ReactNode; note?: ReactNode; sections: TemplateSection[]; lang: TemplateLang; warning?: ReactNode; error?: string | null; action?: { label: string; onClick: () => void }; busy?: boolean; onClose: () => void }) {
  const id = useId();
  const ref = useDialog(busy ? () => {} : onClose);
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} data-template-dialog className={`card relative ${dialogPanel('form')} flex animate-scale-in flex-col overflow-hidden p-0`}>
          <header className="border-b border-line px-5 py-4">
            <h2 id={id} className="font-display text-lg font-semibold text-ink">{title}</h2>
            {note ? <div className="mt-1 text-sm text-ink-2">{note}</div> : null}
          </header>
          {/* The scrolling part can be reached with the keyboard: the preview itself has nothing to press. */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40" tabIndex={0} role="region" aria-label={t('Preview')}>
            <details className="mb-4 rounded-lg border border-line bg-ground px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium text-ink touch-wide:py-2">{t('Where each section goes in the management report')}</summary>
              <ul className="mt-2 flex flex-col gap-1 pb-1">
                {sections.map((s) => (
                  <li key={s.id} className="flex flex-wrap gap-x-2 text-ink-2">
                    <bdi className="text-ink">{s.title}</bdi>
                    <span aria-hidden="true" className="rtl:-scale-x-100">→</span>
                    <span>{goesToLabel(goesToOf(s))}</span>
                  </li>
                ))}
              </ul>
            </details>
            <TemplatePreview sections={sections} lang={lang} />
          </div>
          <footer className="border-t border-line px-5 py-3">
            {warning ? <p className="mb-3 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-ink">{warning}</p> : null}
            {error ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={onClose} disabled={busy} shortcut="cancel">{t('Close')}</Button>
              {action ? <Button onClick={action.onClick} loading={busy}>{action.label}</Button> : null}
            </div>
          </footer>
        </div>
      </div>
    </ModalPortal>
  );
}
