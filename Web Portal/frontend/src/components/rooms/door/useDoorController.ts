import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { DoorAction, DoorPerson, DoorStaff, DoorStatus, DoorWeek } from '../../../api/rooms';
import type { WeatherNow } from '../../../api/weather';
import { agendaOf, bookNowLabel, bookNowOffers, countdownOf, doorClock, doorDate, doorPlan, filterPeople, roomSubtitle, timelineOf, type AgendaRow } from '../door-layout';
import { buildingOf, lastKnownWords, stateWord } from './door-kit';
import { ageDoorStatus, offlineWords } from './door-saved';
import { doorMessage } from './door-messages';
import { msg, t, useLanguage } from '../../../lib/i18n';
import { LANG_NAMES, type Lang } from '../../../lib/i18n/core';

/**
 * Door screen templates (Dec 2026): the ONE behaviour every template shares — the clock, what the room is doing,
 * the buttons the room has turned on (only the Book now lengths that still fit), and who is at the door (tap your
 * name + PIN, the staff list for a booking made at the door, a QR code, or nobody). Templates only arrange it.
 * Moved unchanged from the 1.30 DoorScreen.
 */
export interface DoorScreenProps {
  status: DoorStatus;
  /** false: the connection dropped — the last known day is shown with "Offline · last synced …" (or "Reconnecting…"). */
  online: boolean;
  /** When the shown status was fetched (ms): the offline badge says it. null/absent: not known. */
  lastSynced?: number | null;
  /** The preview: buttons shown, not usable. */
  readOnly?: boolean;
  /**
   * Owner, 5 Dec 2026: Manage rooms → View tablet screen — the signed-in administrator presses the buttons at their
   * desk: no name, PIN or QR (the server knows who they are). `confirm`: asked first (End now); false: nothing done.
   */
  desk?: { confirm?(p: Pending): Promise<boolean> };
  /** person: who tapped their name and the PIN they typed (null: nobody needs to say). */
  act?(action: DoorAction, minutes: number | null, person: { userId: string; pin: string } | null): Promise<{ message: string }>;
  qr?(action: DoorAction, minutes: number | null): Promise<{ token: string; url: string; expiresAt: string }>;
  qrState?(token: string): Promise<{ done: boolean; expired: boolean; result: string | null }>;
  /** A booking made at the door: the staff who may act on it (typed words narrow it). */
  staff?(q: string): Promise<{ people: DoorStaff[]; more: boolean }>;
  /** Owner, 5 Dec 2026: the "Next 7 days" list (look only). Left out (the template gallery): the button waits. */
  week?(): Promise<DoorWeek>;
  /**
   * Owner, 16 Dec 2026: the door's language button — show the screen in this language now and keep it as the room's
   * Screen language. saved: kept; later: shown here, saved when the screen is back online; refused: not changed.
   * Left out (previews, the template gallery): the button is shown but does nothing.
   */
  changeLanguage?(next: Lang): Promise<'saved' | 'later' | 'refused'>;
  /**
   * Door clarity (owner, 16 Dec 2026): a language chosen here that the room hasn't got yet (no connection) — the button
   * says "Pending" until the server confirms it.
   */
  languagePending?: boolean;
  /** What became of a pending language when it was sent again (a new seq each time): saved, or refused by the server. */
  languageNotice?: { result: 'saved' | 'refused'; seq: number } | null;
  /** After an action: read the room again. */
  onDone?(): void;
  /** For tests and previews: a fixed "now" (the clock doesn't move). */
  fixedNow?: Date;
  /** Weather (owner, 16 Dec 2026): the reading for the room's building (else its company); null or absent: none shown. */
  weather?: WeatherNow | null;
}

/**
 * people: who may do it (the booking's people) — PIN rooms. anyone: a booking made at the door — any staff member
 * who may book the room (the search list).
 */
export type Pending = { action: DoorAction; minutes: number | null; label: string; people: DoorPerson[]; anyone: boolean; primary: boolean };

