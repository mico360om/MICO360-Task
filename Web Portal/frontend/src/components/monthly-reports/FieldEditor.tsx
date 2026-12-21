import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AUTO_BLOCKS, FIELD_TYPES, MATRIX_KINDS, TEMPLATE_LIMITS, type AutoBlock, type FieldType, type MatrixKind, type TemplateField } from '../../api/monthly-reports';
import { msg, t } from '../../lib/i18n';
import { autoBlockLabel, fieldTypeLabel } from '../../lib/monthly-reports';
import { FieldLabel, fieldClass } from '../ui/Field';
import { useAnnounce } from './announce';
import { move, newId, retype } from './template-draft';

const TOUCH = 'touch-wide:!min-h-11 touch-wide:!min-w-11';
export const ICON_BUTTON = `inline-flex h-8 min-w-8 items-center justify-center rounded-lg border border-line bg-surface px-2 text-xs font-medium text-ink transition-colors hover:border-brand/40 hover:bg-ground disabled:cursor-not-allowed disabled:opacity-40 ${TOUCH}`;
/** A delete / remove button: the danger colour, with a danger-tinted hover (design pass). */
export const DANGER_BUTTON = `${ICON_BUTTON} text-danger hover:!border-danger/40 hover:!bg-danger-soft`;
/** "Add field", "Add section", "Add option": a full-size secondary button with a plus (design pass: they were 32px, easy to miss). */
export const ADD_BUTTON = `inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink transition-colors hover:border-brand/40 hover:bg-ground disabled:cursor-not-allowed disabled:opacity-40 ${TOUCH}`;
/** The plus drawn before an Add button's words. */
export function PlusMark() {
  return <span aria-hidden="true" className="text-base font-semibold leading-none text-brand">+</span>;
}

/**
 * Up / down, keyboard-reachable buttons with their own names ("Move “Budget” up"). The list must key its items by a
 * stable id, so these buttons travel with the item: after a move, focus stays on the same button (or on the other one
 * when the item reaches an end and this one turns off), and the new place is said to screen readers.
 */
export function MoveButtons({ name, index, count, onMove }: { name: string; index: number; count: number; onMove: (by: -1 | 1) => void }) {
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  const pending = useRef<-1 | 1 | null>(null);
  const announce = useAnnounce();
  useLayoutEffect(() => {
    const by = pending.current;
    if (by === null) return;
    pending.current = null;
    const same = by === -1 ? up.current : down.current;
    const other = by === -1 ? down.current : up.current;
    (same && !same.disabled ? same : other)?.focus();
    announce(t('{name} moved to position {n} of {count}.', { name, n: index + 1, count }));
    // Runs only when the place changes (a move); the name and count are read as they are then.
  }, [index]);
  const go = (by: -1 | 1) => {
    pending.current = by;
    onMove(by);
  };
  return (
    <>
      <button ref={up} type="button" className={ICON_BUTTON} aria-label={t('Move {name} up', { name })} disabled={index === 0} onClick={() => go(-1)}>
        <span aria-hidden="true">↑</span>
      </button>
      <button ref={down} type="button" className={ICON_BUTTON} aria-label={t('Move {name} down', { name })} disabled={index === count - 1} onClick={() => go(1)}>
        <span aria-hidden="true">↓</span>
      </button>
    </>
  );
}

/** Stable keys for a list of plain texts (a field's options): they follow each option when it moves. */
function useOptionKeys(options: readonly string[]) {
  const [keys, setKeys] = useState<string[]>(() => options.map(() => newId('c')));
  // The options were replaced from outside (another type, a duplicate): new keys for the new list.
  const fresh = keys.length === options.length ? keys : options.map((_, i) => keys[i] ?? `new-${i}`);
  useEffect(() => {
    if (keys.length !== options.length) setKeys(options.map((_, i) => keys[i] ?? newId('c')));
  }, [keys, options]);
  return [fresh, setKeys] as const;
}

const KIND_WORDS: Record<MatrixKind, string> = { rating: msg('Colour rating'), yesno: msg('Yes or no'), number: msg('Number'), text: msg('Text') };
const TABLE_KINDS: readonly MatrixKind[] = ['text', 'number'];

