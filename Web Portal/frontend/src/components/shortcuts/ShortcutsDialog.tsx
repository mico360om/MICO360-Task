import { useId, useMemo, useRef, useState } from 'react';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { SHORTCUTS, filterShortcuts, isSequence, shortcutKeys, type Platform, type ShortcutAction, type ShortcutGroup } from '../../lib/shortcuts';
import { msg, t } from '../../lib/i18n';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { Toggle } from '../ui/Toggle';

/** The groups, in order, with the name each shows. */
const GROUPS: { id: ShortcutGroup; label: string }[] = [
  { id: 'Anywhere', label: msg('Anywhere') },
  { id: 'Go to', label: msg('Go to') },
  { id: 'Forms and dialogs', label: msg('Forms and dialogs') },
  { id: 'On a page', label: msg('On a page') },
  { id: 'Task panel', label: msg('Task panel') },
];
/** Groups made only of single keys: "(switched off)" beside their name while single keys are off. */
const SINGLE_GROUPS = new Set<ShortcutGroup>(['Go to', 'On a page', 'Task panel']);

function KeyCap({ k }: { k: string }) {
  return <kbd className="min-w-[1.75rem] rounded-md border border-line bg-ground px-1.5 py-0.5 text-center font-sans text-xs font-semibold text-ink">{k}</kbd>;
}

/**
 * The list of keyboard shortcuts (Ctrl+/ or ?), grouped by where they work, with the keys as this
 * keyboard has them (⌘ on a Mac), and the switch for single-key shortcuts.
 * Dec 2026 update: a search box at the top (focus starts there), the "Go to" and "Task panel" groups, and only the
 * shortcuts that apply to the person (`hidden` leaves the others out).
 */
export function ShortcutsDialog({
  platform,
  singleKeys,
  hidden,
  onSingleKeys,
  onClose,
}: {
  platform: Platform;
  singleKeys: boolean;
  hidden?: ReadonlySet<ShortcutAction>;
  onSingleKeys: (on: boolean) => void;
  onClose: () => void;
}) {
  const dialogRef = useDialog<HTMLDivElement>(onClose, { initialFocus: 'field' });
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const mine = useMemo(() => SHORTCUTS.filter((s) => !hidden?.has(s.action)), [hidden]);
  const shown = filterShortcuts(mine, query, platform, (text) => t(text));
  // The switch names the single keys this person has: "N, E, Delete, R, /, J, K, … ? and G then a letter".
  const singles = mine.filter((s) => s.single && !isSequence(s.action)).map((s) => shortcutKeys(s.action, 'other')[0]!.join('+'));
  const singleText = `${[...singles, '?'].join(', ')}${mine.some((s) => isSequence(s.action)) ? ` ${t('and G then a letter')}` : ''}`;
  return (
    <ModalPortal>
      <div className={dialogLayer('form', { onTop: true })}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-title"
          tabIndex={-1}
          className={`card relative flex ${dialogPanel('form')} animate-scale-in flex-col overflow-hidden outline-none`}
        >
          <div className="flex items-center gap-3 border-b border-line px-5 py-4">
            <h2 id="shortcuts-title" className="flex-1 font-display text-lg font-semibold text-ink">
              {t('Keyboard shortcuts')}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close')}
              title={t('Close (Esc)')}
              className="grid h-9 w-9 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          <div className="border-b border-line px-5 py-3">
            <label htmlFor={searchId} className="sr-only">
              {t('Find a shortcut')}
            </label>
            <input
              ref={searchRef}
              id={searchId}
              type="search"
              dir="auto"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('Find a shortcut — “bookmark”, “chat”, “Ctrl+S”…')}
              className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20 touch-wide:h-11"
            />
          </div>

          {/* Taller than the window with every shortcut: Tab reaches it, so the arrow keys scroll it. */}
          <div tabIndex={0} role="region" aria-label={t('All shortcuts')} className="min-h-0 flex-1 overflow-y-auto px-5 py-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40">
            {shown.length === 0 ? (
              <p role="status" className="py-6 text-center text-sm text-ink-2">
                {t('No shortcut matches “{query}”.', { query: query.trim() })}
              </p>
            ) : null}
            {GROUPS.map(({ id: group, label }) => {
              const rows = shown.filter((s) => s.group === group);
              if (rows.length === 0) return null;
              const headingId = `shortcuts-${group.replace(/\s+/g, '-')}`;
              return (
                <section key={group} aria-labelledby={headingId} className="mb-4 last:mb-0">
                  <h3 id={headingId} className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-3">
                    {t(label)}
                    {SINGLE_GROUPS.has(group) && !singleKeys ? <span className="ms-2 normal-case tracking-normal text-ink-3">{t('(switched off)')}</span> : null}
                  </h3>
                  <ul className="divide-y divide-line">
                    {rows.map((s) => (
                      <li key={s.action} className={`flex items-center gap-3 py-2 ${s.single && !singleKeys ? 'opacity-50' : ''}`}>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-ink">{t(s.label)}</p>
                          <p className="text-xs text-ink-2">{t(s.description)}</p>
                        </div>
                        {/* Keys read left to right in Arabic too (Ctrl then S; G then D). */}
                        <div dir="ltr" className="flex flex-none flex-wrap items-center justify-end gap-1.5 text-xs text-ink-3">
                          {shortcutKeys(s.action, platform).map((combo, i) => (
                            <span key={combo.join('+')} className="inline-flex items-center gap-1">
                              {i > 0 ? <span dir="auto">{t('or')}</span> : null}
                              {isSequence(s.action) ? (
                                <>
                                  <KeyCap k={combo[0]!} />
                                  <span dir="auto">{t('then')}</span>
                                  <KeyCap k={combo[1]!} />
                                </>
                              ) : (
                                combo.map((k) => <KeyCap key={k} k={k} />)
                              )}
                            </span>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>

          <div className="flex items-start gap-3 border-t border-line bg-ground/60 px-5 py-3">
            {/* The shared switch: 44px tall to a finger, the same drawn track. */}
            <span className="mt-0.5 flex flex-none touch-wide:-my-2.5">
              <Toggle on={singleKeys} onChange={() => onSingleKeys(!singleKeys)} label={t('Single-key shortcuts')} describedBy="shortcuts-single-help" />
            </span>
            <div className="min-w-0 text-xs text-ink-2">
              <p className="font-semibold text-ink">{t('Single-key shortcuts')}</p>
              <p id="shortcuts-single-help">
                <span dir="ltr">{singleText}</span> {t('work when you’re not typing in a box. Switch them off if they get in your way (for example with a screen reader).')}
              </p>
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
