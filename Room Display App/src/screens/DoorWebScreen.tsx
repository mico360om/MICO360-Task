import NetInfo from '@react-native-community/netinfo';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { doorWake } from '../../modules/door-wake';
import { unpairWithCode } from '../lib/admin-code';
import { clock } from '../lib/clock';
import { appVersion } from '../lib/device';
import { codeReady, doorApi } from '../lib/door-api';
import type { DoorStatus } from '../lib/door-types';
import { INITIAL_WEB, allowNavigation, checkOutcome, doorPageUrl, forgetPageScript, parseDoorMessage, pageCacheMode, reloadWhenBack, retryDelay, tokenInjectionScript, webReducer } from '../lib/door-web';
import { isNight } from '../lib/night';
import { keepScreenOn, nextHoursStart, type RoomHours } from '../lib/screen-hours';
import { serverLabel } from '../lib/server-address';
import { alarmAtLocal, clockOffset, serverTime, wokenUntil as wokenUntilAt } from '../lib/server-clock';
import { loadHours, saveHours, type Session } from '../lib/session';
import { colors } from '../lib/theme';

/** How often the app checks the door API itself (still paired? the room's hours for night dimming). */
const CHECK_EVERY_MS = 60_000;
/** A tap (or the power button) outside the room's hours lights the screen this long. */
const WOKEN_MS = 60_000;
const KEEP_AWAKE_TAG = 'mico360-door';

const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That didn’t work. Please try again.');

/**
 * Door templates (owner 4 Dec 2026): after pairing, the door is the WEBSITE's door page (`<site>/door`) in a WebView,
 * so new templates arrive without a new APK. The token is handed over by an injected script, never in the address
 * (door-web.ts). The WebView stays on the paired site. Around it the app keeps:
 * - "Can't reach <site>. Trying again…" when the page can't load, checking again after 2, 4, 8 … s (at most a
 *   minute, at once when the network comes back) and reloading the page once the site answers;
 * - back to pairing when the screen was turned off ("mico-door:unpaired" from the page, or the app's own check of
 *   the door API every minute);
 * - the administrator's code: hold the top-left corner for 3 seconds → Unpair (or reload the page);
 * - night dimming outside the room's hours (a tap lights it for a minute); the Android back button does nothing;
 * - screen-on hours (5 Dec 2026): during the room's hours the screen is kept on; outside them the app lets Android
 *   switch it off (after the tablet's own screen timeout) and an alarm (modules/door-wake) switches it on again at
 *   the start of the next hours. The hours are kept on the tablet, so a restart with no network still knows them;
 * - offline start (5 Dec 2026): the website's door page shows its last schedule with "Offline · last synced …"
 *   (its service worker and saved copy); the WebView's own cache is the safety net for a site without a service
 *   worker, and a page loaded offline is loaded again once the site answers;
 * - rotation (5 Dec 2026): the app follows the tablet (plugins/with-rotation.js); the page lays itself out for
 *   portrait or landscape, and these screens fit both.
 */
