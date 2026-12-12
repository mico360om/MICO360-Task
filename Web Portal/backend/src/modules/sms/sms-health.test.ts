import { describe, expect, it } from 'vitest';
import type { KeyValue } from '../backups/drive-connection';
import type { GatewayConfig, HealthResult } from './gateway-client';
import { createSmsHealth, HEALTH_EVERY_MS, SMS_HEALTH_WORDS } from './sms-health';
import { createMemorySmsStore } from './memory-sms-store';

// Owner (12 Dec 2026): the gateway phone is checked every 15 minutes while SMS alerts are on; administrators get one
// bell when it goes offline and one when it is back.
function memoryKv(): KeyValue & { value: unknown } {
  const kv = { value: undefined as unknown, read: async () => kv.value, write: async (v: unknown) => void (kv.value = JSON.parse(JSON.stringify(v))), erase: async () => void (kv.value = undefined) };
  return kv;
}

const MAIN: GatewayConfig = { serverUrl: 'https://api.sms-gate.app/3rdparty/v1', username: 'u', password: 'p' };

function world() {
  let clock = new Date('2026-12-12T06:00:00Z');
  const kv = memoryKv();
  const bells: { title: string; body: string }[] = [];
  const answers: HealthResult[] = [];
  const state = { on: true, stuck: 0, checks: 0 };
  const health = createSmsHealth({
    kv,
    now: () => clock,
    isOn: async () => state.on,
    gateways: async () => [{ id: 'main', name: 'Main phone', isDefault: true, cfg: MAIN, usable: true }],
    gateway: {
      async health() {
        state.checks++;
        return answers.shift() ?? { ok: true, online: true, lastSeen: clock.toISOString(), reason: null };
      },
    },
    stuckCount: async () => state.stuck,
    notifyAdmins: async (title, body) => void bells.push({ title, body }),
  });
  return { health, kv, bells, answers, state, tick: (ms: number) => (clock = new Date(clock.getTime() + ms)), at: () => clock };
}

describe('SMS phone health check', () => {
  it('checks every 15 minutes while SMS alerts are on (never while they are off)', async () => {
    const w = world();
    await w.health.maybeCheck();
    await w.health.maybeCheck();
    expect(w.state.checks).toBe(1);
    w.tick(HEALTH_EVERY_MS);
    await w.health.maybeCheck();
    expect(w.state.checks).toBe(2);
    w.state.on = false;
    w.tick(HEALTH_EVERY_MS);
    await w.health.maybeCheck();
    expect(w.state.checks).toBe(2);
  });

  it('one bell when the phone goes offline, none while it stays offline, one when it is back', async () => {
    const w = world();
    await w.health.check();
    expect(w.bells).toEqual([]);
    for (let i = 0; i < 3; i++) {
      w.answers.push({ ok: false, retry: true, reason: 'Couldn’t reach the gateway (ECONNREFUSED).' });
      w.tick(HEALTH_EVERY_MS);
      await w.health.maybeCheck();
    }
    expect(w.bells).toEqual([{ title: "SMS phone 'Main phone' is offline", body: 'Couldn’t reach the gateway (ECONNREFUSED). Messages wait until it is back.' }]);
    const offline = await w.health.view();
    expect(offline.main).toMatchObject({ online: false, since: '2026-12-12T06:15:00.000Z', reason: 'Couldn’t reach the gateway (ECONNREFUSED).' });
    w.tick(HEALTH_EVERY_MS);
    await w.health.maybeCheck();
    expect(w.bells.at(-1)).toEqual({ title: "SMS phone 'Main phone' is back online", body: SMS_HEALTH_WORDS.backBody });
    expect(w.bells).toHaveLength(2);
    expect((await w.health.view()).main).toMatchObject({ online: true, reason: null });
  });

  it('a phone not seen for 30 minutes is offline; the last time it was seen is kept', async () => {
    const w = world();
    w.answers.push({ ok: true, online: false, lastSeen: '2026-12-12T05:00:00.000Z', reason: 'The phone hasn’t been online for over 30 minutes.' });
    await w.health.check();
    expect((await w.health.view()).main).toMatchObject({ online: false, lastSeen: '2026-12-12T05:00:00.000Z' });
    expect(w.bells).toHaveLength(1);
  });

  it('counts messages the gateway accepted that the phone hasn’t sent for 15 minutes', async () => {
    const w = world();
    w.state.stuck = 2;
    await w.health.check();
    expect(await w.health.view()).toMatchObject({ stuck: 2, checkedAt: '2026-12-12T06:00:00.000Z' });
  });

  it('“Check now” checks at once, even while SMS alerts are off', async () => {
    const w = world();
    w.state.on = false;
    const v = await w.health.check();
    expect(w.state.checks).toBe(1);
    expect(v.main).toMatchObject({ online: true });
  });
});

