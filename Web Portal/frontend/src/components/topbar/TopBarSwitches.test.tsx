import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../../stores/auth-store';
import { currentLang, LANG_STORAGE_KEY, setLanguage } from '../../lib/i18n';
import { setTheme } from '../../lib/theme';
import { TopBarSwitches, SheetSwitches } from './TopBarSwitches';

// Owner, Dec 2026: Language and Look on the top bar's right side, each person's own, saved on the account.
const puts: unknown[] = [];
function serve() {
  puts.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (String(input).endsWith('/users/me/preferences') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        puts.push(body);
        return new Response(JSON.stringify({ data: { timeZone: null, weekStart: null, theme: 'system', locale: 'en', ...body } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: { timeZone: null, weekStart: null, theme: 'system', locale: 'en' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
}
function mount(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  serve();
  setTheme('system');
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(async () => {
  await act(() => setLanguage('en'));
  setTheme('system');
  localStorage.clear();
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('the top bar’s Language switch', () => {
  it('shows EN, opens English / العربية with English ticked; العربية turns the page right to left and is saved', async () => {
    mount(<TopBarSwitches />);
    const button = await screen.findByRole('button', { name: 'Language: English' });
    expect(button).toHaveTextContent('EN');
    expect(button).toHaveAttribute('title', expect.stringContaining('Language: English'));
    await userEvent.click(button);
    const menu = screen.getByRole('menu', { name: 'Language' });
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['English', 'العربية']);
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
    expect(items[1]!.querySelector('[lang="ar"]')).not.toBeNull();
    // The keyboard: the ticked item has focus; the arrow moves to العربية.
    expect(items[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(items[1]).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(currentLang()).toBe('ar'));
    expect(document.documentElement.dir).toBe('rtl');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('ar');
    await waitFor(() => expect(puts).toEqual([{ locale: 'ar' }]));
    // Live, without a reload: the button now shows ع.
    await waitFor(() => expect(screen.getByRole('button', { name: /العربية/ })).toHaveTextContent('ع'));
  });

  it('a refused save puts English back', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'no' } }), { status: 500, headers: { 'content-type': 'application/json' } })));
    mount(<TopBarSwitches />);
    await userEvent.click(await screen.findByRole('button', { name: 'Language: English' }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'العربية' }));
    await waitFor(() => expect(currentLang()).toBe('en'));
  });
});

describe('the top bar’s Look switch', () => {
  it('shows the half circle for Auto; Light, Dark and Auto (follow device); Dark shows at once and is saved', async () => {
    mount(<TopBarSwitches />);
    const button = await screen.findByRole('button', { name: 'Look: Auto (follow device)' });
    expect(button.querySelector('[data-look-icon="system"]')).not.toBeNull();
    await userEvent.click(button);
    const items = within(screen.getByRole('menu', { name: 'Look' })).getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['Light', 'Dark', 'Auto (follow device)']);
    expect(items[2]).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(items[1]!);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    await waitFor(() => expect(puts).toEqual([{ theme: 'dark' }]));
    const now = screen.getByRole('button', { name: 'Look: Dark' });
    expect(now.querySelector('[data-look-icon="dark"]')).not.toBeNull();
    // Focus is back on the button after choosing.
    expect(now).toHaveFocus();
  });
});

describe('the phone’s More sheet', () => {
  it('both switches as plain choices, the current one pressed', async () => {
    mount(<SheetSwitches />);
    const lang = await screen.findByRole('group', { name: 'Language' });
    expect(within(lang).getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(lang).getByRole('button', { name: 'العربية' }));
    await waitFor(() => expect(currentLang()).toBe('ar'));
    await waitFor(() => expect(puts).toContainEqual({ locale: 'ar' }));
    await act(() => setLanguage('en'));
    const look = screen.getByRole('group', { name: 'Look' });
    expect(within(look).getByRole('button', { name: 'Auto (follow device)' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(look).getByRole('button', { name: 'Light' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    await waitFor(() => expect(puts).toContainEqual({ theme: 'light' }));
  });
});
