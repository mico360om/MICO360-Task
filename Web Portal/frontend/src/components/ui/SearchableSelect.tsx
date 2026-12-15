import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { TOUCH_TALL } from '../../lib/touch';
import { useTruncated } from '../../lib/useTruncated';
import { t as tx } from '../../lib/i18n';

interface PanelRect {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
}

export interface SelectOption {
  value: string;
  label: string;
  /** Optional secondary text shown to the right of the label (e.g. a code or status). */
  hint?: string;
  /** Optional picture before the label (a project's icon, a status dot) — decorative. */
  icon?: ReactNode;
  /** Shown greyed and can't be picked (its hint says why). */
  disabled?: boolean;
}

export interface SearchableSelectProps {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Accessible name for the trigger (maps to aria-label). */
  ariaLabel?: string;
  disabled?: boolean;
  emptyText?: string;
  className?: string;
  id?: string;
  /** Marks the field as wrong (with its message's id in `describedBy`). */
  invalid?: boolean;
  describedBy?: string;
  /** 'lg': as tall as the large form fields (44px). 'chip': a small pill as wide as its words (its list stays readable). */
  size?: 'md' | 'lg' | 'chip';
  /** A chip's own colours (e.g. a status tone). */
  chipClassName?: string;
}

/** A chip's list is at least this wide, however narrow the chip. */
const CHIP_PANEL_MIN = 224;
/** Any list is at least this wide (a narrow time box's "Type to filter…" stays whole). */
const PANEL_MIN = 144;

/**
 * Accessible, dependency-free combobox: a trigger button that opens a filterable option list.
 * Type to filter, click or Enter to select, arrow keys to move, Escape / click-outside to close.
 * A drop-in replacement for a native <select> where the option set benefits from search.
 * After a choice, Escape or Tab, focus goes back to the trigger (the panel is portaled to
 * <body>, so otherwise keyboard focus would fall to the end of the page).
 */
