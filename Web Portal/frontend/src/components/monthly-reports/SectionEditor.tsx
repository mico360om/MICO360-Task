import { useId, useState } from 'react';
import { FIELD_TYPES, TEMPLATE_LIMITS, type FieldType, type TemplateSection } from '../../api/monthly-reports';
import { t } from '../../lib/i18n';
import { fieldTypeLabel } from '../../lib/monthly-reports';
import { FieldLabel, fieldClass } from '../ui/Field';
import { FieldEditor, ICON_BUTTON, MoveButtons } from './FieldEditor';
import { copyField, move, newField } from './template-draft';

/** One section: its title, its fields (add, move, duplicate, delete) and its own moves. */
export function SectionEditor({ section, index, count, problemFieldId, invalid, onChange, onMove, onDuplicate, onDelete }: { section: TemplateSection; index: number; count: number; problemFieldId?: string; invalid?: boolean; onChange: (s: TemplateSection) => void; onMove: (by: -1 | 1) => void; onDuplicate: () => void; onDelete: () => void }) {
  const id = useId();
  const [adding, setAdding] = useState<FieldType>('SHORT_TEXT');
  const name = section.title.trim() ? `“${section.title.trim()}”` : t('section {n}', { n: index + 1 });
  const fields = section.fields;
  const setFields = (next: TemplateSection['fields']) => onChange({ ...section, fields: next });
  const full = fields.length >= TEMPLATE_LIMITS.fieldsPerSection;
  return (
    <li data-section-editor={section.id} className={`card card-pad flex flex-col gap-3 ${invalid ? 'ring-2 ring-danger/30' : ''}`}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[10rem] flex-1 flex-col gap-1">
          <FieldLabel htmlFor={`${id}-title`} required>{t('Section title')}</FieldLabel>
          <input id={`${id}-title`} value={section.title} maxLength={TEMPLATE_LIMITS.label} dir="auto" onChange={(e) => onChange({ ...section, title: e.target.value })} className={fieldClass(invalid && !section.title.trim(), 'font-semibold')} />
        </div>
        <div className="flex flex-wrap gap-1">
          <MoveButtons name={name} index={index} count={count} onMove={onMove} />
          <button type="button" className={ICON_BUTTON} aria-label={t('Duplicate {name}', { name })} onClick={onDuplicate}>{t('Duplicate')}</button>
          <button type="button" className={`${ICON_BUTTON} text-danger`} aria-label={t('Delete {name}', { name })} onClick={onDelete}>{t('Delete')}</button>
        </div>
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
        <p className="text-sm text-ink-2">{t('No fields yet. Add the first one below.')}</p>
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
        <button type="button" className={`${ICON_BUTTON} h-10`} disabled={full} aria-label={t('Add a field to {name}', { name })} onClick={() => setFields([...fields, newField(adding)])}>
          {t('Add field')}
        </button>
        {full ? <p className="text-xs text-ink-2">{t('A section can have at most {n} fields.', { n: TEMPLATE_LIMITS.fieldsPerSection })}</p> : null}
      </div>
    </li>
  );
}
