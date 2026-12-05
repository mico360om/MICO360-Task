/**
 * 1.34.0 (owner): see a door screen preview "In use" or "Free" — a two-button switch like Landscape | Portrait, the
 * picked one in words (aria-pressed) as well as colour. Used by the room's template picker and Settings → Door screens.
 */
export type PreviewState = 'BUSY' | 'FREE';

const WORDS: Record<PreviewState, string> = { BUSY: 'In use', FREE: 'Free' };

export function PreviewStateSwitch({ value, onChange }: { value: PreviewState; onChange: (v: PreviewState) => void }) {
  return (
    <div role="group" aria-label="Preview the screen" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {(['BUSY', 'FREE'] as const).map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={value === s}
          onClick={() => onChange(s)}
          className={`min-h-9 rounded-md px-3 text-sm font-semibold transition-colors [@media(pointer:coarse)]:min-h-11 ${value === s ? 'bg-brand text-white' : 'text-ink-2 hover:text-ink'}`}
        >
          {WORDS[s]}
        </button>
      ))}
    </div>
  );
}
