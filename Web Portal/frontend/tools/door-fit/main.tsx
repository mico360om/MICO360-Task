/**
 * Door screen fit check (owner rule, 4 Dec 2026): every door screen fits the whole screen with no scrollbars at any
 * size. This page draws the real door page parts with a busy day (12 bookings, long titles, private ones) and no
 * server: ?t=<template>&s=busy|free|soon|empty|offline|pin|keypad|staff|qr|week|pair|loading. 1.34.0: &brand=1 —
 * the building's home company has a (wide, demo) logo. Run the check with
 * D:/mico-release/audit-tools/door-fit-check.mjs against `npx vite` serving this folder.
 */
import '../../src/index.css';
import { createRoot } from 'react-dom/client';
import { DoorScreen } from '../../src/components/rooms/DoorScreen';
import { DoorLoading, DoorRoot, PairForm } from '../../src/pages/DoorPage';
import type { DoorBooking, DoorStaff, DoorStatus } from '../../src/api/rooms';
import { FACILITIES } from '../../src/components/rooms/room-facilities';
import { setLanguage } from '../../src/lib/i18n';
import type { Lang } from '../../src/lib/i18n/core';

const p = new URLSearchParams(location.search);
const template = p.get('t') ?? 'classic';
const s = p.get('s') ?? 'busy';
// Door designs pass (Dec 2026): &seat=<SEATING_STYLE|none> (default BOARDROOM), &plan=1 (a floor plan picture),
// &doors=2 (two screens: the door name chip), &display=1 (display only: every button off), &short=1 (short
// titles), &cap=0 (no seats set), &week=1 (opens Next 7 days).
const seat = p.get('seat') ?? 'BOARDROOM';
const displayOnly = p.get('display') === '1';
// Facilities pass (16 Dec 2026): &fac=none (no facilities), &fac=<n> (the first n of the common list, 16 at most;
// &fac=7 is the owner's screenshot), &fac=all (all 16 + two typed-in extras). &lang=ar draws the door in Arabic.
const fac = p.get('fac');
const equipment = fac === 'none' ? [] : fac === 'all' ? [...FACILITIES.map((f) => f.name), 'Plant wall', 'Piano'] : fac ? FACILITIES.slice(0, Number(fac)).map((f) => f.name) : ['Display', 'Video call', 'Wi-Fi', 'Whiteboard', 'Speakerphone'];
const NOW = new Date('2026-12-04T07:12:00.000Z'); // 11:12 AM in Muscat
const at = (hhmm: string) => new Date(`2026-12-04T${hhmm}:00+04:00`).toISOString();
const companies = [
  { id: 'c1', name: 'Contoso Ltd', logoUrl: null },
  { id: 'c2', name: 'Fabrikam Engineering and Construction Services', logoUrl: null },
  { id: 'c3', name: 'Northwind Traders', logoUrl: null },
];
const names = ['Omar Haddad', 'Sara Nasser', 'Khalid Al Balushi', 'Mariam Al Hinai', 'Yusuf Rahman', 'Layla Hassan', 'Ahmed Al Farsi', 'Noor Saleh'];
const titles = p.get('short') ? ['Budget call', 'Design review', 'Stand-up', 'Site visit', 'Planning'] : [
  'Weekly site progress meeting with the main contractor and the design consultants',
  'Interview with the shortlisted structural engineering candidates for the new tower project',
  'Budget call',
  'Quarterly project review and steering committee decisions on the phase two scope',
  'Design coordination',
  'Safety walk-through briefing',
  'Procurement plan for long-lead mechanical and electrical equipment packages',
  'Client presentation rehearsal',
  'Commissioning workshop',
  'Lessons learned',
];
const people = names.map((name, i) => ({ id: `p${i}`, name }));
const slots: Array<[string, string]> = [
  ['07:00', '07:45'], ['08:00', '08:30'], ['08:30', '09:30'], ['09:30', '10:15'], ['10:30', '10:55'], ['11:00', '12:00'],
  ['12:15', '13:00'], ['13:00', '13:45'], ['14:00', '15:00'], ['15:00', '16:30'], ['16:30', '17:15'], ['17:30', '18:30'], ['18:30', '19:30'],
];
const booking = (i: number): DoorBooking => {
  const priv = i === 7 || i === 10;
  const [from, to] = slots[i]!;
  return {
    id: `b${i}`,
    title: priv ? 'Booked' : titles[i % titles.length]!,
    organizerName: priv ? null : names[i % names.length]!,
    startAt: at(from),
    endAt: at(to),
    status: i === 5 ? 'CHECKED_IN' : 'CONFIRMED',
    private: priv,
    people: priv ? [] : s === 'pin' || s === 'keypad' ? people : people.slice(0, 2),
    company: priv ? null : companies[i % companies.length]!,
    atDoor: s === 'staff' && i === 5,
  };
};
const day = slots.map((_, i) => booking(i));
const current = s === 'free' || s === 'soon' || s === 'empty' ? null : day[5]!;
const today = s === 'empty' ? [] : s === 'free' ? day.filter((_, i) => i !== 5 && i !== 6) : s === 'soon' ? day.filter((_, i) => i !== 5) : day;
const status: DoorStatus = {
  room: {
    id: 'r1', name: 'Executive Boardroom 01 — North Wing', label: 'Executive Boardroom 01 — North Wing · Muscat Headquarters Tower', colour: null,
    timeZone: 'Asia/Muscat', capacity: p.get('cap') === '0' ? null : 14, seatingStyle: seat === 'none' ? null : (seat as NonNullable<DoorStatus['room']['seatingStyle']>), floor: '12',
    equipment, coverUrl: null, floorPlanUrl: p.get('plan') ? '/tools/door-fit/floor-plan.svg' : null,
  },
  door: displayOnly
    ? { bookNow: false, checkIn: false, endEarly: false, extend: false, identify: 'ANYONE', checkInGrace: 10 }
    : { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: s === 'qr' ? 'QR' : 'PIN', checkInGrace: 10 },
  now: NOW.toISOString(),
  state: current ? 'BUSY' : s === 'soon' ? 'SOON' : 'FREE',
  current,
  next: today.find((b) => new Date(b.startAt) > NOW) ?? null,
  today,
  bookNow: current || displayOnly ? [] : [15, 30, 60],
  bookNowUntil: null,
  checkInId: s === 'soon' && !displayOnly ? 'b6' : null,
  extend: current && !displayOnly ? [15, 30] : [],
  screen: p.get('doors') ? { name: 'North door', count: 2 } : null,
  template,
  homeCompany: p.get('brand') ? { id: 'h1', name: 'Northwind Traders', logoUrl: `${location.origin}/tools/door-fit/brand-logo.svg` } : null,
};
const staff: DoorStaff[] = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, name: `${names[i % names.length]} ${i + 1}`, avatarUrl: null, jobTitle: i % 3 ? 'Senior Project Engineer — Mechanical' : null }));

