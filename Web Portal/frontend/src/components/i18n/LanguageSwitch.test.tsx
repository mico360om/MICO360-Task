import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../../stores/auth-store';
import { currentLang, setLanguage } from '../../lib/i18n';
import { AuthLanguageSwitch, LanguageSetting } from './LanguageSwitch';

function mount(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
const signIn = (roles: string[]) => useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles }, accessToken: 'at', refreshToken: 'rt' });

beforeEach(() => useAuthStore.getState().logout());
afterEach(async () => {
  await act(() => setLanguage('en'));
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

// 1.41 (owner): every staff member may always choose English or Arabic; no site setting hides the switch.
describe('the language switch (Arabic version)', () => {
  it('Settings offers English | العربية to an employee; العربية turns the page right to left', async () => {
    signIn(['EMPLOYEE']);
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: { locale: 'ar' } }), { status: 200, headers: { 'content-type': 'application/json' } }));
    mount(<LanguageSetting />);
    const ar = await screen.findByRole('button', { name: 'العربية' });
    expect(ar).toHaveAttribute('lang', 'ar');
    await userEvent.click(ar);
    await vi.waitFor(() => expect(currentLang()).toBe('ar'));
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('a client account has the switch too (Arabic stage G: clients pick their language with the same button)', async () => {
    signIn(['CLIENT']);
    mount(<LanguageSetting />);
    expect(await screen.findByRole('button', { name: 'العربية' })).toBeInTheDocument();
  });

  it('the sign-in page: English · العربية, always; the pick is kept on this device (the account wins after signing in)', async () => {
    mount(<AuthLanguageSwitch />);
    await userEvent.click(await screen.findByRole('button', { name: 'العربية' }));
    await vi.waitFor(() => expect(currentLang()).toBe('ar'));
    expect(localStorage.getItem('mico360.lang')).toBe('ar');
    expect(sessionStorage.length).toBe(0);
    expect(screen.getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
  });
});
