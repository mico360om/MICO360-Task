import * as SecureStore from 'expo-secure-store';
import { parseRoomHours, type RoomHours } from './screen-hours';
import { parseServer } from './server-address';

/**
 * The pairing kept on the tablet: the server's address and the door's own device token, in the Android keystore
 * (expo-secure-store) — never in plain storage.
 */
export interface Session {
  origin: string;
  apiBase: string;
  token: string;
}

const TOKEN_KEY = 'mico360.door.token';
const SERVER_KEY = 'mico360.door.server';
/** Screen-on hours (5 Dec 2026): the room's hours and time zone, so a restart with no network still knows them. */
const HOURS_KEY = 'mico360.door.hours';

export async function loadSession(): Promise<Session | null> {
  try {
    const [token, server] = await Promise.all([SecureStore.getItemAsync(TOKEN_KEY), SecureStore.getItemAsync(SERVER_KEY)]);
    if (!token || !server) return null;
    const s = parseServer(server);
    return s.ok ? { origin: s.origin, apiBase: s.apiBase, token } : null;
  } catch {
    return null;
  }
}

/** The last server typed (kept after unpairing, so pairing again needs only the code). */
export async function lastServer(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(SERVER_KEY);
  } catch {
    return null;
  }
}

export async function saveSession(s: Session): Promise<void> {
  await SecureStore.setItemAsync(SERVER_KEY, s.origin);
  await SecureStore.setItemAsync(TOKEN_KEY, s.token);
}

/** Unpaired: the token and the room's hours go (the server's address stays for pairing again). */
export async function forgetToken(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => undefined);
  await SecureStore.deleteItemAsync(HOURS_KEY).catch(() => undefined);
}

export async function loadHours(): Promise<RoomHours | null> {
  try {
    return parseRoomHours(await SecureStore.getItemAsync(HOURS_KEY));
  } catch {
    return null;
  }
}

export async function saveHours(h: RoomHours): Promise<void> {
  await SecureStore.setItemAsync(HOURS_KEY, JSON.stringify(h)).catch(() => undefined);
}
