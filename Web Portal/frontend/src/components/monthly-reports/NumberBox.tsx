import { useEffect, useRef, useState } from 'react';
import { fieldClass } from '../ui/Field';

/** A number box: typing keeps what is typed ("1."), the answer is the number (or nothing). */
export function NumberBox({ id, value, onChange, describedBy, invalid = false, ariaLabel, width = 'w-44', required }: { required?: boolean; id?: string; value: number | null; onChange: (v: number | null) => void; describedBy?: string; invalid?: boolean; ariaLabel?: string; width?: string }) {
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
