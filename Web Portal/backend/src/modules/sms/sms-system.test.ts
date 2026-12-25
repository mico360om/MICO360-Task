import { describe, expect, it } from 'vitest';
import type { KeyValue } from '../backups/drive-connection';
import { extrasWorld, MIN } from './sms-extras-harness';
import { SYSTEM_PER_DAY } from './sms-service';
import { JOB_FAILS_IN_A_ROW, NO_BACKUP_MS, PHONE_OFFLINE_MS, SYSTEM_WORDS, createCrashMarker, createJobStreaks, createSystemSource, noBackupEvent, phoneOfflineEvent } from './sms-system';

const DAILY = { automatic: true, frequency: 'daily' } as const;
import { fitsOne, systemSmsText } from './sms-text';

// More SMS, kind 5 (owner, 12 Dec 2026): system alerts to administrators — the nightly backup failed or none worked in
// 26 h, a background job failed 3 runs in a row, the server restarted after a crash, the SMS phone offline over 30 min.
// At most 5 a day per administrator.

const HOUR = 60 * MIN;

function systemWorld(opts: { kinds?: Record<string, unknown>; conditions?: () => Promise<{ key: string; what: string; path?: string }[]> } = {}) {
  const src = createSystemSource({ admins: async () => ['boss', 'u1'], appUrl: 'https://task.example.com', conditions: opts.conditions });
  const w = extrasWorld({ kinds: { system: true, ...opts.kinds }, sources: () => [src] });
  return { ...w, src };
}

describe('system alerts: texts', () => {
  it('each fits one SMS and links to the site', () => {
    for (const what of [SYSTEM_WORDS.backupFailed, SYSTEM_WORDS.noBackup, SYSTEM_WORDS.jobFailed('deadline reminder sweep'), SYSTEM_WORDS.crashed, SYSTEM_WORDS.phoneOffline]) {
      const t = systemSmsText(what, 'https://task.example.com/admin/settings');
      expect(fitsOne(t)).toBe(true);
      expect(t.startsWith('MICO360 alert: ')).toBe(true);
    }
  });
});

describe('system alerts: through the outbox', () => {
  it('goes to administrators only (not to an employee), once per event', async () => {
    const w = systemWorld();
    w.src.raise({ key: 'backup:2026-12-13', what: SYSTEM_WORDS.backupFailed });
    await w.service.run();
    expect(w.sent.map((s) => s.phone)).toEqual(['+96899998888']);
    expect(w.sent[0]!.text).toContain('the nightly backup failed');
    w.src.raise({ key: 'backup:2026-12-13', what: SYSTEM_WORDS.backupFailed });
    w.tick(2 * HOUR);
    await w.service.run();
    expect(w.sent).toHaveLength(1);
  });

  it('at most 5 a day per administrator', async () => {
    const w = systemWorld();
    for (let i = 0; i < 8; i++) {
      w.src.raise({ key: `e${i}`, what: SYSTEM_WORDS.crashed });
      await w.service.run();
      w.tick(HOUR);
    }
    expect(w.sent).toHaveLength(SYSTEM_PER_DAY);
  });

  it('switched off by the admin, or by the administrator for themselves: none', async () => {
    const off = systemWorld({ kinds: { system: false } });
    off.src.raise({ key: 'x', what: SYSTEM_WORDS.crashed });
    await off.service.run();
    expect(off.sent).toHaveLength(0);
    const w = systemWorld();
    w.state.people.set('boss', { ...w.state.people.get('boss')!, kinds: { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: false } });
    w.src.raise({ key: 'x', what: SYSTEM_WORDS.crashed });
    await w.service.run();
    expect(w.sent).toHaveLength(0);
  });

  it('conditions checked at each sweep (no backup in 26 h): one SMS per stale period', async () => {
    let last = new Date('2026-12-12T00:00:00Z');
    const w = systemWorld({ conditions: async () => [noBackupEvent(last, w.at(), DAILY)].filter((e): e is NonNullable<typeof e> => !!e) });
    await w.service.run(); // 13 Dec 06:00: 30 h since
    expect(w.sent).toHaveLength(1);
    w.tick(HOUR);
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    last = new Date(w.at().getTime());
    w.tick(27 * HOUR);
    await w.service.run();
    expect(w.sent).toHaveLength(2);
  });
});

