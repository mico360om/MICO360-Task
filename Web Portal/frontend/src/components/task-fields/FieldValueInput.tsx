import { currencyDecimals, type TaskFieldDef } from '../../lib/task-fields';
import { t } from '../../lib/i18n';

/** The box style the task form uses (16px text on phones, so iOS never zooms). */
export const FIELD_BOX = (bad = false) =>
  `block w-full rounded-xl border bg-surface px-3.5 text-base text-ink outline-none transition-colors placeholder:text-ink-3 focus:ring-2 sm:text-sm ${
    bad ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-line hover:border-ink-3 focus:border-brand focus:ring-brand/20'
  }`;

interface Props {
  field: TaskFieldDef;
  /** What is typed (the stored form, or what the person is typing). */
  value: string;
  onChange: (value: string) => void;
  id: string;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  /** The drawer's inline edit: Enter saves, Escape cancels. */
  onEnter?: () => void;
  onEscape?: () => void;
  autoFocus?: boolean;
}

/**
 * Custom task fields (15 Dec 2026): the one control for a field's value, by its type — a text box, a long text area,
 * a number or money box (with its currency beside it), a date, a dropdown of its options, Yes/No and a link. The
 * value is checked on save (lib/task-fields parseFieldValue), so what someone types stays as typed until then.
 */
export function FieldValueInput({ field, value, onChange, id, invalid = false, describedBy, disabled, onEnter, onEscape, autoFocus }: Props) {
  const common = {
    id,
    disabled,
    autoFocus,
    'aria-invalid': invalid ? true : undefined,
    'aria-describedby': describedBy || undefined,
    'aria-required': field.required ? true : undefined,
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === 'Escape' && onEscape) {
        e.preventDefault();
        e.stopPropagation();
        onEscape();
      } else if (e.key === 'Enter' && onEnter && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        onEnter();
      }
    },
  };
  switch (field.type) {
    case 'LONG_TEXT':
      return <textarea {...common} rows={3} value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD_BOX(invalid)} py-2.5`} />;
    case 'NUMBER':
      return <input {...common} type="text" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD_BOX(invalid)} h-11`} />;
    case 'MONEY': {
      const currency = (field.currency ?? 'OMR').toUpperCase();
      return (
        <div className="flex items-stretch gap-2">
          <input
            {...common}
            type="text"
            inputMode="decimal"
            placeholder={(0).toFixed(currencyDecimals(currency))}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={`${FIELD_BOX(invalid)} h-11 min-w-0 flex-1`}
          />
          <span className="grid flex-none place-items-center rounded-xl border border-line bg-ground px-3 text-sm font-medium text-ink-2">{currency}</span>
        </div>
      );
    }
    case 'DATE':
      return <input {...common} type="date" value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD_BOX(invalid)} h-11`} />;
    case 'DROPDOWN':
      return (
        <select {...common} value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD_BOX(invalid)} h-11`}>
          <option value="">—</option>
          {(field.options ?? []).map((o) => (
            <option key={o.id} value={o.label}>
              {o.label}
            </option>
          ))}
          {value && !(field.options ?? []).some((o) => o.label === value) ? <option value={value}>{value}</option> : null}
        </select>
      );
    case 'YES_NO':
      return (
        <select {...common} value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD_BOX(invalid)} h-11`}>
          <option value="">—</option>
          <option value="yes">{t('Yes')}</option>
          <option value="no">{t('No')}</option>
        </select>
      );
    case 'LINK':
      return <input {...common} type="url" inputMode="url" placeholder={t('https://')} value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD_BOX(invalid)} h-11`} />;
    default:
      return <input {...common} type="text" value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD_BOX(invalid)} h-11`} />;
  }
}
