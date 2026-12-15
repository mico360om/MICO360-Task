import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useAuthStore } from '../stores/auth-store';
import { THEME_LABELS, THEME_OPTIONS, getStoredTheme, initTheme, setTheme, useThemeChoice, useThemeStore, useThemeSync } from './theme';

// 1.40 Light, dark or Auto — each person's own, saved on their account so it follows them to every browser.
// This device keeps the last choice (no flash at the next load); the account's wins once it answers.

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let prefs: Record<string, unknown>;
let saved: unknown[];
let failSave: boolean;
let fetches: number;
const theme = () => document.documentElement.getAttribute('data-theme');
const metaColour = () => document.querySelector('meta[name="theme-color"]')?.getAttribute('content');
const signIn = (id = 'me') => useAuthStore.getState().setSession({ user: { id, email: `${id}@x`, username: id, roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;

function Shell() {
  useThemeSync();
  return <span data-testid="choice">{useThemeStore((s) => s.choice)}</span>;
}

let osDark = false;
const listeners: (() => void)[] = [];

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  prefs = { timeZone: null, weekStart: null, myProjectsOnly: false, density: 'comfortable', sidebarCollapsed: false, boardColumnWidth: 'normal', theme: 'system' };
  saved = [];
  failSave = false;
  fetches = 0;
  osDark = false;
  listeners.length = 0;
  localStorage.clear();
  document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#8B1E1E';
  document.head.appendChild(meta);
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => ({
      get matches() {
        return q.includes('dark') ? osDark : false;
      },
      media: q,
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
      removeEventListener: () => {},
    })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/users/me/preferences') && init?.method === 'PUT') {
        if (failSave) return json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } }, 500);
        const body = JSON.parse(String(init.body));
        saved.push(body);
        prefs = { ...prefs, ...body };
        return json({ data: prefs });
      }
      if (url.endsWith('/users/me/preferences')) {
        fetches += 1;
        return json({ data: prefs });
      }
      return json({ data: null });
    }),
  );
  setTheme('system');
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

describe('the three choices, in plain words', () => {
  it('are Light, Dark and Auto (follow device)', () => {
    expect(THEME_OPTIONS).toEqual(['light', 'dark', 'system']);
    expect(THEME_OPTIONS.map((t) => THEME_LABELS[t])).toEqual(['Light', 'Dark', 'Auto (follow device)']);
  });
});

describe('the installed app’s status bar colour follows the look', () => {
  it('brand red in the light look, the dark ground in the dark one; Auto follows the device', () => {
    setTheme('dark');
    expect(metaColour()).toBe('#181413');
    setTheme('light');
    expect(metaColour()).toBe('#8B1E1E');
    osDark = true;
    setTheme('system');
    expect(theme()).toBe('dark');
    expect(metaColour()).toBe('#181413');
  });

  it('Auto changes with the device while the page is open; a fixed choice does not', () => {
    initTheme();
    expect(theme()).toBe('light');
    osDark = true;
    listeners.forEach((fn) => fn());
    expect(theme()).toBe('dark');
    expect(metaColour()).toBe('#181413');
    setTheme('light');
    listeners.forEach((fn) => fn());
    expect(theme()).toBe('light');
  });
});

describe('printing stays light', () => {
  it('the dark look turns light while the page prints and comes back afterwards', () => {
    initTheme();
    setTheme('dark');
    window.dispatchEvent(new Event('beforeprint'));
    expect(theme()).toBe('light');
    window.dispatchEvent(new Event('afterprint'));
    expect(theme()).toBe('dark');
  });
});

describe('saved on the account (1.40)', () => {
  it('the account’s choice replaces this device’s once it answers, and is kept here for the next load', async () => {
    setTheme('light');
    prefs.theme = 'dark';
    signIn();
    const view = render(<Shell />, { wrapper });
    await waitFor(() => expect(theme()).toBe('dark'));
    expect(view.getByTestId('choice').textContent).toBe('dark');
    expect(getStoredTheme()).toBe('dark');
  });

  it('Auto on the account clears this device’s fixed choice', async () => {
    setTheme('dark');
    prefs.theme = 'system';
    signIn();
    render(<Shell />, { wrapper });
    await waitFor(() => expect(getStoredTheme()).toBe('system'));
    expect(theme()).toBe('light');
  });

  it('nobody signed in: nothing is asked, the device’s choice stays', async () => {
    setTheme('dark');
    render(<Shell />, { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetches).toBe(0);
    expect(theme()).toBe('dark');
  });

  it('a change shows at once, is kept here and saved on the account', async () => {
    signIn();
    const { result } = renderHook(() => useThemeChoice(), { wrapper });
    expect(result.current[0]).toBe('system');
    act(() => result.current[1]('dark'));
    expect(theme()).toBe('dark');
    expect(getStoredTheme()).toBe('dark');
    expect(result.current[0]).toBe('dark');
    await waitFor(() => expect(saved).toEqual([{ theme: 'dark' }]));
  });

  it('a client account keeps the choice on this device only (nothing is sent to the server)', async () => {
    useAuthStore.getState().setSession({ user: { id: 'c1', email: 'c1@x', username: 'c1', roles: ['CLIENT'] }, accessToken: 'at', refreshToken: 'rt' });
    const { result } = renderHook(() => useThemeChoice(), { wrapper });
    act(() => result.current[1]('dark'));
    expect(theme()).toBe('dark');
    expect(getStoredTheme()).toBe('dark');
    await new Promise((r) => setTimeout(r, 20));
    expect(saved).toEqual([]);
  });

  it('picking the one already in force saves nothing', async () => {
    signIn();
    setTheme('light');
    const { result } = renderHook(() => useThemeChoice(), { wrapper });
    act(() => result.current[1]('light'));
    await new Promise((r) => setTimeout(r, 20));
    expect(saved).toEqual([]);
  });

  it('a refused save puts the look back', async () => {
    signIn();
    setTheme('light');
    failSave = true;
    const { result } = renderHook(() => useThemeChoice(), { wrapper });
    act(() => result.current[1]('dark'));
    expect(theme()).toBe('dark');
    await waitFor(() => expect(theme()).toBe('light'));
    expect(getStoredTheme()).toBe('light');
    expect(result.current[0]).toBe('light');
  });

  it('an answer read before a change being saved does not undo it', async () => {
    signIn();
    prefs.theme = 'light';
    const view = render(<Shell />, { wrapper });
    await waitFor(() => expect(theme()).toBe('light'));
    const { result } = renderHook(() => useThemeChoice(), { wrapper });
    act(() => result.current[1]('dark'));
    await waitFor(() => expect(saved).toEqual([{ theme: 'dark' }]));
    await waitFor(() => expect(view.getByTestId('choice').textContent).toBe('dark'));
    expect(theme()).toBe('dark');
  });
});
