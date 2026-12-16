import { BrandLogo } from '../ui/BrandLogo';
import { t } from '../../lib/i18n';

/**
 * Dec 2026: a paired door screen while an administrator has turned meeting rooms off (System Settings). Calm and
 * full screen; the screen stays paired and goes back to its room by itself when rooms are turned on again.
 */
export function RoomsOffDoor() {
  return (
    <main className="grid min-h-dvh place-items-center bg-ground p-6 text-center text-ink">
      <div className="flex max-w-xl flex-col items-center gap-6">
        <BrandLogo className="h-16" />
        <h1 className="font-display text-3xl font-bold">{t('Meeting rooms are not in use right now')}</h1>
        <p className="text-lg text-ink-2">{t('This screen comes back by itself when they are turned on again.')}</p>
      </div>
    </main>
  );
}
