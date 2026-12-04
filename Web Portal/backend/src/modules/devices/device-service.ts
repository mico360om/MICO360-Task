import { describeUserAgent, type DeviceKind } from '../../lib/user-agent';
import { ConflictError, NotFoundError } from '../../lib/http-errors';
import type { DeviceStore, SignInRow } from './device-store';

/** One row of Your devices, as the website shows it. */
export interface DeviceView {
  /** The sign-in's family id (not a secret: it signs nothing in). */
  id: string;
  label: string;
  kind: DeviceKind;
  /** A phone's fingerprint sign-in key rather than a session. */
  fingerprint: boolean;
  /** "Approximate place": the address it last renewed from (no geo-IP database — design R10). */
  ip: string | null;
  firstSignedInAt: string;
  lastUsedAt: string;
  /** The sign-in this request was made with. */
  current: boolean;
}

export interface DeviceActor {
  id: string;
  ip: string | null;
  /** The actor's own sign-in (their access token's sid), if it has one. */
  currentSid?: string;
}

export interface DeviceServiceDeps {
  store: DeviceStore;
  now?: () => Date;
  /** The sign-ins were ended: forget them in the sign-in check and close their live connections. */
  onEnded?: (userId: string, familyIds: string[]) => void;
  /** Security review (Dec 2026): "Sign out of all devices" turns off the person's calendar feed link too. */
  endCalendarFeed?: (userId: string) => Promise<void>;
  audit?: { record(entry: { userId: string | null; ip: string | null; module: string; action: string; entityId: string | null; newValue?: unknown }): Promise<unknown> };
}

function viewOf(r: SignInRow, currentSid: string | undefined): DeviceView {
  const ua = describeUserAgent(r.userAgent);
  const fingerprint = r.purpose === 'biometric';
  return {
    id: r.familyId,
    label: fingerprint ? `Fingerprint sign-in · ${ua.browser ? ua.label : 'MICO360 app'}` : ua.label,
    kind: ua.kind,
    fingerprint,
    ip: r.ip,
    firstSignedInAt: r.firstAt.toISOString(),
    lastUsedAt: r.lastAt.toISOString(),
    current: !fingerprint && r.familyId === currentSid,
  };
}

/**
 * 1.28 Your devices: where a person is signed in, and signing one (or every other) out. Ending a sign-in is
 * immediate: its tokens are revoked, its access tokens are refused from the next request (ended_sessions +
 * the token's sid) and its live connections are closed (onEnded). Every sign-out is audit-logged.
 */
export function createDeviceService({ store, now = () => new Date(), onEnded, audit, endCalendarFeed }: DeviceServiceDeps) {
  async function list(userId: string, currentSid?: string): Promise<DeviceView[]> {
    const rows = await store.liveSignIns(userId, now());
    return rows
      .map((r) => viewOf(r, currentSid))
      .sort((a, b) => Number(b.current) - Number(a.current) || b.lastUsedAt.localeCompare(a.lastUsedAt));
  }

  async function record(actor: DeviceActor, userId: string, action: string, newValue: Record<string, unknown>): Promise<void> {
    await audit
      ?.record({ userId: actor.id, ip: actor.ip, module: 'auth', action, entityId: userId, newValue: { ...newValue, by: actor.id === userId ? 'self' : 'admin' } })
      .catch(() => undefined);
  }

  async function end(userId: string, ids: string[]): Promise<void> {
    await store.endSignIns(userId, ids, now());
    onEnded?.(userId, ids);
  }

  async function signOut(input: { userId: string; deviceId: string; actor: DeviceActor }): Promise<void> {
    const { userId, deviceId, actor } = input;
    if (actor.id === userId && actor.currentSid && deviceId === actor.currentSid) {
      throw new ConflictError('This is the device you are using. Use Sign out to sign out here.', 'THIS_DEVICE');
    }
    const rows = await list(userId, actor.id === userId ? actor.currentSid : undefined);
    const device = rows.find((d) => d.id === deviceId);
    if (!device) throw new NotFoundError('That device is no longer signed in.');
    await end(userId, [deviceId]);
    await record(actor, userId, 'auth.device.signed_out', { devices: [device.label] });
  }

  async function signOutMany(userId: string, actor: DeviceActor, keepSid: string | undefined, action: string): Promise<{ signedOut: number }> {
    const rows = await store.liveSignIns(userId, now());
    const ids = rows.map((r) => r.familyId).filter((id) => id !== keepSid);
    if (ids.length === 0) return { signedOut: 0 };
    await end(userId, ids);
    await record(actor, userId, action, { count: ids.length });
    return { signedOut: ids.length };
  }

  /** Every sign-in of the person but the one they are using now. */
  function signOutOthers(input: { userId: string; actor: DeviceActor }): Promise<{ signedOut: number }> {
    return signOutMany(input.userId, input.actor, input.actor.currentSid, 'auth.device.signed_out_others');
  }

  /** An administrator: every sign-in of the person (their own included, if it is them — never the admin's here). */
  async function signOutAll(input: { userId: string; actor: DeviceActor }): Promise<{ signedOut: number }> {
    const keep = input.actor.id === input.userId ? input.actor.currentSid : undefined;
    const out = await signOutMany(input.userId, input.actor, keep, 'auth.device.signed_out_all');
    await endCalendarFeed?.(input.userId);
    return out;
  }

  return { list, signOut, signOutOthers, signOutAll, isEnded: (sid: string) => store.isEnded(sid) };
}

export type DeviceService = ReturnType<typeof createDeviceService>;
