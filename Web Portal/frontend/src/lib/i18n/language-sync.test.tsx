import { describe, it, expect, afterEach, beforeEach } from 'vitest';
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

function mount(preview: string, locale: 'en' | 'ar' | undefined, path = '/dashboard') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['app-config'], { arabicPreview: preview });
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
});

describe('the page follows the account and System Settings → Arabic (preview)', () => {
  it('preview for administrators: an administrator whose account says Arabic gets Arabic, remembered here', async () => {
    signIn(['ADMIN']);
    mount('admins', 'ar');
    await waitFor(() => expect(currentLang()).toBe('ar'));
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('preview for administrators: an employee stays in English, and this device forgets Arabic', async () => {
    signIn(['EMPLOYEE']);
    rememberChoice('ar');
    await act(() => setLanguage('ar'));
    mount('admins', 'ar');
    await waitFor(() => expect(currentLang()).toBe('en'));
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBeNull();
  });

  it('preview off: English for everyone', async () => {
    signIn(['ADMIN']);
    await act(() => setLanguage('ar'));
    mount('off', 'ar');
    await waitFor(() => expect(currentLang()).toBe('en'));
  });

  it('the client portal and door screens are left alone (a later stage)', async () => {
    signIn(['CLIENT']);
    await act(() => setLanguage('ar'));
    mount('off', undefined, '/portal');
    await new Promise((r) => setTimeout(r, 30));
    expect(currentLang()).toBe('ar');
  });
});
