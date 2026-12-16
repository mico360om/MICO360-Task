import { COMPACT_MEDIA, useDensity, useSetDensity, type Density } from '../../lib/density';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { Segmented } from '../ui/Segmented';
import { msg, t } from '../../lib/i18n';

/** The words of the rows choice (Settings → Appearance and the quick "Rows" buttons). */
export const DENSITY_WORDS = {
  label: msg('Rows'),
  hint: msg('Compact fits more on screen; Detailed shows more about each task.'),
  phones: msg('Phones and touch screens use comfortable spacing in place of compact.'),
  computersOnly: msg('Computers only — comfortable on this screen'),
  failed: msg('Couldn’t save that change. Please try again.'),
} as const;

/** The three, in the owner's order (6 Nov): Compact · Comfortable · Detailed. */
export const DENSITY_OPTIONS: { value: Density; label: string }[] = [
  { value: 'compact', label: msg('Compact') },
  { value: 'comfortable', label: msg('Comfortable') },
  { value: 'detailed', label: msg('Detailed') },
];

/**
 * Settings → Appearance, under Theme: Compact | Comfortable | Detailed (1.23.0; Detailed 1.23.8), the same
 * choice as the quick "Rows" buttons (lib/density.ts). On a phone or a touch screen it says that compact
 * gives comfortable spacing there (Detailed applies everywhere).
 */
export function DensitySetting() {
  const density = useDensity();
  const { change, failed } = useSetDensity();
  const canCompact = useMediaQuery(COMPACT_MEDIA, true);
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
      <div className="min-w-0 max-w-xl">
        <div className="text-sm font-medium text-ink">{t(DENSITY_WORDS.label)}</div>
        <div className="text-xs text-ink-2">{t(DENSITY_WORDS.hint)}</div>
        {canCompact ? null : <div className="mt-0.5 text-xs text-ink-2">{t(DENSITY_WORDS.phones)}</div>}
        {failed ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{t(DENSITY_WORDS.failed)}</p> : null}
      </div>
      <Segmented label={t(DENSITY_WORDS.label)} value={density} options={DENSITY_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))} onPick={change} />
    </div>
  );
}
