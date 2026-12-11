import { describe, expect, it } from 'vitest';
import { createSecretBox } from '../settings/secret-box';
import type { KeyValue } from '../backups/drive-connection';
import { CLOUD_SERVER_URL, DEFAULT_SMS_REMINDERS, createSmsConfig } from './sms-config';

function memoryKv(): KeyValue & { raw: () => unknown } {
  let value: unknown;
  return { read: async () => value, write: async (v) => void (value = JSON.parse(JSON.stringify(v))), erase: async () => void (value = undefined), raw: () => value };
}

function setup(production = false) {
  const gw = memoryKv();
  const rem = memoryKv();
  const ctry = memoryKv();
  const box = createSecretBox([{ material: 'test-material', info: 'test' }]);
  const config = createSmsConfig({ gateway: gw, reminders: rem, countries: ctry, box, webhookUrl: 'https://task.example.com/api/v1/sms/webhook', now: () => new Date('2026-12-11T08:00:00Z'), production });
  return { config, gw, rem, ctry };
}

const details = { serverUrl: CLOUD_SERVER_URL, username: 'ABCDEF', password: 'secret-pass' };

describe('SMS gateway settings', () => {
  it('on the live site the server address is https and not a local or private address (review: SSRF)', async () => {
    const { config } = setup(true);
    for (const serverUrl of ['http://sms.example.com/3rdparty/v1', 'https://localhost/x', 'https://127.0.0.1/x', 'https://10.1.2.3/x', 'https://172.16.0.9/x', 'https://192.168.1.20:8080/', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://[fd00::1]/x', 'https://[fe80::1]/x', 'https://0.0.0.0/x']) {
      await expect(config.save({ ...details, serverUrl }, 'a'), serverUrl).rejects.toMatchObject({ status: 400 });
    }
    await expect(config.save({ ...details, serverUrl: 'https://sms.example.com/3rdparty/v1' }, 'a')).resolves.toBeTruthy();
    // On a test or developer machine a local gateway is fine.
    await expect(setup(false).config.save({ ...details, serverUrl: 'http://127.0.0.1:4590/3rdparty/v1' }, 'a')).resolves.toBeTruthy();
  });

  it('starts empty, off, with the cloud address as the default', async () => {
    const { config } = setup();
    const v = await config.view();
    expect(v).toMatchObject({ configured: false, enabled: false, tested: false, serverUrl: CLOUD_SERVER_URL, username: '', passwordSaved: false, signingKeySaved: false, webhookUrl: 'https://task.example.com/api/v1/sms/webhook' });
    expect(await config.isOn()).toBe(false);
  });

  it('seals the password and signing key and never shows them', async () => {
    const { config, gw } = setup();
    await config.save({ ...details, signingKey: 'hook-key' }, 'admin1');
    const raw = JSON.stringify(gw.raw());
    expect(raw).not.toContain('secret-pass');
    expect(raw).not.toContain('hook-key');
    expect(raw).toContain('enc:v1:');
    const v = await config.view();
    expect(JSON.stringify(v)).not.toContain('secret-pass');
    expect(v).toMatchObject({ configured: true, passwordSaved: true, signingKeySaved: true, username: 'ABCDEF' });
    expect(await config.gatewayConfig()).toEqual({ serverUrl: CLOUD_SERVER_URL, username: 'ABCDEF', password: 'secret-pass' });
    expect(await config.signingKey()).toBe('hook-key');
  });

  it('needs a password the first time, and keeps the saved one when left out', async () => {
    const { config } = setup();
    await expect(config.save({ serverUrl: CLOUD_SERVER_URL, username: 'ABCDEF' }, 'a')).rejects.toThrow('Enter the password');
    await config.save(details, 'a');
    await config.save({ serverUrl: CLOUD_SERVER_URL, username: 'ABCDEF' }, 'a');
    expect((await config.gatewayConfig())?.password).toBe('secret-pass');
  });

  it('refuses an address that is not http(s)', async () => {
    const { config } = setup();
    await expect(config.save({ ...details, serverUrl: 'ftp://x' }, 'a')).rejects.toThrow('Enter the server address');
    await expect(config.save({ ...details, serverUrl: 'not a url' }, 'a')).rejects.toThrow('Enter the server address');
  });

  it('can be switched on only after a successful test with the current details', async () => {
    const { config } = setup();
    await config.save(details, 'a');
    await expect(config.setEnabled(true)).rejects.toThrow('Send a test SMS');
    await config.recordTest(false, '+968 ••••4567');
    await expect(config.setEnabled(true)).rejects.toThrow('Send a test SMS');
    await config.recordTest(true, '+968 ••••4567');
    expect((await config.view()).tested).toBe(true);
    await config.setEnabled(true);
    expect(await config.isOn()).toBe(true);
    expect((await config.view()).testedTo).toBe('+968 ••••4567');
  });

  it('turns off and asks for a new test when any detail changes', async () => {
    const { config } = setup();
    await config.save(details, 'a');
    await config.recordTest(true, 'x');
    await config.setEnabled(true);
    const same = await config.save({ serverUrl: `${CLOUD_SERVER_URL}/`, username: 'ABCDEF' }, 'a');
    expect(same.turnedOff).toBe(false);
    expect(await config.isOn()).toBe(true);
    for (const change of [{ username: 'OTHER' }, { password: 'new-pass' }, { serverUrl: 'https://sms.example.com/api/3rdparty/v1' }, { signingKey: 'k' }]) {
      await config.save({ ...details, signingKey: null }, 'a');
      await config.recordTest(true, 'x');
      await config.setEnabled(true);
      const r = await config.save({ ...details, ...change }, 'a');
      expect(r.turnedOff, JSON.stringify(change)).toBe(true);
      expect(await config.isOn()).toBe(false);
      expect((await config.view()).tested).toBe(false);
    }
  });

  it('lists what changed without the secret values', async () => {
    const { config } = setup();
    const first = await config.save(details, 'a');
    expect(first.changed).toEqual(['serverUrl', 'username', 'password']);
    const second = await config.save({ ...details, password: 'other', signingKey: 'k' }, 'a');
    expect(second.changed).toEqual(['password', 'signingKey']);
  });

  it('keeps no hash of the password (backups carry system_settings): the test is tied to a random id of the details', async () => {
    const { config, gw } = setup();
    await config.save({ ...details, signingKey: 'hook-key' }, 'a');
    await config.recordTest(true, 'x');
    const raw = JSON.stringify(gw.raw());
    expect(raw).not.toMatch(/"[0-9a-f]{64}"/);
    expect(raw).not.toContain('testedFingerprint');
    expect((await config.view()).tested).toBe(true);
  });

  it('a test counts for the details it was sent with, not ones saved while it was on its way', async () => {
    const { config } = setup();
    await config.save(details, 'a');
    const id = await config.detailsId();
    await config.save({ ...details, password: 'changed' }, 'a');
    await config.recordTest(true, 'x', id);
    expect((await config.view()).tested).toBe(false);
    await config.recordTest(true, 'x', await config.detailsId());
    expect((await config.view()).tested).toBe(true);
  });

  it('can be switched off at any time', async () => {
    const { config } = setup();
    await config.save(details, 'a');
    await config.recordTest(true, 'x');
    await config.setEnabled(true);
    await config.setEnabled(false);
    expect(await config.isOn()).toBe(false);
  });

  it('keeps the registered webhooks', async () => {
    const { config } = setup();
    await config.save(details, 'a');
    await config.setWebhooks([{ id: 'w1', event: 'sms:sent', url: 'https://x' }]);
    expect((await config.view()).webhooks).toEqual([{ id: 'w1', event: 'sms:sent', url: 'https://x', registeredAt: '2026-12-11T08:00:00.000Z' }]);
  });

  it('says so when the saved password cannot be read (the server key changed)', async () => {
    const { config, gw } = setup();
    await config.save(details, 'a');
    const raw = gw.raw() as Record<string, unknown>;
    await gw.write({ ...raw, password: 'enc:v1:aaaa.bbbb.cccc', enabled: true });
    expect(await config.gatewayConfig()).toBeNull();
    expect(await config.isOn()).toBe(false);
    expect((await config.view()).problem).toMatch(/can’t be read/);
  });
});

describe('SMS reminder times', () => {
  it('defaults to 24 h and 2 h before, overdue at 09:00, at most 7', async () => {
    const { config } = setup();
    expect(await config.reminders()).toEqual(DEFAULT_SMS_REMINDERS);
    expect(DEFAULT_SMS_REMINDERS).toEqual({ beforeMinutes: [1440, 120], overdueAt: '09:00', overdueMax: 7 });
  });

  it('saves them sorted, once each, within the limits', async () => {
    const { config } = setup();
    expect(await config.saveReminders({ beforeMinutes: [60, 2880, 60], overdueAt: '08:30', overdueMax: 3 })).toEqual({ beforeMinutes: [2880, 60], overdueAt: '08:30', overdueMax: 3 });
    expect(await config.reminders()).toEqual({ beforeMinutes: [2880, 60], overdueAt: '08:30', overdueMax: 3 });
    expect(await config.saveReminders({ beforeMinutes: [], overdueAt: '09:00', overdueMax: 7 })).toEqual({ beforeMinutes: [], overdueAt: '09:00', overdueMax: 7 });
    await expect(config.saveReminders({ beforeMinutes: [5], overdueAt: '09:00', overdueMax: 7 })).rejects.toThrow();
    await expect(config.saveReminders({ beforeMinutes: [60], overdueAt: '25:00', overdueMax: 7 })).rejects.toThrow();
    await expect(config.saveReminders({ beforeMinutes: [60], overdueAt: '09:00', overdueMax: 0 })).rejects.toThrow();
    await expect(config.saveReminders({ beforeMinutes: [60, 120, 180, 240, 300, 360, 420], overdueAt: '09:00', overdueMax: 7 })).rejects.toThrow();
  });

  it('falls back to the defaults when the stored value is broken', async () => {
    const { config, rem } = setup();
    await rem.write({ beforeMinutes: 'x' });
    expect(await config.reminders()).toEqual(DEFAULT_SMS_REMINDERS);
  });
});

describe('SMS allowed countries (owner: the administrator sets them)', () => {
  it('is Oman only until an administrator changes it', async () => {
    const { config } = setup();
    expect(await config.allowedCountries()).toEqual(['OM']);
  });

  it('saves the picked countries once each, in the list’s order', async () => {
    const { config, ctry } = setup();
    expect(await config.saveAllowedCountries({ countries: ['IN', 'OM', 'IN', 'US'] })).toEqual(['OM', 'IN', 'US']);
    expect(await config.allowedCountries()).toEqual(['OM', 'IN', 'US']);
    expect(ctry.raw()).toEqual({ countries: ['OM', 'IN', 'US'] });
  });

  it('refuses an empty list (“Pick at least one country.”) and a country that isn’t listed', async () => {
    const { config } = setup();
    await expect(config.saveAllowedCountries({ countries: [] })).rejects.toThrow('Pick at least one country.');
    await expect(config.saveAllowedCountries({})).rejects.toThrow('Pick at least one country.');
    await expect(config.saveAllowedCountries({ countries: ['OM', 'XX'] })).rejects.toMatchObject({ status: 400 });
    expect(await config.allowedCountries()).toEqual(['OM']);
  });

  it('reads a value kept as JSON text (MariaDB) and falls back to Oman when the stored value is broken or empty', async () => {
    const { config, ctry } = setup();
    await ctry.write('{"countries":["AE","OM"]}');
    expect(await config.allowedCountries()).toEqual(['OM', 'AE']);
    await ctry.write({ countries: [] });
    expect(await config.allowedCountries()).toEqual(['OM']);
    await ctry.write({ countries: 'OM' });
    expect(await config.allowedCountries()).toEqual(['OM']);
  });
});
