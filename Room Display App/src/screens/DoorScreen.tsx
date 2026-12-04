import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { unpairWithCode } from '../lib/admin-code';
import { codeReady, type DoorPersonPin } from '../lib/door-api';
import { type DoorButton, asksForPin, backPress, doorButtons, doorView, pinReady } from '../lib/door-view';
import { type AgendaRow, type StateLook, agendaOf, countdownOf, doorDate, doorPlan, filterPeople, initialsColour, initialsOf, logoSource, progressOf, roomSubtitle, timeRange, timelineOf } from '../lib/door-layout';
import type { DoorBooking, DoorCompany, DoorPerson, DoorStaff, DoorStatus } from '../lib/door-types';
import { isNight } from '../lib/night';
import { qrPath } from '../lib/qr';
import { serverTime } from '../lib/server-clock';
import type { Session } from '../lib/session';
import { colors } from '../lib/theme';
import { useDoor } from '../lib/use-door';

/**
 * Door design (4 Dec 2026, the same as the website's door screen): a white top bar (MICO360 logo, the room, its
 * building and seats, a big clock and the date), a big rounded panel in the state's colour (Free green, Starting
 * soon amber, In use the MICO360 red — never the room's own colour) with the booking, who booked it and their
 * company's logo (initials without one; nothing for a private booking) and a bar of the time used; on the right the
 * mini timeline of today, Next up, the rest of today and the buttons. A booking made at the door: "Who are you?"
 * lists every staff member who may book the room (type to narrow it). Portrait or a small screen: one column.
 *
 * Before: the room's state big in its colour, the meeting in it now, the rest of today and the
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
  return <Door origin={session.origin} status={status} offset={offset} online={online} banner={banner} api={api} onStatus={setStatus} reload={reload} onUnpair={onUnpaired} />;
}

type Api = ReturnType<typeof useDoor>['api'];

function Door({ origin, status, offset, online, banner, api, onStatus, reload, onUnpair }: { origin: string; status: DoorStatus; offset: number; online: boolean; banner: string | null; api: Api; onStatus(s: DoorStatus): void; reload(): Promise<void>; onUnpair(): void }) {
  // The tablet's clock ticks; what is shown is the server's time (the tablet's clock corrected by the last status).
  const [tick, setTick] = useState(() => Date.now());
  const now = serverTime(offset, tick);
  const [asking, setAsking] = useState<DoorButton | null>(null);
  const [pin, setPin] = useState('');
  const [who, setWho] = useState<DoorPerson | null>(null);
  const [qr, setQr] = useState<{ token: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // The state panel's gradient is drawn at the panel's measured size: a "100%" SVG kept its first, smaller size on a
  // tablet and left a lighter rectangle inside the panel (seen on the emulator, 1.28.1).
  const [panelSize, setPanelSize] = useState<{ width: number; height: number } | null>(null);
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
  const look = v.look;
  const plan = doorPlan(status, now);
  const timeline = timelineOf(status, now);
  const buttons = doorButtons(status, { online, busy, now });
  const agenda = agendaOf(status, now);
  const countdown = countdownOf(status, now);
  const booking = buttons.some((b) => b.action === 'BOOK_NOW') && !status.current;
  const dim = isNight(now, status.room.timeZone, status.hours) && now.getTime() > wokenUntil && !asking && !unpairing;
  const { width, height } = useWindowDimensions();
  const wide = width >= 900 && width > height;
  const tz = status.room.timeZone;
  const subtitle = roomSubtitle(status.room);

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

  const statusPanel = (
    <View
      style={[styles.statusPanel, wide ? { flex: 56 } : null, { backgroundColor: look.solid }]}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setPanelSize((p) => (p && p.width === width && p.height === height ? p : { width, height }));
      }}
    >
      <Svg style={StyleSheet.absoluteFill} width={panelSize?.width ?? '100%'} height={panelSize?.height ?? '100%'} preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="state" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={look.from} />
            <Stop offset="1" stopColor={look.to} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width={panelSize?.width ?? '100%'} height={panelSize?.height ?? '100%'} fill="url(#state)" />
      </Svg>
      <View>
        <Text style={styles.stateWord} accessibilityRole="header" accessibilityLiveRegion="polite">
          {v.stateWord}
        </Text>
        {plan.freeLine ? <Text style={styles.freeLine}>{plan.freeLine}</Text> : null}
        {countdown ? (
          <View style={styles.countdown}>
            <Text style={styles.countdownText}>{countdown}</Text>
          </View>
        ) : null}
      </View>
      {!plan.featured && status.next ? <NextPreview booking={status.next} tz={tz} origin={origin} /> : null}
      {plan.featured ? <Featured booking={plan.featured} tz={tz} now={now} origin={origin} /> : null}
      {banner ? (
        <View style={styles.pill} accessibilityRole="alert">
          <View style={styles.dot} />
          <Text style={styles.pillText}>{banner}</Text>
        </View>
      ) : null}
      {buttons.length || (message && !asking) ? (
        <View style={styles.tray}>
          {booking ? <Text style={styles.trayTitle}>Book this room now</Text> : null}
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
                  accessibilityState={{ disabled: !b.enabled, busy }}
                  disabled={!b.enabled}
                  onPress={() => void start(b)}
                  style={({ pressed }) => [
                    styles.action,
                    b.primary ? styles.primary : b.action === 'END_EARLY' ? styles.endEarly : null,
                    !b.enabled && styles.disabled,
                    pressed && (b.primary ? { backgroundColor: colors.brandPressed } : { backgroundColor: colors.ground }),
                  ]}
                >
                  <Text style={[styles.actionText, b.primary ? { color: '#fff' } : b.action === 'END_EARLY' ? { color: colors.danger } : null]}>{b.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  const side = (
    <View style={[styles.side, wide ? { flex: 44 } : null]}>
      <View style={styles.cardHead}>
        <Text style={styles.cardTitle}>Today</Text>
        <Text style={styles.cardNote}>{agenda.length ? `${agenda.length} booking${agenda.length === 1 ? '' : 's'} left` : 'Nothing booked'}</Text>
      </View>
      <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {timeline.blocks.map((b) => (
          <View
            key={b.id}
            style={[
              styles.block,
              { left: `${b.left}%`, width: `${b.width}%` },
              b.isNow ? { backgroundColor: look.solid, borderWidth: 0 } : b.private ? { backgroundColor: '#B9AEA9', borderWidth: 0 } : null,
            ]}
          />
        ))}
        {timeline.now != null ? <View style={[styles.nowLine, { left: `${timeline.now}%` }]} /> : null}
      </View>
      <View style={styles.marks} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {timeline.marks.map((m, i) => (
          <Text key={m.label + i} style={[styles.mark, { left: `${m.left}%`, transform: [{ translateX: m.left < 4 ? 0 : m.left > 96 ? -36 : -18 }] }]}>
            {m.label}
          </Text>
        ))}
      </View>
      {agenda.length ? (
        <ScrollView style={wide ? { flex: 1 } : null} contentContainerStyle={{ gap: 10 }}>
          {agenda.map((row) => (
            <AgendaItem key={row.id} row={row} look={look} origin={origin} />
          ))}
        </ScrollView>
      ) : (
        <View style={[styles.empty, wide ? { flex: 1 } : null]}>
          <Text style={styles.emptyText}>No more bookings today</Text>
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.fill} accessibilityLabel={`Door screen, ${v.stateWord}`}>
      <View style={styles.topBar}>
        <Image source={LOGO} style={[styles.logo, !wide && { width: 76, height: 36 }]} resizeMode="contain" accessibilityLabel="MICO360" />
        {wide ? <View style={styles.divider} /> : null}
        <Pressable style={{ flex: 1, minWidth: 0 }} delayLongPress={3000} onLongPress={askUnpair} accessibilityLabel={`${status.room.label}. Hold for 3 seconds to unpair.`}>
          <Text style={[styles.roomName, !wide && { fontSize: 28 }]} numberOfLines={1} accessibilityRole="header">
            {status.room.name}
          </Text>
          {subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </Pressable>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.clock, !wide && { fontSize: 34, lineHeight: 38 }]}>{v.timeNow}</Text>
          <Text style={styles.date}>{doorDate(now, tz)}</Text>
        </View>
      </View>

      {wide ? (
        <View style={styles.body}>
          {statusPanel}
          {side}
        </View>
      ) : (
        <ScrollView contentContainerStyle={[styles.body, { flexDirection: 'column' }]}>
          {statusPanel}
          {side}
        </ScrollView>
      )}

      {asking ? (
        <View style={[StyleSheet.absoluteFill, styles.scrim]}>
          <View style={styles.dialog} accessibilityViewIsModal>
            <Text style={styles.dialogTitle}>{asking.label}</Text>
            {qr ? (
              <QrBlock url={qr.url} />
            ) : !who && asking.anyone ? (
              <StaffList api={api} origin={origin} onPick={setWho} />
            ) : !who ? (
              <NameList people={asking.people} onPick={setWho} />
            ) : (
              <PinPad
                name={who.name}
                pin={pin}
                busy={busy}
                onChange={setPin}
                onOk={() => void run(asking, { userId: who.id, pin })}
                onNotMe={asking.people.length > 1 || asking.anyone ? () => { setWho(null); setPin(''); } : undefined}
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

/** A company's logo on a white tile, or its initials in a coloured circle. */
function CompanyBadge({ company, size, origin, ring = false }: { company: DoorCompany; size: number; origin: string; ring?: boolean }) {
  const src = logoSource(company.logoUrl, origin);
  const [failed, setFailed] = useState<string | null>(null);
  if (src && failed !== src) {
    return (
      <View style={[styles.logoTile, { width: size, height: size, padding: Math.max(2, size * 0.1) }, ring && styles.logoRing]} accessibilityLabel={`${company.name} logo`}>
        <Image source={{ uri: src }} style={{ width: '100%', height: '100%' }} resizeMode="contain" onError={() => setFailed(src)} />
      </View>
    );
  }
  return (
    <View style={[styles.initials, { width: size, height: size, borderRadius: size / 2, backgroundColor: initialsColour(company.id) }, ring && { borderWidth: 2, borderColor: '#fff' }]} accessibilityLabel={`${company.name} logo`}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.38 }}>{initialsOf(company.name)}</Text>
    </View>
  );
}

