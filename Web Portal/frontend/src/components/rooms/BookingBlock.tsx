import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../lib/i18n';

/**
 * 1.28.1 (owner): one booking on the Rooms page timeline. A short booking on a long day is a thin block that cuts
 * its words off, so the block is a focusable button named with its full title and time, and a small tooltip shows
 * them on hover, on keyboard focus and on a tap (a `title` attribute never shows on a touch screen). Escape, moving
 * away, a second tap or a tap elsewhere hides it. The tooltip is placed in `<body>` with fixed positioning, so the
 * scrolling timeline never cuts it off.
 */
export function BookingBlock({
  title,
  time,
  mine,
  left,
  width,
  note,
  finished = false,
}: {
  title: string;
  time: string;
  mine: boolean;
  left: number;
  width: number;
  /** Owner 4 Dec: how a finished booking ended ("Ended early", "Released, nobody checked in"). */
  note?: string;
  /** A finished booking: shown faded, so it reads as history (its time is free again). */
  finished?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  /** The kind of the press under way: a mouse click keeps the tooltip open; a tap or pen toggles it. */
  const pressKind = useRef<string | null>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = button.current?.getBoundingClientRect();
      const t = tip.current;
      if (!b || !t) return;
      const [w, h] = [t.offsetWidth, t.offsetHeight];
      const above = b.top - 6 - h;
      const top = above >= 8 ? above : b.bottom + 6;
      const x = Math.max(8, Math.min(b.left + b.width / 2 - w / 2, window.innerWidth - w - 8));
      setPos((p) => (p && p.top === top && p.left === x ? p : { top, left: x }));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  return (
    <li className="absolute inset-y-1" style={{ insetInlineStart: `${left}%`, width: `${width}%` }}>
      <button
        ref={button}
        type="button"
        aria-label={note ? t('{title}, {time}, {note}', { title, time, note }) : t('{title}, {time}', { title, time })}
        data-finished={finished ? 'true' : undefined}
        aria-describedby={open ? id : undefined}
        className={`block h-full w-full overflow-hidden rounded-md px-1.5 py-1 text-start text-[11px] leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
          finished ? 'border border-dashed border-ink-3 bg-ink/[0.12] text-ink' : mine ? 'bg-brand text-white' : 'bg-line text-ink'
        }`}
        onPointerDown={(e) => {
          pressKind.current = e.pointerType || 'mouse';
        }}
        onFocus={() => {
          // A press focuses the button first; the click that follows decides (so a tap isn't opened and shut at once).
          if (!pressKind.current) setOpen(true);
        }}
        onBlur={() => {
          pressKind.current = null;
          setOpen(false);
        }}
        onMouseEnter={() => {
          // A tap also sends a stand-in mouse enter before its click: leave that one to the click.
          if (pressKind.current && pressKind.current !== 'mouse') return;
          setOpen(true);
        }}
        onMouseLeave={() => {
          if (pressKind.current && pressKind.current !== 'mouse') return;
          if (document.activeElement !== button.current) setOpen(false);
        }}
        onClick={() => {
          const kind = pressKind.current;
          pressKind.current = null;
          setOpen((o) => (kind === 'mouse' ? true : !o));
        }}
      >
        <span aria-hidden="true" dir="auto" className="block truncate font-semibold">
          {title}
        </span>
        <span aria-hidden="true" className="block truncate">
          {time}
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={tip}
              id={id}
              role="tooltip"
              className="pointer-events-none fixed z-[60] max-w-[16rem] rounded-lg bg-ink px-3 py-2 text-xs leading-snug text-white shadow-lift"
              style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
            >
              <p dir="auto" className="font-semibold">{title}</p>
              <p className="tabular-nums opacity-90">{time}</p>
              {note ? <p className="mt-0.5 opacity-90">{note}</p> : null}
            </div>,
            document.body,
          )
        : null}
    </li>
  );
}