/** One field of a section: its type, label, help, required, and the settings its type has. */
export function FieldEditor({ field, index, count, invalid, onChange, onMove, onDuplicate, onDelete }: { field: TemplateField; index: number; count: number; invalid?: boolean; onChange: (f: TemplateField) => void; onMove: (by: -1 | 1) => void; onDuplicate: () => void; onDelete: () => void }) {
  const id = useId();
  const name = field.label.trim() ? `“${field.label.trim()}”` : t('field {n}', { n: index + 1 });
  const set = (patch: Partial<TemplateField>) => onChange({ ...field, ...patch });
  const numeric = field.type === 'NUMBER' || field.type === 'MONEY' || field.type === 'PERCENT';
  const options = field.options ?? [];
  const [optionKeys, setOptionKeys] = useOptionKeys(options);
  /** The options and their keys change together (a move keeps each key with its option). */
  const setOptions = (next: string[], keys: string[]) => {
    setOptionKeys(keys);
    set({ options: next });
  };
  return (
    <li data-field-editor={field.id} className={`rounded-xl border bg-ground/60 p-3 ${invalid ? 'border-danger ring-2 ring-danger/20' : 'border-line'}`}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[10rem] flex-1 flex-col gap-1">
          <FieldLabel htmlFor={`${id}-label`} required>{t('Field label')}</FieldLabel>
          <input id={`${id}-label`} value={field.label} maxLength={TEMPLATE_LIMITS.label} onChange={(e) => set({ label: e.target.value })} dir="auto" className={fieldClass(invalid && !field.label.trim())} />
        </div>
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={`${id}-type`}>{t('Type')}</FieldLabel>
          <select id={`${id}-type`} value={field.type} onChange={(e) => onChange(retype(field, e.target.value as FieldType))} className={fieldClass(false)}>
            {FIELD_TYPES.map((ft) => (
              <option key={ft} value={ft}>{fieldTypeLabel(ft)}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-1">
          <MoveButtons name={name} index={index} count={count} onMove={onMove} />
          <button type="button" className={ICON_BUTTON} aria-label={t('Duplicate {name}', { name })} onClick={onDuplicate}>{t('Duplicate')}</button>
          <button type="button" className={DANGER_BUTTON} aria-label={t('Delete {name}', { name })} onClick={onDelete}>{t('Delete')}</button>
        </div>
      </div>

      <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto]">
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={`${id}-help`}>{t('Help text')}</FieldLabel>
          <input id={`${id}-help`} value={field.help ?? ''} maxLength={TEMPLATE_LIMITS.help} onChange={(e) => set({ help: e.target.value })} dir="auto" className={fieldClass(false)} />
        </div>
        {field.type !== 'AUTO' ? (
          <label className="inline-flex min-h-10 items-center gap-2 self-end text-sm text-ink">
            <input type="checkbox" className="h-4 w-4 accent-brand" checked={field.required} onChange={(e) => set({ required: e.target.checked })} />
            {t('Required')}
          </label>
        ) : null}
      </div>

      {numeric ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`${id}-target`}>{t('Target (optional)')}</FieldLabel>
            <input
              id={`${id}-target`}
              type="number"
              dir="ltr"
              value={field.target ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                const next = { ...field };
                if (v === '' || !Number.isFinite(Number(v))) delete next.target;
                else next.target = Number(v);
                onChange(next);
              }}
              className={fieldClass(false, 'w-36')}
            />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`${id}-better`}>{t('Better when')}</FieldLabel>
            <select
              id={`${id}-better`}
              value={field.better ?? ''}
              onChange={(e) => {
                const next = { ...field };
                if (e.target.value) next.better = e.target.value as 'HIGHER' | 'LOWER';
                else delete next.better;
                onChange(next);
              }}
              className={fieldClass(false)}
            >
              <option value="">{t('Not set')}</option>
              <option value="HIGHER">{t('Higher is better')}</option>
              <option value="LOWER">{t('Lower is better')}</option>
            </select>
          </div>
          {field.type === 'MONEY' ? (
            <div className="flex flex-col gap-1">
              <FieldLabel htmlFor={`${id}-currency`}>{t('Currency')}</FieldLabel>
              <input id={`${id}-currency`} value={field.currency ?? ''} maxLength={3} dir="ltr" onChange={(e) => set({ currency: e.target.value.toUpperCase() })} className={fieldClass(false, 'w-24 font-mono')} />
            </div>
          ) : null}
        </div>
      ) : null}

      {field.type === 'CHOICE' || field.type === 'MULTI_CHOICE' ? (
        <fieldset className="mt-2">
          <legend className="mb-1 text-sm font-medium text-ink">{t('Options')}</legend>
          <ol className="flex flex-col gap-1.5">
            {options.map((o, i, all) => {
              const oname = o.trim() ? `“${o.trim()}”` : t('option {n}', { n: i + 1 });
              return (
                <li key={optionKeys[i]} className="flex flex-wrap items-center gap-1.5" data-option-row>
                  <input
                    aria-label={t('Option {n}', { n: i + 1 })}
                    value={o}
                    maxLength={TEMPLATE_LIMITS.option}
                    dir="auto"
                    onChange={(e) => set({ options: all.map((x, j) => (j === i ? e.target.value : x)) })}
                    className={fieldClass(false, 'min-w-0 flex-1')}
                  />
                  <MoveButtons name={oname} index={i} count={all.length} onMove={(by) => setOptions(move(all, i, by), move(optionKeys, i, by))} />
                  <button type="button" className={DANGER_BUTTON} aria-label={t('Remove {name}', { name: oname })} onClick={() => setOptions(all.filter((_, j) => j !== i), optionKeys.filter((_, j) => j !== i))}>
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <button type="button" className={`${ADD_BUTTON} mt-2`} disabled={(field.options?.length ?? 0) >= TEMPLATE_LIMITS.options} onClick={() => setOptions([...options, ''], [...optionKeys, newId('c')])}>
            <PlusMark />
            {t('Add option')}
          </button>
        </fieldset>
      ) : null}

      {field.type === 'MATRIX' ? (
        <fieldset className="mt-2">
          <legend className="mb-1 text-sm font-medium text-ink">{t('Rows')}</legend>
          <ol className="flex flex-col gap-1.5">
            {(field.rows ?? []).map((r, i, all) => {
              const rname = r.label.trim() ? `“${r.label.trim()}”` : t('row {n}', { n: i + 1 });
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-1.5" data-matrix-row>
                  <input aria-label={t('Row {n} label', { n: i + 1 })} value={r.label} maxLength={TEMPLATE_LIMITS.label} dir="auto" onChange={(e) => set({ rows: all.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x)) })} className={fieldClass(false, 'min-w-0 flex-1')} />
                  <MoveButtons name={rname} index={i} count={all.length} onMove={(by) => set({ rows: move(all, i, by) })} />
                  <button type="button" className={DANGER_BUTTON} aria-label={t('Remove {name}', { name: rname })} onClick={() => set({ rows: all.filter((x) => x.id !== r.id) })}>
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <button type="button" className={`${ADD_BUTTON} mt-2`} disabled={(field.rows?.length ?? 0) >= TEMPLATE_LIMITS.matrixRows} onClick={() => set({ rows: [...(field.rows ?? []), { id: newId('r'), label: '' }] })}>
            <PlusMark />
            {t('Add row')}
          </button>
        </fieldset>
      ) : null}

      {field.type === 'TABLE' || field.type === 'MATRIX' ? (
        <fieldset className="mt-2">
          <legend className="mb-1 text-sm font-medium text-ink">{t('Columns')}</legend>
          <ol className="flex flex-col gap-1.5">
            {(field.columns ?? []).map((c, i, all) => {
              const cname = c.label.trim() ? `“${c.label.trim()}”` : t('column {n}', { n: i + 1 });
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-1.5">
                  <input aria-label={t('Column {n} label', { n: i + 1 })} value={c.label} maxLength={TEMPLATE_LIMITS.label} dir="auto" onChange={(e) => set({ columns: all.map((x) => (x.id === c.id ? { ...x, label: e.target.value } : x)) })} className={fieldClass(false, 'min-w-0 flex-1')} />
                  <select aria-label={t('Column {n} kind', { n: i + 1 })} value={c.type} onChange={(e) => set({ columns: all.map((x) => (x.id === c.id ? { ...x, type: e.target.value as MatrixKind } : x)) })} className={fieldClass(false)}>
                    {(field.type === 'MATRIX' ? MATRIX_KINDS : TABLE_KINDS).map((k) => (
                      <option key={k} value={k}>{t(KIND_WORDS[k])}</option>
                    ))}
                  </select>
                  <MoveButtons name={cname} index={i} count={all.length} onMove={(by) => set({ columns: move(all, i, by) })} />
                  <button type="button" className={DANGER_BUTTON} aria-label={t('Remove {name}', { name: cname })} onClick={() => set({ columns: all.filter((x) => x.id !== c.id) })}>
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <button type="button" className={`${ADD_BUTTON} mt-2`} disabled={(field.columns?.length ?? 0) >= TEMPLATE_LIMITS.columns} onClick={() => set({ columns: [...(field.columns ?? []), { id: newId('c'), label: '', type: field.type === 'MATRIX' ? 'rating' : 'text' }] })}>
            <PlusMark />
            {t('Add column')}
          </button>
        </fieldset>
      ) : null}

      {field.type === 'AUTO' ? (
        <div className="mt-2 flex flex-col gap-1">
          <FieldLabel htmlFor={`${id}-block`}>{t('Figures')}</FieldLabel>
          <select id={`${id}-block`} value={field.block ?? 'tasks'} onChange={(e) => set({ block: e.target.value as AutoBlock })} className={fieldClass(false, 'max-w-xs')}>
            {AUTO_BLOCKS.map((b) => (
              <option key={b} value={b}>{autoBlockLabel(b)}</option>
            ))}
          </select>
          {field.block === 'training' || field.block === 'workload' ? <p className="text-xs text-ink-2">{t('Department reports only, as totals; shown only to administrators and Training managers.')}</p> : null}
        </div>
      ) : null}
    </li>
  );
}