/** The big panel's booking: title (or "Booked" when private), who booked it and their company, its times and the time used. */
function Featured({ booking, tz, now, origin }: { booking: DoorBooking; tz: string; now: Date; origin: string }) {
  const progress = progressOf(booking, now);
  const started = Date.parse(booking.startAt) <= now.getTime();
  return (
    <View style={{ gap: 14 }}>
      <Text style={styles.headline} numberOfLines={2}>
        {booking.private ? 'Booked' : booking.title}
      </Text>
      {!booking.private && (booking.organizerName || booking.company) ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          {booking.company ? <CompanyBadge company={booking.company} size={60} origin={origin} /> : null}
          <View style={{ flex: 1 }}>
            {booking.organizerName ? <Text style={styles.organizer}>{booking.organizerName}</Text> : null}
            {booking.company ? <Text style={styles.detail}>{booking.company.name}</Text> : null}
          </View>
        </View>
      ) : booking.private ? (
        <Text style={styles.detail}>Private booking</Text>
      ) : null}
      <Text style={styles.times}>{timeRange(booking, tz)}</Text>
      {started ? (
        <View style={styles.bar} accessibilityRole="progressbar" accessibilityLabel={`Time used ${Math.round(progress.fraction * 100)} percent`}>
          <View style={[styles.barFill, { width: `${Math.max(2, progress.fraction * 100)}%` }]} />
        </View>
      ) : null}
    </View>
  );
}

