/**
 * Times on the door, in the building's time zone, 12-hour ("2:30 PM"), the same as the website's door screen.
 * Built from the hour and minute numbers so the output is the same on every JavaScript engine (Hermes and Node
 * differ in the spaces they put before AM/PM).
 */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
    } catch {
      f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
    }
    formatters.set(timeZone, f);
  }
  return f;
}

/** The weekday (0 = Sunday) and minutes after midnight at that moment in a time zone. */
export function wallClock(d: Date, timeZone: string): { weekday: number; minutes: number } {
  const parts: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(d)) parts[p.type] = p.value;
  const hour = Number(parts.hour) % 24;
  return { weekday: Math.max(0, WEEKDAYS.indexOf(parts.weekday ?? 'Sun')), minutes: hour * 60 + Number(parts.minute) };
}

/** "10:05 AM" in the building's time. */
export function clock(at: string | Date, timeZone: string): string {
  const { minutes } = wallClock(typeof at === 'string' ? new Date(at) : at, timeZone);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
