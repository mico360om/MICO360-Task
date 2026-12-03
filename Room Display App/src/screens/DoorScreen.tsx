import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { unpairWithCode } from '../lib/admin-code';
import { codeReady, type DoorPersonPin } from '../lib/door-api';
import { type DoorButton, asksForPin, backPress, doorButtons, doorView, pinReady } from '../lib/door-view';
import type { DoorPerson, DoorStatus } from '../lib/door-types';
import { isNight } from '../lib/night';
import { qrPath } from '../lib/qr';
import { serverTime } from '../lib/server-clock';
import type { Session } from '../lib/session';
import { colors } from '../lib/theme';
import { useDoor } from '../lib/use-door';

/**
 * The door screen (landscape): the room's state big in its colour, the meeting in it now, the rest of today and the
 * buttons the room has turned on — each asks who is at the door the room's way (tap your name from the booking's
 * people, then your PIN; a QR code for a signed-in phone; or nobody — Book now never needs a PIN, owner change 3 Dec). Offline: the last known day with "Reconnecting…", buttons waiting (never queued). Long-press
 * the room's name for 3 seconds to unpair (with an administrator's code for this screen). Dimmed outside the room's hours (a tap lights it for a minute).
 */
const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That didn’t work. Please try again.');

export function DoorScreen({ session, onUnpaired }: { session: Session; onUnpaired(): void }) {
  const { status, setStatus, offset, online, banner, reload, api } = useDoor(session, onUnpaired);
  if (!status) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: colors.ground }]}>
        <ActivityIndicator size="large" color={colors.brand} />
        <Text style={styles.loading}>{banner === 'Reconnecting…' ? 'Reconnecting…' : 'Loading the room…'}</Text>
      </View>
    );
  }
  return <Door status={status} offset={offset} online={online} banner={banner} api={api} onStatus={setStatus} reload={reload} onUnpair={onUnpaired} />;
}

type Api = ReturnType<typeof useDoor>['api'];

