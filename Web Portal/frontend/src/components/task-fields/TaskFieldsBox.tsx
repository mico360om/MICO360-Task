import { useId, useRef, useState } from 'react';
import type { ApiTaskField } from '../../api/task-fields';
import { fieldEdits, formFields, type FieldDraft } from '../../lib/task-field-form';
import { fieldProblem, shownFieldValue } from './field-words';
import { TOUCH_TALL } from '../../lib/touch';
import { PencilIcon } from '../task-drawer/inline-text';
import { SaveIndicator, useOwnEscape, useSaveState } from '../task-drawer/save-state';
import { FieldValueInput } from './FieldValueInput';
import { t } from '../../lib/i18n';

/** A value as shown: a link opens in a new tab; long text keeps its lines. */
function Shown({ field, value }: { field: ApiTaskField; value: string }) {
  if (field.type === 'LINK') {
    return (
      <a href={value} target="_blank" rel="noopener noreferrer" className="break-all text-brand underline-offset-2 hover:underline">
        {value.replace(/^https?:\/\//, '')}
      </a>
    );
  }
  return <span className={field.type === 'LONG_TEXT' ? 'whitespace-pre-wrap' : ''}>{shownFieldValue(field, value)}</span>;
}

/**
 * Custom task fields (15 Dec 2026): the task panel's "Task fields" — each of the project's fields with the task's
 * value, and for whoever may edit the task an Edit that changes them in one go (Required is not asked here: it is
 * the form's rule for a new or edited task; a value that doesn't fit its type is). Nothing for a project without any.
 */
export function TaskFieldsBox({ fields, values, onSave }: { fields: ApiTaskField[]; values: FieldDraft; onSave?: (changed: Record<string, string | null>) => Promise<unknown> | void }) {
  const headingId = useId();
  const base = useId();
  const save = useSaveState();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<FieldDraft>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const editRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const shown = formFields(fields, values);
  const close = () => {
    setEditing(false);
    setProblems({});
    setTimeout(() => editRef.current?.focus(), 0);
  };
  useOwnEscape(editorRef, () => {
    if (!save.busy) close();
  }, editing);
  if (!shown.length) return null;

  async function apply() {
    if (!onSave || save.busy) return;
    const r = fieldEdits(shown.map((f) => ({ ...f, required: false })), draft, values);
    setProblems(r.problems);
    if (Object.keys(r.problems).length) return;
    if (!Object.keys(r.values).length) return close();
    if (await save.run(() => onSave!(r.values))) close();
  }

  return (
    <section aria-labelledby={headingId} data-task-fields-box className="rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="eyebrow">{t('Task fields')}</h3>
        {onSave && !editing ? (
          <button
            ref={editRef}
            type="button"
            onClick={() => {
              setDraft({ ...values });
              setProblems({});
              save.reset();
              setEditing(true);
            }}
            aria-label={t('Edit task fields')}
            title={t('Edit task fields')}
            className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-brand transition-colors hover:bg-brand/10 ${TOUCH_TALL}`}
          >
            <PencilIcon />
            <span aria-hidden="true">{t('Edit')}</span>
          </button>
        ) : null}
      </div>
      {editing ? (
        <div ref={editorRef} className="mt-2 space-y-2.5">
          {shown.map((f) => {
            const id = `${base}-${f.id}`;
            const problem = problems[f.id];
            return (
              <div key={f.id} data-field-name={f.name}>
                <label htmlFor={id} dir="auto" className="mb-1 block text-xs font-semibold text-ink-2">{f.name}</label>
                <FieldValueInput
                  field={f}
                  id={id}
                  value={draft[f.id] ?? ''}
                  onChange={(v) => {
                    setDraft((d) => ({ ...d, [f.id]: v }));
                    setProblems({});
                  }}
                  invalid={!!problem}
                  describedBy={problem ? `${id}-err` : undefined}
                  disabled={save.busy}
                  onEnter={() => void apply()}
                />
                {problem ? (
                  <p id={`${id}-err`} role="alert" className="mt-1 text-xs font-medium text-danger">{fieldProblem(problem)}</p>
                ) : null}
              </div>
            );
          })}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void apply()} disabled={save.busy} className={`h-8 rounded-lg bg-brand px-3 text-xs font-semibold text-white transition-colors hover:brightness-95 disabled:opacity-60 ${TOUCH_TALL}`}>
              {t('Save')}</button>
            <button type="button" onClick={close} disabled={save.busy} className={`h-8 rounded-lg px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-ground disabled:opacity-60 ${TOUCH_TALL}`}>
              {t('Cancel')}</button>
          </div>
        </div>
      ) : (
        <dl className="mt-2 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          {shown.map((f) => {
            const v = values[f.id];
            return (
              <div key={f.id} data-field-name={f.name} className="contents">
                <dt dir="auto" className="text-ink-2 [overflow-wrap:anywhere]">{f.name}</dt>
                <dd className="min-w-0 text-ink [overflow-wrap:anywhere]">{v ? <Shown field={f} value={v} /> : <span className="text-ink-3">—</span>}</dd>
              </div>
            );
          })}
        </dl>
      )}
      <SaveIndicator state={save.state} />
    </section>
  );
}
