import { Suspense, lazy } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiMeetingsApi, type MeetingAiFeatures } from '../../api/ai-meetings';
import { loadWithRecovery } from '../../lib/update-recovery';

/** AI for meetings: the parts load on their own (kept out of the main bundle) and only when switched on. */
const ActionSuggestionsLazy = lazy(loadWithRecovery(() => import('./ActionSuggestions')));
const PrepBriefCardLazy = lazy(loadWithRecovery(() => import('./PrepBriefCard')));
const ScheduleFinderLazy = lazy(loadWithRecovery(() => import('./ScheduleFinder')));

/** Which meeting AI features are on (System Settings → AI), and whether an AI is set up. */
export function useMeetingAiFeatures(): MeetingAiFeatures | undefined {
  const q = useQuery({ queryKey: ['meetings', 'ai-features'], queryFn: () => aiMeetingsApi(apiClient).features(), staleTime: 5 * 60_000, retry: false });
  return q.data && typeof q.data.actionItems === 'boolean' ? q.data : undefined;
}

export function MeetingActionSuggestions(props: { meetingId: string; notesCount: number }) {
  const f = useMeetingAiFeatures();
  if (!f?.actionItems) return null;
  return (
    <Suspense fallback={null}>
      <ActionSuggestionsLazy {...props} aiOn={f.aiReady} />
    </Suspense>
  );
}

export function MeetingPrepBrief(props: { meetingId: string }) {
  const f = useMeetingAiFeatures();
  if (!f?.prepBrief) return null;
  return (
    <Suspense fallback={null}>
      <PrepBriefCardLazy {...props} aiOn={f.aiReady} />
    </Suspense>
  );
}

export interface SchedulePick {
  startAt: string;
  endAt: string;
  roomId: string | null;
  people: Array<{ id: string; name: string }>;
}

export function MeetingScheduleFinder(props: { peopleIds: string[]; minutes: number; projectId?: string | null; companyId?: string | null; excludeMeetingId?: string; roomsOn: boolean; onPick: (pick: SchedulePick) => void }) {
  const f = useMeetingAiFeatures();
  if (!f?.smartScheduling) return null;
  return (
    <Suspense fallback={null}>
      <ScheduleFinderLazy {...props} />
    </Suspense>
  );
}
