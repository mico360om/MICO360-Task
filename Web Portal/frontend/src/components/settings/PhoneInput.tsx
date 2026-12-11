import { useId } from 'react';
import { fieldClass } from '../ui/Field';
import { SMS_COUNTRIES } from '../../lib/sms-phone';

/**
 * A mobile number for SMS alerts (11 Dec 2026): the country (Oman first) and the number. A number typed with its own
 * + or 00 country code wins over the country picked. Checked by lib/sms-phone (the server's own rules).
 */
export function PhoneInput({
  dial,
  onDial,
  value,
  onChange,
  label,
  disabled,
  invalid,
  describedBy,
}: {
  dial: string;
  onDial: (dial: string) => void;
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  const id = useId();
  return (
    <div className="grid gap-1 text-sm" data-phone-input>
      <label htmlFor={`${id}-n`} className="font-medium text-ink">
        {label}
      </label>
      <div className="flex gap-2">
        <select aria-label="Country" value={dial} onChange={(e) => onDial(e.target.value)} disabled={disabled} className={fieldClass(false, 'w-36 flex-none')}>
          {SMS_COUNTRIES.map((c) => (
            <option key={c.code} value={c.dial}>
              {c.name} +{c.dial}
            </option>
          ))}
        </select>
        <input
          id={`${id}-n`}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          placeholder={dial === '968' ? '9123 4567' : ''}
          className={fieldClass(invalid, 'min-w-0 w-48')}
        />
      </div>
    </div>
  );
}
