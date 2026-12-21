import type { MatrixCell, MatrixColour, MatrixKind } from '../../api/monthly-reports';
import { fmtNumber } from '../../lib/i18n/format';
import { msg, t } from '../../lib/i18n';
import { HEALTH_FIELD, healthClass } from '../../lib/colour-classes';
import { fieldClass } from '../ui/Field';
import { NumberBox } from './NumberBox';

/**
 * A matrix (owner, 21 Dec 2026): the template names the rows and the columns, and each cell is a colour rating, yes or
 * no, a number or a short text. On a phone every row is a small card with its column names beside the answers, so
 * nothing scrolls sideways; from 640px it is one table.
 */

export const MATRIX_COLOURS: readonly MatrixColour[] = ['GREEN', 'AMBER', 'RED'];
const COLOUR_WORDS: Record<MatrixColour, string> = { GREEN: msg('Green'), AMBER: msg('Amber'), RED: msg('Red') };
export const colourWord = (c: MatrixColour): string => t(COLOUR_WORDS[c]);

const isColour = (v: unknown): v is MatrixColour => MATRIX_COLOURS.includes(v as MatrixColour);
/** A colour as it is read: its word on its colour, the same three as a project's health. */
export function ColourChip({ colour, word }: { colour: MatrixColour; word?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ${healthClass(colour)!.chip}`}>
      <span className={`h-1.5 w-1.5 flex-none rounded-full ${healthClass(colour)!.dot}`} aria-hidden="true" />
      {word ?? colourWord(colour)}
    </span>
  );
}

/** The answer in one cell, when it is the kind its column has. */
export function cellOf(kind: MatrixKind, v: unknown): MatrixCell | null {
  if (kind === 'rating') return isColour(v) ? v : null;
  if (kind === 'yesno') return typeof v === 'boolean' ? v : null;
  if (kind === 'number') return typeof v === 'number' && Number.isFinite(v) ? v : null;
  return typeof v === 'string' && v ? v : null;
}

/** A cell as it is read: a colour is always its word on its colour, never the colour alone. */
export function MatrixCellText({ kind, value }: { kind: MatrixKind; value: MatrixCell | null }) {
  if (value === null) return <span className="text-ink-3">{'—'}</span>;
  if (kind === 'rating') return <ColourChip colour={value as MatrixColour} />;
  if (kind === 'yesno') return <span>{value ? t('Yes') : t('No')}</span>;
  if (kind === 'number') return <span dir="ltr" className="tabular-nums">{fmtNumber(value as number)}</span>;
  return <span dir="auto" className="[overflow-wrap:anywhere]">{String(value)}</span>;
}

function CellInput({ kind, value, name, onChange }: { kind: MatrixKind; value: MatrixCell | null; name: string; onChange: (v: MatrixCell | null) => void }) {
  if (kind === 'number') return <NumberBox ariaLabel={name} value={value as number | null} onChange={onChange} width="w-28" />;
  if (kind === 'text') return <input aria-label={name} dir="auto" maxLength={200} value={(value as string | null) ?? ''} onChange={(e) => onChange(e.target.value || null)} className={fieldClass(false, 'w-full min-w-24')} />;
  if (kind === 'yesno')
    return (
      <select aria-label={name} value={value === null ? '' : value ? 'yes' : 'no'} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === 'yes')} className={fieldClass(false, 'w-28')}>
        <option value="">{'—'}</option>
        <option value="yes">{t('Yes')}</option>
        <option value="no">{t('No')}</option>
      </select>
    );
  return (
    <select
      aria-label={name}
      data-colour={value ?? undefined}
      value={(value as string | null) ?? ''}
      onChange={(e) => onChange(isColour(e.target.value) ? e.target.value : null)}
      className={`${fieldClass(false, 'w-28')} ${value === null ? '' : `!font-semibold ${HEALTH_FIELD[value as MatrixColour]}`}`}
    >
      {/* The list itself keeps the page's own colours: only the chosen cell is tinted. */}
      <option value="" className="bg-surface text-ink">{'—'}</option>
      {MATRIX_COLOURS.map((c) => (
        <option key={c} value={c} className="bg-surface text-ink">{colourWord(c)}</option>
      ))}
    </select>
  );
}

export interface MatrixRowView {
  key: string;
  label: string;
  cells: (MatrixCell | null)[];
}

/** The grid. `onCell` = it can be filled in; left out = it is read. */
export function MatrixTable({ label, columns, rows, onCell, describedBy }: { label: string; columns: readonly { label: string; kind: MatrixKind }[]; rows: readonly MatrixRowView[]; onCell?: (row: number, column: number, v: MatrixCell | null) => void; describedBy?: string }) {
  return (
    <div
      className="rounded-lg border border-line sm:overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
      {...(onCell ? {} : { role: 'region', tabIndex: 0, 'aria-label': label })}
      data-matrix
    >
      <table className="w-full text-sm max-sm:block" aria-describedby={describedBy}>
        <caption className="sr-only">{label}</caption>
        <thead className="max-sm:sr-only">
          <tr className="border-b border-line bg-ground text-xs text-ink-2">
            <td className="px-2.5 py-1.5" />
            {columns.map((c, i) => (
              <th key={i} scope="col" className="px-2.5 py-1.5 text-start font-medium"><bdi>{c.label}</bdi></th>
            ))}
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {rows.map((r, i) => (
            <tr key={r.key} className="border-b border-line/60 last:border-0 max-sm:block max-sm:p-3">
              <th scope="row" className="min-w-32 px-2.5 py-1.5 text-start align-middle font-medium text-ink max-sm:block max-sm:px-0 max-sm:pt-0 max-sm:font-semibold"><bdi>{r.label}</bdi></th>
              {columns.map((c, k) => (
                <td key={k} className={`px-2.5 py-1.5 align-middle text-ink max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-3 max-sm:px-0 max-sm:py-1 ${c.kind === 'text' ? 'sm:min-w-40' : ''}`}>
                  <bdi aria-hidden="true" className="min-w-0 flex-none basis-2/5 text-xs text-ink-2 sm:hidden">{c.label}</bdi>
                  <span className={c.kind === 'text' ? 'min-w-0 max-sm:flex-1 max-sm:text-end sm:block' : ''}>
                    {onCell ? <CellInput kind={c.kind} value={r.cells[k] ?? null} name={t('{row}, {column}', { row: r.label, column: c.label })} onChange={(v) => onCell(i, k, v)} /> : <MatrixCellText kind={c.kind} value={r.cells[k] ?? null} />}
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
