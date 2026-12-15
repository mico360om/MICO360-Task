import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../../stores/auth-store';
import { currentLang, setLanguage } from '../../lib/i18n';
import { PENDING_LANG_KEY } from '../../lib/i18n/language-sync';
import { AuthLanguageSwitch, LanguageMenuItem } from './LanguageSwitch';

function mount(ui: React.ReactNode, preview: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  qc.setQueryData(['app-config'], { arabicPreview: preview });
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

describe('the language switch (Arabic version)', () => {
  it('the account menu offers العربية to an administrator while the preview is for administrators', async () => {
    signIn(['ADMIN']);
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: { locale: 'ar' } }), { status: 200, headers: { 'content-type': 'application/json' } }));
    mount(<LanguageMenuItem className="item" />, 'admins');
    const item = await screen.findByRole('menuitem', { name: /العربية/ });
    expect(item.querySelector('[lang="ar"]')).not.toBeNull();
    await userEvent.click(item);
    await vi.waitFor(() => expect(currentLang()).toBe('ar'));
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('nothing for an employee then, nor for anyone while it is off', async () => {
    signIn(['EMPLOYEE']);
    const { unmount } = mount(<LanguageMenuItem className="item" />, 'admins');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('menuitem')).toBeNull();
    unmount();
    signIn(['ADMIN']);
    mount(<LanguageMenuItem className="item" />, 'off');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  it('the sign-in page: English · العربية while the preview is on; the pick is saved on the account after signing in', async () => {
    mount(<AuthLanguageSwitch />, 'everyone');
    await userEvent.click(await screen.findByRole('button', { name: 'العربية' }));
    await vi.waitFor(() => expect(currentLang()).toBe('ar'));
    expect(sessionStorage.getItem(PENDING_LANG_KEY)).toBe('ar');
    expect(screen.getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
  });
});