describe('the outbox: messages the phone hasn’t sent', () => {
  it('counts rows accepted before the time, still Pending or Processed, never sent by the phone', async () => {
    const store = createMemorySmsStore(() => new Date('2026-12-12T06:00:00Z'));
    const base = { taskId: 't1', userId: 'u1', kind: 'ASSIGNED' as const, beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', nextAttemptAt: new Date() };
    const old = new Date('2026-12-12T05:30:00Z');
    for (const [key, status, gatewayState, acceptedAt, sentAt] of [
      ['a', 'SENT', 'Pending', old, null],
      ['b', 'SENT', 'Processed', old, null],
      ['c', 'SENT', 'Sent', old, old],
      ['d', 'SENT', 'Pending', new Date('2026-12-12T05:55:00Z'), null],
      ['e', 'DELIVERED', 'Delivered', old, old],
    ] as const) {
      const row = await store.insert({ ...base, dedupeKey: key, status });
      await store.update(row!.id, { gatewayState, acceptedAt, sentAt });
    }
    expect(await store.stuckCount(new Date('2026-12-12T05:45:00Z'))).toBe(2);
  });
});

describe('SMS phone health check with several gateways (12 Dec 2026)', () => {
  const cfg = (id: string): GatewayConfig => ({ serverUrl: `https://${id}/3rdparty/v1`, username: id, password: 'p' });
  function many() {
    const kv = memoryKv();
    const bells: { title: string; body: string }[] = [];
    const answers = new Map<string, HealthResult>();
    const health = createSmsHealth({
      kv,
      isOn: async () => true,
      gateways: async () => [
        { id: 'g1', name: 'Office phone', isDefault: true, cfg: cfg('g1'), usable: true },
        { id: 'g2', name: 'Site phone', isDefault: false, cfg: cfg('g2'), usable: true },
        { id: 'g3', name: 'Spare phone', isDefault: false, cfg: cfg('g3'), usable: false },
      ],
      gateway: { health: async (c) => answers.get(c.serverUrl) ?? { ok: true, online: true, lastSeen: null, reason: null } },
      stuckCount: async () => 0,
      notifyAdmins: async (title, body) => void bells.push({ title, body }),
    });
    return { health, bells, answers };
  }
  const down: HealthResult = { ok: false, retry: true, reason: 'The gateway answered 503.' };

  it('checks every gateway; a bell names the one offline and the one carrying the messages', async () => {
    const w = many();
    w.answers.set(cfg('g1').serverUrl, down);
    const v = await w.health.check();
    expect(v.gateways.map((g) => [g.id, g.online])).toEqual([['g1', false], ['g2', true], ['g3', true]]);
    expect(v.main.online).toBe(false);
    expect(w.bells).toEqual([{ title: "SMS phone 'Office phone' is offline", body: "The gateway answered 503. Messages go through 'Site phone' until it is back." }]);
    expect(await w.health.isOffline('g1')).toBe(true);
    expect(await w.health.anyOnline()).toBe(true);
  });

  it('all offline: one bell "All SMS phones are offline"; back: a bell naming it', async () => {
    const w = many();
    for (const id of ['g1', 'g2', 'g3']) w.answers.set(cfg(id).serverUrl, down);
    await w.health.check();
    expect(w.bells).toEqual([{ title: 'All SMS phones are offline', body: 'The gateway answered 503. Messages wait until one is back.' }]);
    expect(await w.health.anyOnline()).toBe(false);
    w.answers.delete(cfg('g2').serverUrl);
    await w.health.check();
    expect(w.bells.at(-1)).toEqual({ title: "SMS phone 'Site phone' is back online", body: SMS_HEALTH_WORDS.backBody });
  });

  it('only an untested gateway online: the sign-in code by SMS isn’t offered', async () => {
    const w = many();
    w.answers.set(cfg('g1').serverUrl, down);
    w.answers.set(cfg('g2').serverUrl, down);
    await w.health.check();
    expect(await w.health.anyOnline()).toBe(false);
  });

  it('the state saved before several gateways reads as the gateways main and backup', async () => {
    const kv = memoryKv();
    kv.value = { main: { online: false, since: '2026-12-12T05:00:00.000Z', lastSeen: null, reason: 'x', checkedAt: null }, backup: null, stuck: 0, checkedAt: null };
    const health = createSmsHealth({ kv, isOn: async () => true, gateways: async () => [{ id: 'main', name: 'Main phone', isDefault: true, cfg: MAIN, usable: true }], gateway: { health: async () => ({ ok: true, online: true, lastSeen: null, reason: null }) }, stuckCount: async () => 0, notifyAdmins: async () => {} });
    expect(await health.isOffline('main')).toBe(true);
  });
});
