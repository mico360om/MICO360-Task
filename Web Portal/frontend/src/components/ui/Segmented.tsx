/**
 * A choice of a few, side by side (Light | Dark | Auto; Compact | Comfortable | Detailed): buttons in a group, the
 * chosen one pressed. The same look everywhere in Settings (My settings v2, Dec 2026): 36px tall, 44px on a touch
 * screen; it may wrap on a narrow phone rather than overflow.
 */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onPick,
  className = '',
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onPick: (v: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border border-line bg-surface p-0.5 ${className}`}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onPick(o.value)}
          aria-pressed={value === o.value}
          className={`inline-flex min-h-8 items-center justify-center rounded-md px-3 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[rgb(var(--c-brand-text))] touch-wide:!min-h-11 ${
            value === o.value ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:bg-ground hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
