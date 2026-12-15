/**
 * Several doors per room (owner, Dec 2026: "One meeting room can have multiple doors, so multiple screens can be
 * installed") end to end. Runs against a LIVE server + database (seeded: admin@mico360.test, omar and sara, password
 * Password1!):
 *   E2E_BASE=http://localhost:4000/api/v1 EMAIL_OUTBOX_DIR=<the server's outbox> node e2e/multi-door-e2e.mjs
 * Steps: a room with three door screens (one name refused because the room already has it, whatever its capitals;
 * Rename) → all three paired and connected live → each screen's status names it and counts three → Book now at one
 * door reaches the others at once (door:changed) → Extend and End early pressed at two doors at the same moment count
 * once (the other is told plainly) → the booking's history says which door → wrong PINs for a person at two doors add
 * up and lock that person at every door, while someone else still uses them → Turn off one screen: it is cut off, the
 * others keep working → the Door screen health report lists the room's screens together, the room card counts them.
 * Exit code 0 = all passed. It turns its screens off and archives its room at the end (the building stays).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { io } from 'socket.io-client';

const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const ORIGIN = new URL(BASE).origin;
/** Since 1.24 the administrator signs in with a code: the development server's EMAIL_OUTBOX_DIR holds the email. */
const OUTBOX = process.env.EMAIL_OUTBOX_DIR ?? '';
const RUN = Date.now().toString(36).slice(-5);
let pass = 0;
let fail = 0;
const ck = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name} ${extra}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (v) => JSON.stringify(v).slice(0, 240);

