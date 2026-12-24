import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { PREFERENCES_SCOPE, preferencesApi, type DatePreferences } from '../api/preferences';
import { useAuthStore } from '../stores/auth-store';
import { resetCompanyScopedQueries } from './company-scope';
import { mayShowOwnProjectsOnly } from './roles';
import { DATE_PREFS_KEY } from './useDatePrefs';

/**
 * "Show my projects only" (1.22, Settings): an administrator's or (24 Dec 2026) a company Manager's own setting, kept on the server for
 * every device and session. When on, every list on the site shows them only the projects they own,
 * manage or are on the team of — the server applies it; the pages only say so. Read from the same
 * answer as the date settings (GET /users/me/preferences). Never on for anyone else.
 */
export function useMyProjectsOnly(): boolean {
  const { may, query } = useSetting();
  return may && (query.data as DatePreferences | undefined)?.myProjectsOnly === true;
}

/**
 * Still being read? Until then the switch shows off, whatever is saved: pressing it to turn it off would turn it on.
 * So it can't be pressed yet (24 Dec 2026). A read that failed doesn't lock it.
 */
export function useMyProjectsOnlyLoading(): boolean {
  const { may, query } = useSetting();
  return may && query.isPending;
}

function useSetting() {
  const may = useAuthStore((s) => mayShowOwnProjectsOnly(s.user?.roles));
  const query = useQuery({ queryKey: DATE_PREFS_KEY, queryFn: () => preferencesApi(apiClient).get(), staleTime: 5 * 60_000, enabled: may });
  return { may, query };
}

/**
 * Turn it on or off. Once the server has it, every cached list is dropped and read again — as a
 * change of the picked company does (lib/company-scope.ts), so no list of the old scope stays shown.
 */
export function useSetMyProjectsOnly() {
  const qc = useQueryClient();
  return useMutation({
    // In order with the other changes to these settings (the date settings, compact rows).
    scope: PREFERENCES_SCOPE,
    mutationFn: (on: boolean) => preferencesApi(apiClient).set({ myProjectsOnly: on }),
    onSuccess: (prefs) => {
      qc.setQueryData(DATE_PREFS_KEY, prefs);
      resetCompanyScopedQueries(qc);
    },
  });
}
