import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth-store';
import { DATE_PREFS_KEY } from '../useDatePrefs';
import { currentLang, LANG_STORAGE_KEY, rememberChoice, setLanguage } from './index';
import { useLanguageSync } from './language-sync';

function Sync() {
  useLanguageSync();
  return null;
}

function mount(locale: 'en' | 'ar' | undefined, path = '/dashboard') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (locale) qc.setQueryData(DATE_PREFS_KEY, { timeZone: null, weekStart: null, locale });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Sync />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const signIn = (roles: string[]) => useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles }, accessToken: 'at', refreshToken: 'rt' });

beforeEach(() => useAuthStore.getState().logout());
afterEach(async () => {
  await act(() => setLanguage('en'));
  localStorage.clear();
  vi.unstubAllGlobals();
});

// 1.41 (owner): every staff member may always choose English or Arabic — no site setting decides any more.
describe('the page follows the account’s language', () => {
  it('an employee whose account says Arabic gets Arabic, remembered here', async () => {
    signIn(['EMPLOYEE']);
    mount('ar');
    // The first load brings every Arabic file: longer than waitFor's one second on a busy computer.
    await waitFor(() => expect(currentLang()).toBe('ar'), { timeout: 10_000 });
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('the account wins over this device: English on the account puts English back', async () => {
    signIn(['ADMIN']);
    rememberChoice('ar');
    await act(() => setLanguage('ar'));
    mount('en');
    await waitFor(() => expect(currentLang()).toBe('en'));
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBeNull();
  });

  it('a language picked on the sign-in page gives way to the account’s after signing in (nothing is saved)', async () => {
    const puts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
      if (init?.method === 'PUT') puts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ data: { locale: 'en' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    rememberChoice('ar');
    await act(() => setLanguage('ar'));
    signIn(['EMPLOYEE']);
    mount('en');
    await waitFor(() => expect(currentLang()).toBe('en'));
    await new Promise((r) => setTimeout(r, 30));
    expect(puts).toEqual([]);
  });

  it('a client account in the portal follows its own account’s language (stage G)', async () => {
    signIn(['CLIENT']);
    mount('ar', '/portal');
    await waitFor(() => expect(currentLang()).toBe('ar'));
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('shared client links, door screens and certificate checks keep the device’s language', async () => {
    signIn(['CLIENT']);
    for (const path of ['/client/abc', '/door', '/verify/X1']) {
      await act(() => setLanguage('ar'));
      const view = mount('en', path);
      await new Promise((r) => setTimeout(r, 30));
      expect(currentLang(), path).toBe('ar');
      view.unmount();
    }
  });
});
