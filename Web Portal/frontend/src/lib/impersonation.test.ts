import { describe, it, expect, beforeEach } from 'vitest';
import { forgetImpersonation, isImpersonating, keepAdminSession, readImpersonation, saveImpersonation, signInAsBlocked, timeLeftText, type Impersonation } from './impersonation';

// Sign in as (12 Dec 2026): the page's record of who is really there while an administrator is signed in as someone.
const info = (remember = true): Impersonation => ({
  target: { id: 'salim', name: 'Salim Contoso', username: 'salim' },
  admin: { name: 'Amal Admin', user: { id: 'admin1', email: 'amal@acme.test', username: 'amal', roles: ['ADMIN'] }, refreshToken: 'admin-rt', remember },
  startedAt: '2026-12-12T08:00:00.000Z',
  endsAt: '2026-12-12T09:00:00.000Z',
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('Sign in as: the record', () => {
  it('is kept where the session lives (Keep me signed in: localStorage; else this window) and forgotten', () => {
    expect(isImpersonating()).toBe(false);
    saveImpersonation(info(true));
    expect(localStorage.getItem('mico360.impersonation')).not.toBeNull();
    expect(readImpersonation()?.target.name).toBe('Salim Contoso');
    forgetImpersonation();
    expect(isImpersonating()).toBe(false);
    saveImpersonation(info(false));
    expect(localStorage.getItem('mico360.impersonation')).toBeNull();
    expect(sessionStorage.getItem('mico360.impersonation')).not.toBeNull();
    expect(isImpersonating()).toBe(true);
  });

  it('ignores a broken record', () => {
    localStorage.setItem('mico360.impersonation', '{"target":{}}');
    expect(readImpersonation()).toBeNull();
    localStorage.setItem('mico360.impersonation', 'not json');
    expect(readImpersonation()).toBeNull();
  });

  it('follows the administrator’s own session renewed in another window (never the person’s)', () => {
    saveImpersonation(info(false));
    keepAdminSession({ user: { id: 'salim' }, refreshToken: 'person-rt' });
    expect(readImpersonation()?.admin.refreshToken).toBe('admin-rt');
    keepAdminSession({ user: { id: 'admin1' }, refreshToken: 'admin-rt-2' });
    expect(readImpersonation()?.admin.refreshToken).toBe('admin-rt-2');
  });
});

describe('Sign in as: words', () => {
  it('time left, in whole minutes', () => {
    const end = '2026-12-12T09:00:00.000Z';
    expect(timeLeftText(end, Date.parse('2026-12-12T08:07:30Z'))).toBe('52 min left');
    expect(timeLeftText(end, Date.parse('2026-12-12T08:58:30Z'))).toBe('1 min left');
    expect(timeLeftText(end, Date.parse('2026-12-12T08:59:30Z'))).toBe('less than a minute left');
  });

  it('who can’t be signed in as, and why', () => {
    const ok = { id: 'u', status: 'ACTIVE', emailVerifiedAt: '2026-01-01', locked: false, invitationCancelledAt: null };
    expect(signInAsBlocked(ok, 'me', false)).toBeNull();
    expect(signInAsBlocked(ok, 'me', true)).toBe('Not available while signed in as someone else.');
    expect(signInAsBlocked({ ...ok, id: 'me' }, 'me', false)).toMatch(/yourself/);
    expect(signInAsBlocked({ ...ok, status: 'SUSPENDED' }, 'me', false)).toMatch(/active/);
    expect(signInAsBlocked({ ...ok, emailVerifiedAt: null }, 'me', false)).toMatch(/confirmed/);
    expect(signInAsBlocked({ ...ok, locked: true }, 'me', false)).toMatch(/locked/);
    expect(signInAsBlocked({ ...ok, invitationCancelledAt: '2026-01-02' }, 'me', false)).toMatch(/cancelled/);
  });
});
