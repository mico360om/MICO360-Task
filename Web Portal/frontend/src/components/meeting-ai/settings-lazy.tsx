import { Suspense, lazy } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';

const MeetingAiSettingsLazy = lazy(loadWithRecovery(() => import('./MeetingAiSettings')));

/** System Settings → AI → "AI for meetings", loaded on its own. */
export function MeetingAiSettingsCard() {
  return (
    <Suspense fallback={<section className="card card-pad h-full" aria-busy="true" />}>
      <MeetingAiSettingsLazy />
    </Suspense>
  );
}
