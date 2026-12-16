import { msg, plural, t } from '../../../lib/i18n';
import { timeOfMinutes } from '../door-layout';

/**
 * Arabic version (Dec 2026): the server's door-screen answers ("Booked until 2:00 PM.", "That PIN didn’t work here…")
 * in the door's language. The server writes them in English; a door screen has no signed-in person, so the screen
 * says them in its room's Screen language. A sentence this list doesn't know is shown as the server wrote it.
 */
const KNOWN = [
  msg('Checked in. Have a good meeting.'),
  msg('The room is free again. Thank you.'),
  msg('That PIN didn’t work here. Your room PIN is on the Rooms page.'),
  msg('That code didn’t work. Ask an administrator for a new one (codes last 15 minutes).'),
  msg('That code didn’t work.'),
  msg('The list of names is only for a booking made at the door.'),
  msg('Book now isn’t turned on for this room.'),
  msg('The room is in use.'),
  msg('The room can’t be booked for that long now.'),
  msg('Check in isn’t turned on for this room.'),
  msg('There is nothing to check in to now.'),
  msg('Nothing is booked in the room now.'),
  msg('End early isn’t turned on for this room.'),
  msg('This meeting already ended.'),
  msg('This booking already ended.'),
  msg('Extend isn’t turned on for this room.'),
  msg('The room is booked straight after — it can’t be extended.'),
  msg('This booking was just changed at another door. Look at the screen and try again.'),
  msg('Scan the QR code with your phone to do this.'),
  msg('Tap your name first.'),
  msg('That code is no longer valid. Scan the door screen again.'),
  msg('That code is no longer valid.'),
  msg('This was done already.'),
  msg('The code ran out. Scan the door screen again.'),
  msg('You can’t book this room.'),
  msg('Only the meeting’s people can do this.'),
  msg('That didn’t work. Please try again.'),
  msg('Done.'),
];
const KNOWN_SET = new Set<string>(KNOWN);

/** "2:00 PM" (the server's clock) as the door writes a time; anything else unchanged. */
function clockWords(text: string): string {
  const m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(text.trim());
  if (!m) return text;
  const h = (Number(m[1]) % 12) + (m[3]!.toUpperCase() === 'PM' ? 12 : 0);
  return timeOfMinutes(h * 60 + Number(m[2]));
}

/** A server's door answer in the language in force. */
export function doorMessage(text: string): string {
  if (KNOWN_SET.has(text)) return t(text);
  let m = /^Booked until (.+)\.$/.exec(text);
  if (m) return t('Booked until {time}.', { time: clockWords(m[1]!) });
  m = /^Extended until (.+)\.$/.exec(text);
  if (m) return t('Extended until {time}.', { time: clockWords(m[1]!) });
  m = /^Too many wrong PINs\. Try again in (\d+) minutes?\.$/.exec(text);
  if (m) return plural(Number(m[1]), { one: 'Too many wrong PINs. Try again in {count} minute.', other: 'Too many wrong PINs. Try again in {count} minutes.' });
  return text;
}
