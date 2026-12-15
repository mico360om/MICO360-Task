import { apiClient } from '../../api/client';
import { useQuery } from '@tanstack/react-query';
import { AI_DAILY_STATUS_KEY, aiDailyApi, type AiDailyStatus } from '../../api/ai-daily';

/** Which AI helpers are on for me (switches in AI Management, a chat model set up). Unknown yet: all off. */
export function useAiDailyStatus(enabled = true): AiDailyStatus | null {
  const q = useQuery({ queryKey: AI_DAILY_STATUS_KEY, queryFn: aiDailyApi(apiClient).status, staleTime: 5 * 60_000, retry: false, enabled });
  return q.data ?? null;
}
