import { useId } from 'react';
import { RULE_TEMPLATES, type RuleTemplate } from '../../lib/automation-rule-words';
import { t } from '../../lib/i18n';
import { useDialog } from '../../hooks/useDialog';
import { Button } from '../ui/Button';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';

/** The ready-made rules as cards: pick one to start from it (it opens in the rule form, ready to change). */
export function TemplateCards({ onPick }: { onPick: (tpl: RuleTemplate) => void }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2" aria-label={t('Ready-made rules')}>
      {RULE_TEMPLATES.map((tpl) => (
        <li key={tpl.id}>
          <button
            type="button"
            className="tap grid h-full w-full gap-1 rounded-xl border border-line bg-surface p-3 text-start hover:border-brand focus-visible:border-brand"
            onClick={() => onPick(tpl)}
            data-rule-template={tpl.id}
          >
            <span className="text-sm font-semibold text-ink">{t(tpl.title)}</span>
            <span className="text-xs text-ink-2">{t(tpl.description)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** "New rule": start from a ready-made rule, or from a blank one. */
export function RuleTemplatesDialog({ onPick, onBlank, onClose }: { onPick: (tpl: RuleTemplate) => void; onBlank: () => void; onClose: () => void }) {
  const dialogRef = useDialog(onClose);
  const headingId = useId();
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={headingId} className={`card relative flex ${dialogPanel('form')} animate-scale-in flex-col overflow-hidden`} data-rule-templates>
          <header className="border-b border-line px-4 py-3 sm:px-5">
            <h2 id={headingId} className="text-base font-semibold text-ink">{t('New rule')}</h2>
            <p className="text-sm text-ink-2">{t('Start from a ready-made rule and change it as you like, or start from a blank one.')}</p>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
            <TemplateCards onPick={onPick} />
          </div>
          <footer className="flex flex-wrap gap-3 border-t border-line px-4 py-3 sm:px-5">
            <Button type="button" onClick={onBlank}>{t('Blank rule')}</Button>
            <Button type="button" variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          </footer>
        </div>
      </div>
    </ModalPortal>
  );
}