describe('system alerts: the conditions', () => {
  it('no successful backup in 26 h', () => {
    const now = new Date('2026-12-13T06:00:00Z');
    expect(noBackupEvent(new Date(now.getTime() - NO_BACKUP_MS + MIN), now, DAILY)).toBeNull();
    expect(noBackupEvent(new Date(now.getTime() - NO_BACKUP_MS - MIN), now, DAILY)).toMatchObject({ what: SYSTEM_WORDS.noBackup });
    expect(noBackupEvent(null, now, DAILY)).toBeNull();
    // Admin → Backups decides what is late: a day without a copy is as chosen when they are weekly, monthly or off.
    const old = new Date(now.getTime() - 5 * 24 * HOUR);
    for (const frequency of ['daily', '12h', '6h', 'hourly'] as const) expect(noBackupEvent(old, now, { automatic: true, frequency }), frequency).not.toBeNull();
    for (const frequency of ['weekly', 'monthly'] as const) expect(noBackupEvent(old, now, { automatic: true, frequency }), frequency).toBeNull();
    expect(noBackupEvent(old, now, { automatic: false, frequency: 'daily' })).toBeNull();
  });

  it('the SMS phone offline over 30 minutes: only while another phone can carry it; else only logged', () => {
    const now = new Date('2026-12-13T06:00:00Z');
    const since = new Date(now.getTime() - PHONE_OFFLINE_MS - MIN).toISOString();
    expect(phoneOfflineEvent({ offlineSince: since, otherOnline: true }, now)).toMatchObject({ what: SYSTEM_WORDS.phoneOffline, key: `phone:${since}` });
    expect(phoneOfflineEvent({ offlineSince: new Date(now.getTime() - 10 * MIN).toISOString(), otherOnline: true }, now)).toBeNull();
    expect(phoneOfflineEvent({ offlineSince: since, otherOnline: false }, now)).toBe('log');
    expect(phoneOfflineEvent({ offlineSince: null, otherOnline: true }, now)).toBeNull();
  });

  it('a job failing 3 runs in a row: one alert per job per 6 hours; a good run starts the count again', () => {
    let now = new Date('2026-12-13T06:00:00Z');
    const raised: string[] = [];
    const s = createJobStreaks({ now: () => now, raise: (e) => void raised.push(e.key) });
    s.record('sms-sweep', false);
    s.record('sms-sweep', false);
    s.record('sms-sweep', true);
    s.record('sms-sweep', false);
    s.record('sms-sweep', false);
    expect(raised).toHaveLength(0);
    s.record('sms-sweep', false);
    expect(raised).toHaveLength(1);
    expect(JOB_FAILS_IN_A_ROW).toBe(3);
    s.record('sms-sweep', false);
    now = new Date(now.getTime() + 5 * HOUR);
    s.record('sms-sweep', false);
    expect(raised).toHaveLength(1);
    now = new Date(now.getTime() + 2 * HOUR);
    s.record('sms-sweep', false);
    expect(raised).toHaveLength(2);
    s.record('room-sweep', false);
    s.record('room-sweep', false);
    s.record('room-sweep', false);
    expect(raised).toHaveLength(3);
  });

  it('the server restarted after a crash: the marker was left by a run that didn’t stop cleanly', async () => {
    const kv = memoryKv();
    const m = createCrashMarker({ kv, now: () => new Date('2026-12-13T06:00:00Z') });
    expect(await m.start()).toBe(false); // first start ever
    await m.clear(); // a clean stop
    expect(await m.start()).toBe(false);
    expect(await m.start()).toBe(true); // started again without a clean stop
  });
});

function memoryKv(): KeyValue {
  let value: unknown;
  return { read: async () => value, write: async (v) => void (value = JSON.parse(JSON.stringify(v))), erase: async () => void (value = undefined) };
}
