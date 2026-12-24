import { lazy, Suspense, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiProjectsApi } from '../../api/ai-projects';
import { Sparkle } from './parts';
import { PlanButtonPlace, rememberPlanButton } from './plan-button-place';
import { t } from '../../lib/i18n';

const PlanWithAiDialog = lazy(() => import('./PlanWithAiDialog'));

/** The Projects page's "Plan with AI" (a new project from a sentence): shown only to whoever the server says may plan one. */
export default function PlanProjectButton() {
  const q = useQuery({ queryKey: ['ai-projects', 'plan-ability'], queryFn: () => aiProjectsApi(apiClient).planAbilities(), staleTime: 5 * 60_000, retry: false });
  const [open, setOpen] = useState(false);
  const allowed = q.data?.plan;
  useEffect(() => {
    if (allowed !== undefined) rememberPlanButton(allowed);
  }, [allowed]);
  if (q.isLoading) return <PlanButtonPlace />;
  if (!allowed) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-plan-new
        className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-brand transition-colors hover:border-brand touch-wide:min-h-11"
      >
        <Sparkle />{t('Plan with AI')}
      </button>
      {open ? (
        <Suspense fallback={null}>
          <PlanWithAiDialog onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
