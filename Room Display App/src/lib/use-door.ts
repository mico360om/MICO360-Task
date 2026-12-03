import NetInfo from '@react-native-community/netinfo';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import { INITIAL_LINK, banner, isOnline, linkReducer, retryDelay } from './connection';
import { appVersion, batteryLevel } from './device';
import { doorApi, isUnpaired } from './door-api';
import type { DoorStatus } from './door-types';
import { createDoorPoller } from './door-poller';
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
  const unpairedRef = useRef(onUnpaired);
  unpairedRef.current = onUnpaired;
  // The loop of this pairing only: stopped when the screen closes (or the session changes), so nothing from an old
  // token sets state, polls again or unpairs the newer pairing.
  const poller = useRef<ReturnType<typeof createDoorPoller> | null>(null);
  const load = useCallback(async () => {
    await poller.current?.load();
  }, []);

  useEffect(() => {
    const p = createDoorPoller({
      fetchStatus: () => api.status(),
      onStatus: setStatus,
      onOk: () => dispatch({ type: 'fetchOk', at: Date.now() }),
      onFail: () => dispatch({ type: 'fetchFail' }),
      onUnpaired: () => unpairedRef.current(),
      delay: retryDelay,
    });
    poller.current = p;
    const alive = p.isAlive;
    const say = (a: Parameters<typeof dispatch>[0]) => {
      if (alive()) dispatch(a);
    };
    void p.load();
    const socket = io(session.origin, { auth: { doorToken: session.token }, transports: ['websocket'], reconnectionDelayMax: 10_000 });
    socket.on('connect', () => {
      say({ type: 'socket', up: true });
      void p.load();
    });
    socket.on('disconnect', () => say({ type: 'socket', up: false }));
    socket.on('connect_error', () => say({ type: 'socket', up: false }));
    socket.on('door:changed', () => void p.load());
    socket.on('door:unpaired', () => p.unpaired());

    const net = NetInfo.addEventListener((s) => {
      const up = s.isConnected !== false;
      say({ type: 'network', up });
      if (up) void p.load();
    });
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') void p.load();
    });

    const beat = async () => {
      if (!alive()) return;
      try {
        await api.heartbeat(await batteryLevel(), appVersion());
      } catch (err) {
        if (isUnpaired(err)) p.unpaired();
      }
    };
    void beat();
    const h = setInterval(() => void beat(), 60_000);
    return () => {
      p.stop();
      if (poller.current === p) poller.current = null;
      clearInterval(h);
      net();
      app.remove();
      socket.close();
    };
  }, [api, session, setStatus]);

  return { status, setStatus, offset, online: isOnline(link), banner: banner(link), reload: load, api };
}
