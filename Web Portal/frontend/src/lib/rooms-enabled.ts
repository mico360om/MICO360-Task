import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { configApi } from '../api/config';
import { useAuthStore } from '../stores/auth-store';
import { openAuthedSocket } from './authedSocket';

/** The server's answer while meeting rooms are turned off (System Settings → Meeting rooms). */
export const ROOMS_OFF_CODE = 'ROOMS_OFF';

/**
 * Dec 2026 System Settings → "Meeting rooms: On/Off": are meeting rooms on? From the public /config (shared with
 * the clock and the time zone): undefined until it has answered; on unless it says false (an older server: on).
 */
export function useRoomsSetting(): boolean | undefined {
  const { data } = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false });
  if (!data) return undefined;
  return (data as { roomsEnabled?: unknown }).roomsEnabled !== false;
}

/** Are meeting rooms on? `whileUnknown` until /config has answered (the menu: on, so it doesn't jump; a form: off). */
export function useRoomsEnabled(whileUnknown = true): boolean {
  return useRoomsSetting() ?? whileUnknown;
}

/**
 * When an administrator changes a site-wide setting (Meeting rooms on/off), the server says `config:changed` to every
 * open page: /config is read again, so menus and pages follow at once. Also read again after a dropped connection.
 */
export function useLiveConfig(): void {
  const qc = useQueryClient();
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));
  useEffect(() => {
    if (!signedIn) return;
    // Weather (16 Dec 2026): the weather switch says config:changed too — the top bar's weather is read again.
    const again = () => {
      void qc.invalidateQueries({ queryKey: ['app-config'] });
      void qc.invalidateQueries({ queryKey: ['weather'] });
    };
    const { socket, close } = openAuthedSocket({
      onConnect: (_s, isReconnect) => {
        if (isReconnect) again();
      },
    });
    socket.on('config:changed', again);
    return close;
  }, [signedIn, qc]);
}
