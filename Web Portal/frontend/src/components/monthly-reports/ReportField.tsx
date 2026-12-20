import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ReportComment, ReportFigures, ReportFile, TemplateField } from '../../api/monthly-reports';
import { dayText } from '../../lib/i18n/day-words-l10n';
import { fmtNumber } from '../../lib/i18n/format';
import { plural, t } from '../../lib/i18n';
import { numberOf } from '../../lib/monthly-report-page';
import { RichNoteView } from '../rich-text/RichNoteView';
import { RichTextEditor } from '../rich-text/RichTextEditor';
import { RequiredMark, fieldClass } from '../ui/Field';
import { AutoBlock } from './AutoBlock';
import { CompareChip } from './CompareChip';

const TOUCH = 'touch-wide:!min-h-11';
const SMALL = `rounded-lg border border-line px-2.5 py-1 text-xs font-medium transition-colors hover:border-brand/40 disabled:opacity-50 ${TOUCH}`;
const EMPTY = <span className="text-sm text-ink-3">{'—'}</span>;

type Row = Record<string, string | number | null>;

/** A number or money or percent in words (the field's currency or % beside it). */
export function numberText(field: TemplateField, n: number): string {
  if (field.type === 'MONEY') return field.currency ? `${fmtNumber(n)} ${field.currency}` : fmtNumber(n);
  if (field.type === 'PERCENT') return `${fmtNumber(n)}%`;
  return fmtNumber(n);
}

/** A number box: typing keeps what is typed ("1."), the answer is the number (or nothing). */
function NumberBox({ id, value, onChange, describedBy, invalid = false, ariaLabel, width = 'w-44', required }: { required?: boolean; id?: string; value: number | null; onChange: (v: number | null) => void; describedBy?: string; invalid?: boolean; ariaLabel?: string; width?: string }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const shown = useRef(value);
  useEffect(() => {
    // Replaced from outside (reload, a copy put back): show the new value.
    if (value !== shown.current) {
      shown.current = value;
      setText(value === null ? '' : String(value));
    }
  }, [value]);
  const bad = text.trim() !== '' && !Number.isFinite(Number(text.trim()));
  return (
    <input
      id={id}
      value={text}
      inputMode="decimal"
      dir="ltr"
      aria-invalid={bad || invalid || undefined}
      aria-describedby={describedBy}
      aria-label={ariaLabel}
      aria-required={required || undefined}
      className={fieldClass(bad || invalid, width)}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        const n = next.trim() === '' ? null : Number(next.trim());
        if (n === null || Number.isFinite(n)) {
          shown.current = n;
          onChange(n);
        }
      }}
    />
  );
}

export interface ReportFieldProps {
  field: TemplateField;
  value: unknown;
  onChange: (value: unknown) => void;
  /** Nothing can be changed (a reviewer, a submitted report, someone else editing). */
  readOnly: boolean;
  /** Last month's answer to this field (matched by its id). */
  last?: unknown;
  figures: ReportFigures | null;
  lastFigures: ReportFigures | null;
  files: ReportFile[];
  comments: ReportComment[];
  /** "Comment" on this field (null: this person can't comment now). */
  onComment: (() => void) | null;
  /** FILE: attach, download and remove (the page does the asking). */
  onUpload?: (file: File) => void;
  onDownload?: (f: ReportFile) => void;
  onRemoveFile?: (f: ReportFile) => void;
  uploading?: boolean;
  /** A required field still empty (after Submit was pressed). */
  missing?: boolean;
}

