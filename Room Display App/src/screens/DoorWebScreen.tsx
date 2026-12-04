import NetInfo from '@react-native-community/netinfo';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { unpairWithCode } from '../lib/admin-code';
import { clock } from '../lib/clock';
import { appVersion } from '../lib/device';
import { codeReady, doorApi } from '../lib/door-api';
import type { DoorStatus } from '../lib/door-types';
import { INITIAL_WEB, allowNavigation, checkOutcome, doorPageUrl, parseDoorMessage, retryDelay, tokenInjectionScript, webReducer } from '../lib/door-web';
import { isNight } from '../lib/night';
import { serverLabel } from '../lib/server-address';
import { clockOffset, serverTime } from '../lib/server-clock';
import type { Session } from '../lib/session';
import { colors } from '../lib/theme';

/** How often the app checks the door API itself (still paired? the room's hours for night dimming). */
const CHECK_EVERY_MS = 60_000;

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
 * - night dimming outside the room's hours (a tap lights it for a minute); the Android back button does nothing.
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
  const [tick, setTick] = useState(() => Date.now());
  const [wokenUntil, setWokenUntil] = useState(0);
  const [admin, setAdmin] = useState(false);
  const [code, setCode] = useState('');
  const [adminError, setAdminError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    unpairedRef.current();
  }, []);

  /** The app's own check of the door API with the token. */
  const check = useCallback(async () => {
    let err: unknown = null;
    try {
      const s = await api.status();
      if (alive.current && s) {
        setStatus(s);
        setOffset(clockOffset(s));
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
      if (st === 'active') void check();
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
  // The network is back: try at once.
  useEffect(
    () =>
      NetInfo.addEventListener((s) => {
        if (s.isConnected !== false && phase.current === 'offline') void retry();
      }),
    [retry],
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
  const dim = !!status && isNight(now, status.room.timeZone, status.hours) && now.getTime() > wokenUntil && !admin && web.phase === 'shown';

  return (
    <View style={styles.fill}>
      <WebView
        key={web.reloadKey}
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
        cacheMode="LOAD_DEFAULT"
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
        onLoad={() => dispatch({ type: 'loadEnd' })}
        onError={() => dispatch({ type: 'loadFailed' })}
        onHttpError={(e) => {
          if (e.nativeEvent.statusCode >= 500 && e.nativeEvent.url.split('?')[0] === uri) dispatch({ type: 'loadFailed' });
        }}
        onRenderProcessGone={() => dispatch({ type: 'reload' })}
      />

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
        <Pressable style={[StyleSheet.absoluteFill, styles.night]} onPress={() => setWokenUntil(serverTime(offset).getTime() + 60_000)} accessibilityLabel="Screen dimmed. Tap to light it up.">
          <Text style={styles.nightText}>{clock(now, status.room.timeZone)}</Text>
          <Text style={styles.nightSub}>{status.room.label}</Text>
        </Pressable>
      ) : null}

      {/* The administrator's corner: hold 3 seconds (over the page's logo, top left — works offline and dimmed too). */}
      <Pressable style={styles.corner} delayLongPress={3000} onLongPress={openAdmin} accessibilityLabel="Administrator: hold for 3 seconds" />

      {admin ? (
        <View style={[StyleSheet.absoluteFill, styles.scrim]}>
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
  nightSub: { color: 'rgba(255,255,255,0.55)', fontSize: 22 },
  corner: { position: 'absolute', top: 0, left: 0, width: 88, height: 88 },
  scrim: { backgroundColor: colors.scrim, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, backgroundColor: colors.surface, borderRadius: 16, padding: 24, gap: 10 },
  dialogTitle: { fontSize: 24, fontWeight: '700', color: colors.ink },
  codeInput: { minHeight: 56, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, fontSize: 24, letterSpacing: 4, color: colors.ink },
  dialogError: { backgroundColor: colors.dangerSoft, color: colors.danger, borderRadius: 10, padding: 10, fontSize: 15 },
  dialogButton: { minHeight: 52, borderRadius: 12, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  dialogButtonText: { fontSize: 18, fontWeight: '600', color: colors.ink },
  disabled: { opacity: 0.5 },
});