const shift = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();

// Weather (16 Dec 2026): shown by default (a long city and long words: the hardest fit); &weather=0 hides it,
// &wcode=95 picks the weather code.
// Weather week (18 Dec 2026): with the 7 days (the widest numbers: two digits and a minus); &days=0 leaves them out.
const weekDays = Array.from({ length: 7 }, (_, i) => ({ date: shift(NOW.toISOString(), i).slice(0, 10), code: [96, 61, 3, 2, 71, 95, 0][i]!, high: [33.2, 44.6, 38, -2.4, -11.6, 29.9, 31][i]!, low: [24.6, 31.2, 27, -10.6, -18.2, 22.4, 23][i]!, rainChance: [80, 10, 0, 40, 95, 70, 5][i]! }));
const weather =
  p.get('weather') === '0'
    ? null
    : { place: 'Salalah, Dhofar Governorate, Oman', temperature: 31.4, code: Number(p.get('wcode') ?? 96), isDay: true, high: 33.2, low: 24.6, feelsLike: 35.1, humidity: 61, wind: 14.2, rainChance: 80, uv: 9.1, sunrise: '06:50', sunset: '17:21', days: p.get('days') === '0' ? [] : weekDays, observedAt: NOW.toISOString(), stale: false };

function App() {
  if (s === 'pair') return <PairForm onPaired={() => {}} />;
  if (s === 'loading') return <DoorLoading online={false} />;
  return (
    <DoorRoot>
      <DoorScreen
        status={status}
        online={s !== 'offline'}
        fixedNow={NOW}
        weather={weather}
        act={() => new Promise(() => {})}
        qr={async () => ({ token: 'qr1', url: 'https://example.invalid/door/confirm/qr1', expiresAt: at('11:30') })}
        qrState={async () => ({ done: false, expired: false, result: null })}
        staff={async () => ({ people: staff, more: true })}
        // Owner, 5 Dec 2026: the Next 7 days list (?s=week opens it) — the busy day, then six more with some free.
        // Owner, 16 Dec 2026: the language button switches the screen (&langsave=later: as if offline — the note).
        changeLanguage={async (next: Lang) => {
          await setLanguage(next);
          return p.get('langsave') === 'later' ? 'later' : 'saved';
        }}
        week={async () => ({
          timeZone: 'Asia/Muscat',
          days: ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'].map((day, i) => ({
            day,
            bookings: i % 3 === 2 ? [] : status.today.slice(i === 0 ? 0 : i, i === 0 ? 6 : i + 2 + (i % 2)).map((b) => ({ ...b, id: `${day}-${b.id}`, startAt: shift(b.startAt, i), endAt: shift(b.endAt, i) })),
          })),
        })}
      />
    </DoorRoot>
  );
}
const lang = p.get('lang') === 'ar' ? 'ar' : 'en';
void setLanguage(lang).finally(() => createRoot(document.getElementById('root')!).render(<App />));
