import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Prisma, type PrismaClient, type RoomBookingStatus } from '@prisma/client';
import { faceUrlOf } from '../../lib/avatar-face';
import { ConflictError, ForbiddenError, HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { HOLDING, checkInWindow, doorState, openHoursOf, overlaps, roomLabel, ruleProblem, wallTime } from './room-rules';
import { companiesOfRoom, type RoomNotice, type RoomViewer, type Rooms } from './rooms';
import { effectiveTemplate, readDefaultTemplate, type DoorTemplate } from './door-templates';
import { rolesSatisfying } from '../auth/company-manager';

/**
 * 1.28 Meeting rooms stage 1b (design 2026-12-03 v2, rules 3, 8 and 9): the door. Personal room PINs (owner change
 * 3 Dec: each person chooses 4–6 digits, everyone starts with 1234, not unique — at the door the person taps their
 * name from the booking's people, then types their PIN; Book now needs no PIN), door
 * screens (a tablet or any browser) paired to one room with a one-time code, what the door shows, the door
 * actions (Book now, Check in, End early, Extend) with the room's way of telling who is at the door (PIN,
 * anyone, or a QR code confirmed on a signed-in phone), and the sweep that runs every minute (undecided
 * bookings declined at their start, rooms nobody checked in to released, drafts holding a room reminded,
 * screens gone quiet reported to the administrators).
 */

export type DoorAction = 'BOOK_NOW' | 'CHECK_IN' | 'END_EARLY' | 'EXTEND';
export const DOOR_ACTIONS: readonly DoorAction[] = ['BOOK_NOW', 'CHECK_IN', 'END_EARLY', 'EXTEND'];

export interface DoorTablet {
  id: string;
  roomId: string;
  name: string;
  createdById: string;
}

export interface DoorBooking {
  id: string;
  /** "Booked" when private. */
  title: string;
  /** null when private, or booked at the door (the screen's administrator's booking). */
  organizerName: string | null;
  startAt: string;
  endAt: string;
  status: RoomBookingStatus;
  private: boolean;
  /**
   * Who can act on it at the door (tap your name, then your PIN): the organizer and the invited people who haven't
   * declined (a room-only booking: its booker), working staff accounts only. Filled for the current and next
   * booking only (the rest of the day: empty). A private booking shows only its organizer, by first name.
   */
  people: DoorPerson[];
  /**
   * Door design (4 Dec): the company of whoever booked — its name and logo (bookerCompany). null for a private
   * booking, one made at the door, or when no company is known; logoUrl null: the door shows the name's initials.
   */
  company: DoorCompany | null;
  /**
   * Owner, 5 Dec 2026: the project the booking is for (its name) — the booking's own, else its meeting's. null: none,
   * a private booking, or one made at the door.
   */
  project: string | null;
  /**
   * Owner 4 Dec: booked at the door (Book now). Its "Who are you?" lists every active staff member who may book
   * the room (GET /door/people), not only the booking's people.
   */
  atDoor: boolean;
}

/** Owner 4 Dec: one person in the door's "Who are you?" list for a booking made at the door. */
export interface DoorStaff {
  id: string;
  name: string;
  /**
   * Owner decision (Dec 2026): their job title, shown small under the name (two people with one name can tell
   * themselves apart); null: none (no line). Never their username (a login name doesn't belong on a public screen).
   */
  jobTitle: string | null;
  /** Their small profile picture (/uploads/faces/…, public like every photo), or null: initials. */
  avatarUrl: string | null;
}
/** The most names one list answer carries (type to narrow it). */
export const DOOR_PEOPLE_MAX = 60;

export interface DoorCompany {
  id: string;
  name: string;
  /** A stored logo (/uploads/…, public like every company logo) or a web address; null: none. */
  logoUrl: string | null;
}

/** Only our own stored files (/uploads/…) or a web address reach the door as a logo. */
const doorLogo = (url: string | null | undefined): string | null => (url && (/^\/uploads\/[^\s]+$/.test(url) || /^https?:\/\/[^\s]+$/i.test(url)) ? url : null);

/**
 * Door design (4 Dec): whose logo the door shows for a booking. A meeting: its project's main company, else the
 * meeting's own company. Otherwise (a room-only booking, or a meeting with neither): the organizer's main company,
 * else their only company. Never for a private booking, nor one made at the door (Book now is the screen's
 * administrator's, not the person standing there).
 */
export function bookerCompany(c: {
  private?: boolean;
  atDoor?: boolean;
  /** Owner, 5 Dec 2026: the company a room booking was made for (chosen in Book a room) — before the organizer's. */
  bookingCompany?: DoorCompany | null;
  projectCompany?: DoorCompany | null;
  meetingCompany?: DoorCompany | null;
  organizerPrimary?: DoorCompany | null;
  organizerCompanies?: DoorCompany[];
}): DoorCompany | null {
  if (c.private || c.atDoor) return null;
  const only = c.organizerCompanies?.length === 1 ? c.organizerCompanies[0] : null;
  const pick = c.bookingCompany ?? c.projectCompany ?? c.meetingCompany ?? c.organizerPrimary ?? only ?? null;
  return pick ? { id: pick.id, name: pick.name, logoUrl: doorLogo(pick.logoUrl) } : null;
}

/**
 * 1.34.0 door design: the building's home company — the brand the door shows (its logo beside the MICO360 mark;
 * none: the MICO360 logo alone). The same logo rule as a booker's company.
 */
export function doorHomeCompany(c: DoorCompany | null | undefined): DoorCompany | null {
  return c ? { id: c.id, name: c.name, logoUrl: doorLogo(c.logoUrl) } : null;
}

/** Owner, 5 Dec 2026: the project name the door shows for a booking (see DoorBooking.project). */
export function doorProject(c: { private?: boolean; atDoor?: boolean; bookingProject?: string | null; meetingProject?: string | null }): string | null {
  if (c.private || c.atDoor) return null;
  return c.bookingProject?.trim() || c.meetingProject?.trim() || null;
}

export interface DoorPerson {
  id: string;
  name: string;
}

/** Owner, 5 Dec 2026: the door's "Next 7 days" list (look only). day: YYYY-MM-DD in the building's time. */
export interface DoorWeek {
  timeZone: string;
  days: Array<{ day: string; bookings: DoorBooking[] }>;
}
const WEEK_DAYS = 7;

export interface DoorStatus {
  /** seatingStyle (door redesign Dec 2026): shown in the door's top bar ("HQ · 12 seats · Boardroom"); null: not set. */
  room: {
    id: string;
    name: string;
    label: string;
    colour: string | null;
    timeZone: string;
    capacity: number | null;
    seatingStyle: string | null;
    /** Door screen templates (Dec 2026): the room's facts some templates show — floor, equipment, cover photo, plan. */
    floor: string | null;
    equipment: string[];
    coverUrl: string | null;
    floorPlanUrl: string | null;
  };
  /** Door screen templates (Dec 2026): the layout the screen draws (the room's own, else the site default). */
  template: DoorTemplate;
  /** Arabic version (Dec 2026): the language the screen shows (the room's Screen language). */
  language: 'en' | 'ar';
  /** 1.34.0: the building's home company (its name and logo) — the door's brand; null: the MICO360 logo only. */
  homeCompany: DoorCompany | null;
  door: { bookNow: boolean; checkIn: boolean; endEarly: boolean; extend: boolean; identify: 'PIN' | 'ANYONE' | 'QR'; checkInGrace: number };
  now: string;
  state: 'FREE' | 'BUSY' | 'SOON';
  current: DoorBooking | null;
  next: DoorBooking | null;
  /** The rest of today (in the building's time), the current booking first. */
  today: DoorBooking[];
  /**
   * Book now: the lengths (minutes) that fit whole before the next booking, the room's closing time and its longest
   * booking (QA 1.28 #6: never one cut short).
   */
  bookNow: number[];
  /**
   * Book now when no length fits but the room is free for at least its shortest booking (5 minutes or the room's
   * minimum): "Book until <time>" — this end (ISO); sent as Book now with no minutes. null: not offered.
   */
  bookNowUntil: string | null;
  /** The booking that can be checked in to now, if any. */
  checkInId: string | null;
  /** Extend: the minutes the current booking can be made longer by. */
  extend: number[];
  /** The room's open hours in the building's time (the door app dims outside them); nulls: no limit. */
  hours: { openFrom: number | null; openUntil: number | null; openDays: number[] | null };
  /**
   * Several doors per room (Dec 2026): this screen's own name and how many screens the room has (paired, not turned
   * off) — the door shows its name when there are several. null: not a screen (the administrator's preview).
   */
  screen: { name: string; count: number } | null;
}

export interface TabletRow {
  id: string;
  roomId: string;
  roomLabel: string;
  name: string;
  state: 'WAITING' | 'ONLINE' | 'OFFLINE' | 'REVOKED';
  pairedAt: string | null;
  lastSeenAt: string | null;
  battery: number | null;
  appVersion: string | null;
  codeExpiresAt: string | null;
}

export interface DoorDeps {
  prisma: PrismaClient;
  rooms: Rooms;
  /** Key for the PINs' keyed hash (from the server's secret). */
  pinKey: string;
  /** The website's address (the QR codes open `<appUrl>/door/confirm/<code>`). */
  appUrl: string;
  notify?(n: RoomNotice): Promise<void>;
  history?(entry: { meetingId: string; actorId: string | null; action: string; newValue: unknown }): Promise<void>;
  /** A revoked screen's live connection is closed. */
  onTabletRevoked?(tabletId: string): void;
  /** Owner, 16 Dec 2026: the room changed at a door (its Screen language) — its other screens read it again. */
  onRoomChanged?(roomIds: string[]): void;
  now?(): Date;
}

/** A door screen's languages (rooms.doorLanguage): English or Arabic — there is no "automatic" value. */
export const DOOR_LANGUAGES = ['en', 'ar'] as const;
export type DoorLanguage = (typeof DOOR_LANGUAGES)[number];
/** The languages in words (the audit log). */
const DOOR_LANGUAGE_WORDS: Record<DoorLanguage, string> = { en: 'English', ar: 'Arabic' };

/** Five wrong PINs lock that screen for five minutes. */
export const PIN_TRIES = 5;
export const PIN_LOCK_MS = 5 * 60_000;
export const PAIRING_MS = 15 * 60_000;
export const QR_MS = 2 * 60_000;
/** A screen not heard from for this long is reported to the administrators. */
export const OFFLINE_AFTER_MS = 10 * 60_000;
/** A screen heard from within this time shows as Online. */
export const ONLINE_WITHIN_MS = 3 * 60_000;
/** 1.34.1: the sweep releases an unchecked booking only this soon after its check-in time ended. */
export const RELEASE_WITHIN_MS = 5 * 60_000;
/** Owner, 5 Dec 2026: 15 min, 30 min, 45 min, 1 hour, 1.5 hours and 2 hours (only the ones that fit are offered). */
const BOOK_NOW_MINUTES = [15, 30, 45, 60, 90, 120];
/** A door booking is at least this long (or the room's own shortest booking, when longer). */
const BOOK_NOW_MIN = 5;

/**
 * QA 1.28 #6: what Book now offers from `start` (a whole minute): the lengths whose whole slot fits, and — when none
 * does — "until" the last minute the room is free, if that is at least `minMinutes`. `fits(end)` says whether
 * start → end can be booked (no booking in the way with the room's buffer, within its hours and longest booking).
 */
export function bookNowChoices(start: Date, fits: (end: Date) => boolean, minMinutes = BOOK_NOW_MIN): { lengths: number[]; until: Date | null } {
  const longest = Math.max(...BOOK_NOW_MINUTES);
  let free = 0;
  for (let m = 1; m <= longest; m++) {
    if (!fits(new Date(start.getTime() + m * 60_000))) break;
    free = m;
  }
  const lengths = BOOK_NOW_MINUTES.filter((m) => m <= free && m >= minMinutes);
  const until = !lengths.length && free >= minMinutes ? new Date(start.getTime() + free * 60_000) : null;
  return { lengths, until };
}
const EXTEND_MINUTES = [15, 30];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** A room's screens that count: paired and not turned off. */
const PAIRED_SCREEN = { pairedAt: { not: null }, revokedAt: null } as const;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** "K7QM-2XPA" → "K7QM2XPA" (spaces, dashes and case don't matter). */
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

export class DoorError extends HttpError {}

/** Everyone's room PIN until they choose their own (owner: the rooms are for internal use only). */
export const DEFAULT_PIN = '1234';
/** A chosen room PIN: 4 to 6 digits. */
export const PIN_PATTERN = /^\d{4,6}$/;

/**
 * A suspended, stopped or deleted account's chosen room PIN goes (called from the account's deactivate/delete hook):
 * it is back to the starting 1234, which still doesn't work for it — only working accounts act at the door.
 */
export async function forgetRoomPin(prisma: PrismaClient, userId: string): Promise<void> {
  await prisma.roomPin.deleteMany({ where: { userId } });
}
const wrongPin = () => new DoorError('That PIN didn’t work here. Your room PIN is on the Rooms page.', 'WRONG_PIN', 400);

export function createDoor(deps: DoorDeps) {
  const { prisma, rooms } = deps;
  const now = () => deps.now?.() ?? new Date();
  /** Keyed per person, so the same PIN chosen by two people gives two different hashes. */
  const pinHash = (userId: string, pin: string) => createHmac('sha256', deps.pinKey).update(`room-pin:${userId}:${pin}`).digest('hex');
  const isAdmin = (v: RoomViewer) => v.roles.includes('ADMIN');
  const mustBeAdmin = (v: RoomViewer) => {
    if (!isAdmin(v)) throw new ForbiddenError('Only administrators manage door screens.');
  };
  const clock = (d: Date, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);

  // ── Personal room PIN ──────────────────────────────────────────────────────
  /** isDefault: still the starting PIN 1234. */
  async function pinStatus(userId: string): Promise<{ isDefault: boolean; updatedAt: string | null }> {
    const p = await prisma.roomPin.findUnique({ where: { userId } });
    return { isDefault: !p, updatedAt: p?.updatedAt.toISOString() ?? null };
  }

  /** The person chooses their PIN (4–6 digits; two people may share one). Choosing 1234 is the starting PIN again. */
  async function setPin(userId: string, pin: string): Promise<void> {
    if (!PIN_PATTERN.test(pin)) throw new ValidationError('Your room PIN must be 4 to 6 digits.');
    if (pin === DEFAULT_PIN) return resetPin(userId);
    const hash = pinHash(userId, pin);
    await prisma.roomPin.upsert({ where: { userId }, create: { userId, pinHash: hash }, update: { pinHash: hash } });
  }

  /** Back to the starting PIN 1234. */
  async function resetPin(userId: string): Promise<void> {
    await prisma.roomPin.deleteMany({ where: { userId } });
  }

  /** Is this the person's PIN (their chosen one, else 1234)? */
  async function pinMatches(userId: string, pin: string): Promise<boolean> {
    if (!PIN_PATTERN.test(pin)) return false;
    const p = await prisma.roomPin.findUnique({ where: { userId } });
    if (!p) return pin === DEFAULT_PIN;
    const a = Buffer.from(pinHash(userId, pin), 'hex');
    const b = Buffer.from(p.pinHash, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  // ── Door screens (administrators) ──────────────────────────────────────────
  function newCode(): { code: string; hash: string } {
    let raw = '';
    for (let i = 0; i < 8; i++) raw += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
    return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, hash: sha256(raw) };
  }

  async function tabletRows(where: { roomId?: string }): Promise<TabletRow[]> {
    const rows = await prisma.roomTablet.findMany({ where, include: { room: { include: { building: { select: { name: true } } } } }, orderBy: [{ createdAt: 'asc' }] });
    const t = now().getTime();
    return rows.map((r) => ({
      id: r.id,
      roomId: r.roomId,
      roomLabel: roomLabel(r.room, r.room.building),
      name: r.name,
      state: r.revokedAt ? 'REVOKED' : !r.pairedAt ? 'WAITING' : r.lastSeenAt && t - r.lastSeenAt.getTime() <= ONLINE_WITHIN_MS ? 'ONLINE' : 'OFFLINE',
      pairedAt: r.pairedAt?.toISOString() ?? null,
      lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
      battery: r.battery,
      appVersion: r.appVersion,
      codeExpiresAt: !r.revokedAt && r.pairingCodeHash && r.pairingExpiresAt && r.pairingExpiresAt.getTime() > t ? r.pairingExpiresAt.toISOString() : null,
    }));
  }

  async function listTablets(v: RoomViewer, roomId?: string): Promise<TabletRow[]> {
    mustBeAdmin(v);
    return tabletRows(roomId ? { roomId } : {});
  }

  /** A screen's name: trimmed, at most 80 characters, never empty. */
  function screenName(raw: string): string {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!name) throw new ValidationError('Give the door screen a name.');
    return name;
  }

  /**
   * Several doors per room (Dec 2026): each screen in a room has its own name ("North door", "South door"), whatever
   * its capitals — so the offline bell, the report and the door itself say which one. A turned-off screen's name is
   * free again (a lost tablet's replacement keeps the name).
   */
  async function assertNameFree(roomId: string, name: string, exceptId?: string): Promise<void> {
    const others = await prisma.roomTablet.findMany({ where: { roomId, revokedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true, name: true } });
    const key = name.toLocaleLowerCase();
    const same = others.find((o) => o.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase() === key);
    if (same) throw new ConflictError(`This room already has a door screen called “${same.name}”. Give this one another name.`, 'SCREEN_NAME_TAKEN');
  }

  /** A new door screen for a room, with its one-time pairing code (valid 15 minutes). */
  async function createTablet(v: RoomViewer, input: { roomId: string; name: string }): Promise<{ tablet: TabletRow; code: string; expiresAt: string }> {
    mustBeAdmin(v);
    const name = screenName(input.name);
    await rooms.loadRoom(input.roomId);
    await assertNameFree(input.roomId, name);
    const { code, hash } = newCode();
    const expiresAt = new Date(now().getTime() + PAIRING_MS);
    const t = await prisma.roomTablet.create({ data: { roomId: input.roomId, name, createdById: v.id, pairingCodeHash: hash, pairingExpiresAt: expiresAt } });
    return { tablet: (await tabletRows({ roomId: input.roomId })).find((r) => r.id === t.id)!, code, expiresAt: expiresAt.toISOString() };
  }

  /** Several doors per room (Dec 2026): a screen's new name (unique in its room); the room's screens show it at once. */
  async function renameTablet(v: RoomViewer, tabletId: string, input: { name: string }): Promise<TabletRow> {
    mustBeAdmin(v);
    const name = screenName(input.name);
    const t = await prisma.roomTablet.findUnique({ where: { id: tabletId } });
    if (!t || t.revokedAt) throw new NotFoundError('That door screen no longer exists.');
    await assertNameFree(t.roomId, name, t.id);
    await prisma.roomTablet.update({ where: { id: tabletId }, data: { name } });
    rooms.changed([t.roomId]);
    return (await tabletRows({ roomId: t.roomId })).find((r) => r.id === t.id)!;
  }

  /** Another pairing code (the screen was reset, or the code ran out). Pairing again replaces the old token. */
  async function newPairingCode(v: RoomViewer, tabletId: string): Promise<{ code: string; expiresAt: string }> {
    mustBeAdmin(v);
    const t = await prisma.roomTablet.findUnique({ where: { id: tabletId } });
    if (!t || t.revokedAt) throw new NotFoundError('That door screen no longer exists.');
    const { code, hash } = newCode();
    const expiresAt = new Date(now().getTime() + PAIRING_MS);
    await prisma.roomTablet.update({ where: { id: tabletId }, data: { pairingCodeHash: hash, pairingExpiresAt: expiresAt } });
    return { code, expiresAt: expiresAt.toISOString() };
  }

  /** Turn a screen off for good: its token stops working at once (its live connection is closed). */
  async function revokeTablet(v: RoomViewer, tabletId: string): Promise<void> {
    mustBeAdmin(v);
    const t = await prisma.roomTablet.findUnique({ where: { id: tabletId } });
    if (!t) throw new NotFoundError('That door screen no longer exists.');
    await prisma.roomTablet.update({ where: { id: tabletId }, data: { revokedAt: now(), tokenHash: null, pairingCodeHash: null, pairingExpiresAt: null } });
    deps.onTabletRevoked?.(tabletId);
  }

  // ── The screen itself (its device token) ──────────────────────────────────
  /** The one-time code typed on the screen → its own long-lived token (shown once, kept hashed). */
  async function pair(code: string, info: { appVersion?: string | null } = {}): Promise<{ token: string; tablet: DoorTablet }> {
    const raw = normalizeCode(code);
    const t = raw.length === 8 ? await prisma.roomTablet.findUnique({ where: { pairingCodeHash: sha256(raw) } }) : null;
    if (!t || t.revokedAt || !t.pairingExpiresAt || t.pairingExpiresAt.getTime() < now().getTime()) {
      throw new DoorError('That code didn’t work. Ask an administrator for a new one (codes last 15 minutes).', 'PAIRING_CODE', 400);
    }
    const token = `rdt_${randomBytes(32).toString('base64url')}`;
    // 1.34.1 (review 7 Dec 2026, row 41): the code is claimed in one step — two screens typing it at the same moment:
    // the first pairs, the second is told the code didn't work (before, the second's token replaced the first's).
    const claimed = await prisma.roomTablet.updateMany({
      where: { id: t.id, pairingCodeHash: t.pairingCodeHash, revokedAt: null },
      data: { tokenHash: sha256(token), pairedAt: now(), lastSeenAt: now(), pairingCodeHash: null, pairingExpiresAt: null, offlineAlertedAt: null, appVersion: info.appVersion?.slice(0, 40) ?? t.appVersion },
    });
    if (!claimed.count) throw new DoorError('That code didn’t work. Ask an administrator for a new one (codes last 15 minutes).', 'PAIRING_CODE', 400);
    // Pairing again replaces the old token: the old device's live connection ends now (it goes back to pairing).
    if (t.tokenHash) deps.onTabletRevoked?.(t.id);
    return { token, tablet: { id: t.id, roomId: t.roomId, name: t.name, createdById: t.createdById } };
  }

  /**
   * An administrator's pairing code checked at the screen — never pairing anything (Leave kiosk mode on an unpaired
   * tablet: any live code; Unpair on a paired screen: that screen's own code). A good code is used up.
   */
  async function checkAdminCode(code: string, tablet: DoorTablet | null): Promise<void> {
    const raw = normalizeCode(code);
    const t = raw.length === 8 ? await prisma.roomTablet.findUnique({ where: { pairingCodeHash: sha256(raw) } }) : null;
    if (!t || t.revokedAt || !t.pairingExpiresAt || t.pairingExpiresAt.getTime() < now().getTime() || (tablet && t.id !== tablet.id)) {
      throw new DoorError('That code didn’t work. Ask an administrator for a new one (codes last 15 minutes).', 'PAIRING_CODE', 400);
    }
    const used = await prisma.roomTablet.updateMany({ where: { id: t.id, pairingCodeHash: t.pairingCodeHash }, data: { pairingCodeHash: null, pairingExpiresAt: null } });
    if (!used.count) throw new DoorError('That code didn’t work. Ask an administrator for a new one (codes last 15 minutes).', 'PAIRING_CODE', 400);
  }

  /** The screen unpairs itself with an administrator's code for it: its token stops working and it waits to be paired again (no offline alert). */
  async function unpairSelf(tablet: DoorTablet, code: string): Promise<void> {
    await checkAdminCode(code, tablet);
    await prisma.roomTablet.update({ where: { id: tablet.id }, data: { tokenHash: null, pairedAt: null, offlineAlertedAt: null } });
    // Security review (Dec 2026): its live connection is closed too, as when an administrator turns it off.
    deps.onTabletRevoked?.(tablet.id);
  }

  /** Which screen a token belongs to (null: unknown or turned off). */
  async function authenticate(token: string | undefined | null): Promise<DoorTablet | null> {
    if (!token || !token.startsWith('rdt_') || token.length > 100) return null;
    const t = await prisma.roomTablet.findUnique({ where: { tokenHash: sha256(token) } });
    if (!t || t.revokedAt) return null;
    return { id: t.id, roomId: t.roomId, name: t.name, createdById: t.createdById };
  }

  async function seen(tablet: DoorTablet, info: { battery?: number | null; appVersion?: string | null } = {}): Promise<void> {
    await prisma.roomTablet.update({
      where: { id: tablet.id },
      data: {
        lastSeenAt: now(),
        ...(info.battery !== undefined ? { battery: info.battery == null ? null : Math.max(0, Math.min(100, Math.round(info.battery))) } : {}),
        ...(info.appVersion ? { appVersion: info.appVersion.slice(0, 40) } : {}),
      },
    });
  }

  /**
   * Owner, 16 Dec 2026 ("change the language directly from the room display screen"): a tap on the door changes the
   * ROOM's Screen language for good — as if changed in Manage rooms — until someone taps again. Only the screen's own
   * room (a roomId that isn't its room — say, a screen paired again elsewhere — is refused). Kept in the audit log
   * with the screen's name; the room's other screens (and Manage rooms' View tablet screen) read the room again.
   */
  async function setLanguage(tablet: DoorTablet, input: { language: string; roomId?: string | null }): Promise<{ language: DoorLanguage }> {
    if (input.roomId && input.roomId !== tablet.roomId) throw new ForbiddenError('This screen can only change its own room.');
    if (!(DOOR_LANGUAGES as readonly string[]).includes(input.language)) throw new ValidationError('Pick English or Arabic.');
    const language = input.language as DoorLanguage;
    const room = await prisma.room.findUnique({ where: { id: tablet.roomId }, select: { id: true, name: true, doorLanguage: true } });
    if (!room) throw new NotFoundError('That room no longer exists.');
    const was: DoorLanguage = room.doorLanguage === 'ar' ? 'ar' : 'en';
    if (room.doorLanguage !== language) await prisma.room.update({ where: { id: room.id }, data: { doorLanguage: language } });
    if (was !== language) {
      await prisma.auditLog
        .create({
          data: {
            userId: null,
            action: 'door.language',
            module: 'rooms',
            entityId: room.id,
            oldValue: { room: room.name, language: DOOR_LANGUAGE_WORDS[was] },
            newValue: { room: room.name, language: DOOR_LANGUAGE_WORDS[language], changedFrom: 'door screen', screen: tablet.name },
          },
        })
        .catch(() => undefined);
      deps.onRoomChanged?.([room.id]);
    }
    return { language };
  }

  // ── What the door shows ────────────────────────────────────────────────────
  const COMPANY = { id: true, name: true, logoUrl: true } as const;
  async function roomBookings(roomId: string, from: Date, to: Date) {
    return prisma.roomBooking.findMany({
      where: { roomId, status: { in: [...HOLDING] }, startAt: { lt: to }, endAt: { gt: from } },
      include: {
        meeting: { select: { title: true, organizerId: true, createdById: true, projectId: true, company: { select: COMPANY }, attendees: { select: { userId: true, response: true } } } },
        organizer: { select: { firstName: true, lastName: true, primaryCompany: { select: COMPANY }, companies: { select: { company: { select: COMPANY } }, take: 2 } } },
        company: { select: COMPANY },
        project: { select: { name: true } },
      },
      orderBy: { startAt: 'asc' },
    });
  }
  type Row = Awaited<ReturnType<typeof roomBookings>>[number];

  /** The people the door lists for a booking (see DoorBooking.people). */
  async function doorPeople(b: Row, hidden: boolean): Promise<DoorPerson[]> {
    const ids = [b.organizerId];
    if (!hidden && b.meeting) {
      ids.push(b.meeting.organizerId);
      for (const a of b.meeting.attendees) if (a.userId && a.response !== 'DECLINED') ids.push(a.userId);
    }
    const unique = [...new Set(ids)];
    const users = await prisma.user.findMany({
      where: { id: { in: unique }, status: 'ACTIVE', deletedAt: null, roles: { none: { role: { name: 'CLIENT' } } } },
      select: { id: true, firstName: true, lastName: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    const person = (id: string): DoorPerson[] => {
      const u = byId.get(id);
      return u ? [{ id, name: hidden ? u.firstName : `${u.firstName} ${u.lastName}`.trim() }] : [];
    };
    // The organizer first, then the others by name.
    const others = unique.slice(1).flatMap(person).sort((x, y) => x.name.localeCompare(y.name));
    return [...person(b.organizerId), ...others];
  }

  /** The bookings' project main companies (a meeting has no project relation: read once per status). */
  async function projectCompanies(rows: Row[]): Promise<Map<string, MeetingProject>> {
    const ids = [...new Set(rows.map((b) => b.meeting?.projectId).filter((x): x is string => !!x))];
    if (!ids.length) return new Map();
    const projects = await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, mainCompany: { select: COMPANY } } });
    return new Map(projects.map((p) => [p.id, { company: p.mainCompany, name: p.name }]));
  }
  type MeetingProject = { company: DoorCompany | null; name: string };

  /**
   * Security review (Dec 2026): a private booking is hidden on its own flag — never on the room's "private allowed"
   * (turning that off only refuses new private bookings; it must not show existing ones on the door).
   * Door clarity (owner, 16 Dec 2026): `showOrganizer` — the room's "Show who booked" switch; off: no organizer name
   * leaves the server for its door screens (hiding it only on the screen would not be enough).
   */
  function shown(b: Row, people: DoorPerson[] = [], projects: Map<string, MeetingProject> = new Map(), showOrganizer = true): DoorBooking {
    const hidden = b.private;
    const meetingProject = b.meeting?.projectId ? projects.get(b.meeting.projectId) : undefined;
    return {
      id: b.id,
      title: hidden ? 'Booked' : ((b.meetingId ? b.meeting?.title : b.title) ?? 'Booked'),
      // Booked at the door: the screen's administrator's booking — not the person in the room, so no name shown.
      organizerName: hidden || b.atDoor || !showOrganizer ? null : `${b.organizer.firstName} ${b.organizer.lastName}`.trim(),
      startAt: b.startAt.toISOString(),
      endAt: b.endAt.toISOString(),
      status: b.status,
      private: hidden,
      atDoor: b.atDoor,
      people,
      company: bookerCompany({
        private: hidden,
        atDoor: b.atDoor,
        bookingCompany: b.company,
        projectCompany: meetingProject?.company ?? null,
        meetingCompany: b.meeting?.company ?? null,
        organizerPrimary: b.organizer.primaryCompany,
        organizerCompanies: b.organizer.companies.map((m) => m.company),
      }),
      project: doorProject({ private: hidden, atDoor: b.atDoor, bookingProject: b.project?.name, meetingProject: meetingProject?.name }),
    };
  }
  const withPeople = async (b: Row, projects: Map<string, MeetingProject>, showOrganizer: boolean) => shown(b, await doorPeople(b, b.private), projects, showOrganizer);

  async function statusOf(roomId: string, tablet: DoorTablet | null = null): Promise<DoorStatus> {
    const room = await rooms.loadRoom(roomId);
    const tz = rooms.tzOf(room);
    const t = now();
    // Today in the building's time: from now until its midnight (a day is at most 26 hours away).
    const rows = await roomBookings(roomId, new Date(t.getTime() - 24 * 3600_000), new Date(t.getTime() + 26 * 3600_000));
    const today = wallTime(t, tz).day;
    const { state, current, next } = doorState(rows, t);
    const rest = rows.filter((b) => b.endAt.getTime() > t.getTime() && wallTime(b.startAt, tz).day <= today);
    const grace = room.checkInGrace;
    const checkIn = room.doorCheckIn
      ? rows.find((b) => {
          if (b.status !== 'CONFIRMED') return false;
          const w = checkInWindow(b, grace);
          return w.opens.getTime() <= t.getTime() && t.getTime() <= Math.min(w.closes.getTime(), b.endAt.getTime());
        })
      : undefined;
    const rules = rooms.rulesOf(room);
    const fitsHours = (startAt: Date, endAt: Date) => !ruleProblem(rules, { startAt, endAt }, { now: t, timeZone: tz, ignoreMin: true, ignoreAhead: true, ignoreMax: true });
    const start = new Date(Math.floor(t.getTime() / 60_000) * 60_000);
    const holding = rows.filter((b) => HOLDING.has(b.status));
    const bookable = (end: Date) =>
      !holding.some((b) => overlaps(b, { startAt: start, endAt: end }, room.bufferMinutes)) &&
      !ruleProblem(rules, { startAt: start, endAt: end }, { now: t, timeZone: tz, ignoreMin: true, ignoreAhead: true });
    const choices =
      room.doorBookNow && !room.needsApproval && room.bookable && !room.archivedAt && !current
        ? bookNowChoices(start, bookable, Math.max(BOOK_NOW_MIN, rules.minLength ?? 0))
        : { lengths: [], until: null };
    const others = rows.filter((b) => b.id !== current?.id);
    const extend =
      room.doorExtend && current
        ? EXTEND_MINUTES.filter((m) => {
            const slot = { startAt: current.startAt, endAt: new Date(current.endAt.getTime() + m * 60_000) };
            return !others.some((b) => overlaps(b, slot, room.bufferMinutes)) && fitsHours(slot.startAt, slot.endAt);
          })
        : [];
    const identify = room.doorIdentify === 'ANYONE' || room.doorIdentify === 'QR' ? room.doorIdentify : 'PIN';
    const projects = await projectCompanies(rows);
    const showOrganizer = room.doorShowOrganizer !== false;
    const home = await prisma.company.findUnique({ where: { id: room.companyId }, select: COMPANY });
    return {
      room: {
        id: room.id,
        name: room.name,
        label: roomLabel(room, room.building),
        colour: room.colour,
        timeZone: tz,
        capacity: room.capacity,
        seatingStyle: room.seatingStyle ?? null,
        floor: room.floor ?? null,
        equipment: Array.isArray(room.equipment) ? room.equipment.filter((e): e is string => typeof e === 'string') : [],
        coverUrl: room.photos?.[0]?.url ?? null,
        floorPlanUrl: room.floorPlanUrl ?? null,
      },
      template: effectiveTemplate(room.doorTemplate, await readDefaultTemplate(prisma)),
      language: room.doorLanguage === 'ar' ? 'ar' : 'en',
      homeCompany: doorHomeCompany(home),
      door: { bookNow: room.doorBookNow && !room.needsApproval, checkIn: room.doorCheckIn, endEarly: room.doorEndEarly, extend: room.doorExtend, identify, checkInGrace: grace },
      now: t.toISOString(),
      state,
      current: current ? await withPeople(current, projects, showOrganizer) : null,
      next: next ? await withPeople(next, projects, showOrganizer) : null,
      today: rest.map((b) => shown(b, [], projects, showOrganizer)),
      bookNow: choices.lengths,
      bookNowUntil: choices.until ? choices.until.toISOString() : null,
      checkInId: checkIn?.id ?? null,
      extend,
      hours: openHoursOf(rules),
      screen: tablet?.id ? { name: tablet.name, count: await prisma.roomTablet.count({ where: { roomId, ...PAIRED_SCREEN } }) } : null,
    };
  }

  async function status(tablet: DoorTablet): Promise<DoorStatus> {
    await seen(tablet);
    return statusOf(tablet.roomId, tablet);
  }

  /**
   * Owner, 5 Dec 2026: the door's "Next 7 days" list — today (from now) and the next six days in the building's time,
   * each booking as the door shows it (time, title, who, company, project; private: "Booked" only). Look only.
   */
  async function weekOf(roomId: string): Promise<DoorWeek> {
    const room = await rooms.loadRoom(roomId);
    const tz = rooms.tzOf(room);
    const t = now();
    const days: string[] = [];
    for (let h = 0; days.length < WEEK_DAYS && h <= 24 * (WEEK_DAYS + 1); h += 6) {
      const d = wallTime(new Date(t.getTime() + h * 3600_000), tz).day;
      if (!days.includes(d)) days.push(d);
    }
    const rows = await roomBookings(roomId, t, new Date(t.getTime() + 24 * (WEEK_DAYS + 1) * 3600_000));
    const projects = await projectCompanies(rows);
    const showOrganizer = room.doorShowOrganizer !== false;
    const byDay = new Map(days.map((d) => [d, [] as DoorBooking[]]));
    for (const b of rows) byDay.get(wallTime(b.startAt, tz).day)?.push(shown(b, [], projects, showOrganizer));
    // A booking that began before now and is still on (it started on an earlier day) belongs to today.
    for (const b of rows) {
      const d = wallTime(b.startAt, tz).day;
      if (d < days[0]! && !byDay.get(days[0]!)!.some((x) => x.id === b.id)) byDay.get(days[0]!)!.unshift(shown(b, [], projects, showOrganizer));
    }
    return { timeZone: tz, days: days.map((day) => ({ day, bookings: byDay.get(day)! })) };
  }

  async function week(tablet: DoorTablet): Promise<DoorWeek> {
    return weekOf(tablet.roomId);
  }

  async function previewWeek(v: RoomViewer, roomId: string): Promise<DoorWeek> {
    mustBeAdmin(v);
    return weekOf(roomId);
  }

  /** Admin › Manage rooms → Door screen preview: the same screen, read-only. */
  async function preview(v: RoomViewer, roomId: string): Promise<DoorStatus> {
    mustBeAdmin(v);
    return statusOf(roomId);
  }

  // ── Door actions ───────────────────────────────────────────────────────────
  /** Who may do an action: Book now — anyone who may book the room; the rest — the booking's own people. */
  type Allowed = (userId: string) => Promise<boolean>;
  /**
   * Tells who is at the door: the person (name + PIN, or QR), or null for "anyone at the door" (and Book now by PIN).
   * `offered`: the names the door lists for the booking (DoorBooking.people) — a PIN is taken only for one of them
   * (security review, Dec 2026); null: no such list (Book now, or a booking made at the door: the staff list).
   */
  type Identify = (allowed: Allowed, offered?: Set<string> | null) => Promise<string | null>;

  async function peopleOf(b: Row): Promise<Set<string>> {
    const ids = new Set<string>([b.organizerId, b.createdById]);
    if (b.meeting) {
      ids.add(b.meeting.organizerId).add(b.meeting.createdById);
      for (const a of b.meeting.attendees) if (a.userId) ids.add(a.userId);
    }
    return ids;
  }

  /** Only a working account acts at the door (a suspended or deleted one's PIN or signed-in phone doesn't). */
  async function activeAccount(userId: string): Promise<boolean> {
    return (await prisma.user.count({ where: { id: userId, status: 'ACTIVE', deletedAt: null } })) > 0;
  }

  /** A working staff account (never a client's) that may book the room. */
  async function staffWhoMayBook(userId: string, room: Awaited<ReturnType<Rooms['loadRoom']>>): Promise<boolean> {
    const roles = await rooms.rolesOf(userId);
    if (roles.includes('CLIENT')) return false;
    return rooms.mayBook({ id: userId, roles }, room);
  }

  /**
   * Owner 4 Dec: the "Who are you?" list for a booking made at the door — active staff who may book the room (its
   * building's companies, narrowed by the room's limit, and administrators; the room's own who-may-book rule), by name,
   * narrowed by `q` (first name, last name or job title); at most DOOR_PEOPLE_MAX (more: type to narrow). Only an id, a name, a job title and a public small photo.
   * 1.28.1 review: only while the room asks for a PIN and the booking the door acts on now was made at the door; the
   * whole rule (rooms.mayBook) is in one query; the screen's last-seen is left to its heartbeat (status).
   */
  async function staffList(tablet: DoorTablet, input: { q?: string | null }): Promise<{ people: DoorStaff[]; more: boolean }> {
    const room = await rooms.loadRoom(tablet.roomId);
    const s = await statusOf(room.id);
    const target = s.current ?? s.next;
    if (s.door.identify !== 'PIN' || !target?.atDoor) throw new ConflictError('The list of names is only for a booking made at the door.', 'NOT_AT_DOOR');
    if (!room.bookable || room.archivedAt) return { people: [], more: false };
    const q = (input.q ?? '').trim().slice(0, 60);
    const words = q.split(/\s+/).filter(Boolean).slice(0, 3);
    const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    // The same rule as rooms.mayBook: administrators always; others in one of the room's (active) companies — its
    // building's, narrowed by its limit — and allowed by the room's who-may-book rule.
    const set = companiesOfRoom(room);
    const inCompany: Prisma.UserWhereInput = set === 'all' ? {} : { companies: { some: { companyId: { in: set }, company: { status: 'ACTIVE' } } } };
    const rule: Prisma.UserWhereInput =
      room.whoMayBook === 'people' ? { id: { in: texts(room.bookerIds) } } : room.whoMayBook === 'roles' ? { roles: { some: { role: { name: { in: rolesSatisfying(texts(room.bookerRoles)) } } } } } : {};
    const rows = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        roles: { none: { role: { name: 'CLIENT' } } },
        AND: [
          // No company limit and no who-may-book rule: everyone (Prisma drops an empty filter inside OR, which would
          // leave administrators only).
          ...(set === 'all' && room.whoMayBook !== 'people' && room.whoMayBook !== 'roles' ? [] : [{ OR: [{ roles: { some: { role: { name: 'ADMIN' } } } }, { AND: [inCompany, rule] }] }]),
          ...words.map((w) => ({ OR: [{ firstName: { contains: w } }, { lastName: { contains: w } }, { jobTitle: { contains: w } }] })),
        ],
      },
      select: { id: true, firstName: true, lastName: true, jobTitle: true, avatarUrl: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
      take: DOOR_PEOPLE_MAX + 1,
    });
    const people = rows.slice(0, DOOR_PEOPLE_MAX).map((u) => ({ id: u.id, name: `${u.firstName} ${u.lastName}`.trim(), jobTitle: u.jobTitle?.trim() || null, avatarUrl: faceUrlOf(u.avatarUrl) }));
    return { people, more: rows.length > DOOR_PEOPLE_MAX };
  }

  /**
   * `fromDesk` (owner, 5 Dec 2026): pressed by an administrator in Manage rooms → View tablet screen — the booking
   * made by Book now is theirs (not "at the door"), and the record says it came from the desk.
   */
  async function perform(tablet: DoorTablet, input: { action: DoorAction; minutes?: number | null; fromDesk?: boolean }, identifyAny: Identify): Promise<{ message: string }> {
    // Several doors per room (Dec 2026): every step at a door says which door ("North door").
    const desk = input.fromDesk ? { fromDesk: true } : tablet.id ? { screen: tablet.name } : {};
    const identify: Identify = (allowed, offered) => identifyAny(async (userId) => (await activeAccount(userId)) && allowed(userId), offered);
    const room = await rooms.loadRoom(tablet.roomId);
    const s = await statusOf(room.id);
    const tz = rooms.tzOf(room);
    const t = now();
    const label = roomLabel(room, room.building);
    const rows = await roomBookings(room.id, new Date(t.getTime() - 24 * 3600_000), new Date(t.getTime() + 26 * 3600_000));
    const byId = (id: string | null | undefined) => rows.find((b) => b.id === id) ?? null;
    // Owner 4 Dec: a booking made at the door belongs to no one there — any staff member who may book the room acts
    // on it (their own PIN). A booking made on the website: its own people (and administrators) only.
    const bookingPeople = (b: Row): Allowed =>
      b.atDoor
        ? async (userId) => staffWhoMayBook(userId, room)
        : async (userId) => (await peopleOf(b)).has(userId) || (await rooms.rolesOf(userId)).includes('ADMIN');
    // Security review (Dec 2026): at the door (by PIN) a booking made on the website is acted on only by a name the
    // door lists for it — its own people as shown on screen (a private one: its organizer) — not any administrator.
    const offeredFor = async (b: Row): Promise<Set<string> | null> => (b.atDoor ? null : new Set((await doorPeople(b, b.private)).map((p) => p.id)));
    // A meeting's History; a booking without a meeting (made at the door, or room-only): the audit log, with who did it.
    const keep = async (b: Pick<Row, 'id' | 'meetingId'>, actorId: string | null, action: string, value: Record<string, unknown>) => {
      const newValue = { ...value, ...desk };
      if (b.meetingId) {
        if (deps.history) await deps.history({ meetingId: b.meetingId, actorId, action, newValue }).catch(() => undefined);
      } else {
        await prisma.auditLog.create({ data: { userId: actorId, action, module: 'rooms', entityId: b.id, newValue: newValue as Prisma.InputJsonValue } }).catch(() => undefined);
      }
    };

    if (input.action === 'BOOK_NOW') {
      if (!s.door.bookNow) throw new ForbiddenError('Book now isn’t turned on for this room.');
      // A length the door offers, or no minutes for "Book until <time>" (QA 1.28 #6: never silently cut short).
      const minutes = input.minutes ?? null;
      const start = new Date(Math.floor(t.getTime() / 60_000) * 60_000);
      let end: Date;
      if (minutes != null && s.bookNow.includes(minutes)) end = new Date(start.getTime() + minutes * 60_000);
      else if (minutes == null && s.bookNowUntil) end = new Date(s.bookNowUntil);
      else throw new ConflictError(s.current ? 'The room is in use.' : 'The room can’t be booked for that long now.', 'ROOM_TAKEN');
      const who = await identify(async (userId) => rooms.mayBook({ id: userId, roles: await rooms.rolesOf(userId) }, room));
      const organizerId = who ?? tablet.createdById;
      const made = await prisma.$transaction(async (tx) => {
        await rooms.holdSlot(tx, room.id, { startAt: start, endAt: end });
        return tx.roomBooking.create({
          data: {
            roomId: room.id, title: input.fromDesk ? 'Booked now' : 'Booked at the door', organizerId, createdById: organizerId,
            startAt: start, endAt: end, status: 'CHECKED_IN', checkedInAt: t, atDoor: !input.fromDesk,
            doorTabletId: !input.fromDesk && tablet.id ? tablet.id : null,
          },
        });
      });
      if (input.fromDesk) await keep(made, organizerId, 'room.booked_now', { room: label, from: start.toISOString(), to: end.toISOString() });
      rooms.changed([room.id]);
      return { message: `Booked until ${clock(end, tz)}.` };
    }

    if (input.action === 'CHECK_IN') {
      if (!s.door.checkIn) throw new ForbiddenError('Check in isn’t turned on for this room.');
      const b = byId(s.checkInId);
      if (!b) throw new ConflictError('There is nothing to check in to now.', 'NOTHING_TO_CHECK_IN');
      const who = await identify(bookingPeople(b), await offeredFor(b));
      const done = await prisma.roomBooking.updateMany({ where: { id: b.id, status: 'CONFIRMED' }, data: { status: 'CHECKED_IN', checkedInAt: t } });
      if (!done.count) throw new ConflictError('There is nothing to check in to now.', 'NOTHING_TO_CHECK_IN');
      if (b.meetingId) await prisma.meeting.updateMany({ where: { id: b.meetingId, status: 'SCHEDULED' }, data: { status: 'IN_PROGRESS' } });
      await keep(b, who, 'room.checked_in', { room: label, at: t.toISOString(), atDoor: !input.fromDesk });
      rooms.changed([room.id]);
      return { message: 'Checked in. Have a good meeting.' };
    }

    const current = byId(s.current?.id);
    if (!current) throw new ConflictError('Nothing is booked in the room now.', 'NOTHING_NOW');

    if (input.action === 'END_EARLY') {
      if (!s.door.endEarly) throw new ForbiddenError('End early isn’t turned on for this room.');
      const who = await identify(bookingPeople(current), await offeredFor(current));
      // Several doors (Dec 2026): pressed at two doors at once, only one counts — the other is told plainly.
      const ended = await prisma.roomBooking.updateMany({ where: { id: current.id, status: { in: [...HOLDING] } }, data: { status: 'ENDED_EARLY', freedAt: t } });
      if (!ended.count) throw new ConflictError(current.meetingId ? 'This meeting already ended.' : 'This booking already ended.', 'ALREADY_ENDED');
      // The meeting's own times stay as they are; History notes when the room was freed.
      await keep(current, who, 'room.ended_early', { room: label, at: t.toISOString() });
      rooms.changed([room.id]);
      return { message: 'The room is free again. Thank you.' };
    }

    // EXTEND
    if (!s.door.extend) throw new ForbiddenError('Extend isn’t turned on for this room.');
    const minutes = input.minutes ?? 0;
    if (!s.extend.includes(minutes)) throw new ConflictError('The room is booked straight after — it can’t be extended.', 'ROOM_TAKEN');
    const who = await identify(bookingPeople(current), await offeredFor(current));
    const endAt = new Date(current.endAt.getTime() + minutes * 60_000);
    await prisma.$transaction(async (tx) => {
      await rooms.holdSlot(tx, room.id, { startAt: current.startAt, endAt }, { bookingId: current.id, meetingId: current.meetingId });
      // Several doors (Dec 2026): extended at two doors at once, it is made longer once (from the end it was read with).
      const moved = await tx.roomBooking.updateMany({ where: { id: current.id, endAt: current.endAt, status: { in: [...HOLDING] } }, data: { endAt } });
      if (!moved.count) throw new ConflictError('This booking was just changed at another door. Look at the screen and try again.', 'ALREADY_CHANGED');
      // Both ends move, so calendars stay right.
      if (current.meetingId) await tx.meeting.update({ where: { id: current.meetingId }, data: { endAt } });
    });
    await keep(current, who, 'room.extended', { room: label, from: current.endAt.toISOString(), to: endAt.toISOString() });
    rooms.changed([room.id]);
    return { message: `Extended until ${clock(endAt, tz)}.` };
  }

  /**
   * Security review (Dec 2026): wrong PINs per tapped person (in memory, one server). Several doors per room (Dec
   * 2026): counted across all the room's screens — five wrong PINs for a person, at any of the room's doors, lock that
   * person at every one of them for PIN_LOCK_MS (others still use the doors). Cleared by the person's correct PIN;
   * forgotten PIN_LOCK_MS after their last try or when their lock ends. Each screen keeps its own limit too (see
   * `countTry`: five wrong PINs on one screen, for anyone, lock that screen).
   */
  const personFailures = new Map<string, { count: number; at: number; lockedUntil: number | null }>();
  const personKey = (roomId: string, userId: string) => `${roomId}:${userId}`;
  /** The person's lock in this room, while it lasts. */
  function personLockedUntil(roomId: string, userId: string, t: Date): Date | null {
    const p = personFailures.get(personKey(roomId, userId));
    return p?.lockedUntil && p.lockedUntil > t.getTime() ? new Date(p.lockedUntil) : null;
  }
  /** Counts a try against the person in this room (before the PIN is checked) and returns the count so far. */
  function personTry(roomId: string, userId: string, t: Date): number {
    const key = personKey(roomId, userId);
    const prev = personFailures.get(key);
    const fresh = !prev || (prev.lockedUntil !== null ? prev.lockedUntil <= t.getTime() : t.getTime() - prev.at >= PIN_LOCK_MS);
    const count = fresh ? 1 : prev.count + 1;
    personFailures.set(key, { count, at: t.getTime(), lockedUntil: null });
    if (personFailures.size > 5000) {
      for (const [k, v] of personFailures) if (t.getTime() - v.at >= PIN_LOCK_MS && (v.lockedUntil ?? 0) <= t.getTime()) personFailures.delete(k);
    }
    return count;
  }
  /** Locks the person at every door of the room (their count stays until the lock ends). */
  function lockPerson(roomId: string, userId: string, t: Date): void {
    const key = personKey(roomId, userId);
    const p = personFailures.get(key) ?? { count: PIN_TRIES, at: t.getTime(), lockedUntil: null };
    if (p.lockedUntil && p.lockedUntil > t.getTime()) return;
    personFailures.set(key, { ...p, lockedUntil: t.getTime() + PIN_LOCK_MS });
  }
  const lockedMessage = (until: Date, t: Date) => {
    const mins = Math.max(1, Math.ceil((until.getTime() - t.getTime()) / 60_000));
    return new DoorError(`Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, 'PIN_LOCKED', 429);
  };

  /**
   * PIN race fix (Dec 2026): checking the lock and counting the try are one step, under a row lock on the screen
   * (SELECT … FOR UPDATE), so parallel guesses on a screen are counted one after another; the person's count across
   * the room's screens is read and counted in one step of this server (no wait between). A lock never resets the
   * counts — a try that was already on its way when the lock was set is still counted (and so refused as locked)
   * instead of starting a fresh count; the counts start again only once the lock has ended (or a correct PIN clears
   * them).
   */
  async function countTry(tablet: DoorTablet, userId: string, t: Date): Promise<{ locked: Date } | { pickName: true } | { onScreen: number; forPerson: number; over: boolean }> {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ pinFailures: number | bigint; pinLockedUntil: Date | null }>>`SELECT pinFailures, pinLockedUntil FROM room_tablets WHERE id = ${tablet.id} FOR UPDATE`;
      const row = rows[0];
      const until = row?.pinLockedUntil ? new Date(row.pinLockedUntil) : null;
      if (until && until.getTime() > t.getTime()) return { locked: until };
      if (!userId) return { pickName: true as const };
      const personUntil = personLockedUntil(tablet.roomId, userId, t);
      if (personUntil) return { locked: personUntil };
      const ended = until !== null; // the screen's last lock is over: its count starts again
      const onScreen = (ended ? 0 : Number(row?.pinFailures ?? 0)) + 1;
      const forPerson = personTry(tablet.roomId, userId, t);
      if (forPerson > PIN_TRIES) lockPerson(tablet.roomId, userId, t);
      const over = onScreen > PIN_TRIES || forPerson > PIN_TRIES;
      await tx.roomTablet.update({
        where: { id: tablet.id },
        data: { pinFailures: onScreen, ...(onScreen > PIN_TRIES ? { pinLockedUntil: new Date(t.getTime() + PIN_LOCK_MS) } : ended ? { pinLockedUntil: null } : {}) },
      });
      return { onScreen, forPerson, over };
    });
  }

  /**
   * A door action by PIN or by anyone at the door (a QR room's actions go through `qrRequest`). PIN rooms: the person
   * taps their name from the booking's people (userId), then types their PIN. Book now needs no PIN (owner, 3 Dec):
   * the booking is the administrator's who added the screen, "Booked at the door".
   */
  async function act(tablet: DoorTablet, input: { action: DoorAction; minutes?: number | null; userId?: string | null; pin?: string | null }): Promise<{ message: string; status: DoorStatus }> {
    const room = await rooms.loadRoom(tablet.roomId);
    await seen(tablet);
    let identify: Identify;
    if (room.doorIdentify === 'QR') throw new DoorError('Scan the QR code with your phone to do this.', 'USE_QR', 400);
    else if (room.doorIdentify === 'ANYONE' || input.action === 'BOOK_NOW') identify = async () => null;
    else {
      identify = async (allowed, offered) => {
        const t = now();
        const userId = input.userId ?? '';
        const pin = (input.pin ?? '').trim();
        // Security review (Dec 2026): every try is counted before the PIN is checked — on the screen and against the
        // person whose name was tapped, across the room's doors (another person's correct PIN doesn't clear it). A try
        // that arrives while the screen or the person is locked, or past the limit, is refused unchecked.
        const tried = await countTry(tablet, userId, t);
        if ('locked' in tried) throw lockedMessage(tried.locked, t);
        if ('pickName' in tried) throw new DoorError('Tap your name first.', 'PICK_NAME', 400);
        const tooMany = () => new DoorError('Too many wrong PINs. Try again in 5 minutes.', 'PIN_LOCKED', 429);
        if (tried.over) throw tooMany();
        if ((!offered || offered.has(userId)) && (await allowed(userId)) && (await pinMatches(userId, pin))) {
          await prisma.roomTablet.update({ where: { id: tablet.id }, data: { pinFailures: 0 } });
          personFailures.delete(personKey(tablet.roomId, userId));
          return userId;
        }
        // The last allowed wrong try locks: on this screen, the screen; for this person, the person at every door.
        if (tried.onScreen >= PIN_TRIES) await prisma.roomTablet.update({ where: { id: tablet.id }, data: { pinLockedUntil: new Date(t.getTime() + PIN_LOCK_MS) } });
        if (tried.forPerson >= PIN_TRIES) lockPerson(tablet.roomId, userId, t);
        if (tried.onScreen >= PIN_TRIES || tried.forPerson >= PIN_TRIES) throw tooMany();
        throw wrongPin();
      };
    }
    const { message } = await perform(tablet, input, identify);
    return { message, status: await statusOf(tablet.roomId, tablet) };
  }

  /**
   * Owner, 5 Dec 2026: View tablet screen's buttons work. An administrator presses them at their desk: the action is
   * theirs (signed in — no name or PIN, whatever the room's way of saying who you are), the room's own switches and
   * rules still apply, and the record says it came from the desk.
   */
  async function previewAct(v: RoomViewer, roomId: string, input: { action: DoorAction; minutes?: number | null }): Promise<{ message: string; status: DoorStatus }> {
    mustBeAdmin(v);
    const room = await rooms.loadRoom(roomId);
    const asDesk: DoorTablet = { id: '', roomId: room.id, name: 'View tablet screen', createdById: v.id };
    const { message } = await perform(asDesk, { ...input, fromDesk: true }, async (allowed) => {
      if (!(await allowed(v.id))) throw new ForbiddenError('You can’t do this for this room.');
      return v.id;
    });
    return { message, status: await statusOf(room.id) };
  }

  // ── QR: the action confirmed on a signed-in phone ─────────────────────────
  async function qrRequest(tablet: DoorTablet, input: { action: DoorAction; minutes?: number | null }): Promise<{ token: string; url: string; expiresAt: string }> {
    const room = await rooms.loadRoom(tablet.roomId);
    if (room.doorIdentify !== 'QR') throw new ValidationError('This room doesn’t use QR codes.');
    await seen(tablet);
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(now().getTime() + QR_MS);
    await prisma.roomDoorRequest.create({ data: { id: sha256(token), tabletId: tablet.id, action: input.action, minutes: input.minutes ?? null, expiresAt } });
    return { token, url: `${deps.appUrl.replace(/\/$/, '')}/door/confirm/${token}`, expiresAt: expiresAt.toISOString() };
  }

  const ACTION_WORDS: Record<DoorAction, string> = { BOOK_NOW: 'Book now', CHECK_IN: 'Check in', END_EARLY: 'End early', EXTEND: 'Extend' };

  async function loadRequest(token: string) {
    const r = token.length >= 20 && token.length <= 64 ? await prisma.roomDoorRequest.findUnique({ where: { id: sha256(token) }, include: { tablet: true } }) : null;
    if (!r || r.tablet.revokedAt) throw new NotFoundError('That code is no longer valid. Scan the door screen again.');
    return r;
  }

  /** The tablet asks whether its QR was confirmed. */
  async function qrState(tablet: DoorTablet, token: string): Promise<{ done: boolean; expired: boolean; result: string | null }> {
    const r = await loadRequest(token);
    if (r.tabletId !== tablet.id) throw new NotFoundError('That code is no longer valid.');
    return { done: !!r.doneAt, expired: !r.doneAt && r.expiresAt.getTime() < now().getTime(), result: r.result };
  }

  /** The phone: what is being confirmed. */
  async function describeQr(v: RoomViewer, token: string): Promise<{ roomLabel: string; action: DoorAction; actionWords: string; minutes: number | null; expired: boolean; done: boolean }> {
    const r = await loadRequest(token);
    const room = await rooms.loadRoom(r.tablet.roomId);
    void v;
    return {
      roomLabel: roomLabel(room, room.building),
      action: r.action as DoorAction,
      actionWords: ACTION_WORDS[r.action as DoorAction] ?? r.action,
      minutes: r.minutes,
      expired: !r.doneAt && r.expiresAt.getTime() < now().getTime(),
      done: !!r.doneAt,
    };
  }

  /** The phone confirms: the action is done as the signed-in person. */
  async function confirmQr(v: RoomViewer, token: string): Promise<{ message: string }> {
    const r = await loadRequest(token);
    if (r.doneAt) throw new ConflictError('This was done already.', 'QR_USED');
    if (r.expiresAt.getTime() < now().getTime()) throw new ConflictError('The code ran out. Scan the door screen again.', 'QR_EXPIRED');
    const tablet = { id: r.tablet.id, roomId: r.tablet.roomId, name: r.tablet.name, createdById: r.tablet.createdById };
    const claimed = await prisma.roomDoorRequest.updateMany({ where: { id: r.id, doneAt: null }, data: { doneAt: now(), doneById: v.id } });
    if (!claimed.count) throw new ConflictError('This was done already.', 'QR_USED');
    try {
      const { message } = await perform(tablet, { action: r.action as DoorAction, minutes: r.minutes }, async (allowed) => {
        if (!(await allowed(v.id))) throw new ForbiddenError(r.action === 'BOOK_NOW' ? 'You can’t book this room.' : 'Only the meeting’s people can do this.');
        return v.id;
      });
      await prisma.roomDoorRequest.update({ where: { id: r.id }, data: { result: message.slice(0, 300) } });
      rooms.changed([tablet.roomId]);
      return { message };
    } catch (err) {
      await prisma.roomDoorRequest.update({ where: { id: r.id }, data: { doneAt: null, doneById: null } }).catch(() => undefined);
      throw err;
    }
  }

  // ── The sweep (every minute, one server at a time) ────────────────────────
  async function sweep(): Promise<{ declined: number; released: number; reminded: number; offline: number; holds: number }> {
    const t = now();
    // 1.34.1 (review 7 Dec 2026, row 42): holds a stopped server left behind free the room again.
    const holds = await rooms.dropStaleHolds();
    // Undecided at the start time → declined.
    const late = await prisma.roomBooking.findMany({ where: { status: 'PENDING', startAt: { lte: t } }, select: { id: true } });
    const declined = late.length ? await rooms.settle(late.map((b) => b.id), 'decline', 'No administrator decided before the start time.', null) : 0;

    // Nobody checked in by the end of the grace time → released (rooms with check-in and a paired screen only).
    const unchecked = await prisma.roomBooking.findMany({
      where: {
        status: 'CONFIRMED',
        startAt: { lte: t, gt: new Date(t.getTime() - 24 * 3600_000) },
        endAt: { gt: t },
        room: { doorCheckIn: true, tablets: { some: { pairedAt: { not: null }, revokedAt: null } } },
      },
      include: {
        room: { include: { building: { select: { id: true, name: true, timeZone: true } }, tablets: { where: { pairedAt: { not: null }, revokedAt: null }, select: { lastSeenAt: true } } } },
        meeting: { select: { title: true } },
      },
    });
    let released = 0;
    for (const b of unchecked) {
      const closes = checkInWindow(b, b.room.checkInGrace).closes;
      if (closes.getTime() > t.getTime()) continue;
      // 1.34.1 (review 7 Dec 2026): check-in happens only at the door screen. A screen that was out of touch as the
      // check-in time ended (flat battery, no Wi-Fi) gave nobody the chance — the booking stays. And only just after
      // that time: a screen back later (or rooms turned on again) can't offer Check in any more.
      if (t.getTime() - closes.getTime() > RELEASE_WITHIN_MS) continue;
      if (!b.room.tablets.some((s) => s.lastSeenAt && s.lastSeenAt.getTime() >= closes.getTime() - ONLINE_WITHIN_MS)) continue;
      const done = await prisma.roomBooking.updateMany({ where: { id: b.id, status: 'CONFIRMED' }, data: { status: 'RELEASED', freedAt: t } });
      if (!done.count) continue;
      released++;
      const label = roomLabel(b.room, b.room.building);
      const tz = rooms.tzOf(b.room);
      const what = b.meetingId ? `“${b.meeting?.title ?? 'your meeting'}”` : 'your booking';
      await deps
        .notify?.({
          userId: b.organizerId,
          title: 'Room released',
          body: `Nobody checked in to ${label} for ${what} by ${clock(closes, tz)}, so the room was freed for others.${b.meetingId ? ' The meeting itself is not cancelled.' : ''}`,
          meetingId: b.meetingId,
          entityType: b.meetingId ? 'meeting' : 'rooms',
        })
        .catch(() => undefined);
      if (b.meetingId && deps.history) await deps.history({ meetingId: b.meetingId, actorId: null, action: 'room.released', newValue: { room: label, at: t.toISOString() } }).catch(() => undefined);
      rooms.changed([b.roomId]);
    }

    // A draft holding a room, starting within 24 hours: one reminder to send it or free the room.
    const drafts = await prisma.roomBooking.findMany({
      where: { status: { in: [...HOLDING] }, remindedAt: null, startAt: { gt: t, lte: new Date(t.getTime() + 24 * 3600_000) }, meeting: { status: 'DRAFT', deletedAt: null } },
      include: { room: { include: { building: { select: { id: true, name: true, timeZone: true } } } }, meeting: { select: { title: true } } },
    });
    for (const b of drafts) {
      await prisma.roomBooking.update({ where: { id: b.id }, data: { remindedAt: t } });
      await deps
        .notify?.({
          userId: b.organizerId,
          title: 'Send the meeting or free the room',
          body: `“${b.meeting?.title ?? 'Your meeting'}” is still a draft and holds ${roomLabel(b.room, b.room.building)} on ${rooms.whenIn(b.startAt, rooms.tzOf(b.room))}. Send it, or remove the room so others can book it.`,
          meetingId: b.meetingId,
        })
        .catch(() => undefined);
    }

    // Screens gone quiet for 10 minutes → one bell to the administrators (again only after it was back).
    const quiet = await prisma.roomTablet.findMany({
      where: { pairedAt: { not: null }, revokedAt: null, lastSeenAt: { lt: new Date(t.getTime() - OFFLINE_AFTER_MS) } },
      include: { room: { include: { building: { select: { id: true, name: true, timeZone: true } } } } },
    });
    let offline = 0;
    for (const tab of quiet) {
      if (tab.offlineAlertedAt && tab.lastSeenAt && tab.offlineAlertedAt.getTime() >= tab.lastSeenAt.getTime()) continue;
      await prisma.roomTablet.update({ where: { id: tab.id }, data: { offlineAlertedAt: t } });
      offline++;
      const tz = rooms.tzOf(tab.room);
      for (const userId of await rooms.adminIds()) {
        await deps
          .notify?.({
            userId,
            title: 'Door screen offline',
            body: `${tab.name} (${roomLabel(tab.room, tab.room.building)}) hasn’t been in touch since ${clock(tab.lastSeenAt!, tz)}. Check its power and Wi-Fi.`,
            meetingId: null,
            entityType: 'room-tablets',
          })
          .catch(() => undefined);
      }
    }
    return { declined, released, reminded: drafts.length, offline, holds };
  }

  return {
    pinStatus,
    staffList,
    setPin,
    resetPin,
    listTablets,
    createTablet,
    renameTablet,
    newPairingCode,
    revokeTablet,
    pair,
    checkAdminCode,
    unpairSelf,
    authenticate,
    seen,
    setLanguage,
    status,
    statusOf,
    preview,
    previewAct,
    week,
    previewWeek,
    act,
    qrRequest,
    qrState,
    describeQr,
    confirmQr,
    sweep,
  };
}

export type Door = ReturnType<typeof createDoor>;
