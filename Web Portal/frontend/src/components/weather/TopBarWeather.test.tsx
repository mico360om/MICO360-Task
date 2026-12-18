import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../../stores/auth-store';
import { setLanguage } from '../../lib/i18n';
import { TopBarWeather } from './TopBarWeather';

// Weather (owner, 16 Dec 2026): the top bar's weather — icon + temperature; hover/tap: city, words, high and low.
const READING = { place: 'Muscat, Oman', temperature: 31.4, code: 2, isDay: true, high: 33.2, low: 24.6, observedAt: '2026-12-16T08:00:00.000Z', stale: false };
// Weather week (owner, 18 Dec 2026): today's details and the 7 days (2026-12-18 is a Friday).
const DAYS = [
  { date: '2026-12-18', code: 2, high: 33.2, low: 24.6, rainChance: 10 },
  { date: '2026-12-19', code: 3, high: 32, low: 24, rainChance: 0 },
  { date: '2026-12-20', code: 61, high: 30.5, low: 23.5, rainChance: 80 },
  { date: '2026-12-21', code: 80, high: 27.1, low: 21, rainChance: 65 },
  { date: '2026-12-22', code: 0, high: 28, low: 22.2, rainChance: null },
  { date: '2026-12-23', code: 95, high: 31, low: 23, rainChance: 90 },
  { date: '2026-12-24', code: 1, high: 29.4, low: 22, rainChance: 5 },
];
const FULL = { ...READING, feelsLike: 34.2, humidity: 58, wind: 12.4, rainChance: 10, uv: 8.35, sunrise: '06:50', sunset: '17:21', days: DAYS };
const stat = (panel: HTMLElement, k: string) => panel.querySelector(`[data-weather-stat="${k}"]`)?.textContent ?? null;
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
  // Speed pass (Dec 2026): the weather is asked once per page — not first without the company, then again with it.
  it('asks the server once, after the person’s company is known', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input);
        asked.push(url);
        if (url.endsWith('/me/companies')) await new Promise((r) => setTimeout(r, 30));
        const body = url.endsWith('/users/me/preferences')
          ? { timeZone: null, weekStart: null, theme: 'system', locale: 'en' }
          : url.endsWith('/me/companies')
            ? { companies: [{ id: 'c1', name: 'Acme', role: 'MEMBER' }], primaryCompanyId: 'c1', siteCompanyCount: 1 }
            : url.endsWith('/weather')
              ? answer
              : {};
        return new Response(JSON.stringify({ data: body }), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    mount();
    await screen.findByRole('button', { name: /^Weather in Muscat/ });
    await new Promise((r) => setTimeout(r, 60));
    expect(asked.filter((u) => u.endsWith('/weather'))).toHaveLength(1);
  });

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

  // Phone fix (18 Dec 2026): a phone sends mouse-enter / mouse-leave with every tap; they must not re-open the panel.
  const pause = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
  /** A finger's tap as a phone sends it: touch, then the copied mouse events, then the click. */
  const tap = async (el: HTMLElement, from?: HTMLElement) => {
    fireEvent.touchStart(el);
    fireEvent.touchEnd(el);
    if (from) fireEvent.mouseLeave(from);
    fireEvent.mouseEnter(el);
    fireEvent.mouseDown(el);
    fireEvent.mouseUp(el);
    fireEvent.click(el);
  };
  const region = () => screen.queryByRole('region', { name: 'Weather' });

  it('on a phone the button is a toggle — also after a tap inside the open panel', async () => {
    answer = { enabled: true, weather: FULL };
    mount();
    const button = await screen.findByRole('button', { name: /Weather in/ });
    await tap(button);
    await pause(400);
    expect(region()).not.toBeNull();
    const panel = region()!;
    await tap(panel.querySelector('[data-weather-stat="wind"]') as HTMLElement, button);
    fireEvent.mouseEnter(panel);
    await pause(400);
    expect(region()).not.toBeNull();
    await tap(button, panel);
    expect(region()).toBeNull();
    await pause(400);
    expect(region()).toBeNull();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    // And open again with the next tap.
    await tap(button);
    await pause(400);
    expect(region()).not.toBeNull();
  });

  it('scrolling inside the open panel keeps it open; the page scrolling closes it', async () => {
    answer = { enabled: true, weather: FULL };
    mount();
    const button = await screen.findByRole('button', { name: /Weather in/ });
    await tap(button);
    fireEvent.scroll(region()!);
    expect(region()).not.toBeNull();
    fireEvent.scroll(window);
    expect(region()).toBeNull();
  });

  it('a mouse still opens it by hovering and closes it on leaving', async () => {
    mount();
    const button = await screen.findByRole('button', { name: /Weather in/ });
    fireEvent.mouseEnter(button);
    await pause(300);
    expect(region()).not.toBeNull();
    fireEvent.mouseLeave(button);
    await pause(400);
    expect(region()).toBeNull();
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

  describe('weather week: today’s details and the 7 days', () => {
    it('feels like, rain chance, wind, humidity, sunrise, sunset, UV, then 7 days', async () => {
      answer = { enabled: true, weather: FULL };
      mount();
      await userEvent.click(await screen.findByRole('button', { name: /Weather in/ }));
      const panel = screen.getByRole('region', { name: 'Weather' });
      expect(panel).toHaveTextContent('Feels like 34°');
      expect(panel).toHaveTextContent('High 33° · Low 25°');
      expect(stat(panel, 'rain')).toBe('Rain chance10%');
      expect(stat(panel, 'wind')).toBe('Wind12 km/h');
      expect(stat(panel, 'humidity')).toBe('Humidity58%');
      expect(stat(panel, 'sunrise')).toBe('Sunrise6:50');
      expect(stat(panel, 'sunset')).toBe('Sunset17:21');
      expect(stat(panel, 'uv')).toBe('UV indexVery high (8)');
      const days = [...panel.querySelectorAll('[data-weather-day]')];
      expect(days).toHaveLength(7);
      expect(days.map((d) => d.querySelector('[data-weather-day-name]')?.textContent)).toEqual(['Today', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu']);
      expect(days[0]).toHaveTextContent('10%');
      expect(days[0]).toHaveTextContent('33° / 25°');
      expect(days[2]!.querySelector('svg[data-weather-icon="rain"]')).not.toBeNull();
      expect(days[2]).toHaveTextContent('Light rain');
      // A day without a rain chance just leaves it out.
      expect(days[4]!.querySelector('[data-weather-day-rain]')).toBeNull();
      expect(screen.getByRole('list', { name: '7-day forecast' })).toBe(panel.querySelector('ul'));
    });

    it('°F: temperatures in °F and the wind in mph', async () => {
      prefs = { temperatureUnit: 'F' };
      answer = { enabled: true, weather: FULL };
      mount();
      await userEvent.click(await screen.findByRole('button', { name: /Weather in/ }));
      const panel = screen.getByRole('region', { name: 'Weather' });
      expect(panel).toHaveTextContent('Feels like 94°');
      expect(stat(panel, 'wind')).toBe('Wind8 mph');
      expect(panel.querySelector('[data-weather-day]')).toHaveTextContent('92° / 76°');
    });

    it('a reading from before (no details, no days): the old view, no gaps', async () => {
      answer = { enabled: true, weather: READING };
      mount();
      await userEvent.click(await screen.findByRole('button', { name: /Weather in/ }));
      const panel = screen.getByRole('region', { name: 'Weather' });
      expect(panel).toHaveTextContent('High 33° · Low 25°');
      expect(panel).not.toHaveTextContent('Feels like');
      expect(panel.querySelector('[data-weather-stat]')).toBeNull();
      expect(panel.querySelector('[data-weather-day]')).toBeNull();
      expect(panel.querySelector('ul')).toBeNull();
    });

    it('one day only (today): no list — the high and low above say it', async () => {
      answer = { enabled: true, weather: { ...READING, days: [{ date: '2026-12-18', code: null, high: 33.2, low: 24.6, rainChance: null }] } };
      mount();
      await userEvent.click(await screen.findByRole('button', { name: /Weather in/ }));
      const panel = screen.getByRole('region', { name: 'Weather' });
      expect(panel.querySelector('[data-weather-day]')).toBeNull();
      expect(panel).toHaveTextContent('High 33° · Low 25°');
    });

    it('just after the city’s midnight: yesterday is not "Today", and the sunrise is today’s', async () => {
      // Muscat (UTC+4): read at 23:55 on 18 Dec, opened at 00:05 on the 19th (a Saturday).
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-18T20:05:00Z'));
      try {
        const days = DAYS.map((d, i) => ({ ...d, uv: i + 2, sunrise: `06:5${i}`, sunset: `17:2${i}` }));
        answer = { enabled: true, weather: { ...FULL, days, utcOffsetSeconds: 14400, observedAt: '2026-12-18T19:55:00.000Z' } };
        mount();
        await userEvent.click(await screen.findByRole('button', { name: /Weather in/ }));
        const panel = screen.getByRole('region', { name: 'Weather' });
        const names = [...panel.querySelectorAll('[data-weather-day-name]')].map((n) => n.textContent);
        expect(names).toEqual(['Today', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu']);
        expect(stat(panel, 'sunrise')).toBe('Sunrise6:51');
        expect(stat(panel, 'uv')).toBe('UV indexModerate (3)');
        expect(panel).toHaveTextContent('High 32° · Low 24°');
      } finally {
        now.mockRestore();
      }
    });

    it('missing details are left out, the rest shown', async () => {
      answer = { enabled: true, weather: { ...FULL, humidity: null, uv: null, sunset: null, feelsLike: null } };
      mount();
      await userEvent.click(await screen.findByRole('button', { name: /Weather in/ }));
      const panel = screen.getByRole('region', { name: 'Weather' });
      expect([...panel.querySelectorAll('[data-weather-stat]')].map((e) => e.getAttribute('data-weather-stat'))).toEqual(['rain', 'wind', 'sunrise']);
      expect(panel).not.toHaveTextContent('Feels like');
      expect(panel.querySelectorAll('[data-weather-day]')).toHaveLength(7);
    });

    it('in Arabic: the labels and the day names', async () => {
      await act(() => setLanguage('ar'));
      answer = { enabled: true, weather: FULL };
      mount();
      await userEvent.click(await screen.findByRole('button', { name: /Muscat/ }));
      const panel = screen.getByRole('region');
      expect(stat(panel, 'wind')).toBe('الرياح12 كم/س');
      expect(stat(panel, 'humidity')).toContain('الرطوبة');
      expect(panel.querySelector('[data-weather-day-name]')?.textContent).toBe('اليوم');
      expect(panel.querySelectorAll('[data-weather-day-name]')[1]?.textContent).toBe('السبت');
      expect(panel).not.toHaveTextContent(/Feels like|Sunrise|Today/);
    });
  });
});
