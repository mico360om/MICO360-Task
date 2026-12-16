import { useId } from 'react';
import type { ApiTaskField } from '../../api/task-fields';
import type { FieldDraft } from '../../lib/task-field-form';
import { FieldValueInput } from './FieldValueInput';
import { t } from '../../lib/i18n';
import { fieldProblem } from './field-words';

interface Props {
  fields: ApiTaskField[];
  value: FieldDraft;
  onChange: (next: FieldDraft) => void;
  problems: Record<string, string>;
  disabled?: boolean;
  /** Two columns on a wide form. */
  twoColumns?: boolean;
}

/**
 * Custom task fields (15 Dec 2026): the project's extra fields in the task form (one dialog for New and Edit), each
 * with its own control, help text and problem; a Required one is marked. Nothing shows for a project without any.
 */
export function TaskFieldsSection({ fields, value, onChange, problems, disabled, twoColumns }: Props) {
  const base = useId();
  if (!fields.length) return null;
  return (
    <fieldset data-task-fields className={`${twoColumns ? 'col-span-2' : ''} min-w-0 rounded-2xl border border-line px-4 pb-4 pt-2`}>
      <legend className="px-1 text-sm font-semibold text-ink">{t('Task fields')}</legend>
      <div className={`grid gap-3 ${twoColumns ? 'sm:grid-cols-2' : ''}`}>
        {fields.map((f) => {
          const id = `${base}-${f.id}`;
          const problem = problems[f.id];
          const help = f.helpText ? `${id}-help` : null;
          const err = problem ? `${id}-err` : null;
          return (
            <div key={f.id} data-field-name={f.name} className={`min-w-0 ${f.type === 'LONG_TEXT' && twoColumns ? 'sm:col-span-2' : ''}`}>
              <label htmlFor={id} className="mb-1.5 flex items-baseline gap-1.5 text-sm font-semibold text-ink">
                <bdi>{f.name}</bdi>
                {f.required && !f.archived ? <span aria-hidden="true" className="text-danger">*</span> : <span className="text-xs font-normal text-ink-2">{t('(optional)')}</span>}
                {f.archived ? <span className="rounded bg-ground px-1.5 text-[11px] font-medium text-ink-2">{t('Archived')}</span> : null}
              </label>
              <FieldValueInput
                field={f}
                id={id}
                value={value[f.id] ?? ''}
                onChange={(v) => onChange({ ...value, [f.id]: v })}
                invalid={!!problem}
                describedBy={[err, help].filter(Boolean).join(' ')}
                disabled={disabled}
              />
              {f.helpText ? <p id={help!} dir="auto" className="mt-1 text-xs text-ink-2">{f.helpText}</p> : null}
              {problem ? (
                <p id={err!} role="alert" className="mt-1 text-xs font-medium text-danger">
                  {fieldProblem(problem)}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
