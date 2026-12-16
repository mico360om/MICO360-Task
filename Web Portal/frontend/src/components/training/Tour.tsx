import { lazy, Suspense, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { trainingApi } from '../../api/training';
import { usePortalApi } from '../portal/portal-context';
import { portalKeys, usePortalTrainingSummary } from '../portal/portal-queries';
import { useTourStore } from './tour-store';
import { trainingKeys, useTrainingAccess } from './training-queries';

/**
 * The first-time tour (owner answer 17): a few steps pointing at the site's main parts — 6 for staff, 3 for clients
 * in the portal. Each step points at its part (`data-tour="…"` on the element); a part that isn't on the screen (a
 * folded menu on a phone, another page) gets a card in the middle instead. Next / Back / Skip (Escape skips); focus
 * stays in the tour while it is open. Finishing or skipping it tells the server (it then never opens by itself).
 */

// The card itself loads when a tour opens (the main script stays small).
const TourDialog = lazy(() => import('./TourDialog').then((m) => ({ default: m.TourDialog })));
export type { TourStep } from './TourDialog';

const staffApi = trainingApi(apiClient);

/** The staff app's tour: by itself once when the server says so (a new account), and whenever "Tour of the site" is chosen. */
export function StaffTour() {
  const access = useTrainingAccess();
  const qc = useQueryClient();
  const open = useTourStore((s) => s.open);
  const autoStart = useTourStore((s) => s.autoStart);
  const close = useTourStore((s) => s.close);
  const show = access.data?.tour?.show === true;
  useEffect(() => {
    if (show) autoStart();
  }, [show, autoStart]);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
    <TourDialog
      kind="staff"
      onFinish={() => {
        close();
        void staffApi
          .tourDone()
          .then(() => qc.invalidateQueries({ queryKey: trainingKeys.access }))
          .catch(() => undefined);
      }}
    />
    </Suspense>
  );
}

/** The Client portal's tour (3 steps): the same, through the portal's API. */
export function PortalTour() {
  const summary = usePortalTrainingSummary();
  const api = usePortalApi();
  const qc = useQueryClient();
  const open = useTourStore((s) => s.open);
  const autoStart = useTourStore((s) => s.autoStart);
  const close = useTourStore((s) => s.close);
  const show = summary.data?.tour?.show === true;
  useEffect(() => {
    if (show) autoStart();
  }, [show, autoStart]);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
    <TourDialog
      kind="client"
      onFinish={() => {
        close();
        void api
          .trainingTourDone()
          .then(() => qc.invalidateQueries({ queryKey: portalKeys.trainingSummary }))
          .catch(() => undefined);
      }}
    />
    </Suspense>
  );
}
