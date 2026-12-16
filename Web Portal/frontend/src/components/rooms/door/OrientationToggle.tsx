import type { DoorOrientation } from './door-kit';
import { t } from '../../../lib/i18n';

/** Landscape | Portrait (a two-button switch). */
export function OrientationToggle({ value, onChange }: { value: DoorOrientation; onChange: (v: DoorOrientation) => void }) {
  return (
    <div role="group" aria-label={t('Screen orientation')} className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {(['landscape', 'portrait'] as const).map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={`min-h-9 rounded-md px-3 text-sm font-semibold transition-colors touch-wide:min-h-11 ${value === o ? 'bg-brand text-white' : 'text-ink-2 hover:text-ink'}`}
        >
          {o === 'landscape' ? t('Landscape') : t('Portrait')}
        </button>
      ))}
    </div>
  );
}