export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = tx('Select…'),
  ariaLabel,
  disabled,
  emptyText = tx('No matches'),
  className,
  id,
  invalid,
  describedBy,
  size = 'md',
  chipClassName = 'bg-ground text-ink-2',
}: SearchableSelectProps) {
  const chip = size === 'chip';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState<PanelRect | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  // Anchor the (portaled) panel to the trigger, flipping upward when there's no room below.
  const position = () => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const PANEL_MAX = 300; // filter input + max list height
    const dropUp = below < PANEL_MAX && r.top > below;
    const width = Math.max(r.width, chip ? CHIP_PANEL_MIN : PANEL_MIN);
    // A list wider than its trigger keeps its start edge on the trigger's: the left edges, or (right to left) the right edges.
    const rtl = document.documentElement.dir === 'rtl';
    const left = width > r.width ? Math.max(8, Math.min(rtl ? r.right - width : r.left, window.innerWidth - width - 8)) : r.left;
    setRect(dropUp ? { left, width, bottom: window.innerHeight - r.top + 4 } : { left, width, top: r.bottom + 4 });
  };

  useLayoutEffect(() => {
    if (!open) return;
    position();
    const onReflow = () => position();
    // capture:true also catches scrolling inside any ancestor (cards, panes).
    window.addEventListener('scroll', onReflow, true);
    window.addEventListener('resize', onReflow);
    return () => {
      window.removeEventListener('scroll', onReflow, true);
      window.removeEventListener('resize', onReflow);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value);
  const shownLabel = selected ? selected.label : placeholder;
  // The trigger's words, and whether the trigger cuts them short (then they are its tooltip).
  const [labelRef, labelCut] = useTruncated<HTMLSpanElement>(shownLabel);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      // The panel is portaled outside rootRef, so it must be excluded explicitly.
      if (rootRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  /** Open on the chosen option (a time list opens at 13:00, not 00:00), with nothing typed. */
  const centerNext = useRef(false);
  const toggle = () => {
    if (!open) {
      setQuery('');
      setActive(Math.max(0, options.findIndex((o) => o.value === value)));
      centerNext.current = true;
    }
    setOpen(!open);
  };

  // The highlighted option stays in sight: in the middle of the list when it opens, then (arrow keys)
  // just inside its edge.
  useLayoutEffect(() => {
    if (!open) return;
    const list = document.getElementById(listId);
    const option = document.getElementById(`${listId}-${active}`);
    if (!list || !option) return;
    const l = list.getBoundingClientRect();
    const o = option.getBoundingClientRect();
    if (centerNext.current) {
      centerNext.current = false;
      list.scrollTop += o.top - l.top - (l.height - o.height) / 2;
    } else if (o.top < l.top) list.scrollTop -= l.top - o.top;
    else if (o.bottom > l.bottom) list.scrollTop += o.bottom - l.bottom;
  }, [open, active, listId]);

  /** Close the panel and put keyboard focus back on the trigger. */
  const closeToTrigger = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const choose = (v: string) => {
    onChange(v);
    closeToTrigger();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = filtered[active];
      if (o && !o.disabled) choose(o.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // close just this panel, not a dialog it sits in
      closeToTrigger();
    } else if (e.key === 'Tab') {
      // Leave the (portaled) panel from where it was opened, so Tab continues through the form.
      closeToTrigger();
    }
  };

  return (
    <div ref={rootRef} className={`relative ${chip ? 'inline-flex max-w-full' : ''} ${className ?? ''}`}>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => !disabled && toggle()}
        className={
          chip
            ? `inline-flex min-h-7 max-w-full items-center gap-1 rounded-full px-2.5 text-xs font-medium outline-none compact:min-h-6 transition-[filter] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-60 ${chipClassName} ${TOUCH_TALL}`
            : `flex w-full items-center justify-between gap-2 border bg-surface text-start text-sm text-ink ${size === 'lg' ? '!min-h-[44px] rounded-xl px-3.5 py-2' : `rounded-lg px-3 py-2 ${TOUCH_TALL}`} outline-none transition-colors focus:ring-2 disabled:opacity-50 ${invalid ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-line focus:border-brand focus:ring-brand/20'}`
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected?.icon ? <span aria-hidden="true" className="flex flex-none">{selected.icon}</span> : null}
          <span ref={labelRef} dir="auto" title={labelCut ? shownLabel : undefined} className={`truncate text-start ${chip ? '' : selected ? 'text-ink' : 'text-ink-2'}`}>
            {shownLabel}
          </span>
        </span>
        <span aria-hidden className={`shrink-0 ${chip ? 'text-[10px] opacity-70' : 'text-ink-2'}`}>▾</span>
      </button>

      {open
        ? createPortal(
            <div
              ref={panelRef}
              data-searchable-select-panel=""
              style={{
                position: 'fixed',
                left: rect?.left ?? 0,
                width: rect?.width,
                top: rect?.top,
                bottom: rect?.bottom,
                zIndex: 70,
              }}
              className="overflow-hidden rounded-lg border border-line bg-surface shadow-lift"
            >
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={tx('Filter {what}', { what: ariaLabel ?? tx('options') })}
            aria-controls={listId}
            aria-expanded
            aria-autocomplete="list"
            aria-activedescendant={filtered[active] ? `${listId}-${active}` : undefined}
            value={query}
            placeholder={tx('Type to filter…')}
            dir="auto"
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="w-full border-b border-line bg-surface px-3 py-2 text-sm text-ink outline-none"
          />
          <ul id={listId} role="listbox" className="max-h-56 overflow-y-auto py-1">
            {/* The <li>s are layout only: the listbox's children, to a screen reader, are its options. */}
            {filtered.length === 0 ? (
              <li role="presentation" className="px-3 py-2 text-sm text-ink-2">{emptyText}</li>
            ) : (
              filtered.map((o, i) => (
                <li key={o.value} role="presentation">
                  <button
                    type="button"
                    role="option"
                    id={`${listId}-${i}`}
                    aria-selected={o.value === value}
                    aria-disabled={o.disabled || undefined}
                    title={o.disabled ? o.hint : undefined}
                    onClick={() => !o.disabled && choose(o.value)}
                    onMouseEnter={() => setActive(i)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm ${
                      o.disabled ? 'cursor-not-allowed text-ink-2 opacity-60' : i === active ? 'bg-brand/10 text-brand' : 'text-ink hover:bg-ground'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {o.icon ? <span aria-hidden="true" className="flex flex-none">{o.icon}</span> : null}
                      <span dir="auto" className="truncate text-start">{o.label}</span>
                    </span>
                    {o.hint ? <span className="shrink-0 text-xs text-ink-2">{o.hint}</span> : null}
                  </button>
                </li>
              ))
            )}
          </ul>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
