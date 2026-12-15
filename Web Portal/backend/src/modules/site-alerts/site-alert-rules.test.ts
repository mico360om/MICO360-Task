import { describe, it, expect } from 'vitest';
import {
  ALERT_EVERY_MS,
  DEFAULT_SITE_ALERT_SETTINGS,
  WATCHDOG_STALE_MS,
  WINDOW_MS,
  errorPileUp,
  parseSiteAlertSettings,
  readSiteAlertSettings,
  watchdogView,
  type ErrorWindowFacts,
} from './site-alert-rules';

const NOW = new Date('2026-12-15T10:00:00Z');
const facts = (over: Partial<ErrorWindowFacts> = {}): ErrorWindowFacts => ({ server: 0, any: 0, newServer: [], ...over });

describe('site alert settings', () => {
  it('reads defaults when nothing (or nonsense) is saved, and MariaDB text JSON', () => {
    expect(readSiteAlertSettings(undefined)).toEqual(DEFAULT_SITE_ALERT_SETTINGS);
    expect(readSiteAlertSettings({ on: 'yes', serverErrors: -3 })).toEqual(DEFAULT_SITE_ALERT_SETTINGS);
    expect(readSiteAlertSettings(JSON.stringify({ on: false, serverErrors: 20, anyErrors: 40, newErrorRepeats: 3 }))).toEqual({ on: false, serverErrors: 20, anyErrors: 40, newErrorRepeats: 3 });
  });

  it('defaults: on, 10 server errors, 25 of any kind, a new server error 5 times', () => {
    expect(DEFAULT_SITE_ALERT_SETTINGS).toEqual({ on: true, serverErrors: 10, anyErrors: 25, newErrorRepeats: 5 });
  });

  it('checks what an administrator saves (whole numbers in range), with plain words', () => {
    expect(parseSiteAlertSettings({ on: true, serverErrors: 3, anyErrors: 5, newErrorRepeats: 2 })).toEqual({ ok: true, value: { on: true, serverErrors: 3, anyErrors: 5, newErrorRepeats: 2 } });
    const bad = parseSiteAlertSettings({ on: true, serverErrors: 0, anyErrors: 25, newErrorRepeats: 5 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.message).toMatch(/server errors/i);
    expect(parseSiteAlertSettings({ on: true, serverErrors: 10, anyErrors: 25, newErrorRepeats: 5.5 }).ok).toBe(false);
    expect(parseSiteAlertSettings({ on: true, serverErrors: 10, anyErrors: 25, newErrorRepeats: 5, extra: 1 }).ok).toBe(false);
  });
});

describe('errors piling up', () => {
  const s = DEFAULT_SITE_ALERT_SETTINGS;

  it('says nothing below every limit', () => {
    expect(errorPileUp(s, facts({ server: 9, any: 24, newServer: [{ id: 'g', title: 'x', count: 4 }] }), {}, NOW)).toBeNull();
  });

  it('10 server errors in 15 minutes: one alert with the count and the Error log link', () => {
    const a = errorPileUp(s, facts({ server: 12, any: 12 }), {}, NOW);
    expect(a?.kinds).toEqual(['server']);
    expect(a?.what).toBe('12 server errors in the last 15 minutes.');
    expect(a?.path).toBe('/admin/error-log');
    expect(a?.title).toBe('Server errors are piling up');
    expect(a?.message).toContain('12 server errors in the last 15 minutes');
  });

  it('25 of any kind (people-side network and blocked kinds left out by the counts)', () => {
    const a = errorPileUp(s, facts({ server: 2, any: 30 }), {}, NOW);
    expect(a?.kinds).toEqual(['any']);
    expect(a?.what).toBe('30 errors in the last 15 minutes.');
  });

  it('a brand-new server error repeating 5 times names it (short)', () => {
    const a = errorPileUp(s, facts({ server: 5, any: 5, newServer: [{ id: 'g1', title: 'Cannot read properties of undefined (reading ‘id’) in a very long place that goes on', count: 6 }] }), {}, NOW);
    expect(a?.kinds).toEqual(['new']);
    expect(a?.what).toMatch(/^a new server error happened 6 times: ".+"\.$/);
    expect(a!.what.length).toBeLessThanOrEqual(110);
  });

  it('several at once make ONE alert listing each', () => {
    const a = errorPileUp(s, facts({ server: 40, any: 60, newServer: [{ id: 'g1', title: 'Boom', count: 9 }] }), {}, NOW);
    expect(a?.kinds).toEqual(['new', 'server', 'any']);
    expect(a?.what).toBe('40 server errors and 60 errors in all in the last 15 minutes. A new server error happened 9 times: "Boom".');
  });

  it('at most one alert per hour of each kind; another kind may still come', () => {
    const recent = { server: new Date(NOW.getTime() - ALERT_EVERY_MS + 60_000).toISOString() };
    expect(errorPileUp(s, facts({ server: 50, any: 0 }), recent, NOW)).toBeNull();
    expect(errorPileUp(s, facts({ server: 50, any: 0 }), { server: new Date(NOW.getTime() - ALERT_EVERY_MS).toISOString() }, NOW)?.kinds).toEqual(['server']);
    expect(errorPileUp(s, facts({ server: 50, any: 80 }), recent, NOW)?.kinds).toEqual(['any']);
  });

  it('switched off: nothing', () => {
    expect(errorPileUp({ ...s, on: false }, facts({ server: 500, any: 500 }), {}, NOW)).toBeNull();
  });

  it('the window is 15 minutes', () => {
    expect(WINDOW_MS).toBe(15 * 60 * 1000);
  });
});

describe('the site check (watchdog) as the card shows it', () => {
  it('never ran: tells the administrator to add the cron job', () => {
    const v = watchdogView(null, NOW);
    expect(v.state).toBe('never');
    expect(v.warning).toBe('The site check isn’t running — add the cron job.');
  });

  it('a check within 15 minutes is running; older is a warning', () => {
    const fresh = watchdogView({ checkedAt: new Date(NOW.getTime() - 4 * 60_000), ok: true, detail: null, downSince: null, lastAlertAt: null, lastAlert: null }, NOW);
    expect(fresh.state).toBe('ok');
    expect(fresh.warning).toBeNull();
    const stale = watchdogView({ checkedAt: new Date(NOW.getTime() - WATCHDOG_STALE_MS - 1000), ok: true, detail: null, downSince: null, lastAlertAt: null, lastAlert: null }, NOW);
    expect(stale.state).toBe('stale');
    expect(stale.warning).toBe('The site check isn’t running — add the cron job.');
  });

  it('the last check found the site not answering', () => {
    const v = watchdogView({ checkedAt: new Date(NOW.getTime() - 60_000), ok: false, detail: 'The site answered 502.', downSince: new Date(NOW.getTime() - 6 * 60_000), lastAlertAt: null, lastAlert: null }, NOW);
    expect(v.state).toBe('down');
    expect(v.detail).toBe('The site answered 502.');
    expect(v.downSince).toBe(new Date(NOW.getTime() - 6 * 60_000).toISOString());
  });
});