export function DoorWebScreen({ session, onUnpaired }: { session: Session; onUnpaired(): void }) {
  const api = useMemo(() => doorApi({ apiBase: session.apiBase, token: session.token }), [session]);
  const script = useMemo(() => tokenInjectionScript({ token: session.token, origin: session.origin, appVersion: appVersion() }), [session]);
  const uri = doorPageUrl(session.origin);
  const site = serverLabel(session.origin);

  const [web, dispatch] = useReducer(webReducer, INITIAL_WEB);
  const phase = useRef(web.phase);
  phase.current = web.phase;
  const [status, setStatus] = useState<DoorStatus | null>(null);
  const [offset, setOffset] = useState(0);
  // 1.34.1 (review 7 Dec 2026, row 45): the latest difference for the AppState listener (set up once per check).
  const offsetRef = useRef(0);
  offsetRef.current = offset;
  const [tick, setTick] = useState(() => Date.now());
  const [wokenUntil, setWokenUntil] = useState(0);
  const [admin, setAdmin] = useState(false);
  const [code, setCode] = useState('');
  const [adminError, setAdminError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The hours kept from an earlier run (a restart with no network still knows them).
  const [keptRoom, setKeptRoom] = useState<RoomHours | null>(null);
  // Offline start: null until NetInfo has said whether there is a network as the page first loads.
  const [netDown, setNetDown] = useState<boolean | null>(null);
  const loadedOffline = useRef(false);
  // 1.34.1 (review 7 Dec 2026, row 44): the network as NetInfo last said (null until it has said anything).
  const netDownRef = useRef<boolean | null>(null);
  const webRef = useRef<WebView | null>(null);
  const { width } = useWindowDimensions();

  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const unpairedRef = useRef(onUnpaired);
  unpairedRef.current = onUnpaired;
  const left = useRef(false);
  const leave = useCallback(() => {
    if (left.current || !alive.current) return;
    left.current = true;
    doorWake.cancel();
    // Nothing of the room stays on the tablet: the page's token and last schedule go first.
    try {
      webRef.current?.injectJavaScript(forgetPageScript(session.origin));
    } catch {
      /* the page isn't there */
    }
    setTimeout(() => unpairedRef.current(), 400);
  }, [session.origin]);

  useEffect(() => {
    void loadHours().then((h) => {
      if (alive.current && h) setKeptRoom(h);
    });
    void NetInfo.fetch()
      .then((n) => {
        // The listener may have answered first (and newer): it wins.
        if (netDownRef.current === null) netDownRef.current = n.isConnected === false;
        if (alive.current) setNetDown((d) => (d === null ? n.isConnected === false : d));
      })
      .catch(() => alive.current && setNetDown((d) => (d === null ? false : d)));
    // NetInfo never answering must not keep the door blank.
    const t = setTimeout(() => alive.current && setNetDown((d) => (d === null ? false : d)), 1500);
    return () => clearTimeout(t);
  }, []);

  /** The app's own check of the door API with the token. */
  const check = useCallback(async () => {
    let err: unknown = null;
    try {
      const s = await api.status();
      if (alive.current && s) {
        setStatus(s);
        setOffset(clockOffset(s));
        const room: RoomHours = { timeZone: s.room.timeZone, ...(s.hours ? { hours: s.hours } : {}) };
        setKeptRoom((k) => {
          if (JSON.stringify(k) !== JSON.stringify(room)) void saveHours(room);
          return room;
        });
      }
    } catch (e) {
      err = e;
    }
    const out = checkOutcome(err);
    if (out === 'unpaired') leave();
    return out;
  }, [api, leave]);

  // Every minute (and when the app comes back to the front): still paired? The room's hours for night dimming.
  useEffect(() => {
    void check();
    const t = setInterval(() => void check(), CHECK_EVERY_MS);
    const app = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      // Someone switched the screen on (or the alarm did): it stays lit at least a minute.
      // 1.34.1 (review 7 Dec 2026, row 45): in server time, like the time it is compared with.
      setWokenUntil(wokenUntilAt(offsetRef.current, WOKEN_MS));
      setTick(Date.now());
      void check();
    });
    return () => {
      clearInterval(t);
      app.remove();
    };
  }, [check]);

  // Can't reach the site: check again after 2, 4, 8 … s; reload the page once it answers.
  const retry = useCallback(async () => {
    const out = await check();
    if (!alive.current || phase.current !== 'offline') return;
    if (out === 'ok') dispatch({ type: 'reachable' });
    else if (out === 'unreachable') dispatch({ type: 'checkFailed' });
  }, [check]);
  useEffect(() => {
    if (web.phase !== 'offline') return;
    const t = setTimeout(() => void retry(), retryDelay(web.attempt));
    return () => clearTimeout(t);
  }, [web.phase, web.attempt, retry]);
  // The network is back: try at once. A page that was loaded offline is loaded again once the site answers.
  useEffect(
    () =>
      NetInfo.addEventListener((s) => {
        netDownRef.current = s.isConnected === false;
        // 1.34.1 (review 7 Dec 2026, row 44): the state follows too, so the WebView's cache mode is redone now —
        // not stuck on the start's "offline" (an old cached page after a website release).
        if (alive.current) setNetDown(s.isConnected === false);
        if (s.isConnected === false) return;
        if (phase.current === 'offline') void retry();
        else if (loadedOffline.current)
          void check().then((out) => {
            if (alive.current && reloadWhenBack({ loadedOffline: loadedOffline.current, phase: phase.current, check: out })) {
              loadedOffline.current = false;
              dispatch({ type: 'reload' });
            }
          });
      }),
    [retry, check],
  );

  // The clock for night dimming.
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  // Kiosk: Android's back button never leaves the door (it closes the administrator's box when open).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setAdmin(false);
      return true;
    });
    return () => sub.remove();
  }, []);

  const onShouldStart = useCallback((r: ShouldStartLoadRequest) => allowNavigation(r.url, session.origin), [session.origin]);
  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      const m = parseDoorMessage(e.nativeEvent.data, e.nativeEvent.url, session.origin);
      if (m?.type !== 'unpaired') return;
      // The page dropped its token: the server decides. Turned off → pairing; still paired → load the page again
      // (the token is handed over again); unreachable → the page shows its own state, the minute check goes on.
      void check().then((out) => {
        if (out === 'ok' && alive.current) dispatch({ type: 'reload' });
      });
    },
    [check, session.origin],
  );

  function openAdmin() {
    setCode('');
    setAdminError(null);
    setAdmin(true);
  }
  async function confirmUnpair() {
    setBusy(true);
    setAdminError(null);
    try {
      await unpairWithCode(api, code, leave);
    } catch (err) {
      if (alive.current) setAdminError(errorText(err));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  const now = serverTime(offset, tick);
  const room: RoomHours | null = status ? { timeZone: status.room.timeZone, ...(status.hours ? { hours: status.hours } : {}) } : keptRoom;
  const night = !!room && isNight(now, room.timeZone, room.hours);
  const dim = night && now.getTime() > wokenUntil && !admin && web.phase !== 'loading';
  // Screen-on hours: kept on during the room's hours (and a minute after a tap); outside them Android may switch it off.
  const awake = keepScreenOn({ now, room, wokenUntil, adminOpen: admin });
  useEffect(() => {
    if (awake) void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    else void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
  }, [awake]);
  useEffect(() => () => void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined), []);
  // The alarm that switches the screen on at the start of the next hours (worked out again when the hours or
  // day/night change).
  const roomKey = room ? JSON.stringify(room) : '';
  const nextStart = useMemo(() => (room ? nextHoursStart(now, room) : null), [roomKey, night]); // eslint-disable-line react-hooks/exhaustive-deps
  const nextStartMs = nextStart?.getTime() ?? 0;
  // 1.34.1 (review 7 Dec 2026, row 45): the start is in server time, the alarm rings by the tablet's clock — set it
  // at start − difference (set again when the difference moves by a minute or more, not on every small change).
  const offsetMinutes = Math.round(offset / 60_000);
  useEffect(() => {
    if (nextStartMs) void doorWake.schedule(alarmAtLocal(nextStartMs, offsetRef.current));
    else if (roomKey) doorWake.cancel();
  }, [nextStartMs, roomKey, offsetMinutes]);
  const label = status?.room.label ?? '';

  return (
    <View style={styles.fill}>
      {netDown === null ? null : (
      <WebView
        key={web.reloadKey}
        ref={webRef}
        source={{ uri }}
        style={styles.fill}
        // Our own filter decides (an address outside the whitelist would be handed to Android to open elsewhere).
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={onShouldStart}
        setSupportMultipleWindows={false}
        injectedJavaScriptBeforeContentLoaded={script}
        injectedJavaScriptBeforeContentLoadedForMainFrameOnly
        injectedJavaScript={script}
        injectedJavaScriptForMainFrameOnly
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled
        // Offline start: the WebView's own copy only when there is no network as it loads (the safety net).
        cacheMode={pageCacheMode(netDownRef.current, netDown)}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        mixedContentMode="never"
        mediaPlaybackRequiresUserAction
        geolocationEnabled={false}
        thirdPartyCookiesEnabled={false}
        saveFormDataDisabled
        allowsBackForwardNavigationGestures={false}
        overScrollMode="never"
        textZoom={100}
        onLoadStart={() => dispatch({ type: 'loadStart' })}
        // onLoad only fires for a page that loaded (a failed load fires onError instead).
        onLoad={() => {
          loadedOffline.current = netDownRef.current ?? netDown ?? false;
          dispatch({ type: 'loadEnd' });
        }}
        onError={() => dispatch({ type: 'loadFailed' })}
        onHttpError={(e) => {
          if (e.nativeEvent.statusCode >= 500 && e.nativeEvent.url.split('?')[0] === uri) dispatch({ type: 'loadFailed' });
        }}
        onRenderProcessGone={() => dispatch({ type: 'reload' })}
      />
      )}

      {web.phase === 'loading' ? (
        <View style={[StyleSheet.absoluteFill, styles.center, styles.ground]} pointerEvents="none">
          <ActivityIndicator size="large" color={colors.brand} />
          <Text style={styles.muted}>Loading the room…</Text>
        </View>
      ) : null}

      {web.phase === 'offline' ? (
        <View style={[StyleSheet.absoluteFill, styles.center, styles.ground]} accessibilityRole="alert">
          <ActivityIndicator size="large" color={colors.brand} />
          <Text style={styles.offlineTitle}>Can’t reach {site}. Trying again…</Text>
          <Text style={styles.muted}>Check the tablet’s Wi-Fi. The room comes back by itself when the site answers.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Try now" onPress={() => void retry()} style={styles.button}>
            <Text style={styles.buttonText}>Try now</Text>
          </Pressable>
        </View>
      ) : null}

      {dim ? (
        <Pressable style={[StyleSheet.absoluteFill, styles.night]} onPress={() => setWokenUntil(wokenUntilAt(offset, WOKEN_MS))} accessibilityLabel="Screen dimmed. Tap to light it up.">
          <Text style={[styles.nightText, { fontSize: Math.min(72, Math.round(width / 6)) }]}>{clock(now, room!.timeZone)}</Text>
          {label ? <Text style={styles.nightSub}>{label}</Text> : null}
        </Pressable>
      ) : null}

      {/* The administrator's corner: hold 3 seconds (over the page's logo, top left — works offline and dimmed too). */}
      <Pressable style={styles.corner} delayLongPress={3000} onLongPress={openAdmin} accessibilityLabel="Administrator: hold for 3 seconds" />

      {admin ? (
        <View style={[StyleSheet.absoluteFill, styles.scrim]}>
          <ScrollView style={styles.scrollFill} contentContainerStyle={styles.scrimInner} keyboardShouldPersistTaps="handled">
          <View style={styles.dialog} accessibilityViewIsModal>
            <Text style={styles.dialogTitle}>Administrator</Text>
            <Text style={styles.muted}>To unpair this screen type an administrator’s code for it (Admin › Manage rooms → Door screens → New code). It then stops showing this room.</Text>
            <TextInput
              value={code}
              onChangeText={(t) => setCode(t.toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="ABCD-1234"
              accessibilityLabel="Administrator’s code"
              style={styles.codeInput}
            />
            {adminError ? <Text style={styles.dialogError}>{adminError}</Text> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Unpair"
              disabled={busy || !codeReady(code)}
              onPress={() => void confirmUnpair()}
              style={[styles.dialogButton, (busy || !codeReady(code)) && styles.disabled]}
            >
              {busy ? <ActivityIndicator color={colors.danger} /> : <Text style={[styles.dialogButtonText, { color: colors.danger }]}>Unpair</Text>}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reload the page"
              onPress={() => {
                setAdmin(false);
                dispatch({ type: 'reload' });
              }}
              style={styles.dialogButton}
            >
              <Text style={styles.dialogButtonText}>Reload the page</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={() => setAdmin(false)} style={styles.dialogButton}>
              <Text style={styles.dialogButtonText}>Cancel</Text>
            </Pressable>
          </View>
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.ground },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  ground: { backgroundColor: colors.ground },
  muted: { fontSize: 16, color: colors.ink2, textAlign: 'center', maxWidth: 520 },
  offlineTitle: { fontSize: 26, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  button: { minHeight: 52, minWidth: 160, borderRadius: 12, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, marginTop: 8 },
  buttonText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  night: { backgroundColor: 'rgba(0,0,0,0.88)', alignItems: 'center', justifyContent: 'center', gap: 8 },
  nightText: { color: 'rgba(255,255,255,0.75)', fontSize: 72, fontWeight: '300' },
  nightSub: { color: 'rgba(255,255,255,0.55)', fontSize: 22, textAlign: 'center', paddingHorizontal: 16 },
  corner: { position: 'absolute', top: 0, left: 0, width: 88, height: 88 },
  scrim: { backgroundColor: colors.scrim },
  scrollFill: { flex: 1 },
  scrimInner: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, backgroundColor: colors.surface, borderRadius: 16, padding: 24, gap: 10 },
  dialogTitle: { fontSize: 24, fontWeight: '700', color: colors.ink },
  codeInput: { minHeight: 56, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, fontSize: 24, letterSpacing: 4, color: colors.ink },
  dialogError: { backgroundColor: colors.dangerSoft, color: colors.danger, borderRadius: 10, padding: 10, fontSize: 15 },
  dialogButton: { minHeight: 52, borderRadius: 12, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  dialogButtonText: { fontSize: 18, fontWeight: '600', color: colors.ink },
  disabled: { opacity: 0.5 },
});