async function api(method, path, token, body, doorToken) {
  const headers = {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(doorToken ? { 'x-door-token': doorToken } : {}),
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
  };
  const r = await fetch(`${BASE}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
}
const door = (token, method, path, body) => api(method, path, null, body, token);

async function login(identifier) {
  const r = await api('POST', '/auth/login', null, { identifier, password: 'Password1!', acceptChallenge: true });
  const ch = r.body?.data?.challenge;
  if (!ch) return r.body?.data?.accessToken;
  if (!OUTBOX) throw new Error('Set EMAIL_OUTBOX_DIR to the server\'s email outbox: the administrator signs in with a code.');
  const file = readdirSync(OUTBOX).filter((n) => n.endsWith('.txt')).sort().pop();
  const code = /\b(\d{6})\b/.exec(readFileSync(join(OUTBOX, file), 'utf8'))?.[1];
  const v = await api('POST', '/auth/challenge/verify', null, { challenge: ch.token, code });
  return v.body?.data?.accessToken;
}

async function main() {
  const admin = await login('admin@mico360.test');
  ck('the administrator signs in', !!admin);
  const omar = (await api('GET', '/users/me', await login('omar'))).body?.data;
  const sara = (await api('GET', '/users/me', await login('sara'))).body?.data;
  ck('omar and sara are there', !!omar?.id && !!sara?.id);

  // ── A room with three doors ──
  const b = await api('POST', '/admin/buildings', admin, { companies: 'all', name: `Door test ${RUN}`, timeZone: 'Asia/Muscat' });
  const r = await api('POST', '/admin/rooms', admin, { buildingId: b.body?.data?.id, name: 'Big Hall', capacity: 40, doorBookNow: true, doorCheckIn: true, doorEndEarly: true, doorExtend: true, doorIdentify: 'ANYONE' });
  const roomId = r.body?.data?.id;
  ck('a building and a room', b.status === 201 && r.status === 201, short(r.body));

  const screens = [];
  for (const name of ['North door', 'South door', 'Garden door']) {
    const t = await api('POST', '/admin/room-tablets', admin, { roomId, name });
    const p = await door(null, 'POST', '/door/pair', { code: t.body?.data?.code, appVersion: 'e2e' });
    screens.push({ name, id: t.body?.data?.tablet?.id, token: p.body?.data?.token });
  }
  ck('three screens added and paired', screens.every((s) => s.id && s.token?.startsWith('rdt_')));
  const dup = await api('POST', '/admin/room-tablets', admin, { roomId, name: '  north DOOR ' });
  ck('a name the room already has is refused, whatever its capitals', dup.status === 409 && dup.body?.error?.message === 'This room already has a door screen called “North door”. Give this one another name.', short(dup.body));
  const ren = await api('PATCH', `/admin/room-tablets/${screens[2].id}`, admin, { name: 'East door' });
  ck('Rename: Garden door → East door', ren.status === 200 && ren.body?.data?.name === 'East door', short(ren.body));
  screens[2].name = 'East door';
  const renDup = await api('PATCH', `/admin/room-tablets/${screens[2].id}`, admin, { name: 'South Door' });
  ck('Rename to a name the room has is refused', renDup.status === 409, short(renDup.body));
  const list = await api('GET', `/admin/room-tablets?roomId=${roomId}`, admin);
  ck('the room lists its three screens, all online', list.body?.data?.length === 3 && list.body.data.every((t) => t.state === 'ONLINE'), short(list.body));

  // ── Live: every screen hears about a change at any door ──
  const heard = screens.map(() => []);
  const sockets = screens.map((s, i) => {
    const so = io(ORIGIN, { auth: { doorToken: s.token }, transports: ['websocket'] });
    so.onAny((ev) => heard[i].push({ ev, at: Date.now() }));
    return so;
  });
  for (let i = 0; i < 40 && !sockets.every((s) => s.connected); i++) await sleep(100);
  ck('all three screens connected live', sockets.every((s) => s.connected));

  const st = await Promise.all(screens.map((s) => door(s.token, 'GET', '/door/status')));
  ck('each screen’s status names it and counts three screens', st.every((x, i) => x.body?.data?.screen?.name === screens[i].name && x.body.data.screen.count === 3), short(st.map((x) => x.body?.data?.screen)));

  const t0 = Date.now();
  const booked = await door(screens[0].token, 'POST', '/door/actions', { action: 'BOOK_NOW', minutes: 30 });
  ck('Book now at North door', booked.status === 200, short(booked.body));
  await sleep(700);
  ck('every screen hears it at once (door:changed)', heard.every((h) => h.some((e) => e.ev === 'door:changed' && e.at - t0 < 700)), short(heard.map((h) => h.map((e) => [e.ev, e.at - t0]))));
  const southSees = await door(screens[1].token, 'GET', '/door/status');
  const bookingId = southSees.body?.data?.current?.id;
  ck('South door shows the booking made at North door', southSees.body?.data?.state === 'BUSY' && southSees.body.data.current?.atDoor === true, short(southSees.body?.data?.current));

  // ── Pressed at two doors at the same moment: counted once ──
  const ext = await Promise.all([1, 2].map((i) => door(screens[i].token, 'POST', '/door/actions', { action: 'EXTEND', minutes: 15 })));
  const extOk = ext.filter((x) => x.status === 200);
  ck('Extend at two doors at once: once', extOk.length === 1 && ext.some((x) => x.body?.error?.code === 'ALREADY_CHANGED'), short(ext.map((x) => x.body)));
  const after = await door(screens[0].token, 'GET', '/door/status');
  ck('the booking is 15 minutes longer, not 30', after.body?.data?.current && Date.parse(after.body.data.current.endAt) - Date.parse(after.body.data.current.startAt) === 45 * 60_000, short(after.body?.data?.current));
  const end = await Promise.all([0, 1].map((i) => door(screens[i].token, 'POST', '/door/actions', { action: 'END_EARLY' })));
  ck('End early at two doors at once: one ends it, the other is told plainly', end.filter((x) => x.status === 200).length === 1 && end.some((x) => x.status === 409 && x.body?.error?.code === 'ALREADY_ENDED' && x.body.error.message === 'This booking already ended.'), short(end.map((x) => x.body)));

  const hist = await api('GET', `/reports/rooms/bookings/${bookingId}/history`, admin);
  const steps = hist.body?.data?.steps ?? [];
  const lines = steps.map((s) => `${s.what}: ${s.details.join(' | ')}`);
  ck('the history says which door: booked at North door', steps[0]?.what === 'Booked now' && steps[0].details.includes('At North door'), short(lines));
  ck('… extended at South or East door, ended early once at North or South door', steps.filter((s) => s.what === 'Extended').length === 1 && steps.find((s) => s.what === 'Extended')?.details.some((d) => /^At (South|East) door$/.test(d)) && steps.filter((s) => s.what === 'Ended early').length === 1 && steps.find((s) => s.what === 'Ended early')?.details.some((d) => /^At (North|South) door$/.test(d)), short(lines));

  // ── Wrong PINs for one person add up across the room's doors ──
  const pinRoom = await api('PATCH', `/admin/rooms/${roomId}`, admin, { buildingId: b.body.data.id, name: 'Big Hall', capacity: 40, doorBookNow: true, doorCheckIn: true, doorEndEarly: true, doorExtend: true, doorIdentify: 'PIN' });
  ck('the room now asks for a PIN', pinRoom.status === 200, short(pinRoom.body));
  const again = await door(screens[2].token, 'POST', '/door/actions', { action: 'BOOK_NOW', minutes: 30 });
  ck('Book now again (no PIN needed for Book now)', again.status === 200, short(again.body));
  const wrong = [];
  for (const i of [0, 0, 0, 1]) wrong.push((await door(screens[i].token, 'POST', '/door/actions', { action: 'EXTEND', minutes: 15, userId: omar.id, pin: '9999' })).body?.error?.code);
  ck('four wrong PINs for omar (three at North, one at South): wrong PIN each time', wrong.every((c) => c === 'WRONG_PIN'), short(wrong));
  const fifth = await door(screens[1].token, 'POST', '/door/actions', { action: 'EXTEND', minutes: 15, userId: omar.id, pin: '9999' });
  ck('the fifth, at South door, locks omar', fifth.status === 429 && fifth.body?.error?.code === 'PIN_LOCKED', short(fifth.body));
  const right = await Promise.all([0, 2].map((i) => door(screens[i].token, 'POST', '/door/actions', { action: 'EXTEND', minutes: 15, userId: omar.id, pin: '1234' })));
  ck('omar is locked at North and East door too, even with his right PIN', right.every((x) => x.body?.error?.code === 'PIN_LOCKED'), short(right.map((x) => x.body)));
  const other = await door(screens[1].token, 'POST', '/door/actions', { action: 'EXTEND', minutes: 15, userId: sara.id, pin: '1234' });
  ck('sara still uses South door', other.status === 200, short(other.body));

  // ── Turn off one screen ──
  const off = await api('DELETE', `/admin/room-tablets/${screens[2].id}`, admin);
  await sleep(500);
  ck('East door turned off: cut off at once', off.status === 204 && !sockets[2].connected && heard[2].some((e) => e.ev === 'door:unpaired'));
  const still = await Promise.all(screens.map((s) => door(s.token, 'GET', '/door/status')));
  ck('North and South door keep working; East door is refused', still[0].status === 200 && still[1].status === 200 && still[2].status === 401);
  ck('… and now count two screens', still[0].body?.data?.screen?.count === 2, short(still[0].body?.data?.screen));
  const reuse = await api('POST', '/admin/room-tablets', admin, { roomId, name: 'East door' });
  ck('a turned-off screen’s name can be used again', reuse.status === 201, short(reuse.body));
  if (reuse.body?.data?.tablet?.id) await api('DELETE', `/admin/room-tablets/${reuse.body.data.tablet.id}`, admin);

  // ── Reports and the room card ──
  const rep = await api('GET', '/reports/rooms/tablets', admin);
  const mine = (rep.body?.data?.rows ?? []).filter((x) => x.room.startsWith(`Big Hall · Door test ${RUN}`));
  ck('Door screen health lists the room’s screens together, by name', mine.map((x) => x.name).join(',') === 'North door,South door', short(mine));
  const rows = rep.body?.data?.rows ?? [];
  const sorted = rows.every((x, i) => i === 0 || rows[i - 1].room.localeCompare(x.room, 'en', { sensitivity: 'base', numeric: true }) <= 0);
  ck('… and the report is sorted by room', sorted);
  const cards = await api('GET', '/admin/rooms', admin);
  ck('the room card counts two paired screens', cards.body?.data?.find((x) => x.id === roomId)?.pairedScreens === 2);

  // Tidy up: the screens off, the room archived.
  for (const s of screens.slice(0, 2)) await api('DELETE', `/admin/room-tablets/${s.id}`, admin);
  await api('PATCH', `/admin/rooms/${roomId}`, admin, { archived: true });
  sockets.forEach((s) => s.close());
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
