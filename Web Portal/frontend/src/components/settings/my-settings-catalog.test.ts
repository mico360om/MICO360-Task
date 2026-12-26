import { describe, it, expect } from 'vitest';
import { categoriesWith, matchesMySetting, MY_SETTINGS, mySettingsEntries, resolveSettingsHash } from './my-settings-catalog';

const EMPLOYEE = { twoStep: false, management: false, ownProjects: false, teams: false, impersonating: false };
const MANAGER = { ...EMPLOYEE, twoStep: true, management: true, ownProjects: true, teams: true };
const ADMIN = MANAGER;
const ids = (a: typeof EMPLOYEE) => mySettingsEntries(a).map((e) => e.id);

describe('who sees which card', () => {
  it('an employee sees only what applies to them', () => {
    expect(ids(EMPLOYEE)).toEqual(['profile', 'birthday', 'session', 'devices', 'notifications', 'push', 'learning-reminders', 'daily-email', 'dates', 'calendar-feed', 'calendar-links', 'appearance', 'layout', 'weather', 'shortcuts']);
    expect(categoriesWith(mySettingsEntries(EMPLOYEE)).map((c) => c.id)).toEqual(['account', 'security', 'notifications', 'emails', 'calendar', 'display']);
  });
  it('a Manager adds two-step sign-in, the weekly summary, Teams and (24 Dec 2026) Projects, as an administrator', () => {
    expect(ids(MANAGER)).toEqual(expect.arrayContaining(['two-step', 'weekly-summary', 'microsoft-teams', 'my-projects']));
    expect(ids(EMPLOYEE)).not.toContain('my-projects');
    expect(ids(ADMIN)).toHaveLength(MY_SETTINGS.length);
  });
  it('signed in as someone else: no two-step, devices or calendar link', () => {
    expect(ids({ ...ADMIN, impersonating: true })).not.toEqual(expect.arrayContaining(['two-step']));
    expect(ids({ ...ADMIN, impersonating: true })).not.toContain('devices');
    expect(ids({ ...ADMIN, impersonating: true })).not.toContain('calendar-feed');
    expect(ids({ ...ADMIN, impersonating: true })).not.toContain('calendar-links');
  });
});

describe('search', () => {
  const find = (q: string) => MY_SETTINGS.filter((e) => matchesMySetting(e, q)).map((e) => e.id);
  it('finds a card by the words people use', () => {
    expect(find('dark')).toEqual(['appearance']);
    expect(find('quiet')).toEqual(['notifications']);
    expect(find('whatsapp')).toEqual(expect.arrayContaining(['notifications']));
    expect(find('mobile')).toEqual(expect.arrayContaining(['profile']));
    expect(find('arabic')).toEqual(['appearance']);
    expect(find('zzz')).toEqual([]);
  });
});

describe('links into the page', () => {
  const employee = mySettingsEntries(EMPLOYEE);
  it('a category, a card, and the older places', () => {
    expect(resolveSettingsHash('#emails', employee)).toEqual({ category: 'emails', card: null });
    expect(resolveSettingsHash('#notifications', employee)).toEqual({ category: 'notifications', card: 'notifications' });
    expect(resolveSettingsHash('#daily-email', employee)).toEqual({ category: 'emails', card: 'daily-email' });
    expect(resolveSettingsHash('#time-zone', employee)).toEqual({ category: 'calendar', card: 'dates' });
    expect(resolveSettingsHash('#settings-security', employee)).toEqual({ category: 'security', card: 'session' });
  });
  it('nothing, or a place this person doesn’t have: no category', () => {
    expect(resolveSettingsHash('', employee)).toEqual({ category: null, card: null });
    expect(resolveSettingsHash('#two-step', employee)).toEqual({ category: null, card: null });
    expect(resolveSettingsHash('#other', employee)).toEqual({ category: null, card: null });
    expect(resolveSettingsHash('#%E0%A4%A', employee)).toEqual({ category: null, card: null });
  });
});
