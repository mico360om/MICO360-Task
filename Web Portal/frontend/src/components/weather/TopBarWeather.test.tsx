import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../../stores/auth-store';
import { setLanguage } from '../../lib/i18n';
import { TopBarWeather } from './TopBarWeather';

// Weather (owner, 16 Dec 2026): the top bar's weather — icon + temperature; hover/tap: city, words, high and low.
const READING = { place: 'Muscat, Oman', temperature: 31.4, code: 2, isDay: true, high: 33.2, low: 24.6, observedAt: '2026-12-16T08:00:00.000Z', stale: false };
let prefs: Record<string, unknown> = {};
let answer: unknown = { enabled: true, weather: READING };
const asked: string[] = [];
function serve() {
  asked.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = String(input);
      asked.push(url);
      const body = url.endsWith('/users/me/preferences')
        ? { timeZone: null, weekStart: null, theme: 'system', locale: 'en', ...prefs }
        : url.endsWith('/me/companies')
          ? { companies: [], primaryCompanyId: null, siteCompanyCount: 1 }
          : url.endsWith('/weather')
            ? answer
            : {};
      return new Response(JSON.stringify({ data: body }), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
}
function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TopBarWeather />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  prefs = {};
  answer = { enabled: true, weather: READING };
  serve();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(async () => {
  await act(() => setLanguage('en'));
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('the top bar’s weather', () => {
  it('shows an icon and the temperature; a tap shows the city, the words and today’s high and low', async () => {
    mount();
    const button = await screen.findByRole('button', { name: 'Weather in Muscat, Oman: 31°, Partly cloudy' });
    expect(button).toHaveTextContent('31°');
    expect(button.querySelector('svg[data-weather-icon="partly"]')).not.toBeNull();
    await userEvent.click(button);
    const panel = screen.getByRole('region', { name: 'Weather' });
    expect(panel).toHaveTextContent('Muscat, Oman');
    expect(panel).toHaveTextContent('Partly cloudy');
    expect(panel).toHaveTextContent('High 33° · Low 25°');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Weather' })).toBeNull();
    // Only the server is asked — never Open-Meteo from the browser.
    expect(asked.some((u) => u.includes('open-meteo'))).toBe(false);
  });

  it('°F when the person chose it', async () => {
    prefs = { temperatureUnit: 'F' };
    mount();
    expect(await screen.findByRole('button', { name: /Weather in Muscat, Oman: 89°/ })).toHaveTextContent('89°');
  });

  it('nothing when the person hid it (and the weather isn’t even asked for)', async () => {
    prefs = { weatherShown: false };
    const { container } = mount();
    await waitFor(() => expect(asked.some((u) => u.endsWith('/users/me/preferences'))).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
    expect(asked.some((u) => u.endsWith('/weather'))).toBe(false);
  });

  it('nothing when switched off or there is no reading', async () => {
    answer = { enabled: false, weather: null };
    const { container, unmount } = mount();
    await waitFor(() => expect(asked.some((u) => u.endsWith('/weather'))).toBe(true));
    expect(container).toBeEmptyDOMElement();
    unmount();
    answer = { enabled: true, weather: null };
    const again = mount();
    await waitFor(() => expect(asked.filter((u) => u.endsWith('/weather')).length).toBeGreaterThan(1));
    expect(again.container).toBeEmptyDOMElement();
  });

  it('a stale reading says when it was last updated', async () => {
    answer = { enabled: true, weather: { ...READING, stale: true } };
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /Weather in/ }));
    expect(screen.getByRole('region', { name: 'Weather' })).toHaveTextContent(/Last updated/);
  });

  it('in Arabic', async () => {
    await act(() => setLanguage('ar'));
    mount();
    const button = await screen.findByRole('button', { name: /مسقط|Muscat/ });
    await userEvent.click(button);
    expect(screen.getByRole('region')).toHaveTextContent('غائم جزئيًا');
  });
});
