import { Suspense, lazy, useState } from 'react';
import { Button } from './ui/Button';
import { loadWithRecovery } from '../lib/update-recovery';
import { useShortcut } from './shortcuts/ShortcutProvider';
import { TOUCH_TALL } from '../lib/touch';
import { useNewFromAddress } from '../lib/useNewFromAddress';
import { t } from '../lib/i18n';

export interface NewTaskButtonProps {
  onCreated?: () => void;
  size?: 'sm' | 'md' | 'lg';
  /** Collapse the label to just the icon on small screens (for the header). */
  compact?: boolean;
  className?: string;
  /** The N shortcut's priority: the header's button passes 0 so a page's own "New …" wins. */
  shortcutPriority?: number;
  /** The header's button: `?new=task` on arrival opens the form (the installed app's "New task" shortcut). */
  openFromAddress?: boolean;
  /** Phone app (15 Dec 2026): the round "+" floating above the tab bar — 56px, the icon only (its name stays "New Task"). */
  fab?: boolean;
}

// 1.25.2: the task form loads the first time it is opened, not with every page.
const NewTaskModal = lazy(loadWithRecovery(() => import('./NewTaskModal').then((m) => ({ default: m.NewTaskModal }))));

/** "New Task" button + the global create dialog. Drop it anywhere (header, page). */
export function NewTaskButton({ onCreated, size = 'md', compact = false, className = '', shortcutPriority, openFromAddress = false, fab = false }: NewTaskButtonProps) {
  const [open, setOpen] = useState(false);
  useShortcut('new', () => setOpen(true), { priority: shortcutPriority });
  useNewFromAddress(() => setOpen(true), 'task', openFromAddress);
  return (
    <>
      {/* 44px tall on a touch screen, wherever it is (a page's header gave it 36px). */}
      <Button
        size={size}
        onClick={() => setOpen(true)}
        className={fab ? '!h-14 !w-14 !rounded-2xl !p-0 shadow-lift' : `${TOUCH_TALL} ${className}`.trim()}
        aria-haspopup="dialog"
        aria-label={compact || fab ? t('New Task') : undefined}
        title={t('New task')}
        shortcut="new"
        data-fab={fab ? '' : undefined}
      >
        <svg viewBox="0 0 24 24" width={fab ? 26 : 16} height={fab ? 26 : 16} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        {fab ? null : <span className={compact ? 'hidden sm:inline' : ''}>{t('New Task')}</span>}
      </Button>
      {open ? (
        <Suspense fallback={null}>
          <NewTaskModal onClose={() => setOpen(false)} onCreated={onCreated} />
        </Suspense>
      ) : null}
    </>
  );
}
