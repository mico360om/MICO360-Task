import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { WeatherSettingsPage, placeName } from './WeatherSettingsPage';
import { useAuthStore } from '../stores/auth-store';
import type { WeatherOverview } from '../api/weather';
import { json } from '../test/company-server';

// Weather (owner, 16 Dec 2026): System Settings → Weather — the site switch, and each company's and building's city,
// picked with the server's city search (never Open-Meteo from the browser).
let sent: Array<{ method: string; path: string; body: unknown }>;
let asked: string[];
let overview: WeatherOverview;

beforeEach(() => {
  sent = [];
  asked = [];
  overview = {
    enabled: true,
    companies: [
      { id: 'c1', name: 'Contoso Ltd', place: { name: 'Muscat, Oman', latitude: 23.59, longitude: 58.41 } },
      { id: 'c2', name: 'Fabrikam', place: null },
    ],
    buildings: [
      { id: 'b1', name: 'Head office', companyName: 'Contoso Ltd', place: null },
      { id: 'b2', name: 'Annex', companyName: 'Fabrikam', place: null },
    ],
  };
  useAuthStore.getState().setSession({ user: { id: 'admin', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      asked.push(String(url));
      const u = new URL(String(url), 'http://x');
      const route = u.pathname.replace(/^\/api\/v1/, '');
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (method !== 'GET') sent.push({ method, path: route, body });
      if (route === '/admin/weather') return json({ data: overview });
      if (route === '/admin/weather/places') {
        return json({ data: u.searchParams.get('q') === 'Sohar' ? [{ name: 'Sohar', region: 'Al Batinah North', country: 'Oman', latitude: 24.34, longitude: 56.71 }] : [] });
      }
      if (route === '/system-settings/weather.enabled') {
        overview = { ...overview, enabled: body.value };
        return json({ data: { key: 'weather.enabled', value: body.value } });
      }
      if (route.startsWith('/admin/weather/companies/') || route.startsWith('/admin/weather/buildings/')) {
        const id = route.split('/').pop()!;
        overview = {
          ...overview,
          companies: overview.companies.map((c) => (c.id === id ? { ...c, place: body.place } : c)),
          buildings: overview.buildings.map((b) => (b.id === id ? { ...b, place: body.place } : b)),
        };
        return json({ data: { id, place: body.place } });
      }
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/admin/settings/weather']}>
        <WeatherSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('System Settings → Weather', () => {
  it('the site switch: on, turned off and saved', async () => {
    renderPage();
    const sw = await screen.findByRole('switch', { name: 'Show the weather' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(sw);
    await waitFor(() => expect(sent).toContainEqual({ method: 'PUT', path: '/system-settings/weather.enabled', body: { value: false } }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Show the weather' })).toHaveAttribute('aria-checked', 'false'));
  });

  it('each company’s city; a building without one says it uses its company’s', async () => {
    renderPage();
    const contoso = (await screen.findByText('Contoso Ltd', { selector: 'p' })).closest('li')!;
    expect(contoso).toHaveTextContent('Muscat, Oman');
    expect(screen.getByText('Fabrikam', { selector: 'p' }).closest('li')).toHaveTextContent('No city — no weather');
    const head = document.querySelector('[data-weather-row="building:b1"]')!;
    expect(head).toHaveTextContent('Uses Contoso Ltd’s city: Muscat, Oman');
  });

  it('sets a city with the search, and removes one', async () => {
    renderPage();
    await screen.findByText('Fabrikam', { selector: 'p' });
    const row = document.querySelector('[data-weather-row="company:c2"]') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Set the city of Fabrikam' }));
    await userEvent.type(within(row).getByRole('searchbox', { name: 'City of Fabrikam' }), 'Sohar');
    const option = await within(row).findByRole('button', { name: /Sohar/ });
    expect(option).toHaveTextContent('Al Batinah North, Oman');
    await userEvent.click(option);
    await waitFor(() => expect(sent).toContainEqual({ method: 'PUT', path: '/admin/weather/companies/c2', body: { place: { name: 'Sohar, Oman', latitude: 24.34, longitude: 56.71 } } }));
    await waitFor(() => expect(document.querySelector('[data-weather-row="company:c2"] [data-weather-place]')).toHaveTextContent('Sohar, Oman'));

    const muscat = document.querySelector('[data-weather-row="company:c1"]') as HTMLElement;
    await userEvent.click(within(muscat).getByRole('button', { name: 'Remove the city of Contoso Ltd' }));
    await waitFor(() => expect(sent).toContainEqual({ method: 'PUT', path: '/admin/weather/companies/c1', body: { place: null } }));
    // The browser never asks Open-Meteo itself.
    expect(asked.some((u) => u.includes('open-meteo'))).toBe(false);
  });

  it('names a city “City, Country”', () => {
    expect(placeName({ name: 'Muscat', region: 'Muscat Governorate', country: 'Oman', latitude: 0, longitude: 0 })).toBe('Muscat, Oman');
    expect(placeName({ name: 'Somewhere', region: 'A region', country: null, latitude: 0, longitude: 0 })).toBe('Somewhere, A region');
  });
});
