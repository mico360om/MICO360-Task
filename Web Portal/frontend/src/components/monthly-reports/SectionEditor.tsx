import { useId, useState, type CSSProperties } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { FIELD_TYPES, TEMPLATE_LIMITS, type FieldType, type TemplateSection } from '../../api/monthly-reports';
import { plural, t } from '../../lib/i18n';
import { fieldTypeLabel } from '../../lib/monthly-reports';
import { GOES_TO, goesToLabel, goesToOf, type GoesTo } from '../../lib/report-sections';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { FieldLabel, fieldClass } from '../ui/Field';
import { ADD_BUTTON, DANGER_BUTTON, FieldEditor, ICON_BUTTON, MoveButtons, PlusMark } from './FieldEditor';
import { copyField, move, newField } from './template-draft';

/**
 * One section: its title, where it goes in the management report, its fields (add, move, duplicate, delete) and its own
 * moves: a handle to drag it (mouse or finger) and the up and down buttons (keyboard). `compact`: the title row only. Deleting a section that has
 * fields asks first (design pass: one click took every field with it); an empty one goes at once.
 */
export function SectionEditor({ section, index, count, problemFieldId, invalid, compact = false, onChange, onMove, onDuplicate, onDelete }: { section: TemplateSection; index: number; count: number; problemFieldId?: string; invalid?: boolean; compact?: boolean; onChange: (s: TemplateSection) => void; onMove: (by: -1 | 1) => void; onDuplicate: () => void; onDelete: () => void }) {
  const id = useId();
  const [adding, setAdding] = useState<FieldType>('SHORT_TEXT');
  const [confirming, setConfirming] = useState(false);
  const name = section.title.trim() ? `“${section.title.trim()}”` : t('section {n}', { n: index + 1 });
  const fields = section.fields;
  const setFields = (next: TemplateSection['fields']) => onChange({ ...section, fields: next });
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: section.id });
  const style: CSSProperties = { transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined, transition, zIndex: isDragging ? 10 : undefined };
  const full = fields.length >= TEMPLATE_LIMITS.fieldsPerSection;
  return (
    <li ref={setNodeRef} style={style} data-section-editor={section.id} className={`card card-pad flex flex-col gap-3 ${invalid ? 'ring-2 ring-danger/30' : ''} ${isDragging ? 'relative !border-brand/40 shadow-lift' : ''}`}>
      <div className="flex items-center gap-2">
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={t('Drag {name}', { name })}
          className="inline-flex h-8 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-ground hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 active:cursor-grabbing touch-wide:h-11 touch-wide:w-11"
        >
          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor" aria-hidden="true">
            <circle cx="5.5" cy="3.5" r="1.3" /><circle cx="10.5" cy="3.5" r="1.3" /><circle cx="5.5" cy="8" r="1.3" /><circle cx="10.5" cy="8" r="1.3" /><circle cx="5.5" cy="12.5" r="1.3" /><circle cx="10.5" cy="12.5" r="1.3" />
          </svg>
        </button>
        <p className="text-xs font-medium text-ink-2">
          {t('Section {n} of {count}', { n: index + 1, count })} · {plural(fields.length, { one: '{count} field', other: '{count} fields' })}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[10rem] flex-1 flex-col gap-1">
          <FieldLabel htmlFor={`${id}-title`} required>{t('Section title')}</FieldLabel>
          <input id={`${id}-title`} value={section.title} maxLength={TEMPLATE_LIMITS.label} dir="auto" onChange={(e) => onChange({ ...section, title: e.target.value })} className={fieldClass(invalid && !section.title.trim(), 'font-semibold')} />
        </div>
        <div className="flex flex-wrap gap-1">
          <MoveButtons name={name} index={index} count={count} onMove={onMove} />
          <button type="button" className={ICON_BUTTON} aria-label={t('Duplicate {name}', { name })} onClick={onDuplicate}>{t('Duplicate')}</button>
          <button type="button" className={DANGER_BUTTON} aria-label={t('Delete {name}', { name })} onClick={() => (fields.length ? setConfirming(true) : onDelete())}>{t('Delete')}</button>
        </div>
      </div>
      {compact ? null : (
      <>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${id}-goes`}>{t('Goes to (in the management report)')}</FieldLabel>
        <select id={`${id}-goes`} value={goesToOf(section)} onChange={(e) => onChange({ ...section, goesTo: e.target.value as GoesTo })} className={fieldClass(false, 'max-w-md')}>
          {GOES_TO.map((g) => (
            <option key={g} value={g}>{goesToLabel(g)}</option>
          ))}
        </select>
      </div>
      {fields.length ? (
        <ol aria-label={t('Fields of {name}', { name })} className="flex flex-col gap-2">
          {fields.map((f, i) => (
            <FieldEditor
              key={f.id}
              field={f}
              index={i}
              count={fields.length}
              invalid={problemFieldId === f.id}
              onChange={(nf) => setFields(fields.map((x) => (x.id === f.id ? nf : x)))}
              onMove={(by) => setFields(move(fields, i, by))}
              onDuplicate={() => setFields([...fields.slice(0, i + 1), copyField(f), ...fields.slice(i + 1)])}
              onDelete={() => setFields(fields.filter((x) => x.id !== f.id))}
            />
          ))}
        </ol>
      ) : (
        <p className="rounded-lg border border-dashed border-line px-3 py-3 text-sm text-ink-2">{t('No fields yet. Add the first one below.')}</p>
      )}
      <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={`${id}-add`}>{t('New field type')}</FieldLabel>
          <select id={`${id}-add`} value={adding} onChange={(e) => setAdding(e.target.value as FieldType)} className={fieldClass(false)}>
            {FIELD_TYPES.map((ft) => (
              <option key={ft} value={ft}>{fieldTypeLabel(ft)}</option>
            ))}
          </select>
        </div>
        <button type="button" className={ADD_BUTTON} disabled={full} aria-label={t('Add a field to {name}', { name })} onClick={() => setFields([...fields, newField(adding)])}>
          <PlusMark />
          {t('Add field')}
        </button>
        {full ? <p className="text-xs text-ink-2">{t('A section can have at most {n} fields.', { n: TEMPLATE_LIMITS.fieldsPerSection })}</p> : null}
      </div>
      </>
      )}
      {confirming ? (
        <ConfirmDialog
          title={t('Delete {name}?', { name })}
          confirmLabel={t('Delete section')}
          onConfirm={() => {
            setConfirming(false);
            onDelete();
          }}
          onClose={() => setConfirming(false)}
        >
          {plural(fields.length, { one: 'Its {count} field goes with it. Nothing is saved until you press Save draft or Publish.', other: 'Its {count} fields go with it. Nothing is saved until you press Save draft or Publish.' })}
        </ConfirmDialog>
      ) : null}
    </li>
  );
}
