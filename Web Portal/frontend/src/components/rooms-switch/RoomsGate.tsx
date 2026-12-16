import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useRoomsSetting } from '../../lib/rooms-enabled';
import { buttonClass } from '../ui/Button';
import { t } from '../../lib/i18n';

/** Dec 2026: what a rooms address shows while an administrator has turned meeting rooms off. */
export function RoomsOffPage() {
  return (
    <section className="card card-pad mx-auto mt-6 max-w-xl text-center" aria-labelledby="rooms-off-heading">
      <h1 id="rooms-off-heading" className="font-display text-xl font-bold text-ink">
        {t('Meeting rooms are turned off')}</h1>
      <p className="mt-2 text-sm text-ink-2">{t('An administrator has turned off meeting rooms for everyone. Nothing has been deleted.')}</p>
      <Link to="/dashboard" className={buttonClass('secondary', 'sm', 'mt-4')}>
        {t('Go to the Dashboard')}</Link>
    </section>
  );
}

/**
 * Dec 2026 System Settings → "Meeting rooms: On/Off": a rooms page (Rooms, Manage rooms, Room approvals, a door's
 * QR confirm) shows "Meeting rooms are turned off" instead while they are off — for administrators too.
 */
export function RoomsGate({ children }: { children: ReactNode }) {
  const on = useRoomsSetting();
  // Nothing for the moment until /config has answered (the page would otherwise ask for rooms that may be off).
  if (on === undefined) return null;
  return on ? <>{children}</> : <RoomsOffPage />;
}
