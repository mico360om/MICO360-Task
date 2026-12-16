import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { t } from "../../../lib/i18n";
import {
  FacilityIcon,
  facilityLabel,
  roomFacilities,
} from "../room-facilities";
import { u } from "./door-kit";

/**
 * The door screen's "Room facilities" (owner, 16 Dec 2026: "Improve the Room facilities properly" — the round icons
 * alone meant nothing from across a corridor, and the last one sat alone): an even grid of tiles, each the facility's
 * icon and its plain name, in the Room layout tile's look (a white card with a faint edge, the icon in a tinted
 * square, the name in bold). The columns follow the box's width (every column the same width, never one tile alone
 * on a wide row); when more facilities than `rows` lines hold, the last tile is "+N more" (owner rule 4 Dec: a door
 * screen never scrolls or clips). Nothing listed: nothing drawn (the template drops its heading too).
 *
 * Sizes are in door units (`u`: 1% of the screen's short side), so a 10" tablet across a corridor and a 7" one read
 * the same. `dark`: on a dark ground (white words, a glassy tile). `fill`: the block takes the free height of its
 * (column) parent and draws as many lines as fit there (`rows` at most) — none at all when not even one fits.
 */
const TILE_H = 6.4;
const GAP = 1.2;
/** The narrowest a tile may be (door units): room for the icon and "Conference phone" on two lines. */
const MIN_TILE_W = 19;

/** Columns that fit `width` px, each at least `minTile` door units wide (1 when the width isn't known yet). */
export function facilityColumns(
  width: number,
  unit: number,
  minTile = MIN_TILE_W,
  gap = GAP,
): number {
  if (!(width > 0) || !(unit > 0)) return 0;
  return Math.max(
    1,
    Math.floor((width + gap * unit) / ((minTile + gap) * unit)),
  );
}

/** Lines of tiles that fit `height` px (0 when not even one does). */
export function facilityRows(
  height: number,
  unit: number,
  tileH = TILE_H,
  gap = GAP,
): number {
  if (!(height > 0) || !(unit > 0)) return 0;
  return Math.max(
    0,
    Math.floor((height + gap * unit + 0.5) / ((tileH + gap) * unit)),
  );
}

/**
 * The grid for `total` facilities in at most `cols` × `rows` cells: how many to draw, how many go into "+N more",
 * and the columns to use — when all fit, the fewest columns that need no extra line, so the lines are even (5 in a
 * 4-wide box: 3 + 2, not 4 + 1).
 */
export function facilityCells(
  total: number,
  cols: number,
  rows: number,
): { shown: number; hidden: number; cols: number } {
  if (!cols || !rows) return { shown: total, hidden: 0, cols };
  const cells = cols * rows;
  if (total <= cells) {
    const lines = Math.max(1, Math.ceil(total / cols));
    return {
      shown: total,
      hidden: 0,
      cols: Math.max(1, Math.ceil(total / lines)),
    };
  }
  const shown = Math.max(0, cells - 1);
  return { shown, hidden: total - shown, cols };
}

const tint = (colour: string): string =>
  /^#[0-9a-f]{6}$/i.test(colour) ? `${colour}1A` : "rgba(33,27,26,0.06)";

