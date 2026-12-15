import { describe, it, expect, vi } from 'vitest';
import type { KeyValue } from '../backups/drive-connection';
import { ALERT_EVERY_MS, DEFAULT_SITE_ALERT_SETTINGS, WINDOW_MS, type ErrorWindowFacts, type SiteWatchRow } from './site-alert-rules';
import { TEST_EVERY_MS, createSiteAlerts, testSummary, type SiteAlertDelivery, type TestOutcome } from './site-alerts-service';

function memKv(initial?: unknown): KeyValue & { value: unknown } {
  const kv = {
    value: initial,
    read: async () => kv.value,
    write: async (v: unknown) => void (kv.value = JSON.parse(JSON.stringify(v))),
    erase: async () => void (kv.value = undefined),
  };
  return kv;
}

function harness(over: { facts?: Partial<ErrorWindowFacts>; settings?: unknown; watch?: SiteWatchRow | null; test?: TestOutcome } = {}) {
  let now = new Date('2026-12-15T10:00:00Z');
  const settings = memKv(over.settings);
  const state = memKv();
  const delivered: SiteAlertDelivery[] = [];
  const errors = vi.fn(async (_since: Date, _newSince: Date): Promise<ErrorWindowFacts> => ({ server: 0, any: 0, newServer: [], ...over.facts }));
  const test = vi.fn(async (_userId: string): Promise<TestOutcome> => over.test ?? { sms: 'sent', email: 'sent' });
  const svc = createSiteAlerts({
    settings,
    state,
    errors,
    watch: async () => over.watch ?? null,
    deliver: async (a) => void delivered.push(a),
    channels: async () => ({ sms: true, email: false }),
    test,
    now: () => now,
  });
  return { svc, settings, state, delivered, errors, test, advance: (ms: number) => (now = new Date(now.getTime() + ms)), now: () => now };
}

describe('site alerts: the error sweep', () => {
  it('asks the Error log for the last 15 minutes (and the hour, for new errors)', async () => {
    const h = harness();
    await h.svc.sweep();
    const [since, newSince] = h.errors.mock.calls[0]!;
    expect(h.now().getTime() - since.getTime()).toBe(WINDOW_MS);
    expect(h.now().getTime() - newSince.getTime()).toBe(ALERT_EVERY_MS);
    expect(h.delivered).toHaveLength(0);
  });

  it('over a limit: delivers one alert, then stays quiet for an hour', async () => {
    const h = harness({ facts: { server: 11, any: 11 } });
    await h.svc.sweep();
    expect(h.delivered).toHaveLength(1);
    expect(h.delivered[0]!.what).toBe('11 server errors in the last 15 minutes.');
    expect(h.delivered[0]!.key).toMatch(/^errors:server:/);
    h.advance(5 * 60_000);
    await h.svc.sweep();
    expect(h.delivered).toHaveLength(1);
    h.advance(ALERT_EVERY_MS);
    await h.svc.sweep();
    expect(h.delivered).toHaveLength(2);
  });

  it('switched off: does not even read the Error log', async () => {
    const h = harness({ settings: { ...DEFAULT_SITE_ALERT_SETTINGS, on: false }, facts: { server: 99 } });
    await h.svc.sweep();
    expect(h.errors).not.toHaveBeenCalled();
    expect(h.delivered).toHaveLength(0);
  });

  it('a failed delivery is not retried every 5 minutes (the hour still counts)', async () => {
    const h = harness({ facts: { server: 30 } });
    const svc = createSiteAlerts({
      settings: h.settings,
      state: h.state,
      errors: async () => ({ server: 30, any: 30, newServer: [] }),
      watch: async () => null,
      deliver: async () => {
        throw new Error('down');
      },
      channels: async () => ({ sms: false, email: false }),
      test: h.test,
      now: () => h.now(),
    });
    await expect(svc.sweep()).rejects.toThrow('down');
    expect((h.state.value as { last: Record<string, string> }).last.server).toBe(h.now().toISOString());
  });
});

describe('site alerts: the card', () => {
  it('shows the settings, the site check and the delivery channels', async () => {
    const checkedAt = new Date('2026-12-15T09:58:00Z');
    const h = harness({ watch: { checkedAt, ok: true, detail: null, downSince: null, lastAlertAt: null, lastAlert: null } });
    const v = await h.svc.view();
    expect(v.settings).toEqual(DEFAULT_SITE_ALERT_SETTINGS);
    expect(v.watchdog.state).toBe('ok');
    expect(v.watchdog.checkedAt).toBe(checkedAt.toISOString());
    expect(v.channels).toEqual({ sms: true, email: false });
    expect(v.lastAlerts).toEqual({});
  });

  it('saves checked settings and refuses wrong ones in plain words', async () => {
    const h = harness();
    const saved = await h.svc.save({ on: false, serverErrors: 20, anyErrors: 50, newErrorRepeats: 3 });
    expect(saved.settings).toEqual({ on: false, serverErrors: 20, anyErrors: 50, newErrorRepeats: 3 });
    expect(h.settings.value).toEqual({ on: false, serverErrors: 20, anyErrors: 50, newErrorRepeats: 3 });
    await expect(h.svc.save({ on: true, serverErrors: 1, anyErrors: 50, newErrorRepeats: 3 })).rejects.toThrow(/Server errors: a whole number/);
  });

  it('a test alert goes to the administrator who asked, at most every 30 seconds each', async () => {
    const h = harness();
    expect(await h.svc.sendTest('admin-1')).toMatchObject({ sms: 'sent', email: 'sent' });
    expect(h.test).toHaveBeenCalledWith('admin-1');
    await expect(h.svc.sendTest('admin-1')).rejects.toThrow(/wait/i);
    expect(await h.svc.sendTest('admin-2')).toMatchObject({ sms: 'sent' });
    h.advance(TEST_EVERY_MS);
    expect(await h.svc.sendTest('admin-1')).toMatchObject({ sms: 'sent' });
  });

  it('says what the test did in one plain sentence', () => {
    expect(testSummary({ sms: 'sent', email: 'sent' })).toBe('Test alert sent by SMS and email. Check your phone and inbox.');
    expect(testSummary({ sms: 'no-number', email: 'sent' })).toBe('Test alert sent by email. No SMS: add your mobile number and switch on SMS and System alerts in Settings → SMS alerts.');
    expect(testSummary({ sms: 'off', email: 'off' })).toBe('Nothing was sent: SMS is off and email isn’t set up on this server.');
    expect(testSummary({ sms: 'failed', smsReason: 'The gateway didn’t answer in time.', email: 'no-email' })).toBe(
      'Nothing was sent. SMS failed: The gateway didn’t answer in time. No email: your account has no email address.',
    );
  });
});
