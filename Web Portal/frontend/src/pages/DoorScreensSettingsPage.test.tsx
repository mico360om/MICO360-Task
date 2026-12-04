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

// Door screen templates (design 4 Dec 2026): System Settings → Door screens — the 12 templates as live previews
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
  it('shows all 12 templates as previews, the default marked', async () => {
    renderPage();
    const gallery = await screen.findByRole('list', { name: 'Door screen templates' });
    const cards = within(gallery).getAllByRole('listitem');
    expect(cards).toHaveLength(12);
    expect(cards.map((c) => c.getAttribute('data-template-card'))).toEqual(['classic', 'split', 'fullcolour', 'timeline', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock']);
    expect(within(cards[0]!).getByText('Default')).toBeTruthy();
    expect((within(cards[0]!).getByRole('button', { name: 'Classic is used for all rooms' }) as HTMLButtonElement).disabled).toBe(true);
    // Live previews: each card draws the real door screen (loaded on its own), read-only.
    await waitFor(() => expect(document.querySelectorAll('[data-door-template]').length).toBe(12));
    expect(document.querySelector('[data-door-template="ribbon"]')!.getAttribute('data-door-orientation')).toBe('landscape');
  });

  it('portrait previews', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('list', { name: 'Door screen templates' });
    await user.click(screen.getByRole('button', { name: 'portrait' }));
    await waitFor(() => expect(document.querySelectorAll('[data-door-orientation="portrait"]').length).toBe(12));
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
});
