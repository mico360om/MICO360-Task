import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { kioskLock } from '../../modules/kiosk-lock';
import { leaveKioskAtPairedServer } from '../lib/admin-code';
import { appVersion } from '../lib/device';
import { codeReady, pair } from '../lib/door-api';
import { DEFAULT_SERVER, parseServer } from '../lib/server-address';
import { lastServer, type Session } from '../lib/session';
import { colors } from '../lib/theme';

/**
 * Pair the tablet once with the code from Admin › Manage rooms → Door screens (it lasts 15 minutes). The "Server"
 * field defaults to task.mico360.com; a local or office server can be typed instead. On a locked kiosk tablet an
 * administrator's code can also unlock it for good ("Leave kiosk mode").
 */
export function PairScreen({ initialServer, onPaired }: { initialServer: string | null; onPaired(s: Session): void }) {
  const [server, setServer] = useState(initialServer ?? DEFAULT_SERVER);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const owner = kioskLock.isDeviceOwner();

  async function checkCode(): Promise<Session | null> {
    const s = parseServer(server);
    if (!s.ok) {
      setError(s.error);
      return null;
    }
    const r = await pair({ apiBase: s.apiBase }, code, appVersion());
    return { origin: s.origin, apiBase: s.apiBase, token: r.token };
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const s = await checkCode();
      if (s) onPaired(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That code didn’t work.');
    } finally {
      setBusy(false);
    }
  }

  /** Only with a fresh administrator's code: stop the kiosk lock and stop being the device owner. */
  async function leaveKiosk() {
    setBusy(true);
    setError(null);
    try {
      // The code is only checked (never pairs this tablet, so no screen is left "paired" and then reported offline).
      // 1.34.1 (review 7 Dec 2026, row 6): asked of the server the tablet was paired with (or the built-in one) — the
      // Server field above only says where to pair, so a typed address can't say yes for the kiosk lock.
      await leaveKioskAtPairedServer({ stored: await lastServer() }, code, () => kioskLock.leave());
      setNote('Kiosk mode is off. This tablet is a normal Android tablet again. Pair it again whenever you like.');
      setCode('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That code didn’t work.');
    } finally {
      setBusy(false);
    }
  }

  const ready = codeReady(code) && !busy;
  // Portrait or landscape (5 Dec 2026): the card scrolls when the keyboard leaves too little room (a 7" tablet on its side).
  return (
    // The window itself resizes for the keyboard (Android adjustResize); the scroll keeps the button reachable.
    <ScrollView style={styles.fill} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <Text style={styles.title} accessibilityRole="header">
          Set up this door screen
        </Text>
        <Text style={styles.help}>An administrator adds the screen in Admin › Manage rooms → Door screens and gives you a code. It lasts 15 minutes.</Text>
        <Text style={styles.label}>Server</Text>
        <TextInput
          value={server}
          onChangeText={setServer}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Server"
          style={styles.input}
        />
        <Text style={styles.label}>Pairing code</Text>
        <TextInput
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase())}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="ABCD-1234"
          accessibilityLabel="Pairing code"
          style={[styles.input, styles.code]}
          onSubmitEditing={() => (ready ? void submit() : undefined)}
        />
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {note ? <Text style={styles.note}>{note}</Text> : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Pair this screen" disabled={!ready} onPress={() => void submit()} style={[styles.button, !ready && styles.disabled]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Pair this screen</Text>}
        </Pressable>
        {owner ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Leave kiosk mode" disabled={!ready} onPress={() => void leaveKiosk()} style={[styles.link, !ready && styles.disabled]}>
            <Text style={styles.linkText}>Leave kiosk mode (needs an administrator’s code)</Text>
          </Pressable>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.ground },
  page: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: { width: '100%', maxWidth: 480, backgroundColor: colors.surface, borderRadius: 16, padding: 24, borderWidth: 1, borderColor: colors.line, gap: 8 },
  title: { fontSize: 26, fontWeight: '700', color: colors.ink },
  help: { fontSize: 15, color: colors.ink2, marginBottom: 8 },
  label: { fontSize: 15, fontWeight: '600', color: colors.ink, marginTop: 4 },
  input: { minHeight: 52, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, fontSize: 18, color: colors.ink },
  code: { fontSize: 24, letterSpacing: 4 },
  error: { backgroundColor: colors.dangerSoft, color: colors.danger, borderRadius: 10, padding: 10, fontSize: 15 },
  note: { backgroundColor: colors.successSoft, color: colors.success, borderRadius: 10, padding: 10, fontSize: 15 },
  button: { minHeight: 54, borderRadius: 12, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  buttonText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  linkText: { color: colors.ink2, fontSize: 14, textDecorationLine: 'underline' },
});
