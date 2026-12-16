import type { ReactNode } from 'react';
import type { SeatingStyle } from '../../api/rooms';
import { msg, t } from '../../lib/i18n';

/**
 * 1.29 room details: how a room's seats are set out — a name and a small drawing of each (seen from above,
 * the screen or front of the room at the top). The drawings use the text colour, so they follow the theme.
 */
export const SEATING_STYLE_OPTIONS: ReadonlyArray<{ value: SeatingStyle | null; label: string; hint: string }> = [
  { value: null, label: msg('Not set'), hint: msg('No layout shown') },
  { value: 'BOARDROOM', label: msg('Boardroom'), hint: msg('One long table') },
  { value: 'U_SHAPE', label: msg('U-shape'), hint: msg('Tables in a U, open to the front') },
  { value: 'CLASSROOM', label: msg('Classroom'), hint: msg('Rows of tables facing the front') },
  { value: 'THEATRE', label: msg('Theatre'), hint: msg('Rows of chairs, no tables') },
  { value: 'HOLLOW_SQUARE', label: msg('Hollow square'), hint: msg('Tables in a closed square') },
  { value: 'OPEN_SPACE', label: msg('Open space'), hint: msg('Small round tables') },
  // Owner, 4 Dec 2026: "right L table or left L table; Table with sofa on other side".
  { value: 'L_SHAPE_LEFT', label: msg('L-shape, left'), hint: msg('An L-shaped table, the long side on the left') },
  { value: 'L_SHAPE_RIGHT', label: msg('L-shape, right'), hint: msg('An L-shaped table, the long side on the right') },
  { value: 'TABLE_SOFA', label: msg('Table and sofa'), hint: msg('A table with chairs on one side and a sofa on the other') },
];

export function seatingStyleLabel(style: SeatingStyle | null | undefined): string | null {
  const label = style ? SEATING_STYLE_OPTIONS.find((o) => o.value === style)?.label : null;
  return label ? t(label) : null;
}

const chair = (x: number, y: number, key: string) => <rect key={key} x={x - 3} y={y - 3} width={6} height={6} rx={1.5} className="fill-current opacity-60" />;
const table = (x: number, y: number, w: number, h: number, key: string) => <rect key={key} x={x} y={y} width={w} height={h} rx={2} className="fill-none stroke-current" strokeWidth={2} />;
const row = (n: number, x0: number, dx: number, y: number, key: string) => Array.from({ length: n }, (_, i) => chair(x0 + i * dx, y, `${key}${i}`));
const col = (n: number, x: number, y0: number, dy: number, key: string) => Array.from({ length: n }, (_, i) => chair(x, y0 + i * dy, `${key}${i}`));

/** An L-shaped table along the left wall and the back, chairs on its outer edges (L_SHAPE_RIGHT is its mirror). */
const lShapeLeft = (): ReactNode[] => [
  table(28, 18, 12, 46, 'lv'),
  table(40, 52, 54, 12, 'lh'),
  ...col(4, 22, 23, 11, 'cl'),
  ...row(5, 36, 13, 70, 'cb'),
  chair(100, 58, 'ce'),
];

function shapes(style: SeatingStyle): ReactNode[] {
  switch (style) {
    case 'L_SHAPE_LEFT':
      return lShapeLeft();
    case 'L_SHAPE_RIGHT':
      return [
        <g key="m" transform="translate(120 0) scale(-1 1)">
          {lShapeLeft()}
        </g>,
      ];
    case 'TABLE_SOFA':
      return [
        table(24, 30, 72, 14, 't'),
        ...row(5, 34, 13, 23, 'c'),
        // The sofa along the other side: its frame, the back cushion and two arms.
        <rect key="sf" x={22} y={52} width={76} height={18} rx={4} className="fill-none stroke-current" strokeWidth={2} />,
        <rect key="sb" x={29} y={63} width={62} height={4} rx={1.5} className="fill-current opacity-60" />,
        <rect key="sl" x={24} y={54} width={4} height={14} rx={1.5} className="fill-current opacity-60" />,
        <rect key="sr" x={92} y={54} width={4} height={14} rx={1.5} className="fill-current opacity-60" />,
      ];
    case 'BOARDROOM':
      return [table(30, 30, 60, 22, 't'), ...row(5, 36, 12, 24, 'a'), ...row(5, 36, 12, 58, 'b'), chair(24, 41, 'l'), chair(96, 41, 'r')];
    case 'U_SHAPE':
      return [
        table(22, 22, 12, 44, 'tl'),
        table(86, 22, 12, 44, 'tr'),
        table(34, 54, 52, 12, 'tb'),
        ...col(4, 16, 27, 11, 'l'),
        ...col(4, 104, 27, 11, 'r'),
        ...row(4, 42, 12, 72, 'b'),
      ];
    case 'CLASSROOM':
      return [0, 1, 2].flatMap((r) => [
        table(20, 20 + r * 19, 34, 7, `a${r}`),
        table(66, 20 + r * 19, 34, 7, `b${r}`),
        ...row(3, 26, 11, 32 + r * 19, `ca${r}`),
        ...row(3, 72, 11, 32 + r * 19, `cb${r}`),
      ]);
    case 'THEATRE':
      return [0, 1, 2, 3].flatMap((r) => row(8, 19, 11.7, 24 + r * 13, `r${r}`));
    case 'HOLLOW_SQUARE':
      return [
        table(34, 22, 52, 10, 't'),
        table(34, 54, 52, 10, 'b'),
        table(28, 22, 10, 42, 'l'),
        table(82, 22, 10, 42, 'r'),
        ...row(4, 42, 12, 16, 'ct'),
        ...row(4, 42, 12, 70, 'cb'),
        ...col(3, 22, 32, 11, 'cl'),
        ...col(3, 98, 32, 11, 'cr'),
      ];
    case 'OPEN_SPACE':
      return [
        [32, 36],
        [88, 36],
        [60, 60],
      ].flatMap(([x, y], i) => [
        <circle key={`t${i}`} cx={x} cy={y} r={8} className="fill-none stroke-current" strokeWidth={2} />,
        chair(x! - 13, y!, `l${i}`),
        chair(x! + 13, y!, `r${i}`),
        chair(x!, y! - 13, `u${i}`),
        chair(x!, y! + 13, `d${i}`),
      ]);
  }
}

/** A small drawing of the style (decorative unless `title` is given). Null style: an empty room. */
export function SeatingDrawing({ style, className = '', title }: { style: SeatingStyle | null; className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 120 80" className={className} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      <rect x={4} y={4} width={112} height={72} rx={6} className="fill-none stroke-current opacity-30" strokeWidth={1.5} strokeDasharray={style ? undefined : '4 3'} />
      {/* The front of the room (a screen). */}
      {style ? <line x1={44} y1={8} x2={76} y2={8} className="stroke-current opacity-70" strokeWidth={3} strokeLinecap="round" /> : null}
      {style ? shapes(style) : <text x={60} y={46} textAnchor="middle" className="fill-current opacity-50" fontSize={14}>—</text>}
    </svg>
  );
}