function Door({ status, offset, online, banner, api, onStatus, reload, onUnpair }: { status: DoorStatus; offset: number; online: boolean; banner: string | null; api: Api; onStatus(s: DoorStatus): void; reload(): Promise<void>; onUnpair(): void }) {
  // The tablet's clock ticks; what is shown is the server's time (the tablet's clock corrected by the last status).
  const [tick, setTick] = useState(() => Date.now());
  const now = serverTime(offset, tick);
  const [asking, setAsking] = useState<DoorButton | null>(null);
  const [pin, setPin] = useState('');
  const [who, setWho] = useState<DoorPerson | null>(null);
  const [qr, setQr] = useState<{ token: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [wokenUntil, setWokenUntil] = useState(0);
  const [unpairing, setUnpairing] = useState(false);
  const [unpairCode, setUnpairCode] = useState('');
  const [unpairError, setUnpairError] = useState<string | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => () => {
    if (messageTimer.current) clearTimeout(messageTimer.current);
  }, []);
  // Going offline closes an open PIN/QR dialog: nothing is kept to send later.
  useEffect(() => {
    if (!online) {
      setAsking(null);
      setPin('');
      setWho(null);
      setQr(null);
    }
  }, [online]);

  const say = (text: string, ok: boolean) => {
    setMessage({ text, ok });
    if (messageTimer.current) clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setMessage(null), 8000);
  };
  const close = () => {
    setAsking(null);
    setPin('');
    setWho(null);
    setQr(null);
  };

  async function run(b: DoorButton, person: DoorPersonPin) {
    if (!online) return;
    setBusy(true);
    try {
      const r = await api.act(b.action, b.minutes, person);
      onStatus(r.status);
      close();
      say(r.message, true);
    } catch (err) {
      setPin('');
      say(errorText(err), false);
      if (status.door.identify !== 'PIN') close();
    } finally {
      setBusy(false);
    }
  }

  async function start(b: DoorButton) {
    if (!online || busy || !b.enabled) return;
    setMessage(null);
    if (asksForPin(status.door.identify, b.action)) return setAsking(b);
    if (status.door.identify !== 'QR') return run(b, null);
    setBusy(true);
    try {
      const code = await api.qr(b.action, b.minutes);
      setAsking(b);
      setQr({ token: code.token, url: code.url });
    } catch (err) {
      say(errorText(err), false);
    } finally {
      setBusy(false);
    }
  }

  // QR: wait for the phone (asked every 2 seconds; the code lasts 2 minutes).
  useEffect(() => {
    if (!qr) return;
    let stop = false;
    const t = setInterval(async () => {
      try {
        const s = await api.qrState(qr.token);
        if (stop) return;
        if (s.done) {
          close();
          say(s.result ?? 'Done.', true);
          void reload();
        } else if (s.expired) {
          close();
          say('The code ran out. Tap the button again.', false);
        }
      } catch {
        /* offline for a moment: try again */
      }
    }, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [qr, api, reload]);

  // QA 1.28 #5: Android's back button closes the open dialog (and does nothing else while one is open).
  const isAsking = !!asking;
  useEffect(() => {
    if (!isAsking && !unpairing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const what = backPress({ asking: isAsking, unpairing });
      if (what === 'CLOSE_ASK') close();
      else if (what === 'CLOSE_UNPAIR') setUnpairing(false);
      return what !== null;
    });
    return () => sub.remove();
  }, [isAsking, unpairing]);

  const v = doorView(status, now);
  const buttons = doorButtons(status, { online, busy });
  const dim = isNight(now, status.room.timeZone, status.hours) && now.getTime() > wokenUntil && !asking && !unpairing;

  function askUnpair() {
    setUnpairCode('');
    setUnpairError(null);
    setUnpairing(true);
  }
  async function confirmUnpair() {
    setBusy(true);
    setUnpairError(null);
    try {
      await unpairWithCode(api, unpairCode, onUnpair);
    } catch (err) {
      setUnpairError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.fill, styles.row]} accessibilityLabel={`Door screen, ${v.stateWord}`}>
      <View style={[styles.statusPanel, { backgroundColor: v.colour }]}>
        {v.dark ? <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.25)' }]} /> : null}
        <Pressable delayLongPress={3000} onLongPress={askUnpair} accessibilityLabel={`${status.room.label}. Hold for 3 seconds to unpair.`}>
          <Text style={styles.roomName}>{status.room.label}</Text>
          <Text style={styles.subtitle}>{v.subtitle}</Text>
        </Pressable>
        <View>
          <Text style={styles.stateWord} accessibilityRole="header" accessibilityLiveRegion="polite">
            {v.stateWord}
          </Text>
          {v.headline ? (
            <View style={{ marginTop: 16, gap: 4 }}>
              <Text style={styles.headline}>{v.headline}</Text>
              <Text style={styles.detail}>{v.detail}</Text>
              <Text style={styles.detail}>{v.timeLeft}</Text>
            </View>
          ) : (
            <Text style={[styles.detail, { marginTop: 16, fontSize: 22 }]}>{v.detail}</Text>
          )}
        </View>
        {banner ? (
          <View style={styles.pill} accessibilityRole="alert">
            <View style={styles.dot} />
            <Text style={styles.pillText}>{banner}</Text>
          </View>
        ) : (
          <View style={{ height: 36 }} />
        )}
      </View>

      <View style={styles.todayPanel}>
        <Text style={styles.todayTitle} accessibilityRole="header">
          Rest of today
        </Text>
        {v.later.length ? (
          <ScrollView style={{ flex: 1 }}>
            {v.later.map((b) => (
              <View key={b.id} style={styles.laterRow}>
                <Text style={styles.laterTitle} numberOfLines={2}>
                  {b.title}
                </Text>
                <Text style={styles.laterWhen}>{b.when}</Text>
              </View>
            ))}
          </ScrollView>
        ) : (
          <Text style={[styles.muted, { flex: 1 }]}>Nothing else booked today.</Text>
        )}
        {message && !asking ? (
          <Text accessibilityRole="alert" style={[styles.message, message.ok ? styles.ok : styles.bad]}>
            {message.text}
          </Text>
        ) : null}
        {buttons.length ? (
          <View style={styles.buttons}>
            {buttons.map((b) => (
              <Pressable
                key={b.key}
                accessibilityRole="button"
                accessibilityLabel={b.label}
                accessibilityState={{ disabled: !b.enabled }}
                disabled={!b.enabled}
                onPress={() => void start(b)}
                style={({ pressed }) => [styles.action, !b.enabled && styles.disabled, pressed && { backgroundColor: colors.ground }]}
              >
                <Text style={styles.actionText}>{b.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      {asking ? (
        <View style={[StyleSheet.absoluteFill, styles.scrim]}>
          <View style={styles.dialog} accessibilityViewIsModal>
            <Text style={styles.dialogTitle}>{asking.label}</Text>
            {qr ? (
              <QrBlock url={qr.url} />
            ) : !who ? (
              <NameList people={asking.people} onPick={setWho} />
            ) : (
              <PinPad
                name={who.name}
                pin={pin}
                busy={busy}
                onChange={setPin}
                onOk={() => void run(asking, { userId: who.id, pin })}
                onNotMe={asking.people.length > 1 ? () => { setWho(null); setPin(''); } : undefined}
              />
            )}
            {message && !message.ok ? <Text style={styles.dialogError}>{message.text}</Text> : null}
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={close} style={styles.cancel}>
              <Text style={styles.actionText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {unpairing ? (
        <View style={[StyleSheet.absoluteFill, styles.scrim]}>
          <View style={styles.dialog} accessibilityViewIsModal>
            <Text style={styles.dialogTitle}>Unpair this screen?</Text>
            <Text style={styles.muted}>It stops showing this room. An administrator’s code for this screen is needed (Admin › Manage rooms → Door screens → New code).</Text>
            <TextInput
              value={unpairCode}
              onChangeText={(t) => setUnpairCode(t.toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="ABCD-1234"
              accessibilityLabel="Administrator’s code"
              style={styles.codeInput}
            />
            {unpairError ? <Text style={styles.dialogError}>{unpairError}</Text> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Unpair"
              disabled={busy || !online || !codeReady(unpairCode)}
              onPress={() => void confirmUnpair()}
              style={[styles.cancel, (busy || !online || !codeReady(unpairCode)) && styles.disabled]}
            >
              <Text style={[styles.actionText, { color: colors.danger }]}>Unpair</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={() => setUnpairing(false)} style={styles.cancel}>
              <Text style={styles.actionText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {dim ? (
        <Pressable style={[StyleSheet.absoluteFill, styles.night]} onPress={() => setWokenUntil(serverTime(offset).getTime() + 60_000)} accessibilityLabel="Screen dimmed. Tap to light it up.">
          <Text style={styles.nightText}>{v.timeNow}</Text>
          <Text style={styles.nightSub}>
            {status.room.label} · {v.stateWord}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Step 1 in a PIN room: tap your name from the booking's people. */
function NameList({ people, onPick }: { people: DoorPerson[]; onPick(p: DoorPerson): void }) {
  if (!people.length) return <Text style={styles.muted}>No one from this booking can do this here. Use the Rooms page on the website instead.</Text>;
  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.actionText}>Who are you?</Text>
      <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ gap: 8 }}>
        {people.map((p) => (
          <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={p.name} onPress={() => onPick(p)} style={({ pressed }) => [styles.cancel, pressed && { backgroundColor: colors.ground }]}>
            <Text style={styles.actionText}>{p.name}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/** Step 2: their PIN (4 to 6 digits, everyone starts with 1234), then OK. */
function PinPad({ name, pin, busy, onChange, onOk, onNotMe }: { name: string; pin: string; busy: boolean; onChange(p: string): void; onOk(): void; onNotMe?: () => void }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];
  const ready = pinReady(pin) && !busy;
  return (
    <View style={{ gap: 12 }}>
      <Text style={styles.muted}>{name}, enter your room PIN. (It starts as 1234 — change it on the Rooms page.)</Text>
      <View style={styles.dots} accessibilityLabel={`${pin.length} digits`}>
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
          <View key={i} style={[styles.pinDot, { backgroundColor: i < pin.length ? colors.ink : colors.line }]} />
        ))}
      </View>
      <View style={styles.pad}>
        {keys.map((k) => (
          <Pressable
            key={k}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={k === 'clear' ? 'Clear' : k === 'back' ? 'Delete a digit' : `Digit ${k}`}
            onPress={() => {
              if (k === 'clear') return onChange('');
              if (k === 'back') return onChange(pin.slice(0, -1));
              onChange((pin + k).slice(0, 6));
            }}
            style={({ pressed }) => [styles.key, pressed && { backgroundColor: colors.ground }, busy && styles.disabled]}
          >
            <Text style={styles.keyText}>{k === 'clear' ? 'Clear' : k === 'back' ? '⌫' : k}</Text>
          </Pressable>
        ))}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="OK" disabled={!ready} onPress={onOk} style={[styles.okButton, !ready && styles.disabled]}>
        <Text style={[styles.actionText, { color: colors.surface }]}>OK</Text>
      </Pressable>
      {onNotMe ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Not ${name}?`} onPress={onNotMe}>
          <Text style={[styles.muted, { textAlign: 'center', textDecorationLine: 'underline' }]}>Not {name}?</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function QrBlock({ url }: { url: string }) {
  const q = qrPath(url);
  return (
    <View style={{ alignItems: 'center', gap: 10 }}>
      {q ? (
        <View style={{ backgroundColor: '#fff', padding: 8, borderRadius: 12 }} accessibilityLabel="QR code to confirm on your phone">
          <Svg width={240} height={240} viewBox={`0 0 ${q.side} ${q.side}`}>
            <Rect width={q.side} height={q.side} fill="#fff" />
            <Path d={q.d} fill="#000" />
          </Svg>
        </View>
      ) : null}
      <Text style={[styles.muted, { textAlign: 'center' }]}>Scan with your phone (signed in to MICO360 Tasks) and confirm.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  row: { flexDirection: 'row', backgroundColor: colors.surface },
  loading: { fontSize: 18, color: colors.ink2 },
  statusPanel: { width: '46%', padding: 40, justifyContent: 'space-between', overflow: 'hidden' },
  roomName: { color: '#fff', fontSize: 22, fontWeight: '600', opacity: 0.95 },
  subtitle: { color: '#fff', fontSize: 16, opacity: 0.85, marginTop: 2 },
  stateWord: { color: '#fff', fontSize: 76, fontWeight: '800', lineHeight: 84 },
  headline: { color: '#fff', fontSize: 30, fontWeight: '700' },
  detail: { color: '#fff', fontSize: 18, opacity: 0.92 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#fff' },
  pillText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  todayPanel: { flex: 1, padding: 32, gap: 14 },
  todayTitle: { fontSize: 24, fontWeight: '700', color: colors.ink },
  laterRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  laterTitle: { flex: 1, fontSize: 18, fontWeight: '600', color: colors.ink },
  laterWhen: { fontSize: 18, color: colors.ink2 },
  muted: { fontSize: 17, color: colors.ink2 },
  message: { borderRadius: 10, padding: 12, fontSize: 18, fontWeight: '600' },
  ok: { backgroundColor: colors.successSoft, color: colors.success },
  bad: { backgroundColor: colors.dangerSoft, color: colors.danger },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { flexGrow: 1, minWidth: 140, minHeight: 64, borderRadius: 14, borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, backgroundColor: colors.surface },
  actionText: { fontSize: 20, fontWeight: '700', color: colors.ink },
  disabled: { opacity: 0.45 },
  scrim: { backgroundColor: colors.scrim, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: 380, maxWidth: '100%', backgroundColor: colors.surface, borderRadius: 18, padding: 22, gap: 14 },
  dialogTitle: { fontSize: 24, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  dialogError: { color: colors.danger, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  pinDot: { width: 16, height: 16, borderRadius: 8 },
  pad: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' },
  key: { width: '31%', minHeight: 58, borderRadius: 12, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  keyText: { fontSize: 24, fontWeight: '600', color: colors.ink },
  codeInput: { minHeight: 56, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, fontSize: 24, letterSpacing: 4, color: colors.ink },
  okButton: { minHeight: 58, borderRadius: 12, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  cancel: { minHeight: 54, borderRadius: 12, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  night: { backgroundColor: 'rgba(0,0,0,0.88)', alignItems: 'center', justifyContent: 'center' },
  nightText: { color: 'rgba(255,255,255,0.75)', fontSize: 64, fontWeight: '300' },
  nightSub: { color: 'rgba(255,255,255,0.55)', fontSize: 20, marginTop: 8 },
});
