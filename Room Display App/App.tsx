import { useKeepAwake } from 'expo-keep-awake';
import * as NavigationBar from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, Text, View } from 'react-native';
import { doorWake } from './modules/door-wake';
import { kioskLock } from './modules/kiosk-lock';
import { keepPairing } from './src/lib/pairing';
import { forgetToken, lastServer, loadSession, saveSession, type Session } from './src/lib/session';
import { colors } from './src/lib/theme';
import { DoorWebScreen } from './src/screens/DoorWebScreen';
import { PairScreen } from './src/screens/PairScreen';

/** Kiosk basics on every start and every return to the front: bars hidden, pinned when set up as device owner. */
async function kiosk() {
  try {
    await NavigationBar.setBehaviorAsync('overlay-swipe');
    await NavigationBar.setVisibilityAsync('hidden');
  } catch {
    /* not an Android tablet (tests) */
  }
  await kioskLock.start();
  // Screen-on hours: woken by the alarm, the door shows over the lock screen and switches the screen on.
  await doorWake.prepare();
}

/** Pairing and loading: the screen stays on (someone is setting it up). The door itself follows the room's hours. */
function StayAwake() {
  useKeepAwake('mico360-setup');
  return null;
}

export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [server, setServer] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void kiosk();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void kiosk();
    });
    void (async () => {
      const [s, last] = await Promise.all([loadSession(), lastServer()]);
      setSession(s);
      setServer(last);
      setLoaded(true);
    })();
    return () => sub.remove();
  }, []);

  const unpair = useCallback(() => {
    void forgetToken();
    doorWake.cancel();
    setSession((s) => {
      if (s) setServer(s.origin);
      return null;
    });
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.ground }}>
      <StatusBar hidden />
      {!session ? <StayAwake /> : null}
      {!loaded ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" color={colors.brand} />
        </View>
      ) : session ? (
        <DoorWebScreen key={session.token} session={session} onUnpaired={unpair} />
      ) : (
        <PairScreen
          initialServer={server}
          onPaired={(s) => {
            // 1.34.1 (review 7 Dec 2026, row 46): a save that fails still shows the door for this run, with a message.
            void keepPairing(s, saveSession).then((r) => {
              setNotice(r.warning);
              setSession(r.session);
            });
          }}
        />
      )}
      {session && notice ? (
        <Pressable
          accessibilityRole="alert"
          accessibilityLabel={`${notice} Tap to close.`}
          onPress={() => setNotice(null)}
          style={{ position: 'absolute', left: 16, right: 16, bottom: 16, backgroundColor: colors.dangerSoft, borderRadius: 12, padding: 14 }}
        >
          <Text style={{ color: colors.danger, fontSize: 16, textAlign: 'center' }}>{notice}</Text>
          <Text style={{ color: colors.ink2, fontSize: 14, textAlign: 'center', marginTop: 4 }}>Tap to close.</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
