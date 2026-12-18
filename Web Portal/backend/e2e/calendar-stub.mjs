/* global console */
// A stand-in Google/Outlook calendar for calendar-integration-e2e.mjs — never a real one. It serves:
//   /acme-personal.ics  a small calendar (one event today, one tomorrow, a weekly repeat) around the day it starts
//   /missing.ics        404 (the "nothing found" status)
//   /page.html          an HTML page (the "not a calendar file" status)
//   /__log              every request it had, as JSON (path and whether a cookie or authorization was sent)
import http from 'node:http';

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;

/**
 * Events at fixed UTC times on the day the stub starts and the next — that day as the test servers count it (Muscat,
 * UTC+4). Final test (19 Dec 2026): it was the UTC day, so between midnight and 4 am in Muscat "today's" Dentist
 * (15:00 UTC) fell on yesterday and an Agenda from today didn't list it.
 */
export function stubCalendar(now = new Date()) {
  const day = new Date(now.getTime() + 4 * 3600_000); // Asia/Muscat has no daylight saving
  const at = (days, hourUtc) => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + days, hourUtc, 0));
  const ev = (uid, title, start, hours, extra = '') =>
    ['BEGIN:VEVENT', `UID:${uid}@stub.test`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + hours * 3600_000))}`, `SUMMARY:${title}`, extra, 'END:VEVENT'].filter(Boolean).join('\r\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Acme//Stub calendar//EN',
    'X-WR-CALNAME:Acme personal',
    ev('dentist', 'Dentist (stub)', at(0, 15), 1, 'LOCATION:Acme clinic'),
    ev('school', 'School pickup (stub)', at(1, 10), 1),
    ev('gym', 'Gym (stub)', at(-7, 14), 1, 'RRULE:FREQ=WEEKLY;COUNT=6'),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function startCalendarStub(port) {
  const log = [];
  const server = http.createServer((req, res) => {
    const path = (req.url || '/').split('?')[0];
    if (path === '/__log') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(log));
      return;
    }
    log.push({ path, cookie: !!req.headers.cookie, authorization: !!req.headers.authorization });
    if (path === '/acme-personal.ics') {
      res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8' });
      res.end(stubCalendar());
    } else if (path === '/page.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>Not a calendar</title><p>Hello</p>');
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
    }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    console.log(`calendar stub on http://127.0.0.1:${port}`);
    resolve({ close: () => new Promise((r) => server.close(r)), log });
  }));
}
