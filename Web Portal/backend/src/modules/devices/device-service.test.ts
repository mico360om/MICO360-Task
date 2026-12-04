import { describe, it, expect, vi } from 'vitest';
import { createDeviceService } from './device-service';
import type { DeviceStore, SignInRow } from './device-store';

const NOW = new Date('2026-12-03T10:00:00Z');
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

function memoryStore(rows: Record<string, SignInRow[]>): DeviceStore & { ended: { userId: string; ids: string[] }[] } {
  const ended: { userId: string; ids: string[] }[] = [];
  const gone = new Set<string>();
  return {
    ended,
    async liveSignIns(userId) {
      return (rows[userId] ?? []).filter((r) => !gone.has(r.familyId));
    },
    async endSignIns(userId, ids) {
      ended.push({ userId, ids: [...ids] });
      for (const id of ids) gone.add(id);
    },
    async isEnded(id) {
      return gone.has(id);
    },
    async pruneEnded() {
      return 0;
    },
  };
}

const row = (familyId: string, over: Partial<SignInRow> = {}): SignInRow => ({
  familyId,
  purpose: null,
  firstAt: new Date('2026-11-20T08:00:00Z'),
  lastAt: new Date('2026-12-03T09:00:00Z'),
  userAgent: CHROME,
  ip: '203.0.113.7',
  ...over,
});

function make(rows: Record<string, SignInRow[]>) {
  const store = memoryStore(rows);
  const onEnded = vi.fn();
  const audit = { record: vi.fn(async () => undefined) };
  const svc = createDeviceService({ store, now: () => NOW, onEnded, audit });
  return { store, svc, onEnded, audit };
}