/** Door clarity: the connection dropped while a button was being sent (fetch's TypeError) — said plainly, never "Failed to fetch". */
export const NO_CONNECTION = msg('The connection dropped. When the screen is back online, check it before trying again.');
const errorText = (err: unknown) => (err instanceof TypeError ? t(NO_CONNECTION) : err instanceof Error && err.message ? doorMessage(err.message) : t('That didn’t work. Please try again.'));
/** A refused change stays on screen this long (the usual note: 8 seconds), so someone walking up still reads it. */
const LONG_NOTE_MS = 120_000;
const LANGUAGE_SAVED = msg('Screen language saved for the room.');
const LANGUAGE_REFUSED = msg('The room didn’t accept the language change, so the screen went back to the room’s language.');

export function useDoorController({ status: given, online, lastSynced = null, readOnly = false, desk, act, qr, qrState, staff, week, changeLanguage, languagePending = false, languageNotice = null, onDone, fixedNow, weather = null }: DoorScreenProps) {
  const tz = given.room.timeZone;
  const [ticking, setNow] = useState(() => new Date());
  const now = fixedNow ?? ticking;
  // Offline (5 Dec 2026): the last known day follows the clock — meetings that ended drop off (door-saved.ts).
  const status = useMemo(() => (online ? given : ageDoorStatus(given, now)), [given, online, now]);
  const [asking, setAsking] = useState<Pending | null>(null);
  const [pin, setPin] = useState('');
  const [who, setWho] = useState<DoorPerson | null>(null);
  const [qrCode, setQrCode] = useState<{ token: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // `words`: an English message key, said in the language in force when drawn (a refused language puts the screen back
  // in the room's language just after the note is made).
  const [message, setMessage] = useState<{ text: string; ok: boolean; words?: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ people: DoorStaff[]; more: boolean } | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // QA 1.28 #5: the dialog is a proper modal — focus moves in, stays in, Escape closes, focus goes back to the opener.
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (fixedNow) return;
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, [fixedNow]);
  useEffect(() => () => {
    if (messageTimer.current) clearTimeout(messageTimer.current);
  }, []);

  const say = (text: string, ok: boolean, ms = 8000, words = false) => {
    setMessage({ text, ok, words });
    if (messageTimer.current) clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setMessage(null), ms);
  };
  const close = () => {
    setAsking(null);
    setPin('');
    setWho(null);
    setQrCode(null);
    setSearch('');
    setFound(null);
  };
  const open = (p: Pending) => {
    if (!asking) openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsking(p);
  };
  const isOpen = !!asking;
  // Into the dialog on open and on each step (the search box or the first name, the keypad, or the QR's Cancel).
  useEffect(() => {
    if (!isOpen) return;
    const first = dialogRef.current?.querySelector<HTMLElement>('input, button:not([disabled])');
    first?.focus();
  }, [isOpen, who, qrCode]);
  // Closed: back to the button that opened it (when it is still there).
  useEffect(() => {
    if (isOpen) return;
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) opener.focus();
  }, [isOpen]);
  const onDialogKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')];
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  // A booking made at the door: the staff list, asked again as the person types (a short pause first).
  const anyone = !!asking?.anyone && !who && !qrCode;
  useEffect(() => {
    if (!anyone || !staff) return;
    let stop = false;
    const timer = setTimeout(async () => {
      try {
        const r = await staff(search.trim());
        if (!stop) setFound(r);
      } catch (err) {
        if (!stop) say(errorText(err), false);
      }
    }, found ? 250 : 0);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [anyone, search, staff]);

  async function run(p: Pending, person: { userId: string; pin: string } | null) {
    if (!act) return;
    setBusy(true);
    try {
      const r = await act(p.action, p.minutes, person);
      close();
      say(doorMessage(r.message), true);
      onDone?.();
    } catch (err) {
      setPin('');
      say(errorText(err), false);
      if (status.door.identify !== 'PIN') close();
    } finally {
      setBusy(false);
    }
  }

  async function start(p: Pending) {
    if (readOnly || !online || busy) return;
    setMessage(null);
    if (desk) {
      if (desk.confirm && !(await desk.confirm(p))) return;
      return run(p, null);
    }
    if (status.door.identify === 'ANYONE') return run(p, null);
    if (status.door.identify === 'PIN') return p.action === 'BOOK_NOW' ? run(p, null) : open(p);
    if (!qr) return;
    setBusy(true);
    try {
      const code = await qr(p.action, p.minutes);
      open(p);
      setQrCode({ token: code.token, url: code.url });
    } catch (err) {
      say(errorText(err), false);
    } finally {
      setBusy(false);
    }
  }

  // QR: wait for the phone (asked every 2 seconds; the code lasts 2 minutes).
  useEffect(() => {
    if (!qrCode || !qrState) return;
    let stop = false;
    const timer = setInterval(async () => {
      try {
        const s = await qrState(qrCode.token);
        if (stop) return;
        if (s.done) {
          close();
          say(s.result ? doorMessage(s.result) : t('Done.'), true);
          onDone?.();
        } else if (s.expired) {
          close();
          say(t('The code ran out. Tap the button again.'), false);
        }
      } catch {
        /* offline for a moment: try again */
      }
    }, 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [qrCode, qrState, onDone]);

  // Owner, 5 Dec 2026: Next 7 days — a full-screen list over the door; Close, or back by itself after a minute.
  const [weekView, setWeekView] = useState<{ data: DoorWeek | null; failed: boolean } | null>(null);
  const weekAsk = useRef(0);
  const closeWeek = () => {
    weekAsk.current++;
    setWeekView(null);
  };
  async function openWeek() {
    if (!week || !online) return;
    const ask = ++weekAsk.current;
    setWeekView({ data: null, failed: false });
    try {
      const data = await week();
      if (weekAsk.current === ask) setWeekView({ data, failed: false });
    } catch {
      if (weekAsk.current === ask) setWeekView({ data: null, failed: true });
    }
  }

  // Owner, 16 Dec 2026: the language button shows the OTHER language (العربية in English, English in Arabic). It works
  // offline too: the screen changes at once and the room is told when the connection is back.
  const lang = useLanguage();
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  const [switching, setSwitching] = useState(false);
  async function switchLanguage() {
    if (readOnly || !changeLanguage || switching) return;
    setSwitching(true);
    try {
      const r = await changeLanguage(other);
      if (r === 'later') say(t('Language changed on this screen. It will be saved for the room when the connection is back.'), false);
      else if (r === 'refused') say(t('The language couldn’t be changed. Please try again.'), false);
    } catch {
      say(t('The language couldn’t be changed. Please try again.'), false);
    } finally {
      setSwitching(false);
    }
  }

  // Door clarity: a pending language sent again — saved (said briefly) or refused (said plainly, and it stays a while).
  const noticeSeq = languageNotice?.seq ?? null;
  useEffect(() => {
    if (!languageNotice) return;
    if (languageNotice.result === 'saved') say(LANGUAGE_SAVED, true, 8000, true);
    else say(LANGUAGE_REFUSED, false, LONG_NOTE_MS, true);
  }, [noticeSeq]);

  const current = status.current;
  const plan = doorPlan(status, now);
  // Its hour marks are words ("9 AM" / "9 ص"): made again when the language changes too (the door's language button).
  const timeline = useMemo(() => {
    void lang; // the marks are words in the language in force
    return timelineOf(status, now);
  }, [status, now, lang]);
  const agenda = agendaOf(status, now);
  const countdown = countdownOf(status, now);
  const checkInBooking = [current, status.next].find((b) => b && b.id === status.checkInId) ?? null;
  // Door redesign (Dec 2026): only the Book now lengths that still end before the next booking.
  const lengths = bookNowOffers(status.bookNow, current ? null : status.next, now);
  const bookButtons: Pending[] = [
    ...lengths.map((m) => ({ action: 'BOOK_NOW' as const, minutes: m, label: t('Book {length}', { length: bookNowLabel(m) }), people: [], anyone: false, primary: true })),
    // QA 1.28 #6: less than the shortest length free — the real end, never a length silently cut short.
    ...(status.bookNowUntil ? [{ action: 'BOOK_NOW' as const, minutes: null, label: t('Book until {time}', { time: doorClock(status.bookNowUntil, tz) }), people: [], anyone: false, primary: true }] : []),
  ];
  const checkIn: Pending[] = checkInBooking ? [{ action: 'CHECK_IN', minutes: null, label: t('Check in'), people: checkInBooking.people, anyone: !!checkInBooking.atDoor, primary: true }] : [];
  const meetingButtons: Pending[] = [
    ...status.extend.map((m) => ({ action: 'EXTEND' as const, minutes: m, label: t('Extend +{m}', { m }), people: current?.people ?? [], anyone: !!current?.atDoor, primary: false })),
    ...(current && status.door.endEarly ? [{ action: 'END_EARLY' as const, minutes: null, label: t('End now'), people: current.people, anyone: !!current.atDoor, primary: false }] : []),
  ];
  const buttons: Pending[] = [...checkIn, ...bookButtons, ...meetingButtons];
  // Door clarity (owner, 16 Dec 2026): offline the buttons are off (nothing is kept to send later) — say why, beside them.
  const actionsNote = !online && !readOnly && buttons.length ? (checkIn.length || meetingButtons.length ? t('These buttons need a connection') : t('Booking needs a connection')) : null;

  return {
    status,
    online,
    /** The offline badge's words: "Offline · last synced 10:42 AM" (or "Reconnecting…" when it isn't known). */
    offlineWords: offlineWords(lastSynced, now, tz),
    /** Offline: the status shown is the last known one — "Last known · 10:42 AM" beside the word (null: live). */
    stale: online ? null : { label: lastKnownWords(lastSynced, now, tz) },
    /** Offline, beside the buttons: why they are off (null: online, a preview, or no buttons). */
    actionsNote,
    readOnly,
    tz,
    now,
    clock: doorClock(now, tz),
    date: doorDate(now, tz),
    /** Weather (16 Dec 2026): the reading to show by the clock (null: none). */
    weather,
    subtitle: roomSubtitle(status.room),
    building: buildingOf(status.room),
    word: stateWord(status.state),
    current,
    plan,
    look: plan.look,
    timeline,
    agenda,
    /** The rest of today after the booking now (each with its times). */
    upcoming: agenda.filter((r: AgendaRow) => !r.isNow),
    countdown,
    buttons,
    checkIn,
    bookButtons,
    meetingButtons,
    booking: bookButtons.length > 0,
    busy,
    // View only (Manage rooms → View tablet screen, Settings previews): every button shown, none works.
    disabled: readOnly || !online || busy,
    message: message ? { text: message.words ? t(message.text) : message.text, ok: message.ok } : null,
    start,
    /** The language button: the other language (its name in that language), and the tap. */
    language: { other, label: LANG_NAMES[other], disabled: readOnly || !changeLanguage || switching, toggle: () => void switchLanguage(), pending: !readOnly && languagePending },
    /** Next 7 days: the list (null: closed; data null: loading), open and close; the button waits offline or without the list. */
    week: { view: weekView, open: () => void openWeek(), close: closeWeek, disabled: !week || !online },
    // The dialog's state (DoorDialog draws it).
    dialog: {
      asking,
      pin,
      setPin,
      who,
      setWho,
      qrCode,
      search,
      setSearch,
      found,
      staffShown: found ? filterPeople(found.people, search) : [],
      run,
      close,
      dialogRef,
      onDialogKey,
    },
  };
}

export type DoorController = ReturnType<typeof useDoorController>;