export function DoorFacilities({
  items,
  colour = "#8B1E1E",
  dark = false,
  rows = 2,
  fill = false,
  divider,
  heading = true,
  className = "",
  style,
}: {
  items: readonly string[];
  /** The icon's colour (the status colour on Split; the brand red elsewhere). */
  colour?: string;
  dark?: boolean;
  /** The most lines of tiles (the last cell becomes "+N more" when they don't all fit). */
  rows?: number;
  /** Take the parent's free height and fit the lines to it (`rows` at most). */
  fill?: boolean;
  /** A line above the block in this colour (drawn only while tiles show). */
  divider?: string;
  /** Draw the "Room facilities" heading above the tiles. */
  heading?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const list = roomFacilities(items);
  const box = useRef<HTMLDivElement | null>(null);
  // Measured: the columns that fit the width, and (fill) the lines that fit the free height; null until measured.
  const [fit, setFit] = useState<{ cols: number; rows: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const unit =
        parseFloat(getComputedStyle(el).getPropertyValue("--u")) || 8;
      const cols = facilityColumns(el.clientWidth, unit);
      // The heading's line (and the gap under it) whether or not it is drawn now, so hiding it never changes the answer.
      const free =
        el.clientHeight -
        (parseFloat(getComputedStyle(el).paddingTop) || 0) -
        (heading ? unit * (1.9 * 1.5 + 1) : 0);
      const lines = fill
        ? Math.min(Math.max(1, rows), facilityRows(free, unit))
        : Math.max(1, rows);
      setFit((was) =>
        was && was.cols === cols && was.rows === lines
          ? was
          : { cols, rows: lines },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [list.length, rows, fill, heading, !!divider]);

  if (!list.length) return null;
  // Not measured (a test page with no layout): three columns, every facility.
  const measured = !!fit && fit.cols > 0;
  const {
    shown,
    hidden,
    cols: columns,
  } = measured
    ? facilityCells(list.length, fit.cols, fit.rows)
    : { shown: list.length, hidden: 0, cols: 3 };
  // Fill, and not even one line fits (or one cell, which would only say "+7 more"): nothing, the heading too.
  const none = measured && (fit.rows === 0 || shown === 0);
  const ink = dark ? "rgba(255,255,255,0.94)" : "#211B1A";
  const tile: CSSProperties = dark
    ? {
        backgroundColor: "rgba(255,255,255,0.08)",
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.14)",
      }
    : // Inset, like the dark tile: an outside ring was cut off where the list sits flush in a clipping box (Ribbon, 1.43.0).
      { backgroundColor: "#FFFFFF", boxShadow: "inset 0 0 0 1px #E6DFDC" };
  const iconBox: CSSProperties = {
    width: u(4.6),
    height: u(4.6),
    backgroundColor: dark ? "rgba(255,255,255,0.12)" : tint(colour),
    color: dark ? "#FFFFFF" : colour,
  };
  const name = t("Room facilities");
  return (
    <div
      ref={box}
      className={`flex min-w-0 flex-col ${fill ? "min-h-0 justify-end overflow-hidden" : ""} ${className}`}
      style={{
        gap: u(1),
        ...(fill ? { flex: "3 1 0%" } : null),
        ...(divider
          ? {
              borderTop: `1px solid ${none ? "transparent" : divider}`,
              paddingTop: u(1.6),
            }
          : null),
        ...style,
      }}
      data-door-facilities
    >
      {heading && !none ? (
        <p
          className="flex-none font-bold"
          style={{ fontSize: u(1.9), lineHeight: 1.5, color: ink }}
        >
          {name}
        </p>
      ) : null}
      {none ? null : (
        <ul
          aria-label={name}
          className="grid min-w-0 flex-none"
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gap: u(GAP),
          }}
          data-door-facility-grid={columns}
        >
          {list.slice(0, shown).map((e) => (
            <li
              key={e}
              className="flex min-w-0 items-center rounded-xl"
              style={{
                ...tile,
                height: u(TILE_H),
                gap: u(1.1),
                paddingInline: u(0.9),
                color: ink,
              }}
              data-door-facility={e}
            >
              <span
                className="grid flex-none place-items-center rounded-lg"
                style={iconBox}
              >
                <FacilityIcon
                  item={e}
                  strokeWidth={2}
                  className="h-[62%] w-[62%]"
                />
              </span>
              <span
                className="line-clamp-2 min-w-0 font-semibold leading-tight [overflow-wrap:anywhere]"
                style={{ fontSize: u(1.9) }}
              >
                {facilityLabel(e)}
              </span>
            </li>
          ))}
          {hidden > 0 ? (
            <li
              className="flex min-w-0 items-center justify-center rounded-xl font-bold"
              style={{
                height: u(TILE_H),
                fontSize: u(1.9),
                color: dark ? "rgba(255,255,255,0.85)" : "#5B524F",
                backgroundColor: dark
                  ? "rgba(255,255,255,0.05)"
                  : "rgba(33,27,26,0.05)",
              }}
              title={list.slice(shown).map(facilityLabel).join(", ")}
              data-door-facility-more
            >
              {t("+{count} more", { count: hidden })}
            </li>
          ) : null}
        </ul>
      )}
    </div>
  );
}
