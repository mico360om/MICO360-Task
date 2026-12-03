import NetInfo from '@react-native-community/netinfo';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import { INITIAL_LINK, banner, isOnline, linkReducer, retryDelay } from './connection';
import { appVersion, batteryLevel } from './device';
import { doorApi, isUnpaired } from './door-api';
import type { DoorStatus } from './door-types';
import { clockOffset } from './server-clock';
import type { Session } from './session';

/**
 * The door's day, live: read now, every 30 seconds (sooner after a failure, up to every 30 s), whenever the server
 * says the room changed (socket.io `door:changed`) and when the network comes back. A heartbeat every minute with the
 * battery and the app version. A turned-off screen (`DOOR_UNPAIRED`, `door:unpaired`) goes back to pairing.
 */
export function useDoor(session: Session, onUnpaired: () => void) {
  const api = useMemo(() => doorApi({ apiBase: session.apiBase, token: session.token }), [session]);
  const [status, setStatusOnly] = useState<DoorStatus | null>(null);
  // The server's clock minus the tablet's (each status carries the server's time): the door shows the server's time.
  const [offset, setOffset] = useState(0);
  const setStatus = useCallback((s: DoorStatus) => {
    setStatusOnly(s);
    setOffset(clockOffset(s));
  }, []);
  const [link, dispatch] = useReducer(linkReducer, INITIAL_LINK);
  const failures = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unpairedRef = useRef(onUnpaired);
  unpairedRef.current = onUnpaired;

  const load = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    try {
      const s = await api.status();
      setStatus(s);
      failures.current = 0;
      dispatch({ type: 'fetchOk', at: Date.now() });
    } catch (err) {
      if (isUnpaired(err)) return unpairedRef.current();
      failures.current += 1;
      dispatch({ type: 'fetchFail' });
    }
    timer.current = setTimeout(() => void load(), retryDelay(failures.current));
  }, [api, setStatus]);

  useEffect(() => {
    void load();
    const socket = io(session.origin, { auth: { doorToken: session.token }, transports: ['websocket'], reconnectionDelayMax: 10_000 });
    socket.on('connect', () => {
      dispatch({ type: 'socket', up: true });
      void load();
    });
    socket.on('disconnect', () => dispatch({ type: 'socket', up: false }));
    socket.on('connect_error', () => dispatch({ type: 'socket', up: false }));
    socket.on('door:changed', () => void load());
    socket.on('door:unpaired', () => unpairedRef.current());

    const net = NetInfo.addEventListener((s) => {
      const up = s.isConnected !== false;
      dispatch({ type: 'network', up });
      if (up) void load();
    });
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') void load();
    });

    const beat = async () => {
      try {
        await api.heartbeat(await batteryLevel(), appVersion());
      } catch (err) {
        if (isUnpaired(err)) unpairedRef.current();
      }
    };
    void beat();
    const h = setInterval(() => void beat(), 60_000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      clearInterval(h);
      net();
      app.remove();
      socket.close();
    };
  }, [api, load, session]);

  return { status, setStatus, offset, online: isOnline(link), banner: banner(link), reload: load, api };
}
