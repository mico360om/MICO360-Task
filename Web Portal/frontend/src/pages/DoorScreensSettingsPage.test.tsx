import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { DoorScreensSettingsPage } from './DoorScreensSettingsPage';
import { useAuthStore } from '../stores/auth-store';
import type { DoorTemplateOverview } from '../api/rooms';
import { json } from '../test/company-server';
import { sampleDoorStatus } from '../components/rooms/door/sample-status';

// Door screen templates (design 4 Dec 2026): System Settings → Door screens — the 13 templates as live previews
// (sample or a room's real day, landscape or portrait), "Use for all rooms", and each room's own choice.
let sent: Array<{ method: string; path: string; body: unknown }>;
let overview: DoorTemplateOverview;

beforeEach(() => {
  sent = [];
  overview = {
    default: 'classic',
    templates: [],
    rooms: [
      { id: 'r1', name: 'Room 1', buildingName: 'HQ', doorTemplate: null, effective: 'classic' },
      { id: 'r2', name: 'Boardroom', buildingName: 'HQ', doorTemplate: 'split', effective: 'split' },
    ],
  };
  useAuthStore.getState().setSession({ user: { id: 'admin', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const route = new URL(String(url), 'http://x').pathname.replace(/^\/api\/v1/, '');
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (method !== 'GET') sent.push({ method, path: route, body });
      if (route === '/admin/door-templates' && method === 'GET') return json({ data: overview });
      if (route === '/admin/door-templates/default') {
        overview = { ...overview, default: body.template };
        return json({ data: { default: body.template } });
      }
      if (route === '/admin/door-templates/weather') {
        const off = new Set(overview.weatherOff ?? []);
        if (body.on) off.delete(body.template);
        else off.add(body.template);
        overview = { ...overview, weatherOff: [...off] };
        return json({ data: { weatherOff: overview.weatherOff } });
      }
      if (route.startsWith('/admin/door-templates/rooms/')) return json({ data: { id: 'r1', doorTemplate: body.template, effective: body.template ?? 'classic' } });
      if (route === '/admin/rooms/r1/door') return json({ data: { ...sampleDoorStatus('FREE'), room: { ...sampleDoorStatus('FREE').room, id: 'r1', name: 'Room 1', label: 'Room 1 · HQ' } } });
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
      <MemoryRouter initialEntries={['/admin/settings/door-screens']}>
        <DoorScreensSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('System Settings → Door screens', () => {
  it('shows all 13 templates as previews, the default marked', async () => {
    renderPage();
    const gallery = await screen.findByRole('list', { name: 'Door screen templates' });
    const cards = within(gallery).getAllByRole('listitem');
    expect(cards).toHaveLength(13);
    expect(cards.map((c) => c.getAttribute('data-template-card'))).toEqual(['classic', 'split', 'fullcolour', 'timeline', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock', 'splitlayout']);
    expect(within(cards[0]!).getByText('Default')).toBeTruthy();
    expect((within(cards[0]!).getByRole('button', { name: 'Classic is used for all rooms' }) as HTMLButtonElement).disabled).toBe(true);
    // Live previews: each card draws the real door screen (loaded on its own), read-only.
    await waitFor(() => expect(document.querySelectorAll('[data-door-template]').length).toBe(13), { timeout: 15000 }); // drawn on demand
    expect(document.querySelector('[data-door-template="ribbon"]')!.getAttribute('data-door-orientation')).toBe('landscape');
  });

  it('portrait previews', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('list', { name: 'Door screen templates' });
    await user.click(screen.getByRole('button', { name: 'Portrait' }));
    await waitFor(() => expect(document.querySelectorAll('[data-door-orientation="portrait"]').length).toBe(13), { timeout: 15000 }); // drawn on demand
  });

  it('Use for all rooms sets the default', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Use Timeline for all rooms' }));
    await waitFor(() => expect(sent).toContainEqual({ method: 'PUT', path: '/admin/door-templates/default', body: { template: 'timeline' } }));
    expect(await screen.findByRole('button', { name: 'Timeline is used for all rooms' })).toBeTruthy();
  });

  it('each room: Default (…) or its own template', async () => {
    const user = userEvent.setup();
    renderPage();
    const r1 = (await screen.findByRole('combobox', { name: 'Template for Room 1' })) as HTMLSelectElement;
    expect(r1.value).toBe('');
    expect(r1.options[0]!.textContent).toBe('Default (Classic)');
    expect((screen.getByRole('combobox', { name: 'Template for Boardroom' }) as HTMLSelectElement).value).toBe('split');
    await user.selectOptions(r1, 'photo');
    await waitFor(() => expect(sent).toContainEqual({ method: 'PUT', path: '/admin/door-templates/rooms/r1', body: { template: 'photo' } }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Template for Boardroom' }), '');
    await waitFor(() => expect(sent).toContainEqual({ method: 'PUT', path: '/admin/door-templates/rooms/r2', body: { template: null } }));
  });

  it('previews with a room’s real day', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Preview with' }), 'r1');
    await waitFor(() => expect(document.querySelector('[data-door-template="classic"]')?.textContent).toContain('Room 1'));
  });

  // 1.34.0 (owner): a gallery filterable by what each template is best for, the default first.
  it('the default first; filters by what each template is best for', async () => {
    overview = { ...overview, default: 'timeline' };
    const user = userEvent.setup();
    renderPage();
    const gallery = await screen.findByRole('list', { name: 'Door screen templates' });
    const order = () => within(gallery).getAllByRole('listitem').map((c) => c.getAttribute('data-template-card'));
    expect(order()).toEqual(['timeline', 'classic', 'split', 'fullcolour', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock', 'splitlayout']);
    const filters = screen.getByRole('group', { name: 'Best for' });
    expect(within(filters).getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(within(filters).getByRole('button', { name: 'Big and simple' }));
    expect(within(filters).getByRole('button', { name: 'Big and simple' }).getAttribute('aria-pressed')).toBe('true');
    expect(order()).toEqual(['fullcolour', 'executive', 'clock', 'cards', 'ribbon']);
    await user.click(within(filters).getByRole('button', { name: 'Shows the day' }));
    expect(order()).toEqual(['timeline', 'classic', 'split', 'agenda', 'cards', 'splitclock', 'splitlayout']);
    // Each card says what it is best for, in words.
    expect(within(gallery).getAllByRole('listitem')[0]!.textContent).toContain('Shows the day');
    await user.click(within(filters).getByRole('button', { name: 'All' }));
    expect(order()).toHaveLength(13);
  });

  it('In use / Free switch for the sample previews', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('list', { name: 'Door screen templates' });
    await waitFor(() => expect(document.querySelectorAll('[data-door-state="BUSY"]').length).toBe(13), { timeout: 15000 }); // drawn on demand
    await user.click(within(screen.getByRole('group', { name: 'Preview the screen' })).getByRole('button', { name: 'Free' }));
    await waitFor(() => expect(document.querySelectorAll('[data-door-state="FREE"]').length).toBe(13), { timeout: 15000 }); // drawn on demand
  });

  it('the rooms list says what each room shows now', async () => {
    renderPage();
    const row1 = (await screen.findByRole('combobox', { name: 'Template for Room 1' })).closest('tr')!;
    expect(row1.textContent).toContain('Classic (default)');
    const row2 = screen.getByRole('combobox', { name: 'Template for Boardroom' }).closest('tr')!;
    expect(within(row2).getByText('Split', { selector: '[data-room-shows]' })).toBeTruthy();
  });
});

// Weather (owner, 16 Dec 2026): each design shows the weather or not — a switch on its card; the preview follows.
describe('the weather on each design', () => {
  it('is on for every design; turning it off for one is saved and its preview drops the weather', async () => {
    renderPage();
    const card = (await screen.findAllByRole('listitem')).find((li) => li.getAttribute('data-template-card') === 'split')!;
    const toggle = within(card).getByRole('switch', { name: 'Show the weather on Split' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(card.querySelector('[data-door-weather]')).not.toBeNull());
    await userEvent.click(toggle);
    await waitFor(() => expect(sent).toContainEqual({ method: 'PUT', path: '/admin/door-templates/weather', body: { template: 'split', on: false } }));
    await waitFor(() => expect(within(card).getByRole('switch', { name: 'Show the weather on Split' })).toHaveAttribute('aria-checked', 'false'));
    await waitFor(() => expect(card.querySelector('[data-door-weather]')).toBeNull());
  });
});