describe('device service', () => {
  it('lists each sign-in in plain words, this device first, then the most recently used', async () => {
    const { svc } = make({
      u1: [
        row('fam-old', { lastAt: new Date('2026-11-25T09:00:00Z'), userAgent: IPHONE, ip: '198.51.100.4' }),
        row('fam-me'),
        row('fam-new', { lastAt: new Date('2026-12-03T09:30:00Z') }),
        row('fam-key', { purpose: 'biometric', userAgent: 'okhttp/4.12.0' }),
      ],
    });
    const list = await svc.list('u1', 'fam-me');
    expect(list.map((d) => d.id)).toEqual(['fam-me', 'fam-new', 'fam-key', 'fam-old']);
    expect(list[0]).toEqual({
      id: 'fam-me',
      label: 'Chrome on Windows',
      kind: 'computer',
      fingerprint: false,
      ip: '203.0.113.7',
      firstSignedInAt: '2026-11-20T08:00:00.000Z',
      lastUsedAt: '2026-12-03T09:00:00.000Z',
      current: true,
    });
    expect(list.find((d) => d.id === 'fam-key')).toMatchObject({ label: 'Fingerprint sign-in · MICO360 app on Android', fingerprint: true, current: false });
    expect(list.find((d) => d.id === 'fam-old')).toMatchObject({ label: 'Safari on iPhone', kind: 'phone' });
  });

  it('signs one device out, tells the server to end it at once, and audits it', async () => {
    const { svc, store, onEnded, audit } = make({ u1: [row('fam-me'), row('fam-2')] });
    await svc.signOut({ userId: 'u1', deviceId: 'fam-2', actor: { id: 'u1', ip: '203.0.113.7', currentSid: 'fam-me' } });
    expect(store.ended).toEqual([{ userId: 'u1', ids: ['fam-2'] }]);
    expect(onEnded).toHaveBeenCalledWith('u1', ['fam-2']);
    expect(audit.record).toHaveBeenCalledWith({
      userId: 'u1',
      ip: '203.0.113.7',
      module: 'auth',
      action: 'auth.device.signed_out',
      entityId: 'u1',
      newValue: { devices: ['Chrome on Windows'], by: 'self' },
    });
  });

  it('refuses to sign out a device that is not theirs or no longer signed in (404)', async () => {
    const { svc, store } = make({ u1: [row('fam-me')], u2: [row('fam-other')] });
    await expect(svc.signOut({ userId: 'u1', deviceId: 'fam-other', actor: { id: 'u1', ip: null, currentSid: 'fam-me' } })).rejects.toMatchObject({ status: 404 });
    expect(store.ended).toEqual([]);
  });

  it('this device is signed out with Sign out, not from the list (409)', async () => {
    const { svc } = make({ u1: [row('fam-me')] });
    await expect(svc.signOut({ userId: 'u1', deviceId: 'fam-me', actor: { id: 'u1', ip: null, currentSid: 'fam-me' } })).rejects.toMatchObject({ status: 409, code: 'THIS_DEVICE' });
  });

  it('"Sign out all other devices" ends every sign-in but this one (fingerprint keys too)', async () => {
    const { svc, store, audit } = make({ u1: [row('fam-me'), row('fam-2'), row('fam-key', { purpose: 'biometric' })] });
    const out = await svc.signOutOthers({ userId: 'u1', actor: { id: 'u1', ip: null, currentSid: 'fam-me' } });
    expect(out).toEqual({ signedOut: 2 });
    expect(store.ended).toEqual([{ userId: 'u1', ids: ['fam-2', 'fam-key'] }]);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'auth.device.signed_out_others', newValue: { count: 2, by: 'self' } }));
  });

  it('nothing else signed in: nothing ended, nothing audited', async () => {
    const { svc, store, audit } = make({ u1: [row('fam-me')] });
    expect(await svc.signOutOthers({ userId: 'u1', actor: { id: 'u1', ip: null, currentSid: 'fam-me' } })).toEqual({ signedOut: 0 });
    expect(store.ended).toEqual([]);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('an administrator signs out one device or all of a person’s, audited as theirs', async () => {
    const { svc, store, audit } = make({ u2: [row('fam-a'), row('fam-b')] });
    await svc.signOut({ userId: 'u2', deviceId: 'fam-a', actor: { id: 'admin', ip: '192.0.2.1', currentSid: 'fam-admin' } });
    expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'admin', entityId: 'u2', newValue: { devices: ['Chrome on Windows'], by: 'admin' } }));
    const all = await svc.signOutAll({ userId: 'u2', actor: { id: 'admin', ip: '192.0.2.1', currentSid: 'fam-admin' } });
    expect(all).toEqual({ signedOut: 1 });
    expect(store.ended.at(-1)).toEqual({ userId: 'u2', ids: ['fam-b'] });
    expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'auth.device.signed_out_all', newValue: { count: 1, by: 'admin' } }));
  });

  // Security review (Dec 2026): "Sign out of all devices" turns off the person's calendar feed link too.
  it('signing out all of a person’s devices turns off their calendar feed link (even with no sign-in left)', async () => {
    const store = memoryStore({ u2: [row('fam-a')], u3: [] });
    const feedsOff: string[] = [];
    const svc = createDeviceService({ store, now: () => NOW, endCalendarFeed: async (id) => void feedsOff.push(id) });
    await svc.signOutAll({ userId: 'u2', actor: { id: 'admin', ip: null, currentSid: 'fam-admin' } });
    await svc.signOutAll({ userId: 'u3', actor: { id: 'admin', ip: null, currentSid: 'fam-admin' } });
    expect(feedsOff).toEqual(['u2', 'u3']);
    // Signing out one device (or the others) leaves the link alone.
    await svc.signOutOthers({ userId: 'u2', actor: { id: 'u2', ip: null, currentSid: 'fam-a' } });
    expect(feedsOff).toEqual(['u2', 'u3']);
  });

  it('an audit row that can’t be written never undoes the sign-out', async () => {
    const { svc, store, audit } = make({ u1: [row('fam-me'), row('fam-2')] });
    audit.record.mockRejectedValueOnce(new Error('db'));
    await svc.signOut({ userId: 'u1', deviceId: 'fam-2', actor: { id: 'u1', ip: null, currentSid: 'fam-me' } });
    expect(store.ended).toHaveLength(1);
  });
});