/** One field of a monthly report, to fill in or to read, with last month's value beside a number. */
export function ReportField({ field, value, onChange, readOnly, last, figures, lastFigures, files, comments, onComment, onUpload, onDownload, onRemoveFile, uploading, missing = false }: ReportFieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const label = field.label;
  const described = field.help ? helpId : undefined;

  if (field.type === 'AUTO') {
    return field.block ? (
      <div data-report-field={field.id}>
        <AutoBlock block={field.block} label={label} figures={figures} last={lastFigures} />
      </div>
    ) : null;
  }

  const control = ((): ReactNode => {
    switch (field.type) {
      case 'SHORT_TEXT':
        if (readOnly) return typeof value === 'string' && value ? <p className="text-sm text-ink" dir="auto">{value}</p> : EMPTY;
        return <input id={id} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} maxLength={500} dir="auto" aria-describedby={described} aria-required={field.required || undefined} aria-invalid={missing || undefined} className={fieldClass(missing, 'w-full')} />;
      case 'LONG_TEXT':
        if (readOnly) return typeof value === 'string' && value ? <RichNoteView html={value} className="text-sm text-ink" /> : EMPTY;
        return <RichTextEditor value={typeof value === 'string' ? value : ''} onChange={(html) => onChange(html)} ariaLabel={label} invalid={missing} minHeight="5rem" />;
      case 'NUMBER':
      case 'MONEY':
      case 'PERCENT': {
        const n = numberOf(value);
        const lastN = numberOf(last);
        const fmt = (x: number) => numberText(field, x);
        return (
          <span className="flex flex-wrap items-center gap-2">
            {readOnly ? (
              <span className="text-sm font-semibold text-ink" dir="ltr">{n === null ? '—' : fmt(n)}</span>
            ) : (
              <>
                <NumberBox id={id} value={n} onChange={onChange} describedBy={described} invalid={missing} required={field.required} />
                {field.type === 'MONEY' && field.currency ? <span className="text-sm text-ink-2" dir="ltr">{field.currency}</span> : null}
                {field.type === 'PERCENT' ? <span className="text-sm text-ink-2">%</span> : null}
              </>
            )}
            {field.target !== undefined ? <span className="text-xs text-ink-2">{t('Target: {target}', { target: fmt(field.target) })}</span> : null}
            <CompareChip now={n} last={lastN} better={field.better} format={fmt} />
          </span>
        );
      }
      case 'DATE':
        if (readOnly) return typeof value === 'string' && value ? <p className="text-sm text-ink">{dayText(value)}</p> : EMPTY;
        return <input id={id} type="date" dir="ltr" value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || null)} aria-describedby={described} aria-required={field.required || undefined} aria-invalid={missing || undefined} className={fieldClass(missing, 'w-44')} />;
      case 'YES_NO':
        if (readOnly) return typeof value === 'boolean' ? <p className="text-sm text-ink">{value ? t('Yes') : t('No')}</p> : EMPTY;
        return (
          <span role="radiogroup" aria-labelledby={`${id}-label`} className="flex gap-4 text-sm text-ink">
            {[true, false].map((v) => (
              <label key={String(v)} className={`inline-flex items-center gap-1.5 ${TOUCH}`}>
                <input type="radio" name={id} checked={value === v} onChange={() => onChange(v)} /> {v ? t('Yes') : t('No')}
              </label>
            ))}
          </span>
        );
      case 'CHOICE':
        if (readOnly) return typeof value === 'string' && value ? <p className="text-sm text-ink" dir="auto">{value}</p> : EMPTY;
        return (
          <ul role="radiogroup" aria-labelledby={`${id}-label`} className="flex flex-col gap-1 text-sm text-ink">
            {(field.options ?? []).map((o) => (
              <li key={o}>
                <label className={`inline-flex items-center gap-1.5 ${TOUCH}`}>
                  <input type="radio" name={id} checked={value === o} onChange={() => onChange(o)} /> <bdi>{o}</bdi>
                </label>
              </li>
            ))}
          </ul>
        );
      case 'MULTI_CHOICE': {
        const picked = Array.isArray(value) ? (value as string[]) : [];
        if (readOnly) return picked.length ? <ul className="list-disc ps-5 text-sm text-ink">{picked.map((o) => <li key={o} dir="auto">{o}</li>)}</ul> : EMPTY;
        return (
          <ul role="group" aria-labelledby={`${id}-label`} className="flex flex-col gap-1 text-sm text-ink">
            {(field.options ?? []).map((o) => (
              <li key={o}>
                <label className={`inline-flex items-center gap-1.5 ${TOUCH}`}>
                  <input type="checkbox" checked={picked.includes(o)} onChange={(e) => onChange(e.target.checked ? (field.options ?? []).filter((x) => x === o || picked.includes(x)) : picked.filter((x) => x !== o))} /> <bdi>{o}</bdi>
                </label>
              </li>
            ))}
          </ul>
        );
      }
      case 'RATING': {
        const n = numberOf(value);
        return (
          <span className="flex flex-wrap items-center gap-2">
            {readOnly ? (
              <span className="text-sm font-semibold text-ink">{n === null ? '—' : t('{n} of 5', { n })}</span>
            ) : (
              <span role="radiogroup" aria-labelledby={`${id}-label`} className="flex gap-1">
                {[1, 2, 3, 4, 5].map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={n === r}
                    aria-label={t('{n} of 5', { n: r })}
                    onClick={() => onChange(n === r ? null : r)}
                    className={`grid h-9 w-9 place-items-center rounded-md border text-sm font-medium ${TOUCH} ${n === r ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink hover:border-brand/40'}`}
                  >
                    {r}
                  </button>
                ))}
              </span>
            )}
            <CompareChip now={n} last={numberOf(last)} better="HIGHER" />
          </span>
        );
      }
      case 'FILE': {
        const ids = Array.isArray(value) ? (value as string[]) : [];
        const mine = files.filter((f) => f.fieldId === field.id && (ids.includes(f.id) || !readOnly));
        return (
          <div className="flex flex-col gap-2">
            {mine.length ? (
              <ul className="flex flex-col gap-1">
                {mine.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <button type="button" className="min-w-0 truncate text-brand hover:underline" onClick={() => onDownload?.(f)} aria-label={t('Download {name}', { name: f.name })}>
                      <bdi>{f.name}</bdi>
                    </button>
                    <span className="text-xs text-ink-3">{t('by {name}', { name: f.uploadedBy })}</span>
                    {!readOnly && onRemoveFile ? (
                      <button type="button" className={`${SMALL} text-danger`} onClick={() => onRemoveFile(f)} aria-label={t('Remove {name}', { name: f.name })}>{t('Remove')}</button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : readOnly ? (
              EMPTY
            ) : null}
            {!readOnly && onUpload ? (
              <label className={`${SMALL} inline-flex w-fit cursor-pointer items-center gap-1.5 ${uploading ? 'pointer-events-none opacity-50' : ''}`}>
                <input
                  type="file"
                  className="sr-only"
                  disabled={uploading || mine.length >= 10}
                  aria-describedby={described}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) onUpload(f);
                  }}
                />
                {uploading ? t('Uploading…') : t('Attach a file')}
              </label>
            ) : null}
          </div>
        );
      }
      case 'TABLE': {
        const rows: Row[] = Array.isArray(value) ? (value as Row[]) : [];
        const cols = field.columns ?? [];
        const set = (i: number, col: string, v: string | number | null) => onChange(rows.map((r, j) => (j === i ? { ...r, [col]: v } : r)));
        if (readOnly && rows.length === 0) return EMPTY;
        return (
          <div className="flex flex-col gap-2">
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-sm">
                <caption className="sr-only">{label}</caption>
                <thead>
                  <tr className="bg-ground">
                    {cols.map((c) => (
                      <th key={c.id} scope="col" className="px-2 py-1.5 text-start text-xs font-medium text-ink-2"><bdi>{c.label}</bdi></th>
                    ))}
                    {!readOnly ? <th scope="col" className="w-0 px-2"><span className="sr-only">{t('Remove row')}</span></th> : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t border-line">
                      {cols.map((c) => {
                        const cell = r[c.id];
                        const name = t('{column}, row {n}', { column: c.label, n: i + 1 });
                        return (
                          <td key={c.id} className="px-2 py-1 align-top">
                            {readOnly ? (
                              <span dir={c.type === 'number' ? 'ltr' : 'auto'}>{cell === null || cell === undefined || cell === '' ? '—' : typeof cell === 'number' ? fmtNumber(cell) : cell}</span>
                            ) : c.type === 'number' ? (
                              <NumberBox ariaLabel={name} value={typeof cell === 'number' ? cell : null} onChange={(n) => set(i, c.id, n)} width="w-28" />
                            ) : (
                              <input aria-label={name} dir="auto" maxLength={500} value={typeof cell === 'string' ? cell : ''} onChange={(e) => set(i, c.id, e.target.value)} className={fieldClass(false, 'w-full min-w-32')} />
                            )}
                          </td>
                        );
                      })}
                      {!readOnly ? (
                        <td className="px-2 py-1 align-top">
                          <button type="button" className={SMALL} onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={t('Remove row {n}', { n: i + 1 })}>{'×'}</button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!readOnly ? (
              <button type="button" className={`${SMALL} w-fit`} disabled={rows.length >= 100} onClick={() => onChange([...rows, {}])}>{t('Add a row')}</button>
            ) : null}
          </div>
        );
      }
    }
  })();

  const fieldComments = comments.filter((c) => c.fieldId === field.id);
  return (
    <div className="flex flex-col gap-1.5" data-report-field={field.id} data-field-type={field.type}>
      <div className="flex flex-wrap items-center gap-2">
        {/* A box with an id gets a <label>; the rest name their group with this line. */}
        {['SHORT_TEXT', 'NUMBER', 'MONEY', 'PERCENT', 'DATE'].includes(field.type) && !readOnly ? (
          <label id={`${id}-label`} htmlFor={id} className="text-sm font-medium text-ink">
            <bdi>{label}</bdi>
            {field.required ? <RequiredMark /> : null}
          </label>
        ) : (
          <span id={`${id}-label`} className="text-sm font-medium text-ink">
            <bdi>{label}</bdi>
            {field.required && !readOnly ? <RequiredMark /> : null}
          </span>
        )}
        {missing ? <span className="text-xs font-medium text-danger">{t('Required')}</span> : null}
        {onComment ? (
          <button type="button" className={`${SMALL} ms-auto`} onClick={onComment} aria-label={fieldComments.length ? plural(fieldComments.length, { one: 'Comment on “{label}” ({count} comment)', other: 'Comment on “{label}” ({count} comments)' }, { label }) : t('Comment on “{label}”', { label })}>
            {t('Comment')}
            {fieldComments.length ? <span className="ms-1 rounded-full bg-brand/10 px-1.5 text-brand">{fmtNumber(fieldComments.length)}</span> : null}
          </button>
        ) : fieldComments.length ? (
          <span className="ms-auto text-xs text-ink-2">{plural(fieldComments.length, { one: '{count} comment', other: '{count} comments' })}</span>
        ) : null}
      </div>
      {field.help ? <span id={helpId} className="text-xs text-ink-2" dir="auto">{field.help}</span> : null}
      {control}
    </div>
  );
}
