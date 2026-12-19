import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArchiveIcon } from '../task-archive/ArchivedBadge';
import { NeedsInternet } from '../offline/NeedsInternet';
import { NEEDS_INTERNET, useNeedsInternet } from '../../lib/offline/online-only';
import { ShortcutHint, useShortcutHint } from '../shortcuts/ShortcutProvider';
import { t } from '../../lib/i18n';

/**
 * A small popup menu's open state: Escape closes it (and only it — not the drawer around it) and
 * returns focus to its button; a click anywhere else closes it too. Native listeners: the drawer's
 * own Escape handler is a native listener on an element around this one.
 */
export function useMenu() {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = wrap.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    const onDown = (e: MouseEvent) => {
      if (el && !el.contains(e.target as Node)) setOpen(false);
    };
    el?.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      el?.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);
  return { open, setOpen, wrap, trigger };
}

const ICON = { width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
export const DownloadIcon = () => (
  <svg viewBox="0 0 24 24" {...ICON} aria-hidden="true">
    <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
  </svg>
);
export const EyeIcon = ({ filled }: { filled?: boolean }) => (
  <svg viewBox="0 0 24 24" {...ICON} fill={filled ? 'currentColor' : 'none'} aria-hidden="true">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" fill={filled ? 'rgb(var(--c-surface))' : 'none'} />
  </svg>
);

const menuItemClass = 'flex w-full items-center gap-2 px-3 py-2 text-start text-sm text-ink hover:bg-ground focus-visible:bg-ground sm:py-1.5 sm:text-xs';
const headerButtonClass =
  'inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors sm:h-8 touch-wide:h-11';

/** "Export" in the header: download the task as Excel or PDF. */
export function ExportMenu({ onExport, className = '' }: { onExport: (format: 'xlsx' | 'pdf') => Promise<void>; className?: string }) {
  const { open, setOpen, wrap, trigger } = useMenu();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function run(format: 'xlsx' | 'pdf') {
    setOpen(false);
    setBusy(true);
    setFailed(false);
    try {
      await onExport(format);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={`relative ${className}`} ref={wrap}>
      {/* Offline app (Task 15): the server makes the file. */}
      <NeedsInternet>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        title={failed ? t('Couldn’t export the task. Try again.') : t('Download this task as Excel or PDF')}
        className={`${headerButtonClass} ${failed ? 'border-danger/40 text-danger' : 'border-line text-ink-2 hover:border-brand hover:text-brand'}`}
      >
        <DownloadIcon />
        {busy ? t('Exporting…') : failed ? t('Export failed') : t('Export')}
      </button>
      </NeedsInternet>
      {open ? (
        <div role="menu" className="absolute end-0 top-full z-30 mt-1 w-44 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-lift">
          <button role="menuitem" type="button" onClick={() => void run('xlsx')} className={menuItemClass}>
            {t('Excel (.xlsx)')}</button>
          <button role="menuitem" type="button" onClick={() => void run('pdf')} className={menuItemClass}>
            {t('PDF')}</button>
        </div>
      ) : null}
    </div>
  );
}

/** "Watch" in the header: follow the task's updates. */
export function WatchButton({ watching, count, onToggle, className = '' }: { watching: boolean; count?: number; onToggle: () => void; className?: string }) {
  // Offline app (Task 15): watching is saved on the server only.
  return (
    <NeedsInternet>
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={watching}
      title={watching ? t('Stop watching this task') : t('Watch this task for updates')}
      className={`${headerButtonClass} ${watching ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line text-ink-2 hover:border-brand hover:text-brand'} ${className}`}
    >
      <EyeIcon filled={watching} />
      {watching ? t('Watching') : t('Watch')}
      {count ? <span className="tabular-nums">{count}</span> : null}
    </button>
    </NeedsInternet>
  );
}

export const MoveIcon = () => (
  <svg viewBox="0 0 24 24" {...ICON} aria-hidden="true">
    <path d="M3 7h13M12 3l4 4-4 4M21 17H8M12 13l-4 4 4 4" />
  </svg>
);

export const MergeIcon = () => (
  <svg viewBox="0 0 24 24" {...ICON} aria-hidden="true">
    <path d="M6 3v4a5 5 0 0 0 5 5h2a5 5 0 0 1 5 5v4M18 3v4a5 5 0 0 1-3 4.6M6 21v-4" />
  </svg>
);

/** Duplicate Task: two sheets, one over the other. */
export const DuplicateIcon = () => (
  <svg viewBox="0 0 24 24" {...ICON} aria-hidden="true">
    <rect x="8" y="8" width="13" height="13" rx="2" />
    <path d="M4 16V5a1 1 0 0 1 1-1h11" />
  </svg>
);

/** Send reminder: a bell. */
export const BellIcon = () => (
  <svg viewBox="0 0 24 24" {...ICON} aria-hidden="true">
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
  </svg>
);

export const TemplateIcon = () => (
  <svg viewBox="0 0 24 24" {...ICON} aria-hidden="true">
    <rect x="6" y="3" width="15" height="14" rx="2" />
    <path d="M3 7v11a3 3 0 0 0 3 3h11M13.5 7v6M10.5 10h6" />
  </svg>
);

/**
 * "⋯ More actions": the header's secondary actions in one menu. Watching and exporting have header
 * buttons on wider screens, so the menu is the way to them on small ones; duplicating the task, moving
 * it to another project and saving it as a template live only here, so with any of them the menu shows
 * on every screen.
 * Unavailable, the move says why. Choosing an item gives focus back to the menu button (a dialog it
 * opens returns focus there).
 */
export function MoreActionsMenu({
  watching,
  onToggleWatch,
  onExport,
  onDuplicate,
  onMoveToProject,
  moveUnavailable,
  onSaveAsTemplate,
  onMerge,
  mergeUnavailable,
  onArchive,
  onRemind,
  remindUnavailable,
  className = '',
}: {
  watching?: boolean;
  onToggleWatch?: () => void;
  onExport?: (format: 'xlsx' | 'pdf') => Promise<void>;
  /** Duplicate Task: a copy of it, reviewed in the New task form ("Duplicate…"). */
  onDuplicate?: () => void;
  /** Move the task to another project ("Move to another project…"). */
  onMoveToProject?: () => void;
  /** Why it can't be moved now (the item is shown, unavailable, with this reason). */
  moveUnavailable?: string | null;
  /** Save the task as a task template ("Save as template…": whoever runs its project). */
  onSaveAsTemplate?: () => void;
  /** 1.23.1: merge it with other tasks ("Merge with other tasks…": administrators and its project's managers). */
  onMerge?: () => void;
  /** Why it can't be merged now (the item is shown, unavailable, with this reason). */
  mergeUnavailable?: string | null;
  /** Task archive: archive it ("Archive": administrators and the people who run its project; it can be undone). */
  onArchive?: () => void;
  /** Send reminder (20 Dec 2026): remind its assignees now, by email and/or SMS ("Send reminder…": anyone on the task). */
  onRemind?: () => void;
  /** Why a reminder can't be sent now (the item is shown, unavailable, with this reason). */
  remindUnavailable?: string | null;
  className?: string;
}) {
  const { open, setOpen, wrap, trigger } = useMenu();
  // Offline app (Task 15): every action in this menu needs the server (fix round 1: Duplicate too — its form reads
  // the copy from the server) — shown, unavailable, "Needs internet".
  const offline = useNeedsInternet();
  // Shift+D duplicates (keyboard shortcuts, Dec 2026 update): shown beside the item.
  const duplicateHint = useShortcutHint('duplicate');
  if (!onToggleWatch && !onExport && !onDuplicate && !onMoveToProject && !onSaveAsTemplate && !onMerge && !onArchive && !onRemind) return null;
  // With the duplicate, the move, the template, the merge or the archive in it, the menu shows everywhere and these repeat header buttons on wider screens.
  const headerToo = onDuplicate || onMoveToProject || onSaveAsTemplate || onMerge || onArchive || onRemind ? 'sm:hidden' : '';
  const choose = (act: () => void) => {
    setOpen(false);
    trigger.current?.focus();
    act();
  };
  /** Shown but can't be chosen now, saying why. */
  const unavailable = (label: string, icon: ReactNode, why: string, extra = '') => (
    <button role="menuitem" type="button" aria-disabled="true" data-needs-internet={why === t(NEEDS_INTERNET) ? '' : undefined} className={`${menuItemClass} cursor-default items-start text-ink-3 hover:bg-transparent ${extra}`}>
      <span className="mt-0.5 flex-none">{icon}</span>
      <span className="min-w-0">
        <span className="block">{label}</span>
        <span className="mt-0.5 block text-[11px] leading-snug text-ink-3">{why}</span>
      </span>
    </button>
  );
  const item = (label: string, act: () => void, icon: ReactNode, extra = '', shortcut?: 'duplicate') =>
    offline ? (
      unavailable(label, icon, t(NEEDS_INTERNET), extra)
    ) : (
      <button role="menuitem" type="button" onClick={() => choose(act)} aria-keyshortcuts={shortcut ? duplicateHint?.aria : undefined} className={`${menuItemClass} ${extra}`}>
        {icon}
        {label}
        {shortcut ? <ShortcutHint action={shortcut} className="ms-auto" /> : null}
      </button>
    );
  return (
    <div className={`relative ${className}`} ref={wrap}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('More actions')}
        title={t('More actions')}
        className="grid h-9 w-9 place-items-center rounded-lg border border-line text-ink-2 transition-colors hover:border-brand hover:text-brand touch-wide:h-11 touch-wide:w-11"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open ? (
        <div role="menu" aria-label={t('More actions')} className="absolute end-0 top-full z-30 mt-1 w-64 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-lift">
          {onToggleWatch ? item(watching ? t('Stop watching') : t('Watch this task'), onToggleWatch, <EyeIcon filled={watching} />, headerToo) : null}
          {onExport ? item(t('Export as Excel'), () => void onExport('xlsx').catch(() => {}), <DownloadIcon />, headerToo) : null}
          {onExport ? item(t('Export as PDF'), () => void onExport('pdf').catch(() => {}), <DownloadIcon />, headerToo) : null}
          {onRemind ? (remindUnavailable ? unavailable(t('Send reminder…'), <BellIcon />, remindUnavailable) : item(t('Send reminder…'), onRemind, <BellIcon />)) : null}
          {onDuplicate ? item(t('Duplicate…'), onDuplicate, <DuplicateIcon />, '', 'duplicate') : null}
          {onMoveToProject ? (
            moveUnavailable ? (
              unavailable(t('Move to another project…'), <MoveIcon />, moveUnavailable)
            ) : (
              item(t('Move to another project…'), onMoveToProject, <MoveIcon />)
            )
          ) : null}
          {onMerge ? (
            mergeUnavailable ? (
              unavailable(t('Merge with other tasks…'), <MergeIcon />, mergeUnavailable)
            ) : (
              item(t('Merge with other tasks…'), onMerge, <MergeIcon />)
            )
          ) : null}
          {onSaveAsTemplate ? item(t('Save as template…'), onSaveAsTemplate, <TemplateIcon />) : null}
          {onArchive ? item(t('Archive'), onArchive, <ArchiveIcon />) : null}
        </div>
      ) : null}
    </div>
  );
}
