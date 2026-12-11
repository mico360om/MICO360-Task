import { MutationCache, QueryClient } from '@tanstack/react-query';
import { queryRetryDelay, shouldRetryQuery } from './queryRetry';
import { NeedsInternetError } from './offline/online-only';
import { announceNeedsInternet } from '../components/offline/NeedsInternetNotice';

/**
 * The app's one query client.
 *
 * Reads are tuned for low-resource devices: a short stale window collapses the duplicate refetches
 * that fire when components remount, and dropping the refetch-on-window-focus stampede avoids a
 * burst of network + re-render work every time the user tabs back. Mutations still invalidate
 * explicitly, so data stays fresh where it matters. 4xx responses are never retried — auth and
 * permission errors surface immediately. 1.23.23: a dropped read the API client already tried 3 times
 * gets one more round, 4 s later (queryRetry).
 */
export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    // Fix round 1 (the safety net): a change the api client refused offline (installed app) says so, once, for the
    // whole app — "Needs internet — this works when you’re back online." — whatever the page does with the error.
    mutationCache: new MutationCache({
      onError: (error) => {
        if (error instanceof NeedsInternetError) announceNeedsInternet();
      },
    }),
    defaultOptions: {
      queries: {
        retry: shouldRetryQuery,
        retryDelay: queryRetryDelay,
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
      },
      mutations: {
        // Send a change even when the browser says it is offline. The library's default is to pause
        // it until the connection returns — no error, so nothing could queue it or tell the person:
        // "Add task" sat on "Adding…". Sent, it fails at once and the caller queues it or says so.
        networkMode: 'always',
      },
    },
  });
}
