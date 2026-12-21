import { Suspense, lazy, type ReactNode } from 'react';
import { loadWithRecovery } from '../../lib/update-recovery';

const MeetingAiSettingsLazy = lazy(loadWithRecovery(() => import('./MeetingAiSettings')));

/** AI Management → AI features → Meetings, loaded on its own. */
export function MeetingAiSettingsCard(props: { keys?: readonly string[]; count?: ReactNode }) {
  return (
    <Suspense fallback={<section className="card card-pad h-full" aria-busy="true" />}>
      <MeetingAiSettingsLazy {...props} />
    </Suspense>
  );
}
