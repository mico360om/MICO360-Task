import { describe, expect, it } from 'vitest';
import type { KeyValue } from '../backups/drive-connection';
import { createSecretBox } from '../settings/secret-box';
import { CLOUD_SERVER_URL, createSmsConfig } from './sms-config';
import { GATEWAY_WORDS, MAX_GATEWAYS, createSmsGateways } from './sms-gateways';

// Several SMS gateways (owner, 12 Dec 2026): up to 5, one Default, the rest backups in order.

function memoryKv(initial?: unknown): KeyValue & { raw: () => unknown } {
  let value: unknown = initial;
  return { read: async () => value, write: async (v) => void (value = JSON.parse(JSON.stringify(v))), erase: async () => void (value = undefined), raw: () => value };
}
const box = createSecretBox([{ material: 'test-material', info: 'test' }]);
const at = () => new Date('2026-12-13T06:00:00Z');
const details = (u: string) => ({ serverUrl: CLOUD_SERVER_URL, username: u, password: `pass-${u}` });

function setup(legacy: { main?: KeyValue; backup?: KeyValue } = {}) {
  const kv = memoryKv();
  const g = createSmsGateways({ kv, legacyMain: legacy.main, legacyBackup: legacy.backup, reminders: memoryKv(), countries: memoryKv(), box, webhookUrl: 'https://x/api/v1/sms/webhook', now: at });
  return { g, kv };
}
async function tested(g: ReturnType<typeof setup>['g'], id: string) {
  const c = await g.configOf(id);
  await c.recordTest(true, '+968 ••••4567', await c.detailsId());
}

describe('SMS gateways: the list', () => {
  it('the old main gateway and backup phone become "Main phone" (Default) and "Backup phone": nothing lost', async () => {
    const oldMain = memoryKv();
    const oldBackup = memoryKv();
    const mk = (kv: KeyValue) => createSmsConfig({ gateway: kv, reminders: memoryKv(), countries: memoryKv(), box, webhookUrl: 'https://x', now: at });
    const m = mk(oldMain);
    await m.save({ ...details('MAIN'), signingKey: 'sign-main' }, 'a');
    await m.recordTest(true, '+968 ••••1111');
    await m.setEnabled(true);
    await mk(oldBackup).save(details('BACK'), 'a');
    const { g } = setup({ main: oldMain, backup: oldBackup });
    const list = await g.list();
    expect(list.map((x) => [x.id, x.name, x.isDefault, x.username])).toEqual([
      ['main', 'Main phone', true, 'MAIN'],
      ['backup', 'Backup phone', false, 'BACK'],
    ]);
    expect(list[0]).toMatchObject({ enabled: true, tested: true, signingKeySaved: true });
    expect(await g.main.isOn()).toBe(true);
    expect((await g.configs()).get('main')!.cfg.password).toBe('pass-MAIN');
    expect(oldMain.raw()).toBeTruthy(); // left as it was
  });

  it('add up to 5; the first is the Default; names must differ; details untested', async () => {
    const { g } = setup();
    const a = await g.add({ name: 'Site phone', ...details('A') }, 'a');
    expect(a).toMatchObject({ isDefault: true, tested: false, active: true });
    await expect(g.add({ name: 'site PHONE', ...details('B') }, 'a')).rejects.toThrow(GATEWAY_WORDS.nameTaken);
    for (let i = 2; i <= MAX_GATEWAYS; i++) await g.add({ name: `Phone ${i}`, ...details(`U${i}`) }, 'a');
    await expect(g.add({ name: 'Six', ...details('S') }, 'a')).rejects.toThrow(GATEWAY_WORDS.tooMany);
    await expect(g.add({ name: '', ...details('S') }, 'a')).rejects.toThrow();
  });

  it('a bad detail adds nothing', async () => {
    const { g } = setup();
    await expect(g.add({ name: 'X', serverUrl: 'not a url', username: 'u', password: 'p' }, 'a')).rejects.toMatchObject({ status: 400 });
    expect(await g.list()).toEqual([]);
  });

  it('editing the details makes it untested (the Default’s switches SMS off); a new name alone doesn’t', async () => {
    const { g } = setup();
    const a = await g.add({ name: 'Site phone', ...details('A') }, 'a');
    await tested(g, a.id);
    await g.main.setEnabled(true);
    const renamed = await g.edit(a.id, { name: 'Office phone' }, 'a');
    expect(renamed).toMatchObject({ changed: ['name'], turnedOff: false });
    expect(renamed.gateway).toMatchObject({ name: 'Office phone', tested: true, enabled: true });
    const changed = await g.edit(a.id, { username: 'A2' }, 'a');
    expect(changed).toMatchObject({ changed: ['username'], turnedOff: true });
    expect(changed.gateway.tested).toBe(false);
    expect(await g.main.isOn()).toBe(false);
  });

  it('Make default: SMS on moves with it when it is tested; else SMS goes off', async () => {
    const { g } = setup();
    const a = await g.add({ name: 'A', ...details('A') }, 'a');
    const b = await g.add({ name: 'B', ...details('B') }, 'a');
    await tested(g, a.id);
    await g.main.setEnabled(true);
    await tested(g, b.id);
    expect(await g.makeDefault(b.id)).toMatchObject({ turnedOff: false, from: 'A' });
    expect((await g.list()).map((x) => [x.name, x.isDefault, x.enabled])).toEqual([
      ['B', true, true],
      ['A', false, false],
    ]);
    const c = await g.add({ name: 'C', ...details('C') }, 'a');
    expect(await g.makeDefault(c.id)).toMatchObject({ turnedOff: true });
    expect(await g.main.isOn()).toBe(false);
  });

  it('move up/down; switch off; delete (never the Default)', async () => {
    const { g } = setup();
    const a = await g.add({ name: 'A', ...details('A') }, 'a');
    const b = await g.add({ name: 'B', ...details('B') }, 'a');
    const c = await g.add({ name: 'C', ...details('C') }, 'a');
    expect((await g.move(c.id, 'up')).map((x) => x.name)).toEqual(['A', 'C', 'B']);
    expect((await g.move(a.id, 'up')).map((x) => x.name)).toEqual(['A', 'C', 'B']);
    await expect(g.setActive(a.id, false)).rejects.toThrow(GATEWAY_WORDS.offDefault);
    expect(await g.setActive(b.id, false)).toEqual({ before: true, after: false });
    await expect(g.remove(a.id)).rejects.toThrow(GATEWAY_WORDS.deleteDefault);
    expect(await g.remove(c.id)).toBe('C');
    expect((await g.list()).map((x) => x.name)).toEqual(['A', 'B']);
  });

  it('sending order: the Default, then switched-on gateways whose last test passed, by order', async () => {
    const { g } = setup();
    const a = await g.add({ name: 'A', ...details('A') }, 'a');
    const b = await g.add({ name: 'B', ...details('B') }, 'a');
    const c = await g.add({ name: 'C', ...details('C') }, 'a');
    const d = await g.add({ name: 'D', ...details('D') }, 'a');
    await tested(g, b.id);
    await tested(g, c.id);
    await tested(g, d.id);
    await g.setActive(c.id, false);
    await g.move(d.id, 'up');
    await g.move(d.id, 'up');
    expect((await g.routing()).map((x) => x.name)).toEqual(['A', 'D', 'B']);
    expect(a.id).toBeTruthy();
  });

  it('saving the details with no gateway yet makes "Main phone", the Default', async () => {
    const { g } = setup();
    await g.main.save(details('M'), 'a');
    expect((await g.list()).map((x) => [x.id, x.name, x.isDefault])).toEqual([['main', 'Main phone', true]]);
  });
});