/** Free with a booking later today: what comes next, on a darker band of the panel. */
function NextPreview({ booking, tz, origin }: { booking: DoorBooking; tz: string; origin: string }) {
  return (
    <View style={styles.nextBand}>
      {!booking.private && booking.company ? <CompanyBadge company={booking.company} size={52} origin={origin} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={styles.nextEyebrow}>NEXT</Text>
        <Text style={styles.nextTitle} numberOfLines={1}>
          {booking.private ? 'Booked' : booking.title}
        </Text>
        <Text style={styles.detail} numberOfLines={1}>
          {timeRange(booking, tz)}
          {!booking.private && booking.organizerName ? ` · ${booking.organizerName}` : ''}
        </Text>
      </View>
    </View>
  );
}

/** One line of the Today list: time, company logo, title and organizer; the booking now highlighted. */
function AgendaItem({ row, look, origin }: { row: AgendaRow; look: StateLook; origin: string }) {
  const [from, to] = row.when.split(' – ');
  return (
    <View
      style={[styles.row, row.isNow ? { backgroundColor: look.soft, borderColor: look.solid, borderLeftWidth: 7 } : null]}
      accessibilityLabel={`${row.isNow ? 'Now: ' : row.isNext ? 'Next: ' : ''}${row.title}, ${row.when}${row.organizerName ? `, ${row.organizerName}` : ''}`}
    >
      <View style={{ width: 96 }}>
        <Text style={styles.rowFrom}>{from}</Text>
        <Text style={styles.rowTo}>to {to}</Text>
      </View>
      {row.company ? <CompanyBadge company={row.company} size={40} origin={origin} ring /> : null}
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {row.title}
        </Text>
        {row.organizerName ? (
          <Text style={styles.rowWho} numberOfLines={1}>
            {row.organizerName}
          </Text>
        ) : row.private ? (
          <Text style={styles.rowWho}>Private booking</Text>
        ) : null}
      </View>
      {row.isNow || row.isNext ? (
        <View style={[styles.chip, row.isNow ? { backgroundColor: look.solid } : null]}>
          <Text style={[styles.chipText, row.isNow ? { color: '#fff' } : null]}>{row.isNow ? 'NOW' : 'NEXT'}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Owner 4 Dec: a booking made at the door — every staff member who may book the room; type to narrow it. */
function StaffList({ api, origin, onPick }: { api: Api; origin: string; onPick(p: DoorPerson): void }) {
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<{ people: DoorStaff[]; more: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = useRef(true);
  useEffect(() => {
    let stop = false;
    const t = setTimeout(async () => {
      try {
        const r = await api.staff(typed.trim());
        if (!stop) {
          setFound(r);
          setError(null);
        }
      } catch (err) {
        if (!stop) setError(errorText(err));
      }
    }, first.current ? 0 : 250);
    first.current = false;
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [typed, api]);
  const shown = found ? filterPeople(found.people, typed) : [];
  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.actionText}>Who are you?</Text>
      <TextInput value={typed} onChangeText={setTyped} placeholder="Type your name" accessibilityLabel="Type your name" autoCorrect={false} autoFocus style={styles.searchInput} />
      <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        {!found ? (
          <Text style={[styles.muted, { textAlign: 'center' }]}>{error ?? 'Loading the names…'}</Text>
        ) : shown.length ? (
          shown.map((p) => (
            <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={p.name} onPress={() => onPick({ id: p.id, name: p.name })} style={({ pressed }) => [styles.personRow, pressed && { backgroundColor: colors.ground }]}>
              {logoSource(p.avatarUrl, origin) ? (
                <Image source={{ uri: logoSource(p.avatarUrl, origin)! }} style={styles.face} />
              ) : (
                <View style={[styles.face, styles.initials, { backgroundColor: initialsColour(p.id) }]}>
                  <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{initialsOf(p.name)}</Text>
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.actionText} numberOfLines={1}>
                  {p.name}
                </Text>
                {p.jobTitle ? (
                  <Text style={[styles.muted, { fontSize: 14 }]} numberOfLines={1}>
                    {p.jobTitle}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ))
        ) : (
          <Text style={[styles.muted, { textAlign: 'center' }]}>No one by that name can book this room.</Text>
        )}
        {found?.more ? <Text style={[styles.muted, { textAlign: 'center', fontSize: 14 }]}>Keep typing to find your name.</Text> : null}
      </ScrollView>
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

const LOGO = require('../../assets/mico360-logo.png');

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.ground },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  loading: { fontSize: 18, color: colors.ink2 },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 24, paddingVertical: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line },
  logo: { width: 118, height: 56 },
  divider: { width: 1, height: 48, backgroundColor: colors.line },
  roomName: { fontSize: 36, fontWeight: '800', color: colors.ink, flexShrink: 1 },
  subtitle: { fontSize: 19, fontWeight: '500', color: colors.ink2, marginTop: 2 },
  clock: { fontSize: 48, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'], lineHeight: 52 },
  date: { fontSize: 17, color: colors.ink2 },
  body: { flex: 1, flexDirection: 'row', gap: 18, padding: 18 },
  statusPanel: { borderRadius: 28, padding: 30, gap: 22, overflow: 'hidden' },
  stateWord: { color: '#fff', fontSize: 78, fontWeight: '800', lineHeight: 84, letterSpacing: -1 },
  freeLine: { color: '#fff', fontSize: 30, fontWeight: '600', marginTop: 10, opacity: 0.95 },
  countdown: { alignSelf: 'flex-start', marginTop: 14, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 6, backgroundColor: 'rgba(0,0,0,0.22)' },
  countdownText: { color: '#fff', fontSize: 24, fontWeight: '800' },
  headline: { color: '#fff', fontSize: 40, fontWeight: '800', lineHeight: 46 },
  organizer: { color: '#fff', fontSize: 24, fontWeight: '700' },
  detail: { color: '#fff', fontSize: 18, opacity: 0.92 },
  times: { color: '#fff', fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  bar: { height: 14, borderRadius: 7, backgroundColor: 'rgba(0,0,0,0.25)', overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 7, backgroundColor: '#fff' },
  nextBand: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, backgroundColor: 'rgba(0,0,0,0.18)' },
  nextEyebrow: { color: '#fff', fontSize: 14, fontWeight: '800', letterSpacing: 1.2, opacity: 0.85 },
  nextTitle: { color: '#fff', fontSize: 26, fontWeight: '800' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#fff' },
  pillText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  tray: { marginTop: 'auto', gap: 12, borderRadius: 20, padding: 14, backgroundColor: colors.surface },
  trayTitle: { fontSize: 19, fontWeight: '800', color: colors.ink, paddingHorizontal: 4 },
  side: { gap: 10, backgroundColor: colors.surface, borderRadius: 28, borderWidth: 1, borderColor: colors.line, padding: 18 },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  cardTitle: { fontSize: 26, fontWeight: '800', color: colors.ink },
  cardNote: { fontSize: 17, color: colors.ink2 },
  track: { height: 32, borderRadius: 10, backgroundColor: colors.track, marginTop: 4 },
  block: { position: 'absolute', top: 4, bottom: 4, borderRadius: 7, backgroundColor: '#fff', borderWidth: 1.5, borderColor: colors.ink2 },
  nowLine: { position: 'absolute', top: -4, bottom: -4, width: 3, marginLeft: -1, borderRadius: 2, backgroundColor: colors.brand },
  marks: { height: 18 },
  mark: { position: 'absolute', fontSize: 12, color: colors.ink2, width: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  rowFrom: { fontSize: 19, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  rowTo: { fontSize: 15, color: colors.ink2, fontVariant: ['tabular-nums'] },
  rowTitle: { fontSize: 19, fontWeight: '700', color: colors.ink },
  rowWho: { fontSize: 16, color: colors.ink2 },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, backgroundColor: colors.track },
  chipText: { fontSize: 14, fontWeight: '800', letterSpacing: 0.8, color: colors.ink },
  empty: { minHeight: 140, alignItems: 'center', justifyContent: 'center', borderRadius: 18, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.line, marginTop: 6 },
  emptyText: { fontSize: 22, fontWeight: '700', color: colors.ink2 },
  logoTile: { backgroundColor: '#fff', borderRadius: 12, overflow: 'hidden' },
  logoRing: { borderWidth: 1, borderColor: 'rgba(0,0,0,0.08)' },
  initials: { alignItems: 'center', justifyContent: 'center' },
  muted: { fontSize: 17, color: colors.ink2 },
  message: { borderRadius: 12, padding: 12, fontSize: 18, fontWeight: '700', overflow: 'hidden' },
  ok: { backgroundColor: colors.successSoft, color: colors.success },
  bad: { backgroundColor: colors.dangerSoft, color: colors.danger },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  action: { flexGrow: 1, flexBasis: '22%', minWidth: 136, minHeight: 64, borderRadius: 16, borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, backgroundColor: colors.surface },
  primary: { backgroundColor: colors.brand, borderColor: colors.brand },
  endEarly: { borderColor: '#E8B9B2' },
  actionText: { fontSize: 21, fontWeight: '700', color: colors.ink },
  disabled: { opacity: 0.45 },
  scrim: { backgroundColor: colors.scrim, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: 420, maxWidth: '100%', backgroundColor: colors.surface, borderRadius: 24, padding: 22, gap: 14 },
  dialogTitle: { fontSize: 24, fontWeight: '800', color: colors.ink, textAlign: 'center' },
  dialogError: { color: colors.danger, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  pinDot: { width: 16, height: 16, borderRadius: 8 },
  pad: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' },
  key: { width: '31%', minHeight: 58, borderRadius: 12, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  keyText: { fontSize: 24, fontWeight: '600', color: colors.ink },
  codeInput: { minHeight: 56, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, fontSize: 24, letterSpacing: 4, color: colors.ink },
  searchInput: { minHeight: 56, borderWidth: 2, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, fontSize: 20, color: colors.ink },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12 },
  face: { width: 44, height: 44, borderRadius: 22 },
  okButton: { minHeight: 58, borderRadius: 12, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  cancel: { minHeight: 54, borderRadius: 12, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  night: { backgroundColor: 'rgba(0,0,0,0.88)', alignItems: 'center', justifyContent: 'center' },
  nightText: { color: 'rgba(255,255,255,0.75)', fontSize: 64, fontWeight: '300' },
  nightSub: { color: 'rgba(255,255,255,0.55)', fontSize: 20, marginTop: 8 },
});
