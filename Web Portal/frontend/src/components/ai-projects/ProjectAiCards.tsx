import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiAbilitiesKey, aiProjectsApi } from '../../api/ai-projects';
import TeamUpdateCard from './TeamUpdateCard';
import EarlyWarningsCard from './EarlyWarningsCard';
import WorkloadCard from './WorkloadCard';
import { Sparkle, smallButton } from './parts';
import { t } from '../../lib/i18n';

const PlanWithAiDialog = lazy(() => import('./PlanWithAiDialog'));

/**
 * The project Overview's AI area (AI for projects, Dec 2026): what the person may use here, as the server says —
 * the Team update for anyone who sees the project; Early warnings, Workload suggestions and Plan with AI for whoever
 * runs it. Before the server answers (or if it can't), `fallback` (the older AI summary card) shows.
 */
export default function ProjectAiCards({ projectId, projectName, onOpenTask, fallback }: { projectId: string; projectName: string; onOpenTask: (taskId: string) => void; fallback: ReactNode }) {
  const q = useQuery({ queryKey: aiAbilitiesKey(projectId), queryFn: () => aiProjectsApi(apiClient).abilities(projectId), staleTime: 60_000, retry: false });
  const [focus, setFocus] = useState<{ userId: string; taskIds: string[] } | null>(null);
  const [planning, setPlanning] = useState(false);
  const a = q.data;
  if (!a) return <>{fallback}</>;
  if (!a.status && !a.warnings && !a.workload && !a.plan) return <>{fallback}</>;
  return (
    <div className="space-y-4" data-project-ai>
      {a.plan ? (
        <div className="flex justify-end">
          <button type="button" className={`${smallButton} text-brand`} onClick={() => setPlanning(true)} data-plan-open>
            <Sparkle />{t('Plan with AI')}
          </button>
        </div>
      ) : null}
      {a.status ? <TeamUpdateCard projectId={projectId} /> : fallback}
      {a.warnings ? (
        <EarlyWarningsCard
          projectId={projectId}
          onOpenTask={onOpenTask}
          onHandover={(userId, taskIds) => {
            setFocus({ userId, taskIds });
            requestAnimationFrame(() => document.getElementById('ai-workload')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
          }}
        />
      ) : null}
      {a.workload ? <WorkloadCard projectId={projectId} focus={focus} onFocusDone={() => setFocus(null)} /> : null}
      {planning ? (
        <Suspense fallback={null}>
          <PlanWithAiDialog projectId={projectId} projectName={projectName} onClose={() => setPlanning(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
